const db = require('../config/db');
const { estaConectado, idsConectados } = require('../config/presencia');
const { sexoBuscado } = require('../services/compatibilidad');

// Misma filosofia que en sugerencias de amigos: la ciudad y el sexo
// buscado PRIORIZAN el orden, no excluyen con WHERE. Asi "Conocer" nunca
// aparece vacio solo porque dos perfiles de prueba quedaron con la ciudad
// escrita distinto, o porque "busca_sexo" no se definio.
async function conocer(req, res) {
  const miId = req.usuario.id;
  const { rows: miPerfil } = await db.query(`SELECT ciudad FROM perfiles WHERE usuario_id = $1`, [miId]);
  const miCiudad = miPerfil[0]?.ciudad || null;
  const miBuscaSexo = await sexoBuscado(miId); // hombre->mujer, mujer->hombre (estricto)

  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.ultima_conexion, p.sexo, p.ciudad, p.descripcion,
            f.ruta_archivo AS foto_principal,
            (p.ciudad IS NOT NULL AND LOWER(TRIM(p.ciudad)) = LOWER(TRIM($2))) AS misma_ciudad
     FROM usuarios u
     JOIN perfiles p ON p.usuario_id = u.id
     LEFT JOIN LATERAL (SELECT COALESCE((SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=u.id AND fi.tipo='perfil'),(SELECT fg.ruta_archivo FROM fotos fg WHERE fg.usuario_id=u.id AND fg.es_principal=true AND fg.estado_moderacion<>'rechazada' LIMIT 1)) AS ruta_archivo) f ON true
     WHERE u.id <> $1
       AND u.estado_cuenta = 'activo'
       AND u.id NOT IN (SELECT bloqueado_id FROM bloqueos WHERE usuario_id = $1)
       AND u.id NOT IN (SELECT usuario_id FROM bloqueos WHERE bloqueado_id = $1)
       AND u.id NOT IN (SELECT CASE WHEN usuario1_id=$1 THEN usuario2_id ELSE usuario1_id END FROM amistades WHERE usuario1_id=$1 OR usuario2_id=$1)
       AND NOT EXISTS (SELECT 1 FROM solicitudes_amistad s WHERE s.estado='pendiente' AND ((s.solicitante_id=$1 AND s.receptor_id=u.id) OR (s.receptor_id=$1 AND s.solicitante_id=u.id)))
       AND p.sexo = $3::text
     ORDER BY
       misma_ciudad DESC,
       u.ultima_conexion DESC NULLS LAST
     LIMIT 40`,
    [miId, miCiudad, miBuscaSexo]
  );

  const ahora = Date.now();
  return res.json(rows.map((u) => {
    return {
      ...u,
      en_linea: estaConectado(u.id),
      distancia_aproximada: u.misma_ciudad ? u.ciudad : (u.ciudad || 'Ubicación no indicada'),
    };
  }));
}

async function conectados(req, res) {
  const ids = idsConectados().filter((id) => id !== req.usuario.id);
  if (ids.length === 0) return res.json([]);
  const buscado = await sexoBuscado(req.usuario.id);
  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.ultima_conexion, p.sexo, p.ciudad, p.descripcion,
            f.ruta_archivo AS foto_principal
     FROM usuarios u
     JOIN perfiles p ON p.usuario_id = u.id
     LEFT JOIN LATERAL (SELECT COALESCE((SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=u.id AND fi.tipo='perfil'),(SELECT fg.ruta_archivo FROM fotos fg WHERE fg.usuario_id=u.id AND fg.es_principal=true AND fg.estado_moderacion<>'rechazada' LIMIT 1)) AS ruta_archivo) f ON true
     WHERE u.id = ANY($1::uuid[]) AND u.estado_cuenta = 'activo'
       AND u.id NOT IN (SELECT bloqueado_id FROM bloqueos WHERE usuario_id = $2)
       AND u.id NOT IN (SELECT usuario_id FROM bloqueos WHERE bloqueado_id = $2)
       AND p.sexo = $3::text
     ORDER BY u.nombre LIMIT 50`,
    [ids, req.usuario.id, buscado]
  );
  return res.json(rows.map((u) => ({ ...u, en_linea: true })));
}

module.exports = { conocer, conectados };
