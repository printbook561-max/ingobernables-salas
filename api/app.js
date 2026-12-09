// API de Edificios. Usa Request/Response estándar (Fetch API): el mismo código corre en el
// servidor local de Node, en AWS Lambda (con un adaptador) o en Cloudflare.
//
// Principios:
//  - Asistentes anónimos: apodo y un identificador aleatorio del dispositivo, que solo se guarda
//    como HMAC con una sal distinta en cada sesión y caduca con ella.
//  - Una sala solo figura abierta si hay moderación dentro (comprobado contra LiveKit).
//  - La moderación actúa a través de esta API, que comprueba el rol en cada acción.

import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { sign, verify, hmac, randomId, sha256, b64url, fromB64url } from "./jwt.js";
import { finPrevistoAlAbrir, ocurrencias } from "./horario.js";
import { creaCorreo, correoInvitacion, correoNuevoEspacio, correoEnlace } from "./correo.js";
import { RoomService, participantToken, publicPermission, rolDe, sourceName } from "./livekit.js";

const H12 = 12 * 3600;
const GRACIA_SIN_MOD_S = 5 * 60;   // una sala abierta sin moderación dentro se cierra a los 5 min
const PUERTA_VIVA_S = 25;          // quien espera en la puerta deja de verse si no pregunta en 25 s
const MAX_EN_PUERTA = 30;
const GRACIA_FIN_S = 10 * 60;      // pasado el fin previsto, la sala se cierra sola a los 10 min
const TRAMO_MIN = 15;              // cada "alargar" suma 15 min
const MAX_ALARGUE_REUNION_MIN = 60; // la reunión se puede alargar como mucho 1 h sobre su fin
const CAFELITO_MIN = 60;           // duración del Cafelito al abrirlo, si el edificio no dice otra
const CAFELITO_MAX_MIN = 120;      // máximo total del Cafelito, alargues incluidos
const EMERGENCIA_MIN = 60;         // duración de una reunión de emergencia al abrirla
const EMERGENCIA_MAX_MIN = 180;    // máximo total, alargues incluidos

/** Motivos de una reunión de emergencia: lista cerrada, sin texto libre (ni datos personales ni sorpresas). */
export const MOTIVOS_EMERGENCIA = {
  cuesta: "Hoy cuesta mucho",
  fecha: "Fecha difícil",
  perdida: "Tras una pérdida",
  hablar: "Necesitamos hablar",
};
const SUFIJO_EMERGENCIA = "-emergencia";

// Roles con cuenta (alias + passkey). "admin" solo existe para toda la plataforma (edificio "*").
const ROLES_MOD = ["admin", "coordinacion", "moderacion", "confianza"];
const PESO = { confianza: 1, moderacion: 2, coordinacion: 3, admin: 4 };
const CON_ROL = ["moderacion", "apoyo", "confianza"]; // quien cuenta como "moderación presente" dentro de una sala
const MAX_ENLACES_HORA = 3;          // enlaces de acceso por correo y hora
const ENLACE_S = 15 * 60;            // lo que vale un enlace de acceso
const VENTANA_AUTOGESTION_S = 15 * 60; // desde la hora de inicio, tiempo en que el público puede abrir sin moderación
const PASE_CHAT_S = 2 * 3600;         // lo que vale un pase de moderación del chat
const MURO_DIAS = 30;                 // lo que dura un agradecimiento en el muro
const MURO_MAX = 280;                 // caracteres
const MURO_POR_DIA = 5;               // agradecimientos por dispositivo y día
const VOTOS_EXPULSION = 3;           // votos de dispositivos distintos para sacar a alguien de una sala autogestionada
const RESERVADOS = ["moderacion", "moderadora", "moderador", "admin", "apoyo", "coordinacion", "anfitrion", "host", "sistema"];

// ---------- utilidades ----------

class HttpError extends Error {
  constructor(status, code, mensaje) { super(mensaje || code); this.status = status; this.code = code; }
}
const fail = (status, code, mensaje) => { throw new HttpError(status, code, mensaje); };

/** Minúsculas, sin tildes ni separadores, con los signos que se confunden unificados. */
export function normaliza(s) {
  return String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[0@]/g, "o").replace(/[1!|l]/g, "i").replace(/3/g, "e").replace(/[4]/g, "a").replace(/[5$]/g, "s")
    .replace(/[^a-z]/g, "");
}

function limpiaApodo(apodo) {
  const a = String(apodo ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim();
  if (a.length < 2 || a.length > 24) fail(400, "apodo_longitud", "El apodo debe tener entre 2 y 24 caracteres.");
  if (!/^[\p{Script=Latin}0-9 ._'-]+$/u.test(a)) fail(400, "apodo_caracteres", "Usa letras, números, espacios o . _ ' -");
  const n = normaliza(a);
  if (RESERVADOS.some((r) => n.includes(normaliza(r)))) fail(400, "apodo_reservado", "Ese apodo está reservado. Elige otro.");
  return a;
}

function dispositivoValido(d) {
  if (typeof d !== "string" || d.length < 16 || d.length > 64) fail(400, "dispositivo", "Falta el identificador del dispositivo.");
  return d;
}

const ahora = () => Math.floor(Date.now() / 1000);

// ---------- aplicación ----------

export function createApp({ env, store, fetchImpl, correo: correoDado }) {
  const correo = correoDado ?? creaCorreo(env);
  const lk = new RoomService(env, fetchImpl);
  const SECRET = env.SESSION_SECRET;
  if (!SECRET || SECRET.length < 32) throw new Error("SESSION_SECRET debe tener al menos 32 caracteres");
  const origins = String(env.ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
  const presencia = new Map(); // salaId -> { t, hayMod }

  // ----- datos -----
  const getEdificio = (slug) => store.get(`edificio:${slug}`);
  /** Sala de emergencia de una comunidad. Si no está en el almacén (edificios nuevos), se genera sola. */
  const salaEmergencia = (e) => ({
    id: `${e.slug}${SUFIJO_EMERGENCIA}`, edificio: e.slug, tipo: "emergencia",
    nombre: "Reunión de emergencia", lema: "Para cuando hace falta juntarse hoy", horario: [],
  });
  async function getSala(id) {
    const sala = await store.get(`sala:${id}`);
    if (sala || !String(id).endsWith(SUFIJO_EMERGENCIA)) return sala;
    const e = await getEdificio(String(id).slice(0, -SUFIJO_EMERGENCIA.length));
    return e ? salaEmergencia(e) : null;
  }
  const getEstado = async (id) => (await store.get(`estado:${id}`)) ?? { abierta: false };
  const nombreLk = (salaId, sesion) => `${salaId}--${sesion}`;

  async function registro(sesion, accion, por) {
    await store.put(`registro:${sesion}:${Date.now()}-${randomId(3)}`, { accion, por, en: new Date().toISOString() }, { ttlSeconds: 30 * 86400 });
  }

  /**
   * Estado real de una sala. Sin tareas programadas: aquí se decide si sigue abierta.
   * Regla: una sala está abierta si dentro hay moderación, apoyo o una persona de confianza;
   * o si es autogestionada (solo donde la comunidad lo permite) y queda alguien dentro.
   */
  async function estadoVivo(sala) {
    let estado = await getEstado(sala.id);
    if (!estado.abierta) return estado;
    // Pasado el fin previsto más la gracia, la sala se cierra al consultarse.
    if (estado.finPrevisto && ahora() > estado.finPrevisto + GRACIA_FIN_S) {
      await cerrarSala(sala.id, estado, "sistema");
      return { abierta: false };
    }
    const cache = presencia.get(sala.id);
    let hayMod, hayGente;
    if (cache && Date.now() - cache.t < 15000) ({ hayMod, hayGente } = cache);
    else {
      try {
        const ps = await lk.listParticipants(nombreLk(sala.id, estado.sesion));
        hayMod = ps.some((p) => CON_ROL.includes(rolDe(p)));
        hayGente = ps.length > 0;
      } catch {
        // Si LiveKit no responde, no cerramos a ciegas (ni damos por hecho que ha llegado la moderación).
        hayMod = !estado.autogestion;
        hayGente = true;
      }
      presencia.set(sala.id, { t: Date.now(), hayMod, hayGente });
    }
    if (estado.autogestion && hayMod) {
      // Ha entrado alguien con rol en una sala autogestionada: toma el control y la sala pasa a modo normal.
      estado = { ...estado, autogestion: false, vistaMod: ahora() };
      await store.put(`estado:${sala.id}`, estado);
      await registro(estado.sesion, "tomar_control", "sistema");
    }
    if (estado.autogestion ? hayGente : hayMod) {
      if (ahora() - (estado.vistaMod ?? 0) > 60) { estado.vistaMod = ahora(); await store.put(`estado:${sala.id}`, estado); }
      return estado;
    }
    if (ahora() - (estado.vistaMod ?? estado.desde) > GRACIA_SIN_MOD_S) {
      await cerrarSala(sala.id, estado, "sistema");
      return { abierta: false };
    }
    return estado;
  }

  async function cerrarSala(salaId, estado, por) {
    try { await lk.deleteRoom(nombreLk(salaId, estado.sesion)); } catch { /* ya no existía */ }
    for (const { key, value } of await store.list("puerta:")) if (value.sala === salaId) await store.del(key);
    await registro(estado.sesion, "cerrar", por);
    await store.put(`estado:${salaId}`, { abierta: false, cerradaEn: ahora() });
    presencia.delete(salaId);
  }

  /**
   * Si ahora mismo el público puede abrir esta sala sin moderación, devuelve la reunión del horario que toca.
   * Solo en comunidades que lo permiten (autogestion) y de entrada libre, solo la reunión con horario
   * (nunca la de emergencia) y solo desde su hora de inicio hasta 15 minutos después.
   */
  function ventanaAutogestion(sala, edificio) {
    if (!edificio?.autogestion || edificio.acceso !== "abierta" || sala.tipo === "emergencia") return null;
    const ms = Date.now();
    return (sala.horario ?? []).flatMap((h) => ocurrencias(h, ms)).find((o) => o.ini <= ms && ms <= o.ini + VENTANA_AUTOGESTION_S * 1000) ?? null;
  }

  function salaPublica(sala, estado, edificio) {
    return {
      id: sala.id, nombre: sala.nombre, lema: sala.lema, horario: sala.horario ?? [],
      // tipo: 'reunion' (la diaria u otras con horario) | 'emergencia' (sin horario; con motivo mientras está abierta)
      tipo: sala.tipo ?? "reunion",
      motivo: estado.abierta && estado.motivo ? MOTIVOS_EMERGENCIA[estado.motivo] : undefined,
      // autogestion: abierta sin moderación (el directorio lo dice claro). autogestionable: el público puede abrirla ahora.
      autogestion: estado.abierta && estado.autogestion ? true : undefined,
      autogestionable: !estado.abierta && ventanaAutogestion(sala, edificio) ? true : undefined,
      abierta: !!estado.abierta, modo: estado.abierta ? estado.modo : undefined,
      // fase: 'reunion' | 'cafelito'. Nunca se exponen la sesión ni la sal.
      fase: estado.abierta ? (estado.fase ?? "reunion") : undefined,
      finPrevisto: estado.abierta && estado.finPrevisto ? new Date(estado.finPrevisto * 1000).toISOString() : undefined,
    };
  }

  async function salasDe(slug) {
    const salas = (await store.list("sala:")).map((x) => x.value).filter((s) => s.edificio === slug);
    if (!salas.some((s) => s.tipo === "emergencia")) {
      const e = await getEdificio(slug);
      if (e) salas.push(salaEmergencia(e));
    }
    return salas;
  }

  // ----- sesiones -----
  async function sesionDe(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") || "");
    return m ? verify(m[1], SECRET) : null;
  }

  async function rolesDe(modId) {
    return (await store.list(`rol:${modId}:`)).map((x) => ({ edificio: x.key.split(":")[2], rol: x.value.rol }));
  }

  /** Devuelve quién actúa sobre la sala o lanza 401/403. */
  async function moderacionDe(req, sala, estado) {
    const s = await sesionDe(req);
    if (!s) fail(401, "sin_sesion", "Inicia sesión de moderación.");
    if (s.typ === "mod") {
      const mod = await store.get(`mod:${s.sub}`);
      if (!mod || mod.estado !== "activa") fail(403, "cuenta_inactiva");
      const roles = await rolesDe(s.sub);
      // El rol más alto que tenga en esta comunidad (o en toda la plataforma).
      const rol = roles.filter((r) => r.edificio === "*" || r.edificio === sala.edificio).map((r) => r.rol).sort((a, b) => (PESO[b] ?? 0) - (PESO[a] ?? 0))[0];
      if (!rol) fail(403, "sin_permiso", "No moderas en este edificio.");
      // "confianza" modera dentro de la sala, pero no abre emergencias ni cierra si hay moderación.
      return { tipo: rol === "confianza" ? "confianza" : "moderacion", rol, id: s.sub, alias: mod.alias, roles };
    }
    if (s.typ === "apoyo") {
      if (s.sala !== sala.id || !estado?.abierta || s.sesion !== estado.sesion) fail(403, "apoyo_caducado", "Tu apoyo era para otra sesión.");
      return { tipo: "apoyo", id: s.identity, alias: s.alias };
    }
    fail(401, "sin_sesion");
  }

  // ----- passkeys -----
  const rp = () => ({ rpID: env.RP_ID || "localhost", rpName: env.RP_NAME || "Edificios" });
  const reto = (datos) => sign({ typ: "reto", ...datos }, SECRET, { ttlSeconds: 300 });
  async function leeReto(token) {
    const r = await verify(token, SECRET);
    if (!r || r.typ !== "reto") fail(400, "reto_caducado", "Ha pasado demasiado tiempo. Vuelve a intentarlo.");
    return r;
  }
  const sesionMod = (mod) => sign({ typ: "mod", sub: mod.id, alias: mod.alias }, SECRET, { ttlSeconds: H12 });

  async function invitacion(codigo, tipo) {
    if (typeof codigo !== "string" || codigo.length < 8) fail(400, "codigo", "Código no válido.");
    const hash = await sha256(codigo);
    const inv = await store.get(`inv:${hash}`);
    if (!inv || inv.tipo !== tipo) fail(404, "codigo_invalido", "Este código no existe, ya se usó o caducó.");
    return { hash, inv };
  }

  async function gastaInvitacion(hash) {
    if (!(await store.putIfAbsent(`usada:${hash}`, 1, { ttlSeconds: 30 * 86400 }))) fail(409, "codigo_usado", "Este código ya se usó.");
    await store.del(`inv:${hash}`);
  }

  // ----- rutas -----
  const rutas = [];
  const ruta = (method, patron, fn) => rutas.push({ method, re: new RegExp(`^${patron.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), fn });

  ruta("GET", "/api/salud", async () => ({ ok: true }));

  ruta("GET", "/api/edificios", async () => {
    const edificios = (await store.list("edificio:")).map((x) => x.value).filter((e) => e.estado !== "oculto").sort((x, y) => (x.orden ?? 99) - (y.orden ?? 99));
    const out = [];
    for (const e of edificios) {
      const salas = await salasDe(e.slug);
      // "listado" permite a la portada enlazar directamente la sala abierta y calcular la próxima sesión
      // sin una petición por edificio. Solo lleva lo que ya es público en /api/edificios/:slug.
      const listado = [];
      for (const s of salas) listado.push(salaPublica(s, await estadoVivo(s), e));
      const abiertas = listado.filter((s) => s.abierta).length;
      out.push({ slug: e.slug, nombre: e.nombre, lema: e.lema, descripcion: e.descripcion, acceso: e.acceso, video: !!e.video, salas: salas.length, abiertas, listado });
    }
    return { edificios: out };
  });

  ruta("GET", "/api/edificios/:slug", async (_req, { slug }) => {
    const e = await getEdificio(slug);
    if (!e || e.estado === "oculto") fail(404, "no_existe");
    const salas = [];
    for (const s of await salasDe(slug)) salas.push(salaPublica(s, await estadoVivo(s), e));
    const { slug: _s, ...resto } = e;
    return { edificio: { slug, ...resto }, salas };
  });

  ruta("GET", "/api/salas/:id", async (_req, { id }) => {
    const sala = await getSala(id);
    const e = sala && (await getEdificio(sala.edificio));
    if (!e || e.estado === "oculto") fail(404, "no_existe", "Esta sala no existe.");
    return { edificio: { slug: e.slug, nombre: e.nombre, acceso: e.acceso, normas: e.normas, video: !!e.video }, sala: salaPublica(sala, await estadoVivo(sala), e) };
  });

  ruta("POST", "/api/salas/:id/entrar", async (req, { id }, body) => {
    const sala = await getSala(id);
    if (!sala) fail(404, "no_existe");
    const edificio = await getEdificio(sala.edificio);
    const estado = await estadoVivo(sala);
    if (!estado.abierta) fail(409, "cerrada", "Esta sala no está abierta ahora.");
    const apodo = limpiaApodo(body.apodo);
    const hashDisp = await hmac(estado.sal, dispositivoValido(body.dispositivo));
    if (await store.get(`veto:${estado.sesion}:${hashDisp}`)) fail(403, "vetado", "No puedes volver a entrar en esta sesión.");

    if (edificio.acceso === "por_invitacion") {
      const llave = await verify(body.llave, SECRET);
      if (!llave || llave.typ !== "llave" || llave.edificio !== edificio.slug) fail(403, "necesita_aval", "Este espacio necesita un código de invitación.");
    }

    if (estado.modo === "con_llamada") {
      const enPuerta = (await store.list("puerta:")).filter((x) => x.value.sala === id && x.value.estado === "esperando");
      if (enPuerta.length >= MAX_EN_PUERTA) fail(429, "puerta_llena", "Hay mucha gente esperando. Prueba en unos minutos.");
      const ticket = randomId(18);
      await store.put(`puerta:${ticket}`, { sala: id, sesion: estado.sesion, apodo, hashDisp, estado: "esperando", desde: ahora(), visto: ahora() }, { ttlSeconds: 3600 });
      return { estado: "esperando", ticket };
    }
    return { estado: "dentro", ...(await emitePase(sala, edificio, estado, apodo, hashDisp)) };
  });

  async function emitePase(sala, edificio, estado, apodo, hashDisp) {
    const identity = `p_${randomId(9)}`;
    // En una sala autogestionada solo hay micro: sin cámara mientras no haya moderación.
    const camara = !!edificio.video && !estado.autogestion;
    await store.put(`part:${estado.sesion}:${identity}`, { hashDisp, micro: true, camara }, { ttlSeconds: H12 });
    const token = await participantToken(env, { identity, name: apodo, room: nombreLk(sala.id, estado.sesion), rol: "publico", camara });
    return { token, url: env.LIVEKIT_URL, identidad: identity };
  }

  ruta("GET", "/api/puerta/:ticket", async (_req, { ticket }) => {
    const t = await store.get(`puerta:${ticket}`);
    if (!t) return { estado: "caducado" };
    if (t.estado === "esperando") {
      t.visto = ahora();
      await store.put(`puerta:${ticket}`, t, { ttlSeconds: 3600 });
      return { estado: "esperando" };
    }
    await store.del(`puerta:${ticket}`);
    if (t.estado === "admitido") return { estado: "admitido", token: t.token, url: env.LIVEKIT_URL, identidad: t.identidad };
    return { estado: "rechazado" };
  });

  ruta("POST", "/api/avales/canjear", async (_req, _p, body) => {
    const { hash, inv } = await invitacion(body.codigo, "aval");
    await gastaInvitacion(hash);
    const llave = await sign({ typ: "llave", edificio: inv.edificio }, SECRET, { ttlSeconds: 90 * 86400 });
    return { llave, edificio: inv.edificio };
  });

  // ----- alta y entrada de moderación -----
  ruta("POST", "/api/mod/alta/opciones", async (_req, _p, body) => {
    const { hash } = await invitacion(body.codigo, "moderador");
    const alias = limpiaApodo(body.alias);
    if (await store.get(`alias:${normaliza(alias)}`)) fail(409, "alias_ocupado", "Ese alias ya existe. Elige otro.");
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const options = await generateRegistrationOptions({
      ...rp(), userName: alias, userID: userId, attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    return { options, reto: await reto({ challenge: options.challenge, hash, alias, userId: b64url(userId) }) };
  });

  ruta("POST", "/api/mod/alta/verificar", async (_req, _p, body) => {
    const r = await leeReto(body.reto);
    const inv = await store.get(`inv:${r.hash}`);
    if (!inv) fail(404, "codigo_invalido", "Este código ya se usó o caducó.");
    const v = await verifyRegistrationResponse({
      response: body.respuesta, expectedChallenge: r.challenge, expectedOrigin: origins, expectedRPID: rp().rpID,
      requireUserVerification: false,
    }).catch((e) => fail(400, "passkey", e.message));
    if (!v.verified) fail(400, "passkey", "No se pudo verificar la passkey.");
    if (!(await store.putIfAbsent(`alias:${normaliza(r.alias)}`, "reservando"))) fail(409, "alias_ocupado", "Ese alias ya existe.");
    await gastaInvitacion(r.hash);
    const { credential } = v.registrationInfo;
    const mod = { id: r.userId, alias: r.alias, estado: "activa", creada: new Date().toISOString(), invitadaPor: inv.creadaPor ?? null };
    await store.put(`mod:${mod.id}`, mod);
    await store.put(`alias:${normaliza(r.alias)}`, mod.id);
    await store.put(`cred:${credential.id}`, { modId: mod.id, publicKey: b64url(credential.publicKey), counter: credential.counter, transports: credential.transports ?? [] });
    await store.put(`rol:${mod.id}:${inv.edificio}`, { rol: inv.rol });
    // Invitación por correo: se guarda solo el HMAC, para el enlace de acceso. Nunca el correo.
    if (inv.correo) {
      await store.put(`correo:${inv.correo}`, mod.id);
      await store.put(`mod:${mod.id}`, { ...mod, correo: inv.correo });
    }
    return { sesion: await sesionMod(mod), alias: mod.alias };
  });

  ruta("POST", "/api/mod/entrar/opciones", async () => {
    const options = await generateAuthenticationOptions({ rpID: rp().rpID, userVerification: "preferred" });
    return { options, reto: await reto({ challenge: options.challenge }) };
  });

  ruta("POST", "/api/mod/entrar/verificar", async (_req, _p, body) => {
    const r = await leeReto(body.reto);
    const credId = body.respuesta?.id;
    const cred = credId && (await store.get(`cred:${credId}`));
    if (!cred) fail(401, "passkey_desconocida", "Esta passkey no está dada de alta.");
    const v = await verifyAuthenticationResponse({
      response: body.respuesta, expectedChallenge: r.challenge, expectedOrigin: origins, expectedRPID: rp().rpID,
      credential: { id: credId, publicKey: fromB64url(cred.publicKey), counter: cred.counter, transports: cred.transports },
      requireUserVerification: false,
    }).catch((e) => fail(401, "passkey", e.message));
    if (!v.verified) fail(401, "passkey", "No se pudo verificar la passkey.");
    cred.counter = v.authenticationInfo.newCounter;
    await store.put(`cred:${credId}`, cred);
    const mod = await store.get(`mod:${cred.modId}`);
    if (!mod || mod.estado !== "activa") fail(403, "cuenta_inactiva", "Esta cuenta de moderación está desactivada.");
    return { sesion: await sesionMod(mod), alias: mod.alias };
  });

  ruta("GET", "/api/mod/yo", async (req) => {
    const s = await sesionDe(req);
    if (!s || s.typ !== "mod") fail(401, "sin_sesion");
    const mod = await store.get(`mod:${s.sub}`);
    if (!mod || mod.estado !== "activa") fail(403, "cuenta_inactiva");
    const roles = await rolesDe(s.sub);
    const todos = roles.some((r) => r.edificio === "*");
    const edificios = (await store.list("edificio:")).map((x) => x.value).filter((e) => todos || roles.some((r) => r.edificio === e.slug))
      .sort((x, y) => (x.orden ?? 99) - (y.orden ?? 99));
    const salida = [];
    for (const e of edificios) {
      const salas = [];
      for (const s2 of await salasDe(e.slug)) salas.push(salaPublica(s2, await estadoVivo(s2), e));
      salida.push({ slug: e.slug, nombre: e.nombre, acceso: e.acceso, autogestion: !!e.autogestion, oculto: e.estado === "oculto" || undefined, salas });
    }
    const motivosEmergencia = Object.entries(MOTIVOS_EMERGENCIA).map(([id, texto]) => ({ id, texto }));
    return { alias: mod.alias, roles, admin: esAdmin(roles), edificios: salida, motivosEmergencia };
  });

  ruta("POST", "/api/mod/invitaciones", async (req, _p, body) => {
    const s = await sesionDe(req);
    if (!s || s.typ !== "mod") fail(401, "sin_sesion");
    const roles = await rolesDe(s.sub);
    const { tipo } = body;
    let rol;
    if (tipo === "moderador") rol = ROLES_MOD.includes(body.rol) ? body.rol : "moderacion";
    else if (tipo !== "aval") fail(400, "tipo");
    const edificio = rol === "admin" ? "*" : body.edificio;
    if (edificio !== "*" && !(await getEdificio(edificio))) fail(404, "no_existe", "Ese edificio no existe.");
    const en = roles.find((r) => r.edificio === "*") ?? roles.find((r) => r.edificio === edificio);
    if (!en) fail(403, "sin_permiso", "No moderas en este edificio.");
    // Solo la administración nombra coordinación; la coordinación invita a moderación y a personas de confianza.
    if (tipo === "moderador" && !puedeDarRol(roles, edificio, rol)) fail(403, "sin_permiso", "No puedes invitar con ese rol en esa comunidad.");
    if (tipo === "aval" && en.rol === "confianza") fail(403, "sin_permiso", "Las invitaciones las crea la moderación.");
    const codigo = randomId(12);
    const dias = tipo === "aval" ? 14 : 7;
    await store.put(`inv:${await sha256(codigo)}`, { tipo, edificio, rol, creadaPor: s.sub }, { ttlSeconds: dias * 86400 });
    return { codigo, caducaEnDias: dias };
  });

  // ----- sala desde la moderación -----
  async function salaYEstado(id) {
    const sala = await getSala(id);
    if (!sala) fail(404, "no_existe");
    return { sala, edificio: await getEdificio(sala.edificio), estado: await estadoVivo(sala) };
  }

  const iso = (s) => (s ? new Date(s * 1000).toISOString() : undefined);
  const cafelitoDe = (edificio) => ({ minutos: edificio?.cafelito?.minutos ?? CAFELITO_MIN, maximo: edificio?.cafelito?.maximo ?? CAFELITO_MAX_MIN });
  /** Lo que la moderación necesita saber del reloj de la sesión. */
  function tiempos(estado, edificio, sala) {
    const fase = estado.fase ?? "reunion";
    const tope = !estado.finPrevisto ? undefined
      : sala?.tipo === "emergencia" ? estado.desde + EMERGENCIA_MAX_MIN * 60
      : fase === "cafelito" ? estado.cafelitoDesde + cafelitoDe(edificio).maximo * 60
      : estado.finPrevisto + (MAX_ALARGUE_REUNION_MIN - (estado.alargado ?? 0)) * 60;
    return { fase, finPrevisto: iso(estado.finPrevisto), tope: iso(tope), cierreAutomatico: iso(estado.finPrevisto && estado.finPrevisto + GRACIA_FIN_S) };
  }

  ruta("POST", "/api/mod/salas/:id/abrir", async (req, { id }, body) => {
    const { sala, edificio } = await salaYEstado(id);
    let estado = await getEstado(id);
    const quien = await moderacionDe(req, sala, estado);
    if (quien.tipo === "apoyo") fail(403, "sin_permiso");
    // La persona de confianza abre la reunión diaria, pero no la de emergencia.
    if (quien.tipo === "confianza" && sala.tipo === "emergencia") fail(403, "sin_permiso", "La reunión de emergencia la abre la moderación o la coordinación.");
    if (estado.abierta && estado.autogestion) {
      // Estaba autogestionada: quien llega con rol toma el control y la sala pasa a modo normal.
      estado = { ...estado, autogestion: false, vistaMod: ahora() };
      await store.put(`estado:${id}`, estado);
      await registro(estado.sesion, "tomar_control", quien.alias);
    }
    if (!estado.abierta) {
      // Reunión de emergencia: a cualquier hora, con un motivo de la lista. El apoyo no puede abrirla (ni ninguna otra).
      const emergencia = sala.tipo === "emergencia";
      if (emergencia && !Object.hasOwn(MOTIVOS_EMERGENCIA, String(body.motivo))) fail(400, "motivo", "Elige un motivo de la lista.");
      estado = { abierta: true, sesion: randomId(8), sal: randomId(16), modo: edificio.acceso === "abierta" ? "abierta" : "con_llamada", desde: ahora(), vistaMod: ahora(),
        fase: "reunion", finPrevisto: finPrevistoAlAbrir(sala.horario, ahora()), alargado: 0 };
      if (emergencia) Object.assign(estado, { motivo: body.motivo, finPrevisto: ahora() + EMERGENCIA_MIN * 60 });
      await store.put(`estado:${id}`, estado);
      await registro(estado.sesion, emergencia ? `emergencia:${body.motivo}` : "abrir", quien.alias);
    }
    presencia.set(id, { t: Date.now(), hayMod: true, hayGente: true });
    const token = await participantToken(env, { identity: `m_${randomId(9)}`, name: quien.alias, room: nombreLk(id, estado.sesion), rol: quien.tipo });
    return { token, url: env.LIVEKIT_URL, modo: estado.modo, rol: quien.tipo, ...tiempos(estado, edificio, sala), tipo: sala.tipo ?? "reunion", motivo: estado.motivo ? MOTIVOS_EMERGENCIA[estado.motivo] : undefined };
  });

  ruta("POST", "/api/mod/salas/:id/cerrar", async (req, { id }) => {
    const { sala, estado } = await salaYEstado(id);
    const quien = await moderacionDe(req, sala, estado);
    if (quien.tipo === "apoyo") fail(403, "sin_permiso");
    if (quien.tipo === "confianza" && estado.abierta) {
      // La persona de confianza solo cierra para todo el mundo si es la única con rol en la sala.
      const conRol = (await lk.listParticipants(nombreLk(id, estado.sesion))).filter((p) => CON_ROL.includes(rolDe(p)));
      if (conRol.length > 1 || conRol.some((p) => rolDe(p) !== "confianza")) fail(403, "sin_permiso", "Hay moderación en la sala: la cierra ella.");
    }
    if (estado.abierta) await cerrarSala(id, estado, quien.alias);
    return { ok: true };
  });

  ruta("GET", "/api/mod/salas/:id/estado", async (req, { id }) => {
    const { sala, edificio, estado } = await salaYEstado(id);
    await moderacionDe(req, sala, estado);
    if (!estado.abierta) return { abierta: false };
    const ps = await lk.listParticipants(nombreLk(id, estado.sesion));
    const participantes = [];
    for (const p of ps) {
      const rol = rolDe(p);
      const part = rol === "publico" ? await store.get(`part:${estado.sesion}:${p.identity}`) : null;
      const pista = (src) => {
        const t = (p.tracks ?? []).find((x) => sourceName(x.source) === src);
        if (part && ((src === "MICROPHONE" && !part.micro) || (src === "CAMERA" && !part.camara))) return "bloqueado";
        return t ? (t.muted ? "silenciado" : "activo") : "apagado";
      };
      participantes.push({ identidad: p.identity, apodo: p.name, rol, micro: pista("MICROPHONE"), camara: pista("CAMERA") });
    }
    const puerta = (await store.list("puerta:"))
      .filter((x) => x.value.sala === id && x.value.sesion === estado.sesion && x.value.estado === "esperando" && ahora() - x.value.visto <= PUERTA_VIVA_S)
      .map((x) => ({ ticket: x.key.slice(7), apodo: x.value.apodo, desde: x.value.desde }));
    return { abierta: true, modo: estado.modo, ...tiempos(estado, edificio, sala), tipo: sala.tipo ?? "reunion", motivo: estado.motivo ? MOTIVOS_EMERGENCIA[estado.motivo] : undefined, edificio: sala.edificio, participantes, puerta };
  });

  ruta("POST", "/api/mod/salas/:id/apoyo", async (req, { id }) => {
    const { sala, estado } = await salaYEstado(id);
    const quien = await moderacionDe(req, sala, estado);
    if (quien.tipo !== "moderacion") fail(403, "sin_permiso");
    if (!estado.abierta) fail(409, "cerrada");
    const codigo = randomId(6);
    await store.put(`comod:${await sha256(codigo)}`, { sala: id, sesion: estado.sesion, por: quien.alias }, { ttlSeconds: 2 * 3600 });
    return { codigo };
  });

  ruta("POST", "/api/salas/:id/apoyo", async (_req, { id }, body) => {
    const { sala, estado } = await salaYEstado(id);
    if (typeof body.codigo !== "string") fail(400, "codigo");
    const hash = await sha256(body.codigo.trim());
    const c = await store.get(`comod:${hash}`);
    if (!c || c.sala !== id || !estado.abierta || c.sesion !== estado.sesion) fail(404, "codigo_invalido", "Este código no vale para esta sesión.");
    if (!(await store.putIfAbsent(`usada:${hash}`, 1, { ttlSeconds: 86400 }))) fail(409, "codigo_usado", "Este código ya se usó.");
    await store.del(`comod:${hash}`);
    const alias = limpiaApodo(body.apodo);
    const identity = `a_${randomId(9)}`;
    await registro(estado.sesion, `apoyo:${alias}`, c.por);
    return {
      sesion: await sign({ typ: "apoyo", sala: id, sesion: estado.sesion, identity, alias }, SECRET, { ttlSeconds: 4 * 3600 }),
      token: await participantToken(env, { identity, name: alias, room: nombreLk(id, estado.sesion), rol: "apoyo" }),
      url: env.LIVEKIT_URL,
    };
  });

  ruta("POST", "/api/mod/salas/:id/accion", async (req, { id }, body) => {
    const { sala, edificio, estado } = await salaYEstado(id);
    const quien = await moderacionDe(req, sala, estado);
    if (!estado.abierta) fail(409, "cerrada");
    const room = nombreLk(id, estado.sesion);
    const { accion } = body;

    if (accion === "modo") {
      if (!["abierta", "con_llamada"].includes(body.modo)) fail(400, "modo");
      if (edificio.acceso !== "abierta" && body.modo === "abierta" && quien.tipo !== "moderacion") fail(403, "sin_permiso");
      await store.put(`estado:${id}`, { ...estado, modo: body.modo });
      await registro(estado.sesion, `modo:${body.modo}`, quien.alias);
      return { ok: true };
    }

    if (accion === "alargar") {
      // Suma un tramo de 15 min al fin previsto (desde ahora, si ya había pasado).
      if (body.minutos != null && body.minutos !== TRAMO_MIN) fail(400, "minutos", `Se alarga de ${TRAMO_MIN} en ${TRAMO_MIN} minutos.`);
      const base = Math.max(estado.finPrevisto ?? ahora(), ahora());
      let fin = base + TRAMO_MIN * 60;
      const nuevo = { ...estado };
      if (sala.tipo === "emergencia") {
        fin = Math.min(fin, estado.desde + EMERGENCIA_MAX_MIN * 60);
        if (fin <= (estado.finPrevisto ?? 0)) fail(409, "tope", "La reunión de emergencia ya no se puede alargar más.");
      } else if ((estado.fase ?? "reunion") === "cafelito") {
        fin = Math.min(fin, estado.cafelitoDesde + cafelitoDe(edificio).maximo * 60);
        if (fin <= (estado.finPrevisto ?? 0)) fail(409, "tope", "El Cafelito ya no se puede alargar más.");
      } else {
        if ((estado.alargado ?? 0) + TRAMO_MIN > MAX_ALARGUE_REUNION_MIN) fail(409, "tope", "La reunión ya no se puede alargar más. Puedes abrir el Cafelito.");
        nuevo.alargado = (estado.alargado ?? 0) + TRAMO_MIN;
      }
      nuevo.finPrevisto = fin;
      await store.put(`estado:${id}`, nuevo);
      await registro(estado.sesion, "alargar", quien.alias);
      return { ok: true, ...tiempos(nuevo, edificio, sala) };
    }

    if (accion === "abrir_cafelito") {
      if (sala.tipo === "emergencia") fail(409, "sin_cafelito", "La reunión de emergencia no tiene Cafelito.");
      // Misma sala, misma sesión y misma gente: solo cambia la fase y el reloj.
      if ((estado.fase ?? "reunion") === "cafelito") fail(409, "ya_cafelito", "El Cafelito ya está abierto.");
      const nuevo = { ...estado, fase: "cafelito", cafelitoDesde: ahora(), finPrevisto: ahora() + cafelitoDe(edificio).minutos * 60 };
      await store.put(`estado:${id}`, nuevo);
      await registro(estado.sesion, "abrir_cafelito", quien.alias);
      return { ok: true, ...tiempos(nuevo, edificio, sala) };
    }

    if (accion === "admitir" || accion === "rechazar") {
      const t = await store.get(`puerta:${body.ticket}`);
      if (!t || t.sala !== id || t.sesion !== estado.sesion || t.estado !== "esperando") fail(404, "no_esta", "Esa persona ya no está en la puerta.");
      if (accion === "admitir") Object.assign(t, { estado: "admitido" }, await emitePase(sala, edificio, estado, t.apodo, t.hashDisp));
      else t.estado = "rechazado";
      await store.put(`puerta:${body.ticket}`, t, { ttlSeconds: 600 });
      await registro(estado.sesion, accion, quien.alias);
      return { ok: true };
    }

    const identidad = String(body.identidad ?? "");
    const part = await store.get(`part:${estado.sesion}:${identidad}`);
    if (!part) fail(404, "no_esta", "Solo se puede actuar sobre participantes del público.");
    const permiso = async () => { await store.put(`part:${estado.sesion}:${identidad}`, part, { ttlSeconds: H12 }); await lk.updatePermission(room, identidad, publicPermission(part)); };

    switch (accion) {
      case "silenciar": await lk.muteSource(room, identidad, "MICROPHONE"); break;
      case "apagar_camara": await lk.muteSource(room, identidad, "CAMERA"); break;
      case "bloquear_micro": part.micro = false; await lk.muteSource(room, identidad, "MICROPHONE").catch(() => {}); await permiso(); break;
      case "permitir_micro": part.micro = true; await permiso(); break;
      case "bloquear_camara": part.camara = false; await lk.muteSource(room, identidad, "CAMERA").catch(() => {}); await permiso(); break;
      case "permitir_camara":
        if (!edificio.video) fail(400, "sin_video", "Este edificio es solo de audio.");
        part.camara = true; await permiso(); break;
      case "expulsar":
        await store.put(`veto:${estado.sesion}:${part.hashDisp}`, 1, { ttlSeconds: H12 });
        await lk.removeParticipant(room, identidad).catch((e) => { if (!e.notFound) throw e; });
        await store.del(`part:${estado.sesion}:${identidad}`);
        // Borrar los datos del navegador salta el veto, así que tras expulsar se pasa a puerta con llamada.
        if (estado.modo !== "con_llamada") await store.put(`estado:${id}`, { ...estado, modo: "con_llamada" });
        break;
      default: fail(400, "accion", "Acción desconocida.");
    }
    await registro(estado.sesion, accion, quien.alias);
    return { ok: true };
  });

  // ----- quién es quién -----
  /** Sesión de moderación válida (cualquier rol) o 401/403. */
  async function modDe(req) {
    const s = await sesionDe(req);
    if (!s || s.typ !== "mod") fail(401, "sin_sesion", "Inicia sesión de moderación.");
    const mod = await store.get(`mod:${s.sub}`);
    if (!mod || mod.estado !== "activa") fail(403, "cuenta_inactiva", "Esta cuenta está desactivada.");
    return { mod, roles: await rolesDe(s.sub) };
  }
  const esAdmin = (roles) => roles.some((r) => r.edificio === "*" && r.rol === "admin");
  const coordina = (roles, slug) => esAdmin(roles) || roles.some((r) => (r.edificio === "*" || r.edificio === slug) && r.rol === "coordinacion");
  /** Solo administración nombra coordinación o administración; la coordinación invita a moderación y confianza en su comunidad. */
  function puedeDarRol(roles, edificio, rol) {
    if (!ROLES_MOD.includes(rol)) return false;
    if (rol === "admin") return esAdmin(roles) && edificio === "*";
    if (esAdmin(roles)) return true;
    return edificio !== "*" && coordina(roles, edificio) && (rol === "moderacion" || rol === "confianza");
  }

  // ----- correo: nunca se guarda en claro, solo su HMAC con EMAIL_PEPPER -----
  const WEB = String(env.WEB_URL || origins[0] || "").replace(/\/$/, "");
  async function hmacCorreo(valor) {
    if (!env.EMAIL_PEPPER || env.EMAIL_PEPPER.length < 32) fail(503, "correo_no_configurado", "El correo no está configurado en este servidor.");
    const c = String(valor ?? "").normalize("NFKC").trim().toLowerCase();
    if (c.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) fail(400, "correo", "Escribe un correo válido.");
    return { para: c, h: await hmac(env.EMAIL_PEPPER, c) };
  }

  ruta("POST", "/api/mod/invitaciones/correo", async (req, _p, body) => {
    const { mod, roles } = await modDe(req);
    const rol = String(body.rol ?? "");
    const edificio = rol === "admin" ? "*" : String(body.edificio ?? "");
    if (!ROLES_MOD.includes(rol)) fail(400, "rol", "Elige un rol.");
    if (edificio !== "*" && !(await getEdificio(edificio))) fail(404, "no_existe", "Esa comunidad no existe.");
    if (!puedeDarRol(roles, edificio, rol)) fail(403, "sin_permiso", "No puedes invitar con ese rol en esa comunidad.");
    const { para, h } = await hmacCorreo(body.correo);
    const yaId = await store.get(`correo:${h}`);
    const ya = yaId && (await store.get(`mod:${yaId}`));
    try {
      if (ya) {
        // Ya tiene cuenta: se le añade el rol (sin rebajar uno mayor) y se le avisa. La respuesta es la misma.
        const actual = (await store.get(`rol:${ya.id}:${edificio}`))?.rol;
        if (!actual || PESO[rol] > PESO[actual] || esAdmin(roles)) await store.put(`rol:${ya.id}:${edificio}`, { rol });
        await correo.enviar({ para, ...correoNuevoEspacio(`${WEB}/#/mod`) });
      } else {
        const codigo = randomId(12);
        await store.put(`inv:${await sha256(codigo)}`, { tipo: "moderador", edificio, rol, creadaPor: mod.id, correo: h }, { ttlSeconds: 7 * 86400 });
        await correo.enviar({ para, ...correoInvitacion(`${WEB}/#/alta/${codigo}`) });
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      console.error(`[correo] no se pudo enviar: ${e.name}`);
      fail(502, "correo_fallo", "No se pudo enviar el correo. Prueba de nuevo en un momento.");
    }
    return { ok: true, caducaEnDias: 7 };
  });

  // Enlace de acceso por correo. La respuesta es idéntica exista o no el correo: no se revela quién modera.
  ruta("POST", "/api/mod/enlace", async (_req, _p, body) => {
    const { para, h } = await hmacCorreo(body.correo);
    const respuesta = { ok: true, mensaje: "Si ese correo tiene acceso, le llegará un enlace en unos minutos." };
    const hora = ahora() - 3600;
    const intentos = ((await store.get(`intentos:${h}`)) ?? []).filter((t) => t > hora);
    if (intentos.length >= MAX_ENLACES_HORA) return respuesta;
    await store.put(`intentos:${h}`, [...intentos, ahora()], { ttlSeconds: 3600 });
    const modId = await store.get(`correo:${h}`);
    const mod = modId && (await store.get(`mod:${modId}`));
    const codigo = randomId(24); // se genera siempre, para que las dos ramas cuesten lo mismo
    if (mod && mod.estado === "activa") {
      await store.put(`magico:${await sha256(codigo)}`, { modId }, { ttlSeconds: ENLACE_S });
      try { await correo.enviar({ para, ...correoEnlace(`${WEB}/#/acceso/${codigo}`) }); }
      catch (e) { console.error(`[correo] no se pudo enviar: ${e.name}`); }
    }
    return respuesta;
  });

  ruta("POST", "/api/mod/enlace/canjear", async (_req, _p, body) => {
    if (typeof body.codigo !== "string" || body.codigo.length < 16) fail(400, "codigo", "Enlace no válido.");
    const hash = await sha256(body.codigo);
    const m = await store.get(`magico:${hash}`);
    if (!m) fail(404, "enlace_invalido", "Este enlace ya se usó o ha caducado. Pide otro.");
    if (!(await store.putIfAbsent(`usada:${hash}`, 1, { ttlSeconds: 3600 }))) fail(409, "enlace_usado", "Este enlace ya se usó. Pide otro.");
    await store.del(`magico:${hash}`);
    const mod = await store.get(`mod:${m.modId}`);
    if (!mod || mod.estado !== "activa") fail(403, "cuenta_inactiva", "Esta cuenta está desactivada.");
    return { sesion: await sesionMod(mod), alias: mod.alias };
  });

  // Registrar una passkey más en una cuenta que ya existe (otro dispositivo, o recuperación tras perder el móvil).
  ruta("POST", "/api/mod/passkey/opciones", async (req) => {
    const { mod } = await modDe(req);
    const mias = (await store.list("cred:")).filter((x) => x.value.modId === mod.id);
    const options = await generateRegistrationOptions({
      ...rp(), userName: mod.alias, userID: fromB64url(mod.id), attestationType: "none",
      excludeCredentials: mias.map((x) => ({ id: x.key.slice(5), transports: x.value.transports })),
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    return { options, reto: await reto({ challenge: options.challenge, modId: mod.id, otra: true }) };
  });

  ruta("POST", "/api/mod/passkey/verificar", async (req, _p, body) => {
    const { mod } = await modDe(req);
    const r = await leeReto(body.reto);
    if (!r.otra || r.modId !== mod.id) fail(400, "reto", "Vuelve a intentarlo.");
    const v = await verifyRegistrationResponse({
      response: body.respuesta, expectedChallenge: r.challenge, expectedOrigin: origins, expectedRPID: rp().rpID,
      requireUserVerification: false,
    }).catch((e) => fail(400, "passkey", e.message));
    if (!v.verified) fail(400, "passkey", "No se pudo verificar la passkey.");
    const { credential } = v.registrationInfo;
    await store.put(`cred:${credential.id}`, { modId: mod.id, publicKey: b64url(credential.publicKey), counter: credential.counter, transports: credential.transports ?? [] });
    return { ok: true };
  });

  // ----- personas moderadoras: alias, comunidades y roles. Nunca el correo. -----
  ruta("GET", "/api/mod/personas", async (req) => {
    const { roles } = await modDe(req);
    const admin = esAdmin(roles);
    const mias = roles.filter((r) => r.rol === "coordinacion").map((r) => r.edificio);
    if (!admin && !mias.length) fail(403, "sin_permiso", "Solo la coordinación ve esta lista.");
    const todo = admin || mias.includes("*");
    const personas = [];
    for (const { value: m } of await store.list("mod:")) {
      let rs = await rolesDe(m.id);
      if (!todo) rs = rs.filter((r) => mias.includes(r.edificio));
      if (!rs.length && !admin) continue;
      personas.push({ id: m.id, alias: m.alias, estado: m.estado, roles: rs, conCorreo: !!m.correo });
    }
    return { personas: personas.sort((a, b) => a.alias.localeCompare(b.alias, "es")) };
  });

  ruta("POST", "/api/mod/personas/:id/estado", async (req, { id }, body) => {
    const { mod, roles } = await modDe(req);
    if (!esAdmin(roles)) fail(403, "sin_permiso", "Solo la administración desactiva cuentas.");
    if (!["activa", "inactiva"].includes(body.estado)) fail(400, "estado");
    if (id === mod.id) fail(409, "tu_cuenta", "No puedes desactivar tu propia cuenta.");
    const otra = await store.get(`mod:${id}`);
    if (!otra) fail(404, "no_existe", "Esa persona no existe.");
    await store.put(`mod:${id}`, { ...otra, estado: body.estado });
    return { ok: true };
  });

  ruta("POST", "/api/mod/personas/:id/rol", async (req, { id }, body) => {
    const { mod, roles } = await modDe(req);
    const edificio = String(body.edificio ?? "");
    const rol = body.rol == null ? null : String(body.rol);
    if (!(await store.get(`mod:${id}`))) fail(404, "no_existe", "Esa persona no existe.");
    if (edificio !== "*" && !(await getEdificio(edificio))) fail(404, "no_existe", "Esa comunidad no existe.");
    const actual = (await store.get(`rol:${id}:${edificio}`))?.rol;
    // Quien no es administración solo toca roles de moderación o confianza de su comunidad.
    if (actual && !puedeDarRol(roles, edificio, actual)) fail(403, "sin_permiso", "No puedes cambiar ese rol.");
    if (rol && !puedeDarRol(roles, edificio, rol)) fail(403, "sin_permiso", "No puedes dar ese rol.");
    if (!rol && !actual) return { ok: true };
    if (!rol && !esAdmin(roles) && !coordina(roles, edificio)) fail(403, "sin_permiso");
    if (id === mod.id && actual === "admin" && rol !== "admin") fail(409, "tu_cuenta", "No puedes quitarte la administración a ti.");
    if (rol) await store.put(`rol:${id}:${edificio}`, { rol });
    else await store.del(`rol:${id}:${edificio}`);
    return { ok: true };
  });

  // ----- administración de la plataforma: comunidades -----
  async function adminDe(req) {
    const quien = await modDe(req);
    if (!esAdmin(quien.roles)) fail(403, "sin_permiso", "Solo la administración de la plataforma.");
    return quien;
  }
  const limpio = (v, max) => String(v ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
  function zonaValida(tz) {
    try { new Intl.DateTimeFormat("es", { timeZone: tz }); return true; } catch { return false; }
  }
  /** Valida los datos de una comunidad que llegan del panel. Devuelve { edificio, horario }. */
  function leeComunidad(body, previo = {}) {
    const nombre = limpio(body.nombre, 60);
    if (nombre.length < 2) fail(400, "nombre", "Pon un nombre.");
    const normas = (Array.isArray(body.normas) ? body.normas : []).map((n) => limpio(n, 200)).filter(Boolean).slice(0, 20);
    if (!["abierta", "con_llamada", "por_invitacion"].includes(body.acceso)) fail(400, "acceso", "Elige cómo se entra.");
    const tz = limpio(body.tz || "Europe/Madrid", 60);
    if (!zonaValida(tz)) fail(400, "tz", "Esa zona horaria no existe.");
    const inicio = String(body.inicio ?? "");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(inicio)) fail(400, "inicio", "La hora va como 16:00.");
    const entero = (v, min, max, campo, mensaje) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, campo, mensaje); return n; };
    const minutos = entero(body.minutos, 30, 240, "minutos", "La reunión dura entre 30 y 240 minutos.");
    const caf = entero(body.cafelitoMinutos ?? CAFELITO_MIN, 15, 120, "cafelito", "El Cafelito dura entre 15 y 120 minutos.");
    return {
      edificio: {
        ...previo, nombre, lema: limpio(body.lema, 120), descripcion: limpio(body.descripcion, 400), normas,
        acceso: body.acceso, video: !!body.video, tz, autogestion: !!body.autogestion,
        cafelito: { minutos: caf, maximo: Math.max(CAFELITO_MAX_MIN, caf) },
        orden: entero(body.orden ?? previo.orden ?? 99, 0, 999, "orden", "El orden es un número."),
        estado: body.oculto ? "oculto" : undefined,
        gestionado: true, // lo ha tocado la administración: seed() ya no lo sustituye
      },
      horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], inicio, minutos, tz }],
    };
  }
  const diariaDe = (salas) => salas.find((s) => s.tipo !== "emergencia");
  function comunidadAdmin(e, salas) {
    const h = diariaDe(salas)?.horario?.[0];
    return {
      slug: e.slug, nombre: e.nombre, lema: e.lema, descripcion: e.descripcion, normas: e.normas ?? [], acceso: e.acceso, video: !!e.video,
      tz: e.tz ?? h?.tz ?? "Europe/Madrid", inicio: h?.inicio ?? "16:00", minutos: h?.minutos ?? 120,
      cafelitoMinutos: e.cafelito?.minutos ?? CAFELITO_MIN, autogestion: !!e.autogestion, orden: e.orden ?? 99, oculto: e.estado === "oculto",
      salas: salas.map((s) => ({ id: s.id, nombre: s.nombre, tipo: s.tipo ?? "reunion" })),
    };
  }

  ruta("GET", "/api/admin/edificios", async (req) => {
    await adminDe(req);
    const out = [];
    for (const { value: e } of await store.list("edificio:")) out.push(comunidadAdmin(e, await salasDe(e.slug)));
    return { edificios: out.sort((a, b) => a.orden - b.orden) };
  });

  ruta("POST", "/api/admin/edificios", async (req, _p, body) => {
    await adminDe(req);
    const slug = String(body.slug ?? "");
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 40 || slug.endsWith(SUFIJO_EMERGENCIA)) {
      fail(400, "slug", "La dirección lleva minúsculas, números y guiones (por ejemplo, jovenes-en-recuperacion).");
    }
    if (await getEdificio(slug)) fail(409, "slug_ocupado", "Ya hay una comunidad con esa dirección.");
    const { edificio, horario } = leeComunidad(body);
    const e = { slug, ...edificio };
    await store.put(`edificio:${slug}`, e);
    // Al crear una comunidad nacen su reunión diaria y su sala de emergencia.
    await store.put(`sala:${slug}-1`, { id: `${slug}-1`, edificio: slug, nombre: limpio(body.sala, 60) || "Reunión diaria", lema: "", horario });
    await store.put(`sala:${slug}${SUFIJO_EMERGENCIA}`, salaEmergencia(e));
    return { edificio: comunidadAdmin(e, await salasDe(slug)) };
  });

  ruta("POST", "/api/admin/edificios/:slug", async (req, { slug }, body) => {
    await adminDe(req);
    const previo = await getEdificio(slug);
    if (!previo) fail(404, "no_existe", "Esa comunidad no existe.");
    const { edificio, horario } = leeComunidad(body, previo);
    const e = { ...edificio, slug };
    await store.put(`edificio:${slug}`, e);
    const diaria = diariaDe(await salasDe(slug));
    if (diaria) await store.put(`sala:${diaria.id}`, { ...diaria, horario });
    else await store.put(`sala:${slug}-1`, { id: `${slug}-1`, edificio: slug, nombre: "Reunión diaria", lema: "", horario });
    return { edificio: comunidadAdmin(e, await salasDe(slug)) };
  });

  // ----- sala autogestionada: sin moderación, solo donde la comunidad lo permite -----
  ruta("POST", "/api/salas/:id/autogestion", async (_req, { id }, body) => {
    const sala = await getSala(id);
    const edificio = sala && (await getEdificio(sala.edificio));
    if (!edificio || edificio.estado === "oculto") fail(404, "no_existe", "Esta sala no existe.");
    let estado = await estadoVivo(sala);
    const apodo = limpiaApodo(body.apodo);
    const disp = dispositivoValido(body.dispositivo);
    if (!estado.abierta) {
      const hueco = ventanaAutogestion(sala, edificio);
      if (!hueco) fail(409, "no_autogestion", "Ahora no se puede abrir esta reunión sin moderación.");
      estado = {
        abierta: true, sesion: randomId(8), sal: randomId(16), modo: "abierta", desde: ahora(), vistaMod: ahora(),
        fase: "reunion", finPrevisto: Math.floor(hueco.fin / 1000), alargado: 0, autogestion: true,
      };
      // putIfAbsent no sirve aquí (la clave existe cerrada): si dos personas llegan a la vez, gana la última
      // escritura y la otra entra a esa misma sesión al reintentar. No hay nada que proteger entre ambas.
      await store.put(`estado:${id}`, estado);
      await registro(estado.sesion, "abrir_autogestion", "sala");
      presencia.set(id, { t: Date.now(), hayMod: false, hayGente: true });
    } else if (estado.modo === "con_llamada") fail(409, "con_llamada", "Esta sala ya está abierta: llama a la puerta.");
    const hashDisp = await hmac(estado.sal, disp);
    if (await store.get(`veto:${estado.sesion}:${hashDisp}`)) fail(403, "vetado", "No puedes volver a entrar en esta sesión.");
    return { estado: "dentro", autogestion: !!estado.autogestion, finPrevisto: new Date(estado.finPrevisto * 1000).toISOString(), ...(await emitePase(sala, edificio, estado, apodo, hashDisp)) };
  });

  // Expulsión por voto en una sala autogestionada. Del voto solo queda el HMAC del dispositivo, y solo esa sesión.
  ruta("POST", "/api/salas/:id/voto", async (_req, { id }, body) => {
    const sala = await getSala(id);
    if (!sala) fail(404, "no_existe");
    const estado = await estadoVivo(sala);
    if (!estado.abierta) fail(409, "cerrada", "Esta sala no está abierta ahora.");
    if (!estado.autogestion) fail(409, "con_moderacion", "Ahora hay moderación en la sala: habla con ella.");
    const hashDisp = await hmac(estado.sal, dispositivoValido(body.dispositivo));
    const yo = await store.get(`part:${estado.sesion}:${String(body.identidad ?? "")}`);
    if (!yo || yo.hashDisp !== hashDisp) fail(403, "no_estas", "Solo vota quien está en la sala.");
    const contra = String(body.contra ?? "");
    const otra = await store.get(`part:${estado.sesion}:${contra}`);
    // Moderación y confianza no tienen registro de participante: no se puede votar contra ellas.
    if (!otra) fail(404, "no_esta", "Esa persona ya no está en la sala.");
    if (otra.hashDisp === hashDisp) fail(400, "tu_misma", "No puedes votarte a ti.");
    await store.put(`voto:${estado.sesion}:${contra}:${hashDisp}`, 1, { ttlSeconds: H12 });
    const votos = (await store.list(`voto:${estado.sesion}:${contra}:`)).length;
    const room = nombreLk(id, estado.sesion);
    let presentes;
    let apodo = "";
    try {
      const ps = await lk.listParticipants(room);
      presentes = ps.length;
      apodo = ps.find((p) => p.identity === contra)?.name ?? "";
    } catch { presentes = (await store.list(`part:${estado.sesion}:`)).length; }
    // Aviso anónimo a toda la sala, para que el voto no dependa de decirlo en voz alta. No dice quién lo pide.
    const avisa = (fuera, necesarios) => lk.sendData(room, { t: "voto", contra, apodo, votos, necesarios, fuera }).catch(() => {});
    // 3 votos de dispositivos distintos; si hay menos de 6 personas, la mitad (mínimo 2).
    const necesarios = presentes < 6 ? Math.max(2, Math.ceil(presentes / 2)) : VOTOS_EXPULSION;
    if (votos < necesarios) { await avisa(false, necesarios); return { votos, necesarios, fuera: false }; }
    await store.put(`veto:${estado.sesion}:${otra.hashDisp}`, 1, { ttlSeconds: H12 });
    await lk.removeParticipant(room, contra).catch((e) => { if (!e.notFound) throw e; });
    await store.del(`part:${estado.sesion}:${contra}`);
    for (const { key } of await store.list(`voto:${estado.sesion}:${contra}:`)) await store.del(key);
    await registro(estado.sesion, "expulsar_por_voto", "sala");
    await avisa(true, necesarios);
    return { votos, necesarios, fuera: true };
  });

  // ----- chat de la comunidad: pase de moderación -----
  // El chat vive en otro servicio (Cloudflare Pages + D1). Quien modera aquí lleva allí un pase corto,
  // firmado con un secreto que comparten los dos (CHAT_SECRET), que dice en qué comunidades modera.
  ruta("POST", "/api/mod/chat/pase", async (req) => {
    const { mod, roles } = await modDe(req);
    if (!env.CHAT_SECRET || env.CHAT_SECRET.length < 32) fail(503, "chat_no_configurado", "El chat no está configurado en este servidor.");
    const todos = (await store.list("edificio:")).map((x) => x.value.slug);
    const edificios = roles.some((r) => r.edificio === "*") ? todos : [...new Set(roles.map((r) => r.edificio))].filter((s) => todos.includes(s));
    if (!edificios.length) fail(403, "sin_permiso", "No moderas en ninguna comunidad.");
    const pase = await sign({ typ: "chat-mod", sub: mod.id, alias: mod.alias, edificios }, env.CHAT_SECRET, { ttlSeconds: PASE_CHAT_S });
    return { pase, edificios, caducaEnSegundos: PASE_CHAT_S };
  });

  // ----- muro de gratitud de cada comunidad -----
  // Agradecimientos que alguien decide compartir, uno a uno, desde su lista personal (que vive en su navegador).
  // Se guarda el seudónimo que la persona elige y el texto. Nada más: ni dispositivo, ni sesión, ni IP.
  function textoMuro(t) {
    const s = String(t ?? "").normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
    if (!s || !/[\p{L}\p{N}]/u.test(s)) fail(400, "texto_vacio", "Escribe tu agradecimiento.");
    if ([...s].length > MURO_MAX) fail(400, "texto_largo", `Como mucho ${MURO_MAX} caracteres.`);
    // Lo mismo que piden las normas: sin teléfonos, correos ni enlaces.
    if (/\S+@\S+\.\S+|https?:\/\/|www\.|(?:\d[\s.-]?){9,}/i.test(s)) fail(400, "sin_contactos", "No pongas teléfonos, correos ni enlaces.");
    return s;
  }
  /** La comunidad, si existe y esta petición puede verla (las de invitación piden llave o moderar en ella). */
  async function comunidadPara(req, slug) {
    const e = await getEdificio(slug);
    if (!e || e.estado === "oculto") fail(404, "no_existe", "Esta comunidad no existe.");
    if (e.acceso === "por_invitacion") {
      const t = await sesionDe(req);
      const conLlave = t?.typ === "llave" && t.edificio === slug;
      const modera = t?.typ === "mod" && (await rolesDe(t.sub)).some((r) => r.edificio === "*" || r.edificio === slug);
      if (!conLlave && !modera) fail(403, "necesita_aval", "Este espacio necesita un código de invitación.");
    }
    return e;
  }
  /** Tope diario por dispositivo. Solo se guarda un contador bajo un HMAC que cambia cada día. */
  async function topeDiario(que, disp, maximo, codigo, mensaje) {
    const dia = Math.floor(ahora() / 86400);
    const k = `tope:${que}:${await hmac(SECRET, `${que}:${dia}:${disp}`)}`;
    const n = (await store.get(k)) ?? 0;
    if (n >= maximo) fail(429, codigo, mensaje);
    await store.put(k, n + 1, { ttlSeconds: 86400 });
  }
  let ultimoMuro = 0;
  const restoMuro = (m) => Math.max(60, MURO_DIAS * 86400 - (ahora() - Math.floor(Date.parse(m.creado) / 1000)));
  const muroDe = async (slug) => (await store.list(`muro:${slug}:`)).map((x) => x.value).sort((a, b) => (a.id < b.id ? 1 : -1));

  ruta("GET", "/api/edificios/:slug/muro", async (req, { slug }) => {
    await comunidadPara(req, slug);
    const entradas = (await muroDe(slug)).filter((m) => !m.oculto).slice(0, 100)
      .map((m) => ({ id: m.id, seudonimo: m.seudonimo, texto: m.texto, creado: m.creado }));
    return { entradas, dias: MURO_DIAS, largo: MURO_MAX };
  });

  ruta("POST", "/api/edificios/:slug/muro", async (req, { slug }, body) => {
    await comunidadPara(req, slug);
    const seudonimo = limpiaApodo(body.seudonimo);
    const texto = textoMuro(body.texto);
    const disp = dispositivoValido(body.dispositivo);
    await topeDiario("muro", disp, MURO_POR_DIA, "muro_limite", `Hoy ya has compartido ${MURO_POR_DIA} agradecimientos en el muro. Mañana puedes compartir más.`);
    ultimoMuro = Math.max(Date.now(), ultimoMuro + 1); // dos seguidos no comparten milisegundo: el orden es el de llegada
    const id = `${String(ultimoMuro).padStart(14, "0")}-${randomId(4)}`;
    const entrada = { id, seudonimo, texto, creado: new Date().toISOString(), oculto: false, reportes: 0 };
    await store.put(`muro:${slug}:${id}`, entrada, { ttlSeconds: MURO_DIAS * 86400 });
    return { entrada: { id, seudonimo, texto, creado: entrada.creado } };
  });

  ruta("POST", "/api/edificios/:slug/muro/:id/reportar", async (req, { slug, id }, body) => {
    await comunidadPara(req, slug);
    const disp = dispositivoValido(body.dispositivo);
    const m = await store.get(`muro:${slug}:${id}`);
    if (!m || m.oculto) fail(404, "no_existe", "Ese agradecimiento ya no está en el muro.");
    // Reportar dos veces lo mismo no suma, y no se cuenta a nadie quién reportó.
    const nueva = await store.putIfAbsent(`mururep:${id}:${await hmac(SECRET, `rep:${id}:${disp}`)}`, 1, { ttlSeconds: restoMuro(m) });
    if (nueva) {
      await topeDiario("mururep", disp, 12, "reporte_limite", "Has avisado muchas veces hoy. La moderación ya lo está mirando.");
      await store.put(`muro:${slug}:${id}`, { ...m, reportes: (m.reportes ?? 0) + 1 }, { ttlSeconds: restoMuro(m) });
    }
    return { ok: true };
  });

  /** Sesión de moderación con algún rol en esa comunidad (también persona de confianza). */
  async function modDeComunidad(req, slug) {
    const quien = await modDe(req);
    if (!(await getEdificio(slug))) fail(404, "no_existe", "Esa comunidad no existe.");
    if (!quien.roles.some((r) => r.edificio === "*" || r.edificio === slug)) fail(403, "sin_permiso", "No moderas en esta comunidad.");
    return quien;
  }

  ruta("GET", "/api/mod/edificios/:slug/muro", async (req, { slug }) => {
    await modDeComunidad(req, slug);
    return { entradas: (await muroDe(slug)).slice(0, 200) };
  });

  ruta("POST", "/api/mod/edificios/:slug/muro/:id", async (req, { slug, id }, body) => {
    const { mod } = await modDeComunidad(req, slug);
    if (!["ocultar", "mostrar"].includes(body.accion)) fail(400, "accion");
    const m = await store.get(`muro:${slug}:${id}`);
    if (!m) fail(404, "no_existe", "Ese agradecimiento ya no está en el muro.");
    await store.put(`muro:${slug}:${id}`, { ...m, oculto: body.accion === "ocultar", reportes: 0 }, { ttlSeconds: restoMuro(m) });
    await registro(`muro-${slug}`, `muro_${body.accion}`, mod.alias);
    return { ok: true };
  });

  // ----- despacho -----
  function cors(req, headers) {
    const o = req.headers.get("origin");
    if (o && origins.includes(o)) {
      headers.set("access-control-allow-origin", o);
      headers.set("vary", "Origin");
      headers.set("access-control-allow-headers", "content-type, authorization");
      headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
      headers.set("access-control-max-age", "600");
    }
    return headers;
  }

  return async function handle(req) {
    const url = new URL(req.url);
    const headers = cors(req, new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }));
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    for (const r of rutas) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      try {
        let body = {};
        if (req.method === "POST") {
          const text = await req.text();
          if (text.length > 20000) fail(413, "demasiado_grande");
          try { body = text ? JSON.parse(text) : {}; } catch { fail(400, "json"); }
        }
        const out = await r.fn(req, m.groups ?? {}, body);
        return new Response(JSON.stringify(out), { status: 200, headers });
      } catch (e) {
        if (e instanceof HttpError) return new Response(JSON.stringify({ error: e.code, mensaje: e.message }), { status: e.status, headers });
        // Nunca se registran datos de la petición: solo el tipo de fallo.
        console.error(`[api] ${req.method} ${r.re.source}: ${e.message}`);
        return new Response(JSON.stringify({ error: "interno", mensaje: "Algo ha fallado. Prueba de nuevo." }), { status: 500, headers });
      }
    }
    return new Response(JSON.stringify({ error: "no_existe" }), { status: 404, headers });
  };
}
