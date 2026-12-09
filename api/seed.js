// Comunidades (edificios) y salas iniciales.
//
// Modelo actual: cada comunidad tiene UNA reunión diaria a las 16:00 en su hora (campo `tz` del edificio),
// de 2 horas, todos los días. Después, la moderación puede abrir el Cafelito (charla informal).
// El modelo de datos sigue siendo genérico: un edificio puede tener varias salas y una sala varios horarios,
// para añadir turnos o reuniones especiales más adelante.
// dias: 0 = domingo … 6 = sábado. Las horas están en la zona `tz` del horario.

const TODOS = [0, 1, 2, 3, 4, 5, 6];
const MADRID = "Europe/Madrid";
/** Súbelo cuando cambien edificios o salas: seed() sustituye entonces el contenido anterior. */
export const SEED_VERSION = 6;

// Lo que une a todos los edificios: somos adictos y adictas en recuperación de la adicción a las drogas.
// Cada edificio es una comunidad dentro de esa misma recuperación.
const NORMAS_COMUNES = [
  "Aquí todas las personas compartimos lo mismo: la recuperación de la adicción a las drogas.",
  "Lo que se dice aquí se queda aquí.",
  "Sin juicios ni consejos que nadie ha pedido.",
  "No se habla de cantidades, de dónde conseguir ni de cómo consumir.",
  "Usa un apodo. No hace falta encender la cámara.",
  "No se graba. Prohibido grabar o hacer capturas.",
  "Es apoyo entre iguales, no terapia ni atención médica.",
];

// cafelito: minutos que dura al abrirlo y máximo total si la moderación lo alarga.
const CAFELITO = { minutos: 60, maximo: 120 };
// autogestion: si a la hora de la reunión no hay moderación ni confianza, el público puede abrirla sin moderación
// (solo aplica en comunidades de entrada libre). Ver "Sala autogestionada" en el README.

export const EDIFICIOS = [
  {
    slug: "adicciones",
    orden: 1,
    nombre: "Casa común",
    lema: "Para cualquiera en recuperación",
    descripcion: "La reunión de toda la casa: para cualquier persona en recuperación de la adicción a las drogas. Entra como estés: con ganas, después de consumir o solo a escuchar.",
    acceso: "abierta",
    video: true,
    tz: MADRID,
    cafelito: CAFELITO,
    autogestion: true,
    normas: NORMAS_COMUNES,
  },
  {
    slug: "mujeres",
    orden: 2,
    nombre: "Mujeres en recuperación",
    lema: "Entre nosotras nos cuidamos",
    descripcion: "Reunión solo para mujeres en recuperación de la adicción a las drogas. Una moderadora te recibe en la puerta.",
    acceso: "con_llamada",
    video: true,
    tz: MADRID,
    cafelito: CAFELITO,
    autogestion: false,
    normas: NORMAS_COMUNES,
  },
  {
    slug: "lgtbi",
    orden: 3,
    nombre: "LGTBI+ en recuperación",
    lema: "Recuperarnos sin escondernos",
    descripcion: "Reunión para personas LGTBI+ en recuperación de la adicción a las drogas, también si el consumo ha ido ligado al sexo o al ocio nocturno. La moderación te recibe en la puerta.",
    acceso: "con_llamada",
    video: true,
    tz: MADRID,
    cafelito: CAFELITO,
    autogestion: false,
    normas: [...NORMAS_COMUNES, "Respeta el nombre y los pronombres de cada persona."],
  },
  {
    slug: "tlp-y-adiccion",
    orden: 4,
    nombre: "TLP y adicción",
    lema: "Cuando las emociones y el consumo van juntos",
    descripcion: "Reunión para personas en recuperación de la adicción a las drogas que conviven con el TLP u otro problema de salud mental. La moderación te recibe en la puerta.",
    acceso: "con_llamada",
    video: false,
    tz: MADRID,
    cafelito: CAFELITO,
    autogestion: true,
    normas: [...NORMAS_COMUNES, "No se dan consejos sobre medicación: eso, con tu profesional."],
  },
  // Nombres propios y descriptivos: no son ni representan a ninguna hermandad o asociación existente.
  {
    slug: "juego-y-drogas",
    orden: 5,
    nombre: "Juego y drogas",
    lema: "Cuando apostar y consumir van de la mano",
    descripcion: "Reunión para personas en recuperación de la adicción a las drogas que además tienen problemas con el juego o las apuestas. La moderación te recibe en la puerta.",
    acceso: "con_llamada",
    video: true,
    tz: MADRID,
    cafelito: CAFELITO,
    autogestion: true,
    normas: [...NORMAS_COMUNES, "No se habla de apuestas concretas, de casas de apuestas ni de trucos para jugar."],
  },
  {
    slug: "sexo-amor-y-drogas",
    orden: 6,
    nombre: "Sexo, amor y drogas",
    lema: "Recuperarnos también en cómo nos vinculamos",
    descripcion: "Reunión para personas en recuperación de la adicción a las drogas que también viven una adicción al sexo o una dependencia afectiva. La moderación te recibe en la puerta.",
    acceso: "con_llamada",
    video: true,
    tz: MADRID,
    cafelito: CAFELITO,
    autogestion: false,
    normas: [
      ...NORMAS_COMUNES,
      "No se describen prácticas sexuales ni se comparte contenido sexual.",
      "No se piden ni se dan contactos: ni teléfono, ni redes, ni citas.",
    ],
  },
];

const SALA_DIARIA = [
  ["adicciones", "adicciones-1", "La reunión de la casa", "Un rato al día para parar y compartir"],
  ["mujeres", "mujeres-1", "Círculo de mujeres", "Hablar sin miedo de lo que nos ha pasado"],
  ["lgtbi", "lgtbi-1", "Encuentro", "Compañía sin explicaciones"],
  ["tlp-y-adiccion", "tlp-1", "Marea", "Para cuando las emociones suben y aparecen las ganas"],
  ["juego-y-drogas", "juego-1", "Suelo firme", "Volver a pisar tierra, sin apuestas y sin consumo"],
  ["sexo-amor-y-drogas", "vinculos-1", "Vínculos", "Aprender a estar sin perdernos"],
];

export const SALAS = [
  ...SALA_DIARIA.map(([edificio, id, nombre, lema]) => ({
    id, edificio, nombre, lema,
    horario: [{ dias: TODOS, inicio: "16:00", minutos: 120, tz: EDIFICIOS.find((e) => e.slug === edificio).tz }],
  })),
  // Reunión de emergencia: una por comunidad, sin horario. La abre la moderación o la coordinación a cualquier
  // hora, con un motivo de una lista corta. Si un edificio nuevo no la trae, la API la genera sola.
  ...EDIFICIOS.map((e) => ({
    id: `${e.slug}-emergencia`, edificio: e.slug, tipo: "emergencia",
    nombre: "Reunión de emergencia", lema: "Para cuando hace falta juntarse hoy", horario: [],
  })),
];

/**
 * Carga el contenido inicial si el almacén está vacío o si es de una versión anterior
 * (en ese caso sustituye edificios y salas, y olvida el estado de las salas que ya no existen).
 * No toca cuentas de moderación, roles ni invitaciones.
 */
export async function seed(store) {
  if ((await store.get("seed:version")) === SEED_VERSION) return false;
  // Lo que la administración ha creado o editado desde el panel (gestionado) no se toca.
  const gestionados = (await store.list("edificio:")).filter((x) => x.value.gestionado).map((x) => x.value.slug);
  for (const { key, value } of await store.list("edificio:")) if (!value.gestionado) await store.del(key);
  for (const { key, value } of await store.list("sala:")) {
    if (gestionados.includes(value.edificio)) continue;
    await store.del(key);
    if (!SALAS.find((s) => s.id === value.id)) await store.del(`estado:${value.id}`);
  }
  for (const e of EDIFICIOS) if (!gestionados.includes(e.slug)) await store.put(`edificio:${e.slug}`, e);
  for (const s of SALAS) if (!gestionados.includes(s.edificio)) await store.put(`sala:${s.id}`, s);
  await store.put("seed:version", SEED_VERSION);
  return true;
}
