// Crea una invitación de arranque en la base de datos de PRODUCCIÓN (DynamoDB) con el AWS CLI.
// Uso: node scripts/invitacion-produccion.mjs [edificio|*] [admin|coordinacion|moderacion|confianza]
// Imprime el enlace de alta (un uso, 7 días). Del código solo se guarda su SHA-256.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomId, sha256 } from "../api/jwt.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const PERFIL = process.env.AWS_PROFILE || "orvionta-admin";
const REGION = process.env.AWS_REGION || "eu-west-3";
const [edificio = "*", rol = "admin"] = process.argv.slice(2);
if (!["admin", "coordinacion", "moderacion", "confianza"].includes(rol)) throw new Error(`Rol desconocido: ${rol}`);
if (rol === "admin" && edificio !== "*") throw new Error('La administración es de toda la plataforma: usa "*".');

const env = Object.fromEntries(readFileSync(join(raiz, ".env.produccion"), "utf8").split(/\r?\n/)
  .map((l) => /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const web = (env.WEB_URL || env.ORIGIN.split(",")[0]).replace(/\/?$/, "/");

const codigo = randomId(12);
const clave = `inv:${await sha256(codigo)}`;
const item = {
  pk: { S: "inv" }, sk: { S: clave },
  v: { M: { tipo: { S: "moderador" }, edificio: { S: edificio }, rol: { S: rol }, creadaPor: { S: "arranque" } } },
  exp: { N: String(Math.floor(Date.now() / 1000) + 7 * 86400) },
};
execFileSync("aws", ["dynamodb", "put-item", "--table-name", "edificios", "--item", JSON.stringify(item),
  "--profile", PERFIL, "--region", REGION], { stdio: ["ignore", "inherit", "inherit"] });
console.log(`Invitación de ${rol} (${edificio === "*" ? "toda la plataforma" : edificio}), un uso, 7 días:`);
console.log(`${web}#/alta/${codigo}`);
