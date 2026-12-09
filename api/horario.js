// Horarios: la hora de la comunidad (zona `tz` de cada horario) → instantes reales.
// Lógica delicada (cambios de hora, medianoche): cualquier cambio necesita prueba.

/** Minutos que la zona tz va por delante de UTC en ese instante. */
export function offsetMin(tz, fecha) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(fecha).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(fecha.getTime() / 60000) * 60000) / 60000;
}

/** Instante (ms) de y-m-d hh:mm en la zona tz. */
export function enZona(tz, y, m, d, hh, mm) {
  const guess = Date.UTC(y, m, d, hh, mm);
  let t = guess - offsetMin(tz, new Date(guess)) * 60000;
  t = guess - offsetMin(tz, new Date(t)) * 60000;
  return t;
}

/** Ocurrencias { ini, fin } en ms de un horario entre `desde` y `hasta` días alrededor de `ms`. */
export function ocurrencias(h, ms, desde = -1, hasta = 1) {
  const [hh, mm] = h.inicio.split(":").map(Number);
  const out = [];
  for (let i = desde; i <= hasta; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: h.tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
      .formatToParts(new Date(ms + i * 86400000)).map((x) => [x.type, x.value]));
    const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
    if (!h.dias.includes(dow)) continue;
    const ini = enZona(h.tz, +p.year, +p.month - 1, +p.day, hh, mm);
    out.push({ ini, fin: ini + h.minutos * 60000 });
  }
  return out;
}

/**
 * Fin previsto (epoch s) de una sesión que se abre ahora.
 * Si se abre dentro de una reunión del horario, o hasta `margenS` antes, termina cuando termina esa reunión.
 * Fuera de horario (reunión especial) dura lo que dura una reunión normal de la sala (2 h si no hay horario).
 */
export function finPrevistoAlAbrir(horarios, ahoraS, margenS = 30 * 60) {
  const ms = ahoraS * 1000;
  const cerca = (horarios ?? []).flatMap((h) => ocurrencias(h, ms))
    .filter((o) => o.ini - margenS * 1000 <= ms && ms < o.fin)
    .sort((a, b) => a.fin - b.fin);
  if (cerca.length) return Math.floor(cerca[0].fin / 1000);
  return ahoraS + (horarios?.[0]?.minutos ?? 120) * 60;
}
