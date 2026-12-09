// Envío de correo. Una sola interfaz: enviar({ para, asunto, texto, html }).
//
//  - CORREO_MODO=ses      → Amazon SES v2 (producción). El SDK viene en el runtime de Lambda y se importa
//                           solo al enviar, así que en local no hace falta instalarlo.
//  - CORREO_MODO=consola  → no envía nada: imprime el mensaje (por defecto; desarrollo y pruebas).
//
// Privacidad: aquí el correo pasa de largo y no se guarda. La API solo conserva su HMAC.
// Los asuntos son discretos a propósito: otra persona puede ver la bandeja de entrada.

const oculta = (correo) => String(correo).replace(/^(.).*(@.*)$/, "$1***$2");

export function creaCorreo(env, { log = console.log } = {}) {
  const modo = env.CORREO_MODO || "consola";
  const remitente = env.CORREO_REMITENTE || "Edificios <no-responder@localhost>";
  /** En modo consola, los últimos mensajes (solo en memoria) para el modo demostración. */
  const enviados = [];
  let ses = null;

  async function enviar({ para, asunto, texto, html }) {
    if (modo === "ses") {
      const { SESv2Client, SendEmailCommand } = await import("@aws-sdk/client-sesv2");
      ses ??= new SESv2Client({});
      const cuerpo = { Text: { Data: texto, Charset: "UTF-8" } };
      if (html) cuerpo.Html = { Data: html, Charset: "UTF-8" };
      await ses.send(new SendEmailCommand({
        FromEmailAddress: remitente,
        Destination: { ToAddresses: [para] },
        Content: { Simple: { Subject: { Data: asunto, Charset: "UTF-8" }, Body: cuerpo } },
      }));
      return;
    }
    enviados.unshift({ para, asunto, texto, en: new Date().toISOString() });
    enviados.length = Math.min(enviados.length, 20);
    log(`[correo · consola] para ${oculta(para)} · ${asunto}\n${texto}\n`);
  }

  return { enviar, enviados, modo };
}

// ---------- textos ----------
// Sobrios y sin palabras que delaten de qué va el sitio ni en qué comunidad colabora la persona.

export function correoInvitacion(enlace) {
  return {
    asunto: "Tu invitación a Edificios",
    texto: `Hola:

Te han invitado a colaborar en Edificios. Abre este enlace desde tu móvil para crear tu acceso:

${enlace}

Vale una sola vez y caduca en 7 días. No te pediremos tu nombre.
Si no esperabas este mensaje, puedes ignorarlo.`,
  };
}

export function correoNuevoEspacio(enlace) {
  return {
    asunto: "Novedades en tu acceso a Edificios",
    texto: `Hola:

Tu acceso a Edificios tiene ahora un espacio más. Entra como siempre:

${enlace}

Si no esperabas este mensaje, puedes ignorarlo.`,
  };
}

export function correoEnlace(enlace) {
  return {
    asunto: "Tu enlace de acceso a Edificios",
    texto: `Hola:

Has pedido un enlace para entrar en Edificios. Ábrelo en el dispositivo que vayas a usar:

${enlace}

Vale una sola vez y caduca en 15 minutos.
Si no lo has pedido tú, no hagas nada: nadie puede entrar sin este enlace.`,
  };
}
