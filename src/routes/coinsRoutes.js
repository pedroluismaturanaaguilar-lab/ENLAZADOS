const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { verificarArchivos } = require('../services/seguridad');
const { requiereAuth } = require('../middleware/auth');
const calls = require('../controllers/callsController');
const coins = require('../controllers/coinsController');
const places = require('../controllers/placesController');
const uploadComprobante = require('../middleware/uploadComprobante');
const limiteLugares = rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Haz demasiadas búsquedas de lugares. Espera un momento.' } });

router.use(requiereAuth);

router.get('/llamadas/puedo-llamar', calls.puedeLlamar);
router.post('/llamadas', calls.registrarLlamada);

router.get('/monedas/saldo', coins.miSaldo);
router.post('/monedas/solicitar', coins.solicitarMonedas);
router.get('/monedas/mis-solicitudes', coins.misSolicitudes);
router.post('/monedas/comprar', uploadComprobante.single('comprobante'), verificarArchivos, coins.comprarConComprobante);
router.get('/monedas/mis-compras', coins.misCompras);

router.get('/configuracion-publica', coins.configuracionPublica);
router.get('/ice-servers', coins.servidoresIce);
router.get('/comprobantes/:archivo', coins.verComprobante);

router.get('/lugares/ruta', limiteLugares, places.rutaLugar);
router.get('/lugares', limiteLugares, places.lugaresParaSalir);

module.exports = router;
