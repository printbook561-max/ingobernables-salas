import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp, normaliza, MOTIVOS_EMERGENCIA } from "../api/app.js";
import { MemoryStore } from "../api/store-memory.js";
import { seed } from "../api/seed.js";
import { sign, verify, randomId, sha256 } from "../api/jwt.js";
import { fakeLiveKit, softAuthenticator } from "./helpers.js";

const env = {
  LIVEKIT_URL: "ws://lk.test", LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "secret",
  SESSION_SECRET: "x".repeat(40), ORIGIN: "http://localhost:8787", RP_ID: "localhost",
  EMAIL_PEPPER: "p".repeat(40), WEB_URL: "http://localhost:8787",
  CHAT_SECRET: "c".repeat(40),
};

async function montar() {
  const store = new MemoryStore();
  await seed(store);
  const lk = fakeLiveKit();
  const buzon = []; // correos "enviados" en la prueba, el más reciente primero
  const correo = { enviar: async (m) => { buzon.unshift(m); } };
  const handle = createApp({ env, store, fetchImpl: lk.fetchImpl, correo });
  const api = async (method, path, body, sesion) => {
    const headers = { "content-type": "application/json", origin: "http://localhost:8787" };
    if (sesion) headers.authorization = `Bearer ${sesion}`;
    const r = await handle(new Request(`http://localhost:8787${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
    return { status: r.status, json: await r.json(), headers: r.headers };
  };
  return { store, lk, api, buzon };
}

async function invitar(store, edificio = "*", rol = "coordinacion") {
  const codigo = randomId(12);
  await store.put(`inv:${await sha256(codigo)}`, { tipo: "moderador", edificio, rol, creadaPor: "test" });
  return codigo;
}

/** Alta completa con passkey por software; devuelve la sesión. */
async function alta(api, store, alias, edificio, rol) {
  const auth = softAuthenticator();
  const codigo = await invitar(store, edificio, rol);
  const o = await api("POST", "/api/mod/alta/opciones", { codigo, alias });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  const v = await api("POST", "/api/mod/alta/verificar", { reto: o.json.reto, respuesta: auth.register(o.json.options) });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  return { sesion: v.json.sesion, auth, codigo };
}

const dispositivo = () => randomId(16);

test("JWT: firma, caducidad y manipulación", async () => {
  const t = await sign({ a: 1 }, "s".repeat(32), { ttlSeconds: 60 });
  assert.equal((await verify(t, "s".repeat(32))).a, 1);
  assert.equal(await verify(t, "otro".repeat(8)), null);
  const [h, , s] = t.split(".");
  assert.equal(await verify(`${h}.${btoa('{"a":2}')}.${s}`, "s".repeat(32)), null);
  const vieja = await sign({ a: 1, exp: Math.floor(Date.now() / 1000) - 10 }, "s".repeat(32));
  assert.equal(await verify(vieja, "s".repeat(32)), null);
});

test("normaliza junta homógrafos y separadores", () => {
  assert.equal(normaliza("M0de-ración"), normaliza("moderacion"));
  assert.equal(normaliza("Ádmin!"), normaliza("admini"));
});

test("directorio: 6 edificios, todo cerrado al empezar, sin datos internos", async () => {
  const { api } = await montar();
  const r = await api("GET", "/api/edificios");
  assert.equal(r.json.edificios.length, 6);
  assert.deepEqual(r.json.edificios.map((e) => e.slug), ["adicciones", "mujeres", "lgtbi", "tlp-y-adiccion", "juego-y-drogas", "sexo-amor-y-drogas"]);
  // nombres propios: ninguna comunidad usa el nombre de una hermandad existente
  assert.ok(!/an[oó]nim|SLAA|\bNA\b/i.test(JSON.stringify(r.json)));
  assert.ok(r.json.edificios.every((e) => e.abiertas === 0));
  const d = await api("GET", "/api/edificios/adicciones");
  assert.equal(d.json.salas.length, 2);
  assert.ok(!JSON.stringify(d.json).includes("sesion"));
  const entrar = await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Luna", dispositivo: dispositivo() });
  assert.equal(entrar.status, 409);
});

test("alta con passkey, entrada con passkey, código de un solo uso", async () => {
  const { api, store } = await montar();
  const { auth, codigo } = await alta(api, store, "Coordi Sol", "*", "coordinacion");
  const otra = await api("POST", "/api/mod/alta/opciones", { codigo, alias: "Otra" });
  assert.equal(otra.status, 404);
  const o = await api("POST", "/api/mod/entrar/opciones");
  const v = await api("POST", "/api/mod/entrar/verificar", { reto: o.json.reto, respuesta: auth.authenticate(o.json.options) });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  const yo = await api("GET", "/api/mod/yo", null, v.json.sesion);
  assert.equal(yo.json.alias, "Coordi Sol");
  assert.equal(yo.json.edificios.length, 6);
  // Una passkey desconocida no entra
  const extraña = softAuthenticator();
  const o2 = await api("POST", "/api/mod/entrar/opciones");
  const v2 = await api("POST", "/api/mod/entrar/verificar", { reto: o2.json.reto, respuesta: extraña.authenticate(o2.json.options) });
  assert.equal(v2.status, 401);
});

test("alias reservado o repetido", async () => {
  const { api, store } = await montar();
  await alta(api, store, "Brisa", "adicciones", "moderacion");
  const c = await invitar(store);
  assert.equal((await api("POST", "/api/mod/alta/opciones", { codigo: c, alias: "brisa" })).status, 409);
  assert.equal((await api("POST", "/api/mod/alta/opciones", { codigo: c, alias: "M0deración" })).status, 400);
});

test("sala abierta: entrar, silenciar, bloquear micro, expulsar con veto y paso a puerta con llamada", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "adicciones", "moderacion");
  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion);
  assert.equal(ab.status, 200, JSON.stringify(ab.json));
  assert.equal(ab.json.modo, "abierta");
  await lk.join(ab.json.token);

  const dir = await api("GET", "/api/edificios/adicciones");
  assert.equal(dir.json.salas.find((s) => s.id === "adicciones-1").abierta, true);

  const disp = dispositivo();
  const e = await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Luna", dispositivo: disp });
  assert.equal(e.json.estado, "dentro");
  const claims = await lk.join(e.json.token, { camara: true });
  assert.equal(claims.attributes.rol, "publico");
  assert.deepEqual(claims.video.canPublishSources, ["microphone", "camera"]);
  assert.equal(claims.video.roomAdmin, false);

  const est = await api("GET", "/api/mod/salas/adicciones-1/estado", null, sesion);
  const luna = est.json.participantes.find((p) => p.apodo === "Luna");
  assert.equal(luna.micro, "activo");

  assert.equal((await api("POST", "/api/mod/salas/adicciones-1/accion", { accion: "silenciar", identidad: luna.identidad }, sesion)).status, 200);
  assert.equal((await api("GET", "/api/mod/salas/adicciones-1/estado", null, sesion)).json.participantes.find((p) => p.apodo === "Luna").micro, "silenciado");

  await api("POST", "/api/mod/salas/adicciones-1/accion", { accion: "bloquear_camara", identidad: luna.identidad }, sesion);
  const upd = lk.calls.filter((c) => c.method === "UpdateParticipant").pop();
  assert.deepEqual(upd.body.permission.can_publish_sources, ["MICROPHONE"]);

  // No se puede actuar sobre la moderación
  const mod = est.json.participantes.find((p) => p.rol === "moderacion");
  assert.equal((await api("POST", "/api/mod/salas/adicciones-1/accion", { accion: "expulsar", identidad: mod.identidad }, sesion)).status, 404);

  assert.equal((await api("POST", "/api/mod/salas/adicciones-1/accion", { accion: "expulsar", identidad: luna.identidad }, sesion)).status, 200);
  const vuelta = await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Luna2", dispositivo: disp });
  assert.equal(vuelta.status, 403);
  // Con otro dispositivo, ahora pasa por la puerta
  const otro = await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Nube", dispositivo: dispositivo() });
  assert.equal(otro.json.estado, "esperando");
});

test("puerta con llamada: esperar, admitir, rechazar; nadie dentro oye a quien espera", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Alba", "mujeres", "moderacion");
  const ab = await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, sesion);
  assert.equal(ab.json.modo, "con_llamada");
  await lk.join(ab.json.token);

  const e = await api("POST", "/api/salas/mujeres-1/entrar", { apodo: "Rocío", dispositivo: dispositivo() });
  assert.equal(e.json.estado, "esperando");
  assert.equal(e.json.token, undefined);
  assert.equal((await api("GET", `/api/puerta/${e.json.ticket}`)).json.estado, "esperando");

  const est = await api("GET", "/api/mod/salas/mujeres-1/estado", null, sesion);
  assert.equal(est.json.puerta.length, 1);
  await api("POST", "/api/mod/salas/mujeres-1/accion", { accion: "admitir", ticket: est.json.puerta[0].ticket }, sesion);
  const ok = await api("GET", `/api/puerta/${e.json.ticket}`);
  assert.equal(ok.json.estado, "admitido");
  assert.ok(ok.json.token);
  assert.equal((await api("GET", `/api/puerta/${e.json.ticket}`)).json.estado, "caducado");

  const e2 = await api("POST", "/api/salas/mujeres-1/entrar", { apodo: "Intruso", dispositivo: dispositivo() });
  await api("POST", "/api/mod/salas/mujeres-1/accion", { accion: "rechazar", ticket: e2.json.ticket }, sesion);
  assert.equal((await api("GET", `/api/puerta/${e2.json.ticket}`)).json.estado, "rechazado");
});

test("permisos: otro edificio no, apoyo con código de un uso sí, solo coordinación invita", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "adicciones", "moderacion");
  assert.equal((await api("POST", "/api/mod/salas/lgtbi-1/abrir", {}, sesion)).status, 403);
  assert.equal((await api("POST", "/api/mod/salas/lgtbi-1/abrir", {})).status, 401);

  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion);
  await lk.join(ab.json.token);
  const c = await api("POST", "/api/mod/salas/adicciones-1/apoyo", {}, sesion);
  const ap = await api("POST", "/api/salas/adicciones-1/apoyo", { codigo: c.json.codigo, apodo: "Rayo" });
  assert.equal(ap.status, 200);
  assert.equal((await api("POST", "/api/salas/adicciones-1/apoyo", { codigo: c.json.codigo, apodo: "Otro" })).status, 404);
  // el apoyo modera esta sala pero no puede abrir ni cerrar
  assert.equal((await api("GET", "/api/mod/salas/adicciones-1/estado", null, ap.json.sesion)).status, 200);
  assert.equal((await api("POST", "/api/mod/salas/adicciones-1/cerrar", {}, ap.json.sesion)).status, 403);
  assert.equal((await api("GET", "/api/mod/salas/mujeres-1/estado", null, ap.json.sesion)).status, 403);

  assert.equal((await api("POST", "/api/mod/invitaciones", { tipo: "moderador", edificio: "adicciones" }, sesion)).status, 403);
  const aval = await api("POST", "/api/mod/invitaciones", { tipo: "aval", edificio: "adicciones" }, sesion);
  assert.equal(aval.status, 200);
  const canje = await api("POST", "/api/avales/canjear", { codigo: aval.json.codigo });
  assert.equal(canje.json.edificio, "adicciones");
  assert.equal((await api("POST", "/api/avales/canjear", { codigo: aval.json.codigo })).status, 404);

  // cerrar invalida el apoyo y vacía la sala
  await api("POST", "/api/mod/salas/adicciones-1/cerrar", {}, sesion);
  assert.equal((await api("GET", "/api/mod/salas/adicciones-1/estado", null, ap.json.sesion)).status, 403);
  assert.equal(lk.rooms.size, 0);
});

test("edificio por invitación exige llave", async () => {
  const { api, store, lk } = await montar();
  const e = await store.get("edificio:lgtbi");
  await store.put("edificio:lgtbi", { ...e, acceso: "por_invitacion" });
  const { sesion } = await alta(api, store, "Iris", "lgtbi", "coordinacion");
  const ab = await api("POST", "/api/mod/salas/lgtbi-1/abrir", {}, sesion);
  await lk.join(ab.json.token);
  assert.equal((await api("POST", "/api/salas/lgtbi-1/entrar", { apodo: "Kai", dispositivo: dispositivo() })).status, 403);
  const aval = await api("POST", "/api/mod/invitaciones", { tipo: "aval", edificio: "lgtbi" }, sesion);
  const { json } = await api("POST", "/api/avales/canjear", { codigo: aval.json.codigo });
  const ok = await api("POST", "/api/salas/lgtbi-1/entrar", { apodo: "Kai", dispositivo: dispositivo(), llave: json.llave });
  assert.equal(ok.json.estado, "esperando");
});

test("sala sin moderación dentro se cierra sola tras la gracia", async () => {
  const { api, store } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "adicciones", "moderacion");
  await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion); // abre pero nunca entra a LiveKit
  const est = await store.get("estado:adicciones-1");
  await store.put("estado:adicciones-1", { ...est, vistaMod: est.vistaMod - 6 * 60, desde: est.desde - 6 * 60 });
  // forzar que no use la caché de presencia: nueva app sobre el mismo almacén
  const lk2 = fakeLiveKit();
  const handle2 = createApp({ env, store, fetchImpl: lk2.fetchImpl });
  const r = await handle2(new Request("http://localhost:8787/api/edificios/adicciones"));
  const sala = (await r.json()).salas.find((s) => s.id === "adicciones-1");
  assert.equal(sala.abierta, false);
});

test("apodos: longitud, caracteres e invisibles", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "adicciones", "moderacion");
  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion);
  await lk.join(ab.json.token);
  const p = (apodo) => api("POST", "/api/salas/adicciones-1/entrar", { apodo, dispositivo: dispositivo() });
  assert.equal((await p("A")).status, 400);
  assert.equal((await p("Мария")).status, 400); // cirílico
  assert.equal((await p(`Moder${String.fromCharCode(0x200b)}ación`)).status, 400);
  assert.equal((await p("José Ñandú")).status, 200);
});

test("CORS solo para el origen configurado", async () => {
  const { store, lk } = await montar();
  const handle = createApp({ env, store, fetchImpl: lk.fetchImpl });
  const ok = await handle(new Request("http://x/api/salud", { headers: { origin: "http://localhost:8787" } }));
  assert.equal(ok.headers.get("access-control-allow-origin"), "http://localhost:8787");
  const no = await handle(new Request("http://x/api/salud", { headers: { origin: "https://malo.example" } }));
  assert.equal(no.headers.get("access-control-allow-origin"), null);
});

test("portada: el directorio lleva el listado de salas con la abierta enlazable y sin datos internos", async () => {
  const { api, store, lk } = await montar();
  const antes = await api("GET", "/api/edificios");
  const casa0 = antes.json.edificios.find((e) => e.slug === "adicciones");
  assert.equal(casa0.listado.length, 2);
  assert.ok(casa0.listado.every((s) => s.abierta === false && Array.isArray(s.horario)));
  assert.equal(antes.json.edificios.find((e) => e.slug === "tlp-y-adiccion").video, false);

  const { sesion } = await alta(api, store, "Brisa", "mujeres", "moderacion");
  const ab = await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, sesion);
  await lk.join(ab.json.token);
  const r = await api("GET", "/api/edificios");
  const mujeres = r.json.edificios.find((e) => e.slug === "mujeres");
  assert.equal(mujeres.abiertas, 1);
  assert.equal(mujeres.salas, 2);
  const abierta = mujeres.listado.filter((s) => s.abierta);
  assert.deepEqual(abierta.map((s) => [s.id, s.modo]), [["mujeres-1", "con_llamada"]]);
  assert.deepEqual(Object.keys(abierta[0]).sort(), ["abierta", "fase", "finPrevisto", "horario", "id", "lema", "modo", "nombre", "tipo"]);
  assert.ok(!JSON.stringify(r.json).includes("sesion"));
});

test("horario: el fin previsto sale de la hora de la comunidad, también fuera de horario y en otra zona", async () => {
  const { finPrevistoAlAbrir, enZona } = await import("../api/horario.js");
  const diario = (tz) => [{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: "16:00", minutos: 120, tz }];
  const s = (iso) => Math.floor(Date.parse(iso) / 1000);
  // Madrid en invierno (UTC+1): 16:00–18:00 = 15:00–17:00 UTC
  assert.equal(finPrevistoAlAbrir(diario("Europe/Madrid"), s("2026-12-09T15:45:00Z")), s("2026-12-09T17:00:00Z"));
  // 30 min antes, para preparar: termina igual a las 18:00
  assert.equal(finPrevistoAlAbrir(diario("Europe/Madrid"), s("2026-12-09T14:35:00Z")), s("2026-12-09T17:00:00Z"));
  // Madrid en verano (UTC+2)
  assert.equal(finPrevistoAlAbrir(diario("Europe/Madrid"), s("2026-07-01T14:40:00Z")), s("2026-07-01T16:00:00Z"));
  // Una comunidad de México (UTC-6): 16:00 = 22:00 UTC
  assert.equal(finPrevistoAlAbrir(diario("America/Mexico_City"), s("2026-12-09T23:00:00Z")), s("2026-12-10T00:00:00Z"));
  // Fuera de horario (reunión especial): 2 horas desde que se abre
  assert.equal(finPrevistoAlAbrir(diario("Europe/Madrid"), s("2026-12-09T09:00:00Z")), s("2026-12-09T11:00:00Z"));
  assert.equal(finPrevistoAlAbrir([], 1000), 1000 + 7200);
  assert.equal(enZona("Europe/Madrid", 2026, 11, 9, 16, 30), Date.parse("2026-12-09T15:30:00Z"));
});

test("cada comunidad tiene una reunión diaria a las 16:00 en su hora", async () => {
  const { api } = await montar();
  const { json } = await api("GET", "/api/edificios");
  for (const e of json.edificios) {
    const diarias = e.listado.filter((s) => s.tipo === "reunion");
    assert.equal(diarias.length, 1, e.slug);
    assert.deepEqual(diarias[0].horario, [{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: "16:00", minutos: 120, tz: "Europe/Madrid" }]);
  }
});

test("alargar la reunión: tramos de 15 min, con tope, solo moderación o apoyo y solo con la sala abierta", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "adicciones", "moderacion");
  const { sesion: ajena } = await alta(api, store, "Otra", "mujeres", "moderacion");
  const accion = (cuerpo, s = sesion) => api("POST", "/api/mod/salas/adicciones-1/accion", cuerpo, s);
  assert.equal((await accion({ accion: "alargar" })).status, 409); // cerrada

  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion);
  await lk.join(ab.json.token);
  assert.equal(ab.json.fase, "reunion");
  const fin0 = Date.parse(ab.json.finPrevisto);
  assert.ok(fin0 > Date.now() && fin0 <= Date.now() + 150 * 60000);

  assert.equal((await accion({ accion: "alargar" }, null)).status, 401);
  assert.equal((await accion({ accion: "alargar" }, ajena)).status, 403);
  assert.equal((await accion({ accion: "alargar", minutos: 90 })).status, 400);

  const a1 = await accion({ accion: "alargar", minutos: 15 });
  assert.equal(a1.status, 200, JSON.stringify(a1.json));
  assert.equal(Date.parse(a1.json.finPrevisto), fin0 + 15 * 60000);
  const pub = await api("GET", "/api/salas/adicciones-1");
  assert.equal(pub.json.sala.finPrevisto, a1.json.finPrevisto);

  // el apoyo también puede alargar
  const c = await api("POST", "/api/mod/salas/adicciones-1/apoyo", {}, sesion);
  const ap = await api("POST", "/api/salas/adicciones-1/apoyo", { codigo: c.json.codigo, apodo: "Rayo" });
  assert.equal((await accion({ accion: "alargar" }, ap.json.sesion)).status, 200);
  assert.equal((await accion({ accion: "alargar" })).status, 200);
  assert.equal((await accion({ accion: "alargar" })).status, 200); // 60 min en total
  const tope = await accion({ accion: "alargar" });
  assert.equal(tope.status, 409);
  assert.equal(tope.json.error, "tope");
  const est = await api("GET", "/api/mod/salas/adicciones-1/estado", null, sesion);
  assert.equal(Date.parse(est.json.finPrevisto), fin0 + 60 * 60000);
  assert.equal(est.json.tope, est.json.finPrevisto);
});

test("Cafelito: lo abre moderación o apoyo con la sala abierta, el público ve la fase y se alarga hasta el máximo", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Alba", "mujeres", "moderacion");
  const { sesion: ajena } = await alta(api, store, "Otra", "lgtbi", "moderacion");
  const accion = (cuerpo, s = sesion) => api("POST", "/api/mod/salas/mujeres-1/accion", cuerpo, s);
  assert.equal((await accion({ accion: "abrir_cafelito" })).status, 409); // cerrada
  assert.equal((await api("GET", "/api/salas/mujeres-1")).json.sala.fase, undefined);

  const ab = await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, sesion);
  await lk.join(ab.json.token);
  const antes = await api("GET", "/api/salas/mujeres-1");
  assert.equal(antes.json.sala.fase, "reunion");
  assert.equal((await accion({ accion: "abrir_cafelito" }, null)).status, 401);
  assert.equal((await accion({ accion: "abrir_cafelito" }, ajena)).status, 403);

  // alguien entra durante la reunión y sigue dentro al pasar al Cafelito (misma sesión y misma sala de LiveKit)
  const e = await api("POST", "/api/salas/mujeres-1/entrar", { apodo: "Rocío", dispositivo: dispositivo() });
  const est0 = await api("GET", "/api/mod/salas/mujeres-1/estado", null, sesion);
  await accion({ accion: "admitir", ticket: est0.json.puerta[0].ticket });
  const pase = await api("GET", `/api/puerta/${e.json.ticket}`);
  const claims = await lk.join(pase.json.token);
  const sesionAntes = (await store.get("estado:mujeres-1")).sesion;

  const c = await api("POST", "/api/mod/salas/mujeres-1/apoyo", {}, sesion);
  const ap = await api("POST", "/api/salas/mujeres-1/apoyo", { codigo: c.json.codigo, apodo: "Rayo" });
  const caf = await accion({ accion: "abrir_cafelito" }, ap.json.sesion);
  assert.equal(caf.status, 200, JSON.stringify(caf.json));
  assert.equal(caf.json.fase, "cafelito");
  const fin = Date.parse(caf.json.finPrevisto);
  assert.ok(Math.abs(fin - (Date.now() + 60 * 60000)) < 5000);
  assert.equal((await accion({ accion: "abrir_cafelito" })).status, 409); // ya abierto
  assert.equal((await store.get("estado:mujeres-1")).sesion, sesionAntes);
  assert.ok(lk.rooms.get(claims.video.room).has(claims.sub));

  // el público ve la fase y el fin, en la sala, en la comunidad y en la portada; nunca la sesión ni la sal
  const sala = (await api("GET", "/api/salas/mujeres-1")).json.sala;
  assert.equal(sala.fase, "cafelito");
  assert.equal(sala.finPrevisto, caf.json.finPrevisto);
  assert.equal((await api("GET", "/api/edificios/mujeres")).json.salas[0].fase, "cafelito");
  const dir = await api("GET", "/api/edificios");
  assert.equal(dir.json.edificios.find((x) => x.slug === "mujeres").listado[0].fase, "cafelito");
  const estado = await store.get("estado:mujeres-1");
  for (const secreto of [estado.sesion, estado.sal]) assert.ok(!JSON.stringify([sala, dir.json]).includes(secreto));

  // puede entrar gente nueva durante el Cafelito
  assert.equal((await api("POST", "/api/salas/mujeres-1/entrar", { apodo: "Nueva", dispositivo: dispositivo() })).json.estado, "esperando");

  // alargar: +15 min cada vez, hasta 120 min de Cafelito en total
  for (let i = 1; i <= 4; i++) {
    const a = await accion({ accion: "alargar" });
    assert.equal(a.status, 200);
    assert.ok(Math.abs(Date.parse(a.json.finPrevisto) - (fin + i * 15 * 60000)) < 2000);
  }
  assert.equal((await accion({ accion: "alargar" })).status, 409);

  // y la moderación lo cierra cuando quiere
  assert.equal((await api("POST", "/api/mod/salas/mujeres-1/cerrar", {}, sesion)).status, 200);
  assert.equal((await api("GET", "/api/salas/mujeres-1")).json.sala.abierta, false);
});

test("cierre automático: pasado el fin previsto más 10 min de gracia, la sala se cierra sola aunque haya moderación", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "adicciones", "moderacion");
  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion);
  const claims = await lk.join(ab.json.token);
  const ahora = Math.floor(Date.now() / 1000);
  const est = await store.get("estado:adicciones-1");

  await store.put("estado:adicciones-1", { ...est, finPrevisto: ahora - 9 * 60 }); // dentro de la gracia
  assert.equal((await api("GET", "/api/salas/adicciones-1")).json.sala.abierta, true);
  // alargar durante la gracia cuenta desde ahora
  const a = await api("POST", "/api/mod/salas/adicciones-1/accion", { accion: "alargar" }, sesion);
  assert.ok(Math.abs(Date.parse(a.json.finPrevisto) - (ahora + 15 * 60) * 1000) < 3000);

  await store.put("estado:adicciones-1", { ...(await store.get("estado:adicciones-1")), finPrevisto: ahora - 11 * 60 });
  const r = await api("GET", "/api/edificios");
  assert.equal(r.json.edificios.find((e) => e.slug === "adicciones").abiertas, 0);
  assert.equal(lk.rooms.has(claims.video.room), false); // se borró la sala de LiveKit
  assert.equal((await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Luna", dispositivo: dispositivo() })).status, 409);
  // al volver a abrir empieza una sesión nueva, otra vez en fase de reunión
  const ab2 = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, sesion);
  assert.equal(ab2.json.fase, "reunion");
  assert.notEqual((await store.get("estado:adicciones-1")).sesion, est.sesion);
});

test("seed: una versión anterior del contenido se sustituye sin tocar las cuentas de moderación", async () => {
  const store = new MemoryStore();
  await store.put("edificio:adicciones", { slug: "adicciones", nombre: "Vieja" });
  await store.put("sala:adicciones-07", { id: "adicciones-07", edificio: "adicciones" });
  await store.put("estado:adicciones-07", { abierta: true });
  await store.put("mod:abc", { id: "abc", alias: "Brisa" });
  assert.equal(await seed(store), true);
  assert.equal((await store.list("sala:")).length, 12);
  assert.equal(await store.get("sala:adicciones-07"), null);
  assert.equal(await store.get("estado:adicciones-07"), null);
  assert.equal((await store.get("mod:abc")).alias, "Brisa");
  assert.equal((await store.get("edificio:adicciones")).tz, "Europe/Madrid");
  assert.equal(await seed(store), false);
});

test("reunión de emergencia: la abre moderación o coordinación de la comunidad, con motivo de la lista, y convive con la diaria", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Alba", "mujeres", "moderacion");
  const { sesion: coordi } = await alta(api, store, "Coordi", "mujeres", "coordinacion");
  const { sesion: ajena } = await alta(api, store, "Otra", "lgtbi", "moderacion");
  const abrir = (cuerpo, s) => api("POST", "/api/mod/salas/mujeres-emergencia/abrir", cuerpo, s);

  // cerrada no se anuncia; existe una por comunidad y la API dice de qué tipo es
  const antes = await api("GET", "/api/edificios/mujeres");
  const em0 = antes.json.salas.find((s) => s.id === "mujeres-emergencia");
  assert.deepEqual([em0.tipo, em0.abierta, em0.motivo, em0.horario], ["emergencia", false, undefined, []]);

  assert.equal((await abrir({ motivo: "cuesta" })).status, 401);
  assert.equal((await abrir({ motivo: "cuesta" }, ajena)).status, 403);
  assert.equal((await abrir({}, sesion)).status, 400);
  const libre = await abrir({ motivo: "Texto libre con el nombre de alguien" }, sesion);
  assert.equal(libre.status, 400);
  assert.equal(libre.json.error, "motivo");
  assert.equal((await abrir({ motivo: "toString" }, sesion)).status, 400);

  // la diaria está abierta a la vez
  const diaria = await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, sesion);
  await lk.join(diaria.json.token);

  // el apoyo de la diaria no puede abrir la de emergencia
  const c = await api("POST", "/api/mod/salas/mujeres-1/apoyo", {}, sesion);
  const ap = await api("POST", "/api/salas/mujeres-1/apoyo", { codigo: c.json.codigo, apodo: "Rayo" });
  assert.equal((await abrir({ motivo: "cuesta" }, ap.json.sesion)).status, 403);

  const ab = await abrir({ motivo: "perdida" }, sesion);
  assert.equal(ab.status, 200, JSON.stringify(ab.json));
  await lk.join(ab.json.token);
  assert.equal(ab.json.tipo, "emergencia");
  assert.equal(ab.json.motivo, MOTIVOS_EMERGENCIA.perdida);
  assert.ok(Math.abs(Date.parse(ab.json.finPrevisto) - (Date.now() + 60 * 60000)) < 5000);
  // la coordinación también entra a moderarla (ya abierta: el motivo no cambia)
  const ab2 = await abrir({ motivo: "fecha" }, coordi);
  assert.equal(ab2.status, 200);
  assert.equal(ab2.json.motivo, MOTIVOS_EMERGENCIA.perdida);

  // la API pública expone tipo y motivo, y las dos salas figuran abiertas
  const dir = await api("GET", "/api/edificios");
  const mujeres = dir.json.edificios.find((e) => e.slug === "mujeres");
  assert.equal(mujeres.abiertas, 2);
  const em = mujeres.listado.find((s) => s.id === "mujeres-emergencia");
  assert.deepEqual([em.tipo, em.abierta, em.motivo, em.fase], ["emergencia", true, "Tras una pérdida", "reunion"]);
  assert.equal(mujeres.listado.find((s) => s.id === "mujeres-1").tipo, "reunion");
  const pub = await api("GET", "/api/salas/mujeres-emergencia");
  assert.equal(pub.json.sala.motivo, "Tras una pérdida");
  assert.equal(pub.json.sala.finPrevisto, ab.json.finPrevisto);
  const estado = await store.get("estado:mujeres-emergencia");
  assert.ok(!JSON.stringify([dir.json, pub.json]).includes(estado.sesion));

  // se entra como a cualquier sala de la comunidad (aquí, con llamada) y el apoyo con código sí ayuda a moderarla
  assert.equal((await api("POST", "/api/salas/mujeres-emergencia/entrar", { apodo: "Rocío", dispositivo: dispositivo() })).json.estado, "esperando");
  const c2 = await api("POST", "/api/mod/salas/mujeres-emergencia/apoyo", {}, sesion);
  const ap2 = await api("POST", "/api/salas/mujeres-emergencia/apoyo", { codigo: c2.json.codigo, apodo: "Trueno" });
  assert.equal(ap2.status, 200);
  const est = await api("GET", "/api/mod/salas/mujeres-emergencia/estado", null, ap2.json.sesion);
  assert.deepEqual([est.json.tipo, est.json.motivo, est.json.edificio, est.json.puerta.length], ["emergencia", "Tras una pérdida", "mujeres", 1]);

  // el registro guarda el motivo y el alias, nunca datos de asistentes
  const registro = (await store.list(`registro:${estado.sesion}:`)).map((x) => x.value);
  assert.deepEqual(registro.filter((x) => x.accion.startsWith("emergencia")).map((x) => [x.accion, x.por]), [["emergencia:perdida", "Alba"]]);
  assert.ok(!JSON.stringify(registro).includes("Rocío"));

  // no tiene Cafelito; se alarga de 15 en 15 hasta 3 horas en total
  const accion = (cuerpo) => api("POST", "/api/mod/salas/mujeres-emergencia/accion", cuerpo, sesion);
  assert.equal((await accion({ accion: "abrir_cafelito" })).status, 409);
  for (let i = 0; i < 8; i++) assert.equal((await accion({ accion: "alargar" })).status, 200, `tramo ${i + 1}`);
  const tope = await accion({ accion: "alargar" });
  assert.deepEqual([tope.status, tope.json.error], [409, "tope"]);
  const fin = Date.parse((await api("GET", "/api/salas/mujeres-emergencia")).json.sala.finPrevisto);
  assert.ok(Math.abs(fin - (estado.desde + 180 * 60) * 1000) < 2000);
});

test("reunión de emergencia: cierre automático, cierre sin moderación y sala generada para edificios nuevos", async () => {
  const { api, store, lk } = await montar();
  const { sesion } = await alta(api, store, "Brisa", "*", "coordinacion");
  const ab = await api("POST", "/api/mod/salas/adicciones-emergencia/abrir", { motivo: "hablar" }, sesion);
  const claims = await lk.join(ab.json.token);
  const est = await store.get("estado:adicciones-emergencia");
  const ahora = Math.floor(Date.now() / 1000);
  await store.put("estado:adicciones-emergencia", { ...est, finPrevisto: ahora - 11 * 60 });
  assert.equal((await api("GET", "/api/salas/adicciones-emergencia")).json.sala.abierta, false);
  assert.equal(lk.rooms.has(claims.video.room), false);

  // sin moderación dentro durante 5 min, se cierra (la regla de siempre)
  await api("POST", "/api/mod/salas/lgtbi-emergencia/abrir", { motivo: "fecha" }, sesion); // abre pero no entra a LiveKit
  const e2 = await store.get("estado:lgtbi-emergencia");
  await store.put("estado:lgtbi-emergencia", { ...e2, vistaMod: e2.vistaMod - 6 * 60, desde: e2.desde - 6 * 60 });
  const handle2 = createApp({ env, store, fetchImpl: fakeLiveKit().fetchImpl });
  const r = await handle2(new Request("http://localhost:8787/api/salas/lgtbi-emergencia"));
  assert.equal((await r.json()).sala.abierta, false);

  // un edificio que no trae sala de emergencia la recibe generada
  await store.put("edificio:nueva", { slug: "nueva", nombre: "Comunidad nueva", lema: "", descripcion: "", acceso: "abierta", video: true, normas: [] });
  const nueva = await api("GET", "/api/edificios/nueva");
  assert.deepEqual(nueva.json.salas.map((s) => [s.id, s.tipo]), [["nueva-emergencia", "emergencia"]]);
  const ab3 = await api("POST", "/api/mod/salas/nueva-emergencia/abrir", { motivo: "cuesta" }, sesion);
  assert.equal(ab3.status, 200, JSON.stringify(ab3.json));
  await lk.join(ab3.json.token);
  assert.equal((await api("POST", "/api/salas/nueva-emergencia/entrar", { apodo: "Luna", dispositivo: dispositivo() })).json.estado, "dentro");
  assert.equal((await api("GET", "/api/salas/nadie-emergencia")).status, 404);
  const yo = await api("GET", "/api/mod/yo", null, sesion);
  assert.deepEqual(yo.json.motivosEmergencia.map((m) => m.id), Object.keys(MOTIVOS_EMERGENCIA));
});

// ---------- bloque 2: administración, correo, confianza y salas autogestionadas ----------

/** Alta completa a partir de un código de invitación ya creado (p. ej. el que llega por correo). */
async function altaConCodigo(api, codigo, alias) {
  const auth = softAuthenticator();
  const o = await api("POST", "/api/mod/alta/opciones", { codigo, alias });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  const v = await api("POST", "/api/mod/alta/verificar", { reto: o.json.reto, respuesta: auth.register(o.json.options) });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  return { sesion: v.json.sesion, auth };
}
const codigoDe = (mensaje, ruta) => new RegExp(`#/${ruta}/([\\w-]+)`).exec(mensaje.texto)[1];

/** Pone la reunión diaria de una sala a empezar hace `haceMin` minutos (en la hora de Madrid). */
async function reunionEmpezada(store, salaId, haceMin) {
  const d = new Date(Date.now() - haceMin * 60000);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  const sala = await store.get(`sala:${salaId}`);
  await store.put(`sala:${salaId}`, { ...sala, horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: `${p.hour}:${p.minute}`, minutos: 120, tz: "Europe/Madrid" }] });
}

const COMUNIDAD = {
  slug: "jovenes", nombre: "Jóvenes en recuperación", lema: "Empezar pronto", descripcion: "Reunión para gente joven.",
  normas: ["Lo que se dice aquí se queda aquí.", "  ", "Sin juicios."], acceso: "abierta", video: true, tz: "Europe/Madrid",
  inicio: "18:00", minutos: 90, cafelitoMinutos: 45, autogestion: true, orden: 7,
};

test("administración: crea y edita comunidades con sus salas; coordinación y moderación no pueden", async () => {
  const { api, store } = await montar();
  const { sesion: admin } = await alta(api, store, "Raíz", "*", "admin");
  const { sesion: coordi } = await alta(api, store, "Coordi", "mujeres", "coordinacion");
  const { sesion: mod } = await alta(api, store, "Brisa", "mujeres", "moderacion");
  assert.equal((await api("GET", "/api/mod/yo", null, admin)).json.admin, true);
  assert.equal((await api("GET", "/api/mod/yo", null, coordi)).json.admin, false);

  assert.equal((await api("POST", "/api/admin/edificios", COMUNIDAD)).status, 401);
  assert.equal((await api("POST", "/api/admin/edificios", COMUNIDAD, coordi)).status, 403);
  assert.equal((await api("POST", "/api/admin/edificios", COMUNIDAD, mod)).status, 403);
  assert.equal((await api("GET", "/api/admin/edificios", null, coordi)).status, 403);
  for (const slug of ["Mal Slug", "ab", "algo-emergencia", "con--doble"]) {
    assert.equal((await api("POST", "/api/admin/edificios", { ...COMUNIDAD, slug }, admin)).status, 400, slug);
  }
  assert.equal((await api("POST", "/api/admin/edificios", { ...COMUNIDAD, tz: "Marte/Olympus" }, admin)).status, 400);
  assert.equal((await api("POST", "/api/admin/edificios", { ...COMUNIDAD, inicio: "25:00" }, admin)).status, 400);
  assert.equal((await api("POST", "/api/admin/edificios", { ...COMUNIDAD, slug: "mujeres" }, admin)).status, 409);

  const c = await api("POST", "/api/admin/edificios", COMUNIDAD, admin);
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.deepEqual(c.json.edificio.salas.map((s) => [s.id, s.tipo]), [["jovenes-1", "reunion"], ["jovenes-emergencia", "emergencia"]]);
  assert.deepEqual(c.json.edificio.normas, ["Lo que se dice aquí se queda aquí.", "Sin juicios."]);

  // nace con su reunión diaria y su sala de emergencia, y ya se puede abrir
  const dir = await api("GET", "/api/edificios");
  assert.equal(dir.json.edificios.length, 7);
  const j = dir.json.edificios.find((e) => e.slug === "jovenes");
  assert.deepEqual(j.listado.find((s) => s.id === "jovenes-1").horario, [{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: "18:00", minutos: 90, tz: "Europe/Madrid" }]);
  assert.equal(j.listado.find((s) => s.id === "jovenes-emergencia").tipo, "emergencia");
  assert.equal((await api("POST", "/api/mod/salas/jovenes-1/abrir", {}, admin)).status, 200);
  assert.equal((await api("POST", "/api/mod/salas/jovenes-1/cerrar", {}, admin)).status, 200);

  // editar: cambia textos, horario y Cafelito; ocultar la saca del directorio
  const ed = await api("POST", "/api/admin/edificios/jovenes", { ...COMUNIDAD, nombre: "Gente joven", inicio: "19:30", minutos: 60, acceso: "con_llamada", oculto: true }, admin);
  assert.equal(ed.status, 200, JSON.stringify(ed.json));
  assert.deepEqual([ed.json.edificio.nombre, ed.json.edificio.inicio, ed.json.edificio.minutos, ed.json.edificio.oculto, ed.json.edificio.cafelitoMinutos], ["Gente joven", "19:30", 60, true, 45]);
  assert.equal((await store.get("sala:jovenes-1")).horario[0].inicio, "19:30");
  assert.equal((await api("GET", "/api/edificios")).json.edificios.length, 6);
  assert.equal((await api("GET", "/api/edificios/jovenes")).status, 404);
  assert.equal((await api("GET", "/api/admin/edificios", null, admin)).json.edificios.length, 7);
  assert.equal((await api("POST", "/api/admin/edificios/jovenes", { ...COMUNIDAD }, coordi)).status, 403);
  assert.equal((await api("POST", "/api/admin/edificios/nadie", { ...COMUNIDAD }, admin)).status, 404);

  // una versión nueva del contenido inicial no pisa lo que la administración ha creado o editado
  await api("POST", "/api/admin/edificios/mujeres", { ...COMUNIDAD, nombre: "Mujeres (editada)", acceso: "con_llamada" }, admin);
  await store.put("seed:version", 1);
  assert.equal(await seed(store), true);
  assert.equal((await store.get("edificio:jovenes")).nombre, "Gente joven");
  assert.equal((await store.get("edificio:mujeres")).nombre, "Mujeres (editada)");
  assert.equal((await store.get("sala:jovenes-1")).horario[0].inicio, "19:30");
  assert.equal((await store.get("edificio:lgtbi")).nombre, "LGTBI+ en recuperación");
});

test("invitación por correo: solo se guarda el HMAC, el asunto es discreto y cada rol invita hasta donde le toca", async () => {
  const { api, store, buzon } = await montar();
  const { sesion: admin } = await alta(api, store, "Raíz", "*", "admin");
  const { sesion: coordi } = await alta(api, store, "Coordi", "mujeres", "coordinacion");
  const { sesion: mod } = await alta(api, store, "Brisa", "mujeres", "moderacion");
  const invita = (cuerpo, s) => api("POST", "/api/mod/invitaciones/correo", cuerpo, s);

  assert.equal((await invita({ correo: "a@ejemplo.org", edificio: "mujeres", rol: "moderacion" })).status, 401);
  assert.equal((await invita({ correo: "a@ejemplo.org", edificio: "mujeres", rol: "moderacion" }, mod)).status, 403);
  assert.equal((await invita({ correo: "no es un correo", edificio: "mujeres", rol: "moderacion" }, admin)).status, 400);
  assert.equal((await invita({ correo: "a@ejemplo.org", edificio: "mujeres", rol: "jefa" }, admin)).status, 400);
  // la coordinación invita a moderación y a confianza en su comunidad; no nombra coordinación ni toca otras comunidades
  assert.equal((await invita({ correo: "a@ejemplo.org", edificio: "mujeres", rol: "coordinacion" }, coordi)).status, 403);
  assert.equal((await invita({ correo: "a@ejemplo.org", edificio: "lgtbi", rol: "moderacion" }, coordi)).status, 403);
  assert.equal((await invita({ correo: "a@ejemplo.org", edificio: "mujeres", rol: "admin" }, coordi)).status, 403);
  assert.equal((await api("POST", "/api/mod/invitaciones", { tipo: "moderador", edificio: "mujeres", rol: "coordinacion" }, coordi)).status, 403);
  assert.equal((await api("POST", "/api/mod/invitaciones", { tipo: "moderador", edificio: "mujeres", rol: "confianza" }, coordi)).status, 200);
  assert.equal(buzon.length, 0);

  const r = await invita({ correo: "  Persona.Uno@Ejemplo.ORG ", edificio: "mujeres", rol: "moderacion" }, coordi);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { ok: true, caducaEnDias: 7 }); // el enlace viaja solo por correo
  assert.equal(buzon.length, 1);
  assert.equal(buzon[0].para, "persona.uno@ejemplo.org");
  for (const m of buzon) assert.ok(!/adic|droga|moder|mujer/i.test(m.asunto + m.texto), "el correo no delata de qué va");
  const { sesion: nueva } = await altaConCodigo(api, codigoDe(buzon[0], "alta"), "Vera");
  assert.deepEqual((await api("GET", "/api/mod/yo", null, nueva)).json.roles, [{ edificio: "mujeres", rol: "moderacion" }]);
  // el enlace era de un uso
  assert.equal((await api("POST", "/api/mod/alta/opciones", { codigo: codigoDe(buzon[0], "alta"), alias: "Otra" })).status, 404);

  // el correo no está en claro en ninguna parte del almacén
  const todo = JSON.stringify(await store.list("")).toLowerCase();
  for (const trozo of ["persona.uno", "ejemplo.org", "a@ejemplo"]) assert.ok(!todo.includes(trozo), `aparece "${trozo}" en el almacén`);
  const claves = (await store.list("correo:")).map((x) => x.key);
  assert.equal(claves.length, 1);
  assert.match(claves[0], /^correo:[\w-]{43}$/);

  // la administración nombra coordinación; si la persona ya tiene cuenta, se le añade el rol y se le avisa
  const r2 = await invita({ correo: "persona.uno@ejemplo.org", edificio: "lgtbi", rol: "coordinacion" }, admin);
  assert.deepEqual(r2.json, { ok: true, caducaEnDias: 7 });
  assert.equal(buzon.length, 2);
  assert.ok(!/#\/alta\//.test(buzon[0].texto));
  assert.deepEqual((await api("GET", "/api/mod/yo", null, nueva)).json.roles, [{ edificio: "lgtbi", rol: "coordinacion" }, { edificio: "mujeres", rol: "moderacion" }]);
  // una coordinación no rebaja con una invitación el rol de alguien
  await invita({ correo: "persona.uno@ejemplo.org", edificio: "lgtbi", rol: "confianza" }, nueva);
  assert.equal((await store.get(`rol:${(await store.get(claves[0]))}:lgtbi`)).rol, "coordinacion");

  // sin EMAIL_PEPPER no se envía nada
  const sinPepper = createApp({ env: { ...env, EMAIL_PEPPER: "" }, store, fetchImpl: fakeLiveKit().fetchImpl, correo: { enviar: async () => assert.fail("no debe enviar") } });
  const res = await sinPepper(new Request("http://localhost:8787/api/mod/invitaciones/correo", { method: "POST", headers: { authorization: `Bearer ${admin}` }, body: JSON.stringify({ correo: "b@ejemplo.org", edificio: "mujeres", rol: "moderacion" }) }));
  assert.equal(res.status, 503);
});

test("personas moderadoras: lista sin correos, desactivar y quitar roles según quién lo pide", async () => {
  const { api, store, buzon } = await montar();
  const { sesion: admin } = await alta(api, store, "Raíz", "*", "admin");
  const { sesion: coordi } = await alta(api, store, "Coordi", "mujeres", "coordinacion");
  const { sesion: mod } = await alta(api, store, "Brisa", "mujeres", "moderacion");
  await alta(api, store, "Iris", "lgtbi", "moderacion");
  await api("POST", "/api/mod/invitaciones/correo", { correo: "confianza@ejemplo.org", edificio: "mujeres", rol: "confianza" }, coordi);
  await altaConCodigo(api, codigoDe(buzon[0], "alta"), "Nube");

  const todas = await api("GET", "/api/mod/personas", null, admin);
  assert.deepEqual(todas.json.personas.map((p) => p.alias), ["Brisa", "Coordi", "Iris", "Nube", "Raíz"]);
  assert.deepEqual(Object.keys(todas.json.personas[0]).sort(), ["alias", "conCorreo", "estado", "id", "roles"]);
  assert.ok(!JSON.stringify(todas.json).includes("ejemplo.org"));
  assert.equal(todas.json.personas.find((p) => p.alias === "Nube").conCorreo, true);
  // la coordinación ve solo su comunidad
  const suyas = await api("GET", "/api/mod/personas", null, coordi);
  assert.deepEqual(suyas.json.personas.map((p) => [p.alias, p.roles.map((r) => r.rol).join()]), [["Brisa", "moderacion"], ["Coordi", "coordinacion"], ["Nube", "confianza"]]);
  assert.equal((await api("GET", "/api/mod/personas", null, mod)).status, 403);
  assert.equal((await api("GET", "/api/mod/personas")).status, 401);

  const id = (alias) => todas.json.personas.find((p) => p.alias === alias).id;
  // desactivar: solo administración, y no a sí misma
  assert.equal((await api("POST", `/api/mod/personas/${id("Brisa")}/estado`, { estado: "inactiva" }, coordi)).status, 403);
  assert.equal((await api("POST", `/api/mod/personas/${id("Raíz")}/estado`, { estado: "inactiva" }, admin)).status, 409);
  assert.equal((await api("POST", `/api/mod/personas/${id("Brisa")}/estado`, { estado: "inactiva" }, admin)).status, 200);
  assert.equal((await api("GET", "/api/mod/yo", null, mod)).status, 403);
  assert.equal((await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, mod)).status, 403);
  assert.equal((await api("POST", `/api/mod/personas/${id("Brisa")}/estado`, { estado: "activa" }, admin)).status, 200);
  assert.equal((await api("GET", "/api/mod/yo", null, mod)).status, 200);

  // roles: la coordinación quita y cambia moderación y confianza de su comunidad, nada más
  const rol = (alias, cuerpo, s) => api("POST", `/api/mod/personas/${id(alias)}/rol`, cuerpo, s);
  assert.equal((await rol("Nube", { edificio: "mujeres", rol: "moderacion" }, coordi)).status, 200);
  assert.equal((await rol("Nube", { edificio: "mujeres", rol: "coordinacion" }, coordi)).status, 403);
  assert.equal((await rol("Iris", { edificio: "lgtbi", rol: null }, coordi)).status, 403);
  assert.equal((await rol("Coordi", { edificio: "mujeres", rol: null }, mod)).status, 403);
  assert.equal((await rol("Brisa", { edificio: "mujeres", rol: null }, coordi)).status, 200);
  assert.equal((await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, mod)).status, 403);
  // la administración nombra y quita coordinación, pero no se quita la administración a sí misma
  assert.equal((await rol("Coordi", { edificio: "mujeres", rol: null }, coordi)).status, 403);
  assert.equal((await rol("Iris", { edificio: "lgtbi", rol: "coordinacion" }, admin)).status, 200);
  assert.equal((await rol("Coordi", { edificio: "mujeres", rol: null }, admin)).status, 200);
  assert.equal((await api("GET", "/api/mod/personas", null, coordi)).status, 403);
  assert.equal((await rol("Raíz", { edificio: "*", rol: null }, admin)).status, 409);
});

test("enlace de acceso por correo: de un uso, misma respuesta exista o no el correo, límite por hora y passkey nueva", async () => {
  const { api, store, buzon } = await montar();
  const { sesion: admin } = await alta(api, store, "Raíz", "*", "admin");
  await api("POST", "/api/mod/invitaciones/correo", { correo: "vera@ejemplo.org", edificio: "mujeres", rol: "moderacion" }, admin);
  await altaConCodigo(api, codigoDe(buzon[0], "alta"), "Vera");
  buzon.length = 0;

  const existe = await api("POST", "/api/mod/enlace", { correo: "Vera@ejemplo.org" });
  const noExiste = await api("POST", "/api/mod/enlace", { correo: "nadie@ejemplo.org" });
  assert.equal(existe.status, 200);
  assert.deepEqual([noExiste.status, noExiste.json], [existe.status, existe.json]); // no se revela quién modera
  assert.equal((await api("POST", "/api/mod/enlace", { correo: "ni-correo" })).status, 400);
  assert.equal(buzon.length, 1);
  assert.equal(buzon[0].para, "vera@ejemplo.org");
  assert.ok(!/adic|droga|moder/i.test(buzon[0].asunto + buzon[0].texto));

  // el enlace caduca a los 15 minutos e inicia sesión una sola vez
  const codigo = codigoDe(buzon[0], "acceso");
  const guardado = [...store.data].find(([k]) => k.startsWith("magico:"));
  assert.ok(Math.abs(guardado[1].exp - Math.floor(Date.now() / 1000) - 15 * 60) <= 2);
  assert.ok(!guardado[0].includes(codigo)); // se guarda su hash, no el código
  assert.equal((await api("POST", "/api/mod/enlace/canjear", { codigo: "x".repeat(32) })).status, 404);
  const c = await api("POST", "/api/mod/enlace/canjear", { codigo });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(c.json.alias, "Vera");
  assert.equal((await api("GET", "/api/mod/yo", null, c.json.sesion)).json.alias, "Vera");
  assert.ok([404, 409].includes((await api("POST", "/api/mod/enlace/canjear", { codigo })).status));

  // con esa sesión registra una passkey nueva en el dispositivo (recuperación) y ya entra con ella
  const nuevo = softAuthenticator();
  assert.equal((await api("POST", "/api/mod/passkey/opciones", {})).status, 401);
  const o = await api("POST", "/api/mod/passkey/opciones", {}, c.json.sesion);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(o.json.options.excludeCredentials.length, 1);
  const v = await api("POST", "/api/mod/passkey/verificar", { reto: o.json.reto, respuesta: nuevo.register(o.json.options) }, c.json.sesion);
  assert.equal(v.status, 200, JSON.stringify(v.json));
  // el reto de una cuenta no sirve para otra
  assert.equal((await api("POST", "/api/mod/passkey/verificar", { reto: o.json.reto, respuesta: softAuthenticator().register(o.json.options) }, admin)).status, 400);
  const eo = await api("POST", "/api/mod/entrar/opciones");
  const ev = await api("POST", "/api/mod/entrar/verificar", { reto: eo.json.reto, respuesta: nuevo.authenticate(eo.json.options) });
  assert.equal(ev.status, 200, JSON.stringify(ev.json));
  assert.equal(ev.json.alias, "Vera");

  // límite: 3 enlaces por correo y hora. La respuesta no cambia; simplemente no se envía el cuarto.
  for (let i = 0; i < 4; i++) assert.deepEqual((await api("POST", "/api/mod/enlace", { correo: "vera@ejemplo.org" })).json, existe.json);
  assert.equal(buzon.length, 3);
  for (let i = 0; i < 5; i++) await api("POST", "/api/mod/enlace", { correo: "nadie@ejemplo.org" });
  assert.equal(buzon.length, 3);
  // el contador se guarda por HMAC, con caducidad, y tampoco deja el correo en claro
  const todo = JSON.stringify(await store.list("")).toLowerCase();
  assert.ok(!todo.includes("ejemplo.org"));
  assert.equal((await store.list("intentos:")).length, 2);

  // una cuenta desactivada no recibe enlace (y la respuesta sigue siendo la misma)
  const { sesion: otra } = await alta(api, store, "Coordi", "mujeres", "coordinacion");
  await api("POST", "/api/mod/invitaciones/correo", { correo: "sol@ejemplo.org", edificio: "mujeres", rol: "confianza" }, otra);
  await altaConCodigo(api, codigoDe(buzon[0], "alta"), "Sol");
  const personas = (await api("GET", "/api/mod/personas", null, admin)).json.personas;
  await api("POST", `/api/mod/personas/${personas.find((p) => p.alias === "Sol").id}/estado`, { estado: "inactiva" }, admin);
  buzon.length = 0;
  assert.deepEqual((await api("POST", "/api/mod/enlace", { correo: "sol@ejemplo.org" })).json, existe.json);
  assert.equal(buzon.length, 0);
});

test("persona de confianza: abre la diaria, modera dentro, cuenta como moderación presente y no abre emergencias", async () => {
  const { api, store, lk } = await montar();
  const { sesion: confianza } = await alta(api, store, "Nube", "adicciones", "confianza");
  const { sesion: mod } = await alta(api, store, "Brisa", "adicciones", "moderacion");

  assert.equal((await api("POST", "/api/mod/salas/adicciones-emergencia/abrir", { motivo: "cuesta" }, confianza)).status, 403);
  assert.equal((await api("POST", "/api/mod/salas/mujeres-1/abrir", {}, confianza)).status, 403);
  assert.equal((await api("POST", "/api/mod/invitaciones", { tipo: "moderador", edificio: "adicciones" }, confianza)).status, 403);

  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, confianza);
  assert.equal(ab.status, 200, JSON.stringify(ab.json));
  assert.equal(ab.json.rol, "confianza");
  const yo = await lk.join(ab.json.token);
  assert.equal(yo.attributes.rol, "confianza"); // etiqueta "confianza" en la sala
  assert.ok(yo.video.canPublishSources.includes("camera"));

  // con solo confianza dentro la sala sigue abierta pasada la gracia (cuenta como moderación presente)
  const est = await store.get("estado:adicciones-1");
  await store.put("estado:adicciones-1", { ...est, vistaMod: est.vistaMod - 6 * 60, desde: est.desde - 6 * 60 });
  const otraApp = createApp({ env, store, fetchImpl: lk.fetchImpl });
  const r = await otraApp(new Request("http://localhost:8787/api/salas/adicciones-1"));
  assert.equal((await r.json()).sala.abierta, true);

  // dentro: deja pasar, silencia, pausa el micro y expulsa
  const e = await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Luna", dispositivo: dispositivo() });
  await lk.join(e.json.token, { camara: true });
  const estado = await api("GET", "/api/mod/salas/adicciones-1/estado", null, confianza);
  assert.equal(estado.json.participantes.find((p) => p.apodo === "Nube").rol, "confianza");
  const luna = estado.json.participantes.find((p) => p.apodo === "Luna");
  const accion = (cuerpo, s = confianza) => api("POST", "/api/mod/salas/adicciones-1/accion", cuerpo, s);
  assert.equal((await accion({ accion: "silenciar", identidad: luna.identidad })).status, 200);
  assert.equal((await accion({ accion: "bloquear_micro", identidad: luna.identidad })).status, 200);
  assert.equal((await accion({ accion: "bloquear_camara", identidad: luna.identidad })).status, 200);
  assert.equal((await accion({ accion: "modo", modo: "con_llamada" })).status, 200);
  const e2 = await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Sol", dispositivo: dispositivo() });
  assert.equal((await accion({ accion: "admitir", ticket: e2.json.ticket })).status, 200);
  assert.equal((await accion({ accion: "expulsar", identidad: luna.identidad })).status, 200);
  // no crea códigos de apoyo
  assert.equal((await api("POST", "/api/mod/salas/adicciones-1/apoyo", {}, confianza)).status, 403);

  // cerrar para todo el mundo: solo si es la única persona con rol en la sala
  const abMod = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, mod);
  const m = await lk.join(abMod.json.token);
  const cerrar = await api("POST", "/api/mod/salas/adicciones-1/cerrar", {}, confianza);
  assert.equal(cerrar.status, 403);
  assert.equal((await api("GET", "/api/salas/adicciones-1")).json.sala.abierta, true);
  lk.rooms.get(m.video.room).delete(m.sub);
  assert.equal((await api("POST", "/api/mod/salas/adicciones-1/cerrar", {}, confianza)).status, 200);
  assert.equal((await api("GET", "/api/salas/adicciones-1")).json.sala.abierta, false);
});

test("sala autogestionada: solo donde se permite y a su hora, sin cámara, con expulsión por voto y toma de control", async () => {
  const { api, store, lk } = await montar();
  const { sesion: mod } = await alta(api, store, "Brisa", "*", "coordinacion");
  const abre = (sala, apodo = "Luna", disp = dispositivo()) => api("POST", `/api/salas/${sala}/autogestion`, { apodo, dispositivo: disp });
  const publica = async (sala) => (await api("GET", `/api/salas/${sala}`)).json.sala;

  // fuera de su hora no se puede, y el directorio no lo ofrece
  await reunionEmpezada(store, "adicciones-1", -180);
  assert.equal((await publica("adicciones-1")).autogestionable, undefined);
  assert.equal((await abre("adicciones-1")).status, 409);
  await reunionEmpezada(store, "adicciones-1", 20); // pasados los 15 minutos
  assert.equal((await abre("adicciones-1")).status, 409);

  // a su hora: no en comunidades que no lo permiten, ni con llamada en la puerta, ni la de emergencia
  for (const sala of ["adicciones-1", "mujeres-1", "tlp-1"]) await reunionEmpezada(store, sala, 5);
  assert.equal((await store.get("edificio:mujeres")).autogestion, false);
  assert.equal((await abre("mujeres-1")).status, 409);
  assert.equal((await store.get("edificio:tlp-y-adiccion")).autogestion, true);
  assert.equal((await abre("tlp-1")).status, 409); // con llamada: no aplica
  assert.equal((await publica("tlp-1")).autogestionable, undefined);
  assert.equal((await abre("adicciones-emergencia")).status, 409);
  assert.equal((await publica("adicciones-1")).autogestionable, true);
  assert.equal((await abre("adicciones-1", "admin")).status, 400); // el apodo se valida igual

  // la primera persona la abre: micro sí, cámara no
  const dispLuna = dispositivo();
  const a = await abre("adicciones-1", "Luna", dispLuna);
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual([a.json.estado, a.json.autogestion], ["dentro", true]);
  const luna = await lk.join(a.json.token);
  assert.deepEqual(luna.video.canPublishSources, ["microphone"]);
  assert.equal(luna.attributes.rol, "publico");

  // el directorio lo dice claro; termina cuando la reunión, sin Cafelito
  const sala = await publica("adicciones-1");
  assert.deepEqual([sala.abierta, sala.autogestion, sala.modo, sala.fase, sala.autogestionable], [true, true, "abierta", "reunion", undefined]);
  const fin = Date.parse(sala.finPrevisto) - Date.now();
  assert.ok(fin > 113 * 60000 && fin < 116 * 60000, `termina con la reunión (${Math.round(fin / 60000)} min)`);
  const dir = (await api("GET", "/api/edificios")).json.edificios.find((e) => e.slug === "adicciones");
  assert.equal(dir.listado.find((s) => s.id === "adicciones-1").autogestion, true);
  assert.ok(!JSON.stringify(dir).includes((await store.get("estado:adicciones-1")).sesion));

  // el resto entra por la puerta de siempre, también sin cámara
  const gente = {};
  for (const apodo of ["Sol", "Mar", "Río", "Trol"]) {
    const disp = dispositivo();
    const e = await api("POST", "/api/salas/adicciones-1/entrar", { apodo, dispositivo: disp });
    assert.equal(e.json.estado, "dentro");
    const c = await lk.join(e.json.token);
    assert.deepEqual(c.video.canPublishSources, ["microphone"]);
    gente[apodo] = { disp, id: e.json.identidad, room: c.video.room };
  }
  gente.Luna = { disp: dispLuna, id: a.json.identidad };
  const vota = (quien, contra, extra = {}) => api("POST", "/api/salas/adicciones-1/voto", { dispositivo: gente[quien].disp, identidad: gente[quien].id, contra: gente[contra]?.id ?? contra, ...extra });

  // con sala autogestionada sigue abierta pasada la gracia mientras quede alguien (no hace falta moderación)
  const est = await store.get("estado:adicciones-1");
  await store.put("estado:adicciones-1", { ...est, vistaMod: est.vistaMod - 6 * 60 });
  const otraApp = createApp({ env, store, fetchImpl: lk.fetchImpl });
  assert.equal((await (await otraApp(new Request("http://localhost:8787/api/salas/adicciones-1"))).json()).sala.autogestion, true);

  // votos: 5 personas → hacen falta 3 de dispositivos distintos
  assert.equal((await vota("Sol", "Sol")).status, 400);
  assert.equal((await vota("Sol", "m_noexiste")).status, 404); // contra moderación o confianza no hay voto posible
  assert.equal((await api("POST", "/api/salas/adicciones-1/voto", { dispositivo: dispositivo(), identidad: gente.Sol.id, contra: gente.Trol.id })).status, 403);
  assert.equal((await api("POST", "/api/salas/adicciones-1/voto", { dispositivo: gente.Sol.disp, identidad: "p_inventada", contra: gente.Trol.id })).status, 403);
  assert.deepEqual((await vota("Sol", "Trol")).json, { votos: 1, necesarios: 3, fuera: false });
  assert.deepEqual((await vota("Sol", "Trol")).json, { votos: 1, necesarios: 3, fuera: false }); // repetir no suma
  assert.deepEqual((await vota("Mar", "Trol")).json, { votos: 2, necesarios: 3, fuera: false });
  assert.ok(lk.rooms.get(gente.Trol.room).has(gente.Trol.id));
  // del voto solo queda el HMAC del dispositivo, por sesión: ni apodos ni el identificador del dispositivo
  const votos = await store.list("voto:");
  assert.equal(votos.length, 2);
  assert.ok(votos.every((v) => v.key.startsWith(`voto:${est.sesion}:${gente.Trol.id}:`) && !v.key.includes(gente.Sol.disp) && !v.key.includes(gente.Mar.disp)));
  assert.deepEqual((await vota("Luna", "Trol")).json, { votos: 3, necesarios: 3, fuera: true });
  assert.equal(lk.rooms.get(gente.Trol.room).has(gente.Trol.id), false);
  assert.equal((await store.list("voto:")).length, 0);
  // sale con veto para la sesión, y la sala sigue de entrada libre (no hay nadie que abra la puerta)
  assert.equal((await api("POST", "/api/salas/adicciones-1/entrar", { apodo: "Trol2", dispositivo: gente.Trol.disp })).status, 403);
  assert.equal((await abre("adicciones-1", "Trol3", gente.Trol.disp)).status, 403);
  assert.equal((await publica("adicciones-1")).modo, "abierta");
  // con 4 personas basta la mitad (2)
  assert.deepEqual((await vota("Sol", "Río")).json, { votos: 1, necesarios: 2, fuera: false });

  // llega la moderación: toma el control, la sala pasa a modo normal y ya no se vota
  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, mod);
  assert.equal(ab.status, 200, JSON.stringify(ab.json));
  await lk.join(ab.json.token);
  assert.equal((await store.get("estado:adicciones-1")).sesion, est.sesion); // misma sesión, misma gente
  assert.equal((await publica("adicciones-1")).autogestion, undefined);
  assert.equal((await vota("Mar", "Río")).status, 409);
  assert.ok(lk.rooms.get(gente["Río"].room).has(gente["Río"].id));
  const registro = (await store.list(`registro:${est.sesion}:`)).map((x) => x.value.accion);
  assert.deepEqual(registro, ["abrir_autogestion", "expulsar_por_voto", "tomar_control"]);
  assert.ok(!/Trol|Luna|Sol/.test(JSON.stringify(await store.list("registro:"))));
});

test("sala autogestionada: una persona de confianza que entra toma el control, y vacía se cierra sola", async () => {
  const { api, store, lk } = await montar();
  const { sesion: confianza } = await alta(api, store, "Nube", "adicciones", "confianza");
  await reunionEmpezada(store, "adicciones-1", 2);
  const a = await api("POST", "/api/salas/adicciones-1/autogestion", { apodo: "Luna", dispositivo: dispositivo() });
  const luna = await lk.join(a.json.token);
  const est = await store.get("estado:adicciones-1");
  assert.equal(est.autogestion, true);

  // vacía durante más de 5 minutos: se cierra
  lk.rooms.get(luna.video.room).delete(luna.sub);
  await store.put("estado:adicciones-1", { ...est, vistaMod: est.vistaMod - 6 * 60 });
  const app2 = createApp({ env, store, fetchImpl: lk.fetchImpl });
  assert.equal((await (await app2(new Request("http://localhost:8787/api/salas/adicciones-1"))).json()).sala.abierta, false);

  // se abre otra vez y entra una persona de confianza: la API lo detecta al consultar y la sala pasa a modo normal
  const b = await api("POST", "/api/salas/adicciones-1/autogestion", { apodo: "Sol", dispositivo: dispositivo() });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  await lk.join(b.json.token);
  const ab = await api("POST", "/api/mod/salas/adicciones-1/abrir", {}, confianza);
  assert.equal(ab.json.rol, "confianza");
  await lk.join(ab.json.token);
  const sala = (await api("GET", "/api/salas/adicciones-1")).json.sala;
  assert.deepEqual([sala.abierta, sala.autogestion], [true, undefined]);
});

// ---------- bloque 3: aviso anónimo del voto, pase del chat y muro de gratitud ----------

test("voto en sala autogestionada: toda la sala recibe un aviso anónimo con el recuento", async () => {
  const { api, store, lk } = await montar();
  await reunionEmpezada(store, "adicciones-1", 3);
  const gente = {};
  for (const apodo of ["Luna", "Sol", "Trol"]) {
    const disp = dispositivo();
    const r = await api("POST", `/api/salas/adicciones-1/${apodo === "Luna" ? "autogestion" : "entrar"}`, { apodo, dispositivo: disp });
    await lk.join(r.json.token);
    gente[apodo] = { disp, id: r.json.identidad };
  }
  const avisos = () => lk.calls.filter((c) => c.method === "SendData").map((c) => ({ topic: c.body.topic, kind: c.body.kind, ...JSON.parse(Buffer.from(c.body.data, "base64").toString("utf8")) }));
  const vota = (quien) => api("POST", "/api/salas/adicciones-1/voto", { dispositivo: gente[quien].disp, identidad: gente[quien].id, contra: gente.Trol.id });

  assert.deepEqual((await vota("Luna")).json, { votos: 1, necesarios: 2, fuera: false });
  assert.deepEqual(avisos(), [{ topic: "edificios", kind: "RELIABLE", t: "voto", contra: gente.Trol.id, apodo: "Trol", votos: 1, necesarios: 2, fuera: false }]);
  // el aviso no dice quién lo ha pedido: ni identidad, ni apodo, ni dispositivo
  const crudo = JSON.stringify(avisos());
  for (const dato of [gente.Luna.id, gente.Luna.disp, "Luna"]) assert.ok(!crudo.includes(dato));
  assert.deepEqual((await vota("Sol")).json, { votos: 2, necesarios: 2, fuera: true });
  assert.deepEqual(avisos()[1], { topic: "edificios", kind: "RELIABLE", t: "voto", contra: gente.Trol.id, apodo: "Trol", votos: 2, necesarios: 2, fuera: true });
});

test("pase del chat: JWT corto con las comunidades de quien modera, firmado con CHAT_SECRET", async () => {
  const { api, store } = await montar();
  const { sesion: admin } = await alta(api, store, "Raíz", "*", "admin");
  const { sesion: mod } = await alta(api, store, "Brisa", "mujeres", "moderacion");
  const { sesion: confianza } = await alta(api, store, "Nube", "lgtbi", "confianza");
  await store.put(`rol:${(await verify(confianza, env.SESSION_SECRET)).sub}:adicciones`, { rol: "moderacion" });

  assert.equal((await api("POST", "/api/mod/chat/pase", {})).status, 401);
  const r = await api("POST", "/api/mod/chat/pase", {}, mod);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.edificios, r.json.caducaEnSegundos], [["mujeres"], 7200]);
  const datos = await verify(r.json.pase, env.CHAT_SECRET);
  assert.deepEqual([datos.typ, datos.alias, datos.edificios, datos.exp - datos.iat], ["chat-mod", "Brisa", ["mujeres"], 7200]);
  assert.equal(JSON.parse(Buffer.from(r.json.pase.split(".")[0], "base64url").toString()).alg, "HS256");
  // no vale como sesión de moderación, ni una sesión vale como pase
  assert.equal(await verify(r.json.pase, env.SESSION_SECRET), null);
  assert.equal((await api("GET", "/api/mod/yo", null, r.json.pase)).status, 401);

  const c = await api("POST", "/api/mod/chat/pase", {}, confianza);
  assert.deepEqual(c.json.edificios.sort(), ["adicciones", "lgtbi"]);
  const a = await api("POST", "/api/mod/chat/pase", {}, admin);
  assert.equal(a.json.edificios.length, 6); // un rol de toda la plataforma lleva todas las comunidades
  assert.ok(!a.json.edificios.includes("*"));

  // cuenta desactivada: sin pase. Sin CHAT_SECRET: 503.
  const personas = (await api("GET", "/api/mod/personas", null, admin)).json.personas;
  await api("POST", `/api/mod/personas/${personas.find((p) => p.alias === "Brisa").id}/estado`, { estado: "inactiva" }, admin);
  assert.equal((await api("POST", "/api/mod/chat/pase", {}, mod)).status, 403);
  const sinSecreto = createApp({ env: { ...env, CHAT_SECRET: "" }, store, fetchImpl: fakeLiveKit().fetchImpl });
  const res = await sinSecreto(new Request("http://localhost:8787/api/mod/chat/pase", { method: "POST", headers: { authorization: `Bearer ${admin}` }, body: "{}" }));
  assert.equal(res.status, 503);
});

test("muro de gratitud: compartir, leer, límite diario, reportar y moderar por comunidad, sin datos personales", async () => {
  const { api, store } = await montar();
  const { sesion: modMujeres } = await alta(api, store, "Brisa", "mujeres", "moderacion");
  const { sesion: confianza } = await alta(api, store, "Nube", "adicciones", "confianza");
  const disp = dispositivo();
  const comparte = (slug, cuerpo) => api("POST", `/api/edificios/${slug}/muro`, { seudonimo: "Luna", dispositivo: disp, ...cuerpo });

  assert.deepEqual((await api("GET", "/api/edificios/adicciones/muro")).json, { entradas: [], dias: 30, largo: 280 });
  assert.equal((await api("GET", "/api/edificios/no-existe/muro")).status, 404);
  assert.equal((await comparte("no-existe", { texto: "Hola" })).status, 404);

  // validación del texto y del seudónimo
  assert.equal((await comparte("adicciones", { texto: "   " })).json.error, "texto_vacio");
  assert.equal((await comparte("adicciones", { texto: "…!!" })).json.error, "texto_vacio");
  assert.equal((await comparte("adicciones", { texto: "a".repeat(281) })).json.error, "texto_largo");
  for (const texto of ["Escríbeme a luna@ejemplo.org", "Llámame al 600 11 22 33", "Mira https://ejemplo.org", "www.ejemplo.org es mi web"]) {
    assert.equal((await comparte("adicciones", { texto })).json.error, "sin_contactos", texto);
  }
  assert.equal((await comparte("adicciones", { texto: "Gracias", seudonimo: "Moderación" })).status, 400);
  assert.equal((await comparte("adicciones", { texto: "Gracias", dispositivo: "corto" })).status, 400);
  assert.equal((await store.list("muro:")).length, 0);
  assert.equal((await store.list("tope:")).length, 0); // lo rechazado no gasta el cupo del día

  const r = await comparte("adicciones", { texto: "  Por mi hermana,\n que  no se rindió \u200b " });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(Object.keys(r.json.entrada).sort(), ["creado", "id", "seudonimo", "texto"]);
  assert.equal(r.json.entrada.texto, "Por mi hermana, que no se rindió");
  await comparte("adicciones", { texto: "Por 24 horas más" });
  await comparte("mujeres", { texto: "Por este círculo" });

  // cada comunidad tiene su muro; lo más reciente, arriba
  const casa = await api("GET", "/api/edificios/adicciones/muro");
  assert.deepEqual(casa.json.entradas.map((e) => e.texto), ["Por 24 horas más", "Por mi hermana, que no se rindió"]);
  assert.deepEqual(Object.keys(casa.json.entradas[0]).sort(), ["creado", "id", "seudonimo", "texto"]);
  assert.deepEqual((await api("GET", "/api/edificios/mujeres/muro")).json.entradas.map((e) => e.texto), ["Por este círculo"]);

  // se guarda con caducidad de 30 días y sin nada del dispositivo
  const guardadas = [...store.data].filter(([k]) => k.startsWith("muro:"));
  assert.equal(guardadas.length, 3);
  for (const [k, v] of guardadas) {
    assert.match(k, /^muro:(adicciones|mujeres):\d{14}-[\w-]+$/);
    assert.ok(Math.abs(v.exp - Math.floor(Date.now() / 1000) - 30 * 86400) <= 2);
    assert.deepEqual(Object.keys(v.v).sort(), ["creado", "id", "oculto", "reportes", "seudonimo", "texto"]);
  }
  assert.ok(!JSON.stringify(await store.list("")).includes(disp));

  // límite: 5 al día por dispositivo (entre todas las comunidades); otro dispositivo no se ve afectado
  await comparte("adicciones", { texto: "Cuatro" });
  await comparte("adicciones", { texto: "Cinco" });
  const sexto = await comparte("adicciones", { texto: "Seis" });
  assert.deepEqual([sexto.status, sexto.json.error], [429, "muro_limite"]);
  assert.equal((await comparte("lgtbi", { texto: "Otra persona", dispositivo: dispositivo(), seudonimo: "Sol" })).status, 200);

  // reportar: una vez por dispositivo; no oculta nada por sí solo
  const id = r.json.entrada.id;
  const reporta = (d) => api("POST", `/api/edificios/adicciones/muro/${id}/reportar`, { dispositivo: d });
  const otro = dispositivo();
  assert.equal((await reporta(otro)).status, 200);
  assert.equal((await reporta(otro)).status, 200);
  assert.equal((await reporta(dispositivo())).status, 200);
  assert.equal((await store.get(`muro:adicciones:${id}`)).reportes, 2);
  assert.equal((await api("POST", `/api/edificios/mujeres/muro/${id}/reportar`, { dispositivo: otro })).status, 404);
  assert.equal((await api("GET", "/api/edificios/adicciones/muro")).json.entradas.length, 4);
  assert.ok(!JSON.stringify(await store.list("")).includes(otro));

  // moderar: solo quien modera esa comunidad (también la persona de confianza)
  const ruta = `/api/mod/edificios/adicciones/muro`;
  assert.equal((await api("GET", ruta)).status, 401);
  assert.equal((await api("GET", ruta, null, modMujeres)).status, 403);
  assert.equal((await api("POST", `${ruta}/${id}`, { accion: "ocultar" }, modMujeres)).status, 403);
  const cola = await api("GET", ruta, null, confianza);
  assert.equal(cola.status, 200);
  assert.equal(cola.json.entradas.find((e) => e.id === id).reportes, 2);
  assert.equal((await api("POST", `${ruta}/${id}`, { accion: "borrar" }, confianza)).status, 400);
  assert.equal((await api("POST", `${ruta}/${id}`, { accion: "ocultar" }, confianza)).status, 200);
  assert.ok(!(await api("GET", "/api/edificios/adicciones/muro")).json.entradas.some((e) => e.id === id));
  assert.equal((await api("GET", ruta, null, confianza)).json.entradas.find((e) => e.id === id).oculto, true);
  assert.equal((await reporta(dispositivo())).status, 404); // lo oculto ya no se puede reportar
  // ocultar no alarga la vida de la entrada
  const trasOcultar = store.data.get(`muro:adicciones:${id}`);
  assert.ok(trasOcultar.exp <= Math.floor(Date.now() / 1000) + 30 * 86400);
  assert.equal((await api("POST", `${ruta}/${id}`, { accion: "mostrar" }, confianza)).status, 200);
  assert.ok((await api("GET", "/api/edificios/adicciones/muro")).json.entradas.some((e) => e.id === id));
  // el registro guarda la acción y el alias de quien modera, no el texto ni el seudónimo
  const registro = (await store.list("registro:muro-adicciones:")).map((x) => x.value);
  assert.deepEqual(registro.map((x) => x.accion), ["muro_ocultar", "muro_mostrar"]);
  assert.ok(!/hermana|Luna/.test(JSON.stringify(registro)));

  // comunidad oculta o por invitación
  const e = await store.get("edificio:lgtbi");
  await store.put("edificio:lgtbi", { ...e, acceso: "por_invitacion" });
  assert.equal((await api("GET", "/api/edificios/lgtbi/muro")).status, 403);
  assert.equal((await comparte("lgtbi", { texto: "Sin llave", dispositivo: dispositivo() })).status, 403);
  const llave = await sign({ typ: "llave", edificio: "lgtbi" }, env.SESSION_SECRET, { ttlSeconds: 600 });
  assert.equal((await api("GET", "/api/edificios/lgtbi/muro", null, llave)).json.entradas.length, 1);
  assert.equal((await api("GET", "/api/edificios/lgtbi/muro", null, await sign({ typ: "llave", edificio: "mujeres" }, env.SESSION_SECRET, { ttlSeconds: 600 }))).status, 403);
  await store.put("edificio:lgtbi", { ...e, estado: "oculto" });
  assert.equal((await api("GET", "/api/edificios/lgtbi/muro", null, llave)).status, 404);
});
