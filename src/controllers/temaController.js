const db = require('../config/db');
const { emitirATodos } = require('../config/io');
const { TEMAS, fechasPredeterminadas, fechaBogota, temaAutomatico } = require('../services/temporadas');

const claveFechaValida=(s)=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0,10)===s;
async function leerTema(){const {rows}=await db.query(`SELECT valor FROM configuracion_plataforma WHERE clave='tema_temporada'`);return rows[0]?.valor||'ninguno';}
async function listarTemas(){const {rows}=await db.query('SELECT clave,nombre,emoji,color,acento,decoracion FROM temas_plataforma ORDER BY nombre');return rows;}
async function temaPorClave(clave, personalizadas){
  if(!clave||clave==='ninguno')return null;
  if(clave==='automatico')return temaAutomatico(db,new Date(),personalizadas);
  return [...TEMAS,...personalizadas].find(t=>t.clave===clave)||null;
}
async function temaPublico(req,res){
  const [seleccionada,customs]=await Promise.all([leerTema(),listarTemas()]);
  const tema=await temaPorClave(seleccionada,customs);
  return res.json({seleccionada,efectiva:tema?.clave||'ninguno',tema});
}
async function adminTemporadas(req,res){
  const [seleccionada,customs]=await Promise.all([leerTema(),listarTemas()]);
  const hoy=fechaBogota(), anio=Math.max(2000,Math.min(2100,Number(req.query.anio)||Number(hoy.slice(0,4))));
  const {rows}=await db.query(`SELECT tema_clave,inicio::text,fin::text FROM temporadas_fechas WHERE EXTRACT(YEAR FROM inicio)=$1`,[anio]);
  const manual=new Map(rows.map(x=>[x.tema_clave,x]));
  const temporadas=[...TEMAS,...customs].map(t=>{
    const f=manual.get(t.clave)||fechasPredeterminadas(t.clave,anio);
    return {...t,anio,inicio:f?.inicio||'',fin:f?.fin||'',programacion:!!t.programacion};
  });
  const tema=await temaPorClave(seleccionada,customs);
  return res.json({seleccionada,efectiva:tema?.clave||'ninguno',temporadas,anio});
}
async function adminCambiarTemporada(req,res){
  const clave=String(req.body?.tema||'');
  if(!['ninguno','automatico',...TEMAS.map(t=>t.clave)].includes(clave)){
    const {rows}=await db.query('SELECT clave FROM temas_plataforma WHERE clave=$1',[clave]);
    if(!rows.length)return res.status(400).json({error:'Temática no válida.'});
  }
  await db.query(`INSERT INTO configuracion_plataforma(clave,valor,descripcion) VALUES('tema_temporada',$1,'Temática global de la plataforma') ON CONFLICT(clave) DO UPDATE SET valor=EXCLUDED.valor`,[clave]);
  const customs=await listarTemas(), tema=await temaPorClave(clave,customs);
  emitirATodos('tema:cambio',{tema});
  return res.json({ok:true,tema:tema?.clave||'ninguno'});
}
async function adminGuardarFechas(req,res){
  const clave=String(req.params.clave||'');
  const existe=TEMAS.some(t=>t.clave===clave)||(await db.query('SELECT 1 FROM temas_plataforma WHERE clave=$1',[clave])).rows.length>0;
  if(!existe)return res.status(404).json({error:'No se encontró esa temática.'});
  const inicio=String(req.body?.inicio||''), fin=String(req.body?.fin||'');
  const anio=Number(inicio.slice(0,4));
  if(!claveFechaValida(inicio)||!claveFechaValida(fin)||fin<inicio||anio<2000||anio>2100||Number(fin.slice(0,4))>anio+1){
    return res.status(400).json({error:'Indica fechas válidas; el inicio debe pertenecer al año seleccionado y el fin no puede superar el año siguiente.'});
  }
  const client=await db.pool.connect();
  try{
    await client.query('BEGIN');
    await client.query(`DELETE FROM temporadas_fechas WHERE tema_clave=$1 AND EXTRACT(YEAR FROM inicio)=$2`,[clave,anio]);
    await client.query(`INSERT INTO temporadas_fechas(tema_clave,inicio,fin) VALUES($1,$2::date,$3::date)`,[clave,inicio,fin]);
    await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  return res.json({ok:true});
}
async function adminCrearTemporada(req,res){
  const nombre=String(req.body?.nombre||'').trim().slice(0,50);
  const clave=String(req.body?.clave||nombre.toLowerCase().replace(/\s+/g,'_')).toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,40);
  const emoji=String(req.body?.emoji||'✨').slice(0,8), decoracion=String(req.body?.decoracion||emoji).slice(0,32);
  const {color,acento}=req.body||{}; const hex=v=>typeof v==='string'&&/^#[0-9a-fA-F]{6}$/.test(v);
  if(!nombre||!clave||TEMAS.some(t=>t.clave===clave)||!hex(color)||!hex(acento))return res.status(400).json({error:'Nombre, clave y colores válidos son obligatorios.'});
  try{await db.query('INSERT INTO temas_plataforma(clave,nombre,emoji,color,acento,decoracion) VALUES($1,$2,$3,$4,$5,$6)',[clave,nombre,emoji,color,acento,decoracion]);}
  catch(e){if(e.code==='23505')return res.status(409).json({error:'Ya existe una temática con esa clave.'});throw e;}
  return res.status(201).json({ok:true});
}
module.exports={temaPublico,adminTemporadas,adminCambiarTemporada,adminGuardarFechas,adminCrearTemporada};
