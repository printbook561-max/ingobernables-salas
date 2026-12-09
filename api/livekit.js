// Cliente mínimo de LiveKit sin SDK: pases de acceso (JWT) y API de salas (Twirp por HTTP).
// Sin dependencias para que corra igual en Lambda, en Node y en Cloudflare.

import { sign } from "./jwt.js";

// Enum TrackSource del protocolo de LiveKit.
const SOURCE = { CAMERA: 1, MICROPHONE: 2, SCREEN_SHARE: 3, SCREEN_SHARE_AUDIO: 4 };
const SOURCE_NAME = Object.fromEntries(Object.entries(SOURCE).map(([k, v]) => [v, k]));

/** Normaliza una fuente que puede llegar como texto ("MICROPHONE") o número (2). */
export function sourceName(s) {
  if (typeof s === "number") return SOURCE_NAME[s] ?? "UNKNOWN";
  return String(s ?? "UNKNOWN").toUpperCase();
}

/**
 * Pase para entrar a una sala.
 * @param {object} env  LIVEKIT_API_KEY, LIVEKIT_API_SECRET
 * @param {object} o    identity, name, room, rol ('publico'|'apoyo'|'moderacion'|'confianza'), camara (bool)
 */
export function participantToken(env, { identity, name, room, rol, camara }) {
  const esMod = rol === "moderacion" || rol === "apoyo" || rol === "confianza";
  const sources = ["microphone"];
  if (camara || esMod) sources.push("camera");
  if (esMod) sources.push("screen_share", "screen_share_audio");
  return sign(
    {
      iss: env.LIVEKIT_API_KEY,
      sub: identity,
      name,
      attributes: { rol },
      video: {
        room,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishSources: sources,
        canPublishData: true,
        canUpdateOwnMetadata: false,
        roomAdmin: false, // la moderación actúa a través de nuestra API, que comprueba el rol
      },
    },
    env.LIVEKIT_API_SECRET,
    { ttlSeconds: 4 * 3600 },
  );
}

/** Permisos completos de un participante del público, para UpdateParticipant. */
export function publicPermission({ micro = true, camara = false } = {}) {
  const sources = [];
  if (micro) sources.push("MICROPHONE");
  if (camara) sources.push("CAMERA");
  return {
    can_subscribe: true,
    can_publish: sources.length > 0,
    can_publish_data: true,
    can_publish_sources: sources,
    can_update_metadata: false,
  };
}

export class RoomService {
  /** @param {object} env LIVEKIT_URL (wss:// o https://), LIVEKIT_API_KEY, LIVEKIT_API_SECRET */
  constructor(env, fetchImpl = globalThis.fetch) {
    this.env = env;
    this.fetch = fetchImpl;
    this.base = String(env.LIVEKIT_URL || "").replace(/^ws/, "http").replace(/\/$/, "");
  }

  async #call(method, body, room) {
    const token = await sign(
      { iss: this.env.LIVEKIT_API_KEY, video: { roomAdmin: true, roomCreate: true, roomList: true, room } },
      this.env.LIVEKIT_API_SECRET,
      { ttlSeconds: 120 },
    );
    const res = await this.fetch(`${this.base}/twirp/livekit.RoomService/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`LiveKit ${method}: ${res.status} ${text.slice(0, 200)}`);
      err.status = res.status;
      // Twirp devuelve not_found cuando la sala o el participante ya no existen.
      err.notFound = res.status === 404 || /not_found/.test(text);
      throw err;
    }
    return text ? JSON.parse(text) : {};
  }

  async listParticipants(room) {
    try {
      const r = await this.#call("ListParticipants", { room }, room);
      return r.participants ?? [];
    } catch (e) {
      if (e.notFound) return [];
      throw e;
    }
  }

  getParticipant(room, identity) {
    return this.#call("GetParticipant", { room, identity }, room);
  }

  removeParticipant(room, identity) {
    return this.#call("RemoveParticipant", { room, identity }, room);
  }

  mutePublishedTrack(room, identity, trackSid, muted = true) {
    return this.#call("MutePublishedTrack", { room, identity, track_sid: trackSid, muted }, room);
  }

  updatePermission(room, identity, permission) {
    return this.#call("UpdateParticipant", { room, identity, permission }, room);
  }

  /** Mensaje de datos del servidor a toda la sala (sin remitente: el cliente solo se fía de estos). */
  sendData(room, objeto, topic = "edificios") {
    const data = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(objeto))));
    return this.#call("SendData", { room, data, kind: "RELIABLE", topic }, room);
  }

  async deleteRoom(room) {
    try {
      await this.#call("DeleteRoom", { room }, room);
    } catch (e) {
      if (!e.notFound) throw e;
    }
  }

  /** Silencia todas las pistas publicadas de una fuente (MICROPHONE o CAMERA). */
  async muteSource(room, identity, source) {
    const p = await this.getParticipant(room, identity);
    const tracks = (p.tracks ?? []).filter((t) => sourceName(t.source) === source && !t.muted);
    for (const t of tracks) await this.mutePublishedTrack(room, identity, t.sid, true);
    return tracks.length;
  }
}

/** Lee el rol que pusimos en el pase (atributo "rol"). */
export function rolDe(p) {
  return p?.attributes?.rol ?? "publico";
}
