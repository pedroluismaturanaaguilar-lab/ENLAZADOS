/**
 * Uso (con el contenedor corriendo):
 *   docker compose exec app node src/scripts/crear-admin.js crear correo@ejemplo.com "Nombre Admin"
 *   docker compose exec app node src/scripts/crear-admin.js promover correo@ejemplo.com
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../config/db');

function generarPasswordTemporal() {
  const alfabeto = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let pass = '';
  for (let i = 0; i < 12; i++) pass += alfabeto[crypto.randomInt(0, alfabeto.length)];
  return pass;
}

async function crearAdmin(correo, nombre) {
  if (!correo) throw new Error('Debes indicar un correo: crear-admin.js crear correo@ejemplo.com "Nombre"');

  const existente = await db.query(`SELECT id FROM usuarios WHERE correo = $1`, [correo]);
  if (existente.rows.length > 0) {
    throw new Error('Ya existe un usuario con ese correo. Usa "promover" en su lugar.');
  }

  const passwordTemporal = generarPasswordTemporal();
  const hash = await bcrypt.hash(passwordTemporal, 12);

  const { rows } = await db.query(
    `INSERT INTO usuarios (nombre, correo, password_hash, rol, debe_cambiar_password, acepto_terminos, acepto_terminos_en)
     VALUES ($1,$2,$3,'admin', true, true, now()) RETURNING id`,
    [nombre || 'Administrador', correo, hash]
  );
  await db.query(`INSERT INTO perfiles (usuario_id, fecha_nacimiento) VALUES ($1, '2000-01-01')`, [rows[0].id]);

  console.log('\n=========================================');
  console.log('  ADMINISTRADOR CREADO');
  console.log('=========================================');
  console.log(`  Correo:              ${correo}`);
  console.log(`  Contraseña temporal: ${passwordTemporal}`);
  console.log('=========================================');
  console.log('  Guárdala ahora, no se vuelve a mostrar.');
  console.log('  Al entrar a /admin por primera vez, te pedirá cambiarla.\n');
}

// Crea un admin con usuario/contraseña fijos que el propio dueño del
// proyecto pidió para sus pruebas: usuario "admin", contraseña "admin123".
// No se fuerza el cambio de contraseña (el usuario dijo que la cambia el
// cuando quiera desde Ajustes del admin). No crea esto si ya existe.
async function crearAdminRapido() {
  if (process.env.NODE_ENV === 'production') {
    console.error('\n❌ El comando "rapido" (admin / admin123) NO está disponible en producción: es una contraseña conocida.');
    console.error('   Usa las variables ADMIN_EMAIL y ADMIN_INITIAL_PASSWORD, o el comando "crear" (genera una contraseña temporal segura).\n');
    process.exitCode = 1;
    return;
  }
  const existente = await db.query(`SELECT id FROM usuarios WHERE nombre_usuario = 'admin'`);
  if (existente.rows.length > 0) {
    console.log('\nYa existe un usuario con nombre_usuario "admin". No se creó uno nuevo.');
    console.log('Si quieres resetear su contraseña a "admin123", dímelo y te doy el comando.\n');
    return;
  }

  const hash = await bcrypt.hash('admin123', 12);
  const { rows } = await db.query(
    `INSERT INTO usuarios (nombre, nombre_usuario, password_hash, rol, debe_cambiar_password, acepto_terminos, acepto_terminos_en)
     VALUES ('Administrador', 'admin', $1, 'admin', false, true, now()) RETURNING id`,
    [hash]
  );
  await db.query(`INSERT INTO perfiles (usuario_id, fecha_nacimiento) VALUES ($1, '2000-01-01')`, [rows[0].id]);

  console.log('\n=========================================');
  console.log('  ADMINISTRADOR CREADO (credenciales fijas de prueba)');
  console.log('=========================================');
  console.log('  Usuario:     admin');
  console.log('  Contraseña:  admin123');
  console.log('=========================================');
  console.log('  Cámbiala cuando quieras desde el panel admin → Configuración.');
  console.log('  Recuerda que esto es solo para pruebas: no la dejes así en producción.\n');
}

async function promoverAdmin(correo) {
  if (!correo) throw new Error('Debes indicar un correo: crear-admin.js promover correo@ejemplo.com');
  const { rows } = await db.query(`UPDATE usuarios SET rol = 'admin' WHERE correo = $1 RETURNING id, nombre`, [correo]);
  if (rows.length === 0) {
    throw new Error('No existe ningún usuario registrado con ese correo. Pídele que se registre primero, o usa "crear".');
  }
  console.log(`\n✅ ${rows[0].nombre} (${correo}) ahora tiene rol de administrador.`);
  console.log('   Puede entrar con su contraseña normal en /admin.\n');
}

async function main() {
  const [, , comando, correo, nombre] = process.argv;
  try {
    if (comando === 'crear') await crearAdmin(correo, nombre);
    else if (comando === 'promover') await promoverAdmin(correo);
    else if (comando === 'rapido') await crearAdminRapido();
    else {
      console.log('Uso:');
      console.log('  node src/scripts/crear-admin.js crear <correo> "<nombre>"');
      console.log('  node src/scripts/crear-admin.js promover <correo>');
      console.log('  node src/scripts/crear-admin.js rapido   (usuario: admin / contraseña: admin123)');
    }
  } catch (err) {
    console.error('Error:', err.message);
    process.exitCode = 1;
  } finally {
    await db.pool.end();
  }
}

main();
