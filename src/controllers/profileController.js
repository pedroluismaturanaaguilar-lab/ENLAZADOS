const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { validarPassword, cifrar, descifrar } = require('../services/seguridad');
const { firmarToken } = require('./authController');
const { estaConectado } = require('../config/presencia');
const { sonCompatibles } = require('../services/compatibilidad');

async function miPerfil(req, res) {
  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.correo, u.telefono, u.nombre_usuario, u.rol, u.saldo_monedas, u.creado_en, u.prueba_desde, u.prueba_hasta,
            (u.prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date) AS prueba_activa,
            CASE WHEN u.prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date THEN u.prueba_hasta - (now() AT TIME ZONE 'America/Bogota')::date ELSE 0 END AS dias_prueba_restantes,
            (SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=u.id AND fi.tipo='perfil') AS foto_perfil,
            (SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=u.id AND fi.tipo='portada') AS foto_portada,
            p.fecha_nacimiento, p.cedula, p.sexo, p.busca_sexo, p.estatura_cm, p.color_piel, p.descripcion,
            p.intereses, p.departamento, p.ciudad, p.municipio, p.barrio, p.corregimiento
     FROM usuarios u JOIN perfiles p ON p.usuario_id = u.id
     WHERE u.id = $1`,
    [req.usuario.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Perfil no encontrado' });
  rows[0].cedula = descifrar(rows[0].cedula);
  return res.json(rows[0]);
}

// Campos que se pueden editar y su limite de tamaño. (Solo estos: nada de rol, saldo, estado, etc.)
const LIMITES_TEXTO = { descripcion: 500, intereses: 300, departamento: 100, ciudad: 100, municipio: 100, barrio: 100, corregimiento: 100, color_piel: 30 };

async function actualizarMiPerfil(req, res) {
  const body = req.body || {};
  const set = [];
  const valores = [];
  let i = 1;
  const agregar = (campo, valor) => { set.push(`${campo} = $${i}`); valores.push(valor); i++; };

  const nuevoNombre = body.nombre === undefined ? undefined : (typeof body.nombre === 'string' ? body.nombre.trim().slice(0, 100) : '');
  if (nuevoNombre !== undefined && !nuevoNombre) return res.status(400).json({ error: 'El nombre no puede quedar vacío' });

  for (const [campo, max] of Object.entries(LIMITES_TEXTO)) {
    if (body[campo] === undefined) continue;
    if (body[campo] !== null && typeof body[campo] !== 'string') return res.status(400).json({ error: `El campo ${campo} no es válido` });
    const v = body[campo] === null ? null : body[campo].trim().slice(0, max);
    agregar(campo, v || null);
  }
  if (body.estatura_cm !== undefined) {
    const n = Number(body.estatura_cm);
    if (body.estatura_cm !== null && body.estatura_cm !== '' && !(Number.isInteger(n) && n >= 100 && n <= 250)) return res.status(400).json({ error: 'La estatura debe estar entre 100 y 250 cm' });
    agregar('estatura_cm', body.estatura_cm === null || body.estatura_cm === '' ? null : n);
  }
  if (body.cedula !== undefined) {
    const c = String(body.cedula || '').replace(/[\s.]/g, '');
    if (c && !/^\d{5,15}$/.test(c)) return res.status(400).json({ error: 'La cédula debe tener solo números (entre 5 y 15 dígitos)' });
    agregar('cedula', c ? cifrar(c) : null);       // se guarda CIFRADA: si alguien copia la base de datos no puede leerla
  }
  if (set.length === 0 && nuevoNombre === undefined) return res.status(400).json({ error: 'Nada para actualizar' });

  if (nuevoNombre !== undefined) await db.query(`UPDATE usuarios SET nombre = $1 WHERE id = $2`, [nuevoNombre, req.usuario.id]);

  if (set.length) {
    valores.push(req.usuario.id);
    await db.query(`UPDATE perfiles SET ${set.join(', ')}, actualizado_en = now() WHERE usuario_id = $${i}`, valores);
  }
  return res.json({ mensaje: 'Perfil actualizado' });
}

async function cambiarPassword(req, res) {
  const { password_actual, password_nueva } = req.body || {};
  if (typeof password_actual !== 'string' || typeof password_nueva !== 'string' || !password_actual || !password_nueva) {
    return res.status(400).json({ error: 'Faltan datos' });
  }
  const { rows } = await db.query(`SELECT password_hash, correo, nombre_usuario, nombre, rol FROM usuarios WHERE id = $1`, [req.usuario.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Usuario no encontrado' });
  const u = rows[0];

  const errPass = validarPassword(password_nueva, [u.correo, u.nombre_usuario, u.nombre]);
  if (errPass) return res.status(400).json({ error: errPass });
  if (password_nueva === password_actual) return res.status(400).json({ error: 'La nueva contraseña debe ser distinta a la actual' });
  if (!(await bcrypt.compare(password_actual, u.password_hash))) return res.status(400).json({ error: 'La contraseña actual es incorrecta' });

  const nuevoHash = await bcrypt.hash(password_nueva, 12);
  // token_version + 1: todas las sesiones abiertas (incluida una robada) dejan de servir
  const r = await db.query(`UPDATE usuarios SET password_hash = $1, debe_cambiar_password = false, token_version = token_version + 1 WHERE id = $2 RETURNING token_version`, [nuevoHash, req.usuario.id]);
  return res.json({ mensaje: 'Contraseña actualizada correctamente', token: firmarToken({ id: req.usuario.id, rol: u.rol, token_version: r.rows[0].token_version }) });
}

async function verPerfilPublico(req, res) {
  const { id } = req.params;
  if (id !== req.usuario.id && !(await sonCompatibles(req.usuario.id, id))) {
    return res.status(404).json({ error: 'Perfil no disponible' });
  }
  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.ultima_conexion,
            (SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=u.id AND fi.tipo='perfil') AS foto_perfil,
            (SELECT fi.ruta_archivo FROM fotos_identidad fi WHERE fi.usuario_id=u.id AND fi.tipo='portada') AS foto_portada,
            p.fecha_nacimiento, p.sexo, p.estatura_cm, p.color_piel, p.descripcion,
            p.intereses, p.ciudad, p.barrio, p.corregimiento
     FROM usuarios u JOIN perfiles p ON p.usuario_id = u.id
     WHERE u.id = $1 AND u.estado_cuenta = 'activo'`,
    [id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Perfil no encontrado' });

  const perfil = rows[0];
  if (perfil.fecha_nacimiento) {
    const hoy = new Date();
    const nacimiento = new Date(perfil.fecha_nacimiento);
    perfil.edad = hoy.getFullYear() - nacimiento.getFullYear();
  }
  delete perfil.fecha_nacimiento;

  perfil.en_linea = estaConectado(perfil.id);

  const fotos = await db.query(
    `SELECT id, ruta_archivo, es_principal, orden FROM fotos
     WHERE usuario_id = $1 AND estado_moderacion <> 'rechazada' ORDER BY orden`,
    [id]
  );
  perfil.fotos = fotos.rows;

  return res.json(perfil);
}

module.exports = { miPerfil, actualizarMiPerfil, cambiarPassword, verPerfilPublico };
