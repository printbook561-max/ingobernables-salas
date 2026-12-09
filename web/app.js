// Edificios · SPA sin framework. Rutas por hash:
//   #/                portada: todas las comunidades y qué hay abierto ahora
//   #/c/:slug         la puerta de una comunidad (enlace fijo para compartir). #/e/:slug es un alias.
//   #/sala/:id        entrar a una sala (apodo → puerta → sala)
//   #/mod             moderación: entrar con passkey, abrir salas, invitar
//   #/alta/:codigo    alta de moderación con passkey
//   #/apoyo/:id       co-moderación con un código de un uso
//   #/acceso/:codigo  enlace de acceso que llega por correo (un uso, 15 minutos)
//   #/admin           administración de la plataforma y equipo de cada comunidad
//   #/c/:slug/chat      chat de texto de la comunidad (web/chat.js, se carga al entrar)
//   #/c/:slug/gratitud  muro de gratitud de la comunidad (web/gratitud.js)
//   #/gratitud          «Mi gratitud»: listas personales, solo en este navegador (web/gratitud.js)
//   #/aval/:codigo    canjear un aval de un espacio por invitación
"use strict";

const API = window.EDIFICIOS_API || "";
const TITULO = document.title;
const $vista = document.getElementById("vista");
const $avisos = document.getElementById("avisos");
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

// ---------- utilidades ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const TRAZOS = {
  micro: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  camara: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="M15 10.5l6-3v9l-6-3z"/>',
  salir: '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4M18 12H9"/>',
  escudo: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
  taza: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10h2a2 2 0 0 1 0 5h-2M8 3v3M12 3v3"/>',
  flecha: '<path d="M9 6l6 6-6 6"/>',
};
TRAZOS.microNo = TRAZOS.micro + '<path d="M4 4l16 16"/>';
TRAZOS.camaraNo = TRAZOS.camara + '<path d="M4 4l16 16"/>';
const icono = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${TRAZOS[n]}</svg>`;

/** Aviso breve. Se anuncia una vez a los lectores de pantalla (role="status"). */
function aviso(texto) {
  $avisos.textContent = texto;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { $avisos.textContent = ""; }, 7000);
}

async function api(method, path, body, sesion) {
  const headers = { "content-type": "application/json" };
  if (sesion) headers.authorization = `Bearer ${sesion}`;
  let r;
  try {
    r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw Object.assign(new Error("No hay conexión. Revisa tu red y prueba de nuevo."), { code: "red" });
  }
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(json.mensaje || "Algo ha fallado. Prueba de nuevo."), { code: json.error, status: r.status });
  return json;
}

/** Las librerías pesadas se cargan solo cuando hacen falta: la portada abre rápido con mala cobertura. */
const cargadas = {};
function carga(src) {
  cargadas[src] ??= new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => { delete cargadas[src]; s.remove(); mal(new Error("No se pudo cargar una parte de la página. Revisa tu conexión y prueba de nuevo.")); };
    document.head.appendChild(s);
  });
  return cargadas[src];
}
const cargaLiveKit = () => carga("vendor/livekit-client.umd.js");
const cargaPasskeys = () => carga("vendor/simplewebauthn-browser.umd.min.js");

function dispositivo() {
  let d = localStorage.getItem("edificios.dispositivo");
  if (!d) {
    d = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("edificios.dispositivo", d);
  }
  return d;
}

const sesionMod = {
  get: () => sessionStorage.getItem("edificios.mod"),
  set: (s) => sessionStorage.setItem("edificios.mod", s),
  borrar: () => sessionStorage.removeItem("edificios.mod"),
};
const llaves = {
  get: (slug) => localStorage.getItem(`edificios.llave.${slug}`),
  set: (slug, l) => localStorage.setItem(`edificios.llave.${slug}`, l),
};

/** Pinta una pantalla nueva y lleva el foco a su título. */
function pinta(html, titulo) {
  $vista.innerHTML = html;
  document.title = titulo ? `${titulo} · Edificios` : TITULO;
  const h1 = $vista.querySelector("h1");
  if (h1) h1.tabIndex = -1;
  (h1 || $vista).focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/** Vuelve a pintar un trozo sin perder el foco (los elementos enfocables llevan data-k). */
function repinta($el, html) {
  if ($el.dataset.html === html) return false;
  const k = $el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  $el.dataset.html = html;
  $el.innerHTML = html;
  if (k) $el.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
  return true;
}

/** Deshabilita un botón mientras dura una operación, para no repetirla con dos toques. */
async function ocupado(boton, fn) {
  if (boton.getAttribute("aria-busy") === "true") return;
  boton.setAttribute("aria-busy", "true");
  boton.disabled = true;
  try { return await fn(); } finally { boton.removeAttribute("aria-busy"); boton.disabled = false; }
}

async function copia(texto) {
  try { await navigator.clipboard.writeText(texto); aviso("Copiado."); }
  catch { aviso("No se pudo copiar. Mantén pulsado el texto para copiarlo."); }
}

// Actualización periódica de la pantalla actual (solo con la pestaña a la vista).
let sondeo = null;
function sondea(ms, fn) {
  paraSondeo();
  const tick = () => { if (!document.hidden) fn().catch(() => {}); };
  sondeo = { id: setInterval(tick, ms), tick };
}
function paraSondeo() { if (sondeo) clearInterval(sondeo.id); sondeo = null; }
document.addEventListener("visibilitychange", () => { if (!document.hidden) sondeo?.tick(); });

// ---------- horarios: hora de la comunidad → hora local de quien visita ----------
function offsetMin(tz, fecha) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(fecha).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(fecha.getTime() / 60000) * 60000) / 60000;
}

/** Instante de y-m-d hh:mm en la zona tz. */
function enZona(tz, y, m, d, hh, mm) {
  const guess = Date.UTC(y, m, d, hh, mm);
  let t = guess - offsetMin(tz, new Date(guess)) * 60000;
  t = guess - offsetMin(tz, new Date(t)) * 60000;
  return new Date(t);
}

/** Ocurrencias (inicio, fin) de un horario desde ayer hasta dentro de 8 días. */
function ocurrencias(h) {
  const [hh, mm] = h.inicio.split(":").map(Number);
  const out = [];
  for (let i = -1; i < 9; i++) {
    const base = new Date(Date.now() + i * 86400000);
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: h.tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
      .formatToParts(base).map((x) => [x.type, x.value]));
    const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
    if (!h.dias.includes(dow)) continue;
    const ini = enZona(h.tz, +p.year, +p.month - 1, +p.day, hh, mm);
    out.push({ ini, fin: new Date(ini.getTime() + h.minutos * 60000), tz: h.tz });
  }
  return out;
}

const hora = (d, tz) => d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", timeZone: tz });

/** "hoy a las 16:30", "mañana a las 16:30", "el jueves a las 16:30" (en la hora de quien mira). */
function cuando(d) {
  const hoy = new Date().toDateString();
  const manana = new Date(Date.now() + 86400000).toDateString();
  const dia = d.toDateString() === hoy ? "hoy" : d.toDateString() === manana ? "mañana" : `el ${DIAS[d.getDay()]}`;
  return `${dia} a las ${hora(d)}`;
}

const CIUDADES = { Mexico_City: "Ciudad de México", Bogota: "Bogotá", Sao_Paulo: "São Paulo", New_York: "Nueva York" };
const ciudad = (tz) => { const c = String(tz).split("/").pop(); return CIUDADES[c] ?? c.replaceAll("_", " "); };

/** "hoy a las 16:00" o, si quien mira está en otra zona, "hoy a las 16:00 de Madrid, que para ti son las 09:00". */
function cuandoReunion(o) {
  const local = hora(o.ini);
  const alli = hora(o.ini, o.tz);
  if (local === alli) return cuando(o.ini);
  return `${cuando(o.ini).replace(local, alli)} de ${ciudad(o.tz)}, que para ti son las ${local}`;
}

function agenda(sala) {
  const ya = new Date();
  const todas = (sala.horario || []).flatMap(ocurrencias).sort((a, b) => a.ini - b.ini);
  const dias = [...new Set(todas.map((o) => o.ini.getDay()))].sort();
  const ref = todas.find((o) => o.fin > ya);
  return {
    ahora: todas.find((o) => o.ini <= ya && o.fin > ya) || null,
    proxima: todas.find((o) => o.ini > ya) || null,
    resumen: ref ? `${dias.length === 7 ? "Todos los días" : dias.map((d) => DIAS[d]).join(", ")}, de ${hora(ref.ini)} a ${hora(ref.fin)}` : "",
  };
}

/** Texto del estado de una sala abierta: nunca una cuenta atrás, solo la hora a la que termina. */
function hasta(sala) {
  if (!sala.finPrevisto) return "";
  const fin = new Date(sala.finPrevisto);
  return fin > new Date() ? `hasta las ${hora(fin)}` : "terminando";
}
const esEmergencia = (sala) => sala.tipo === "emergencia";
// Sala abierta sin moderación (solo donde la comunidad lo permite). Se dice siempre con estas palabras.
const AUTOGESTIONADA = "Reunión autogestionada (sin moderación)";
const CON_ROL = ["moderacion", "apoyo", "confianza"];
const nombreFase = (sala) => (sala.autogestion ? AUTOGESTIONADA : esEmergencia(sala) ? "Reunión de emergencia abierta ahora" : sala.fase === "cafelito" ? "Cafelito abierto" : "Reunión en curso");
/** Orden de lo abierto: primero la reunión de emergencia, luego la reunión, luego el Cafelito. */
const pesoAbierta = (s) => (esEmergencia(s) ? 0 : s.fase === "cafelito" ? 2 : 1);
// Junto a una reunión de emergencia, una línea discreta: esto no es un servicio de urgencias.
const NOTA_EMERGENCIA = "Si piensas en hacerte daño, llama al 024 (España) o al 112: los tienes arriba. Esto es apoyo entre iguales, no un servicio de urgencias.";
const QUE_ES_CAFELITO = "El Cafelito es la charla informal de después de la reunión.";
const NORMA_CAFELITO = "Cafelito: charla informal. No se piden ni se dan contactos en la sala.";

/** Texto de la próxima reunión de una sala que no está abierta. Solo promete lo que dice el horario. */
function proximaTexto(sala) {
  const a = agenda(sala);
  if (a.ahora) return "La reunión de hoy todavía no ha abierto. Abrirá cuando llegue la moderación.";
  if (a.proxima) return `La próxima reunión es ${cuandoReunion(a.proxima)}.`;
  return "Todavía no hay una próxima reunión prevista.";
}

/** La sala que representa a una comunidad: la abierta o, si no hay, la de la reunión más cercana. */
function salaPrincipal(salas) {
  const abiertas = salas.filter((s) => s.abierta);
  if (abiertas.length) return abiertas.sort((a, b) => pesoAbierta(a) - pesoAbierta(b))[0];
  const con = salas.filter((s) => !esEmergencia(s)).map((s) => ({ s, a: agenda(s) }));
  const enHora = con.find((x) => x.a.ahora);
  if (enHora) return enHora.s;
  return con.filter((x) => x.a.proxima).sort((x, y) => x.a.proxima.ini - y.a.proxima.ini)[0]?.s ?? salas[0];
}

const ACCESO = {
  abierta: "Entrada libre con apodo",
  con_llamada: "Alguien de moderación te recibe en la puerta",
  por_invitacion: "Por invitación de alguien de la comunidad",
};

/** Pauta para las ganas de consumir. El texto vive en el HTML estático (pie); aquí solo se reutiliza. */
function bloquePauta() {
  return `<section class="mientras" aria-labelledby="h-mientras">
    <h2 id="h-mientras">Tengo ganas ahora</h2>
    ${document.getElementById("pauta")?.innerHTML ?? ""}
    <p class="nota">Si piensas en hacerte daño, arriba tienes el 024 (España) y el 112 para emergencias.</p>
  </section>`;
}

/** Tarjeta que lleva directamente a una sala abierta: un toque desde la portada. */
function tarjetaAbierta(e, s) {
  const caf = s.fase === "cafelito";
  const em = esEmergencia(s);
  return `<li><a class="sala-abierta ${em ? "emergencia" : ""}" href="#/sala/${esc(s.id)}" data-k="ir-${esc(s.id)}">
    <span class="sa-nombre">${esc(e.nombre)}</span>
    <span class="estado abierta">${caf ? icono("taza") : `<span class="punto"></span>`}<span>${nombreFase(s)} · ${esc(em ? s.motivo ?? "" : hasta(s))}</span></span>
    <span class="sa-acceso">${em ? `${esc(hasta(s))} · ` : ""}${esc(ACCESO[e.acceso] ?? "")}</span>
    <span class="btn">${caf ? "Pásate" : "Entrar"}</span>
  </a>${em ? `<p class="nota nota-emergencia">${NOTA_EMERGENCIA}</p>` : ""}</li>`;
}

/** Es la hora, no ha llegado la moderación y la comunidad permite empezar sin ella. */
function tarjetaPorAbrir(e, s) {
  return `<li><a class="sala-abierta porabrir" href="#/sala/${esc(s.id)}" data-k="auto-${esc(s.id)}">
    <span class="sa-nombre">${esc(e.nombre)}</span>
    <span class="estado">Es la hora y aún no ha llegado la moderación</span>
    <span class="sa-acceso">Se puede empezar sin moderación, solo con voz</span>
    <span class="btn secundario">Ver cómo</span>
  </a></li>`;
}

/** Todo lo abierto en una lista de comunidades, con la reunión de emergencia siempre la primera. */
const abiertasDe = (edificios) => edificios.flatMap((e) => e.listado.filter((s) => s.abierta).map((s) => ({ e, s })))
  .sort((a, b) => pesoAbierta(a.s) - pesoAbierta(b.s));

// ---------- portada ----------
async function vistaPortada(sigo) {
  let anterior = null;
  const pintar = (edificios, primera) => {
    const abiertas = abiertasDe(edificios);
    const porAbrir = edificios.flatMap((e) => (e.listado.some((s) => s.abierta) ? [] : e.listado.filter((s) => s.autogestionable).map((s) => ({ e, s }))));
    const resto = edificios.filter((e) => !e.listado.some((s) => s.abierta || s.autogestionable)).map((e) => ({ e, s: salaPrincipal(e.listado) })).filter((x) => x.s);
    const proxima = resto.map((x) => agenda(x.s).proxima).filter(Boolean).sort((a, b) => a.ini - b.ini)[0];
    const html = `
      <section class="hero">
        <h1>Recuperarnos en compañía</h1>
        <p class="lead">Una casa común de adictos y adictas en recuperación de las drogas. Nos reunimos cada día por videollamada, con moderación.</p>
      </section>
      <section aria-labelledby="h-ahora">
        <h2 id="h-ahora">Abierto ahora</h2>
        ${abiertas.length || porAbrir.length ? `<ul class="abiertas">${abiertas.map((x) => tarjetaAbierta(x.e, x.s)).join("")}${porAbrir.map((x) => tarjetaPorAbrir(x.e, x.s)).join("")}</ul>` : `
          <div class="vacio">
            <p class="vacio-titulo">Ahora mismo no hay ninguna reunión abierta.</p>
            <p>${proxima ? `La próxima es ${esc(cuando(proxima.ini))}.` : ""} Esta página se actualiza sola: cuando abra una, aparecerá aquí.</p>
          </div>
          ${bloquePauta()}`}
      </section>
      ${resto.length ? `<section aria-labelledby="h-com">
        <h2 id="h-com">${abiertas.length ? "Las demás comunidades" : "Las comunidades"}</h2>
        <ul class="edificios">${resto.map(({ e, s }) => `
          <li><a class="tarjeta" href="#/c/${esc(e.slug)}" data-k="c-${esc(e.slug)}">
            <span class="tarjeta-titulo">${esc(e.nombre)}</span>
            <span class="tarjeta-lema">${esc(e.lema)}</span>
            <span class="estado">${esc(proximaTexto(s).replace("La próxima reunión es", "Próxima reunión:").replace(/\.$/, ""))}</span>
            <span class="flecha">${icono("flecha")}</span>
          </a></li>`).join("")}</ul>
      </section>` : ""}
      <section aria-labelledby="h-gratitud">
        <h2 id="h-gratitud">Para ti</h2>
        <ul class="edificios"><li><a class="tarjeta" href="#/gratitud" data-k="gratitud">
          <span class="tarjeta-titulo">Mi gratitud</span>
          <span class="tarjeta-lema">Una lista corta de lo que hoy agradeces. Se guarda solo en tu móvil.</span>
          <span class="flecha">${icono("flecha")}</span>
        </a></li></ul>
      </section>
      <section aria-labelledby="h-como">
        <h2 id="h-como">Cómo funciona</h2>
        <ul class="como">
          <li>Todas las comunidades compartimos lo mismo: la recuperación de la adicción a las drogas. Cada una es un espacio para cuidarse entre iguales.</li>
          <li>Entras con un apodo, sin registro. El micro y la cámara empiezan apagados: puedes solo escuchar.</li>
          <li>Las reuniones tienen moderación. No se graba.</li>
          <li>En algunas comunidades, si a la hora no ha llegado nadie a moderar, la reunión puede empezar autogestionada: solo con voz y con las normas a la vista.</li>
          <li>Al terminar la reunión, a veces hay Cafelito: un rato de charla informal.</li>
        </ul>
      </section>`;
    if (primera) pinta(html); else repinta($vista, html);
    $vista.dataset.html = html;
    // Solo se anuncia lo que cambia: una reunión que acaba de abrir.
    const ids = abiertas.map((x) => x.s.id);
    if (anterior) {
      const nueva = abiertas.find((x) => !anterior.includes(x.s.id));
      if (nueva) aviso(`${nueva.e.nombre}: acaba de abrir.`);
    }
    anterior = ids;
  };
  const { edificios } = await api("GET", "/api/edificios");
  if (!sigo()) return;
  pintar(edificios, true);
  sondea(30000, async () => { const r = await api("GET", "/api/edificios"); if (sigo()) pintar(r.edificios, false); });
}

/** Las tres puertas de una comunidad: la reunión, el chat y el muro de gratitud. */
function pestanasComunidad(slug, actual) {
  const p = (id, ruta, texto) => `<a href="#/c/${esc(slug)}${ruta}" data-k="pest-${id}" ${actual === id ? 'aria-current="page"' : ""}>${texto}</a>`;
  return `<nav class="pestanas" aria-label="Secciones de la comunidad">${p("reunion", "", "Reunión")}${p("chat", "/chat", "Chat")}${p("gratitud", "/gratitud", "Gratitud")}</nav>`;
}
/** Lo que una pantalla deja en marcha (el directo del chat, un aviso al cerrar) y hay que parar al salir de ella. */
let limpiezaVista = null;

// ---------- la puerta de una comunidad ----------
async function vistaComunidad(slug, sigo) {
  let abiertaAntes = null;
  const pintar = ({ edificio: e, salas }, todas, primera) => {
    const abiertas = salas.filter((s) => s.abierta).sort((a, b) => pesoAbierta(a) - pesoAbierta(b));
    const s = salas.length ? salaPrincipal(salas) : null;
    const varias = salas.filter((x) => !esEmergencia(x)).length > 1;
    const otras = abiertasDe(todas.filter((x) => x.slug !== slug));
    const porAbrir = salas.find((x) => x.autogestionable);
    const enlace = `${location.origin}${location.pathname}#/c/${slug}`;
    const bloqueAbierta = (x) => {
      const caf = x.fase === "cafelito";
      const em = esEmergencia(x);
      return `<div class="vacio puerta-com abierta ${em ? "emergencia" : ""}">
        <p class="estado abierta">${caf ? icono("taza") : `<span class="punto"></span>`}<span>${nombreFase(x)}${em ? ` · ${esc(x.motivo ?? "")}` : varias ? ` · ${esc(x.nombre)}` : ""}</span></p>
        <p class="vacio-titulo">${caf ? `Pásate: ${esc(hasta(x))}.` : `Puedes entrar ahora: ${esc(hasta(x))}.`}</p>
        ${caf ? `<p>${QUE_ES_CAFELITO}</p>` : ""}
        <a class="btn ancho" href="#/sala/${esc(x.id)}" data-k="ir-${esc(x.id)}">${caf ? "Pasar al Cafelito" : "Entrar ahora"}</a>
        <p class="nota">${x.autogestion ? "Solo voz. El micro empieza apagado." : `${esc(ACCESO[e.acceso] ?? "")}. El micro y la cámara empiezan apagados.`}</p>
        ${em ? `<p class="nota nota-emergencia">${NOTA_EMERGENCIA}</p>` : ""}
      </div>`;
    };
    const html = `
      <a class="volver" href="#/" data-k="volver">‹ Todas las comunidades</a>
      <h1>${esc(e.nombre)}</h1>
      ${pestanasComunidad(slug, "reunion")}
      <p class="lead">${esc(e.descripcion)}</p>
      ${abiertas.length ? abiertas.map(bloqueAbierta).join("") : porAbrir ? `
        <div class="vacio puerta-com">
          <p class="vacio-titulo">Es la hora de la reunión y aún no ha llegado la moderación.</p>
          <p>En esta comunidad la reunión puede empezar autogestionada: sin moderación, solo con voz y con las normas a la vista.</p>
          <a class="btn ancho" href="#/sala/${esc(porAbrir.id)}" data-k="auto-${esc(porAbrir.id)}">Ver cómo empezar</a>
        </div>` : `
        <div class="vacio puerta-com">
          <p class="vacio-titulo">${s ? esc(proximaTexto(s)) : "Esta comunidad todavía no tiene reuniones."}</p>
          ${s ? `<p>${esc(agenda(s).resumen)}, en tu hora. Después suele haber Cafelito.</p>` : ""}
          <p class="nota">Esta página se actualiza sola: cuando abra, aquí verás el botón para entrar.</p>
        </div>
        ${otras.length ? `<section aria-labelledby="h-otras"><h2 id="h-otras">Abierto ahora en otras comunidades</h2>
          <ul class="abiertas">${otras.map((x) => tarjetaAbierta(x.e, x.s)).join("")}</ul></section>` : ""}
        ${bloquePauta()}`}
      <details class="normas"><summary data-k="normas">Normas de la comunidad</summary><ul>${e.normas.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>
      <p><button class="btn secundario mini" id="b-compartir" data-k="compartir" data-enlace="${esc(enlace)}" data-nombre="${esc(e.nombre)}">Compartir el enlace de esta comunidad</button></p>`;
    const abiertoNormas = $vista.querySelector(".normas")?.open;
    if (primera) pinta(html, e.nombre);
    else if (repinta($vista, html) && abiertoNormas) $vista.querySelector(".normas").open = true;
    $vista.dataset.html = html;
    if (abiertaAntes === false && abiertas.length) aviso("Acaba de abrir. Ya puedes entrar.");
    abiertaAntes = abiertas.length > 0;
  };
  const pide = () => Promise.all([
    api("GET", `/api/edificios/${encodeURIComponent(slug)}`),
    api("GET", "/api/edificios").then((r) => r.edificios).catch(() => []),
  ]);
  const [com, todas] = await pide();
  if (!sigo()) return;
  pintar(com, todas, true);
  $vista.onclick = async (ev) => {
    const b = ev.target.closest("#b-compartir");
    if (!b) return;
    if (navigator.share) { try { await navigator.share({ title: b.dataset.nombre, url: b.dataset.enlace }); } catch { /* se canceló */ } }
    else copia(b.dataset.enlace);
  };
  sondea(30000, async () => { const [c, t] = await pide(); if (sigo()) pintar(c, t, false); });
}

// ---------- entrar a una sala ----------
const ERRORES_ENTRAR = {
  vetado: "En esta sesión no puedes volver a entrar. Puedes venir a la próxima reunión.",
  cerrada: "La sala acaba de cerrar.",
};

async function vistaEntrar(id, sigo) {
  const { edificio: e, sala } = await api("GET", `/api/salas/${encodeURIComponent(id)}`);
  if (!sigo()) return;
  const slug = e.slug;
  const volver = `#/c/${slug}`;
  const auto = !sala.abierta && !!sala.autogestionable; // es la hora y se puede empezar sin moderación
  const sinMod = auto || !!sala.autogestion;
  if (!sala.abierta && !auto) {
    pinta(`
      <a class="volver" href="${esc(volver)}">‹ ${esc(e.nombre)}</a>
      <h1>${esc(e.nombre)}</h1>
      <div class="vacio">
        <p class="vacio-titulo">Esta sala no está abierta ahora.</p>
        <p>${esEmergencia(sala) ? "La reunión de emergencia ya ha terminado." : esc(proximaTexto(sala))}</p>
        <p class="nota">Esta página se actualiza sola: si abre, podrás entrar desde aquí.</p>
        <a class="btn secundario" href="#/">Ver qué hay abierto ahora</a>
      </div>
      ${bloquePauta()}`, e.nombre);
    sondea(20000, async () => {
      const r = await api("GET", `/api/salas/${encodeURIComponent(id)}`);
      if (sigo() && (r.sala.abierta || r.sala.autogestionable)) { paraSondeo(); aviso(r.sala.abierta ? "Acaba de abrir. Ya puedes entrar." : "Ya es la hora de la reunión."); vistaEntrar(id, sigo); }
    });
    return;
  }
  cargaLiveKit().catch(() => {}); // se adelanta la descarga mientras la persona escribe su apodo
  const necesitaAval = e.acceso === "por_invitacion" && !llaves.get(slug);
  const llamar = sala.modo === "con_llamada";
  const caf = sala.fase === "cafelito";
  const firmaNormas = e.normas.join("|");
  const conocidas = localStorage.getItem(`edificios.normas.${slug}`) === firmaNormas;
  pinta(`
    <a class="volver" href="${esc(volver)}">‹ ${esc(e.nombre)}</a>
    <h1>${esc(e.nombre)}</h1>
    ${auto ? `<p class="estado">Es la hora y aún no ha llegado la moderación</p>`
      : `<p class="estado abierta">${caf ? icono("taza") : `<span class="punto"></span>`}<span>${nombreFase(sala)}${sala.motivo ? ` · ${esc(sala.motivo)}` : ""} · ${esc(hasta(sala))}</span></p>`}
    ${sinMod ? `<div class="vacio auto-info">
      <p class="vacio-titulo">${auto ? "Puedes empezar la reunión sin moderación" : AUTOGESTIONADA}</p>
      <ul>
        <li>Solo voz: no hay cámara.</li>
        <li>Nos cuidamos entre todos, con las normas a la vista.</li>
        <li>Si alguien no las respeta, el grupo puede pedirle que salga.</li>
        <li>Si llega la moderación, se hace cargo de la reunión.</li>
      </ul>
      <p class="nota">Si piensas en hacerte daño, llama al 024 (España) o al 112: los tienes arriba.</p>
    </div>` : ""}
    ${esEmergencia(sala) ? `<p class="nota">${NOTA_EMERGENCIA}</p>` : ""}
    ${caf ? `<p class="nota">${QUE_ES_CAFELITO} No se piden ni se dan contactos en la sala.</p>` : ""}
    <form id="f-entrar" class="formulario">
      <label for="apodo">Tu apodo</label>
      <input id="apodo" name="apodo" required minlength="2" maxlength="24" autocomplete="nickname" autocapitalize="words" spellcheck="false" enterkeyhint="go"
        aria-describedby="a-apodo" value="${esc(localStorage.getItem("edificios.apodo") || "")}" />
      <p class="nota" id="a-apodo">Como quieras que te llamen. No hace falta tu nombre real.</p>
      ${necesitaAval ? `<label for="aval">Código de invitación</label><input id="aval" name="aval" required autocomplete="off" autocapitalize="off" spellcheck="false" />` : ""}
      <details class="normas" ${conocidas && !sinMod ? "" : "open"}><summary>Normas (${e.normas.length})</summary><ul>${e.normas.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>
      <label class="check"><input type="checkbox" name="acepto" required ${conocidas ? "checked" : ""} /> <span>Tengo 18 años o más y acepto las normas</span></label>
      <p class="error" id="e-entrar" role="alert"></p>
      <button class="btn ancho" type="submit">${auto ? "Empezar la reunión sin moderación" : llamar ? "Llamar a la puerta" : caf ? "Pasar al Cafelito" : "Entrar a la sala"}</button>
      <p class="nota">${sinMod ? "El micro empieza apagado: puedes solo escuchar." : `El micro y la cámara empiezan apagados: puedes solo escuchar.${llamar ? " Alguien de moderación te abrirá la puerta." : ""}${e.video ? "" : " Esta sala es solo de voz."}`}</p>
    </form>`, e.nombre);
  const $error = document.getElementById("e-entrar");
  document.getElementById("f-entrar").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const apodo = String(f.get("apodo")).trim();
    localStorage.setItem("edificios.apodo", apodo);
    localStorage.setItem(`edificios.normas.${slug}`, firmaNormas);
    $error.textContent = "";
    const ctx = { salaId: id, titulo: e.nombre, volver, video: e.video, fase: sala.fase ?? "reunion", finPrevisto: sala.finPrevisto, tipo: sala.tipo, autogestion: sinMod, normas: e.normas };
    ocupado(ev.target.querySelector("button"), async () => {
      try {
        if (necesitaAval && !llaves.get(slug)) {
          const r = await api("POST", "/api/avales/canjear", { codigo: String(f.get("aval")).trim() });
          if (r.edificio !== slug) throw new Error("Ese código es de otra comunidad.");
          llaves.set(slug, r.llave);
        }
        const r = auto
          ? await api("POST", `/api/salas/${encodeURIComponent(id)}/autogestion`, { apodo, dispositivo: dispositivo() })
          : await api("POST", `/api/salas/${encodeURIComponent(id)}/entrar`, { apodo, dispositivo: dispositivo(), llave: llaves.get(slug) });
        if (!sigo()) return;
        if (auto) { ctx.autogestion = !!r.autogestion; ctx.finPrevisto = r.finPrevisto; }
        if (r.estado === "dentro") return enSala({ ...r, ...ctx });
        esperarEnPuerta(r.ticket, ctx, sigo);
      } catch (err) {
        // La sala ha cambiado mientras la persona escribía (ha llegado la moderación o ha pasado la hora).
        if (["no_autogestion", "con_llamada"].includes(err.code) && sigo()) { aviso("La sala ha cambiado. Mira cómo está ahora."); return vistaEntrar(id, sigo); }
        $error.textContent = ERRORES_ENTRAR[err.code] || err.message;
        if (/^apodo/.test(err.code || "")) document.getElementById("apodo").focus();
      }
    });
  });
}

function esperarEnPuerta(ticket, ctx, sigo) {
  // El mensaje no cambia mientras se espera (solo una vez, si se alarga): nada que agobie ni que
  // un lector de pantalla repita.
  pinta(`
    <h1>${esc(ctx.titulo)}</h1>
    <div class="puerta">
      <div class="respira" aria-hidden="true"></div>
      <div role="status">
        <p class="lead">Has llamado a la puerta.</p>
        <p id="p-espera">Alguien de moderación te abre en cuanto pueda. Deja esta pantalla abierta.</p>
      </div>
      <p class="nota">Mientras, respira despacio, al ritmo del círculo.</p>
    </div>
    <button class="btn secundario" id="b-irse">Dejar de esperar</button>`, ctx.titulo);
  let vivo = true;
  const inicio = Date.now();
  const fin = (texto) => pinta(`<h1>${esc(ctx.titulo)}</h1><p class="lead">${esc(texto)}</p>
    <p><a class="btn" href="#/">Ver qué hay abierto ahora</a></p><p><a class="volver" href="${esc(ctx.volver)}">‹ Volver a la comunidad</a></p>`, ctx.titulo);
  document.getElementById("b-irse").onclick = () => { vivo = false; location.hash = ctx.volver; };
  const paso = async () => {
    if (!vivo || !sigo()) return;
    try {
      const r = await api("GET", `/api/puerta/${encodeURIComponent(ticket)}`);
      if (!vivo || !sigo()) return;
      if (r.estado === "admitido") return enSala({ ...r, ...ctx });
      if (r.estado === "rechazado") return fin("Esta vez no ha sido posible entrar en esta sala.");
      if (r.estado === "caducado") return fin("La sala se ha cerrado mientras esperabas.");
      const $e = document.getElementById("p-espera");
      if ($e && !$e.dataset.largo && Date.now() - inicio > 120000) {
        $e.dataset.largo = "1";
        $e.textContent = "A veces tarda un poco, si la moderación está atendiendo a alguien. Puedes seguir esperando aquí.";
      }
    } catch { /* red inestable: se reintenta */ }
    setTimeout(paso, 3000);
  };
  setTimeout(paso, 1500);
}

// ---------- la sala (LiveKit) ----------
let salaActual = null;

async function salirDeSala() {
  if (!salaActual) return;
  const s = salaActual;
  salaActual = null;
  clearInterval(s.panelTimer);
  clearInterval(s.faseTimer);
  s.observador?.disconnect();
  document.body.classList.remove("en-sala");
  document.body.style.removeProperty("--muelle");
  s.wakeLock?.release?.().catch(() => {});
  await s.room.disconnect().catch(() => {});
}

async function pideWakeLock() {
  if (!salaActual || document.hidden) return;
  try { salaActual.wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* no disponible */ }
}
document.addEventListener("visibilitychange", pideWakeLock); // el navegador lo suelta al cambiar de pestaña

function pantallaFinal(titulo, texto, botones) {
  pinta(`<h1>${esc(titulo)}</h1><p class="lead">${esc(texto)}</p><div class="fila">${botones}</div>`, titulo);
}

async function enSala(ctx) {
  const { token, url, salaId, titulo, volver, moderacion, apoyo, video = true, identidad, normas = [] } = ctx;
  await salirDeSala();
  try { await cargaLiveKit(); }
  catch (e) { return pantallaFinal(titulo, e.message, `<a class="btn" href="${esc(volver)}">Volver</a>`); }
  // La dirección pasa a #/sala/:id: así el botón atrás del teléfono sale de la sala.
  if (location.hash !== `#/sala/${salaId}`) history.pushState(null, "", `#/sala/${salaId}`);
  paraSondeo();
  const LK = window.LivekitClient;
  const room = new LK.Room({ adaptiveStream: true, dynacast: true });
  const yo = salaActual = { room, salaId, moderacion, autogestion: !!ctx.autogestion && !moderacion };
  document.body.classList.add("en-sala");

  pinta(`
    <div class="llamada">
      <div class="llamada-cab"><h1>${esc(titulo)}</h1><p class="nota"><span id="n-fase"></span> <span id="n-personas">Conectando…</span></p></div>
      <div id="aviso-sala" class="aviso-sala" role="status"></div>
      ${yo.autogestion ? `<section id="auto-sala" class="auto-sala" aria-label="${AUTOGESTIONADA}">
        <p><strong>${AUTOGESTIONADA}.</strong> Solo voz. Nos cuidamos entre todos.</p>
        <details class="normas"><summary>Normas (${normas.length})</summary><ul>${normas.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>
        <p class="nota">Si piensas en hacerte daño: 024 (España) o 112. Los tienes arriba.</p>
        <button class="btn mini secundario" id="b-pedir" type="button">Pedir que alguien salga</button>
        <div id="pedir"></div>
      </section>` : ""}
      <div id="sin-sonido" hidden><button class="btn ancho" id="b-sonido">Toca aquí para oír la sala</button></div>
      <ul id="mosaico" class="mosaico" aria-label="Personas en la sala"></ul>
      <div id="audios" hidden></div>
      <p class="nota pantalla">No bloquees la pantalla: en algunos teléfonos, como el iPhone, se corta el sonido.</p>
      ${moderacion ? `<section id="panel" class="panel" aria-labelledby="h-panel"></section>` : ""}
    </div>
    <div class="muelle" id="muelle">
      ${moderacion ? `<div id="muelle-mod"></div>` : ""}
      <div class="controles" role="group" aria-label="Tus controles">
        <button class="control" id="b-micro" type="button"></button>
        ${video || moderacion ? `<button class="control" id="b-camara" type="button" ${yo.autogestion ? "hidden" : ""}></button>` : ""}
        ${moderacion ? `<button class="control moderar" id="b-moderar" type="button">${icono("escudo")}<span>Moderar</span><span class="insignia" id="n-puerta"></span></button>` : ""}
        <button class="control salir" id="b-salir" type="button">${icono("salir")}<span>Salir</span></button>
      </div>
    </div>`, titulo);

  const $mos = document.getElementById("mosaico");
  const $aud = document.getElementById("audios");
  const $avisoSala = document.getElementById("aviso-sala");
  const bMicro = document.getElementById("b-micro");
  const bCam = document.getElementById("b-camara");
  const $muelle = document.getElementById("muelle");
  if (window.ResizeObserver) {
    yo.observador = new ResizeObserver(() => document.body.style.setProperty("--muelle", `${$muelle.offsetHeight}px`));
    yo.observador.observe($muelle);
  } else document.body.style.setProperty("--muelle", "190px");

  /** Aviso que se queda en pantalla hasta que la persona lo cierra. Se anuncia una vez. */
  function avisoSala(texto, botones) {
    $avisoSala.innerHTML = `<p>${esc(texto)}</p><div class="fila">${botones || `<button class="btn mini secundario" data-cierra>Entendido</button>`}</div>`;
  }
  $avisoSala.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    $avisoSala.innerHTML = "";
    if (b.dataset.salir) salir();
    if (b.dataset.tambien) pideSalida(b.dataset.tambien, b.dataset.nombre);
  });

  // Fase de la sesión (reunión o Cafelito) y hora a la que termina. Texto fijo: sin cuenta atrás.
  let fase = null;
  let fin = null;
  yo.ponFase = (f, finPrevisto) => {
    fin = finPrevisto;
    document.getElementById("n-fase").textContent = `${yo.autogestion ? "Reunión autogestionada" : ctx.tipo === "emergencia" ? "Reunión de emergencia" : f === "cafelito" ? "Cafelito" : "Reunión"}${finPrevisto ? ` · ${hasta({ finPrevisto })}` : ""} ·`;
    // Al abrirse el Cafelito (o al entrar con él abierto) se recuerda su norma, una vez.
    if (f === "cafelito" && fase !== "cafelito") avisoSala(NORMA_CAFELITO);
    fase = f;
  };
  if (ctx.fase) yo.ponFase(ctx.fase, ctx.finPrevisto);
  if (!moderacion) {
    yo.faseTimer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await api("GET", `/api/salas/${encodeURIComponent(salaId)}`);
        if (salaActual !== yo || !r.sala.abierta) return;
        if (yo.autogestion && !r.sala.autogestion) tomaControl();
        yo.ponFase(r.sala.fase, r.sala.finPrevisto);
      } catch { /* se reintenta */ }
    }, 30000);
  }

  // Sala autogestionada: cuando entra alguien con rol, toma el control y la sala pasa a ser una reunión normal.
  function tomaControl() {
    if (!yo.autogestion) return;
    yo.autogestion = false;
    document.getElementById("auto-sala")?.remove();
    if (bCam) bCam.hidden = false;
    if (fase) yo.ponFase(fase, fin);
    avisoSala("Ha llegado la moderación. A partir de ahora modera la reunión.");
  }
  // Pedir que alguien salga: sin moderación, lo decide el grupo. No se muestra quién lo ha pedido.
  document.getElementById("auto-sala")?.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    const $pedir = document.getElementById("pedir");
    if (!b || !$pedir) return;
    if (b.id === "b-pedir") {
      const otros = [...room.remoteParticipants.values()].filter((p) => !CON_ROL.includes(p.attributes?.rol));
      $pedir.innerHTML = otros.length ? `<p>¿A quién? Sale si lo piden varias personas: díselo al grupo para que también lo pida.</p>
        <div class="fila">${otros.map((p) => `<button class="btn mini secundario" type="button" data-contra="${esc(p.identity)}" data-nombre="${esc(p.name || "Alguien")}">${esc(p.name || "Alguien")}</button>`).join("")}
        <button class="btn mini secundario" type="button" data-cancela>Cancelar</button></div>` : `<p class="nota">Ahora mismo no hay nadie más en la sala.</p>`;
      return;
    }
    if (b.dataset.cancela != null) { $pedir.innerHTML = ""; return; }
    if (b.dataset.contra) ocupado(b, async () => { await pideSalida(b.dataset.contra, b.dataset.nombre); $pedir.innerHTML = ""; });
  });
  const pedidos = new Set(); // a quién he pedido ya que salga (para no ofrecérmelo otra vez)
  async function pideSalida(contra, nombre) {
    pedidos.add(contra);
    try {
      const r = await api("POST", `/api/salas/${encodeURIComponent(salaId)}/voto`, { dispositivo: dispositivo(), identidad, contra });
      avisoSala(r.fuera ? `${nombre} ha salido de la reunión.` : `Lo has pedido. Hace falta que lo pidan ${r.necesarios} personas; de momento van ${r.votos}. El resto de la sala ve un aviso, sin tu nombre.`);
    } catch (e) { avisoSala(e.message); }
  }
  // Aviso anónimo que el servidor manda a toda la sala cuando alguien pide una expulsión. Solo se atiende
  // si no trae remitente: lo que envíe otra persona de la sala con el mismo aspecto se ignora.
  function avisoDeVoto(payload, remitente, _tipo, tema) {
    if (remitente || tema !== "edificios" || !yo.autogestion) return;
    let d;
    try { d = JSON.parse(new TextDecoder().decode(payload)); } catch { return; }
    if (d?.t !== "voto" || pedidos.has(d.contra)) return;
    const soyYo = d.contra === room.localParticipant.identity;
    const nombre = String(d.apodo || "alguien");
    if (d.fuera) { if (!soyYo) avisoSala(`${nombre} ha salido de la reunión.`); return; }
    const cuenta = `${Number(d.votos)} de ${Number(d.necesarios)}`;
    if (soyYo) return avisoSala(`Se ha pedido que salgas de la reunión · ${cuenta}`);
    avisoSala(`Se ha pedido que ${nombre} salga · ${cuenta}`,
      `<button class="btn mini secundario" data-cierra>Entendido</button><button class="btn mini secundario" data-tambien="${esc(d.contra)}" data-nombre="${esc(nombre)}">Pedirlo también</button>`);
  }

  function tile(p) {
    let li = document.getElementById(`t-${p.identity}`);
    if (!li) {
      li = document.createElement("li");
      li.id = `t-${p.identity}`;
      li.className = "tile";
      li.innerHTML = `<div class="video"></div><span class="avatar" aria-hidden="true"></span>
        <span class="pie-tile"><span class="nombre"></span><span class="rol"></span><span class="mic"></span></span>`;
      $mos.appendChild(li);
    }
    const soyYo = p === room.localParticipant;
    const rol = p.attributes?.rol;
    const nombre = p.name || "Alguien";
    li.querySelector(".avatar").textContent = nombre.trim().charAt(0).toUpperCase();
    li.querySelector(".nombre").textContent = `${nombre}${soyYo ? " (tú)" : ""}`;
    li.querySelector(".rol").textContent = rol === "moderacion" ? "moderación" : rol === "apoyo" ? "apoyo" : rol === "confianza" ? "confianza" : "";
    const mic = li.querySelector(".mic");
    const estadoMic = p.isMicrophoneEnabled ? "si" : "no";
    if (mic.dataset.e !== estadoMic) {
      mic.dataset.e = estadoMic;
      mic.className = `mic ${estadoMic}`;
      mic.innerHTML = p.isMicrophoneEnabled ? `${icono("micro")}<span class="sr">micro abierto</span>` : `${icono("microNo")}<span class="sr">micro apagado</span>`;
    }
    li.classList.toggle("yo", soyYo);
    li.classList.toggle("hablando", !!p.isSpeaking);
    li.classList.toggle("con-video", !!p.isCameraEnabled && li.querySelector(".video").childElementCount > 0);
    return li;
  }

  // TrackSource del protocolo: 1 = cámara, 2 = micro. Sin lista de fuentes = todas permitidas.
  const puede = (src) => {
    const perm = room.localParticipant.permissions;
    const fuentes = perm?.canPublishSources ?? [];
    return !perm || (perm.canPublish !== false && (fuentes.length === 0 || fuentes.includes(src)));
  };
  /** Cada control dice su estado con palabras e icono, no solo con color. */
  function ponControl(b, puedeUsar, encendido, nombre, ico) {
    if (!b) return;
    const estado = !puedeUsar ? "en pausa" : encendido ? "abierto" : "apagado";
    const texto = nombre === "Cámara" ? `Cámara ${!puedeUsar ? "en pausa" : encendido ? "encendida" : "apagada"}` : `Micro ${estado}`;
    const firma = `${puedeUsar}${encendido}`;
    if (b.dataset.e === firma) return;
    b.dataset.e = firma;
    b.className = `control ${!puedeUsar ? "pausa" : encendido ? "on" : ""}`;
    b.innerHTML = `${icono(encendido && puedeUsar ? ico : `${ico}No`)}<span>${texto}</span>`;
    b.setAttribute("aria-label", `${texto}. ${!puedeUsar ? "La moderación lo ha pausado." : encendido ? "Pulsa para apagar." : "Pulsa para encender."}`);
    b.setAttribute("aria-disabled", String(!puedeUsar));
  }
  function refresca() {
    if (salaActual !== yo) return;
    const todos = [room.localParticipant, ...room.remoteParticipants.values()];
    for (const p of todos) tile(p);
    if (yo.autogestion && todos.some((p) => CON_ROL.includes(p.attributes?.rol))) tomaControl();
    for (const li of [...$mos.children]) if (!todos.some((p) => `t-${p.identity}` === li.id)) li.remove();
    document.getElementById("n-personas").textContent = todos.length === 1 ? "Por ahora solo estás tú" : `${todos.length} personas`;
    ponControl(bMicro, puede(2), room.localParticipant.isMicrophoneEnabled, "Micro", "micro");
    ponControl(bCam, puede(1), room.localParticipant.isCameraEnabled, "Cámara", "camara");
  }

  // Lo que la moderación cambia se cuenta con cuidado, una vez y sin dramatizar.
  let apagandoYo = false;
  let antes = { micro: true, camara: true };
  function permisosCambiados() {
    const ahora = { micro: puede(2), camara: puede(1) };
    if (antes.micro && !ahora.micro) avisoSala("La moderación ha pausado tu micro por ahora. Puedes seguir aquí, escuchando.");
    else if (!antes.micro && ahora.micro) avisoSala("Ya puedes volver a usar el micro.");
    else if (video && antes.camara && !ahora.camara) avisoSala("La moderación ha pausado tu cámara por ahora. Puedes seguir aquí.");
    else if (video && !antes.camara && ahora.camara) avisoSala("Ya puedes volver a usar la cámara.");
    antes = ahora;
    refresca();
  }

  room
    .on(LK.RoomEvent.TrackSubscribed, (track, _pub, p) => {
      if (track.kind === "audio") $aud.appendChild(track.attach());
      else { tile(p).querySelector(".video").replaceChildren(track.attach()); refresca(); }
    })
    .on(LK.RoomEvent.TrackUnsubscribed, (track) => { track.detach().forEach((el) => el.remove()); refresca(); })
    .on(LK.RoomEvent.LocalTrackPublished, (pub) => {
      if (pub.track?.kind === "video") tile(room.localParticipant).querySelector(".video").replaceChildren(pub.track.attach());
      refresca();
    })
    .on(LK.RoomEvent.LocalTrackUnpublished, (pub) => { pub.track?.detach().forEach((el) => el.remove()); refresca(); })
    .on(LK.RoomEvent.DataReceived, avisoDeVoto)
    .on(LK.RoomEvent.ParticipantConnected, refresca)
    .on(LK.RoomEvent.ParticipantDisconnected, refresca)
    .on(LK.RoomEvent.TrackMuted, (pub, p) => {
      const esMicro = pub?.source === "microphone" || pub?.kind === "audio";
      if (p === room.localParticipant && esMicro && !apagandoYo) { // si no lo he apagado yo, ha sido la moderación
        avisoSala("La moderación ha silenciado tu micro. Puedes volver a abrirlo cuando vayas a hablar.");
      }
      refresca();
    })
    .on(LK.RoomEvent.TrackUnmuted, refresca)
    .on(LK.RoomEvent.ActiveSpeakersChanged, refresca)
    .on(LK.RoomEvent.ParticipantPermissionsChanged, (_prev, p) => { if (!p || p === room.localParticipant) permisosCambiados(); })
    .on(LK.RoomEvent.AudioPlaybackStatusChanged, () => { document.getElementById("sin-sonido").hidden = room.canPlaybackAudio; })
    .on(LK.RoomEvent.Reconnecting, () => aviso("Se ha perdido la conexión. Reconectando…"))
    .on(LK.RoomEvent.Reconnected, () => aviso("Conexión recuperada."))
    .on(LK.RoomEvent.Disconnected, (motivo) => {
      if (salaActual !== yo) return;
      salirDeSala();
      const R = LK.DisconnectReason;
      const abierto = `<a class="btn" href="#/">Ver qué hay abierto ahora</a>`;
      if (motivo === R.PARTICIPANT_REMOVED) return pantallaFinal(titulo, yo.autogestion ? "El grupo ha pedido que salgas de esta reunión. Puedes volver en la próxima." : "La moderación ha terminado tu participación en esta sesión. Puedes volver en la próxima reunión.", abierto);
      if (motivo === R.ROOM_DELETED) return pantallaFinal(titulo, "La sesión ha terminado. Gracias por estar.", `<a class="btn" href="${esc(volver)}">Volver</a>`);
      pantallaFinal(titulo, "Se ha cortado la conexión.", `<button class="btn" id="b-reentrar">Volver a entrar</button><a class="btn secundario" href="${esc(volver)}">Salir</a>`);
      document.getElementById("b-reentrar").onclick = () => router();
    });

  async function salir() { await salirDeSala(); location.hash = volver; }
  document.getElementById("b-sonido").onclick = () => room.startAudio();
  bMicro.onclick = async () => {
    if (!puede(2)) return avisoSala("La moderación ha pausado tu micro por ahora. Puedes seguir aquí, escuchando.");
    const encender = !room.localParticipant.isMicrophoneEnabled;
    apagandoYo = !encender;
    try { await room.localParticipant.setMicrophoneEnabled(encender); }
    catch { aviso("No se pudo usar el micro. Revisa los permisos del navegador."); }
    apagandoYo = false;
    refresca();
  };
  if (bCam) bCam.onclick = async () => {
    if (!puede(1)) return avisoSala("La moderación ha pausado tu cámara por ahora. Puedes seguir aquí.");
    try { await room.localParticipant.setCameraEnabled(!room.localParticipant.isCameraEnabled); }
    catch { aviso("No se pudo usar la cámara. Revisa los permisos del navegador."); }
    refresca();
  };
  document.getElementById("b-salir").onclick = () => {
    // Quien modera no se va sin saber qué pasa con la sala.
    if (moderacion && !apoyo) {
      return avisoSala("Si sales y no queda nadie de moderación, la sala se cerrará sola en 5 minutos.",
        `<button class="btn mini secundario" data-cierra>Quedarme</button><button class="btn mini peligro" data-salir="1">Salir de la sala</button>`);
    }
    salir();
  };

  try {
    await room.connect(url, token);
  } catch {
    if (salaActual === yo) { salaActual = null; yo.observador?.disconnect(); clearInterval(yo.faseTimer); document.body.classList.remove("en-sala"); document.body.style.removeProperty("--muelle"); }
    return pantallaFinal(titulo, "No se pudo conectar con la sala. Prueba de nuevo en un momento.", `<button class="btn" id="b-reentrar">Probar de nuevo</button><a class="btn secundario" href="${esc(volver)}">Volver</a>`),
      (document.getElementById("b-reentrar").onclick = () => router());
  }
  if (salaActual !== yo) return;
  pideWakeLock();
  document.getElementById("sin-sonido").hidden = room.canPlaybackAudio;
  antes = { micro: puede(2), camara: puede(1) };
  refresca();
  if (moderacion) iniciaPanel(ctx, yo);
}

// ---------- panel de moderación dentro de la sala ----------
const CHIP_MICRO = { activo: "Micro abierto", silenciado: "Micro silenciado", apagado: "Micro apagado", bloqueado: "Micro en pausa" };
const CHIP_CAMARA = { activo: "Cámara encendida", silenciado: "Cámara apagada", apagado: "Cámara apagada", bloqueado: "Cámara en pausa" };
const HECHO = {
  admitir: (n) => `${n} ha pasado.`, rechazar: (n) => `${n} no ha pasado.`, silenciar: (n) => `Micro de ${n} silenciado.`,
  bloquear_micro: (n) => `Micro de ${n} en pausa.`, permitir_micro: (n) => `${n} ya puede usar el micro.`,
  apagar_camara: (n) => `Cámara de ${n} apagada.`, bloquear_camara: (n) => `Cámara de ${n} en pausa.`, permitir_camara: (n) => `${n} ya puede usar la cámara.`,
  expulsar: (n) => `${n} ha salido de la sesión. La entrada pasa a ser con llamada.`,
  alargar: () => "Alargado 15 minutos.", abrir_cafelito: () => "Cafelito abierto.", modo: () => "Entrada cambiada.",
};

function iniciaPanel(ctx, yo) {
  const { salaId, moderacion: sesion, apoyo } = ctx;
  const $p = document.getElementById("panel");
  const $m = document.getElementById("muelle-mod");
  const ruta = `/api/mod/salas/${encodeURIComponent(salaId)}`;
  const ui = { abiertos: new Set(), confirma: null, apoyo: null, error: "" };
  let d = null;
  let trabajando = false;
  let vistos = null;      // tickets de la puerta ya anunciados
  let avisoFin = "";      // último aviso de final ya anunciado

  const minutos = (iso) => (new Date(iso) - Date.now()) / 60000;
  /** Momento de la sesión: "" (va bien), "pronto" (quedan menos de 10 min) o "pasada" (ya es la hora). */
  const momento = () => (!d?.finPrevisto ? "" : minutos(d.finPrevisto) <= 0 ? "pasada" : minutos(d.finPrevisto) <= 10 ? "pronto" : "");
  const enTope = () => d?.tope && new Date(d.tope) - new Date(d.finPrevisto) < 60000;

  function textoFin() {
    const caf = d.fase === "cafelito";
    const m = momento();
    if (m === "pasada") return `Ya es la hora. Si no alargas, la sala se cerrará sola a las ${hora(new Date(d.cierreAutomatico))}.`;
    if (m === "pronto") return `Quedan menos de 10 minutos (${caf ? "el Cafelito" : "la reunión"} termina a las ${hora(new Date(d.finPrevisto))}).`;
    return d.finPrevisto ? `Termina a las ${hora(new Date(d.finPrevisto))}.` : "";
  }
  /** Texto corto para difundir una reunión de emergencia: motivo y enlace fijo de la comunidad. */
  const avisoWhatsApp = () => `${ctx.titulo}: hemos abierto una reunión de emergencia (${d.motivo}). Si te viene bien, pásate ahora: ${location.origin}${location.pathname}#/c/${d.edificio}`;
  function botonesFin() {
    const caf = d.fase === "cafelito" || d.tipo === "emergencia"; // sin Cafelito que abrir: se ofrece cerrar
    return `<div class="par">
      <button class="btn mini ${momento() ? "" : "secundario"}" data-k="alargar" data-ac="alargar" ${enTope() ? "disabled" : ""}>Alargar 15 min</button>
      ${caf ? (apoyo ? "" : `<button class="btn mini secundario" data-k="cerrar2" data-pide="cerrar">Cerrar</button>`)
        : `<button class="btn mini ${momento() ? "" : "secundario"}" data-k="cafelito" data-pide="cafelito">Abrir el Cafelito</button>`}
    </div>`;
  }

  function pintar() {
    if (!d) return;
    const publico = d.participantes.filter((x) => x.rol === "publico");
    const equipo = d.participantes.filter((x) => x.rol !== "publico");
    const caf = d.fase === "cafelito";
    const m = momento();

    // --- el muelle: lo urgente, al alcance del pulgar. Una sola cosa cada vez. ---
    let muelle = "";
    if (ui.confirma) {
      muelle = `<div class="confirma" role="alertdialog" aria-label="Confirmar">
        <p>${esc(ui.confirma.texto)}</p>
        <div class="par"><button class="btn mini secundario" data-k="no" data-no>Cancelar</button><button class="btn mini peligro lleno" data-k="si" data-si>${esc(ui.confirma.si)}</button></div>
      </div>`;
    } else if (d.puerta.length) {
      const x = d.puerta[0];
      muelle = `<div class="puerta-aviso">
        <p><strong>${esc(x.apodo)}</strong> está en la puerta${d.puerta.length > 1 ? ` (y ${d.puerta.length - 1} más)` : ""}</p>
        <div class="par"><button class="btn mini" data-k="m-adm" data-ac="admitir" data-ticket="${esc(x.ticket)}" data-apodo="${esc(x.apodo)}">Dejar pasar</button>
        <button class="btn mini secundario" data-k="m-rec" data-ac="rechazar" data-ticket="${esc(x.ticket)}" data-apodo="${esc(x.apodo)}">Ahora no</button></div>
      </div>`;
    } else if (m) {
      muelle = `<div class="puerta-aviso"><p>${esc(textoFin())}</p>${botonesFin().replaceAll('data-k="', 'data-k="m-')}</div>`;
    }
    const cambia = repinta($m, muelle);
    if (cambia && ui.confirma) $m.querySelector("[data-no]")?.focus();
    document.getElementById("n-puerta").textContent = d.puerta.length || "";

    // --- el panel completo ---
    const persona = (x) => {
      const abierto = ui.abiertos.has(x.identidad);
      const id = esc(x.identidad);
      const ap = esc(x.apodo);
      return `<li class="persona">
        <div class="persona-cab"><span class="quien">${ap}</span>
          <span class="chips"><span class="chip ${esc(x.micro)}">${CHIP_MICRO[x.micro] ?? ""}</span><span class="chip ${esc(x.camara)}">${CHIP_CAMARA[x.camara] ?? ""}</span></span></div>
        <div class="par">
          <button class="btn mini" data-k="sil-${id}" data-ac="silenciar" data-id="${id}" data-apodo="${ap}" aria-label="Silenciar a ${ap}" ${x.micro === "activo" ? "" : "disabled"}>Silenciar</button>
          <button class="btn mini secundario" data-k="mas-${id}" data-mas="${id}" aria-expanded="${abierto}" aria-label="Más acciones para ${ap}">${abierto ? "Menos" : "Más"}</button>
        </div>
        ${abierto ? `<div class="mas">
          <button class="btn mini secundario" data-k="bm-${id}" data-ac="${x.micro === "bloqueado" ? "permitir_micro" : "bloquear_micro"}" data-id="${id}" data-apodo="${ap}">${x.micro === "bloqueado" ? "Devolver el micro" : "Pausar su micro"}</button>
          <button class="btn mini secundario" data-k="ac-${id}" data-ac="apagar_camara" data-id="${id}" data-apodo="${ap}" ${x.camara === "activo" ? "" : "disabled"}>Apagar su cámara</button>
          <button class="btn mini secundario" data-k="bc-${id}" data-ac="${x.camara === "bloqueado" ? "permitir_camara" : "bloquear_camara"}" data-id="${id}" data-apodo="${ap}">${x.camara === "bloqueado" ? "Devolver la cámara" : "Pausar su cámara"}</button>
          <button class="btn mini peligro expulsar" data-k="ex-${id}" data-pide="expulsar" data-id="${id}" data-apodo="${ap}">Expulsar de la sesión</button>
        </div>` : ""}
      </li>`;
    };
    repinta($p, `
      <h2 id="h-panel" tabindex="-1">Moderación</h2>
      ${ui.error ? `<p class="error">${esc(ui.error)} Se reintenta sola.</p>` : ""}
      <section class="p-sesion ${m ? "p-puerta hay" : ""}">
        <h3>${d.tipo === "emergencia" ? `Reunión de emergencia · ${esc(d.motivo ?? "")}` : caf ? "Cafelito" : "Reunión"}</h3>
        <p>${esc(textoFin())}${enTope() ? " Ya no se puede alargar más." : ""}</p>
        ${caf ? `<p class="nota">Al empezar, lee la norma en voz alta: «En el Cafelito no se piden ni se dan contactos en la sala».</p>` : ""}
        ${botonesFin()}
        ${d.tipo === "emergencia" ? `<p><button class="btn mini secundario ancho" data-k="whatsapp" data-copiar="${esc(avisoWhatsApp())}">Copiar aviso para WhatsApp</button></p>
          <p class="nota">Pégalo en el grupo de la comunidad. Lleva el motivo y el enlace, nada más.</p>` : ""}
      </section>
      <section class="p-puerta ${d.puerta.length ? "hay" : ""}">
        <h3>En la puerta <span class="cuenta">${d.puerta.length}</span></h3>
        ${d.puerta.length ? `<ul class="lista-puerta">${d.puerta.map((x) => {
          const min = Math.floor((Date.now() / 1000 - x.desde) / 60);
          return `<li><span class="quien">${esc(x.apodo)}${min >= 1 ? `<small>espera desde hace ${min} min</small>` : ""}</span>
            <div class="par"><button class="btn mini" data-k="adm-${esc(x.ticket)}" data-ac="admitir" data-ticket="${esc(x.ticket)}" data-apodo="${esc(x.apodo)}" aria-label="Dejar pasar a ${esc(x.apodo)}">Dejar pasar</button>
            <button class="btn mini secundario" data-k="rec-${esc(x.ticket)}" data-ac="rechazar" data-ticket="${esc(x.ticket)}" data-apodo="${esc(x.apodo)}" aria-label="No dejar pasar ahora a ${esc(x.apodo)}">Ahora no</button></div></li>`;
        }).join("")}</ul>` : `<p class="nota">${d.modo === "abierta" ? "La entrada es libre: nadie espera en la puerta." : "Nadie esperando."}</p>`}
        <div class="fila entre"><span>Entrada: <strong>${d.modo === "abierta" ? "libre" : "con llamada"}</strong></span>
          <button class="btn mini secundario" data-k="modo" data-modo="${d.modo === "abierta" ? "con_llamada" : "abierta"}">${d.modo === "abierta" ? "Recibir en la puerta" : "Dejar entrada libre"}</button></div>
      </section>
      <section>
        <h3>En la sala <span class="cuenta">${publico.length}</span></h3>
        ${publico.length ? `<ul class="personas">${publico.map(persona).join("")}</ul>` : `<p class="nota">Todavía no ha entrado nadie.</p>`}
        <p class="nota">Moderación: ${equipo.map((x) => esc(x.apodo)).join(", ") || "—"}</p>
      </section>
      ${apoyo ? "" : `<section>
        <h3>La sala</h3>
        <div class="fila">
          ${ctx.rol === "confianza" ? "" : `<button class="btn mini secundario" data-k="apoyo" data-apoyo>Pedir apoyo: crear código</button>`}
          <button class="btn mini peligro" data-k="cerrar" data-pide="cerrar">Cerrar la sala</button>
        </div>
        ${ui.apoyo ? `<div class="codigo-caja">
          <p>Código de un uso para quien te apoye en esta sesión:</p>
          <p class="codigo grande">${esc(ui.apoyo.codigo)}</p>
          <p class="nota">Se escribe en <span class="codigo">${esc(ui.apoyo.enlace)}</span></p>
          <button class="btn mini secundario" data-k="copiar-apoyo" data-copiar="${esc(`Entra a apoyar en ${ui.apoyo.enlace} con el código ${ui.apoyo.codigo}`)}">Copiar enlace y código</button>
        </div>` : ""}
      </section>`}`);
  }

  async function cargaEstado() {
    let nuevo;
    try { nuevo = await api("GET", `${ruta}/estado`, null, sesion); }
    catch (err) { ui.error = err.message; pintar(); if (!d) repinta($p, `<h2 id="h-panel">Moderación</h2><p class="error">${esc(err.message)}</p>`); return; }
    if (salaActual !== yo) return;
    ui.error = "";
    if (!nuevo.abierta) { repinta($m, ""); repinta($p, `<h2 id="h-panel">Moderación</h2><p>La sala está cerrada.</p>`); return; }
    d = nuevo;
    yo.ponFase(d.fase, d.finPrevisto);
    // Se anuncia solo lo nuevo: quien llega a la puerta y el aviso de final, una vez cada uno.
    const tickets = d.puerta.map((x) => x.ticket);
    const llega = vistos && d.puerta.find((x) => !vistos.includes(x.ticket));
    if (llega || (!vistos && d.puerta.length)) { aviso(`${(llega || d.puerta[0]).apodo} está en la puerta.`); navigator.vibrate?.(120); }
    vistos = tickets;
    const clave = `${d.fase}:${momento()}`;
    if (momento() && clave !== avisoFin) { aviso(momento() === "pronto" ? (d.fase === "cafelito" || d.tipo === "emergencia" ? "Quedan menos de 10 minutos: alarga o cierra." : "Quedan menos de 10 minutos: alarga, abre el Cafelito o cierra.") : "Ya es la hora: alarga o cierra."); navigator.vibrate?.(120); }
    avisoFin = clave;
    pintar();
  }

  async function accion(cuerpo, apodo) {
    if (trabajando) return;
    trabajando = true;
    try {
      await api("POST", `${ruta}/accion`, cuerpo, sesion);
      aviso(HECHO[cuerpo.accion]?.(apodo) ?? "Hecho.");
    } catch (e) { aviso(e.message); }
    trabajando = false;
    await cargaEstado();
  }

  const CONFIRMA = {
    expulsar: (b) => ({ texto: `¿Expulsar a ${b.dataset.apodo}? No podrá volver en esta sesión.`, si: "Sí, expulsar", hacer: () => accion({ accion: "expulsar", identidad: b.dataset.id }, b.dataset.apodo) }),
    cerrar: () => ({ texto: "¿Cerrar la sala? Se termina la sesión para todo el mundo.", si: "Sí, cerrar", hacer: async () => { try { await api("POST", `${ruta}/cerrar`, {}, sesion); } catch (e) { aviso(e.message); } } }),
    cafelito: () => ({ texto: "¿Abrir el Cafelito? La reunión termina y empieza la charla informal, con la misma gente.", si: "Sí, abrir", hacer: () => accion({ accion: "abrir_cafelito" }) }),
  };

  async function clic(ev) {
    const b = ev.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.no != null) { const k = ui.confirma?.vuelve; ui.confirma = null; pintar(); if (k) document.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus(); return; }
    if (b.dataset.si != null) { const c = ui.confirma; ui.confirma = null; pintar(); return c?.hacer(); }
    if (b.dataset.pide) { ui.confirma = { ...CONFIRMA[b.dataset.pide](b), vuelve: b.dataset.k }; return pintar(); }
    if (b.dataset.mas) { ui.abiertos.has(b.dataset.mas) ? ui.abiertos.delete(b.dataset.mas) : ui.abiertos.add(b.dataset.mas); return pintar(); }
    if (b.dataset.copiar) return copia(b.dataset.copiar);
    if (b.dataset.modo) return accion({ accion: "modo", modo: b.dataset.modo });
    if (b.dataset.ticket) return accion({ accion: b.dataset.ac, ticket: b.dataset.ticket }, b.dataset.apodo);
    if (b.dataset.ac === "alargar") return accion({ accion: "alargar", minutos: 15 });
    if (b.dataset.ac) return accion({ accion: b.dataset.ac, identidad: b.dataset.id }, b.dataset.apodo);
    if (b.dataset.apoyo != null) {
      try {
        const r = await api("POST", `${ruta}/apoyo`, {}, sesion);
        ui.apoyo = { codigo: r.codigo, enlace: `${location.origin}${location.pathname}#/apoyo/${salaId}` };
        pintar();
      } catch (e) { aviso(e.message); }
    }
  }
  $p.addEventListener("click", clic);
  $m.addEventListener("click", clic);
  document.getElementById("b-moderar").onclick = () => {
    $p.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    document.getElementById("h-panel")?.focus({ preventScroll: true });
  };
  cargaEstado();
  yo.panelTimer = setInterval(cargaEstado, 4000);
}

// ---------- moderación: entrar, alta, panel general ----------
const sinPasskeys = () => !window.PublicKeyCredential;
const errorPasskey = (e) => (e.name === "NotAllowedError" ? "No se completó la passkey. Puedes intentarlo otra vez." : e.message);

async function vistaMod(sigo) {
  const s = sesionMod.get();
  if (!s) {
    pinta(`
      <h1>Moderación</h1>
      <p class="lead">Entra con tu passkey: la huella, la cara o el PIN de tu teléfono.</p>
      ${sinPasskeys() ? `<p class="error">Este navegador no admite passkeys. Prueba con Safari, Chrome o Firefox actualizados.</p>` : `
        <p><button class="btn ancho" id="b-entrar">Entrar con passkey</button></p>
        <p class="error" id="e-mod" role="alert"></p>`}
      <details class="plegable">
        <summary>No tengo aquí mi passkey</summary>
        <form id="f-enlace" class="formulario">
          <label for="correo">Tu correo</label>
          <input id="correo" name="correo" type="email" required autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" aria-describedby="a-correo" />
          <p class="nota" id="a-correo">El mismo en el que recibiste la invitación. Te enviamos un enlace que vale una vez y caduca en 15 minutos.</p>
          <p class="error" id="e-enlace" role="alert"></p>
          <button class="btn secundario ancho" type="submit">Enviarme un enlace de acceso</button>
          <div id="r-enlace" role="status"></div>
        </form>
      </details>
      <p class="nota">¿Aún no moderas? La coordinación de tu comunidad te envía una invitación.</p>`, "Moderación");
    document.getElementById("f-enlace").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const $e = document.getElementById("e-enlace");
      const $r = document.getElementById("r-enlace");
      $e.textContent = "";
      $r.innerHTML = "";
      ocupado(ev.target.querySelector("button"), async () => {
        try {
          const r = await api("POST", "/api/mod/enlace", { correo: String(new FormData(ev.target).get("correo")) });
          $r.innerHTML = `<p class="hecho">${esc(r.mensaje)}</p><p class="nota">Mira también en la carpeta de correo no deseado.</p>`;
          enlaceDemo($r);
        } catch (e) { $e.textContent = e.message; }
      });
    });
    cargaPasskeys().catch(() => {});
    const b = document.getElementById("b-entrar");
    if (b) b.onclick = () => ocupado(b, async () => {
      const $e = document.getElementById("e-mod");
      $e.textContent = "";
      try {
        await cargaPasskeys();
        const { options, reto } = await api("POST", "/api/mod/entrar/opciones");
        const respuesta = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
        const r = await api("POST", "/api/mod/entrar/verificar", { reto, respuesta });
        sesionMod.set(r.sesion);
        if (sigo()) vistaMod(sigo);
      } catch (e) { $e.textContent = errorPasskey(e); }
    });
    return;
  }
  let yo;
  try { yo = await api("GET", "/api/mod/yo", null, s); }
  catch (e) { if (e.status === 401 || e.status === 403) { sesionMod.borrar(); return vistaMod(sigo); } throw e; }
  if (!sigo()) return;
  cargaLiveKit().catch(() => {});
  const coordina = yo.roles.filter((r) => r.rol === "coordinacion").map((r) => r.edificio);
  /** El rol más alto que tengo en una comunidad (o en toda la plataforma). */
  const rolEn = (slug) => yo.roles.filter((r) => r.edificio === "*" || r.edificio === slug).map((r) => r.rol).sort((a, b) => PESO_ROL[b] - PESO_ROL[a])[0];
  const fila = (e, sala) => {
    // La persona de confianza abre la reunión diaria, no la de emergencia.
    if (esEmergencia(sala) && rolEn(e.slug) === "confianza") return "";
    if (esEmergencia(sala)) {
      // Reunión de emergencia: a cualquier hora, con un motivo de una lista corta (sin texto libre).
      if (sala.abierta) return `<li><span>Reunión de emergencia <small class="abierta">Abierta · ${esc(sala.motivo ?? "")} · ${esc(hasta(sala))}</small></span>
        <button class="btn mini" data-abrir="${esc(sala.id)}" data-titulo="${esc(e.nombre)}" aria-label="Entrar a moderar la reunión de emergencia de ${esc(e.nombre)}">Entrar a moderar</button></li>`;
      return `<li class="fila-emergencia"><details>
        <summary>Abrir una reunión de emergencia</summary>
        <fieldset>
          <legend>¿Qué pasa hoy? Se verá junto al aviso.</legend>
          ${yo.motivosEmergencia.map((m, i) => `<label class="check"><input type="radio" name="motivo-${esc(e.slug)}" value="${esc(m.id)}" ${i === 0 ? "checked" : ""} /> <span>${esc(m.texto)}</span></label>`).join("")}
        </fieldset>
        <p class="nota">Dura 1 hora y se puede alargar. Se ve en la portada mientras haya moderación dentro.</p>
        <button class="btn mini" data-abrir="${esc(sala.id)}" data-titulo="${esc(e.nombre)}" data-motivo="motivo-${esc(e.slug)}">Abrir ahora y entrar</button>
      </details></li>`;
    }
    const a = agenda(sala);
    const estado = sala.abierta ? `${sala.autogestion ? "Autogestionada, sin moderación" : sala.fase === "cafelito" ? "Cafelito abierto" : "En reunión"} · ${hasta(sala)}`
      : a.ahora ? "Toca ahora y aún no ha abierto" : a.proxima ? `Próxima: ${cuando(a.proxima.ini)}` : "Sin horario";
    return `<li><span>${esc(sala.nombre)} <small class="${sala.abierta ? "abierta" : ""}">${esc(estado)}</small><small>${esc(a.resumen)}</small></span>
      <button class="btn mini ${sala.abierta || a.ahora ? "" : "secundario"}" data-abrir="${esc(sala.id)}" data-titulo="${esc(e.nombre)}"
        aria-label="${sala.abierta ? "Entrar a moderar" : "Abrir y entrar"}: ${esc(sala.nombre)}">${sala.abierta ? "Entrar a moderar" : "Abrir y entrar"}</button></li>`;
  };
  pinta(`
    <h1>Hola, ${esc(yo.alias)}</h1>
    <p class="nota">Una sala se ve abierta mientras haya moderación dentro. Puedes abrir media hora antes para preparar, o fuera de horario para una reunión especial.</p>
    ${yo.admin || coordina.length ? `<p><a class="btn secundario" href="#/admin">${yo.admin ? "Administrar la plataforma" : "Equipo de mi comunidad"}</a></p>` : ""}
    <p class="error" id="e-mod" role="alert"></p>
    ${yo.edificios.map((e) => `
      <section class="bloque" aria-labelledby="h-${esc(e.slug)}">
        <h2 id="h-${esc(e.slug)}">${esc(e.nombre)} <small class="rol-en">${esc(NOMBRE_ROL[rolEn(e.slug)] ?? "")}${e.oculto ? " · oculta" : ""}</small></h2>
        <ul class="lista">${[...e.salas].sort((a, b) => esEmergencia(a) - esEmergencia(b)).map((sala) => fila(e, sala)).join("")}</ul>
        <div class="fila">
          ${e.acceso === "por_invitacion" && rolEn(e.slug) !== "confianza" ? `<button class="btn mini secundario" data-inv="aval" data-edificio="${esc(e.slug)}">Invitar a una persona a la comunidad</button>` : ""}
        </div>
        <div id="inv-${esc(e.slug)}"></div>
      </section>`).join("")}
    <p><button class="btn secundario" id="b-salir-mod">Cerrar sesión</button></p>`, "Moderación");
  $vista.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.copiar) return copia(b.dataset.copiar);
    if (b.id === "b-salir-mod") { sesionMod.borrar(); $vista.onclick = null; return vistaMod(sigo); }
    const $e = document.getElementById("e-mod");
    ocupado(b, async () => {
      try {
        if (b.dataset.abrir) {
          await cargaLiveKit();
          const motivo = b.dataset.motivo ? $vista.querySelector(`input[name="${CSS.escape(b.dataset.motivo)}"]:checked`)?.value : undefined;
          const r = await api("POST", `/api/mod/salas/${encodeURIComponent(b.dataset.abrir)}/abrir`, { motivo }, s);
          if (!sigo()) return;
          $vista.onclick = null;
          return enSala({ ...r, salaId: b.dataset.abrir, titulo: b.dataset.titulo, volver: "#/mod", moderacion: s });
        }
        if (b.dataset.inv) {
          const r = await api("POST", "/api/mod/invitaciones", { tipo: b.dataset.inv, edificio: b.dataset.edificio }, s);
          const base = `${location.origin}${location.pathname}`;
          const aval = b.dataset.inv === "aval";
          const enlace = `${base}#/${aval ? "aval" : "alta"}/${r.codigo}`;
          document.getElementById(`inv-${b.dataset.edificio}`).innerHTML = `<div class="codigo-caja" role="status">
            <p><strong>${aval ? "Invitación a la comunidad" : "Enlace de alta para moderar"}</strong> · vale una vez · caduca en ${esc(r.caducaEnDias)} días</p>
            <p class="codigo">${esc(enlace)}</p>
            <button class="btn mini" data-copiar="${esc(enlace)}">Copiar enlace</button>
            <p class="nota">${aval ? "Envíaselo solo a esa persona. Al abrirlo podrá entrar a las salas de esta comunidad." : "Envíaselo solo a quien va a moderar. Al abrirlo elegirá un alias y creará su passkey."}</p>
          </div>`;
        }
      } catch (e) { $e.textContent = e.message; $e.scrollIntoView({ block: "center" }); }
    });
  };
}

function vistaAlta(codigo, sigo) {
  pinta(`
    <h1>Alta de moderación</h1>
    <p class="lead">Gracias por cuidar de la comunidad. Son dos pasos y no pedimos tu nombre.</p>
    ${sinPasskeys() ? `<p class="error">Este navegador no admite passkeys. Abre este enlace con Safari, Chrome o Firefox actualizados.</p>` : `
    <form id="f-alta" class="formulario">
      <ol class="pasos">
        <li>Elige un alias: así te verán en las salas.</li>
        <li>Tu teléfono te pedirá crear una passkey (huella, cara o PIN). Con ella entrarás siempre, sin contraseña.</li>
      </ol>
      <label for="alias">Tu alias</label>
      <input id="alias" name="alias" required minlength="2" maxlength="24" autocomplete="off" autocapitalize="words" spellcheck="false" aria-describedby="a-alias" />
      <p class="nota" id="a-alias">No uses tu nombre real. Si la invitación te llegó por correo, tu correo no se guarda: solo una huella cifrada, para poder enviarte un enlace de acceso si un día lo necesitas.</p>
      <p class="error" id="e-alta" role="alert"></p>
      <button class="btn ancho" type="submit">Crear mi passkey</button>
    </form>`}`, "Alta de moderación");
  cargaPasskeys().catch(() => {});
  document.getElementById("f-alta")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const alias = String(new FormData(ev.target).get("alias")).trim();
    const $e = document.getElementById("e-alta");
    $e.textContent = "";
    ocupado(ev.target.querySelector("button"), async () => {
      try {
        await cargaPasskeys();
        const { options, reto } = await api("POST", "/api/mod/alta/opciones", { codigo, alias });
        const respuesta = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
        const r = await api("POST", "/api/mod/alta/verificar", { reto, respuesta });
        sesionMod.set(r.sesion);
        history.replaceState(null, "", "#/mod");
        router();
      } catch (e) { $e.textContent = errorPasskey(e); }
    });
  });
}

async function vistaApoyo(id, sigo) {
  let titulo = "Apoyo a la moderación";
  try { titulo = (await api("GET", `/api/salas/${encodeURIComponent(id)}`)).edificio.nombre; } catch { /* se entra igual, con el título genérico */ }
  if (!sigo()) return;
  cargaLiveKit().catch(() => {});
  pinta(`
    <h1>Apoyo a la moderación</h1>
    <p class="lead">Vas a ayudar a moderar esta sesión de ${esc(titulo)}. Gracias.</p>
    <form id="f-apoyo" class="formulario">
      <label for="codigo">Código que te ha dado la moderación</label>
      <input id="codigo" name="codigo" required autocomplete="off" autocapitalize="off" spellcheck="false" />
      <label for="apodo2">Tu apodo</label>
      <input id="apodo2" name="apodo" required minlength="2" maxlength="24" autocomplete="nickname" spellcheck="false" value="${esc(localStorage.getItem("edificios.apodo") || "")}" />
      <p class="error" id="e-apoyo" role="alert"></p>
      <button class="btn ancho" type="submit">Entrar a apoyar</button>
    </form>`, "Apoyo");
  document.getElementById("f-apoyo").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const $e = document.getElementById("e-apoyo");
    $e.textContent = "";
    ocupado(ev.target.querySelector("button"), async () => {
      try {
        const r = await api("POST", `/api/salas/${encodeURIComponent(id)}/apoyo`, { codigo: String(f.get("codigo")).trim(), apodo: String(f.get("apodo")).trim() });
        if (sigo()) enSala({ token: r.token, url: r.url, salaId: id, titulo, volver: "#/", moderacion: r.sesion, apoyo: true });
      } catch (e) { $e.textContent = e.message; }
    });
  });
}

async function vistaAval(codigo, sigo) {
  try {
    const r = await api("POST", "/api/avales/canjear", { codigo });
    llaves.set(r.edificio, r.llave);
    history.replaceState(null, "", `#/c/${r.edificio}`);
    aviso("Invitación aceptada. Ya puedes entrar a esta comunidad.");
    router();
  } catch (e) {
    if (sigo()) pinta(`<h1>Invitación</h1><p class="lead">${esc(e.message)}</p><a class="btn secundario" href="#/">Ir al inicio</a>`, "Invitación");
  }
}

// ---------- acceso por correo ----------
const NOMBRE_ROL = { admin: "Administración", coordinacion: "Coordinación", moderacion: "Moderación", confianza: "Persona de confianza" };
const PESO_ROL = { confianza: 1, moderacion: 2, coordinacion: 3, admin: 4 };

/**
 * Solo en el modo demostración del servidor local (que no envía correo): enseña el enlace que iría en el mensaje.
 * En producción esta ruta no existe y no se llega a pedir.
 */
async function enlaceDemo($el) {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return;
  try {
    const r = await fetch("/demo/correo", { cache: "no-store" });
    if (!r.ok) return;
    const { correo } = await r.json();
    const m = /#\/[\w-]+\/[\w-]+/.exec(correo?.texto ?? "");
    if (m) $el.insertAdjacentHTML("beforeend", `<div class="codigo-caja"><p><strong>Modo demostración:</strong> aquí no se envía correo. Este es el enlace que llevaría el mensaje.</p>
      <p><a href="${esc(m[0])}">${esc(location.origin + location.pathname + m[0])}</a></p></div>`);
  } catch { /* sin demo, sin enlace */ }
}

async function vistaAcceso(codigo, sigo) {
  history.replaceState(null, "", "#/mod"); // el enlace no se queda en la barra ni en el historial
  let r;
  try { r = await api("POST", "/api/mod/enlace/canjear", { codigo }); }
  catch (e) {
    if (sigo()) { pinta(`<h1>Enlace de acceso</h1><p class="lead">${esc(e.message)}</p><p><button class="btn" id="b-otro">Pedir otro enlace</button></p>`, "Acceso"); document.getElementById("b-otro").onclick = router; }
    return;
  }
  sesionMod.set(r.sesion);
  if (!sigo()) return;
  if (sinPasskeys()) return vistaMod(sigo);
  pinta(`
    <h1>Hola, ${esc(r.alias)}</h1>
    <p class="lead">Ya estás dentro.</p>
    <div class="vacio">
      <p class="vacio-titulo">¿Guardar una passkey en este dispositivo?</p>
      <p>Así la próxima vez entras con la huella, la cara o el PIN, sin esperar un correo.</p>
      <p class="error" id="e-pk" role="alert"></p>
      <div class="fila"><button class="btn" id="b-pk">Guardar passkey aquí</button><button class="btn secundario" id="b-luego">Ahora no</button></div>
    </div>`, "Acceso");
  cargaPasskeys().catch(() => {});
  document.getElementById("b-luego").onclick = router;
  const b = document.getElementById("b-pk");
  b.onclick = () => ocupado(b, async () => {
    const $e = document.getElementById("e-pk");
    $e.textContent = "";
    try {
      await cargaPasskeys();
      const { options, reto } = await api("POST", "/api/mod/passkey/opciones", {}, r.sesion);
      const respuesta = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
      await api("POST", "/api/mod/passkey/verificar", { reto, respuesta }, r.sesion);
      aviso("Passkey guardada en este dispositivo.");
      router();
    } catch (e) {
      if (e.name === "InvalidStateError") { aviso("Este dispositivo ya tenía tu passkey."); return router(); }
      $e.textContent = errorPasskey(e);
    }
  });
}

// ---------- administración de la plataforma y equipo de cada comunidad ----------
/** Formulario de una comunidad (crear o editar). Los campos van con nombre; se leen con FormData. */
function formComunidad(c, nueva) {
  const p = nueva ? "nueva" : c.slug;
  const v = (x) => esc(x ?? "");
  return `<form class="formulario f-com" data-com="${nueva ? "" : v(c.slug)}">
    <label for="${p}-nombre">Nombre</label>
    <input id="${p}-nombre" name="nombre" required minlength="2" maxlength="60" value="${v(c.nombre)}" />
    ${nueva ? `<label for="${p}-slug">Dirección</label>
    <input id="${p}-slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" minlength="3" maxlength="40" autocapitalize="off" spellcheck="false" aria-describedby="${p}-a-slug" />
    <p class="nota" id="${p}-a-slug">Minúsculas, números y guiones. Es el final del enlace fijo y no se cambia después.</p>` : ""}
    <label for="${p}-lema">Lema</label>
    <input id="${p}-lema" name="lema" maxlength="120" value="${v(c.lema)}" />
    <label for="${p}-desc">Descripción</label>
    <textarea id="${p}-desc" name="descripcion" rows="3" maxlength="400">${v(c.descripcion)}</textarea>
    <label for="${p}-normas">Normas</label>
    <textarea id="${p}-normas" name="normas" rows="6" aria-describedby="${p}-a-normas">${v((c.normas ?? []).join("\n"))}</textarea>
    <p class="nota" id="${p}-a-normas">Una por línea.</p>
    <label for="${p}-acceso">Cómo se entra</label>
    <select id="${p}-acceso" name="acceso">
      ${[["abierta", "Entrada libre"], ["con_llamada", "Llamando a la puerta (abre la moderación)"], ["por_invitacion", "Solo con invitación"]].map(([k, t]) => `<option value="${k}" ${c.acceso === k ? "selected" : ""}>${t}</option>`).join("")}
    </select>
    <label class="check"><input type="checkbox" name="video" ${c.video ? "checked" : ""} /> <span>Con cámara (si no, solo voz)</span></label>
    <label class="check"><input type="checkbox" name="autogestion" ${c.autogestion ? "checked" : ""} /> <span>Puede empezar autogestionada si no llega la moderación</span></label>
    <p class="nota">Solo se aplica con entrada libre: a la hora de la reunión y durante 15 minutos, quien llegue puede empezarla sin moderación, solo con voz.</p>
    <div class="par-campos">
      <div><label for="${p}-inicio">Hora de la reunión diaria</label><input id="${p}-inicio" name="inicio" type="time" required value="${v(c.inicio)}" /></div>
      <div><label for="${p}-minutos">Duración (min)</label><input id="${p}-minutos" name="minutos" type="number" inputmode="numeric" min="30" max="240" step="5" required value="${v(c.minutos)}" /></div>
      <div><label for="${p}-caf">Cafelito (min)</label><input id="${p}-caf" name="cafelitoMinutos" type="number" inputmode="numeric" min="15" max="120" step="5" required value="${v(c.cafelitoMinutos)}" /></div>
      <div><label for="${p}-orden">Orden en la portada</label><input id="${p}-orden" name="orden" type="number" inputmode="numeric" min="0" max="999" required value="${v(c.orden)}" /></div>
    </div>
    <label for="${p}-tz">Zona horaria</label>
    <input id="${p}-tz" name="tz" required autocapitalize="off" spellcheck="false" value="${v(c.tz)}" />
    <label class="check"><input type="checkbox" name="oculto" ${c.oculto ? "checked" : ""} /> <span>Ocultar: no se ve en la portada ni se puede entrar</span></label>
    <p class="error" role="alert"></p>
    <button class="btn ancho" type="submit">${nueva ? "Crear la comunidad" : "Guardar cambios"}</button>
    ${nueva ? `<p class="nota">Al crearla nacen su reunión diaria y su sala de reunión de emergencia.</p>` : ""}
  </form>`;
}
const COMUNIDAD_NUEVA = { acceso: "con_llamada", video: true, autogestion: false, inicio: "16:00", minutos: 120, cafelitoMinutos: 60, orden: 50, tz: "Europe/Madrid", normas: [] };

async function vistaAdmin(sigo) {
  const s = sesionMod.get();
  if (!s) { history.replaceState(null, "", "#/mod"); return vistaMod(sigo); }
  let yo;
  try { yo = await api("GET", "/api/mod/yo", null, s); }
  catch (e) { if (e.status === 401 || e.status === 403) { sesionMod.borrar(); history.replaceState(null, "", "#/mod"); return vistaMod(sigo); } throw e; }
  const coordina = yo.roles.filter((r) => r.rol === "coordinacion").map((r) => r.edificio);
  if (!yo.admin && !coordina.length) {
    if (sigo()) pinta(`<a class="volver" href="#/mod">‹ Moderación</a><h1>Equipo</h1><p class="lead">Esta parte la lleva la coordinación de cada comunidad.</p>`, "Equipo");
    return;
  }
  const todo = yo.admin || coordina.includes("*");
  let comunidades = [];
  let personas = [];
  const traer = async () => {
    const [p, c] = await Promise.all([
      api("GET", "/api/mod/personas", null, s),
      yo.admin ? api("GET", "/api/admin/edificios", null, s) : Promise.resolve(null),
    ]);
    personas = p.personas;
    comunidades = c ? c.edificios : yo.edificios.filter((e) => todo || coordina.includes(e.slug));
  };
  await traer();
  if (!sigo()) return;

  const nombreDe = (slug) => (slug === "*" ? "Toda la plataforma" : comunidades.find((c) => c.slug === slug)?.nombre ?? yo.edificios.find((e) => e.slug === slug)?.nombre ?? slug);
  const rolTexto = (r) => `${NOMBRE_ROL[r.rol] ?? r.rol} · ${nombreDe(r.edificio)}`;
  /** Qué roles puedo dar o quitar: la administración todos; la coordinación, moderación y confianza de su comunidad. */
  const puedo = (r) => yo.admin || (r.edificio !== "*" && (todo || coordina.includes(r.edificio)) && ["moderacion", "confianza"].includes(r.rol));
  const rolesInvitables = yo.admin ? ["confianza", "moderacion", "coordinacion", "admin"] : ["confianza", "moderacion"];
  const RESUMEN_ACCESO = { abierta: "entrada libre", con_llamada: "con llamada", por_invitacion: "con invitación" };

  const html = () => `
    <a class="volver" href="#/mod" data-k="volver">‹ Moderación</a>
    <h1>${yo.admin ? "Administración" : "Equipo de mi comunidad"}</h1>

    <section class="bloque" aria-labelledby="h-inv">
      <h2 id="h-inv">Invitar por correo</h2>
      <form id="f-inv" class="formulario">
        <label for="inv-correo">Correo de la persona</label>
        <input id="inv-correo" name="correo" type="email" required autocomplete="off" inputmode="email" autocapitalize="off" spellcheck="false" data-k="inv-correo" />
        <label for="inv-rol">Rol</label>
        <select id="inv-rol" name="rol" data-k="inv-rol">${rolesInvitables.map((r) => `<option value="${r}" ${r === "moderacion" ? "selected" : ""}>${NOMBRE_ROL[r]}${r === "admin" ? " de la plataforma" : ""}</option>`).join("")}</select>
        <label for="inv-ed">Comunidad</label>
        <select id="inv-ed" name="edificio" data-k="inv-ed">${comunidades.map((c) => `<option value="${esc(c.slug)}">${esc(c.nombre)}</option>`).join("")}${yo.admin ? `<option value="*">Toda la plataforma</option>` : ""}</select>
        <details class="plegable"><summary data-k="s-roles">Qué puede hacer cada rol</summary>
          <ul class="como">
            <li><strong>Persona de confianza:</strong> abre la reunión diaria y modera dentro. No abre reuniones de emergencia.</li>
            <li><strong>Moderación:</strong> además abre reuniones de emergencia y pide apoyo.</li>
            ${yo.admin ? `<li><strong>Coordinación:</strong> además invita y lleva el equipo de su comunidad.</li>
            <li><strong>Administración:</strong> crea comunidades y nombra a la coordinación.</li>` : ""}
          </ul>
        </details>
        <p class="nota">Le llega un enlace de alta que vale una vez y caduca en 7 días. Su correo no se guarda: solo una huella cifrada, para poder enviarle un enlace de acceso.</p>
        <p class="error" id="e-inv" role="alert"></p>
        <button class="btn ancho" type="submit" data-k="inv-enviar">Enviar invitación</button>
        <div id="r-inv" role="status"></div>
      </form>
      <details class="plegable"><summary data-k="s-sin-correo">No tengo su correo</summary>
        <p class="nota">Crea un enlace de alta con el rol y la comunidad elegidos arriba, y envíaselo tú solo a esa persona. Sin correo no podrá pedir un enlace de acceso si pierde su passkey.</p>
        <p><button class="btn mini secundario" type="button" id="b-enlace-alta" data-k="enlace-alta">Crear enlace de alta</button></p>
        <div id="r-alta" role="status"></div>
      </details>
    </section>

    <section class="bloque" aria-labelledby="h-eq">
      <h2 id="h-eq">Equipo <span class="cuenta">${personas.length}</span></h2>
      <p class="nota">Solo se ven alias y roles. Aquí no hay correos.</p>
      <ul class="lista-det">${personas.map((p) => `
        <li><details data-d="p-${esc(p.id)}">
          <summary data-k="p-${esc(p.id)}"><span>${esc(p.alias)}${p.estado !== "activa" ? ` <small class="chip bloqueado">desactivada</small>` : ""}</span>
            <small>${p.roles.length ? p.roles.map((r) => esc(rolTexto(r))).join("; ") : "Sin roles"}</small></summary>
          <ul class="lista">${p.roles.map((r) => `<li><span>${esc(rolTexto(r))}</span>
            ${puedo(r) && !(r.rol === "admin" && p.alias === yo.alias) ? `<button class="btn mini secundario" type="button" data-k="q-${esc(p.id)}-${esc(r.edificio)}" data-quita="${esc(p.id)}" data-edificio="${esc(r.edificio)}" aria-label="Quitar a ${esc(p.alias)} el rol ${esc(rolTexto(r))}">Quitar</button>` : ""}</li>`).join("")}</ul>
          ${p.conCorreo ? "" : `<p class="nota">Se dio de alta con un enlace, sin correo: no puede pedir enlaces de acceso.</p>`}
          ${yo.admin && p.alias !== yo.alias ? `<p><button class="btn mini ${p.estado === "activa" ? "peligro" : ""}" type="button" data-k="e-${esc(p.id)}" data-estado="${p.estado === "activa" ? "inactiva" : "activa"}" data-id="${esc(p.id)}">${p.estado === "activa" ? "Desactivar la cuenta" : "Reactivar la cuenta"}</button></p>` : ""}
        </details></li>`).join("")}</ul>
    </section>

    ${yo.admin ? `<section class="bloque" aria-labelledby="h-com">
      <h2 id="h-com">Comunidades <span class="cuenta">${comunidades.length}</span></h2>
      <ul class="lista-det">${comunidades.map((c) => `
        <li><details data-d="c-${esc(c.slug)}">
          <summary data-k="c-${esc(c.slug)}"><span>${esc(c.nombre)}${c.oculto ? ` <small class="chip">oculta</small>` : ""}</span>
            <small>Cada día a las ${esc(c.inicio)} · ${esc(RESUMEN_ACCESO[c.acceso] ?? "")}${c.video ? "" : " · solo voz"}${c.autogestion && c.acceso === "abierta" ? " · puede ser autogestionada" : ""}</small></summary>
          <p class="nota">Enlace fijo: <span class="codigo">#/c/${esc(c.slug)}</span></p>
          ${formComunidad(c, false)}
        </details></li>`).join("")}</ul>
      <details class="plegable" data-d="c-nueva"><summary data-k="s-nueva">Crear una comunidad</summary>${formComunidad(COMUNIDAD_NUEVA, true)}</details>
    </section>` : ""}`;

  /** Repinta sin cerrar lo que la persona tenía desplegado. */
  const pintar = (primera) => {
    const abiertos = [...$vista.querySelectorAll("details[open][data-d]")].map((d) => d.dataset.d);
    if (primera) pinta(html(), yo.admin ? "Administración" : "Equipo");
    else $vista.innerHTML = html();
    for (const d of $vista.querySelectorAll("details[data-d]")) if (abiertos.includes(d.dataset.d)) d.open = true;
  };
  pintar(true);
  const recarga = async () => { await traer(); if (sigo()) pintar(false); };

  $vista.onsubmit = (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const boton = ev.target.querySelector('button[type="submit"]');
    if (ev.target.id === "f-inv") {
      const $e = document.getElementById("e-inv");
      const $r = document.getElementById("r-inv");
      $e.textContent = "";
      $r.innerHTML = "";
      return ocupado(boton, async () => {
        try {
          const r = await api("POST", "/api/mod/invitaciones/correo", { correo: String(f.get("correo")), rol: f.get("rol"), edificio: f.get("edificio") }, s);
          ev.target.querySelector('[name="correo"]').value = "";
          $r.innerHTML = `<p class="hecho">Invitación enviada. Caduca en ${esc(r.caducaEnDias)} días.</p><p class="nota">Si esa persona ya tenía cuenta, se le ha añadido el rol y se le ha avisado.</p>`;
          enlaceDemo($r);
        } catch (e) { $e.textContent = e.message; }
      });
    }
    if (ev.target.classList.contains("f-com")) {
      const slug = ev.target.dataset.com;
      const $e = ev.target.querySelector(".error");
      $e.textContent = "";
      const cuerpo = {
        slug: slug || String(f.get("slug")).trim(), nombre: f.get("nombre"), lema: f.get("lema"), descripcion: f.get("descripcion"),
        normas: String(f.get("normas")).split("\n"), acceso: f.get("acceso"), video: f.has("video"), autogestion: f.has("autogestion"),
        inicio: f.get("inicio"), minutos: Number(f.get("minutos")), cafelitoMinutos: Number(f.get("cafelitoMinutos")), orden: Number(f.get("orden")),
        tz: String(f.get("tz")).trim(), oculto: f.has("oculto"),
      };
      return ocupado(boton, async () => {
        try {
          await api("POST", slug ? `/api/admin/edificios/${encodeURIComponent(slug)}` : "/api/admin/edificios", cuerpo, s);
          aviso(slug ? "Cambios guardados." : "Comunidad creada, con su reunión diaria y su sala de emergencia.");
          yo = await api("GET", "/api/mod/yo", null, s);
          await recarga();
        } catch (e) { $e.textContent = e.message; $e.scrollIntoView({ block: "center" }); }
      });
    }
  };
  $vista.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.copiar) return copia(b.dataset.copiar);
    // Lo que quita permisos pide un segundo toque en el mismo botón.
    const seguro = () => { if (b.dataset.seguro) return true; b.dataset.seguro = "1"; b.dataset.antes = b.textContent; b.textContent = "Tocar otra vez para confirmar"; return false; };
    if (b.id === "b-enlace-alta") {
      const f = new FormData(document.getElementById("f-inv"));
      const $r = document.getElementById("r-alta");
      return ocupado(b, async () => {
        try {
          const r = await api("POST", "/api/mod/invitaciones", { tipo: "moderador", rol: f.get("rol"), edificio: f.get("edificio") }, s);
          const enlace = `${location.origin}${location.pathname}#/alta/${r.codigo}`;
          $r.innerHTML = `<div class="codigo-caja"><p><strong>Enlace de alta</strong> · ${esc(NOMBRE_ROL[f.get("rol")])} · ${esc(f.get("rol") === "admin" ? nombreDe("*") : nombreDe(f.get("edificio")))} · vale una vez · caduca en ${esc(r.caducaEnDias)} días</p>
            <p class="codigo">${esc(enlace)}</p><button class="btn mini" type="button" data-copiar="${esc(enlace)}">Copiar enlace</button></div>`;
        } catch (e) { $r.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
      });
    }
    if (b.dataset.quita) {
      if (!seguro()) return;
      return ocupado(b, async () => {
        try { await api("POST", `/api/mod/personas/${encodeURIComponent(b.dataset.quita)}/rol`, { edificio: b.dataset.edificio, rol: null }, s); aviso("Rol quitado."); await recarga(); }
        catch (e) { aviso(e.message); b.textContent = b.dataset.antes; delete b.dataset.seguro; }
      });
    }
    if (b.dataset.estado) {
      if (b.dataset.estado === "inactiva" && !seguro()) return;
      return ocupado(b, async () => {
        try { await api("POST", `/api/mod/personas/${encodeURIComponent(b.dataset.id)}/estado`, { estado: b.dataset.estado }, s); aviso(b.dataset.estado === "activa" ? "Cuenta reactivada." : "Cuenta desactivada."); await recarga(); }
        catch (e) { aviso(e.message); }
      });
    }
  };
}

// ---------- router ----------
let turno = 0;
async function router() {
  const partes = location.hash.replace(/^#\/?/, "").split("/").map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (salaActual && partes[0] === "sala") return;
  if (salaActual) await salirDeSala();
  const t = ++turno;
  const sigo = () => t === turno; // una respuesta lenta no pisa la pantalla a la que ya se ha ido
  paraSondeo();
  $vista.onclick = null;
  $vista.onsubmit = null;
  $vista.onchange = null;
  if (limpiezaVista) { try { limpiezaVista(); } catch { /* ya estaba parado */ } limpiezaVista = null; }
  delete $vista.dataset.html;
  try {
    switch (partes[0]) {
      case "": return await vistaPortada(sigo);
      case "c": case "e":
        // El chat y la gratitud van en archivos aparte que se cargan al entrar: la portada no los paga.
        if (partes[2] === "chat") { await carga("chat.js"); return sigo() && (await vistaChat(partes[1], sigo)); }
        if (partes[2] === "gratitud") { await carga("gratitud.js"); return sigo() && (await vistaMuro(partes[1], sigo)); }
        return await vistaComunidad(partes[1], sigo);
      case "gratitud": await carga("gratitud.js"); return sigo() && (await vistaGratitud(partes[1], sigo));
      case "sala": return await vistaEntrar(partes[1], sigo);
      case "mod": return await vistaMod(sigo);
      case "alta": return vistaAlta(partes[1], sigo);
      case "apoyo": return await vistaApoyo(partes[1], sigo);
      case "acceso": return await vistaAcceso(partes[1], sigo);
      case "admin": return await vistaAdmin(sigo);
      case "aval": return await vistaAval(partes[1], sigo);
      default: return pinta(`<h1>Esta página no existe</h1><a class="btn" href="#/">Ir al inicio</a>`);
    }
  } catch (e) {
    if (!sigo()) return;
    const noExiste = e.status === 404;
    pinta(`<h1>${noExiste ? "Esta página no existe" : "No se ha podido cargar"}</h1><p class="lead">${esc(noExiste ? "Puede que el enlace esté incompleto." : e.message)}</p>
      <div class="fila">${noExiste ? "" : `<button class="btn" id="b-reintentar">Reintentar</button>`}<a class="btn ${noExiste ? "" : "secundario"}" href="#/">Ir al inicio</a></div>`);
    document.getElementById("b-reintentar")?.addEventListener("click", router);
  }
}

window.addEventListener("hashchange", router);
window.addEventListener("DOMContentLoaded", router);
