const db = require('../config/db');
const { emitirA } = require('../config/io');

// Avisa a la persona (todas sus pestañas) que su saldo de monedas cambio
async function emitirSaldo(usuarioId) {
  const { rows } = await db.query(`SELECT saldo_monedas FROM usuarios WHERE id = $1`, [usuarioId]);
  if (rows.length) emitirA(usuarioId, 'saldo:actualizado', { saldo: rows[0].saldo_monedas });
}

async function cfgNum(clave, porDefecto) {
  const { rows } = await db.query(`SELECT valor FROM configuracion_plataforma WHERE clave = $1`, [clave]);
  return rows.length ? Number(rows[0].valor) : porDefecto;
}

const cache = new Map();
// Igual que cfgNum pero recuerda el valor 15 s (para eventos muy frecuentes como los corazones)
async function cfgNumCache(clave, porDefecto) {
  const c = cache.get(clave);
  if (c && Date.now() - c.t < 15000) return c.v;
  const v = await cfgNum(clave, porDefecto);
  cache.set(clave, { v, t: Date.now() });
  return v;
}

module.exports = { emitirSaldo, cfgNum, cfgNumCache };
