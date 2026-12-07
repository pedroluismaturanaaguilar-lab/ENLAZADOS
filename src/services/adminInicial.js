const bcrypt = require('bcryptjs');
const db = require('../config/db');

async function crearAdminInicial() {
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_INITIAL_PASSWORD) return;
  const { rows } = await db.query('SELECT id FROM usuarios WHERE lower(correo) = lower($1)', [process.env.ADMIN_EMAIL]);
  if (rows.length) return;
  if (process.env.NODE_ENV === 'production' && process.env.ADMIN_INITIAL_PASSWORD.length < 16) throw new Error('ADMIN_INITIAL_PASSWORD debe tener al menos 16 caracteres en producción.');
  const hash = await bcrypt.hash(process.env.ADMIN_INITIAL_PASSWORD, 12);
  const inserted = await db.query(`INSERT INTO usuarios (nombre, correo, password_hash, rol, acepto_terminos, acepto_terminos_en)
    VALUES ($1,$2,$3,'admin',true,now()) RETURNING id`, [process.env.ADMIN_INITIAL_NAME || 'Administrador', process.env.ADMIN_EMAIL, hash]);
  await db.query('INSERT INTO perfiles (usuario_id) VALUES ($1) ON CONFLICT DO NOTHING', [inserted.rows[0].id]);
}
module.exports = { crearAdminInicial };
