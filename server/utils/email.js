/**
 * @module server/utils/email
 * @description Envío de correo real, opcional, vía la API HTTP de Resend
 * (https://resend.com) usando `fetch` nativo de Node — sin agregar ninguna
 * dependencia nueva al proyecto.
 *
 * Mientras no exista RESEND_API_KEY en las variables de entorno, sendEmail
 * simplemente no hace nada (devuelve { sent: false }); esto NO es un error:
 * es el modo "solo notificaciones dentro de la app", que es lo que corre
 * por defecto. Para activar el correo real:
 *   1. Crear una cuenta gratis en https://resend.com (nivel gratis: 3000
 *      correos/mes).
 *   2. Generar una API key en el dashboard de Resend.
 *   3. En Vercel: Project Settings → Environment Variables → agregar
 *      RESEND_API_KEY (y opcionalmente EMAIL_FROM con un remitente propio
 *      verificado en Resend). En local: agregarlas al archivo .env.
 * No hace falta tocar ni redeployar código para activarlo: solo variables
 * de entorno.
 */

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || 'H&M Servicios <onboarding@resend.dev>';

/**
 * Envía un correo si hay un proveedor configurado. Nunca lanza: cualquier
 * error de red o de la API se registra en consola y se devuelve
 * { sent: false }, para que el llamador (siempre una notificación "best
 * effort") nunca vea interrumpida su operación principal por un fallo de
 * correo.
 *
 * @param {{to: string, subject: string, html: string}} params
 * @returns {Promise<{sent: boolean, reason?: string}>}
 */
async function sendEmail({ to, subject, html }) {
    if (!RESEND_API_KEY) {
        return { sent: false, reason: 'no_provider' };
    }
    if (!to) {
        return { sent: false, reason: 'no_recipient' };
    }

    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${RESEND_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ from: EMAIL_FROM, to, subject, html }),
        });

        if (!response.ok) {
            const body = await response.text().catch(() => '');
            console.error('[email] Resend respondió con error:', response.status, body);
            return { sent: false, reason: 'provider_error' };
        }

        return { sent: true };
    } catch (error) {
        console.error('[email] Error enviando correo:', error.message);
        return { sent: false, reason: 'network_error' };
    }
}

module.exports = { sendEmail };
