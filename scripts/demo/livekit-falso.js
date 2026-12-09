// LiveKit FALSO para el modo demostración (DEMO=1 en el servidor local). No es parte de la web:
// el servidor local lo sirve en lugar de vendor/livekit-client.umd.js. No hay audio ni vídeo;
// solo imita lo que web/app.js usa de livekit-client, hablando con las rutas /demo/lk/* del servidor.
(function () {
  "use strict";
  const RoomEvent = Object.fromEntries(["TrackSubscribed", "TrackUnsubscribed", "LocalTrackPublished", "LocalTrackUnpublished", "ParticipantConnected", "DataReceived",
    "ParticipantDisconnected", "TrackMuted", "TrackUnmuted", "ActiveSpeakersChanged", "ParticipantPermissionsChanged", "AudioPlaybackStatusChanged",
    "Reconnecting", "Reconnected", "Disconnected"].map((n) => [n, n]));
  const DisconnectReason = { CLIENT_INITIATED: 1, PARTICIPANT_REMOVED: 4, ROOM_DELETED: 5 };
  const FUENTE = { camera: 1, microphone: 2, screen_share: 3, screen_share_audio: 4, CAMERA: 1, MICROPHONE: 2 };
  const pide = (ruta, cuerpo) => fetch(ruta, cuerpo ? { method: "POST", body: JSON.stringify(cuerpo) } : undefined).then((r) => r.json());
  const tiene = (p, fuente) => (p.tracks || []).some((t) => t.source === fuente && !t.muted);

  class Room {
    constructor() { this.oyentes = {}; this.remoteParticipants = new Map(); this.canPlaybackAudio = true; this.localParticipant = null; }
    on(ev, fn) { (this.oyentes[ev] ||= []).push(fn); return this; }
    emite(ev, ...a) { (this.oyentes[ev] || []).forEach((fn) => fn(...a)); }
    async startAudio() {}

    async connect(_url, token) {
      this.token = token;
      const c = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const nombre = decodeURIComponent(escape(c.name)); // el JWT va en UTF-8
      await pide("/demo/lk/unirse", { token });
      const room = this;
      const pon = async (fuente, activa) => { await pide("/demo/lk/pista", { token, fuente, activa }); };
      this.localParticipant = {
        identity: c.sub, name: nombre, attributes: c.attributes || {}, isSpeaking: false,
        isMicrophoneEnabled: false, isCameraEnabled: false,
        permissions: { canPublish: true, canPublishSources: (c.video.canPublishSources || []).map((s) => FUENTE[s]) },
        async setMicrophoneEnabled(v) { this.isMicrophoneEnabled = v; await pon("MICROPHONE", v); room.emite(v ? "TrackUnmuted" : "TrackMuted", { source: "microphone", kind: "audio" }, this); },
        async setCameraEnabled(v) { this.isCameraEnabled = v; await pon("CAMERA", v); },
      };
      this.reloj = setInterval(() => this.sincroniza().catch(() => {}), 1500);
      await this.sincroniza();
    }

    async disconnect() {
      clearInterval(this.reloj);
      if (this.token) await pide("/demo/lk/salir", { token: this.token }).catch(() => {});
    }

    async sincroniza() {
      const yo = this.localParticipant;
      const r = await pide(`/demo/lk/sala?token=${encodeURIComponent(this.token)}`);
      const mio = r.participantes.find((p) => p.identity === yo.identity);
      if (!r.existe || !mio) {
        clearInterval(this.reloj);
        return this.emite("Disconnected", r.existe ? DisconnectReason.PARTICIPANT_REMOVED : DisconnectReason.ROOM_DELETED);
      }
      // Lo que la moderación me ha hecho: silenciar o cambiar permisos.
      if (yo.isMicrophoneEnabled && !tiene(mio, "MICROPHONE")) { yo.isMicrophoneEnabled = false; this.emite("TrackMuted", { source: "microphone", kind: "audio" }, yo); }
      if (yo.isCameraEnabled && !tiene(mio, "CAMERA")) { yo.isCameraEnabled = false; this.emite("TrackMuted", { source: "camera", kind: "video" }, yo); }
      if (mio.permission) {
        const nuevo = { canPublish: mio.permission.can_publish, canPublishSources: (mio.permission.can_publish_sources || []).map((s) => FUENTE[s]) };
        if (JSON.stringify(nuevo) !== JSON.stringify(yo.permissions)) {
          const previo = yo.permissions;
          yo.permissions = nuevo;
          if (!nuevo.canPublishSources.includes(2) && yo.isMicrophoneEnabled) { yo.isMicrophoneEnabled = false; }
          if (!nuevo.canPublishSources.includes(1) && yo.isCameraEnabled) { yo.isCameraEnabled = false; }
          this.emite("ParticipantPermissionsChanged", previo, yo);
        }
      }
      // Mensajes de datos del servidor (sin remitente), cada uno una vez.
      const avisos = r.avisos || [];
      for (const a of avisos.slice(this.avisosVistos || 0)) {
        this.emite("DataReceived", Uint8Array.from(atob(a.data), (ch) => ch.charCodeAt(0)), undefined, 0, a.topic);
      }
      this.avisosVistos = avisos.length;
      // El resto de la sala.
      const otros = r.participantes.filter((p) => p.identity !== yo.identity);
      const firma = JSON.stringify(otros);
      if (firma === this.firma) return;
      this.firma = firma;
      this.remoteParticipants = new Map(otros.map((p, i) => [p.identity, {
        identity: p.identity, name: p.name, attributes: p.attributes || {},
        isMicrophoneEnabled: tiene(p, "MICROPHONE"), isCameraEnabled: tiene(p, "CAMERA"),
        isSpeaking: i === 0 && tiene(p, "MICROPHONE"),
      }]));
      this.emite("ParticipantConnected");
    }
  }

  window.LivekitClient = { Room, RoomEvent, DisconnectReason, esDemo: true };
})();
