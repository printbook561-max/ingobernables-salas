// Entrada para AWS Lambda (Function URL, formato de evento 2.0).
// Variables de entorno: TABLA, LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, SESSION_SECRET, ORIGIN, RP_ID, RP_NAME.

import { createApp } from "./app.js";
import { DynamoStore } from "./store-dynamo.js";
import { seed } from "./seed.js";

const store = new DynamoStore(process.env.TABLA);
let handle;
let sembrado;

async function app() {
  if (!sembrado) sembrado = seed(store); // solo carga datos si la tabla está vacía
  await sembrado;
  handle ??= createApp({ env: process.env, store });
  return handle;
}

export async function handler(event) {
  const h = await app();
  const http = event.requestContext?.http ?? {};
  const host = event.headers?.host ?? "lambda";
  const url = `https://${host}${event.rawPath ?? "/"}${event.rawQueryString ? `?${event.rawQueryString}` : ""}`;
  const method = http.method ?? "GET";
  const body = event.body == null || ["GET", "HEAD"].includes(method)
    ? undefined
    : event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
  const res = await h(new Request(url, { method, headers: event.headers ?? {}, body }));
  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers),
    body: await res.text(),
    isBase64Encoded: false,
  };
}
