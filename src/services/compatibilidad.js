// Regla de la plataforma: hombre <-> mujer. Un hombre solo ve/contacta mujeres
// y una mujer solo ve/contacta hombres. (Quien eligio "otro" solo coincide con "otro".)
// Se aplica en: Conocer, sugerencias, conectados, solicitudes de amistad,
// chat, perfiles, mural y videollamada aleatoria.
const db = require('../config/db');

const OPUESTO = { hombre: 'mujer', mujer: 'hombre', otro: 'otro' };

// Sexo que debe tener la gente que YO puedo ver (null = nadie)
async function sexoBuscado(usuarioId) {
  const { rows } = await db.query(`SELECT sexo FROM perfiles WHERE usuario_id = $1`, [usuarioId]);
  return OPUESTO[rows[0]?.sexo] || null;
}

async function sonCompatibles(a, b) {
  const { rows } = await db.query(
    `SELECT 1 FROM perfiles pa, perfiles pb
     WHERE pa.usuario_id = $1 AND pb.usuario_id = $2
       AND ((pa.sexo = 'hombre' AND pb.sexo = 'mujer')
         OR (pa.sexo = 'mujer' AND pb.sexo = 'hombre')
         OR (pa.sexo = 'otro' AND pb.sexo = 'otro'))`,
    [a, b]
  );
  return rows.length > 0;
}

// Compatibles y sin bloqueo en ninguna direccion
async function puedenInteractuar(a, b) {
  if (!(await sonCompatibles(a, b))) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM bloqueos WHERE (usuario_id = $1 AND bloqueado_id = $2) OR (usuario_id = $2 AND bloqueado_id = $1)`,
    [a, b]
  );
  return rows.length === 0;
}

module.exports = { sexoBuscado, sonCompatibles, puedenInteractuar };
