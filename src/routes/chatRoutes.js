const express = require('express');
const router = express.Router();
const { verificarArchivos } = require('../services/seguridad');
const { requiereAuth } = require('../middleware/auth');
const uploadChat = require('../middleware/uploadChat');
const c = require('../controllers/chatController');

router.use(requiereAuth);

router.get('/chat/conversaciones', c.misConversaciones);
router.get('/chat/:otroId/mensajes', c.historialMensajes);
router.post('/chat/:otroId/leer', c.marcarLeidos);
router.post('/chat/:otroId/mensajes', c.enviarMensajeTexto);
router.post('/chat/:otroId/archivo', uploadChat.single('archivo'), verificarArchivos, c.enviarArchivo);
router.post('/chat/conversaciones/:id/aceptar', c.aceptarConversacion);

module.exports = router;
