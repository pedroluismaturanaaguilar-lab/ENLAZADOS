const db = require('../config/db');

// Crea un aviso. usuarioId = null -> llega a todos los usuarios.
async function notificar(usuarioId, mensaje) {
  await db.query(`INSERT INTO notificaciones (usuario_id, mensaje) VALUES ($1,$2)`, [usuarioId || null, mensaje]);
}

// Avisos que ve este usuario: los suyos + los generales posteriores a su registro
const FILTRO = `(n.usuario_id = $1 OR (n.usuario_id IS NULL AND n.creado_en >= (SELECT creado_en FROM usuarios WHERE id = $1)))`;

async function misNotificaciones(req, res) {
  const { rows } = await db.query(
    `SELECT n.id, n.mensaje, n.creado_en,
            (l.notificacion_id IS NOT NULL) AS leida
     FROM notificaciones n
     LEFT JOIN notificaciones_leidas l ON l.notificacion_id = n.id AND l.usuario_id = $1
     WHERE ${FILTRO}
     ORDER BY n.creado_en DESC LIMIT 40`,
    [req.usuario.id]
  );
  return res.json({ no_leidas: rows.filter((r) => !r.leida).length, notificaciones: rows });
}

async function marcarLeidas(req, res) {
  await db.query(
    `INSERT INTO notificaciones_leidas (usuario_id, notificacion_id)
     SELECT $1, n.id FROM notificaciones n WHERE ${FILTRO}
     ON CONFLICT DO NOTHING`,
    [req.usuario.id]
  );
  return res.json({ mensaje: 'ok' });
}

// Admin: enviar aviso general o a una persona
async function enviarAdmin(req, res) {
  const { mensaje, usuario_id } = req.body;
  if (!mensaje || !mensaje.trim()) return res.status(400).json({ error: 'Escribe el mensaje' });
  await notificar(usuario_id || null, mensaje.trim());
  await db.query(
    `INSERT INTO acciones_admin (admin_id, accion, motivo) VALUES ($1,$2,$3)`,
    [req.usuario.id, usuario_id ? 'notificacion_individual' : 'notificacion_general', mensaje.trim().slice(0, 200)]
  );
  return res.status(201).json({ mensaje: usuario_id ? 'Mensaje enviado' : 'Aviso enviado a todos los usuarios' });
}

module.exports = { notificar, misNotificaciones, marcarLeidas, enviarAdmin };
