/**
 * @module server/utils/notifications
 * @description Crea notificaciones internas (tabla `notifications`) y,
 * best-effort, intenta además enviarlas por correo (ver utils/email.js).
 *
 * El frontend hace polling periódico sobre GET /api/notifications para
 * mostrarlas "en tiempo real" (cada ~8s) — no son WebSockets ni Server-Sent
 * Events porque el backend corre como función serverless en Vercel, que no
 * sostiene conexiones abiertas entre request y request.
 */

const { db } = require('../config/database');
const { sendEmail } = require('./email');

/**
 * @param {Object} params
 * @param {number} params.user_id - Destinatario de la notificación.
 * @param {string} params.type - Tipo corto, p. ej. 'request_accepted', 'new_message', 'payment_received'.
 * @param {string} params.title - Título corto.
 * @param {string} params.message - Cuerpo de la notificación.
 * @param {number} [params.related_request_id] - Solicitud de servicio relacionada, si aplica.
 * @returns {Promise<void>}
 */
async function createNotification({ user_id, type, title, message, related_request_id }) {
    await db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_request_id)
        VALUES (?, ?, ?, ?, ?)
    `).run(user_id, type, title, message, related_request_id);

    // El correo es un extra best-effort: si falla (o no hay proveedor
    // configurado, el caso por defecto) la notificación ya quedó guardada y
    // visible dentro de la app, así que nunca se propaga el error hacia
    // arriba ni se bloquea la operación que disparó la notificación
    // (aceptar un servicio, pagar, enviar un mensaje, etc.).
    try {
        const user = await db.prepare('SELECT email, name FROM users WHERE id = ?').get(user_id);
        if (user && user.email) {
            await sendEmail({
                to: user.email,
                subject: `H&M Servicios: ${title}`,
                html: `
                    <p>Hola ${user.name || ''},</p>
                    <p>${message}</p>
                    <p style="color:#888;font-size:12px">Este es un mensaje automático de H&M Servicios.</p>
                `,
            });
        }
    } catch (error) {
        console.error('[notifications] Error enviando correo de notificación:', error.message);
    }
}

/**
 * Crea la misma notificación para varios usuarios a la vez (p. ej. avisar a
 * todos los administradores). Omite silenciosamente cualquier user_id nulo
 * o repetido.
 *
 * @param {number[]} userIds
 * @param {Omit<Parameters<typeof createNotification>[0], 'user_id'>} notif
 */
async function createNotificationForMany(userIds, notif) {
    const uniqueIds = [...new Set(userIds.filter(Boolean))];
    await Promise.all(uniqueIds.map((user_id) => createNotification({ ...notif, user_id })));
}

module.exports = { createNotification, createNotificationForMany };
