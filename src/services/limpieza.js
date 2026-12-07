// Limpieza automatica para que la base de datos no se llene indefinidamente.
// Corre al arrancar y luego cada hora.
const db = require('../config/db');
const { felicitarCumpleanos } = require('./cumpleanos');
const { procesarPromocionesProgramadas } = require('./promociones');

async function limpiar() {
  try {
    // Solicitudes de monedas ya aprobadas: se borran pasadas 24 horas
    // (las pendientes NUNCA se borran).
    const sol = await db.query(
      `DELETE FROM solicitudes_monedas WHERE estado = 'aprobada' AND resuelta_en < now() - interval '24 hours'`
    );
    // Registros de actividad/estadisticas: se conservan ~14 dias
    const acciones = await db.query(`DELETE FROM acciones_admin WHERE creado_en < now() - interval '14 days'`);
    const notifs = await db.query(`DELETE FROM notificaciones WHERE creado_en < now() - interval '14 days'`);
    console.log(`[limpieza] solicitudes aprobadas: ${sol.rowCount}, actividad: ${acciones.rowCount}, notificaciones: ${notifs.rowCount}`);
  } catch (err) {
    console.error('[limpieza] error:', err.message);
  }
  try { await felicitarCumpleanos(); }
  catch (err) { console.error('[cumpleaños] error:', err.message); }
  try { await procesarPromocionesProgramadas(); }
  catch (err) { console.error('[promociones] error:', err.message); }
  try {
    await db.query(`WITH enviados AS (
      INSERT INTO recordatorios_prueba (usuario_id, dias_antes)
      SELECT u.id, r.dias FROM usuarios u CROSS JOIN (VALUES (7),(3),(1)) AS r(dias)
      WHERE u.rol='usuario' AND u.prueba_hasta = (now() AT TIME ZONE 'America/Bogota')::date + r.dias
      ON CONFLICT DO NOTHING RETURNING usuario_id, dias_antes
    ) INSERT INTO notificaciones (usuario_id,mensaje)
      SELECT usuario_id, 'Tu periodo gratuito termina en ' || dias_antes || ' día(s). ¡Aprovecha las funciones de Enlazados!'
      FROM enviados`);
  } catch (err) { console.error('[periodos gratis] error:', err.message); }
}

function iniciarLimpieza() {
  limpiar();
  setInterval(limpiar, 60 * 60 * 1000);
  procesarPromocionesProgramadas().catch((err) => console.error('[promociones] error:', err.message));
  setInterval(() => procesarPromocionesProgramadas().catch((err) => console.error('[promociones] error:', err.message)), 60 * 1000);
}

module.exports = { iniciarLimpieza, limpiar };
