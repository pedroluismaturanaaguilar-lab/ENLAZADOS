const db = require('../config/db');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { lives } = require('../services/livesEstado');
const { puedenInteractuar, sonCompatibles } = require('../services/compatibilidad');
const { cfgNum } = require('../services/saldo');
const { terminarPorAdmin } = require('../config/livesSocket');
const { catalogo } = require('../services/juegos');
const { notificar } = require('./notificationsController');
const { emitirA } = require('../config/io');

// Transmisiones activas que YO puedo ver (misma regla hombre<->mujer, sin bloqueos) + la mia
async function listarLives(req, res) {
  const miId = req.usuario.id;
  const salida = [];
  for (const live of lives.values()) {
    if (live.hostId !== miId && !(await puedenInteractuar(miId, live.hostId))) continue;
    const { rows } = await db.query(
      `SELECT COALESCE(
        (SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=$1 AND fi.tipo='perfil' LIMIT 1),
        (SELECT f.ruta_archivo FROM fotos f WHERE f.usuario_id=$1 AND f.es_principal=true AND f.estado_moderacion <> 'rechazada' LIMIT 1)
      ) AS ruta_archivo`, [live.hostId]);
    salida.push({
      host_id: live.hostId, nombre: live.nombre, titulo: live.titulo, mia: live.hostId === miId,
      espectadores: live.espectadores.size, corazones: live.corazones, foto: rows[0]?.ruta_archivo || null,
      iniciado_en: new Date(live.iniciado).toISOString(),
    });
  }
  salida.sort((a, b) => (b.mia - a.mia) || (b.espectadores - a.espectadores));
  return res.json(salida);
}

async function listarRegalos(req, res) {
  const { rows } = await db.query(`SELECT clave, nombre, emoji, costo_monedas FROM regalos_catalogo WHERE activo = true ORDER BY orden, costo_monedas`);
  return res.json(rows);
}

async function seguir(req, res) {
  const id = req.params.id;
  if (id === req.usuario.id) return res.status(400).json({ error: 'No puedes seguirte a ti mismo' });
  if (!(await sonCompatibles(req.usuario.id, id))) return res.status(403).json({ error: 'No puedes seguir a esta persona' });
  const creado = await db.query(`INSERT INTO seguidores (seguidor_id, seguido_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING seguidor_id`, [req.usuario.id, id]);
  if (creado.rowCount) {
    const nombre = (await db.query(`SELECT nombre FROM usuarios WHERE id=$1`, [req.usuario.id])).rows[0]?.nombre || 'Una persona';
    const mensaje = `${nombre} comenzó a seguirte`;
    await notificar(id, mensaje);
    emitirA(id, 'notificacion:nueva', { mensaje });
  }
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM seguidores WHERE seguido_id = $1`, [id]);
  return res.json({ siguiendo: true, seguidores: rows[0].n });
}

async function misSeguidores(req, res) {
  const { rows } = await db.query(`SELECT u.id,u.nombre,p.ciudad,fi.ruta_archivo AS foto_principal
    FROM seguidores s JOIN usuarios u ON u.id=s.seguidor_id JOIN perfiles p ON p.usuario_id=u.id
    LEFT JOIN fotos_identidad fi ON fi.usuario_id=u.id AND fi.tipo='perfil'
    WHERE s.seguido_id=$1 ORDER BY u.nombre`, [req.usuario.id]);
  return res.json(rows);
}
async function siguiendo(req, res) {
  const { rows } = await db.query(`SELECT u.id,u.nombre,p.ciudad,fi.ruta_archivo AS foto_principal
    FROM seguidores s JOIN usuarios u ON u.id=s.seguido_id JOIN perfiles p ON p.usuario_id=u.id
    LEFT JOIN fotos_identidad fi ON fi.usuario_id=u.id AND fi.tipo='perfil'
    WHERE s.seguidor_id=$1 ORDER BY u.nombre`, [req.usuario.id]);
  return res.json(rows);
}

function duracionMp4(ruta) {
  const b = fs.readFileSync(ruta);
  const i = b.indexOf(Buffer.from('mvhd'));
  if (i < 0 || i + 32 > b.length) return null;
  const version = b[i + 4];
  if (version === 0) {
    const escala = b.readUInt32BE(i + 16), duracion = b.readUInt32BE(i + 20);
    return escala ? duracion / escala : null;
  }
  if (version === 1 && i + 36 <= b.length) {
    const escala = b.readUInt32BE(i + 24), duracion = Number(b.readBigUInt64BE(i + 28));
    return escala ? duracion / escala : null;
  }
  return null;
}

async function listarVideos(req, res) {
  const { rows } = await db.query(`SELECT v.id,v.usuario_id,v.ruta_archivo,v.descripcion,v.duracion_segundos,v.creado_en,u.nombre,
      fi.ruta_archivo AS foto
    FROM live_videos v JOIN usuarios u ON u.id=v.usuario_id
    LEFT JOIN fotos_identidad fi ON fi.usuario_id=u.id AND fi.tipo='perfil'
    WHERE v.eliminado=false AND (v.usuario_id=$1 OR EXISTS (SELECT 1 FROM seguidores s WHERE s.seguidor_id=$1 AND s.seguido_id=v.usuario_id))
      AND NOT EXISTS (SELECT 1 FROM bloqueos b WHERE (b.usuario_id=$1 AND b.bloqueado_id=v.usuario_id) OR (b.usuario_id=v.usuario_id AND b.bloqueado_id=$1))
    ORDER BY v.creado_en DESC LIMIT 80`, [req.usuario.id]);
  return res.json(rows);
}

async function subirVideo(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Selecciona un video MP4.' });
  let duracion = null;
  try { duracion = duracionMp4(req.file.path); } catch { /* archivo corrupto o incompleto */ }
  if (!Number.isFinite(duracion) || duracion <= 0 || duracion > 60) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'El video no se pudo validar o supera el límite de 60 segundos.' });
  }
  const descripcion = String(req.body.descripcion || '').trim().slice(0, 240) || null;
  const id = crypto.randomUUID();
  const enlaceProtegido = `/api/lives/videos/${id}/archivo`;
  const { rows } = await db.query(`INSERT INTO live_videos(id,usuario_id,ruta_archivo,ruta_disco,descripcion,duracion_segundos) VALUES($1,$2,$3,$4,$5,$6)
    RETURNING id,usuario_id,ruta_archivo,descripcion,duracion_segundos,creado_en`, [id,req.usuario.id,enlaceProtegido,path.basename(req.file.filename),descripcion,duracion]);
  return res.status(201).json(rows[0]);
}

async function servirVideo(req, res) {
  const { rows } = await db.query(`SELECT id,usuario_id,ruta_disco FROM live_videos WHERE id=$1 AND eliminado=false`, [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Video no encontrado.' });
  const video = rows[0];
  if (req.usuario.rol !== 'admin' && video.usuario_id !== req.usuario.id) {
    const [seguido, bloqueado] = await Promise.all([
      db.query(`SELECT 1 FROM seguidores WHERE seguidor_id=$1 AND seguido_id=$2`, [req.usuario.id,video.usuario_id]),
      db.query(`SELECT 1 FROM bloqueos WHERE (usuario_id=$1 AND bloqueado_id=$2) OR (usuario_id=$2 AND bloqueado_id=$1)`, [req.usuario.id,video.usuario_id]),
    ]);
    if (!seguido.rows.length || bloqueado.rows.length) return res.status(403).json({ error: 'Este video solo está disponible para sus seguidores.' });
  }
  const nombre = path.basename(video.ruta_disco);
  if (nombre !== video.ruta_disco) return res.status(404).end();
  return res.sendFile(path.join(__dirname, '../../uploads/publicaciones', nombre), { headers: { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' } });
}

async function reportarVideo(req, res) {
  const motivo = String(req.body.motivo || '').trim().slice(0, 200);
  if (!motivo) return res.status(400).json({ error: 'Indica por qué reportas el video.' });
  const video = await db.query(`SELECT id,usuario_id FROM live_videos WHERE id=$1 AND eliminado=false`, [req.params.id]);
  if (!video.rows.length || video.rows[0].usuario_id === req.usuario.id) return res.status(404).json({ error: 'Video no disponible.' });
  await db.query(`INSERT INTO live_videos_reportes(video_id,reportante_id,motivo) VALUES($1,$2,$3) ON CONFLICT(video_id,reportante_id) DO NOTHING`, [req.params.id,req.usuario.id,motivo]);
  return res.status(201).json({ mensaje: 'Reporte enviado para revisión.' });
}
async function dejarDeSeguir(req, res) {
  await db.query(`DELETE FROM seguidores WHERE seguidor_id = $1 AND seguido_id = $2`, [req.usuario.id, req.params.id]);
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM seguidores WHERE seguido_id = $1`, [req.params.id]);
  return res.json({ siguiendo: false, seguidores: rows[0].n });
}

// Pantalla "Ganar dinero": lo que la persona ha ganado transmitiendo y sus seguidores.
async function misGanancias(req, res) {
  const id = req.usuario.id;
  const [seg, sigo, saldo, tot, porRegalo, nlives, hoy] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM seguidores WHERE seguido_id = $1`, [id]),
    db.query(`SELECT COUNT(*)::int AS n FROM seguidores WHERE seguidor_id = $1`, [id]),
    db.query(`SELECT saldo_monedas FROM usuarios WHERE id = $1`, [id]),
    db.query(`SELECT
        COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'regalo_recibido'), 0)::int AS regalos,
        COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'corazones_live'), 0)::int AS corazones,
        COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'premio_juego'), 0)::int AS juegos
       FROM movimientos_monedas WHERE usuario_id = $1`, [id]),
    db.query(`SELECT c.emoji, c.nombre, COUNT(*)::int AS cantidad, SUM(r.ganancia)::int AS monedas
              FROM regalos_enviados r JOIN regalos_catalogo c ON c.clave = r.regalo_clave
              WHERE r.receptor_id = $1 GROUP BY c.emoji, c.nombre, c.orden ORDER BY c.orden`, [id]),
    db.query(`SELECT COUNT(*)::int AS n FROM lives WHERE anfitrion_id = $1`, [id]),
    db.query(`SELECT COALESCE(SUM(ganancia),0)::int AS n FROM regalos_enviados WHERE receptor_id = $1 AND creado_en >= date_trunc('day', now())`, [id]),
  ]);
  return res.json({
    seguidores: seg.rows[0].n, siguiendo: sigo.rows[0].n, saldo: saldo.rows[0].saldo_monedas,
    monedas_por_regalos: tot.rows[0].regalos, monedas_por_corazones: tot.rows[0].corazones, monedas_por_juegos: tot.rows[0].juegos,
    transmisiones: nlives.rows[0].n, regalos_recibidos: porRegalo.rows,
    ganado_hoy_regalos: hoy.rows[0].n, limite_diario: await cfgNum('limite_diario_monedas_regalos', 200),
    recompensa_por_seguidores: 'pendiente',
  });
}

// Configuracion que necesita la zona de juegos (juegos, apuesta maxima...)
async function configJuegos(req, res) {
  return res.json({
    juegos: catalogo(),
    apuestas_habilitadas: (await cfgNum('apuestas_habilitadas', 1)) === 1,
    apuesta_maxima: await cfgNum('apuesta_maxima', 5),
    lives_max_espectadores: await cfgNum('lives_max_espectadores', 8),
  });
}

/* ---------- Admin ---------- */
async function adminLives(req, res) {
  const activos = [...lives.values()].map((l) => ({ host_id: l.hostId, nombre: l.nombre, titulo: l.titulo, espectadores: l.espectadores.size, corazones: l.corazones, iniciado_en: new Date(l.iniciado).toISOString() }));
  const { rows } = await db.query(
    `SELECT l.id, u.nombre, l.titulo, l.iniciado_en, l.finalizado_en, l.max_espectadores, l.corazones, l.monedas_corazones, l.monedas_regalos
     FROM lives l LEFT JOIN usuarios u ON u.id = l.anfitrion_id WHERE l.finalizado_en IS NOT NULL ORDER BY l.iniciado_en DESC LIMIT 30`);
  return res.json({ activos, recientes: rows });
}
async function adminFinalizarLive(req, res) {
  const { rows } = await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [req.params.hostId]);
  if (!terminarPorAdmin(req.params.hostId)) return res.status(404).json({ error: 'Esa transmisión ya terminó' });
  await db.query(`INSERT INTO acciones_admin (admin_id, usuario_afectado_id, usuario_afectado_nombre, accion, motivo) VALUES ($1,$2,$3,'finalizar_en_vivo',$4)`,
    [req.usuario.id, req.params.hostId, rows[0]?.nombre || null, req.body?.motivo || null]);
  await notificar(req.params.hostId, 'El administrador finalizó tu transmisión en vivo por incumplir las reglas de la plataforma.');
  return res.json({ mensaje: 'Transmisión finalizada' });
}
async function adminListarRegalos(req, res) {
  const { rows } = await db.query(`SELECT clave, nombre, emoji, costo_monedas, activo FROM regalos_catalogo ORDER BY orden, costo_monedas`);
  return res.json(rows);
}
async function adminEditarRegalo(req, res) {
  const { costo_monedas, activo, nombre, emoji } = req.body;
  const costo = costo_monedas === undefined ? null : Math.floor(Number(costo_monedas));
  if (costo !== null && (!(costo > 0) || costo > 1000)) return res.status(400).json({ error: 'El costo debe ser entre 1 y 1000 monedas' });
  const { rows } = await db.query(
    `UPDATE regalos_catalogo SET costo_monedas = COALESCE($1, costo_monedas), activo = COALESCE($2, activo),
            nombre = COALESCE($3, nombre), emoji = COALESCE($4, emoji) WHERE clave = $5 RETURNING clave`,
    [costo, typeof activo === 'boolean' ? activo : null, nombre || null, emoji || null, req.params.clave]);
  if (!rows.length) return res.status(404).json({ error: 'Regalo no encontrado' });
  return res.json({ mensaje: 'Regalo actualizado' });
}
async function adminPartidas(req, res) {
  const { rows } = await db.query(
    `SELECT p.id, p.juego, p.apuesta, p.estado, p.motivo_fin, p.creado_en, p.finalizada_en,
            u1.nombre AS jugador1, u2.nombre AS jugador2, g.nombre AS ganador
     FROM partidas p LEFT JOIN usuarios u1 ON u1.id = p.jugador1_id LEFT JOIN usuarios u2 ON u2.id = p.jugador2_id
     LEFT JOIN usuarios g ON g.id = p.ganador_id ORDER BY p.creado_en DESC LIMIT 50`);
  return res.json(rows);
}

async function adminListarVideos(req, res) {
  const { rows } = await db.query(`SELECT v.id,v.usuario_id,v.ruta_archivo,v.descripcion,v.duracion_segundos,v.creado_en,u.nombre,
      COUNT(r.id)::int AS reportes,
      COALESCE(json_agg(json_build_object('reportante',ru.nombre,'motivo',r.motivo,'estado',r.estado,'creado_en',r.creado_en)) FILTER (WHERE r.id IS NOT NULL),'[]'::json) AS detalle_reportes
    FROM live_videos v JOIN usuarios u ON u.id=v.usuario_id
    LEFT JOIN live_videos_reportes r ON r.video_id=v.id
    LEFT JOIN usuarios ru ON ru.id=r.reportante_id
    WHERE v.eliminado=false GROUP BY v.id,u.nombre ORDER BY v.creado_en DESC LIMIT 200`);
  return res.json(rows);
}

async function adminServirVideo(req, res) {
  const { rows } = await db.query(`SELECT ruta_disco FROM live_videos WHERE id=$1 AND eliminado=false`, [req.params.id]);
  if (!rows.length || path.basename(rows[0].ruta_disco) !== rows[0].ruta_disco) return res.status(404).end();
  return res.sendFile(path.join(__dirname, '../../uploads/publicaciones', rows[0].ruta_disco), { headers:{ 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' } });
}

async function adminEliminarVideo(req, res) {
  const { rows } = await db.query(`DELETE FROM live_videos WHERE id=$1 RETURNING ruta_disco`, [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Video no encontrado.' });
  const file = rows[0].ruta_disco;
  if (file && path.basename(file) === file) fs.unlink(path.join(__dirname, '../../uploads/publicaciones', file), () => {});
  return res.json({ mensaje: 'Video eliminado.' });
}

module.exports = {
  listarLives, listarRegalos, seguir, dejarDeSeguir, misSeguidores, siguiendo, listarVideos, subirVideo, servirVideo, reportarVideo, misGanancias, configJuegos,
  adminLives, adminFinalizarLive, adminListarRegalos, adminEditarRegalo, adminPartidas, adminListarVideos, adminEliminarVideo, adminServirVideo,
};
