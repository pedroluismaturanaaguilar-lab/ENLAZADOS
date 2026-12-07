const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('../config/db');
const { responderError } = require('../services/errores');
const { validarPassword, cifrar } = require('../services/seguridad');

const MIN_AGE = Number(process.env.MIN_AGE) || 18;

function calcularEdad(fechaNacimiento) {
  const hoy = new Date();
  const nacimiento = new Date(fechaNacimiento);
  let edad = hoy.getFullYear() - nacimiento.getFullYear();
  const m = hoy.getMonth() - nacimiento.getMonth();
  if (m < 0 || (m === 0 && hoy.getDate() < nacimiento.getDate())) edad--;
  return edad;
}

// El token lleva la "version" de sesion del usuario: al cambiar o restablecer su contraseña la version sube
// y TODOS los tokens anteriores dejan de servir (aunque alguien los haya robado).
function firmarToken(usuario) {
  return jwt.sign({ id: usuario.id, rol: usuario.rol, tv: usuario.token_version || 0 }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '3d',
  });
}

function sexoOpuesto(sexo) {
  if (sexo === 'hombre') return 'mujer';
  if (sexo === 'mujer') return 'hombre';
  return null; // "otro" -> sin filtro automatico, se puede ajustar luego en Ajustes
}

async function registrar(req, res) {
  const {
    nombre, correo, telefono, nombre_usuario, password, confirmar_password,
    fecha_nacimiento, sexo, estatura_cm, color_piel, descripcion, intereses,
    departamento, ciudad, municipio, barrio, corregimiento, cedula, acepta_terminos,
  } = req.body;

  if (!nombre || !password || !confirmar_password) {
    return res.status(400).json({ error: 'Nombre y contraseña son obligatorios' });
  }
  if (!correo && !telefono && !nombre_usuario) {
    return res.status(400).json({ error: 'Debes indicar correo, telefono o nombre de usuario' });
  }
  if (password !== confirmar_password) {
    return res.status(400).json({ error: 'Las contraseñas no coinciden' });
  }
  const errPass = validarPassword(password, [nombre_usuario, correo, nombre]);
  if (errPass) return res.status(400).json({ error: errPass });
  if (!fecha_nacimiento) {
    return res.status(400).json({ error: 'La fecha de nacimiento es obligatoria' });
  }
  if (calcularEdad(fecha_nacimiento) < MIN_AGE) {
    return res.status(400).json({ error: `Debes tener al menos ${MIN_AGE} años para registrarte` });
  }
  if (acepta_terminos !== true) {
    return res.status(400).json({ error: 'Debes aceptar los terminos y condiciones para continuar' });
  }
  const cedulaNormalizada = String(cedula || '').replace(/[\s.]/g, '');
  if (cedulaNormalizada && !/^\d{5,15}$/.test(cedulaNormalizada)) return res.status(400).json({ error: 'La cédula debe tener entre 5 y 15 números; también puedes dejarla vacía' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const existente = await client.query(
      `SELECT id FROM usuarios WHERE (correo IS NOT NULL AND correo = $1)
         OR (telefono IS NOT NULL AND telefono = $2)
         OR (nombre_usuario IS NOT NULL AND nombre_usuario = $3)`,
      [correo || null, telefono || null, nombre_usuario || null]
    );
    if (existente.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ese correo, teléfono o usuario ya está registrado' });
    }

    // Cuentas eliminadas por el admin dejan el correo/telefono inutilizados
    const bloqueado = await client.query(
      `SELECT tipo FROM identificadores_bloqueados WHERE valor = $1 OR valor = $2`,
      [correo || null, telefono || null]
    );
    if (bloqueado.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ese correo o teléfono no se puede volver a utilizar para registrarse' });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const { rows } = await client.query(
      `INSERT INTO usuarios (nombre, correo, telefono, nombre_usuario, password_hash, acepto_terminos, acepto_terminos_en, prueba_desde, prueba_hasta)
       VALUES ($1,$2,$3,$4,$5, true, now(), (now() AT TIME ZONE 'America/Bogota')::date, ((now() AT TIME ZONE 'America/Bogota')::date + interval '2 months')::date) RETURNING id, rol, prueba_desde, prueba_hasta`,
      [nombre, correo || null, telefono || null, nombre_usuario || null, passwordHash]
    );
    const usuario = rows[0];

    await client.query(
      `INSERT INTO perfiles (usuario_id, fecha_nacimiento, sexo, busca_sexo, estatura_cm, color_piel,
         descripcion, intereses, departamento, ciudad, municipio, barrio, corregimiento, cedula)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [usuario.id, fecha_nacimiento, sexo || null, sexoOpuesto(sexo), estatura_cm || null,
        color_piel || null, descripcion || null, intereses || null,
        departamento || null, ciudad || null, municipio || null, barrio || null, corregimiento || null,
        cedulaNormalizada ? cifrar(cedulaNormalizada) : null]
    );

    await client.query(`INSERT INTO ubicaciones (usuario_id) VALUES ($1)`, [usuario.id]);
    await client.query(`INSERT INTO notificaciones (usuario_id, mensaje) VALUES ($1,$2)`, [usuario.id, `¡Disfruta tus dos meses gratis! Tu periodo comienza el ${usuario.prueba_desde} y termina el ${usuario.prueba_hasta}. ¡Disfrútalo!`]);

    await client.query('COMMIT');
    const token = firmarToken(usuario);
    return res.status(201).json({ token, prueba_desde: usuario.prueba_desde, prueba_hasta: usuario.prueba_hasta, mensaje: '¡Recibiste dos meses gratis para disfrutar todas las funciones de Enlazados!' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return responderError(res, err, 'Error al registrar el usuario');
  } finally {
    client.release();
  }
}

// Intentos fallidos: tras 5 errores seguidos la cuenta se bloquea 15 minutos (frena adivinar contraseñas)
const HASH_FALSO = bcrypt.hashSync('contraseña-falsa-para-igualar-tiempos', 12);
const MAX_INTENTOS = 5;
const MINUTOS_BLOQUEO = 15;

async function login(req, res) {
  const { identificador, password } = req.body || {};
  if (typeof identificador !== 'string' || typeof password !== 'string' || !identificador || !password) {
    return res.status(400).json({ error: 'Identificador y contraseña son obligatorios' });
  }
  if (identificador.length > 150 || password.length > 200) return res.status(400).json({ error: 'Datos no válidos' });

  const { rows } = await db.query(
    `SELECT id, password_hash, rol, estado_cuenta, debe_cambiar_password, token_version, intentos_fallidos, bloqueo_hasta
     FROM usuarios WHERE correo = $1 OR telefono = $1 OR nombre_usuario = $1`,
    [identificador]
  );
  const usuario = rows[0];
  if (!usuario) {
    await bcrypt.compare(password, HASH_FALSO); // mismo tiempo de respuesta que con un usuario real
    return res.status(401).json({ error: 'Credenciales invalidas' });
  }

  if (usuario.bloqueo_hasta && new Date(usuario.bloqueo_hasta) > new Date()) {
    const min = Math.ceil((new Date(usuario.bloqueo_hasta) - Date.now()) / 60000);
    return res.status(429).json({ error: `Demasiados intentos fallidos. Intenta de nuevo en ${min} minuto(s).` });
  }

  const coincide = await bcrypt.compare(password, usuario.password_hash);
  if (!coincide) {
    const intentos = usuario.intentos_fallidos + 1;
    if (intentos >= MAX_INTENTOS) {
      await db.query(`UPDATE usuarios SET intentos_fallidos = 0, bloqueo_hasta = now() + make_interval(mins => $1) WHERE id = $2`, [MINUTOS_BLOQUEO, usuario.id]);
      console.warn(`[seguridad] cuenta bloqueada ${MINUTOS_BLOQUEO} min por intentos fallidos: ${usuario.id}`);
    } else {
      await db.query(`UPDATE usuarios SET intentos_fallidos = $1 WHERE id = $2`, [intentos, usuario.id]);
    }
    return res.status(401).json({ error: 'Credenciales invalidas' });
  }

  if (usuario.estado_cuenta === 'bloqueado' || usuario.estado_cuenta === 'suspendido') {
    return res.status(403).json({ error: `Cuenta ${usuario.estado_cuenta}. Contacta al administrador.` });
  }

  await db.query(`UPDATE usuarios SET ultima_conexion = now(), intentos_fallidos = 0, bloqueo_hasta = NULL WHERE id = $1`, [usuario.id]);
  const token = firmarToken(usuario);
  return res.json({ token, rol: usuario.rol, debe_cambiar_password: usuario.debe_cambiar_password });
}

module.exports = { registrar, login, firmarToken };
