const { db } = require('../config/database');
const { createNotificationForMany } = require('../utils/notifications');

/**
 * Hilo de mensajes de una solicitud de servicio. Un solo hilo por
 * solicitud, visible para las tres partes involucradas: el cliente dueño,
 * el técnico asignado (si ya hay uno) y cualquier administrador — así
 * queda trazabilidad de lo que se acuerda entre cliente/técnico/admin
 * sobre esa solicitud en particular.
 */

async function getAuthorizedRequest(requestId, user) {
    const request = await db.prepare('SELECT id, client_id, technician_id FROM service_requests WHERE id = ?').get(requestId);
    if (!request) return null;

    const isClient = request.client_id === user.id;
    const isAssignedTechnician = request.technician_id === user.id;
    const isAdmin = user.role === 'admin';

    if (!isClient && !isAssignedTechnician && !isAdmin) return undefined; // existe pero no autorizado
    return request;
}

exports.getThread = async (req, res) => {
    try {
        const request = await getAuthorizedRequest(req.params.id, req.user);
        if (request === null) return res.status(404).json({ success: false, message: 'Request not found' });
        if (request === undefined) return res.status(403).json({ success: false, message: 'Forbidden' });

        const messages = await db.prepare(`
            SELECT m.*, u.name as sender_name
            FROM messages m
            JOIN users u ON m.sender_id = u.id
            WHERE m.service_request_id = ?
            ORDER BY m.created_at ASC
        `).all(req.params.id);

        res.json({ success: true, data: messages });
    } catch (error) {
        console.error('[messages.getThread] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

exports.send = async (req, res) => {
    try {
        const { body } = req.body;
        if (!body || !body.trim()) {
            return res.status(400).json({ success: false, message: 'El mensaje no puede estar vacío' });
        }

        const request = await getAuthorizedRequest(req.params.id, req.user);
        if (request === null) return res.status(404).json({ success: false, message: 'Request not found' });
        if (request === undefined) return res.status(403).json({ success: false, message: 'Forbidden' });

        await db.prepare(`
            INSERT INTO messages (service_request_id, sender_id, sender_role, body)
            VALUES (?, ?, ?, ?)
        `).run(req.params.id, req.user.id, req.user.role, body.trim());

        // Notifica a las otras partes del hilo (nunca al propio remitente):
        // al cliente, al técnico asignado (si ya hay uno) y a todos los
        // administradores, para que admin/técnico/cliente se mantengan al
        // tanto de lo que se va acordando sobre esta solicitud.
        const recipientIds = [];
        if (request.client_id !== req.user.id) recipientIds.push(request.client_id);
        if (request.technician_id && request.technician_id !== req.user.id) recipientIds.push(request.technician_id);

        if (recipientIds.length) {
            await createNotificationForMany(recipientIds, {
                type: 'new_message',
                title: 'Nuevo mensaje',
                message: `Tienes un nuevo mensaje sobre la solicitud #${req.params.id}: "${body.trim().slice(0, 140)}"`,
                related_request_id: req.params.id,
            });
        }

        if (req.user.role !== 'admin') {
            const admins = await db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
            await createNotificationForMany(admins.map((a) => a.id), {
                type: 'new_message',
                title: 'Nuevo mensaje (seguimiento)',
                message: `Nuevo mensaje de seguimiento en la solicitud #${req.params.id}.`,
                related_request_id: req.params.id,
            });
        }

        res.status(201).json({ success: true, message: 'Message sent' });
    } catch (error) {
        console.error('[messages.send] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};
