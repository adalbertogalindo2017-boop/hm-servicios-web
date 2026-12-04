const express = require('express');
const router = express.Router();
const notificationsController = require('../controllers/notifications.controller');
const { verifyToken } = require('../middleware/auth');

router.get('/', verifyToken, notificationsController.getMine);
router.put('/:id/read', verifyToken, notificationsController.markRead);
router.put('/read-all', verifyToken, notificationsController.markAllRead);

module.exports = router;
