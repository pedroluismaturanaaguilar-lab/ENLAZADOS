const db = require('../config/db');
const { sonCompatibles } = require('../services/compatibilidad');

async function obtenerConfig(clave, porDefecto) {
  const { rows } = await db.query(`SELECT valor FROM configuracion_plataforma WHERE clave = $1`, [clave]);
  return rows.length ? Number(rows[0].valor) : porDefecto;
}

// Verifica si el usuario puede iniciar una llamada (gratis o con monedas)
// SIN descontar nada todavia -- el descuento/journaling pasa en confirmarLlamada.
async function puedeLlamar(req, res) {
  const llamadasGratis = await obtenerConfig('llamadas_gratis', 2);
  const { rows } = await db.query(`SELECT llamadas_gratis_usadas, saldo_monedas, prueba_hasta,
    prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date AS prueba_activa,
    CASE WHEN prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date THEN prueba_hasta - (now() AT TIME ZONE 'America/Bogota')::date ELSE 0 END AS dias_prueba_restantes
    FROM usuarios WHERE id = $1`, [req.usuario.id]);
  const u = rows[0];
  const leQuedanGratis = u.prueba_hasta ? 0 : Math.max(0, llamadasGratis - u.llamadas_gratis_usadas);
  const duracionGratis = await obtenerConfig('duracion_llamada_gratis_segundos', 300);
  const minutosPor5 = await obtenerConfig('minutos_por_5_monedas', 3);
  const minutosConMonedas = Math.floor((u.saldo_monedas * minutosPor5) / 5);
  const costoMinuto = Math.ceil(5 / minutosPor5);

  return res.json({
    puede_llamar: u.prueba_activa || leQuedanGratis > 0 || u.saldo_monedas >= costoMinuto,
    llamadas_gratis_restantes: leQuedanGratis,
    prueba_activa: u.prueba_activa,
    dias_prueba_restantes: Number(u.dias_prueba_restantes),
    prueba_hasta: u.prueba_hasta,
    duracion_gratis_segundos: duracionGratis,
    saldo_monedas: u.saldo_monedas,
    minutos_disponibles_con_monedas: minutosConMonedas,
  });
}

async function registrarLlamada(req, res) {
  const { usuario2_id, tipo, duracion_segundos } = req.body;
  if (!usuario2_id) return res.status(400).json({ error: 'Falta el otro usuario' });
  if (!(await sonCompatibles(req.usuario.id, usuario2_id))) return res.status(403).json({ error: 'No puedes registrar una llamada con este perfil.' });

  const llamadasGratis = await obtenerConfig('llamadas_gratis', 2);
  const duracionGratis = await obtenerConfig('duracion_llamada_gratis_segundos', 300);

  const { rows } = await db.query(`SELECT llamadas_gratis_usadas, prueba_hasta,
    prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date AS prueba_activa
    FROM usuarios WHERE id = $1`, [req.usuario.id]);
  if (!rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
  const esGratuita = rows[0].prueba_activa || (!rows[0].prueba_hasta && rows[0].llamadas_gratis_usadas < llamadasGratis);

  if (rows[0].prueba_activa) {
    // Durante los 60 días de prueba las llamadas no consumen monedas ni el saldo de llamadas de bienvenida.
  } else if (esGratuita) {
    await db.query(`UPDATE usuarios SET llamadas_gratis_usadas = llamadas_gratis_usadas + 1 WHERE id = $1`, [req.usuario.id]);
  } else {
    // Llamada pagada: 5 monedas = `minutos_por_5_monedas` minutos (configurable en el admin)
    const minutosPor5 = await obtenerConfig('minutos_por_5_monedas', 3);
    const minutos = Math.max(1, Math.ceil((Number(duracion_segundos) || 60) / 60));
    const costo = Math.ceil((minutos * 5) / minutosPor5);
    const cobro = await db.query(
      `UPDATE usuarios SET saldo_monedas = saldo_monedas - $1 WHERE id = $2 AND saldo_monedas >= $1 RETURNING saldo_monedas`,
      [costo, req.usuario.id]
    );
    if (!cobro.rows.length) return res.status(402).json({ error: 'No tienes monedas suficientes para pagar esta llamada.' });
    await db.query(
      `INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'consumo_llamada',$3)`,
      [req.usuario.id, -costo, `Llamada de ${minutos} min`]
    );
  }

  await db.query(
    `INSERT INTO llamadas (usuario1_id, usuario2_id, tipo, gratuita, estado, duracion_segundos, finalizada_en)
     VALUES ($1,$2,$3,$4,'finalizada',$5, now())`,
    [req.usuario.id, usuario2_id, tipo || 'video', esGratuita, duracion_segundos || (esGratuita ? duracionGratis : null)]
  );

  return res.status(201).json({ mensaje: 'Llamada registrada', gratuita: esGratuita });
}

module.exports = { puedeLlamar, registrarLlamada };
