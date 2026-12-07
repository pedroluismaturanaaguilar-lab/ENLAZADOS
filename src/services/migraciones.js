const db = require('../config/db');
const { cifrar } = require('./seguridad');

async function cifrarCedulasAntiguas() {
  const { rows } = await db.query(`SELECT usuario_id, cedula FROM perfiles WHERE cedula IS NOT NULL AND cedula NOT LIKE 'enc:v1:%'`);
  for (const row of rows) await db.query('UPDATE perfiles SET cedula = $1 WHERE usuario_id = $2', [cifrar(row.cedula), row.usuario_id]);
}
module.exports = { cifrarCedulasAntiguas };
