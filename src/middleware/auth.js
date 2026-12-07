const jwt = require('jsonwebtoken');
const db = require('../config/db');

const MENSAJES_ESTADO = {
  suspendido: 'Tu cuenta está suspendida. No puedes usar la plataforma mientras dure la suspensión.',
  bloqueado: 'Tu cuenta está bloqueada. Contacta al administrador.',
};

// Verifica el token Y que la cuenta siga existiendo y activa: asi un usuario
// suspendido, bloqueado o eliminado pierde el acceso de inmediato, aunque
// tenga la sesion abierta.
async function validarCuenta(payload) {
  const { rows } = await db.query(`SELECT estado_cuenta, rol, debe_cambiar_password, token_version FROM usuarios WHERE id = $1`, [payload.id]);
  if (rows.length === 0) return { error: 'Esta cuenta ya no existe.', status: 401 };
  if ((payload.tv || 0) !== rows[0].token_version) {
    return { error: 'Tu sesión ya no es válida (cambió la contraseña). Inicia sesión de nuevo.', status: 401 };
  }
  if (rows[0].estado_cuenta !== 'activo') {
    return { error: MENSAJES_ESTADO[rows[0].estado_cuenta] || 'Cuenta no disponible.', status: 403 };
  }
  return { ok: true, rol: rows[0].rol, debeCambiar: rows[0].debe_cambiar_password };
}

async function requiereAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'No autenticado' });
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] }); // { id, rol }
  } catch (err) {
    return res.status(401).json({ error: 'Token invalido o expirado' });
  }
  try {
    const v = await validarCuenta(payload);
    if (!v.ok) return res.status(v.status).json({ error: v.error, cuenta_inactiva: true });
    // Con una contraseña temporal solo se permite cambiarla (no se puede saltar la pantalla de cambio)
    const ruta = req.originalUrl.split('?')[0];
    const esCambio = req.method === 'PUT' && (ruta === '/api/perfil/password' || ruta === '/api/admin/mi-password');
    if (v.debeCambiar && !esCambio) {
      return res.status(403).json({ error: 'Debes cambiar tu contraseña temporal antes de continuar.', cambio_obligatorio: true });
    }
    req.usuario = { id: payload.id, rol: v.rol };
    next();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Error de autenticación' });
  }
}

function requiereAdmin(req, res, next) {
  if (!req.usuario || req.usuario.rol !== 'admin') {
    return res.status(403).json({ error: 'Acceso solo para administradores' });
  }
  next();
}

module.exports = { requiereAuth, requiereAdmin, validarCuenta };
