// Servidor de desarrollo: sirve web/ y la API en el mismo origen (http://localhost:8787).
// Datos en .datos-local.json (se crea solo). Configuración en .env.local (ver .env.example).
//
// DEMO=1 (npm run demo): modo demostración SOLO para desarrollo. Datos en memoria, LiveKit simulado,
// una sala en reunión y otra en Cafelito, y /demo/moderar para entrar como moderación sin passkey.
// Este archivo no se despliega: en producción no existe el modo demostración.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, normalize, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createApp } from "../api/app.js";
import { MemoryStore } from "../api/store-memory.js";
import { seed } from "../api/seed.js";
import { creaCorreo } from "../api/correo.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUERTO = Number(process.env.PORT || 8787);
const DEMO = process.env.DEMO === "1";
if (DEMO && process.env.NODE_ENV === "production") throw new Error("DEMO=1 es solo para desarrollo.");

const env = {
  LIVEKIT_URL: process.env.LIVEKIT_URL || "ws://localhost:7880",
  LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY || "devkey",
  LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET || "secret",
  SESSION_SECRET: process.env.SESSION_SECRET,
  ORIGIN: process.env.ORIGIN || `http://localhost:${PUERTO}`,
  RP_ID: process.env.RP_ID || "localhost",
  RP_NAME: process.env.RP_NAME || "Edificios",
  // Correo: en local no se envía nada; el mensaje (con su enlace) sale por la consola.
  EMAIL_PEPPER: process.env.EMAIL_PEPPER,
  CORREO_MODO: process.env.CORREO_MODO || "consola",
  CORREO_REMITENTE: process.env.CORREO_REMITENTE,
  WEB_URL: process.env.WEB_URL,
  // Secreto compartido con el chat (firma el pase de moderación). Sin él, el chat funciona pero no se modera desde aquí.
  CHAT_SECRET: process.env.CHAT_SECRET,
};
if (DEMO) { env.EMAIL_PEPPER ??= randomBytes(32).toString("hex"); env.CORREO_MODO = "consola"; }
if (!env.EMAIL_PEPPER) console.warn("Sin EMAIL_PEPPER en .env.local: las invitaciones por correo y el enlace de acceso quedan desactivados.");
if (!env.SESSION_SECRET) {
  env.SESSION_SECRET = randomBytes(32).toString("hex");
  console.warn("Sin SESSION_SECRET en .env.local: uso uno temporal (las sesiones se pierden al reiniciar).");
}

const store = new MemoryStore(DEMO ? undefined : join(raiz, ".datos-local.json"));
if (await seed(store)) console.log("Comunidades iniciales cargadas.");
let demo = null;
let fetchImpl, demoLk;
if (DEMO) {
  const { liveKitFalso } = await import("./demo.mjs");
  demoLk = liveKitFalso();
  fetchImpl = demoLk.fetchImpl;
}
const correo = creaCorreo(env);
if (DEMO) demo = await (await import("./demo.mjs")).montaDemo({ env, store, lk: demoLk, correo });
const handle = createApp({ env, store, fetchImpl, correo });

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json",
};
const web = join(raiz, "web");

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PUERTO}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (demo && (await demo(req, res, url, Buffer.concat(chunks)))) return;
    if (url.pathname.startsWith("/api/")) {
      const r = await handle(new Request(url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
      }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let ruta = normalize(join(web, decodeURIComponent(url.pathname)));
    if (!ruta.startsWith(web)) { res.writeHead(403).end(); return; }
    if (url.pathname.endsWith("/")) ruta = join(ruta, "index.html");
    const datos = await readFile(ruta).catch(() => null);
    if (!datos) { res.writeHead(404, { "content-type": "text/plain" }).end("No existe"); return; }
    res.writeHead(200, { "content-type": TIPOS[extname(ruta)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(datos);
  } catch (e) {
    console.error(e.message);
    res.writeHead(500).end();
  }
}).listen(PUERTO, () => {
  console.log(`Edificios en http://localhost:${PUERTO}  (LiveKit: ${DEMO ? "simulado" : env.LIVEKIT_URL})`);
  if (DEMO) console.log(`MODO DEMOSTRACIÓN (solo desarrollo, datos en memoria). Moderación sin passkey: http://localhost:${PUERTO}/demo/moderar`);
});
