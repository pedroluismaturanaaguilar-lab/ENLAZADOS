const express = require('express');
const router = express.Router();
const { requiereAuth } = require('../middleware/auth');
const c = require('../controllers/notificationsController');

router.get('/notificaciones', requiereAuth, c.misNotificaciones);
router.post('/notificaciones/leer', requiereAuth, c.marcarLeidas);

module.exports = router;
