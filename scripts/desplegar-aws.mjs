// Despliega la API en AWS: DynamoDB (tabla única) + Lambda (Node.js) + Function URL pública.
// Idempotente: crea lo que falta y actualiza lo que existe. Usa el AWS CLI con un perfil.
//
//   node scripts/desplegar-aws.mjs            (perfil orvionta-admin, región eu-west-3)
//   AWS_PROFILE=otro AWS_REGION=eu-west-1 node scripts/desplegar-aws.mjs
//
// Secretos: SESSION_SECRET se genera la primera vez y se conserva en los despliegues siguientes
// (se lee de la propia Lambda). Las claves de LiveKit se leen de .env.produccion (no se sube al repo):
//   LIVEKIT_URL=wss://...   LIVEKIT_API_KEY=...   LIVEKIT_API_SECRET=...
//   ORIGIN=https://puertas.nabookiestranslations.org   RP_ID=puertas.nabookiestranslations.org

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, cpSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const PERFIL = process.env.AWS_PROFILE || "orvionta-admin";
const REGION = process.env.AWS_REGION || "eu-west-3";
const NOMBRE = "edificios-api";
const TABLA = "edificios";
const ROL = "edificios-api-lambda";

function aws(args, { json = true, tolerar } = {}) {
  try {
    const out = execFileSync("aws", [...args, "--profile", PERFIL, "--region", REGION, ...(json ? ["--output", "json"] : [])], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return json && out.trim() ? JSON.parse(out) : out;
  } catch (e) {
    const msg = String(e.stderr || e.message);
    if (tolerar && tolerar.test(msg)) return null;
    throw new Error(`aws ${args.slice(0, 2).join(" ")}: ${msg.trim()}`);
  }
}
const paso = (t) => console.log(`\n▸ ${t}`);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function leeEnvProduccion() {
  const f = join(raiz, ".env.produccion");
  if (!existsSync(f)) throw new Error("Falta .env.produccion con LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, ORIGIN y RP_ID.");
  const env = {};
  for (const linea of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(linea);
    if (m && !linea.trim().startsWith("#")) env[m[1]] = m[2];
  }
  for (const k of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "ORIGIN", "RP_ID"]) if (!env[k]) throw new Error(`Falta ${k} en .env.produccion`);
  return env;
}

const cuenta = aws(["sts", "get-caller-identity"]).Account;
console.log(`Cuenta ${cuenta} · perfil ${PERFIL} · región ${REGION}`);
const envProd = leeEnvProduccion();

// ---------- DynamoDB ----------
paso(`Tabla DynamoDB "${TABLA}"`);
if (!aws(["dynamodb", "describe-table", "--table-name", TABLA], { tolerar: /ResourceNotFound/ })) {
  aws(["dynamodb", "create-table", "--table-name", TABLA, "--billing-mode", "PAY_PER_REQUEST",
    "--attribute-definitions", "AttributeName=pk,AttributeType=S", "AttributeName=sk,AttributeType=S",
    "--key-schema", "AttributeName=pk,KeyType=HASH", "AttributeName=sk,KeyType=RANGE",
    "--tags", "Key=proyecto,Value=edificios"]);
  aws(["dynamodb", "wait", "table-exists", "--table-name", TABLA], { json: false });
  console.log("  creada (pago por uso)");
} else console.log("  ya existe");
const ttl = aws(["dynamodb", "describe-time-to-live", "--table-name", TABLA]);
if (ttl.TimeToLiveDescription?.TimeToLiveStatus !== "ENABLED") {
  aws(["dynamodb", "update-time-to-live", "--table-name", TABLA, "--time-to-live-specification", "Enabled=true,AttributeName=exp"]);
  console.log("  caducidad automática (TTL) activada en 'exp'");
}
const tablaArn = aws(["dynamodb", "describe-table", "--table-name", TABLA]).Table.TableArn;

// ---------- IAM ----------
paso(`Rol IAM "${ROL}" (solo esta tabla y sus registros)`);
let rolArn = aws(["iam", "get-role", "--role-name", ROL], { tolerar: /NoSuchEntity/ })?.Role?.Arn;
if (!rolArn) {
  rolArn = aws(["iam", "create-role", "--role-name", ROL, "--assume-role-policy-document",
    JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }] })]).Role.Arn;
  console.log("  creado");
  await espera(10000); // IAM tarda en propagar
} else console.log("  ya existe");
aws(["iam", "put-role-policy", "--role-name", ROL, "--policy-name", "edificios-minimo", "--policy-document", JSON.stringify({
  Version: "2012-10-17",
  Statement: [
    { Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"], Resource: tablaArn },
    { Effect: "Allow", Action: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"], Resource: `arn:aws:logs:${REGION}:${cuenta}:log-group:/aws/lambda/${NOMBRE}:*` },
    { Effect: "Allow", Action: "logs:CreateLogGroup", Resource: `arn:aws:logs:${REGION}:${cuenta}:*` },
    // Correo (invitaciones y enlaces de acceso). La identidad del remitente hay que verificarla antes en SES.
    { Effect: "Allow", Action: "ses:SendEmail", Resource: `arn:aws:ses:${REGION}:${cuenta}:identity/*` },
  ],
})], { json: false });

// ---------- Paquete ----------
paso("Empaquetando la API");
const build = join(tmpdir(), `edificios-build-${Date.now()}`);
mkdirSync(build, { recursive: true });
cpSync(join(raiz, "api"), join(build, "api"), { recursive: true });
rmSync(join(build, "api", "store-memory.js"), { force: true }); // usa node:fs; en Lambda no hace falta
const pkg = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8"));
writeFileSync(join(build, "package.json"), JSON.stringify({ name: "edificios-api", type: "module", private: true,
  dependencies: { "@simplewebauthn/server": pkg.dependencies["@simplewebauthn/server"] } }, null, 1));
execFileSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: build, stdio: "inherit", shell: true });
const zip = join(tmpdir(), `edificios-api-${Date.now()}.zip`);
execFileSync("C:/Windows/System32/tar.exe", ["-a", "-c", "-f", zip, "-C", build, "api", "node_modules", "package.json"], { stdio: "inherit" });
console.log(`  ${zip}`);

// ---------- Lambda ----------
paso(`Función Lambda "${NOMBRE}"`);
const existente = aws(["lambda", "get-function-configuration", "--function-name", NOMBRE], { tolerar: /ResourceNotFound/ });
const SESSION_SECRET = existente?.Environment?.Variables?.SESSION_SECRET || randomBytes(32).toString("hex");
// EMAIL_PEPPER tampoco puede cambiar: con otro valor, los correos ya guardados (su HMAC) dejarían de encontrarse.
const EMAIL_PEPPER = existente?.Environment?.Variables?.EMAIL_PEPPER || randomBytes(32).toString("hex");
// CHAT_SECRET firma el pase de moderación del chat. Tiene que ser EL MISMO que el secreto CHAT_SECRET del
// proyecto de Cloudflare Pages del chat. Orden de preferencia: .env.produccion, el que ya tenga la Lambda, uno nuevo.
const CHAT_SECRET = envProd.CHAT_SECRET || existente?.Environment?.Variables?.CHAT_SECRET || randomBytes(32).toString("hex");
if (!envProd.CHAT_SECRET) console.log("  CHAT_SECRET no está en .env.produccion: se conserva el de la Lambda o se genera uno. Cópialo desde la consola de Lambda\n  al secreto CHAT_SECRET de Cloudflare Pages (y a .env.produccion) para que el chat acepte los pases.");
const variables = {
  CHAT_SECRET,
  EMAIL_PEPPER, CORREO_MODO: envProd.CORREO_MODO || "consola", WEB_URL: envProd.WEB_URL || envProd.ORIGIN.split(",")[0],
  ...(envProd.CORREO_REMITENTE ? { CORREO_REMITENTE: envProd.CORREO_REMITENTE } : {}),
  TABLA, SESSION_SECRET, RP_NAME: envProd.RP_NAME || "Edificios",
  LIVEKIT_URL: envProd.LIVEKIT_URL, LIVEKIT_API_KEY: envProd.LIVEKIT_API_KEY, LIVEKIT_API_SECRET: envProd.LIVEKIT_API_SECRET,
  ORIGIN: envProd.ORIGIN, RP_ID: envProd.RP_ID,
};
const envArg = JSON.stringify({ Variables: variables });
const envFile = join(build, "env.json");
writeFileSync(envFile, envArg);
const zipArg = `fileb://${zip.replace(/\\/g, "/")}`;
if (!existente) {
  aws(["lambda", "create-function", "--function-name", NOMBRE, "--runtime", "nodejs22.x", "--architectures", "arm64",
    "--handler", "api/lambda.handler", "--role", rolArn, "--memory-size", "256", "--timeout", "10",
    "--zip-file", zipArg, "--environment", `file://${envFile.replace(/\\/g, "/")}`, "--tags", "proyecto=edificios"]);
  console.log("  creada");
} else {
  aws(["lambda", "update-function-code", "--function-name", NOMBRE, "--zip-file", zipArg]);
  aws(["lambda", "wait", "function-updated", "--function-name", NOMBRE], { json: false });
  aws(["lambda", "update-function-configuration", "--function-name", NOMBRE, "--environment", `file://${envFile.replace(/\\/g, "/")}`]);
  console.log("  código y configuración actualizados");
}
aws(["lambda", "wait", "function-updated", "--function-name", NOMBRE], { json: false });
// Límite de concurrencia: protege la factura ante un abuso.
aws(["lambda", "put-function-concurrency", "--function-name", NOMBRE, "--reserved-concurrent-executions", "20"], { tolerar: /./ });

// ---------- Function URL ----------
paso("Dirección pública (Function URL)");
let url = aws(["lambda", "get-function-url-config", "--function-name", NOMBRE], { tolerar: /ResourceNotFound/ })?.FunctionUrl;
if (!url) {
  url = aws(["lambda", "create-function-url-config", "--function-name", NOMBRE, "--auth-type", "NONE"]).FunctionUrl;
  aws(["lambda", "add-permission", "--function-name", NOMBRE, "--statement-id", "url-publica", "--action", "lambda:InvokeFunctionUrl",
    "--principal", "*", "--function-url-auth-type", "NONE"], { tolerar: /ResourceConflict/ });
  aws(["lambda", "add-permission", "--function-name", NOMBRE, "--statement-id", "url-publica-invoke", "--action", "lambda:InvokeFunction",
    "--principal", "*", "--invoked-via-function-url"], { tolerar: /ResourceConflict|Unknown options/ });
}
rmSync(build, { recursive: true, force: true });
rmSync(zip, { force: true });
console.log(`  ${url}`);
console.log(`\nListo. Pon en web/config.js:  window.EDIFICIOS_API = "${url.replace(/\/$/, "")}";`);
