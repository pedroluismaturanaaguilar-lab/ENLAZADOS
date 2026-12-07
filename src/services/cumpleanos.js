const db = require('../config/db');
const { emitirA } = require('../config/io');
const { fechaBogota } = require('./temporadas');

async function felicitarCumpleanos(){
  const fecha=fechaBogota(), mesDia=fecha.slice(5);
  const {rows}=await db.query(`SELECT u.id,u.nombre FROM usuarios u JOIN perfiles p ON p.usuario_id=u.id
    WHERE u.rol='usuario' AND u.estado_cuenta='activo' AND p.fecha_nacimiento IS NOT NULL
      AND to_char(p.fecha_nacimiento,'MM-DD')=$1`,[mesDia]);
  for(const usuario of rows){
    const mensaje=`🎂 ¡Feliz cumpleaños, ${usuario.nombre}! 🎉 Que tengas un día maravilloso lleno de alegría y buenos momentos. ¡Te desea ENLAZADOS!`;
    const client=await db.pool.connect();
    try{
      await client.query('BEGIN');
      const guardado=await client.query(`INSERT INTO felicitaciones_cumpleanos(usuario_id,fecha) VALUES($1,$2::date)
        ON CONFLICT DO NOTHING RETURNING usuario_id`,[usuario.id,fecha]);
      if(guardado.rowCount){
        await client.query(`INSERT INTO notificaciones(usuario_id,mensaje) VALUES($1,$2)`,[usuario.id,mensaje]);
        await client.query('COMMIT');
        emitirA(usuario.id,'notificacion:nueva',{mensaje});
      } else await client.query('ROLLBACK');
    }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(rows.length)console.log(`[cumpleaños] felicitaciones enviadas: ${rows.length}`);
}
module.exports={felicitarCumpleanos};
