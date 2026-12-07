'use strict';

const db = require('../config/db');

// Lock rows while applying, so multiple Railway instances cannot deliver a scheduled gift twice.
async function procesarPromocionesProgramadas() {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT * FROM promociones_admin
      WHERE programada_para <= now() AND aplicada_en IS NULL
      ORDER BY programada_para LIMIT 25 FOR UPDATE SKIP LOCKED`);
    for (const promo of rows) {
      const targets = promo.tipo_destinatario === 'individual'
        ? await client.query(`SELECT id FROM usuarios WHERE id=$1 AND rol='usuario' AND estado_cuenta='activo'`, [promo.usuario_id])
        : await client.query(`SELECT id FROM usuarios WHERE rol='usuario'`);
      const ids = targets.rows.map((u) => u.id);
      if (ids.length) {
        if (promo.tipo === 'monedas') {
          await client.query(`UPDATE usuarios SET saldo_monedas=saldo_monedas+$1 WHERE id=ANY($2::uuid[])`, [promo.cantidad, ids]);
          await client.query(`INSERT INTO movimientos_monedas(usuario_id,cantidad,tipo,motivo)
            SELECT unnest($1::uuid[]),$2,'promocion_admin',$3`, [ids, promo.cantidad, promo.mensaje]);
        } else {
          await client.query(`UPDATE usuarios SET prueba_hasta =
            (GREATEST(COALESCE(prueba_hasta,(now() AT TIME ZONE 'America/Bogota')::date),(now() AT TIME ZONE 'America/Bogota')::date) + make_interval(months=>$1))::date
            WHERE id=ANY($2::uuid[])`, [promo.cantidad, ids]);
        }
        await client.query(`INSERT INTO notificaciones(usuario_id,mensaje) SELECT unnest($1::uuid[]),$2`, [ids, promo.mensaje]);
      }
      await client.query(`UPDATE promociones_admin SET aplicada_en=now() WHERE idempotencia=$1`, [promo.idempotencia]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
}

module.exports = { procesarPromocionesProgramadas };
