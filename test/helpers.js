// Utilidades de prueba: LiveKit simulado y un autenticador de passkeys por software.
import { createHash, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import { verify, b64url, fromB64url } from "../api/jwt.js";

// ---------- LiveKit simulado ----------
export function fakeLiveKit(secret = "secret") {
  const rooms = new Map(); // nombre -> Map(identity -> participante)
  const calls = [];
  const notFound = () => new Response(JSON.stringify({ code: "not_found", msg: "not found" }), { status: 404 });

  async function fetchImpl(url, init) {
    const method = url.split("/").pop();
    const auth = (init.headers.authorization || "").replace("Bearer ", "");
    const claims = await verify(auth, secret);
    if (!claims?.video?.roomAdmin) return new Response(JSON.stringify({ code: "unauthenticated" }), { status: 401 });
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    const room = rooms.get(body.room);
    const p = room?.get(body.identity);
    switch (method) {
      case "ListParticipants": return room ? Response.json({ participants: [...room.values()] }) : notFound();
      case "GetParticipant": return p ? Response.json(p) : notFound();
      case "RemoveParticipant": if (!p) return notFound(); room.delete(body.identity); return Response.json({});
      case "MutePublishedTrack": {
        const t = p?.tracks.find((x) => x.sid === body.track_sid);
        if (!t) return notFound();
        t.muted = body.muted; return Response.json({ track: t });
      }
      case "UpdateParticipant": if (!p) return notFound(); p.permission = body.permission; return Response.json(p);
      case "DeleteRoom": if (!room) return notFound(); rooms.delete(body.room); return Response.json({});
      case "SendData": return room ? Response.json({}) : notFound();
      default: return new Response("{}", { status: 404 });
    }
  }

  /** Simula que alguien entra con su pase y publica micro (y cámara si se pide). */
  async function join(token, { camara = false } = {}) {
    const c = await verify(token, secret);
    if (!c?.video?.roomJoin) throw new Error("pase inválido");
    if (!rooms.has(c.video.room)) rooms.set(c.video.room, new Map());
    const tracks = [{ sid: `TR_${c.sub}_mic`, source: "MICROPHONE", muted: false }];
    if (camara) tracks.push({ sid: `TR_${c.sub}_cam`, source: "CAMERA", muted: false });
    rooms.get(c.video.room).set(c.sub, { identity: c.sub, name: c.name, attributes: c.attributes, tracks });
    return c;
  }

  return { fetchImpl, join, rooms, calls };
}

// ---------- autenticador de passkeys por software ----------
function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b;
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor: tipo no soportado");
}
const sha = (b) => createHash("sha256").update(b).digest();

export function softAuthenticator({ rpId = "localhost", origin = "http://localhost:8787" } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credId = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
  let counter = 0;
  let userHandle = null;
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    credId: b64url(credId),
    register(options) {
      userHandle = options.user.id;
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, fromB64url(jwk.x)], [-3, fromB64url(jwk.y)]]));
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const authData = Buffer.concat([sha(rpId), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, credId, cose]);
      const att = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return {
        id: b64url(credId), rawId: b64url(credId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { clientDataJSON: b64url(clientData("webauthn.create", options.challenge)), attestationObject: b64url(att), transports: ["internal"] },
      };
    },
    authenticate(options) {
      counter++;
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(counter);
      const authData = Buffer.concat([sha(rpId), Buffer.from([0x05]), cnt]);
      const cd = clientData("webauthn.get", options.challenge);
      const signature = nodeSign("sha256", Buffer.concat([authData, sha(cd)]), { key: privateKey, dsaEncoding: "der" });
      return {
        id: b64url(credId), rawId: b64url(credId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { authenticatorData: b64url(authData), clientDataJSON: b64url(cd), signature: b64url(signature), userHandle },
      };
    },
  };
}
