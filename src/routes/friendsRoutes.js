const express = require('express');
const router = express.Router();
const { requiereAuth } = require('../middleware/auth');
const c = require('../controllers/friendsController');

router.use(requiereAuth);

router.get('/amigos', c.misAmigos);
router.get('/amigos/sugerencias', c.sugerencias);
router.get('/amigos/solicitudes', c.solicitudesRecibidas);
router.get('/amigos/solicitudes/enviadas', c.solicitudesEnviadas);
router.delete('/amigos/:id', c.eliminarAmigo);

router.post('/usuarios/:id/solicitar', c.enviarSolicitud);
router.post('/amigos/solicitudes/:id/aceptar', c.aceptarSolicitud);
router.post('/amigos/solicitudes/:id/rechazar', c.rechazarSolicitud);

router.post('/usuarios/:id/bloquear', c.bloquearUsuario);
router.delete('/usuarios/:id/bloquear', c.desbloquearUsuario);
router.post('/usuarios/:id/reportar', c.reportarUsuario);

module.exports = router;
