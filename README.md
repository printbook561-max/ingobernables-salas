# Edificios · salas de apoyo moderadas

Una casa común de **adictos y adictas en recuperación de la adicción a las drogas**. Cada **edificio**
es una comunidad dentro de esa misma recuperación, con su reunión diaria y su equipo de moderación:
Casa común, Mujeres en recuperación, LGTBI+ en recuperación, TLP y adicción, Juego y drogas, y Sexo,
amor y drogas. Los nombres son propios: ninguna comunidad usa ni sugiere el nombre de una hermandad
existente.

Las salas son de vídeo propias con **LiveKit**: la moderación puede silenciar, pausar el micro o la
cámara (sin que la persona pueda reactivarlos), expulsar con veto para el resto de la sesión y recibir en
la puerta a quien llega. Quien asiste entra con un apodo, sin registro.

Sustituye a la versión de 12 puertas con Zoom (`../`), que queda como referencia.

## Cómo funciona una comunidad

- **Reunión diaria** a las **16:00 en la hora de la comunidad** (campo `tz` del edificio; hoy todas
  `Europe/Madrid`), de 2 horas, todos los días. La moderación puede abrir desde 30 minutos antes para
  preparar, o fuera de horario (reunión especial de 2 horas).
- **Cafelito:** al acercarse el final, la moderación puede abrirlo. Misma sala de LiveKit, misma sesión
  y misma gente; puede entrar gente nueva. Dura 60 min (`cafelito.minutos`) y se alarga de 15 en 15
  hasta 120 (`cafelito.maximo`). Norma propia: no se piden ni se dan contactos en la sala.
- **Alargar:** +15 min por toque. La reunión, hasta 60 min sobre su hora; el Cafelito, hasta su máximo.
- **Reunión de emergencia:** una sala sin horario por comunidad (`<slug>-emergencia`,
  `tipo: "emergencia"`). La abre moderación o coordinación a cualquier hora, con un motivo de una lista
  cerrada (sin texto libre). 60 min, alargable hasta 3 h. Si un edificio no la trae, la API la genera.
- **Cierre automático, sin tareas programadas:** al consultarse, una sala se cierra si han pasado 10 min
  de su fin previsto o si lleva 5 min sin moderación dentro (cuenta moderación, apoyo o persona de
  confianza). Una sala autogestionada se cierra a los 5 min de quedarse vacía.
- **Sala autogestionada (regla nueva):** antes una sala solo existía con moderación dentro. Ahora, en las
  comunidades con `autogestion: true` **y entrada libre**, si a la hora de la reunión diaria (desde su
  inicio hasta 15 min después) no hay nadie con rol, la primera persona puede empezarla sin moderación.
  Ver "Sala autogestionada" más abajo.
- **Enlace fijo de cada comunidad:** `#/c/<slug>` (lo que se comparte). `#/e/<slug>` es un alias.

El modelo de datos es genérico (un edificio puede tener varias salas y una sala varios horarios); la web
pública está pensada para "una puerta por comunidad". Edificios y salas viven en `api/seed.js`; al
cambiarlos, sube `SEED_VERSION` y el contenido anterior se sustituye sin tocar las cuentas de moderación.

## Estado (2026-12-09)

- **Bloque 3:** chat por comunidad, «Mi gratitud» y muro de gratitud (ver más abajo). 31 pruebas en la API.
- API con **21 pruebas en verde** (`npm test`): directorio, entrada, puerta con llamada, moderación,
  apoyo con código de un uso, avales, passkeys, horarios por zona, alargar, Cafelito, reunión de
  emergencia, cierres automáticos y migración del contenido inicial.
- Web (PWA sin framework) rediseñada para el teléfono: ver **`docs/UX.md`** (principios, antes y después
  por pantalla, accesibilidad medida y decisiones abiertas) y las capturas de `docs/capturas/`.
- **Probado contra un LiveKit real** en local (`livekit-server --dev`) con dos navegadores simulados:
  alta con passkey, abrir, entrar, micro y cámara, silenciar, pausar y devolver el micro, alargar,
  Cafelito, expulsar con veto y cerrar. Falta probarlo en teléfonos de verdad.

## Arquitectura

```
Web estática (web/)          → GitHub Pages, DNS en Cloudflare SIN proxy (evita los bloqueos de LaLiga)
API (api/app.js, Fetch API)  → AWS Lambda + DynamoDB (pendiente de adaptador) · hoy: servidor local de Node
Vídeo                        → LiveKit Cloud (plan gratuito) → LiveKit propio en AWS cuando crezca
```

- `api/app.js` usa `Request`/`Response` estándar y un almacén clave-valor (`get/put/del/list`), así que
  el mismo código vale para Node, Lambda o Cloudflare. `api/store-memory.js` es el almacén de desarrollo.
- `api/horario.js` convierte la hora de la comunidad en instantes reales (cambios de hora incluidos) y
  calcula el fin previsto al abrir. Lógica delicada: cualquier cambio necesita prueba.
- `api/livekit.js` firma los pases (JWT) y llama a la API de salas de LiveKit sin SDK.
- `web/app.js` carga LiveKit y las passkeys solo cuando hacen falta: la portada pesa poco.

### Lo que expone la API pública de una sala
`id`, `nombre`, `lema`, `horario`, `tipo` (`reunion` | `emergencia`), `abierta`, y mientras está abierta:
`modo` (`abierta` | `con_llamada`), `fase` (`reunion` | `cafelito`), `finPrevisto` (ISO) y `motivo`
(solo emergencia). **Nunca** la sesión ni la sal. `GET /api/edificios` incluye además `listado` (las
salas de cada edificio) para que la portada enlace la sala abierta sin más peticiones.

Acciones de moderación nuevas en `POST /api/mod/salas/:id/accion`: `alargar` (`minutos: 15`) y
`abrir_cafelito`. `POST /api/mod/salas/:id/abrir` admite `{ motivo }` para la sala de emergencia.

### Roles
| Rol | Cómo se obtiene | Qué puede |
|---|---|---|
| Administración (`admin`, solo `*`) | `npm run invitacion -- * admin` la primera; después, invitada por otra administración | Todo lo de coordinación en todas las comunidades; crear, editar y ocultar comunidades; nombrar coordinación; desactivar y reactivar cuentas |
| Persona de confianza (`confianza`) | Alias + passkey, invitada por coordinación o administración | Abrir la reunión diaria (no la de emergencia) y moderar dentro: silenciar, pausar micro y cámara, dejar pasar, expulsar, alargar, Cafelito. Solo cierra para todo el mundo si es la única persona con rol en la sala. Cuenta como moderación presente. No crea avales ni códigos de apoyo |
| Público | Apodo (y aval si el edificio es por invitación) | Micro; cámara si el edificio tiene vídeo |
| Apoyo (co-moderación) | Código de un uso que da la moderación para esa sesión | Moderar esa sala mientras dure la sesión, alargar y abrir el Cafelito. No abre ni cierra salas |
| Moderación | Alias + passkey, por invitación | Abrir, moderar y cerrar las salas de su edificio, también la de emergencia; crear avales |
| Coordinación | Igual, con rol de coordinación (la nombra la administración) | Además, en su comunidad: invitar a moderación y a personas de confianza, ver el equipo y quitar esos roles |

### Administración y equipo (`#/admin`)
- `GET/POST /api/admin/edificios` y `POST /api/admin/edificios/:slug` (solo administración): nombre, slug,
  lema, descripción, normas, acceso, vídeo, zona horaria, hora y duración de la reunión diaria, minutos
  de Cafelito, autogestión, orden y ocultar. Al crear una comunidad nacen `<slug>-1` (reunión diaria) y
  `<slug>-emergencia`. Lo creado o editado desde el panel queda marcado (`gestionado`) y `seed()` ya no
  lo sustituye.
- `POST /api/mod/invitaciones/correo` `{ correo, edificio, rol }`: envía un enlace de alta de un uso
  (7 días). Si esa persona ya tiene cuenta, se le añade el rol y se le avisa; la respuesta es la misma.
- `GET /api/mod/personas`: alias, estado y roles (la coordinación, solo los de su comunidad). Nunca correos.
  `POST /api/mod/personas/:id/rol` `{ edificio, rol | null }` y `POST /api/mod/personas/:id/estado`
  `{ estado: "activa" | "inactiva" }` (solo administración).
- `POST /api/mod/invitaciones` (enlace de alta sin correo) sigue existiendo, con las mismas reglas de rol.

### Acceso de quien modera
- **Passkey**, como siempre.
- **Enlace de acceso por correo:** `POST /api/mod/enlace` `{ correo }` responde siempre lo mismo, exista o
  no ese correo. Si existe y la cuenta está activa, envía un enlace de un uso que caduca en 15 minutos
  (`#/acceso/<código>`; se guarda solo el hash del código). Límite: 3 por correo y hora.
  `POST /api/mod/enlace/canjear` inicia sesión y la web ofrece guardar una passkey en ese dispositivo
  (`POST /api/mod/passkey/opciones` y `/verificar`).
- **El correo no se guarda en claro.** Solo `HMAC-SHA256(EMAIL_PEPPER, correo normalizado)` en
  `correo:<hmac>` → id de la cuenta; el límite por hora se guarda igual (`intentos:<hmac>`, con caducidad).
  No cambies `EMAIL_PEPPER` una vez en uso.
- **Módulo de correo** `api/correo.js`: `enviar({ para, asunto, texto, html })`. `CORREO_MODO=ses` usa Amazon
  SES v2 (`@aws-sdk/client-sesv2`, importado solo al enviar; viene en el runtime de Lambda).
  `CORREO_MODO=consola` (por defecto) no envía: imprime el mensaje con su enlace. Remitente en
  `CORREO_REMITENTE`; la dirección de los enlaces, en `WEB_URL` (o el primer `ORIGIN`). Los asuntos son
  discretos ("Tu invitación a Edificios", "Tu enlace de acceso a Edificios").

### Sala autogestionada
- Solo en comunidades con `autogestion: true` y acceso `abierta`. Por defecto: sí en Casa común, Juego y
  drogas y TLP y adicción; no en Mujeres, LGTBI+ y Sexo, amor y drogas. **Hoy solo Casa común es de
  entrada libre**, así que es la única donde se aplica de verdad.
- `POST /api/salas/:id/autogestion` `{ apodo, dispositivo }`: la abre (o entra, si otra persona acaba de
  abrirla). Solo la reunión diaria, solo desde su hora de inicio hasta 15 min después.
- Solo voz (los pases no llevan cámara), micro apagado al entrar, entrada libre, termina con la reunión:
  sin Cafelito y sin alargar. La web muestra las normas y el 024/112 dentro de la sala.
- **Expulsión por voto:** `POST /api/salas/:id/voto` `{ dispositivo, identidad, contra }`. Con 3 votos de
  dispositivos distintos (o la mitad de las personas presentes si son menos de 6, mínimo 2) esa persona
  sale con veto para la sesión. No se puede votar contra moderación ni confianza. Del voto solo queda el
  HMAC por sesión del dispositivo, y se borra al resolverse.
- **Toma de control:** si entra moderación o una persona de confianza, la sala pasa a ser una reunión
  normal (misma sesión, misma gente) y se avisa en pantalla. La cámara sigue apagada para quien ya
  estaba hasta que la moderación la permita.
- La API pública añade a la sala `autogestion: true` (abierta sin moderación) y `autogestionable: true`
  (se puede empezar ahora). El directorio dice "Reunión autogestionada (sin moderación)".

### Aviso de voto en la sala autogestionada
Cuando alguien pide que otra persona salga, el servidor manda a toda la sala un mensaje de datos de
LiveKit (`SendData`, tema `edificios`): «Se ha pedido que <apodo> salga · 1 de 2». No dice quién lo ha
pedido. Cada persona puede tocar «Pedirlo también». La web solo atiende avisos **sin remitente** (los
del servidor): uno con el mismo aspecto enviado por alguien de la sala se ignora.

### Chat de cada comunidad (`#/c/:slug/chat`, `web/chat.js`)
- El chat **no vive en esta API**: es el servicio de Ingobernables de siempre (`../../app`, Cloudflare
  Pages + D1), ahora con una sala por comunidad (`?sala=<slug>`; `general` sigue siendo la de la web
  anterior). Su dirección va en `web/config.js` (`window.EDIFICIOS_CHAT`; vacío = sin chat).
- Seudónimo de 3 a 20 caracteres, **uno para todos los chats** (no se puede suplantar a alguien en otra
  comunidad). Directo por SSE leído con `fetch` (latido del servidor 8 s, corte del cliente a los 20 s).
  Cada envío lleva una clave: reintentar no duplica. Avisar a moderación y «no ver sus mensajes».
- **Moderación por comunidad:** `POST /api/mod/chat/pase` (moderación, coordinación, confianza o
  administración) devuelve un JWT HS256 de 2 h `{typ:"chat-mod", sub, alias, edificios:[slugs]}` firmado
  con `CHAT_SECRET`. El chat lo verifica (cabecera `x-pase`) y deja ocultar mensajes, pausar a alguien
  24 h (solo en ese chat, reversible) y ver los avisos **solo de esas comunidades**. Sin `CHAT_SECRET` el
  endpoint responde 503 y el chat funciona sin moderación desde aquí.
- La sala `general` solo se modera con la clave de emergencia del chat (`MODERACION_CLAVE`).

### Mi gratitud (`#/gratitud`) y muro (`#/c/:slug/gratitud`), `web/gratitud.js`
- **Las listas son las de la web anterior:** misma base de IndexedDB (`ingobernables`), mismo almacén
  (`gratitud`) y mismo registro `{id, fecha, titulo, elementos[], creado, actualizado}`. Cuando esta web
  ocupe el origen de la anterior, las listas aparecen solas. La base se abre **sin cambiar su versión**
  si ya tiene el almacén; si no existe se crea en la versión 2 con los seis almacenes de la web anterior;
  no se toca ningún otro almacén. Comprobado en navegador en tres casos (v2 con datos, v1 sin gratitud,
  una versión futura).
- **PDF** en el propio móvil, equivalente al anterior: pdf-lib + fontkit + PT Serif en `web/vendor`
  (`npm run vendor` los copia de `../../app`). Se cargan solo al pulsar «Descargar PDF».
- **Muro:** desde una lista guardada, «Compartir en el muro de <comunidad>», agradecimiento a
  agradecimiento y con confirmación («lo verá cualquiera que abra el muro…»). API:
  `GET/POST /api/edificios/:slug/muro`, `POST …/muro/:id/reportar`, y para la moderación de esa comunidad
  `GET /api/mod/edificios/:slug/muro` y `POST /api/mod/edificios/:slug/muro/:id` (`ocultar`/`mostrar`).
  Texto de 280 como mucho, caduca a los 30 días, 5 al día por dispositivo (HMAC, no se guarda el
  identificador) y se rechaza lo que parezca un contacto (correo, enlace, 9 cifras seguidas).
  En comunidades por invitación hace falta la llave. Un aviso no oculta nada solo: decide la moderación.

### Qué hay que desplegar del bloque 3 (no se ha desplegado nada)
1. **Cloudflare (proyecto del chat, carpeta `app/`)**, en este orden: aplicar la migración
   `migrations/0002_salas.sql` a la D1 remota; poner los secretos `CHAT_SECRET` (el mismo que en la
   Lambda) y `PLATAFORMA_API` (origen de esta API); volver a desplegar (los secretos de Pages solo
   valen en un despliegue nuevo). Detalle en `../../app/pruebas/LEEME.md`.
2. **AWS:** `CHAT_SECRET` en la Lambda. `scripts/desplegar-aws.mjs` lo lee de `.env.produccion`, o
   conserva el de la Lambda, o genera uno (y avisa de que hay que copiarlo a Cloudflare).
3. **Web:** revisar `window.EDIFICIOS_CHAT` en `web/config.js` (hoy apunta a
   `https://ingobernables-v1.nabookiestranslations.org`) y subir `web/` con `vendor/` incluido.

### Privacidad
- Ni nombres reales, ni IP, ni correos en claro (de quien modera, solo el HMAC de su correo; de quien
  asiste, nada). El identificador del dispositivo es aleatorio y solo se guarda como
  HMAC con una sal distinta en cada sesión, para el veto tras una expulsión. Caduca en 12 h.
- El registro de moderación guarda acción, alias de quien modera y hora (por ejemplo `emergencia:perdida`).
  Nunca datos de quien asiste. Se borra a los 30 días.
- Expulsar pasa la sala a "puerta con llamada", porque borrar los datos del navegador salta el veto.
- En el teléfono de quien asiste solo se guardan su apodo, un identificador aleatorio y si ya vio las
  normas. Sin analítica y sin recursos de terceros.

## Probar en local

```bash
npm install
npm run vendor                 # copia livekit-client y simplewebauthn a web/vendor
cp .env.example .env.local     # y pon un SESSION_SECRET
npm run dev                    # http://localhost:8787
npm run invitacion -- '*' admin   # enlace de alta de la primera cuenta de administración
npm run invitacion             # enlace de alta de coordinación para todos los edificios
npm test
node scripts/contraste.mjs     # contraste AA de la paleta, en oscuro y en claro
```

Para las llamadas hace falta LiveKit. Hay dos opciones:
- **Local:** `livekit-server --dev` (binario de github.com/livekit/livekit/releases). Escucha en
  `ws://localhost:7880` con la clave `devkey` / `secret`, que es lo que usa el servidor local por defecto.
- **LiveKit Cloud:** crea un proyecto (a nombre de la entidad) y pon `LIVEKIT_URL`, `LIVEKIT_API_KEY` y
  `LIVEKIT_API_SECRET` en `.env.local`.

### Modo demostración (solo desarrollo)

```bash
npm run demo                   # igual que DEMO=1 npm run dev
```

Sirve para ver la web sin LiveKit ni passkeys: datos en memoria (no toca `.datos-local.json`), LiveKit
simulado sin audio ni vídeo, la Casa común en reunión con 8 minutos por delante, Mujeres en Cafelito con
dos personas en la puerta y una reunión de emergencia en LGTBI+. `http://localhost:8787/demo/moderar`
entra como coordinación de demostración y `/demo/admin` como administración. El correo va en modo consola
y la web enseña el enlace que llevaría el mensaje (prueba el enlace de acceso con `brisa@ejemplo.org`).
`DEMO_VACIA=1` no abre nada, para ver el estado sin reuniones. `DEMO_AUTOGESTION=1` deja la Casa común a
su hora y sin moderación, para ver la sala autogestionada (`/demo/gente` le añade tres personas).
Todo vive en `scripts/` (`demo.mjs`, `demo/livekit-falso.js`): no forma parte de `web/` ni de `api/`, así
que no puede activarse en producción.

### Variables de entorno del correo
| Variable | Para qué |
|---|---|
| `EMAIL_PEPPER` | Clave del HMAC de los correos (≥ 32 caracteres). Sin ella, invitar por correo y el enlace de acceso responden 503. `scripts/desplegar-aws.mjs` la genera la primera vez y la conserva |
| `CORREO_MODO` | `consola` (por defecto) o `ses` |
| `CORREO_REMITENTE` | Remitente verificado en SES, por ejemplo `Edificios <no-responder@puertas.nabookiestranslations.org>` |
| `WEB_URL` | Dirección de la web para los enlaces de los correos (si falta, el primer `ORIGIN`) |

Para producción falta, y es cosa del dueño: verificar el dominio remitente en SES (DKIM/SPF), sacar la
cuenta de SES del modo de pruebas y poner `CORREO_MODO=ses` y `CORREO_REMITENTE` en `.env.produccion`.
El script de despliegue ya añade el permiso `ses:SendEmail` al rol (no se ha ejecutado).

## Pendiente (siguientes bloques)
1. Probar en teléfonos reales, sobre todo **iPhone con la pantalla bloqueada**, y con lector de pantalla.
2. Adaptador de AWS Lambda y almacén DynamoDB. Despliegue (solo con confirmación).
3. Webhooks de LiveKit (entrada y salida de moderación al instante, en vez de consultar).
4. Gestión de edificios y salas desde el panel (hoy están en `api/seed.js`).
5. Teléfonos de crisis y de adicciones por país (solo verificados), página de privacidad, protocolo de
   moderación.
6. Límite de peticiones por IP en el borde (sin guardar la IP).
7. Avisos push al abrir una reunión de emergencia (hoy: "Copiar aviso para WhatsApp").
8. Decisiones abiertas de UX: ver el final de `docs/UX.md`.
