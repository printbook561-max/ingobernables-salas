# UX/UI de Edificios

Revisión y rediseño aplicados el 2026-12-09. Este documento recoge los principios, las decisiones,
el antes y el después de cada pantalla, cómo se verificó y lo que queda pendiente.

## Para quién

Una persona vulnerable, a menudo con ganas de consumir o en crisis, desde el teléfono, de noche, en
España o Latinoamérica. Y quien modera, también desde el teléfono, que tiene que actuar rápido y sin
equivocarse.

## El modelo (decidido por el dueño)

- **Lo común:** somos adictos y adictas en recuperación de la adicción a las drogas. Cada edificio es
  una comunidad dentro de esa misma recuperación. Hoy son seis: Casa común, Mujeres en recuperación,
  LGTBI+ en recuperación, TLP y adicción, Juego y drogas, Sexo, amor y drogas. Los nombres son propios y
  descriptivos: no usan ni sugieren el nombre de ninguna hermandad existente.
- **Una puerta por comunidad:** cada comunidad tiene una reunión diaria a las **16:00 en su hora**
  (campo `tz`; hoy todas `Europe/Madrid`), de 2 horas. El modelo de datos sigue admitiendo varias salas
  y horarios por edificio.
- **Cafelito:** al acercarse el final, la moderación puede abrir el Cafelito: misma sala, misma sesión,
  misma gente, charla informal. 60 min, alargable de 15 en 15 hasta 120.
- **Reunión de emergencia:** la moderación o la coordinación de una comunidad puede abrirla a cualquier
  hora, con un motivo de una lista cerrada. 60 min, alargable hasta 3 h.
- **Enlace fijo por comunidad:** `#/c/:slug` (lo que se comparte por WhatsApp). `#/e/:slug` sigue valiendo.
- **Cierre sin tareas programadas:** una sala se cierra sola a los 10 min de pasar su fin previsto, o a
  los 5 min de quedarse sin moderación.
- **Roles (bloque 2):** administración de la plataforma, coordinación, moderación y **persona de
  confianza** (abre la reunión diaria y modera dentro; no abre emergencias).
- **Sala autogestionada (bloque 2, cambia la regla anterior):** antes solo había sala con moderación
  dentro. Ahora, donde la comunidad lo permite y la entrada es libre, si a la hora no ha llegado nadie
  con rol, quien llegue puede empezar la reunión sin moderación: solo voz, normas y 024/112 a la vista,
  expulsión por voto del grupo y, si llega la moderación, toma el control.

## Principios

1. **Llegar a una sala abierta en un toque.** La portada enlaza directamente la sala abierta. Quien
   vuelve y ya tiene apodo entra con dos toques.
2. **No prometer nada falso.** Solo se ve abierto lo que la API dice que está abierto, con moderación
   dentro. El horario se presenta como "próxima reunión", y si es la hora y no ha abierto se dice.
3. **Las ganas de consumir no son una crisis suicida.** Para las ganas hay una pauta ("Tengo ganas
   ahora"). El 024 y el 112 están siempre arriba, en el HTML estático. No hay ningún número nuevo.
4. **Nada que agobie.** Sin cuentas atrás: se dice a qué hora termina. La espera en la puerta no cambia
   de texto. Los avisos son pocos, pequeños y se muestran una vez.
5. **Lo que hace la moderación se cuenta con cuidado.** "La moderación ha pausado tu micro por ahora.
   Puedes seguir aquí, escuchando." Sin culpa y con una salida.
6. **Moderar con el pulgar.** Lo urgente (quién está en la puerta, confirmar, final de la sesión) vive
   en el muelle inferior. Lo destructivo siempre pide confirmación, en el mismo sitio.
7. **Accesibilidad AA** comprobada, en claro y en oscuro.
8. **Ligera.** La portada ya no descarga LiveKit (655 KB): se carga al ir a entrar.

## Lenguaje

- "Adictos y adictas en recuperación" como autoidentificación de la comunidad (decisión del dueño).
- Desdoblamiento corto o formas neutras ("alguien de moderación", "quienes asisten"). Sin "@" ni "x".
- Sin "limpio/sucio", sin recaída como fracaso, sin alarmismo. "En pausa" en lugar de "bloqueado";
  "Ahora no" en lugar de "No admitir"; "ha terminado tu participación en esta sesión" al expulsar.
- "Teléfono" (no "móvil" ni "celular"), tuteo neutro.
- El título de la pestaña sigue siendo discreto ("Edificios · Salas de apoyo entre iguales").

## Antes y después, por pantalla

Capturas en `docs/capturas/` (390 px oscuro y 320 px claro; `real-livekit-*` son contra LiveKit real).

### Barra de ayuda urgente
- **Antes:** una fila que se partía en dos y ocupaba 88 px; solo el número era pulsable.
- **Después:** dos enlaces en una fila de 48 px ("¿Piensas en hacerte daño? 024 (España)" y
  "Emergencias 112"), cada grupo entero es la diana. Sigue en el HTML estático y fija arriba.

### Portada (`portada-*`, `vacia-portada-*`)
- **Antes:** lista de edificios con un contador ("2 salas abiertas"); para entrar había que abrir el
  edificio y buscar la sala. Título genérico.
- **Después:** título "Recuperarnos en compañía" y una línea que dice qué es. Sección **Abierto ahora**
  con una tarjeta por sala abierta que lleva directa a entrar: primero la reunión de emergencia (cálida,
  en ámbar, con su motivo y una línea discreta sobre el 024/112), luego reuniones, luego Cafelitos.
  Debajo, las demás comunidades con su próxima reunión. Si no hay nada abierto: se dice, se da la hora
  de la próxima y se muestra la pauta "Tengo ganas ahora". Se actualiza sola cada 30 s sin mover el
  foco, y solo anuncia lo que acaba de abrir. Escala a seis comunidades y más (tarjetas compactas; dos
  columnas desde 600 px).

### La puerta de la comunidad, `#/c/:slug` (`comunidad-*`)
- **Antes:** página de edificio con la lista de todas sus salas, casi todas cerradas.
- **Después:** un solo estado grande: "Reunión en curso · Puedes entrar ahora: hasta las 18:00",
  "Cafelito abierto · Pásate" con una línea que explica qué es, o "La próxima reunión es hoy a las
  16:00". Si quien mira está en otra zona: "hoy a las 16:00 de Madrid, que para ti son las 09:00".
  Sin reunión: lo abierto en otras comunidades y la pauta. Nunca listas de salas cerradas.
  Botón para compartir el enlace fijo.

### Entrar (`entrar-*`)
- **Antes:** normas siempre desplegadas, errores solo en un aviso flotante, botón "Entrar" para todo.
- **Después:** estado de la sala arriba (fase y hora de fin), apodo con ayuda corta, normas visibles la
  primera vez y plegadas después, una sola casilla (edad y normas), errores junto al botón. El botón
  dice lo que va a pasar: "Entrar a la sala", "Llamar a la puerta" o "Pasar al Cafelito". Si la sala
  no está abierta: próxima reunión, enlace a lo abierto y la pauta; la página avisa cuando abre.

### La espera en la puerta (`puerta-*`)
- **Antes:** "Estás en la puerta" dentro de una región viva, sin nada más.
- **Después:** "Has llamado a la puerta. Alguien de moderación te abre en cuanto pueda", un círculo que
  respira despacio (se detiene con "reducir movimiento") y un texto que no cambia; solo a los 2 minutos
  añade, una vez, que a veces tarda. "Dejar de esperar" en lugar de "Irme".

### La sala (`sala-*`, `real-livekit-*`)
- **Antes:** botones de texto del mismo peso, estado del micro solo en el nombre, sin iconos, avisos
  genéricos ("La moderación ha cambiado lo que puedes compartir").
- **Después:** cabecera y pie de la web ocultos para dar sitio al mosaico; baldosas con inicial, nombre,
  rol e icono de micro (con texto para lectores de pantalla); quien habla lleva marco más grueso.
  Muelle fijo abajo con controles de 64 px que dicen su estado con palabra, icono y forma: "Micro
  abierto" (relleno), "Micro apagado", "Micro en pausa" (borde discontinuo). "Salir" separado a la
  derecha. Avisos de moderación concretos y cuidadosos, que se quedan hasta pulsar "Entendido".
  Fase y hora de fin en la cabecera; al abrirse el Cafelito se muestra su norma: "No se piden ni se dan
  contactos en la sala". Recordatorio pequeño de no bloquear la pantalla, y se pide al navegador que la
  mantenga encendida (también al volver a la pestaña). En salas solo de voz no aparece la cámara.

### Panel de moderación en la sala (`mod-sala-*`, `mod-panel-*`, `mod-confirma-*`, `mod-fin-*`)
- **Antes:** una lista de botones pequeños por persona, todos iguales; la confirmación de expulsar se
  perdía a los 4 s porque el panel se repintaba entero; quien esperaba en la puerta quedaba abajo.
- **Después:**
  - **Muelle:** quien está en la puerta aparece encima de los controles con "Dejar pasar" y "Ahora no";
    llega con vibración y un anuncio único. Un botón "Moderar" con contador lleva al panel.
  - **Jerarquía por persona:** estado en etiquetas, "Silenciar" como acción rápida y "Más" para pausar
    micro o cámara, apagar la cámara y expulsar (separado y en color de peligro).
  - **Confirmación** para expulsar, cerrar la sala y abrir el Cafelito, siempre en el muelle, con el
    foco en "Cancelar". Salir de la sala siendo moderación avisa de que se cerrará en 5 minutos.
  - **La sesión:** hora de fin, "Alargar 15 min" y "Abrir el Cafelito" (o "Cerrar"). A falta de 10
    minutos el aviso sube al muelle. En el Cafelito, recordatorio de leer su norma.
  - **Emergencia:** "Copiar aviso para WhatsApp" con el motivo y el enlace fijo.
  - El panel solo se repinta si algo cambia y conserva el foco; cada acción confirma con un aviso breve.

### Moderación: entrar, alta, invitar (`mod-entrar-*`, `alta-*`, `mod-lista-*`, `mod-emergencia-*`)
- **Antes:** errores en aviso flotante, invitaciones como texto corrido, lista plana de salas.
- **Después:** botón ancho con estado de espera, errores junto al botón, aviso si el navegador no admite
  passkeys. El alta explica sus dos pasos. La lista muestra por comunidad la reunión diaria con su
  estado y horario, y "Abrir una reunión de emergencia" con cuatro motivos a elegir (sin texto libre).
  Las invitaciones salen en una caja con el enlace, "Copiar enlace" y una línea de para quién es.

### Sala autogestionada (`auto-*`, `real-livekit-autogestion-*`)
- **Se dice siempre igual:** "Reunión autogestionada (sin moderación)", en la portada, en la puerta de la
  comunidad, al entrar y dentro. Nadie entra sin saberlo.
- **Portada:** cuando es la hora y no hay moderación, la comunidad sube a "Abierto ahora" con una tarjeta
  neutra (no verde: todavía no está abierta) y el botón "Ver cómo".
- **Antes de empezar:** cuatro frases cortas (solo voz, nos cuidamos entre todos, el grupo puede pedir que
  alguien salga, si llega la moderación se hace cargo), las normas desplegadas y el botón "Empezar la
  reunión sin moderación".
- **Dentro:** un bloque fijo con el aviso, las normas plegadas y el recordatorio del 024/112 (la barra de
  ayuda sigue arriba). No hay botón de cámara.
- **Pedir que alguien salga:** un solo botón, fuera de los recuadros de las personas para que no se toque
  sin querer. Se elige a quién y la pantalla dice cuántas peticiones hacen falta y cuántas van. No se
  muestra quién lo ha pedido. Quien sale lee "El grupo ha pedido que salgas de esta reunión. Puedes
  volver en la próxima."
- **Toma de control:** un aviso, una vez ("Ha llegado la moderación. A partir de ahora modera la
  reunión."), desaparece el bloque de autogestión y vuelve el botón de cámara.

### Acceso por correo (`mod-entrar-*`, `mod-enlace-*`, `acceso-*`)
- La passkey sigue siendo lo primero. Debajo, plegado: "No tengo aquí mi passkey" → correo → "Enviarme un
  enlace de acceso". La respuesta es siempre la misma frase, exista o no el correo.
- Al abrir el enlace: "Ya estás dentro" y una sola pregunta, "¿Guardar una passkey en este dispositivo?",
  con "Ahora no". El código desaparece de la barra de direcciones.
- En el alta se explica en una línea que el correo no se guarda.

### Administración y equipo, `#/admin` (`admin-*`, `equipo-*`)
- Una sola pantalla, pensada para el móvil, con tres bloques: **Invitar por correo** (correo, rol,
  comunidad), **Equipo** (alias y roles; nunca correos) y, solo para administración, **Comunidades**.
- La coordinación ve la misma pantalla recortada a su comunidad ("Equipo de mi comunidad").
- Cada persona y cada comunidad se despliegan en su sitio; al guardar no se cierra lo que estaba abierto.
- Quitar un rol y desactivar una cuenta piden un segundo toque en el mismo botón.
- "No tengo su correo" crea un enlace de alta para copiar, con el aviso de que esa persona no podrá pedir
  enlaces de acceso.
- En la lista de moderación cada comunidad dice con qué rol estás. La persona de confianza no ve la
  reunión de emergencia.

### Bloque 3: chat, gratitud y muro (`chat-*`, `gratitud-*`, `muro-*`, `comunidad-pestanas-*`, `auto-aviso-voto-*`)
- **Tres pestañas en la puerta de cada comunidad:** Reunión, Chat y Gratitud. Enlaces normales, con
  `aria-current`; el chat y la gratitud son archivos aparte que se cargan al entrar.
- **Chat:** antes de entrar se ven las normas abiertas (sin contactos, sin datos personales, respeto,
  024/112 y «puede que nadie lo esté leyendo ahora»). Dentro: estado del directo en texto, caja de
  escribir pegada abajo, y en cada mensaje ajeno «···» con avisar a moderación (con motivo) y «no ver
  sus mensajes» (solo en ese móvil). Los mensajes nuevos se anuncian una vez al lector de pantalla.
- **Quien modera** ve un recuadro discreto «Moderas este chat», la cola de avisos, y en «···» ocultar o
  pausar 24 h. «Pausar» y «devolver la palabra», no «silenciar» ni «banear».
- **Mi gratitud:** tres huecos para empezar (hasta 30), guardar, PDF y borrar con dos toques. Dice dónde
  se guarda («solo en este móvil») y qué pasa si se borran los datos del navegador.
- **Compartir en el muro** es siempre un paso aparte, de uno en uno, con una confirmación que dice quién
  lo verá, cuánto tiempo y con qué nombre.
- **Aviso de voto:** «Se ha pedido que Río salga · 1 de 2», con «Entendido» y «Pedirlo también». A quien
  se refiere le llega «Se ha pedido que salgas de la reunión».
- Medido a 320 y 390 px, claro y oscuro: sin desbordes y sin dianas menores de 44 px.

## Accesibilidad: qué se comprobó

- **Contraste:** `node scripts/contraste.mjs` calcula los 30 pares de color usados, en oscuro y en claro.
  Todos cumplen. Los más justos: texto secundario 6,41:1 y enlaces 5,53:1 (claro); bordes de campos
  3,99:1 (mínimo 3). En oscuro el mínimo de texto es 7,16:1.
- **Dianas:** revisión automática de todos los enlaces, botones y campos a 390 y 320 px en todas las
  pantallas: ninguna por debajo de 44 px. Controles de la sala, 64 px.
- **Sin desbordamiento horizontal** a 320 px en ninguna pantalla.
- **Foco:** contorno de 3 px; al cambiar de pantalla el foco va al título; los repintados lo conservan.
- **Regiones vivas:** nada cambia cada segundo. Solo se anuncian cambios (abre una reunión, llega
  alguien a la puerta, una acción de moderación).
- **Estados sin depender del color:** palabra, icono y forma.
- **Movimiento:** la animación de la puerta respeta `prefers-reduced-motion`.
- **Sin JavaScript:** se ven la ayuda urgente, la pauta y una explicación.

## Cómo se verificó

- `npm test`: 21 pruebas en verde (12 originales y 9 nuevas).
- Capturas con el Chromium ya instalado, a 390×844 y 320×568, claro y oscuro, en modo demostración.
- **Contra LiveKit real** (`livekit-server --dev`), con dos pestañas y dispositivos simulados: alta con
  passkey, abrir sala, entrar, micro y cámara, silenciar, pausar y devolver el micro, alargar, abrir el
  Cafelito, expulsar con veto y cerrar. Todo correcto. Esa prueba destapó un fallo (el aviso de
  "te han silenciado" no salía) que quedó corregido.

## Modo demostración

`npm run demo` (o `DEMO=1` en el servidor local) abre la Casa común en reunión con 8 minutos por
delante, Mujeres en Cafelito con dos personas en la puerta y una reunión de emergencia en LGTBI+.
LiveKit está simulado (sin audio ni vídeo) y `/demo/moderar` entra como moderación sin passkey.
`DEMO_VACIA=1` no abre nada. `DEMO_AUTOGESTION=1` deja la Casa común a su hora y sin moderación;
`/demo/admin` entra como administración; el correo se muestra en pantalla en vez de enviarse. Vive en `scripts/`, usa datos en memoria y no forma parte de la web ni de
la API.

## Decisiones que necesitan al dueño

1. **Normas y edad recordadas.** Quien ya aceptó las normas de una comunidad en ese teléfono las ve
   plegadas y con la casilla marcada. Ahorra un toque; a cambio, en un teléfono compartido otra persona
   entraría sin leerlas.
2. **Tope al alargar la reunión.** Puse 60 minutos de máximo sobre la hora de fin (no estaba
   especificado). El Cafelito y la emergencia siguen los topes pedidos.
3. **Abrir el Cafelito antes de tiempo.** La API lo permite en cualquier momento de la reunión; la web
   lo destaca a falta de 10 minutos y siempre pide confirmación.
4. **Acceso de "Juego y drogas".** Lo dejé con llamada en la puerta, como las demás comunidades
   específicas.
5. **Nombres de las reuniones nuevas:** "Suelo firme" (Juego y drogas) y "Vínculos" (Sexo, amor y
   drogas), y el título de la portada, "Recuperarnos en compañía".
6. **Marca.** La cabecera sigue diciendo "Edificios". Si el nombre público va a ser otro, se cambia en
   `index.html` y en el manifiesto.
7. **Enlace "Moderación"** en la cabecera pública: lo he dejado, discreto. Se puede quitar y usar solo
   la dirección `#/mod`.

### Del bloque 2
8. **La autogestión hoy solo se aplica en Casa común.** Juego y drogas y TLP y adicción la tienen
   permitida, pero son de llamada en la puerta, y ahí no se aplica. Para que valga en ellas habría que
   pasarlas a entrada libre (se cambia en `#/admin`).
9. **Reunión de dos personas sin moderación:** con dos no se puede expulsar a nadie (hacen falta 2 votos y
   nadie vota contra sí). Con tres bastan 2. Es lo pedido; conviene saberlo.
10. **Aviso anónimo de voto (hecho en el bloque 3).** Al pedir una expulsión, toda la sala ve «Se ha pedido que
    X salga · 1 de 2», sin decir quién lo pide, y puede sumarse con un toque. La persona señalada también lo ve.
11. **Tras la toma de control, la cámara sigue apagada** para quien ya estaba, hasta que la moderación se
    la permita persona a persona. Alternativa: abrirla a todo el mundo al llegar la moderación.
12. **Desactivar cuentas es solo de administración.** La coordinación quita roles de su comunidad, pero no
    desactiva.
13. **Correo en producción:** verificar el dominio remitente en SES y salir del modo de pruebas; decidir
    el remitente (`CORREO_REMITENTE`). Sin `EMAIL_PEPPER` el correo queda desactivado.
14. **Invitar a quien ya tiene cuenta** le añade el rol sin que tenga que aceptarlo (recibe un aviso).
15. **Editar una comunidad del contenido inicial** desde el panel hace que deje de actualizarse con
    `api/seed.js`: desde entonces manda el panel.

### Del bloque 3
16. **Seudónimo único para todos los chats.** Ventaja: nadie se hace pasar por otra persona en otra
    comunidad y quien ya tenía seudónimo lo conserva. Coste: un nombre en uso no está libre en ninguna.
17. **La sala `general` del chat** solo se modera con la clave de emergencia; el pase vale para comunidades.
18. **Pausar a alguien en el chat** dura 24 h, es por comunidad y se puede deshacer. Límite conocido: quien
    sale y entra con otro seudónimo vuelve a poder escribir (no guardamos nada que lo impida).
19. **Los avisos no ocultan nada solos**, ni en el chat ni en el muro: decide una persona.
20. **El muro rechaza lo que parece un contacto** (correo, enlace, 9 cifras seguidas). Puede rechazar
    alguna frase inocente con números largos.
21. **El muro lo lee cualquiera** en comunidades abiertas (sin seudónimo ni entrada); en las de invitación
    hace falta la llave. Las comunidades ocultas no tienen chat ni muro visibles.
22. **El PDF de gratitud sigue diciendo «Ingobernables»** y lleva su marca, igual que el anterior.
23. **«Mi gratitud» se enlaza desde la portada** («Para ti»), no desde cada comunidad.
24. **Dirección del chat:** `web/config.js` apunta a `ingobernables-v1…`; si el chat se queda en otro
    dominio, hay que cambiarla y añadir el origen de la web a la lista de CORS del chat.

## Pendiente

- **Teléfonos por país** (crisis y adicciones): solo tras verificar cada número en su fuente oficial.
  Marcado como pendiente en `web/index.html`. Hoy solo están el 024 y el 112.
- **iPhone real con la pantalla bloqueada:** el recordatorio está, pero el comportamiento no se ha
  podido probar en un dispositivo.
- **Lector de pantalla real** (VoiceOver, TalkBack): la semántica está revisada, falta una pasada.
- **Avisos push** cuando se abre una reunión de emergencia: hoy se difunde copiando el aviso.
- **Ver y revocar las passkeys** de una cuenta, y borrar una cuenta del todo (hoy se desactiva).
- **Invitaciones pendientes:** no hay lista ni forma de anularlas; caducan solas a los 7 días.
- **Borrar una comunidad** (hoy se oculta) y gestionar más de una sala diaria desde el panel.
- **Límite por IP** al pedir enlaces de acceso: el límite es por correo; la API no ve ni guarda IP.
- **Página de privacidad y protocolo de moderación** enlazados desde el pie.
- **Política de seguridad de contenido (CSP):** sin probar con LiveKit en producción.
- **Texto de las normas** al cambiar de fase: el Cafelito muestra su norma; las de cada comunidad viven
  en `api/seed.js`.
