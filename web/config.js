// Dirección de la API. Vacío = mismo origen (desarrollo local).
// En producción, si la web está en GitHub Pages y la API en otro sitio, pon aquí su origen,
// por ejemplo "https://api-puertas.nabookiestranslations.org".
window.EDIFICIOS_API = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? ""
  : "https://ztu3iakvqi54lsl6v4nazr7mam0ykedz.lambda-url.eu-west-3.on.aws";

// Dirección del chat (el servicio de Ingobernables en Cloudflare Pages), sin barra final. Vacío = sin chat.
// Cuando esta web ocupe ingobernables.nabookiestranslations.org, la anterior (y su chat) pasa a "-v1".
// En local se usa el que levanta `npm run dev:salas` en la carpeta app/.
window.EDIFICIOS_CHAT = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "http://127.0.0.1:8788"
  : "https://ingobernables-v1.nabookiestranslations.org";
