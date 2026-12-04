const express = require('express');
const router = express.Router();
const messagesController = require('../controllers/messages.controller');
const { verifyToken } = require('../middleware/auth');

router.get('/:id/messages', verifyToken, messagesController.getThread);
router.post('/:id/messages', verifyToken, messagesController.send);

module.exports = router;
