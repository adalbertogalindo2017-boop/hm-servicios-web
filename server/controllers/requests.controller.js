const { db } = require('../config/database');
const { createNotification, createNotificationForMany } = require('../utils/notifications');

exports.create = async (req, res) => {
    try {
        const { technician_id, service_id, description, scheduled_date, client_latitude, client_longitude, client_address } = req.body;

        // El precio acordado se fija al precio base del servicio en el
        // momento de crear la solicitud, porque esta app no tiene un flujo
        // de cotización/negociación entre cliente y técnico. Sin esto,
        // agreed_price quedaba NULL hasta que alguien lo enviara en un
        // PUT /requests/:id/status (algo que ni app.js ni dashboard.js
        // hacen nunca), así que el cobro final en el panel del cliente
        // siempre mostraba "$0 COP".
        const service = await db.prepare('SELECT base_price, name FROM services WHERE id = ?').get(service_id);
        if (!service) {
            return res.status(400).json({ success: false, message: 'Invalid service_id' });
        }

        const result = await db.prepare(`
            INSERT INTO service_requests
            (client_id, technician_id, service_id, description, scheduled_date, client_latitude, client_longitude, client_address, agreed_price)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(req.user.id, technician_id, service_id, description, scheduled_date, client_latitude, client_longitude, client_address, service.base_price);

        // Si el cliente eligió un técnico directamente, se le notifica de
        // una vez; si no, la solicitud queda visible para todos los
        // técnicos disponibles (ver getMyRequests) y no hay a quién avisar
        // todavía. A los administradores se les avisa siempre, para que
        // tengan trazabilidad de toda solicitud nueva sin tener que entrar
        // a buscarla.
        if (technician_id) {
            await createNotification({
                user_id: technician_id,
                type: 'new_request',
                title: 'Nueva solicitud de servicio',
                message: `Tienes una nueva solicitud de "${service.name}".`,
                related_request_id: result.lastInsertRowid,
            });
        }
        const admins = await db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
        await createNotificationForMany(admins.map((a) => a.id), {
            type: 'new_request',
            title: 'Nueva solicitud creada',
            message: `Se creó una nueva solicitud de "${service.name}" (#${result.lastInsertRowid}).`,
            related_request_id: result.lastInsertRowid,
        });

        res.status(201).json({ success: true, data: { id: result.lastInsertRowid } });
    } catch (error) {
        console.error('[requests.create] Error creando solicitud:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

exports.getMyRequests = async (req, res) => {
    try {
        let query = `
            SELECT sr.*, s.name as service_name, s.icon,
                   u1.name as client_name, u2.name as technician_name
            FROM service_requests sr
            JOIN services s ON sr.service_id = s.id
            JOIN users u1 ON sr.client_id = u1.id
            LEFT JOIN users u2 ON sr.technician_id = u2.id
        `;
        if (req.user.role === 'client') {
            query += ' WHERE sr.client_id = ?';
        } else if (req.user.role === 'technician') {
            // Incluye tanto las solicitudes ya asignadas a este técnico como
            // las pendientes sin asignar (creadas desde el flujo "solicitar
            // servicio" sin elegir técnico de antemano), para que cualquier
            // técnico disponible pueda verlas y aceptarlas. Antes solo se
            // mostraban las ya asignadas, así que una solicitud sin técnico
            // nunca llegaba a aparecer en el panel de ningún técnico.
            query += ' WHERE sr.technician_id = ? OR (sr.technician_id IS NULL AND sr.status = \'pending\')';
        } else {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        const requests = await db.prepare(query).all(req.user.id);
        res.json({ success: true, data: requests });
    } catch (error) {
        console.error('[requests.getMyRequests] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

exports.getById = async (req, res) => {
    try {
        const request = await db.prepare(`
            SELECT sr.*, s.name as service_name, u.name as technician_name, u.phone as technician_phone
            FROM service_requests sr
            JOIN services s ON sr.service_id = s.id
            LEFT JOIN users u ON sr.technician_id = u.id
            WHERE sr.id = ? AND (sr.client_id = ? OR sr.technician_id = ? OR ? = 'admin')
        `).get(req.params.id, req.user.id, req.user.id, req.user.role);

        if (!request) return res.status(404).json({ success: false, message: 'Not found or unauthorized' });
        res.json({ success: true, data: request });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

exports.updateStatus = async (req, res) => {
    try {
        const { status, agreed_price } = req.body;
        // Verify ownership/role here in a real app
        let updateQuery = 'UPDATE service_requests SET status = ?';
        const params = [status];

        if (agreed_price) {
            updateQuery += ', agreed_price = ?';
            params.push(agreed_price);
        }

        // Un técnico que acepta una solicitud todavía sin asignar (el caso
        // normal cuando el cliente pidió el servicio sin elegir técnico de
        // antemano) queda asignado en ese mismo paso.
        if (status === 'accepted' && req.user.role === 'technician') {
            updateQuery += ', technician_id = ?';
            params.push(req.user.id);
        }

        // Un técnico que rechaza una solicitud la libera (vuelve a quedar
        // sin asignar) para que otro técnico disponible pueda tomarla, en
        // vez de dejarla "atascada" asignada a alguien que ya dijo que no.
        if (status === 'pending' && req.user.role === 'technician') {
            updateQuery += ', technician_id = NULL';
        }

        if (status === 'completed') {
            updateQuery += ", completed_date = datetime('now')";
        }

        // Autoriza el cambio si la solicitud ya le pertenece (como cliente o
        // como técnico asignado) o si está pendiente y sin técnico asignado
        // todavía — ese es el caso de un técnico tomando una solicitud
        // abierta por primera vez, que antes nunca pasaba esta condición
        // (ni technician_id ni client_id coinciden con nadie) y siempre
        // devolvía 404 aunque la solicitud fuera legítima.
        updateQuery += ` WHERE id = ? AND (
            technician_id = ? OR client_id = ? OR (technician_id IS NULL AND status = 'pending')
        )`;
        params.push(req.params.id, req.user.id, req.user.id);

        const result = await db.prepare(updateQuery).run(...params);
        if (result.changes === 0) return res.status(404).json({ success: false, message: 'Not found or unauthorized' });

        await notifyStatusChange(req.params.id, status, req.user);

        res.json({ success: true, message: 'Status updated' });
    } catch (error) {
        console.error('[requests.updateStatus] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

// Avisa a quien corresponda tras un cambio de estado. Se consulta la fila
// ya actualizada (no los valores que llegaron en el body) porque en
// 'accepted' el propio UPDATE es quien asigna technician_id — antes de eso
// no se sabe todavía quién es el técnico.
const STATUS_MESSAGES = {
    accepted: (service) => `Un técnico aceptó tu solicitud de "${service}".`,
    in_progress: (service) => `El técnico inició tu servicio de "${service}".`,
    completed: (service) => `Tu servicio de "${service}" fue completado. Ya puedes calificarlo y pagarlo.`,
    pending: (service) => `El técnico liberó tu solicitud de "${service}"; sigue disponible para otros técnicos.`,
};

async function notifyStatusChange(requestId, status, actor) {
    const buildMessage = STATUS_MESSAGES[status];
    if (!buildMessage) return; // 'cancelled' se maneja en exports.cancel

    const request = await db.prepare(`
        SELECT sr.client_id, sr.technician_id, s.name as service_name
        FROM service_requests sr JOIN services s ON sr.service_id = s.id
        WHERE sr.id = ?
    `).get(requestId);
    if (!request) return;

    // Al cliente se le avisa de cualquier cambio de estado que no haya
    // disparado él mismo.
    if (request.client_id !== actor.id) {
        await createNotification({
            user_id: request.client_id,
            type: `request_${status}`,
            title: 'Actualización de tu solicitud',
            message: buildMessage(request.service_name),
            related_request_id: requestId,
        });
    }

    // Al completar el servicio, también se avisa a los administradores
    // (útil para que sepan que ya corresponde revisar el pago/comisión).
    if (status === 'completed') {
        const admins = await db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
        await createNotificationForMany(admins.map((a) => a.id), {
            type: 'request_completed',
            title: 'Servicio completado',
            message: `La solicitud #${requestId} ("${request.service_name}") fue marcada como completada.`,
            related_request_id: requestId,
        });
    }
}

exports.cancel = async (req, res) => {
    try {
        const request = await db.prepare(`
            SELECT sr.client_id, sr.technician_id, s.name as service_name
            FROM service_requests sr JOIN services s ON sr.service_id = s.id
            WHERE sr.id = ?
        `).get(req.params.id);

        const result = await db.prepare(`
            UPDATE service_requests SET status = 'cancelled'
            WHERE id = ? AND status = 'pending' AND (client_id = ? OR technician_id = ?)
        `).run(req.params.id, req.user.id, req.user.id);

        if (result.changes === 0) return res.status(400).json({ success: false, message: 'Cannot cancel request' });

        if (request) {
            const otherPartyIds = [request.client_id, request.technician_id].filter((id) => id && id !== req.user.id);
            await createNotificationForMany(otherPartyIds, {
                type: 'request_cancelled',
                title: 'Solicitud cancelada',
                message: `La solicitud de "${request.service_name}" fue cancelada.`,
                related_request_id: req.params.id,
            });
        }

        res.json({ success: true, message: 'Request cancelled' });
    } catch (error) {
        console.error('[requests.cancel] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};
