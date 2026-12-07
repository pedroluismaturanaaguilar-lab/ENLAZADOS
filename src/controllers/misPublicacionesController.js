const fs=require('fs');
const path=require('path');
const db=require('../config/db');

async function listarMias(req,res){
  const {rows}=await db.query(`SELECT id,ruta_archivo,tipo,texto,creado_en FROM publicaciones
    WHERE usuario_id=$1 ORDER BY creado_en DESC,id DESC`,[req.usuario.id]);
  return res.json(rows);
}
async function eliminarMia(req,res){
  const {rows}=await db.query(`DELETE FROM publicaciones WHERE id=$1 AND usuario_id=$2 RETURNING ruta_archivo`,[req.params.id,req.usuario.id]);
  if(!rows.length)return res.status(404).json({error:'No se encontró una publicación tuya con ese identificador.'});
  const archivo=path.resolve(__dirname,'../../',...rows[0].ruta_archivo.split('/').filter(Boolean));
  fs.unlink(archivo,()=>{});
  return res.json({ok:true});
}
module.exports={listarMias,eliminarMia};
