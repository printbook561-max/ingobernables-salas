// Crea la primera invitación (arranque) en el almacén local.
// Uso: npm run invitacion -- [edificio|*] [admin|coordinacion|moderacion|confianza]
//   npm run invitacion -- * admin     → primera cuenta de administración de la plataforma
// Después, la administración crea comunidades e invita por correo desde el panel (#/admin).

import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryStore } from "../api/store-memory.js";
import { seed } from "../api/seed.js";
import { randomId, sha256 } from "../api/jwt.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const [edificio = "*", rol = "coordinacion"] = process.argv.slice(2);
if (!["admin", "coordinacion", "moderacion", "confianza"].includes(rol)) {
  console.error(`Rol desconocido: "${rol}". Usa admin, coordinacion, moderacion o confianza.`);
  process.exit(1);
}
if (rol === "admin" && edificio !== "*") {
  console.error('La administración es de toda la plataforma: usa "*" como edificio.');
  process.exit(1);
}
const store = new MemoryStore(join(raiz, ".datos-local.json"));
await seed(store);
if (edificio !== "*" && !(await store.get(`edificio:${edificio}`))) {
  console.error(`No existe el edificio "${edificio}".`);
  process.exit(1);
}
const codigo = randomId(12);
await store.put(`inv:${await sha256(codigo)}`, { tipo: "moderador", edificio, rol, creadaPor: "arranque" }, { ttlSeconds: 7 * 86400 });
const origen = (process.env.ORIGIN || "http://localhost:8787").split(",")[0];
console.log(`Invitación de ${rol} para ${edificio === "*" ? "todos los edificios" : edificio} (caduca en 7 días):`);
console.log(`${origen}/#/alta/${codigo}`);
