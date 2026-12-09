// MODO DEMOSTRACIÓN · solo para desarrollo. Se activa con DEMO=1 en el servidor local
// (npm run demo) y NUNCA en producción: nada de esto se importa desde api/ ni desde web/.
//
// Qué hace:
//  - Usa un almacén en memoria (no toca .datos-local.json).
//  - Simula LiveKit: la API cree que hay salas con gente, y el navegador recibe un LiveKit falso
//    (scripts/demo/livekit-falso.js) en lugar de vendor/livekit-client.umd.js. No hay audio ni vídeo.
//  - Abre la Casa común en reunión (le quedan 8 min), Mujeres en recuperación en Cafelito con dos
//    personas en la puerta, y una reunión de emergencia en LGTBI+ (DEMO_SIN_EMERGENCIA=1 la omite).
//    DEMO_VACIA=1 no abre nada: para ver el estado "no hay nada abierto".
//  - /demo/moderar inicia sesión como moderación de demostración (sin passkey).

import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sign, randomId, hmac } from "../api/jwt.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const ahora = () => Math.floor(Date.now() / 1000);
const claims = (token) => JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));

/** LiveKit simulado: lo justo de la API de salas que usa api/livekit.js. */
export function liveKitFalso() {
  const rooms = new Map(); // nombre -> Map(identidad -> participante)
  const avisos = new Map(); // nombre -> mensajes de datos del servidor a la sala
  const noEsta = () => new Response(JSON.stringify({ code: "not_found", msg: "not found" }), { status: 404 });
  async function fetchImpl(url, init) {
    const metodo = String(url).split("/").pop();
    const body = JSON.parse(init.body);
    const room = rooms.get(body.room);
    const p = room?.get(body.identity);
    switch (metodo) {
      case "ListParticipants": return room ? Response.json({ participants: [...room.values()] }) : noEsta();
      case "GetParticipant": return p ? Response.json(p) : noEsta();
      case "RemoveParticipant": if (!p) return noEsta(); room.delete(body.identity); return Response.json({});
      case "MutePublishedTrack": {
        const t = p?.tracks.find((x) => x.sid === body.track_sid);
        if (!t) return noEsta();
        t.muted = body.muted; return Response.json({ track: t });
      }
      case "UpdateParticipant": if (!p) return noEsta(); p.permission = body.permission; return Response.json(p);
      case "DeleteRoom": if (!room) return noEsta(); rooms.delete(body.room); avisos.delete(body.room); return Response.json({});
      case "SendData": if (!room) return noEsta(); avisos.set(body.room, [...(avisos.get(body.room) ?? []), { data: body.data, topic: body.topic }]); return Response.json({});
      default: return new Response("{}", { status: 404 });
    }
  }
  function entra(room, identity, name, rol, { micro = false, camara = false } = {}) {
    if (!rooms.has(room)) rooms.set(room, new Map());
    const p = { identity, name, attributes: { rol }, tracks: [] };
    rooms.get(room).set(identity, p);
    pista(p, "MICROPHONE", micro);
    pista(p, "CAMERA", camara);
    return p;
  }
  function pista(p, source, activa) {
    p.tracks = p.tracks.filter((t) => t.source !== source);
    if (activa) p.tracks.push({ sid: `TR_${p.identity}_${source}`, source, muted: false });
  }
  return { fetchImpl, rooms, avisos, entra, pista };
}

/** Prepara los datos de demostración y devuelve el manejador de las rutas /demo/* del servidor local. */
export async function montaDemo({ env, store, lk, correo }) {
  const abrir = async (salaId, modo, extra, gente, enPuerta = []) => {
    const estado = { abierta: true, sesion: randomId(8), sal: randomId(16), modo, desde: ahora(), vistaMod: ahora(), fase: "reunion", alargado: 0, ...extra };
    await store.put(`estado:${salaId}`, estado);
    const room = `${salaId}--${estado.sesion}`;
    for (const [nombre, rol, opciones] of gente) {
      const id = `${rol === "publico" ? "p" : "m"}_${randomId(9)}`;
      lk.entra(room, id, nombre, rol, opciones);
      if (rol === "publico") await store.put(`part:${estado.sesion}:${id}`, { hashDisp: randomId(8), micro: true, camara: true }, { ttlSeconds: 12 * 3600 });
    }
    for (const apodo of enPuerta) {
      await store.put(`puerta:demo${randomId(6)}`, { sala: salaId, sesion: estado.sesion, apodo, hashDisp: randomId(8), estado: "esperando", desde: ahora() - 70, visto: ahora(), demo: true }, { ttlSeconds: 3600 });
    }
  };
  if (process.env.DEMO_VACIA !== "1") {
  // Casa común: reunión a la que le quedan 8 minutos (para ver el aviso de final en el panel).
  if (process.env.DEMO_AUTOGESTION !== "1") await abrir("adicciones-1", "abierta", { finPrevisto: ahora() + 8 * 60 },
    [["Nico", "moderacion", { micro: true }], ["Luna", "publico", { micro: true }], ["Sol de noche", "publico", {}], ["Río", "publico", { micro: true, camara: true }]]);
  // Mujeres: Cafelito recién abierto, con dos personas en la puerta.
  await abrir("mujeres-1", "con_llamada", { fase: "cafelito", cafelitoDesde: ahora(), finPrevisto: ahora() + 60 * 60 },
    [["Alba", "moderacion", { micro: true }], ["Marea", "publico", {}], ["Vera", "publico", { micro: true }]], ["Rocío", "Ana"]);
  // LGTBI+: reunión de emergencia abierta (la diaria está cerrada).
  if (process.env.DEMO_SIN_EMERGENCIA !== "1") {
    await abrir("lgtbi-emergencia", "con_llamada", { motivo: "cuesta", finPrevisto: ahora() + 50 * 60 },
      [["Iris", "moderacion", { micro: true }], ["Kai", "publico", { micro: true }]]);
  }
  }
  // DEMO_AUTOGESTION=1: en Casa común es la hora de la reunión y no ha llegado la moderación (se puede empezar sin ella).
  if (process.env.DEMO_AUTOGESTION === "1") {
    const d = new Date(Date.now() - 3 * 60000);
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
    const sala = await store.get("sala:adicciones-1");
    await store.put("sala:adicciones-1", { ...sala, horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: `${p.hour}:${p.minute}`, minutos: 120, tz: "Europe/Madrid" }] });
  }
  // Brisa tiene correo (solo su HMAC), para probar el enlace de acceso: brisa@ejemplo.org
  if (env.EMAIL_PEPPER) {
    const h = await hmac(env.EMAIL_PEPPER, "brisa@ejemplo.org");
    await store.put(`correo:${h}`, "demo");
  }
  // Quien espera en la puerta deja de verse si no pregunta: la demo mantiene viva a su gente.
  setInterval(async () => {
    for (const { key, value } of await store.list("puerta:")) {
      if (value.demo && value.estado === "esperando") await store.put(key, { ...value, visto: ahora() }, { ttlSeconds: 3600 });
    }
  }, 10000).unref();

  await store.put("mod:demo", { id: "demo", alias: "Brisa", estado: "activa", creada: new Date().toISOString(), invitadaPor: null, correo: "demo" });
  await store.put("rol:demo:*", { rol: "coordinacion" });
  // Administración de la plataforma de demostración, y una persona de confianza para ver la lista.
  await store.put("mod:demoadmin", { id: "demoadmin", alias: "Faro", estado: "activa", creada: new Date().toISOString(), invitadaPor: null });
  await store.put("rol:demoadmin:*", { rol: "admin" });
  await store.put("mod:democonf", { id: "democonf", alias: "Nube", estado: "activa", creada: new Date().toISOString(), invitadaPor: "demoadmin" });
  await store.put("rol:democonf:adicciones", { rol: "confianza" });
  await store.put("rol:democonf:juego-y-drogas", { rol: "moderacion" });
  const sesionAdmin = await sign({ typ: "mod", sub: "demoadmin", alias: "Faro" }, env.SESSION_SECRET, { ttlSeconds: 12 * 3600 });
  const sesion = await sign({ typ: "mod", sub: "demo", alias: "Brisa" }, env.SESSION_SECRET, { ttlSeconds: 12 * 3600 });

  const json = (res, datos) => { res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(datos)); };

  /** Devuelve true si atendió la petición. */
  return async function demo(req, res, url, cuerpo) {
    if (url.pathname === "/vendor/livekit-client.umd.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      res.end(await readFile(join(aqui, "demo", "livekit-falso.js")));
      return true;
    }
    if (!url.pathname.startsWith("/demo/")) return false;
    if (url.pathname === "/demo/moderar") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html><meta charset="utf-8"><title>Demo</title><script>sessionStorage.setItem("edificios.mod", ${JSON.stringify(sesion)}); location.replace("/#/mod");</script>`);
      return true;
    }
    // El último correo "enviado" (modo consola), para ver el enlace sin salir de la demo.
    if (url.pathname === "/demo/correo") return json(res, { correo: correo?.enviados[0] ?? null }), true;
    // Añade tres personas simuladas a la sesión abierta de una sala (para ver una reunión autogestionada con gente).
    if (url.pathname === "/demo/gente") {
      const salaId = url.searchParams.get("sala") || "adicciones-1";
      const estado = await store.get(`estado:${salaId}`);
      if (!estado?.abierta) { res.writeHead(409).end("cerrada"); return true; }
      // Cada una lleva un "dispositivo" conocido, para poder simular desde fuera que pide una expulsión (POST /api/salas/:id/voto).
      const gente = [];
      for (const nombre of ["Luna", "Río", "Sol de noche"]) {
        const id = `p_${randomId(9)}`;
        const dispositivo = `demo-dispositivo-${randomId(8)}`;
        lk.entra(`${salaId}--${estado.sesion}`, id, nombre, "publico", { micro: nombre === "Luna" });
        await store.put(`part:${estado.sesion}:${id}`, { hashDisp: await hmac(estado.sal, dispositivo), micro: true, camara: false }, { ttlSeconds: 12 * 3600 });
        gente.push({ identidad: id, nombre, dispositivo });
      }
      return json(res, { ok: true, gente }), true;
    }
    if (url.pathname === "/demo/admin") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html><meta charset="utf-8"><title>Demo</title><script>sessionStorage.setItem("edificios.mod", ${JSON.stringify(sesionAdmin)}); location.replace("/#/admin");</script>`);
      return true;
    }
    const datos = cuerpo.length ? JSON.parse(cuerpo.toString("utf8")) : {};
    const c = claims(datos.token ?? url.searchParams.get("token"));
    const room = lk.rooms.get(c.video.room);
    if (url.pathname === "/demo/lk/unirse") { lk.entra(c.video.room, c.sub, c.name, c.attributes?.rol ?? "publico"); return json(res, { ok: true }), true; }
    if (url.pathname === "/demo/lk/pista") { const p = room?.get(c.sub); if (p) lk.pista(p, datos.fuente, !!datos.activa); return json(res, { ok: true }), true; }
    if (url.pathname === "/demo/lk/salir") { room?.delete(c.sub); return json(res, { ok: true }), true; }
    if (url.pathname === "/demo/lk/sala") return json(res, { existe: !!room, participantes: room ? [...room.values()] : [], avisos: lk.avisos.get(c.video.room) ?? [] }), true;
    res.writeHead(404).end();
    return true;
  };
}
