const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authController = require('../controllers/authController');

const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.LOGIN_RATE_LIMIT) || 30,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados intentos, intenta de nuevo en unos minutos' },
});
// Frena la creacion masiva de cuentas falsas desde una misma conexion
const limiteRegistro = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.REGISTRO_RATE_LIMIT) || 15,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados registros desde esta conexión. Inténtalo más tarde.' },
});

router.post('/registro', limiteRegistro, authController.registrar);
router.post('/login', limiteLogin, authController.login);
// (La recuperacion por codigo se elimino: no se enviaba por correo y era una puerta innecesaria.
//  Si alguien olvida su contraseña, el administrador le crea una temporal.)

module.exports = router;
