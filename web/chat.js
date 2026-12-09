// Chat de cada comunidad. Se carga solo al abrir #/c/:slug/chat.
//
// El chat no vive en la API de Edificios: es el servicio de siempre de Ingobernables (Cloudflare Pages + D1),
// con una sala por comunidad (?sala=<slug>). Su dirección va en config.js (window.EDIFICIOS_CHAT).
//
// Tres cosas que no hay que volver a descubrir (vienen de la web anterior):
//  - Cada envío lleva una clave propia: reintentar con la misma clave no duplica el mensaje.
//  - El directo se lee con fetch, no con EventSource: así la sesión viaja en una cabecera y no en la URL.
//  - El servidor late cada 8 s. Si en 20 s no llega nada, la conexión está rota aunque el navegador
//    no lo diga, y se vuelve a abrir. Si se cambia un número, hay que cambiar el otro.

/* global esc, pinta, aviso, ocupado, api, sesionMod, $vista, pestanasComunidad */

const CHAT = String(window.EDIFICIOS_CHAT || "").replace(/\/+$/, "");
const CHAT_BASE = `${CHAT}/api/comunidad`;
// Misma clave y mismo formato que la web anterior: quien ya tenía seudónimo lo conserva.
const CLAVE_SESION_CHAT = "ingobernables.comunidad.sesion";
const CLAVE_NO_VER = "ingobernables.comunidad.silenciados";
const SILENCIO_MAXIMO_MS = 20000;

const ERRORES_CHAT = {
  red: "No hay conexión con el chat. Revisa tu red y prueba de nuevo.",
  servidor: "El chat no responde ahora. Prueba dentro de un momento.",
  peticion: "No se ha podido hacer. Prueba de nuevo.",
  sesion: "Tu sesión del chat ha caducado. Vuelve a entrar con tu seudónimo.",
  "sala.noExiste": "Esta comunidad todavía no tiene chat.",
  "seudonimo.vacio": "Escribe un seudónimo.",
  "seudonimo.corto": "El seudónimo necesita al menos 3 caracteres.",
  "seudonimo.largo": "El seudónimo puede tener 20 caracteres como mucho.",
  "seudonimo.caracteres": "Usa letras, números, espacios o . _ -",
  "seudonimo.separadores": "El seudónimo no puede empezar ni acabar con un signo, ni llevar dos seguidos.",
  "seudonimo.reservado": "Ese seudónimo está reservado. Elige otro.",
  "seudonimo.enUso": "Ese seudónimo lo está usando otra persona. Elige otro.",
  "seudonimo.reciente": "Otra persona ha hablado hoy con ese seudónimo. Elige otro.",
  "mensaje.vacio": "Escribe algo antes de enviar.",
  "mensaje.largo": "El mensaje es demasiado largo.",
  "mensaje.caracteres": "El mensaje necesita alguna letra o número.",
  "mensaje.demasiados": "Vas muy deprisa. Espera unos segundos y vuelve a enviar.",
  "mensaje.silenciado": "La moderación ha pausado tus mensajes en este chat por un tiempo. Puedes seguir leyendo.",
  "reporte.propio": "Ese mensaje es tuyo.",
  "reporte.demasiados": "Has avisado muchas veces en poco tiempo. La moderación ya lo está mirando.",
  "reporte.noExiste": "Ese mensaje ya no está.",
  "moderacion.sala": "No moderas el chat de esta comunidad.",
  "moderacion.pase": "Tu pase de moderación ha caducado. Vuelve a abrir el chat.",
  "moderacion.sinConfigurar": "La moderación del chat no está configurada en el servidor.",
  "moderacion.autor": "Esa persona no ha escrito en este chat.",
};
const textoErrorChat = (e) => ERRORES_CHAT[e.code] || ERRORES_CHAT.servidor;
const MOTIVOS_REPORTE = [["respeto", "Falta de respeto"], ["privacidad", "Datos personales o contactos"], ["spam", "Publicidad o repetición"], ["riesgo", "Alguien puede necesitar ayuda"], ["otro", "Otra cosa"]];

const sesionChat = {
  get() {
    try {
      const v = JSON.parse(localStorage.getItem(CLAVE_SESION_CHAT) || "null");
      return v && typeof v.testigo === "string" && typeof v.autorId === "string" && typeof v.seudonimo === "string" ? v : null;
    } catch { return null; }
  },
  set(s) { try { if (s) localStorage.setItem(CLAVE_SESION_CHAT, JSON.stringify(s)); else localStorage.removeItem(CLAVE_SESION_CHAT); } catch { /* seguirá mientras dure la pestaña */ } },
};
/** A quién no quiero leer. Vive solo en este navegador: nadie se entera. */
const noVer = {
  get() { try { const v = JSON.parse(localStorage.getItem(CLAVE_NO_VER) || "[]"); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } },
  set(ids) { try { localStorage.setItem(CLAVE_NO_VER, JSON.stringify([...ids])); } catch { /* se pierde al cerrar */ } },
};

async function chatApi(ruta, { metodo = "GET", testigo, cuerpo, pase } = {}) {
  const headers = { "content-type": "application/json" };
  if (testigo) headers.authorization = `Sesion ${testigo}`;
  if (pase) headers["x-pase"] = pase;
  let r;
  try { r = await fetch(`${CHAT_BASE}${ruta}`, { method: metodo, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined }); }
  catch { throw Object.assign(new Error("red"), { code: "red" }); }
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(json.error || "servidor"), { code: json.error || "servidor", status: r.status, datos: json });
  return json;
}
const claveEnvio = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Escucha una sala hasta que se llama a la función que devuelve. Reconecta sola, con espera creciente,
 * y siempre dice por dónde iba: lo que llegó mientras estaba desconectada entra al volver, en orden.
 */
function escuchaChat(sala, sesion, desde, { alMensaje, alEstado, alPerderSesion }) {
  let vivo = true;
  let cursor = desde;
  let intentos = 0;
  let control = null;
  let ultimoDato = Date.now();
  const vigilante = setInterval(() => {
    if (vivo && Date.now() - ultimoDato > SILENCIO_MAXIMO_MS) { ultimoDato = Date.now(); control?.abort(); }
  }, 4000);

  async function vuelta() {
    control = new AbortController();
    ultimoDato = Date.now();
    const headers = { accept: "text/event-stream", authorization: `Sesion ${sesion.testigo}` };
    if (cursor > 0) headers["last-event-id"] = String(cursor);
    const r = await fetch(`${CHAT_BASE}/flujo?sala=${encodeURIComponent(sala)}`, { headers, signal: control.signal });
    if (r.status === 401) { vivo = false; alPerderSesion(); return; }
    if (!r.ok || !r.body) throw new Error("flujo");
    intentos = 0;
    const lector = r.body.getReader();
    const dec = new TextDecoder();
    let resto = "";
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      ultimoDato = Date.now(); // cualquier cosa que llegue, latido incluido, es señal de vida
      resto += dec.decode(value, { stream: true });
      const trozos = resto.split("\n\n");
      resto = trozos.pop() ?? "";
      for (const trozo of trozos) {
        let tipo = "message";
        let datos = "";
        let id = null;
        for (const linea of trozo.split("\n")) {
          if (linea.startsWith(":")) continue;
          if (linea.startsWith("event:")) tipo = linea.slice(6).trim();
          else if (linea.startsWith("data:")) datos += linea.slice(5).trim();
          else if (linea.startsWith("id:")) id = Number.parseInt(linea.slice(3).trim(), 10);
        }
        if (tipo === "listo") { alEstado("conectado"); continue; }
        if (tipo === "relevo") return; // corte planificado del servidor: se reabre sin pintar error
        if (tipo !== "mensaje" || !datos) continue;
        try { const m = JSON.parse(datos); if (Number.isFinite(id)) cursor = id; alMensaje(m); } catch { /* un suceso ilegible no tumba la escucha */ }
      }
    }
  }
  (async () => {
    while (vivo) {
      try {
        alEstado(intentos === 0 ? "conectando" : "reconectando");
        await vuelta();
      } catch {
        if (!vivo) return;
        intentos += 1;
        alEstado(intentos > 2 ? "caido" : "reconectando");
        await new Promise((ok) => setTimeout(ok, Math.min(1000 * 2 ** Math.min(intentos, 4), 15000)));
      }
    }
  })();
  return () => { vivo = false; clearInterval(vigilante); control?.abort(); };
}

const NORMAS_CHAT = `
  <ul class="normas-chat">
    <li>No se piden ni se dan contactos: ni teléfonos, ni redes, ni correos.</li>
    <li>Sin datos personales, ni tuyos ni de nadie.</li>
    <li>Respeto. Hablamos de lo nuestro, sin juicios ni consejos que nadie ha pedido.</li>
    <li>Si piensas en hacerte daño, llama al 024 (España) o al 112: los tienes arriba. El chat no es un servicio de urgencias y puede que nadie lo esté leyendo ahora.</li>
  </ul>`;

const horaMensaje = (ms) => {
  const d = new Date(ms);
  const hoy = new Date().toDateString() === d.toDateString();
  return new Intl.DateTimeFormat("es-ES", hoy ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);
};

async function vistaChat(slug, sigo) {
  const { edificio: e } = await api("GET", `/api/edificios/${encodeURIComponent(slug)}`);
  if (!sigo()) return;
  const cab = `<a class="volver" href="#/" data-k="volver">‹ Todas las comunidades</a><h1>${esc(e.nombre)}</h1>${pestanasComunidad(slug, "chat")}`;
  if (!CHAT) return pinta(`${cab}<div class="vacio"><p class="vacio-titulo">El chat todavía no está disponible.</p><p>Mientras tanto, nos vemos en la reunión.</p></div>`, `Chat · ${e.nombre}`);
  let reglas;
  try { reglas = await chatApi(`/sala?sala=${encodeURIComponent(slug)}`); }
  catch (err) {
    if (sigo()) pinta(`${cab}<div class="vacio"><p class="vacio-titulo">${esc(textoErrorChat(err))}</p>${err.code === "sala.noExiste" ? "" : `<p><button class="btn secundario" id="b-chat-otra">Probar de nuevo</button></p>`}</div>`, `Chat · ${e.nombre}`);
    document.getElementById("b-chat-otra")?.addEventListener("click", () => vistaChat(slug, sigo));
    return;
  }
  if (!sigo()) return;
  const sesion = sesionChat.get();
  if (!sesion) return chatEntrada(slug, e, cab, reglas, sigo);
  return chatSala(slug, e, cab, reglas, sesion, sigo);
}

function chatEntrada(slug, e, cab, reglas, sigo, mensaje = "") {
  pinta(`${cab}
    <p class="lead">Un chat de texto para la comunidad, entre reunión y reunión.</p>
    <form id="f-chat-entrar" class="formulario">
      <label for="seudonimo">Tu seudónimo</label>
      <input id="seudonimo" name="seudonimo" required minlength="3" maxlength="20" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="go" aria-describedby="a-seudonimo"
        value="${esc(localStorage.getItem("edificios.apodo") || "")}" />
      <p class="nota" id="a-seudonimo">De 3 a 20 caracteres. No uses tu nombre real. Vale para los chats de todas las comunidades.</p>
      <details class="normas" open><summary>Normas del chat</summary>${NORMAS_CHAT}</details>
      <p class="error" id="e-chat-entrar" role="alert">${esc(mensaje)}</p>
      <button class="btn ancho" type="submit">Entrar al chat</button>
      <p class="nota">Los mensajes se borran a los ${esc(reglas.diasHistorial)} días. Un seudónimo no es anonimato total: no pedimos ni guardamos tu nombre, tu correo ni tu IP, pero lo que escribas lo lee toda la comunidad.</p>
    </form>`, `Chat · ${e.nombre}`);
  document.getElementById("f-chat-entrar").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const $e = document.getElementById("e-chat-entrar");
    $e.textContent = "";
    ocupado(ev.target.querySelector("button"), async () => {
      try {
        const r = await chatApi("/entrar", { metodo: "POST", cuerpo: { seudonimo: String(new FormData(ev.target).get("seudonimo")) } });
        const sesion = { testigo: r.testigo, autorId: r.autorId, seudonimo: r.seudonimo };
        sesionChat.set(sesion);
        if (sigo()) chatSala(slug, e, cab, reglas, sesion, sigo);
      } catch (err) { $e.textContent = textoErrorChat(err); document.getElementById("seudonimo").focus(); }
    });
  });
}

async function chatSala(slug, e, cab, reglas, sesion, sigo) {
  const q = `?sala=${encodeURIComponent(slug)}`;
  const mensajes = new Map(); // id -> mensaje
  const ocultosPorMi = noVer.get();
  let pase = null;            // pase de moderación del chat, si quien mira modera esta comunidad
  let parar = () => {};
  let abiertoMenu = null;     // id del mensaje con las opciones desplegadas
  let pendiente = null;       // envío en curso: { texto, clave }, para reintentar sin duplicar

  pinta(`${cab}
    <div class="chat">
      <div class="chat-cab">
        <p class="nota"><span id="chat-estado">Conectando…</span> · Estás como <strong>${esc(sesion.seudonimo)}</strong></p>
        <button class="btn mini secundario" id="b-chat-salir" type="button">Salir del chat</button>
      </div>
      <details class="normas"><summary>Normas del chat</summary>${NORMAS_CHAT}</details>
      <div id="chat-mod"></div>
      <ol id="chat-lista" class="chat-lista" aria-label="Mensajes"></ol>
      <p class="nota" id="chat-vacio" hidden>Todavía no ha escrito nadie. Puedes empezar tú.</p>
      <div id="chat-nuevos" class="sr" role="status"></div>
      <form id="f-chat" class="chat-caja">
        <label class="sr" for="chat-texto">Escribe un mensaje</label>
        <textarea id="chat-texto" rows="2" maxlength="${esc(reglas.largoMensaje)}" placeholder="Escribe un mensaje" enterkeyhint="send"></textarea>
        <button class="btn" type="submit">Enviar</button>
      </form>
      <p class="error" id="e-chat" role="alert"></p>
    </div>`, `Chat · ${e.nombre}`);

  const $lista = document.getElementById("chat-lista");
  const $estado = document.getElementById("chat-estado");
  const $error = document.getElementById("e-chat");
  const $texto = document.getElementById("chat-texto");
  const $mod = document.getElementById("chat-mod");
  const TEXTO_ESTADO = { conectando: "Conectando…", conectado: "En directo", reconectando: "Reconectando…", caido: "Sin conexión. Reintentando…" };

  function filaMensaje(m) {
    const mio = m.autorId === sesion.autorId;
    const abierto = abiertoMenu === m.id;
    return `<li class="msg ${mio ? "mio" : ""}" data-id="${m.id}">
      <p class="msg-cab"><strong>${esc(m.seudonimo)}</strong> <span class="nota">${esc(horaMensaje(m.creado))}</span></p>
      <p class="msg-texto">${esc(m.texto)}</p>
      ${mio && !pase ? "" : `<button class="msg-mas" type="button" data-menu="${m.id}" aria-expanded="${abierto}" aria-label="Opciones del mensaje de ${esc(m.seudonimo)}">···</button>`}
      ${abierto ? `<div class="msg-menu">
        ${mio ? "" : `<label class="sr" for="motivo-${m.id}">Motivo del aviso</label>
          <select id="motivo-${m.id}">${MOTIVOS_REPORTE.map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select>
          <button class="btn mini secundario" type="button" data-reporta="${m.id}">Avisar a moderación</button>
          <button class="btn mini secundario" type="button" data-nover="${esc(m.autorId)}">No ver sus mensajes</button>`}
        ${pase ? `<button class="btn mini peligro" type="button" data-oculta="${m.id}">Ocultar mensaje</button>
          ${mio ? "" : `<button class="btn mini peligro" type="button" data-silencia="${esc(m.autorId)}" data-nombre="${esc(m.seudonimo)}">Pausar sus mensajes 24 h</button>`}` : ""}
      </div>` : ""}
    </li>`;
  }
  function pintaLista(bajar) {
    const cerca = window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
    const visibles = [...mensajes.values()].filter((m) => !ocultosPorMi.has(m.autorId)).sort((a, b) => a.id - b.id);
    $lista.innerHTML = visibles.map(filaMensaje).join("");
    document.getElementById("chat-vacio").hidden = visibles.length > 0;
    if (bajar || cerca) window.scrollTo(0, document.body.scrollHeight);
  }

  // ---- moderación del chat, con el pase de la plataforma ----
  async function pidePase() {
    const s = sesionMod.get();
    if (!s) return;
    try {
      const r = await api("POST", "/api/mod/chat/pase", {}, s);
      if (r.edificios.includes(slug)) { pase = r.pase; pintaMod(); pintaLista(false); }
    } catch { /* sin pase, el chat sigue como para cualquiera */ }
  }
  let colaAbierta = false;
  async function pintaMod() {
    if (!pase) return;
    if (!colaAbierta) {
      let n = "";
      try { n = (await chatApi(`/reportes${q}`, { pase })).reportes.length; } catch { /* se verá al abrir */ }
      $mod.innerHTML = `<div class="chat-mod"><p><strong>Moderas este chat.</strong> En cada mensaje tienes «···» para ocultarlo o pausar a quien lo escribió.</p>
        <button class="btn mini secundario" type="button" data-cola>Avisos pendientes${n === "" ? "" : ` (${n})`}</button></div>`;
      return;
    }
    try {
      const [{ reportes }, { silencios }] = await Promise.all([chatApi(`/reportes${q}`, { pase }), chatApi(`/silencios${q}`, { pase })]);
      const motivo = Object.fromEntries(MOTIVOS_REPORTE);
      $mod.innerHTML = `<div class="chat-mod">
        <div class="fila entre"><h2>Avisos pendientes <span class="cuenta">${reportes.length}</span></h2><button class="btn mini secundario" type="button" data-cola>Cerrar</button></div>
        ${reportes.length ? `<ul class="lista">${reportes.map((r) => `<li><span>${esc(r.mensaje.seudonimo)}: ${esc(r.mensaje.texto)}<small>${esc(motivo[r.motivo] ?? r.motivo)} · ${esc(horaMensaje(r.creado))}${r.mensaje.oculto ? " · oculto" : ""}</small></span>
          <div class="par"><button class="btn mini peligro" type="button" data-resuelve="${r.id}" data-accion="ocultar">Ocultar</button><button class="btn mini secundario" type="button" data-resuelve="${r.id}" data-accion="cerrar">Dejarlo</button></div></li>`).join("")}</ul>` : `<p class="nota">No hay avisos pendientes.</p>`}
        ${silencios.length ? `<h2>En pausa <span class="cuenta">${silencios.length}</span></h2><ul class="lista">${silencios.map((x) => `<li><span>${esc(x.seudonimo || "Alguien")}<small>hasta ${esc(horaMensaje(x.hasta))}</small></span>
          <button class="btn mini secundario" type="button" data-devuelve="${esc(x.autorId)}">Devolver la palabra</button></li>`).join("")}</ul>` : ""}
      </div>`;
    } catch (err) { $mod.innerHTML = `<div class="chat-mod"><p class="error">${esc(textoErrorChat(err))}</p></div>`; if (err.code === "moderacion.pase") pase = null; }
  }

  function fuera(mensaje) {
    parar();
    sesionChat.set(null);
    if (sigo()) chatEntrada(slug, e, cab, reglas, sigo, mensaje);
  }

  $vista.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.id === "b-chat-salir") {
      parar();
      chatApi("/salir", { metodo: "POST", testigo: sesion.testigo }).catch(() => {});
      sesionChat.set(null);
      return chatEntrada(slug, e, cab, reglas, sigo);
    }
    if (b.dataset.menu) { abiertoMenu = abiertoMenu === Number(b.dataset.menu) ? null : Number(b.dataset.menu); pintaLista(false); return $lista.querySelector(`[data-menu="${b.dataset.menu}"]`)?.focus(); }
    if (b.dataset.cola != null) { colaAbierta = !colaAbierta; return pintaMod(); }
    const hecho = (texto) => { abiertoMenu = null; aviso(texto); pintaLista(false); };
    ocupado(b, async () => {
      try {
        if (b.dataset.reporta) {
          await chatApi(`/reportes${q}`, { metodo: "POST", testigo: sesion.testigo, cuerpo: { mensajeId: Number(b.dataset.reporta), motivo: document.getElementById(`motivo-${b.dataset.reporta}`).value } });
          hecho("Gracias. La moderación lo revisará.");
        } else if (b.dataset.nover) {
          ocultosPorMi.add(b.dataset.nover); noVer.set(ocultosPorMi);
          hecho("Ya no verás sus mensajes en este móvil. Esa persona no se entera.");
        } else if (b.dataset.oculta) {
          await chatApi("/moderar", { metodo: "POST", pase, cuerpo: { mensajeId: Number(b.dataset.oculta), accion: "ocultar" } });
          mensajes.delete(Number(b.dataset.oculta));
          hecho("Mensaje ocultado.");
        } else if (b.dataset.silencia) {
          await chatApi("/moderar", { metodo: "POST", pase, cuerpo: { autorId: b.dataset.silencia, sala: slug, accion: "silenciar" } });
          hecho(`${b.dataset.nombre} no podrá escribir en este chat durante 24 horas. Puede seguir leyendo.`);
          if (colaAbierta) pintaMod();
        } else if (b.dataset.resuelve) {
          await chatApi("/moderar", { metodo: "POST", pase, cuerpo: { reporteId: Number(b.dataset.resuelve), accion: b.dataset.accion } });
          aviso(b.dataset.accion === "ocultar" ? "Mensaje ocultado." : "Aviso cerrado.");
          if (b.dataset.accion === "ocultar") { const h = await chatApi(`/mensajes${q}`, { testigo: sesion.testigo }); mensajes.clear(); for (const m of h.mensajes) mensajes.set(m.id, m); pintaLista(false); }
          await pintaMod();
        } else if (b.dataset.devuelve) {
          await chatApi("/moderar", { metodo: "POST", pase, cuerpo: { autorId: b.dataset.devuelve, sala: slug, accion: "desilenciar" } });
          aviso("Ya puede volver a escribir.");
          await pintaMod();
        }
      } catch (err) {
        if (err.code === "sesion") return fuera(ERRORES_CHAT.sesion);
        aviso(textoErrorChat(err));
      }
    });
  };

  document.getElementById("f-chat").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const texto = $texto.value.trim();
    if (!texto) return;
    $error.textContent = "";
    // Si el envío anterior falló con este mismo texto, se reintenta con su clave: no sale dos veces.
    if (!pendiente || pendiente.texto !== texto) pendiente = { texto, clave: claveEnvio() };
    ocupado(ev.target.querySelector("button"), async () => {
      try {
        const r = await chatApi(`/mensajes${q}`, { metodo: "POST", testigo: sesion.testigo, cuerpo: pendiente });
        pendiente = null;
        $texto.value = "";
        mensajes.set(r.mensaje.id, r.mensaje);
        pintaLista(true);
      } catch (err) {
        if (err.code === "sesion") return fuera(ERRORES_CHAT.sesion);
        $error.textContent = err.code === "mensaje.demasiados" && err.datos?.espera ? `Vas muy deprisa. Espera ${err.datos.espera} s y vuelve a enviar.` : textoErrorChat(err);
      }
      $texto.focus();
    });
  });
  // Intro envía; Mayús+Intro hace un salto de línea. En el móvil, el botón.
  $texto.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && matchMedia("(hover: hover)").matches) { ev.preventDefault(); document.getElementById("f-chat").requestSubmit(); }
  });

  let historial;
  try { historial = await chatApi(`/mensajes${q}`, { testigo: sesion.testigo }); }
  catch (err) {
    if (err.code === "sesion") return fuera(ERRORES_CHAT.sesion);
    $estado.textContent = textoErrorChat(err);
    return;
  }
  if (!sigo()) return;
  for (const m of historial.mensajes) mensajes.set(m.id, m);
  pintaLista(true);
  const ultimo = historial.mensajes.length ? historial.mensajes[historial.mensajes.length - 1].id : 0;
  parar = escuchaChat(slug, sesion, ultimo, {
    alMensaje: (m) => {
      if (mensajes.has(m.id)) return;
      mensajes.set(m.id, m);
      pintaLista(false);
      // Se anuncia el mensaje nuevo, una vez, a quien usa lector de pantalla.
      if (m.autorId !== sesion.autorId && !ocultosPorMi.has(m.autorId)) document.getElementById("chat-nuevos").textContent = `${m.seudonimo}: ${m.texto}`;
    },
    alEstado: (estado) => { if ($estado.isConnected) $estado.textContent = TEXTO_ESTADO[estado]; },
    alPerderSesion: () => fuera(ERRORES_CHAT.sesion),
  });
  limpiezaVista = () => parar();
  pidePase();
}
