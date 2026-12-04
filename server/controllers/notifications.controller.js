const { db } = require('../config/database');

// Lista las notificaciones del usuario autenticado, más recientes primero,
// junto con el conteo de no leídas (para el badge de la campanita). El
// frontend llama a este endpoint por polling cada pocos segundos.
exports.getMine = async (req, res) => {
    try {
        const notifications = await db.prepare(`
            SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50
        `).all(req.user.id);

        const unread = await db.prepare(`
            SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0
        `).get(req.user.id);

        res.json({ success: true, data: notifications, unread_count: unread.count });
    } catch (error) {
        console.error('[notifications.getMine] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

exports.markRead = async (req, res) => {
    try {
        const result = await db.prepare(`
            UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?
        `).run(req.params.id, req.user.id);

        if (result.changes === 0) return res.status(404).json({ success: false, message: 'Not found' });
        res.json({ success: true });
    } catch (error) {
        console.error('[notifications.markRead] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};

exports.markAllRead = async (req, res) => {
    try {
        await db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(req.user.id);
        res.json({ success: true });
    } catch (error) {
        console.error('[notifications.markAllRead] Error:', error);
        res.status(500).json({ success: false, message: 'Server Error' });
    }
};
