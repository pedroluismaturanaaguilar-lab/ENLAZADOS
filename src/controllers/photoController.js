const path = require('path');
const fs = require('fs');
const db = require('../config/db');
const { responderError } = require('../services/errores');

// Maximo de fotos por usuario (pedido: 3). Fijo para que un .env viejo no lo cambie.
const MAX_PHOTOS = 10;

async function borrarArchivoSiNoCompartido(ruta){
  const {rows}=await db.query(`SELECT 1 FROM fotos WHERE ruta_archivo=$1
    UNION ALL SELECT 1 FROM publicaciones WHERE ruta_archivo=$1 LIMIT 1`,[ruta]);
  if(!rows.length){const archivo=path.resolve(__dirname,'../../',...ruta.split('/').filter(Boolean));fs.unlink(archivo,()=>{});}
}

async function subirFoto(req, res) {
  if (!req.file) return res.status(400).json({ error: 'No se recibio ningun archivo' });

  const { rows } = await db.query(`SELECT COUNT(*)::int AS total FROM fotos WHERE usuario_id = $1`, [req.usuario.id]);
  if (rows[0].total >= MAX_PHOTOS) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: `Máximo ${MAX_PHOTOS} fotos en la galería` });
  }

  const { rows: princ } = await db.query(`SELECT 1 FROM fotos WHERE usuario_id = $1 AND es_principal = true`, [req.usuario.id]);
  const esPrincipal = princ.length === 0; // si no hay principal (primera foto o se borro), esta lo es
  const rutaRelativa = `/uploads/photos/${req.file.filename}`;
  const insertado = await db.query(
    `INSERT INTO fotos (usuario_id, ruta_archivo, es_principal, orden)
     VALUES ($1,$2,$3,$4) RETURNING id, ruta_archivo, es_principal, orden, estado_moderacion`,
    [req.usuario.id, rutaRelativa, esPrincipal, rows[0].total]
  );
  return res.status(201).json(insertado.rows[0]);
}

async function reemplazarFoto(req,res){
  if(!req.file)return res.status(400).json({error:'No se recibió ninguna foto'});
  const {rows}=await db.query('SELECT ruta_archivo FROM fotos WHERE id=$1 AND usuario_id=$2',[req.params.id,req.usuario.id]);
  if(!rows.length){fs.unlink(req.file.path,()=>{});return res.status(404).json({error:'Foto no encontrada'});}
  const nueva=`/uploads/photos/${req.file.filename}`;
  const actualizada=await db.query(`UPDATE fotos SET ruta_archivo=$1,estado_moderacion='pendiente',creado_en=now()
    WHERE id=$2 AND usuario_id=$3 RETURNING id,ruta_archivo,es_principal,orden,estado_moderacion`,[nueva,req.params.id,req.usuario.id]);
  if(!actualizada.rowCount){fs.unlink(req.file.path,()=>{});return res.status(404).json({error:'Foto no encontrada'});}
  const anterior=path.resolve(__dirname,'../../',rows[0].ruta_archivo.replace(/^\/+/,''));
  fs.unlink(anterior,()=>{});
  return res.json(actualizada.rows[0]);
}

async function miIdentidad(req,res){
  const {rows}=await db.query('SELECT tipo,ruta_archivo FROM fotos_identidad WHERE usuario_id=$1',[req.usuario.id]);
  const resultado={foto_perfil:null,foto_portada:null};
  for(const row of rows)resultado[row.tipo==='perfil'?'foto_perfil':'foto_portada']=row.ruta_archivo;
  return res.json(resultado);
}

async function actualizarIdentidad(req,res){
  const tipo=req.params.tipo;
  if(!['perfil','portada'].includes(tipo)){if(req.file)fs.unlink(req.file.path,()=>{});return res.status(400).json({error:'Tipo de fotografía no válido'});}
  if(!req.file)return res.status(400).json({error:'Selecciona una imagen'});
  const ruta=`/uploads/photos/${req.file.filename}`;
  const client=await db.pool.connect();let anterior=null;
  try{
    await client.query('BEGIN');
    const prev=await client.query('SELECT ruta_archivo FROM fotos_identidad WHERE usuario_id=$1 AND tipo=$2 FOR UPDATE',[req.usuario.id,tipo]);
    anterior=prev.rows[0]?.ruta_archivo||null;
    await client.query(`INSERT INTO fotos_identidad(usuario_id,tipo,ruta_archivo) VALUES($1,$2,$3)
      ON CONFLICT(usuario_id,tipo) DO UPDATE SET ruta_archivo=EXCLUDED.ruta_archivo,actualizado_en=now()`,[req.usuario.id,tipo,ruta]);
    await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');fs.unlink(req.file.path,()=>{});throw e;}finally{client.release();}
  if(anterior)await borrarArchivoSiNoCompartido(anterior);
  return res.json({tipo,ruta_archivo:ruta});
}

async function eliminarIdentidad(req,res){
  const tipo=req.params.tipo;
  if(!['perfil','portada'].includes(tipo))return res.status(400).json({error:'Tipo de fotografía no válido'});
  const {rows}=await db.query('DELETE FROM fotos_identidad WHERE usuario_id=$1 AND tipo=$2 RETURNING ruta_archivo',[req.usuario.id,tipo]);
  if(!rows.length)return res.status(404).json({error:'No hay una imagen para eliminar'});
  await borrarArchivoSiNoCompartido(rows[0].ruta_archivo);
  return res.json({ok:true});
}

async function misFotos(req, res) {
  const { rows } = await db.query(
    `SELECT id, ruta_archivo, es_principal, orden, estado_moderacion FROM fotos WHERE usuario_id = $1 ORDER BY orden`,
    [req.usuario.id]
  );
  return res.json(rows);
}

async function marcarPrincipal(req, res) {
  const { id } = req.params;
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT id FROM fotos WHERE id = $1 AND usuario_id = $2`, [id, req.usuario.id]);
    if (rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Foto no encontrada' }); }
    await client.query(`UPDATE fotos SET es_principal = false WHERE usuario_id = $1`, [req.usuario.id]);
    await client.query(`UPDATE fotos SET es_principal = true WHERE id = $1`, [id]);
    await client.query('COMMIT');
    return res.json({ mensaje: 'Foto principal actualizada' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return responderError(res, err, 'Error al actualizar la foto principal');
  } finally {
    client.release();
  }
}

async function eliminarFoto(req, res) {
  const { id } = req.params;
  const { rows } = await db.query(`SELECT ruta_archivo FROM fotos WHERE id = $1 AND usuario_id = $2`, [id, req.usuario.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Foto no encontrada' });
  const { rows: info } = await db.query(`SELECT es_principal FROM fotos WHERE id = $1`, [id]);
  await db.query(`DELETE FROM fotos WHERE id = $1`, [id]);
  if (info[0]?.es_principal) {
    // la foto principal se borro: la siguiente pasa a ser la principal
    await db.query(
      `UPDATE fotos SET es_principal = true
       WHERE id = (SELECT id FROM fotos WHERE usuario_id = $1 ORDER BY orden, creado_en LIMIT 1)`,
      [req.usuario.id]
    );
  }
  const identidad=await db.query('SELECT 1 FROM fotos_identidad WHERE ruta_archivo=$1 LIMIT 1',[rows[0].ruta_archivo]);
  if(!identidad.rows.length)fs.unlink(path.join(__dirname, '../../', rows[0].ruta_archivo), () => {});
  return res.json({ mensaje: 'Foto eliminada' });
}

module.exports = { subirFoto, reemplazarFoto, miIdentidad, actualizarIdentidad, eliminarIdentidad, misFotos, marcarPrincipal, eliminarFoto };
