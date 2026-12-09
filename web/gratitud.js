// «Mi gratitud» (listas personales, solo en este navegador) y el muro de gratitud de cada comunidad.
// Se carga solo al abrir #/gratitud o #/c/:slug/gratitud.
//
// LAS LISTAS SON LAS MISMAS QUE LAS DE LA WEB ANTERIOR DE INGOBERNABLES. Misma base de IndexedDB
// («ingobernables»), mismo almacén («gratitud») y mismo formato de registro:
//     { id, fecha: "AAAA-MM-DD", titulo, elementos: [texto…], creado, actualizado }
// Cuando esta web ocupe la dirección de la anterior, las listas que la gente ya tenía aparecen solas.
// Por eso aquí NO se sube la versión de la base ni se toca ningún otro almacén (cuaderno, notas…).

/* global esc, pinta, aviso, ocupado, api, carga, dispositivo, sesionMod, llaves, $vista, pestanasComunidad */

const G_BASE = "ingobernables";
const G_ALMACEN = "gratitud";
const G_INICIALES = 3;
const G_MAXIMO = 30;
const G_LARGO = 280;
const G_LARGO_TITULO = 80;

// ---------- IndexedDB ----------
/** Los seis almacenes, tal como los crea la web anterior en su versión 2. */
function creaAlmacenes(db) {
  if (!db.objectStoreNames.contains("respuestas")) db.createObjectStore("respuestas", { keyPath: "bloqueId" }).createIndex("pasoId", "pasoId", { unique: false });
  if (!db.objectStoreNames.contains("notas")) db.createObjectStore("notas", { keyPath: "pasoId" });
  if (!db.objectStoreNames.contains("marcadores")) db.createObjectStore("marcadores", { keyPath: "id" });
  if (!db.objectStoreNames.contains("ajustes")) db.createObjectStore("ajustes");
  if (!db.objectStoreNames.contains("contenido")) db.createObjectStore("contenido");
  if (!db.objectStoreNames.contains(G_ALMACEN)) db.createObjectStore(G_ALMACEN, { keyPath: "id" }).createIndex("fecha", "fecha", { unique: false });
}
function abreVersion(version) {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(G_BASE, version);
    r.onupgradeneeded = () => creaAlmacenes(r.result);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
    r.onblocked = () => mal(new Error("bloqueada"));
  });
}
/**
 * Abre la base sin cambiarle la versión si ya tiene el almacén de gratitud.
 *  - Ya existe con «gratitud» (lo normal en quien usaba la web anterior): se abre tal cual, en su versión.
 *  - No existe: se crea en la versión 2 con los seis almacenes, idéntica a la que crearía la web anterior.
 *    (Abrir sin versión la crearía en la 1; por eso ese intento se cancela y se abre con la 2.)
 *  - Existe sin «gratitud» (alguien que solo conoció la versión 1): se sube una versión, como haría la web
 *    anterior, y se añade solo lo que falta. Lo que hay no se toca.
 */
let baseGratitud = null;
function abreGratitud() {
  baseGratitud ??= new Promise((ok, mal) => {
    if (!window.indexedDB) return mal(new Error("sinIndexedDB"));
    let nueva = false;
    let r;
    try { r = indexedDB.open(G_BASE); } catch (e) { return mal(e); }
    r.onupgradeneeded = () => { nueva = true; r.transaction.abort(); };
    r.onerror = (ev) => {
      if (!nueva) return mal(r.error);
      ev.preventDefault();
      abreVersion(2).then(ok, mal);
    };
    r.onsuccess = () => {
      const db = r.result;
      if (db.objectStoreNames.contains(G_ALMACEN)) return ok(db);
      const siguiente = Math.max(2, db.version + 1);
      db.close();
      abreVersion(siguiente).then(ok, mal);
    };
  }).then((db) => { db.onversionchange = () => { db.close(); baseGratitud = null; }; return db; })
    .catch((e) => { baseGratitud = null; throw e; });
  return baseGratitud;
}
async function enGratitud(modo, accion) {
  const db = await abreGratitud();
  return new Promise((ok, mal) => {
    const tx = db.transaction(G_ALMACEN, modo);
    const req = accion(tx.objectStore(G_ALMACEN));
    req.onsuccess = () => ok(req.result);
    tx.onabort = () => mal(tx.error || new Error("noGuarda"));
    req.onerror = () => { /* lo recoge onabort */ };
  });
}
const gratitud = {
  async todas() {
    const listas = await enGratitud("readonly", (s) => s.getAll());
    // de la más reciente a la más antigua; a igual fecha, la última tocada
    return listas.sort((x, y) => (x.fecha === y.fecha ? y.actualizado - x.actualizado : y.fecha.localeCompare(x.fecha)));
  },
  una: (id) => enGratitud("readonly", (s) => s.get(id)),
  async guarda(lista) {
    const limpia = { ...lista, titulo: lista.titulo.trim(), elementos: lista.elementos.map((x) => x.trim()).filter(Boolean), actualizado: Date.now() };
    await enGratitud("readwrite", (s) => s.put(limpia));
    return limpia;
  },
  borra: (id) => enGratitud("readwrite", (s) => s.delete(id)),
};
function hoyLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const listaNueva = () => ({ id: crypto.randomUUID(), fecha: hoyLocal(), titulo: "", elementos: Array.from({ length: G_INICIALES }, () => ""), creado: Date.now(), actualizado: Date.now() });
const fechaLarga = (fecha) => new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${fecha}T00:00:00`));
const nombreMes = (mes) => new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric" }).format(new Date(`${mes}-01T00:00:00`));
const ERROR_ALMACEN = "No se puede guardar en este navegador. Puede que estés en una ventana privada o sin espacio.";

// ---------- PDF (equivalente al de la web anterior; se hace entero en el móvil) ----------
async function pdfGratitud(lista) {
  await Promise.all([carga("vendor/pdf-lib.min.js"), carga("vendor/fontkit.umd.min.js")]);
  const { PDFDocument, rgb, LineCapStyle } = window.PDFLib;
  const fuente = (n) => fetch(`vendor/fuentes/PTSerif-${n}.ttf`).then((r) => { if (!r.ok) throw new Error("fuente"); return r.arrayBuffer(); });
  const [regular, negrita, cursiva] = await Promise.all([fuente("Regular"), fuente("Bold"), fuente("Italic")]);

  const A4 = { ancho: 595.28, alto: 841.89 };
  const M = { arriba: 72, abajo: 76, izq: 62, der: 62 };
  const ANCHO = A4.ancho - M.izq - M.der;
  const VERDE = rgb(0.114, 0.267, 0.216);
  const VERDE_CLARO = rgb(0.184, 0.404, 0.322);
  const TINTA = rgb(0.133, 0.125, 0.11);
  const TINTA_SUAVE = rgb(0.361, 0.341, 0.306);
  const LINEA = rgb(0.871, 0.835, 0.769);
  const CUERPO = 10.5;

  const doc = await PDFDocument.create();
  doc.registerFontkit(window.fontkit);
  doc.setTitle("Mi gratitud");
  doc.setCreator("Ingobernables");
  doc.setProducer("Ingobernables");
  doc.setCreationDate(new Date());
  const fr = await doc.embedFont(regular, { subset: true });
  const fb = await doc.embedFont(negrita, { subset: true });
  const fi = await doc.embedFont(cursiva, { subset: true });

  const sanear = (t) => t.replace(/\p{Zs}/gu, " ").replace(/\p{Cf}/gu, "").replace(/\t/g, "    ");
  function lineasDe(texto, f, tam, ancho) {
    const salida = [];
    for (const parrafo of texto.replace(/\r\n?/g, "\n").split("\n")) {
      if (parrafo.trim() === "") { salida.push(""); continue; }
      let linea = "";
      for (const palabra of parrafo.split(/\s+/)) {
        const intento = linea ? `${linea} ${palabra}` : palabra;
        if (f.widthOfTextAtSize(intento, tam) <= ancho) { linea = intento; continue; }
        if (linea) salida.push(linea);
        if (f.widthOfTextAtSize(palabra, tam) > ancho) { // palabra más ancha que la caja: se parte por caracteres
          let trozo = "";
          for (const c of palabra) { if (f.widthOfTextAtSize(trozo + c, tam) > ancho) { salida.push(trozo); trozo = c; } else trozo += c; }
          linea = trozo;
        } else linea = palabra;
      }
      salida.push(linea);
    }
    return salida;
  }
  let pagina;
  let y = 0;
  const nuevaPagina = () => { pagina = doc.addPage([A4.ancho, A4.alto]); y = A4.alto - M.arriba; };
  const libre = () => y - M.abajo;
  const asegurar = (alto) => { if (alto > libre()) nuevaPagina(); };
  const espacio = (px) => { if (px > libre()) nuevaPagina(); else y -= px; };
  const juegos = new Map(); // fuente -> caracteres que sabe dibujar
  const sabe = (f, cp) => { if (!juegos.has(f)) juegos.set(f, new Set(f.getCharacterSet())); return juegos.get(f).has(cp); };
  function texto(contenido, { tam = CUERPO, f = fr, color = TINTA, sangria = 0, interlinea = 1.58 } = {}) {
    const paso = tam * interlinea;
    // Un carácter que la fuente no sepa dibujar (un emoji, por ejemplo) se cambia por un espacio en vez de romper el PDF.
    const dibujable = [...sanear(contenido)].map((c) => (c === "\n" || sabe(f, c.codePointAt(0)) ? c : " ")).join("");
    const lineas = lineasDe(dibujable, f, tam, ANCHO - sangria);
    asegurar(paso * Math.min(lineas.length, 2));
    for (const linea of lineas) {
      if (paso > libre()) nuevaPagina();
      if (linea !== "") pagina.drawText(linea, { x: M.izq + sangria, y: y - tam, size: tam, font: f, color });
      y -= paso;
    }
  }
  /** La cadena rota de Ingobernables: dos eslabones abiertos que se miran. */
  function marca(cx, cy, g) {
    const r = 13 * g; const grosor = 3.6 * g; const brazo = 11 * g; const hueco = 4.5 * g;
    const eslabon = (centro, hacia) => {
      pagina.drawCircle({ x: centro, y: cy, size: r, borderColor: VERDE, borderWidth: grosor });
      pagina.drawRectangle({ x: hacia === 1 ? centro : centro - (r + grosor), y: cy - (r + grosor), width: r + grosor, height: 2 * (r + grosor), color: rgb(1, 1, 1) });
      for (const yy of [cy + r - grosor / 2, cy - r + grosor / 2]) {
        pagina.drawLine({ start: { x: centro, y: yy }, end: { x: centro + hacia * brazo, y: yy }, thickness: grosor, color: VERDE, lineCap: LineCapStyle.Round });
      }
    };
    eslabon(cx - hueco - brazo, 1);
    eslabon(cx + hueco + brazo, -1);
  }

  nuevaPagina();
  marca(M.izq + 16, y - 4, 0.42);
  espacio(26);
  texto("Ingobernables", { tam: 9.5, f: fb, color: VERDE_CLARO });
  espacio(10);
  texto("Mi gratitud", { tam: 24, f: fb, color: VERDE, interlinea: 1.2 });
  espacio(4);
  texto(fechaLarga(lista.fecha), { tam: 11, color: TINTA_SUAVE });
  if (lista.titulo.trim()) { espacio(10); texto(lista.titulo.trim(), { tam: 13.5, f: fi, interlinea: 1.4 }); }
  espacio(12);
  asegurar(10);
  pagina.drawLine({ start: { x: M.izq, y }, end: { x: A4.ancho - M.der, y }, thickness: 0.7, color: LINEA });
  y -= 10;
  espacio(14);
  lista.elementos.forEach((t, i) => {
    // el número y el texto no se separan: se asegura sitio para los dos antes de dibujar
    const alto = CUERPO + 1.5;
    asegurar(alto * 1.58 * 2);
    pagina.drawText(`${i + 1}`, { x: M.izq, y: y - alto, size: 10, font: fb, color: VERDE_CLARO });
    texto(t, { tam: alto, sangria: 24, interlinea: 1.5 });
    espacio(11);
  });
  const total = doc.getPageCount();
  doc.getPages().forEach((p, i) => {
    p.drawText("Ingobernables", { x: M.izq, y: 42, size: 8.5, font: fr, color: rgb(0.72, 0.69, 0.64) });
    if (total > 1) {
      const etiqueta = `Página ${i + 1} / ${total}`;
      p.drawText(etiqueta, { x: (A4.ancho - fr.widthOfTextAtSize(etiqueta, 8.5)) / 2, y: 42, size: 8.5, font: fr, color: TINTA_SUAVE });
    }
  });
  return new Blob([await doc.save()], { type: "application/pdf" });
}
function descarga(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: nombre });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- mi gratitud: historial ----------
async function vistaGratitud(id, sigo) {
  if (id) return vistaListaGratitud(id, sigo);
  let listas;
  try { listas = await gratitud.todas(); }
  catch { return pinta(`<a class="volver" href="#/">‹ Inicio</a><h1>Mi gratitud</h1><p class="error">${ERROR_ALMACEN}</p>`, "Mi gratitud"); }
  if (!sigo()) return;
  const meses = new Map();
  for (const l of listas) { const m = l.fecha.slice(0, 7); meses.set(m, [...(meses.get(m) ?? []), l]); }
  pinta(`
    <a class="volver" href="#/">‹ Inicio</a>
    <h1>Mi gratitud</h1>
    <p class="lead">Una lista corta de lo que hoy agradeces. Es tuya: se guarda solo en este móvil.</p>
    <p><a class="btn ancho" href="#/gratitud/nueva">Escribir la lista de hoy</a></p>
    ${listas.length ? [...meses.entries()].map(([mes, suyas]) => `
      <section aria-label="${esc(nombreMes(mes))}">
        <h2 class="mes">${esc(nombreMes(mes))}</h2>
        <ul class="edificios">${suyas.map((l) => `<li><a class="tarjeta" href="#/gratitud/${esc(l.id)}">
          <span class="tarjeta-titulo">${esc(fechaLarga(l.fecha))}</span>
          <span class="tarjeta-lema">${esc(l.titulo || l.elementos[0] || "")}</span>
          <span class="estado">${l.elementos.length === 1 ? "1 agradecimiento" : `${l.elementos.length} agradecimientos`}</span>
        </a></li>`).join("")}</ul>
      </section>`).join("") : `<div class="vacio"><p class="vacio-titulo">Todavía no tienes ninguna lista.</p><p>Tres cosas bastan. Pueden ser pequeñas.</p></div>`}
    <p class="nota">No hay copia en ningún servidor ni se sincroniza con otros dispositivos: si borras los datos del navegador, se pierden. Para guardarla fuera, descarga el PDF de cada lista.</p>`, "Mi gratitud");
}

// ---------- mi gratitud: una lista ----------
async function vistaListaGratitud(id, sigo) {
  let guardada = null;
  let comunidades = [];
  try {
    if (id !== "nueva") guardada = await gratitud.una(id);
  } catch { return pinta(`<a class="volver" href="#/gratitud">‹ Mi gratitud</a><h1>Mi gratitud</h1><p class="error">${ERROR_ALMACEN}</p>`, "Mi gratitud"); }
  if (id !== "nueva" && !guardada) return pinta(`<a class="volver" href="#/gratitud">‹ Mi gratitud</a><h1>Esta lista no está en este móvil</h1><p class="lead">Puede que se guardara en otro dispositivo o que se hayan borrado los datos del navegador.</p>`, "Mi gratitud");
  api("GET", "/api/edificios").then((r) => { comunidades = r.edificios; if (sigo()) pintaCompartir(); }).catch(() => {});
  if (!sigo()) return;

  const lista = guardada ? { ...guardada, elementos: [...guardada.elementos] } : listaNueva();
  while (lista.elementos.length < G_INICIALES) lista.elementos.push("");
  const EJEMPLOS = ["Algo que hoy ha ido bien", "Alguien que ha estado ahí", "Algo pequeño que casi no ves"];
  let compartir = null; // { i } → agradecimiento que se está a punto de compartir

  const campos = () => lista.elementos.map((t, i) => `
    <div class="g-elemento">
      <label for="g-${i}">${i + 1}.<span class="sr"> agradecimiento</span></label>
      <textarea id="g-${i}" data-i="${i}" rows="2" maxlength="${G_LARGO}" placeholder="${esc(EJEMPLOS[i] ?? "")}">${esc(t)}</textarea>
    </div>`).join("");

  pinta(`
    <a class="volver" href="#/gratitud" id="g-volver">‹ Mi gratitud</a>
    <h1>${guardada ? "Tu lista" : "La lista de hoy"}</h1>
    <form id="f-gratitud" class="formulario gratitud">
      <label for="g-fecha">Día</label>
      <input id="g-fecha" type="date" required value="${esc(lista.fecha)}" />
      <label for="g-titulo">Título <span class="nota">(si quieres)</span></label>
      <input id="g-titulo" maxlength="${G_LARGO_TITULO}" value="${esc(lista.titulo)}" autocomplete="off" />
      <fieldset class="g-lista"><legend>Hoy agradezco…</legend><div id="g-campos">${campos()}</div></fieldset>
      <button class="btn mini secundario" type="button" id="g-mas">Añadir otro</button>
      <p class="error" id="e-gratitud" role="alert"></p>
      <button class="btn ancho" type="submit">Guardar</button>
      <p class="nota">Se guarda solo en este móvil.</p>
    </form>
    <div id="g-acciones"></div>
    <section id="g-compartir" aria-labelledby="h-compartir"></section>`, "Mi gratitud");

  const $f = document.getElementById("f-gratitud");
  const $e = document.getElementById("e-gratitud");
  const lee = () => { lista.fecha = document.getElementById("g-fecha").value; lista.titulo = document.getElementById("g-titulo").value; for (const t of $f.querySelectorAll("textarea[data-i]")) lista.elementos[Number(t.dataset.i)] = t.value; };
  const firma = (l) => JSON.stringify([l.fecha, l.titulo.trim(), l.elementos.map((x) => x.trim()).filter(Boolean)]);
  const sinGuardar = () => { lee(); return firma(lista) !== (guardada ? firma(guardada) : firma(listaNueva())); };
  // Lo escrito y no guardado no se pierde por un toque: el navegador avisa al cerrar o recargar.
  const antesDeSalir = (ev) => { if (sinGuardar()) { ev.preventDefault(); ev.returnValue = ""; } };
  window.addEventListener("beforeunload", antesDeSalir);
  limpiezaVista = () => window.removeEventListener("beforeunload", antesDeSalir);

  function pintaAcciones() {
    document.getElementById("g-acciones").innerHTML = guardada ? `<div class="fila">
      <button class="btn secundario" type="button" id="g-pdf">Descargar PDF</button>
      <button class="btn secundario peligro" type="button" id="g-borrar">Borrar esta lista</button></div>` : "";
  }
  function pintaCompartir() {
    const $c = document.getElementById("g-compartir");
    if (!$c) return;
    if (!guardada || !comunidades.length) { $c.innerHTML = ""; return; }
    const elegida = comunidades.find((c) => c.slug === localStorage.getItem("edificios.muro.comunidad")) ?? comunidades[0];
    $c.innerHTML = `
      <h2 id="h-compartir">Compartir en un muro</h2>
      <p class="nota">Si quieres, puedes dejar alguno de tus agradecimientos en el muro de gratitud de una comunidad. De uno en uno, y solo los que tú elijas. Tu lista sigue siendo privada.</p>
      <div class="formulario"><label for="g-comunidad">Comunidad</label>
        <select id="g-comunidad">${comunidades.map((c) => `<option value="${esc(c.slug)}" ${c.slug === elegida.slug ? "selected" : ""}>${esc(c.nombre)}</option>`).join("")}</select></div>
      <ul class="lista">${guardada.elementos.map((t, i) => `<li><span>${esc(t)}</span>
        ${compartir?.i === i ? `<div class="g-confirma" role="group" aria-label="Confirmar">
          <p><strong>Lo verá cualquiera que abra el muro de ${esc(elegida.nombre)}</strong>, durante 30 días, con el seudónimo que pongas aquí. No lleva tu nombre ni nada más.</p>
          <p class="nota">Revisa que no haya nombres, teléfonos ni datos personales, tuyos o de otra persona.</p>
          <div class="formulario"><label for="g-seudonimo">Seudónimo</label><input id="g-seudonimo" maxlength="24" autocomplete="off" spellcheck="false" value="${esc(localStorage.getItem("edificios.apodo") || "")}" /></div>
          <p class="error" id="e-compartir" role="alert"></p>
          <div class="par"><button class="btn mini secundario" type="button" data-cancela>Cancelar</button><button class="btn mini" type="button" data-confirma="${i}">Sí, compartir</button></div>
        </div>` : `<button class="btn mini secundario" type="button" data-comparte="${i}">Compartir en el muro de ${esc(elegida.nombre)}</button>`}</li>`).join("")}</ul>
      <p class="nota"><a href="#/c/${esc(elegida.slug)}/gratitud">Ver el muro de ${esc(elegida.nombre)}</a></p>`;
  }
  pintaAcciones();
  pintaCompartir();

  $f.addEventListener("submit", (ev) => {
    ev.preventDefault();
    lee();
    $e.textContent = "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lista.fecha)) { $e.textContent = "Elige el día de la lista."; return; }
    if (!lista.elementos.some((x) => x.trim())) { $e.textContent = "Escribe al menos un agradecimiento."; document.getElementById("g-0").focus(); return; }
    ocupado($f.querySelector('button[type="submit"]'), async () => {
      try {
        guardada = await gratitud.guarda(lista);
        compartir = null;
        if (id === "nueva") { id = guardada.id; history.replaceState(null, "", `#/gratitud/${guardada.id}`); }
        aviso("Lista guardada en este móvil.");
        pintaAcciones();
        pintaCompartir();
      } catch { $e.textContent = ERROR_ALMACEN; }
    });
  });
  document.getElementById("g-mas").onclick = () => {
    lee();
    if (lista.elementos.length >= G_MAXIMO) return aviso(`Una lista tiene ${G_MAXIMO} agradecimientos como mucho.`);
    lista.elementos.push("");
    document.getElementById("g-campos").innerHTML = campos();
    document.getElementById(`g-${lista.elementos.length - 1}`).focus();
  };
  document.getElementById("g-volver").addEventListener("click", (ev) => {
    if (!sinGuardar() || ev.currentTarget.dataset.seguro) return;
    ev.preventDefault();
    ev.currentTarget.dataset.seguro = "1";
    aviso("Tienes cambios sin guardar. Toca otra vez para salir sin guardarlos.");
  });
  $vista.onchange = (ev) => {
    if (ev.target.id === "g-comunidad") { localStorage.setItem("edificios.muro.comunidad", ev.target.value); compartir = null; pintaCompartir(); }
  };
  $vista.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.id === "g-pdf") return ocupado(b, async () => {
      try { descarga(await pdfGratitud(guardada), `ingobernables-gratitud-${guardada.fecha}.pdf`); }
      catch { aviso("No se ha podido crear el PDF. Revisa tu conexión y prueba de nuevo."); }
    });
    if (b.id === "g-borrar") {
      if (!b.dataset.seguro) { b.dataset.seguro = "1"; b.textContent = "Tocar otra vez para borrarla"; return; }
      return ocupado(b, async () => {
        try { await gratitud.borra(guardada.id); limpiezaVista?.(); limpiezaVista = null; aviso("Lista borrada."); location.hash = "#/gratitud"; }
        catch { aviso(ERROR_ALMACEN); }
      });
    }
    if (b.dataset.comparte) { compartir = { i: Number(b.dataset.comparte) }; pintaCompartir(); return document.getElementById("g-seudonimo")?.focus(); }
    if (b.dataset.cancela != null) { compartir = null; return pintaCompartir(); }
    if (b.dataset.confirma) {
      const slug = document.getElementById("g-comunidad").value;
      const seudonimo = document.getElementById("g-seudonimo").value.trim();
      const $ec = document.getElementById("e-compartir");
      return ocupado(b, async () => {
        try {
          await api("POST", `/api/edificios/${encodeURIComponent(slug)}/muro`, { seudonimo, texto: guardada.elementos[Number(b.dataset.confirma)], dispositivo: dispositivo() }, llaves.get(slug));
          localStorage.setItem("edificios.apodo", seudonimo);
          compartir = null;
          pintaCompartir();
          aviso("Compartido en el muro. Gracias.");
        } catch (err) { $ec.textContent = err.message; }
      });
    }
  };
}

// ---------- muro de gratitud de una comunidad ----------
async function vistaMuro(slug, sigo) {
  const { edificio: e } = await api("GET", `/api/edificios/${encodeURIComponent(slug)}`);
  if (!sigo()) return;
  const cab = `<a class="volver" href="#/" data-k="volver">‹ Todas las comunidades</a><h1>${esc(e.nombre)}</h1>${pestanasComunidad(slug, "gratitud")}`;
  const s = sesionMod.get();
  let modera = false;
  let entradas = [];
  let dias = 30;
  const cuando = (iso) => {
    const d = new Date(iso);
    const dif = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    return dif === 0 ? "hoy" : dif === 1 ? "ayer" : new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long" }).format(d);
  };
  async function trae() {
    if (s) {
      try { entradas = (await api("GET", `/api/mod/edificios/${encodeURIComponent(slug)}/muro`, null, s)).entradas; modera = true; return; }
      catch { modera = false; /* no modera aquí: lo ve como cualquiera */ }
    }
    const r = await api("GET", `/api/edificios/${encodeURIComponent(slug)}/muro`, null, llaves.get(slug));
    entradas = r.entradas;
    dias = r.dias;
  }
  function pintar(primera) {
    const html = `${cab}
      <p class="lead">Lo que la comunidad agradece. Cada persona decide qué deja aquí.</p>
      ${modera ? `<p class="nota"><strong>Moderas este muro.</strong> Puedes ocultar lo que no cumpla las normas; quien lo escribió no recibe ningún aviso.</p>` : ""}
      <p><a class="btn secundario" href="#/gratitud">Escribir en mi lista y compartir</a></p>
      ${entradas.length ? `<ul class="muro">${entradas.map((m) => `<li class="${m.oculto ? "oculta" : ""}">
        <p class="muro-texto">${esc(m.texto)}</p>
        <p class="nota">${esc(m.seudonimo)} · ${esc(cuando(m.creado))}${m.oculto ? " · oculto" : ""}${modera && m.reportes ? ` · ${m.reportes === 1 ? "1 aviso" : `${m.reportes} avisos`}` : ""}</p>
        ${modera ? `<button class="btn mini ${m.oculto ? "secundario" : "peligro"}" type="button" data-mod="${esc(m.id)}" data-accion="${m.oculto ? "mostrar" : "ocultar"}">${m.oculto ? "Volver a mostrar" : "Ocultar"}</button>`
          : `<button class="enlace-boton" type="button" data-reporta="${esc(m.id)}">Avisar a moderación</button>`}
      </li>`).join("")}</ul>` : `<div class="vacio"><p class="vacio-titulo">El muro está vacío todavía.</p><p>Puedes ser quien deje el primer agradecimiento.</p></div>`}
      <p class="nota">Sin teléfonos, contactos ni datos personales. Lo que se comparte aquí se borra a los ${esc(dias)} días.</p>`;
    if (primera) pinta(html, `Gratitud · ${e.nombre}`); else $vista.innerHTML = html;
  }
  try { await trae(); }
  catch (err) { if (sigo()) pinta(`${cab}<div class="vacio"><p class="vacio-titulo">${esc(err.message)}</p></div>`, `Gratitud · ${e.nombre}`); return; }
  if (!sigo()) return;
  pintar(true);
  $vista.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.reporta) {
      if (!b.dataset.seguro) { b.dataset.seguro = "1"; b.textContent = "Tocar otra vez para avisar"; return; }
      return ocupado(b, async () => {
        try { await api("POST", `/api/edificios/${encodeURIComponent(slug)}/muro/${encodeURIComponent(b.dataset.reporta)}/reportar`, { dispositivo: dispositivo() }, llaves.get(slug)); b.replaceWith(Object.assign(document.createElement("span"), { className: "nota", textContent: "Avisado. Gracias." })); }
        catch (err) { aviso(err.message); }
      });
    }
    if (b.dataset.mod) return ocupado(b, async () => {
      try {
        await api("POST", `/api/mod/edificios/${encodeURIComponent(slug)}/muro/${encodeURIComponent(b.dataset.mod)}`, { accion: b.dataset.accion }, s);
        aviso(b.dataset.accion === "ocultar" ? "Oculto. Ya no se ve en el muro." : "Vuelve a verse en el muro.");
        await trae();
        if (sigo()) pintar(false);
      } catch (err) { aviso(err.message); }
    });
  };
}
