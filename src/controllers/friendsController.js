const db = require('../config/db');
const { responderError } = require('../services/errores');
const { estaConectado, idsConectados } = require('../config/presencia');
const { sexoBuscado, sonCompatibles } = require('../services/compatibilidad');
const { notificar } = require('./notificationsController');
const { emitirA } = require('../config/io');

async function nombreDe(id) {
  const { rows } = await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [id]);
  return rows[0]?.nombre || 'Alguien';
}

// IMPORTANTE: las sugerencias NUNCA quedan vacias solo por la ciudad.
// La ciudad y el sexo buscado se usan para ORDENAR (prioridad), no para
// excluir con WHERE estricto -- asi evitamos que un espacio de mas, una
// tilde distinta, o no haber definido "busca_sexo" te deje sin resultados.
async function sugerencias(req, res) {
  const miId = req.usuario.id;
  const { rows: miPerfil } = await db.query(
    `SELECT ciudad FROM perfiles WHERE usuario_id = $1`, [miId]
  );
  const miCiudad = miPerfil[0]?.ciudad || null;
  const miBuscaSexo = await sexoBuscado(miId); // hombre->mujer, mujer->hombre (estricto)

  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.ultima_conexion, p.sexo, p.ciudad, p.descripcion,
            f.ruta_archivo AS foto_principal,
            (p.ciudad IS NOT NULL AND LOWER(TRIM(p.ciudad)) = LOWER(TRIM($2))) AS misma_ciudad
     FROM usuarios u
     JOIN perfiles p ON p.usuario_id = u.id
     LEFT JOIN fotos f ON f.usuario_id = u.id AND f.es_principal = true AND f.estado_moderacion <> 'rechazada'
     WHERE u.id <> $1
       AND u.estado_cuenta = 'activo'
       AND u.id NOT IN (SELECT bloqueado_id FROM bloqueos WHERE usuario_id = $1)
       AND u.id NOT IN (SELECT usuario_id FROM bloqueos WHERE bloqueado_id = $1)
       AND u.id NOT IN (SELECT usuario2_id FROM amistades WHERE usuario1_id = $1
                         UNION SELECT usuario1_id FROM amistades WHERE usuario2_id = $1)
       AND u.id NOT IN (SELECT receptor_id FROM solicitudes_amistad WHERE solicitante_id = $1 AND estado = 'pendiente')
       AND u.id NOT IN (SELECT solicitante_id FROM solicitudes_amistad WHERE receptor_id = $1 AND estado = 'pendiente')
       AND p.sexo = $3::text
     ORDER BY
       misma_ciudad DESC,
       u.ultima_conexion DESC NULLS LAST
     LIMIT 30`,
    [miId, miCiudad, miBuscaSexo]
  );

  const ahora = Date.now();
  const resultado = rows.map((u) => ({
    ...u,
    en_linea: estaConectado(u.id),
  }));
  return res.json(resultado);
}

async function misAmigos(req, res) {
  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.ultima_conexion, p.ciudad
     FROM amistades a
     JOIN usuarios u ON u.id = (CASE WHEN a.usuario1_id = $1 THEN a.usuario2_id ELSE a.usuario1_id END)
     JOIN perfiles p ON p.usuario_id = u.id
     WHERE a.usuario1_id = $1 OR a.usuario2_id = $1
     ORDER BY u.nombre`,
    [req.usuario.id]
  );
  const ahora = Date.now();
  return res.json(rows.map((u) => ({
    ...u,
    en_linea: estaConectado(u.id),
  })));
}

async function solicitudesRecibidas(req, res) {
  const { rows } = await db.query(
    `SELECT s.id, s.creado_en, u.id AS usuario_id, u.nombre, p.ciudad
     FROM solicitudes_amistad s
     JOIN usuarios u ON u.id = s.solicitante_id
     JOIN perfiles p ON p.usuario_id = u.id
     WHERE s.receptor_id = $1 AND s.estado = 'pendiente'
     ORDER BY s.creado_en DESC`,
    [req.usuario.id]
  );
  return res.json(rows);
}

async function solicitudesEnviadas(req, res) {
  const { rows } = await db.query(
    `SELECT s.id, s.creado_en, u.id AS usuario_id, u.nombre, p.ciudad
     FROM solicitudes_amistad s
     JOIN usuarios u ON u.id = s.receptor_id
     JOIN perfiles p ON p.usuario_id = u.id
     WHERE s.solicitante_id = $1 AND s.estado = 'pendiente'
     ORDER BY s.creado_en DESC`,
    [req.usuario.id]
  );
  return res.json(rows);
}

async function enviarSolicitud(req, res) {
  const miId = req.usuario.id;
  const { id: destinatarioId } = req.params;

  if (destinatarioId === miId) return res.status(400).json({ error: 'No puedes agregarte a ti mismo' });

  const bloqueado = await db.query(
    `SELECT 1 FROM bloqueos WHERE (usuario_id = $1 AND bloqueado_id = $2) OR (usuario_id = $2 AND bloqueado_id = $1)`,
    [miId, destinatarioId]
  );
  if (bloqueado.rows.length > 0) return res.status(403).json({ error: 'No puedes contactar a este usuario' });

  if (!(await sonCompatibles(miId, destinatarioId))) {
    return res.status(403).json({ error: 'Solo puedes conectar con personas del sexo opuesto' });
  }

  const yaAmigos = await db.query(
    `SELECT 1 FROM amistades WHERE (usuario1_id = $1 AND usuario2_id = $2) OR (usuario1_id = $2 AND usuario2_id = $1)`,
    [miId, destinatarioId]
  );
  if (yaAmigos.rows.length > 0) return res.status(400).json({ error: 'Ya son amigos' });

  // Si la otra persona ya me habia enviado una solicitud, la aceptamos automaticamente
  const inversa = await db.query(
    `SELECT id FROM solicitudes_amistad WHERE solicitante_id = $1 AND receptor_id = $2 AND estado = 'pendiente'`,
    [destinatarioId, miId]
  );
  if (inversa.rows.length > 0) {
    return aceptarPorId(inversa.rows[0].id, res);
  }

  const pendiente = await db.query(`SELECT 1 FROM solicitudes_amistad WHERE solicitante_id=$1 AND receptor_id=$2 AND estado='pendiente'`, [miId, destinatarioId]);
  if (pendiente.rows.length) return res.status(409).json({ error: 'La solicitud ya está pendiente.' });

  try {
    await db.query(
      `INSERT INTO solicitudes_amistad (solicitante_id, receptor_id) VALUES ($1,$2)
       ON CONFLICT (solicitante_id, receptor_id) DO UPDATE SET estado = 'pendiente', creado_en = now()`,
      [miId, destinatarioId]
    );
    const miNombre = await nombreDe(miId);
    await notificar(destinatarioId, `${miNombre} te envió una solicitud de amistad`);
    emitirA(destinatarioId, 'notificacion:nueva', { mensaje: `${miNombre} te envió una solicitud de amistad` });
    emitirA(destinatarioId, 'amigos:actualizado');
    return res.status(201).json({ mensaje: 'Solicitud enviada' });
  } catch (err) {
    console.error(err);
    return responderError(res, err, 'Error al enviar la solicitud');
  }
}

async function aceptarPorId(solicitudId, res) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE solicitudes_amistad SET estado = 'aceptada', resuelta_en = now()
       WHERE id = $1 AND estado = 'pendiente' RETURNING solicitante_id, receptor_id`,
      [solicitudId]
    );
    if (rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Solicitud no encontrada' }); }

    const { solicitante_id, receptor_id } = rows[0];
    await client.query(
      `INSERT INTO amistades (usuario1_id, usuario2_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [solicitante_id, receptor_id]
    );
    await client.query('COMMIT');
    // Los dos pasan a verse en Amigos y en la lista del Chat al instante
    const nombreReceptor = await nombreDe(receptor_id);
    await notificar(solicitante_id, `${nombreReceptor} aceptó tu solicitud de amistad. ¡Ya pueden chatear!`);
    emitirA(solicitante_id, 'notificacion:nueva', { mensaje: `${nombreReceptor} aceptó tu solicitud de amistad. ¡Ya pueden chatear!` });
    emitirA(solicitante_id, 'amigos:actualizado');
    emitirA(receptor_id, 'amigos:actualizado');
    return res.json({ mensaje: 'Solicitud aceptada' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return responderError(res, err, 'Error al aceptar la solicitud');
  } finally {
    client.release();
  }
}

async function aceptarSolicitud(req, res) {
  const { rows } = await db.query(
    `SELECT id FROM solicitudes_amistad WHERE id = $1 AND receptor_id = $2 AND estado = 'pendiente'`,
    [req.params.id, req.usuario.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Solicitud no encontrada' });
  return aceptarPorId(req.params.id, res);
}

async function rechazarSolicitud(req, res) {
  const { rows } = await db.query(
    `UPDATE solicitudes_amistad SET estado = 'rechazada', resuelta_en = now()
     WHERE id = $1 AND receptor_id = $2 AND estado = 'pendiente' RETURNING id, solicitante_id`,
    [req.params.id, req.usuario.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Solicitud no encontrada' });
  emitirA(rows[0].solicitante_id, 'amigos:actualizado');
  return res.json({ mensaje: 'Solicitud rechazada' });
}

async function eliminarAmigo(req, res) {
  const miId = req.usuario.id;
  const { id } = req.params;
  await db.query(
    `DELETE FROM amistades WHERE (usuario1_id = $1 AND usuario2_id = $2) OR (usuario1_id = $2 AND usuario2_id = $1)`,
    [miId, id]
  );
  emitirA(id, 'amigos:actualizado');
  return res.json({ mensaje: 'Amigo eliminado' });
}

async function bloquearUsuario(req, res) {
  const miId = req.usuario.id;
  const { id } = req.params;
  if (id === miId) return res.status(400).json({ error: 'No puedes bloquearte a ti mismo' });

  await db.query(`INSERT INTO bloqueos (usuario_id, bloqueado_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [miId, id]);
  await db.query(
    `DELETE FROM amistades WHERE (usuario1_id = $1 AND usuario2_id = $2) OR (usuario1_id = $2 AND usuario2_id = $1)`,
    [miId, id]
  );
  emitirA(id, 'amigos:actualizado');
  return res.json({ mensaje: 'Usuario bloqueado' });
}

async function desbloquearUsuario(req, res) {
  await db.query(`DELETE FROM bloqueos WHERE usuario_id = $1 AND bloqueado_id = $2`, [req.usuario.id, req.params.id]);
  return res.json({ mensaje: 'Usuario desbloqueado' });
}

async function reportarUsuario(req, res) {
  const { motivo, descripcion } = req.body;
  if (!motivo) return res.status(400).json({ error: 'Debes indicar un motivo' });
  await db.query(
    `INSERT INTO reportes (reportante_id, reportado_id, motivo, descripcion) VALUES ($1,$2,$3,$4)`,
    [req.usuario.id, req.params.id, motivo, descripcion || null]
  );
  return res.status(201).json({ mensaje: 'Reporte enviado. El equipo de moderación lo revisará.' });
}

module.exports = {
  sugerencias, misAmigos, solicitudesRecibidas, solicitudesEnviadas,
  enviarSolicitud, aceptarSolicitud, rechazarSolicitud, eliminarAmigo,
  bloquearUsuario, desbloquearUsuario, reportarUsuario,
};
