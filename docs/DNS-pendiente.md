# Registros DNS pendientes (zona nabookiestranslations.org, Cloudflare)

Todos **sin proxy (nube gris)**. No tocan ningún registro existente.

## Correo de invitaciones (Amazon SES, eu-west-3) — identidad `puertas.nabookiestranslations.org`

| Tipo | Nombre | Contenido |
|---|---|---|
| CNAME | `pg7tjjd5lxpojlq2oembe4jodrqmt4bt._domainkey.puertas` | `pg7tjjd5lxpojlq2oembe4jodrqmt4bt.dkim.amazonses.com` |
| CNAME | `zervxnzxfeqprfsrx7dug3vkku2wtfyb._domainkey.puertas` | `zervxnzxfeqprfsrx7dug3vkku2wtfyb.dkim.amazonses.com` |
| CNAME | `buzhqzevibaqyxuwbjc2ipbr7rfetk2d._domainkey.puertas` | `buzhqzevibaqyxuwbjc2ipbr7rfetk2d.dkim.amazonses.com` |

Después: pedir a AWS la salida del modo de pruebas de SES (acceso de producción), con la web ya publicada.

## Web (GitHub Pages, cuenta printbook561-max) — cuando el repositorio esté creado

| Tipo | Nombre | Contenido |
|---|---|---|
| CNAME | `puertas` | `printbook561-max.github.io` |

Sin proxy: con proxy de Cloudflare la web caería durante los bloqueos de LaLiga.

La API va en la Function URL de AWS Lambda (`*.lambda-url.eu-west-3.on.aws`), sin DNS propio.
