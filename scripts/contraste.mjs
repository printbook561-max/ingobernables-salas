// Comprueba el contraste (WCAG 2.x) de la paleta de web/styles.css, en oscuro y en claro.
// Uso: node scripts/contraste.mjs   → sale con error si algún par no llega a su mínimo.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "web", "styles.css"), "utf8");
const vars = (bloque) => Object.fromEntries([...bloque.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
const oscuro = vars(css.slice(css.indexOf(":root"), css.indexOf("@media (prefers-color-scheme: light)")));
const claro = { ...oscuro, ...vars(css.slice(css.indexOf("@media (prefers-color-scheme: light)"), css.indexOf("* { box-sizing"))) };

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [texto, fondo, mínimo, dónde se usa]
const PARES = [
  ["texto", "fondo", 4.5, "texto general"], ["texto", "panel", 4.5, "tarjetas"], ["texto", "panel-2", 4.5, "chips, avatar"],
  ["texto", "crisis", 4.5, "barra de ayuda"], ["texto", "aviso", 4.5, "avisos, emergencia, pauta"], ["texto", "abierta-fondo", 4.5, "tarjeta abierta"],
  ["suave", "fondo", 4.5, "notas"], ["suave", "panel", 4.5, "notas en tarjeta"], ["suave", "panel-2", 4.5, "notas en caja de código"],
  ["suave", "aviso", 4.5, "nota en pauta"], ["suave", "abierta-fondo", 4.5, "acceso en tarjeta abierta"],
  ["acento", "fondo", 4.5, "enlaces, botón secundario"], ["acento", "panel", 4.5, "enlaces en tarjeta"], ["acento", "panel-2", 4.5, "enlaces en caja"],
  ["acento", "crisis", 4.5, "teléfonos"], ["acento", "aviso", 4.5, "botón secundario en aviso"], ["acento-texto", "acento", 4.5, "botón principal"],
  ["abierta", "fondo", 4.5, "estado abierta"], ["abierta", "panel", 4.5, "estado en lista"], ["abierta", "abierta-fondo", 4.5, "estado en tarjeta abierta"],
  ["peligro", "fondo", 4.5, "salir, errores"], ["peligro", "panel", 4.5, "expulsar, cerrar"], ["peligro", "panel-2", 4.5, "chip en pausa"],
  ["peligro", "aviso", 4.5, "salir en aviso"], ["peligro-texto", "peligro", 4.5, "confirmar"], ["fondo", "texto", 4.5, "aviso breve"],
  ["borde-fuerte", "fondo", 3, "borde de campos y controles"], ["borde-fuerte", "panel", 3, "borde de campos en tarjeta"],
  ["acento", "fondo", 3, "foco visible"], ["abierta", "abierta-fondo", 3, "borde de tarjeta abierta"],
];
let mal = 0;
for (const [nombre, tema] of [["oscuro", oscuro], ["claro", claro]]) {
  console.log(`\n${nombre}`);
  for (const [a, b, min, uso] of PARES) {
    const r = ratio(tema[a], tema[b]);
    if (r < min) mal++;
    console.log(`  ${r < min ? "FALLA" : "ok   "} ${r.toFixed(2).padStart(5)}:1 (mín. ${min})  ${a} ${tema[a]} sobre ${b} ${tema[b]} · ${uso}`);
  }
}
if (mal) { console.error(`\n${mal} pares por debajo del mínimo.`); process.exit(1); }
console.log("\nTodos los pares cumplen AA.");
