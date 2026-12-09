// Copia las librerías del navegador desde node_modules a web/vendor (sin paso de compilación).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const destino = join(raiz, "web", "vendor");
mkdirSync(destino, { recursive: true });
const archivos = [
  ["node_modules/livekit-client/dist/livekit-client.umd.js", "livekit-client.umd.js"],
  ["node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js", "simplewebauthn-browser.umd.min.js"],
];
for (const [de, a] of archivos) {
  copyFileSync(join(raiz, de), join(destino, a));
  console.log(`web/vendor/${a}`);
}

// El PDF de «Mi gratitud» usa lo mismo que la web anterior de Ingobernables (pdf-lib, fontkit y PT Serif).
// No se instala aquí: se copia de la carpeta de aquella web si está al lado. Si no está, se deja lo que ya haya en web/vendor.
const vieja = join(raiz, "..", "..", "app");
const delPdf = [
  ["node_modules/pdf-lib/dist/pdf-lib.min.js", "pdf-lib.min.js"],
  ["node_modules/@pdf-lib/fontkit/dist/fontkit.umd.min.js", "fontkit.umd.min.js"],
  ["node_modules/pdf-lib/LICENSE.md", "pdf-lib.LICENSE.md"],
  ["src/assets/fuentes/PTSerif-Regular.ttf", "fuentes/PTSerif-Regular.ttf"],
  ["src/assets/fuentes/PTSerif-Bold.ttf", "fuentes/PTSerif-Bold.ttf"],
  ["src/assets/fuentes/PTSerif-Italic.ttf", "fuentes/PTSerif-Italic.ttf"],
];
mkdirSync(join(destino, "fuentes"), { recursive: true });
for (const [de, a] of delPdf) {
  if (!existsSync(join(vieja, de))) { console.warn(`(no está ${de} en ../../app: se deja web/vendor/${a} como esté)`); continue; }
  copyFileSync(join(vieja, de), join(destino, a));
  console.log(`web/vendor/${a}`);
}
