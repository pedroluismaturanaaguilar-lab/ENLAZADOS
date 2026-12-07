const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const { notificar } = require('./notificationsController');
const { emitirA } = require('../config/io');
const { sexoBuscado, sonCompatibles } = require('../services/compatibilidad');

async function cfgNum(clave, porDefecto) {
  const { rows } = await db.query(`SELECT valor FROM configuracion_plataforma WHERE clave = $1`, [clave]);
  return rows.length ? Number(rows[0].valor) : porDefecto;
}

function borrarArchivo(ruta) {
  if (ruta) fs.unlink(path.join(__dirname, '../../', ruta), () => {});
}

async function crearPublicacion(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Elige una foto o un video para publicar' });
  const tipo = req.file.mimetype.startsWith('video') ? 'video' : 'foto';
  const texto = String(req.body.texto || '').trim().slice(0, 300) || null;
  const { rows } = await db.query(
    `INSERT INTO publicaciones (usuario_id, tipo, ruta_archivo, texto, expira_en)
     VALUES ($1,$2,$3,$4,'infinity') RETURNING id, expira_en`,
    [req.usuario.id, tipo, `/uploads/publicaciones/${req.file.filename}`, texto]
  );
  return res.status(201).json({ mensaje: 'Publicación guardada en tu historial.', ...rows[0] });
}

// Mural: publicaciones permanentes de personas compatibles (y las propias).
async function listarMural(req, res) {
  const miId = req.usuario.id;
  const buscado = await sexoBuscado(miId);
  const { rows } = await db.query(
    `SELECT p.id, p.tipo, p.ruta_archivo, p.texto, p.creado_en, p.expira_en, p.recompensada,
            u.id AS autor_id, u.nombre, (p.usuario_id = $1) AS mia,
            f.ruta_archivo AS foto_autor,
            (SELECT COUNT(*)::int FROM publicaciones_likes l WHERE l.publicacion_id = p.id) AS likes,
            EXISTS (SELECT 1 FROM publicaciones_likes l WHERE l.publicacion_id = p.id AND l.usuario_id = $1) AS me_gusta,
            (SELECT COUNT(*)::int FROM publicaciones_comentarios c WHERE c.publicacion_id = p.id) AS comentarios
     FROM publicaciones p
     JOIN usuarios u ON u.id = p.usuario_id
     JOIN perfiles pf ON pf.usuario_id = u.id
     LEFT JOIN fotos f ON f.usuario_id = u.id AND f.es_principal = true AND f.estado_moderacion <> 'rechazada'
     WHERE p.expira_en > now() AND u.estado_cuenta = 'activo'
       AND (p.usuario_id = $1 OR pf.sexo = $2::text)
       AND p.usuario_id NOT IN (SELECT bloqueado_id FROM bloqueos WHERE usuario_id = $1)
       AND p.usuario_id NOT IN (SELECT usuario_id FROM bloqueos WHERE bloqueado_id = $1)
     ORDER BY p.creado_en DESC LIMIT 50`,
    [miId, buscado]
  );
  return res.json(rows);
}

async function publicacionVisible(id, miId) {
  const { rows } = await db.query(
    `SELECT p.id, p.usuario_id FROM publicaciones p JOIN usuarios u ON u.id = p.usuario_id
     WHERE p.id = $1 AND p.expira_en > now() AND u.estado_cuenta = 'activo'`, [id]
  );
  if (rows.length === 0) return null;
  if (rows[0].usuario_id !== miId && !(await sonCompatibles(miId, rows[0].usuario_id))) return null;
  return rows[0];
}

// Me gusta / quitar me gusta. Al llegar a N me gusta el autor gana monedas (una sola vez por publicacion).
async function alternarMeGusta(req, res) {
  const miId = req.usuario.id;
  const post = await publicacionVisible(req.params.id, miId);
  if (!post) return res.status(404).json({ error: 'La publicación ya no está disponible' });
  if (post.usuario_id === miId) return res.status(400).json({ error: 'No puedes darle me gusta a tu propia publicación' });

  const quitar = await db.query(`DELETE FROM publicaciones_likes WHERE publicacion_id = $1 AND usuario_id = $2`, [post.id, miId]);
  let meGusta = false;
  if (quitar.rowCount === 0) {
    await db.query(`INSERT INTO publicaciones_likes (publicacion_id, usuario_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [post.id, miId]);
    meGusta = true;
  }
  const { rows: c } = await db.query(`SELECT COUNT(*)::int AS n FROM publicaciones_likes WHERE publicacion_id = $1`, [post.id]);
  const likes = c[0].n;

  let recompensa = 0;
  if (meGusta) {
    const umbral = await cfgNum('likes_para_recompensa', 6);
    const monedas = await cfgNum('monedas_recompensa_likes', 3);
    if (monedas > 0 && likes >= umbral) {
      // UPDATE atomico: solo una vez por publicacion, aunque se den y quiten me gusta
      const r = await db.query(`UPDATE publicaciones SET recompensada = true WHERE id = $1 AND recompensada = false RETURNING usuario_id`, [post.id]);
      if (r.rowCount > 0) {
        recompensa = monedas;
        await db.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [monedas, post.usuario_id]);
        await db.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'recompensa_likes',$3)`,
          [post.usuario_id, monedas, `Publicación con ${umbral} me gusta`]);
        const msg = `🎉 ¡Tu publicación llegó a ${umbral} me gusta! Ganaste ${monedas} monedas.`;
        await notificar(post.usuario_id, msg);
        emitirA(post.usuario_id, 'notificacion:nueva', { mensaje: msg });
      }
    }
  }
  return res.json({ likes, me_gusta: meGusta, recompensa_pagada: recompensa });
}

async function listarComentarios(req, res) {
  const post = await publicacionVisible(req.params.id, req.usuario.id);
  if (!post) return res.status(404).json({ error: 'La publicación ya no está disponible' });
  const { rows } = await db.query(
    `SELECT c.id, c.texto, c.creado_en, u.id AS usuario_id, u.nombre
     FROM publicaciones_comentarios c JOIN usuarios u ON u.id = c.usuario_id
     WHERE c.publicacion_id = $1 ORDER BY c.creado_en ASC LIMIT 100`, [post.id]
  );
  return res.json(rows);
}

async function comentar(req, res) {
  const post = await publicacionVisible(req.params.id, req.usuario.id);
  if (!post) return res.status(404).json({ error: 'La publicación ya no está disponible' });
  const texto = String(req.body.texto || '').trim().slice(0, 300);
  if (!texto) return res.status(400).json({ error: 'Escribe un comentario' });
  const { rows } = await db.query(
    `INSERT INTO publicaciones_comentarios (publicacion_id, usuario_id, texto) VALUES ($1,$2,$3)
     RETURNING id, texto, creado_en, usuario_id`, [post.id, req.usuario.id, texto]
  );
  const { rows: u } = await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [req.usuario.id]);
  return res.status(201).json({ ...rows[0], nombre: u[0].nombre });
}

async function eliminarMiPublicacion(req, res) {
  const { rows } = await db.query(`DELETE FROM publicaciones WHERE id = $1 AND usuario_id = $2 RETURNING ruta_archivo`, [req.params.id, req.usuario.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Publicación no encontrada' });
  borrarArchivo(rows[0].ruta_archivo);
  return res.json({ mensaje: 'Publicación eliminada' });
}

/* ---------- Admin ---------- */
async function adminListar(req, res) {
  const { rows } = await db.query(
    `SELECT p.id, p.tipo, p.ruta_archivo, p.texto, p.creado_en, p.expira_en, u.id AS autor_id, u.nombre,
            (SELECT COUNT(*)::int FROM publicaciones_likes l WHERE l.publicacion_id = p.id) AS likes,
            (SELECT COUNT(*)::int FROM publicaciones_comentarios c WHERE c.publicacion_id = p.id) AS comentarios
     FROM publicaciones p JOIN usuarios u ON u.id = p.usuario_id
     WHERE p.expira_en > now() ORDER BY p.creado_en DESC LIMIT 100`
  );
  return res.json(rows);
}

async function adminEliminar(req, res) {
  const { rows } = await db.query(
    `DELETE FROM publicaciones WHERE id = $1 RETURNING ruta_archivo, usuario_id`, [req.params.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Publicación no encontrada' });
  borrarArchivo(rows[0].ruta_archivo);
  const { rows: u } = await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [rows[0].usuario_id]);
  await db.query(
    `INSERT INTO acciones_admin (admin_id, usuario_afectado_id, usuario_afectado_nombre, accion, motivo) VALUES ($1,$2,$3,'eliminar_publicacion',$4)`,
    [req.usuario.id, rows[0].usuario_id, u[0]?.nombre || null, req.body?.motivo || null]
  );
  await notificar(rows[0].usuario_id, 'El administrador eliminó una de tus publicaciones por incumplir las reglas de la plataforma.');
  return res.json({ mensaje: 'Publicación eliminada' });
}

module.exports = {
  crearPublicacion, listarMural, alternarMeGusta, listarComentarios, comentar,
  eliminarMiPublicacion, adminListar, adminEliminar,
};
