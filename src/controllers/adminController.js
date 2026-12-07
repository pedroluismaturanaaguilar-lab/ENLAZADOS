const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { validarPassword } = require('../services/seguridad');
const { firmarToken } = require('./authController');
const { responderError } = require('../services/errores');
const { notificar } = require('./notificationsController');

/* ---------- Dashboard ---------- */
async function dashboard(req, res) {
  const [totales, conectados, bloqueados, fotosPendientes, reportesPendientes, monedasPendientes, comprasPendientes] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS total FROM usuarios`),
    db.query(`SELECT COUNT(*)::int AS total FROM usuarios WHERE ultima_conexion > now() - interval '5 minutes'`),
    db.query(`SELECT COUNT(*)::int AS total FROM usuarios WHERE estado_cuenta IN ('bloqueado','suspendido')`),
    db.query(`SELECT COUNT(*)::int AS total FROM fotos WHERE estado_moderacion = 'pendiente'`),
    db.query(`SELECT COUNT(*)::int AS total FROM reportes WHERE estado = 'pendiente'`),
    db.query(`SELECT COUNT(*)::int AS total FROM solicitudes_monedas WHERE estado = 'pendiente'`),
    db.query(`SELECT COUNT(*)::int AS total FROM compras_monedas WHERE estado = 'pendiente'`),
  ]);
  return res.json({
    usuarios_registrados: totales.rows[0].total,
    usuarios_conectados_recientemente: conectados.rows[0].total,
    usuarios_bloqueados_o_suspendidos: bloqueados.rows[0].total,
    fotos_pendientes_moderacion: fotosPendientes.rows[0].total,
    reportes_pendientes: reportesPendientes.rows[0].total,
    solicitudes_monedas_pendientes: monedasPendientes.rows[0].total,
    compras_monedas_pendientes: comprasPendientes.rows[0].total,
  });
}

/* ---------- Mi password (admin) ---------- */
async function cambiarMiPassword(req, res) {
  const { password_actual, password_nueva } = req.body || {};
  if (typeof password_actual !== 'string' || typeof password_nueva !== 'string' || !password_actual || !password_nueva) return res.status(400).json({ error: 'Faltan datos' });
  const { rows } = await db.query(`SELECT password_hash, correo, nombre_usuario, nombre, rol, token_version FROM usuarios WHERE id = $1`, [req.usuario.id]);
  const u = rows[0];
  const errPass = validarPassword(password_nueva, [u.correo, u.nombre_usuario, u.nombre]);
  if (errPass) return res.status(400).json({ error: errPass });
  if (password_nueva === password_actual) return res.status(400).json({ error: 'La nueva contraseña debe ser distinta a la actual' });
  if (!(await bcrypt.compare(password_actual, u.password_hash))) return res.status(400).json({ error: 'La contraseña actual es incorrecta' });

  const nuevoHash = await bcrypt.hash(password_nueva, 12);
  // token_version + 1: cualquier sesion anterior (por ejemplo una robada) deja de servir
  const r = await db.query(`UPDATE usuarios SET password_hash = $1, debe_cambiar_password = false, token_version = token_version + 1 WHERE id = $2 RETURNING token_version`, [nuevoHash, req.usuario.id]);
  const token = firmarToken({ id: req.usuario.id, rol: u.rol, token_version: r.rows[0].token_version });
  return res.json({ mensaje: 'Contraseña actualizada', token });
}

/* ---------- Usuarios ---------- */
async function listarUsuarios(req, res) {
  const { busqueda, estado } = req.query;
  const condiciones = [];
  const valores = [];
  let i = 1;
  if (busqueda) {
    condiciones.push(`(u.nombre ILIKE $${i} OR u.correo ILIKE $${i} OR u.telefono ILIKE $${i} OR u.nombre_usuario ILIKE $${i})`);
    valores.push(`%${busqueda}%`); i++;
  }
  if (estado) { condiciones.push(`u.estado_cuenta = $${i}`); valores.push(estado); i++; }
  const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT u.id, u.nombre, u.correo, u.telefono, u.nombre_usuario, u.rol, u.estado_cuenta,
            u.creado_en, u.ultima_conexion, p.ciudad, u.prueba_desde, u.prueba_hasta,
            (u.prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date) AS prueba_activa,
            GREATEST(0, u.prueba_hasta - (now() AT TIME ZONE 'America/Bogota')::date)::int AS dias_prueba_restantes
     FROM usuarios u LEFT JOIN perfiles p ON p.usuario_id = u.id
     ${where} ORDER BY u.creado_en DESC LIMIT 200`,
    valores
  );
  return res.json(rows);
}

async function cambiarEstadoUsuario(req, res) {
  const { id } = req.params;
  const { estado, motivo } = req.body;
  if (!['activo', 'suspendido', 'bloqueado'].includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }
  const { rows } = await db.query(`UPDATE usuarios SET estado_cuenta = $1 WHERE id = $2 RETURNING nombre`, [estado, id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Usuario no encontrado' });

  await db.query(
    `INSERT INTO acciones_admin (admin_id, usuario_afectado_id, usuario_afectado_nombre, accion, motivo)
     VALUES ($1,$2,$3,$4,$5)`,
    [req.usuario.id, id, rows[0].nombre, `cambiar_estado_${estado}`, motivo || null]
  );
  return res.json({ mensaje: `Usuario actualizado a estado: ${estado}` });
}

// Eliminación real y definitiva de una cuenta (pedido explícitamente).
async function eliminarUsuario(req, res) {
  const { id } = req.params;

  if (id === req.usuario.id) {
    return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta de administrador desde aquí' });
  }

  const { rows } = await db.query(`SELECT nombre, rol, correo, telefono FROM usuarios WHERE id = $1`, [id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Usuario no encontrado' });

  // Dejamos un registro del nombre en el historial ANTES de borrar
  // (acciones_admin guarda una copia del nombre porque, tras el borrado,
  // la referencia al usuario deja de existir).
  await db.query(
    `INSERT INTO acciones_admin (admin_id, usuario_afectado_id, usuario_afectado_nombre, accion, motivo)
     VALUES ($1, NULL, $2, 'eliminar_cuenta', $3)`,
    [req.usuario.id, rows[0].nombre, req.body.motivo || null]
  );

  // Dejamos su correo/telefono inutilizados para que no se puedan
  // volver a usar en un registro nuevo (pedido explicitamente).
  if (rows[0].correo) {
    await db.query(
      `INSERT INTO identificadores_bloqueados (valor, tipo, motivo) VALUES ($1,'correo',$2) ON CONFLICT DO NOTHING`,
      [rows[0].correo, 'Cuenta eliminada por el administrador']
    );
  }
  if (rows[0].telefono) {
    await db.query(
      `INSERT INTO identificadores_bloqueados (valor, tipo, motivo) VALUES ($1,'telefono',$2) ON CONFLICT DO NOTHING`,
      [rows[0].telefono, 'Cuenta eliminada por el administrador']
    );
  }

  // ON DELETE CASCADE / SET NULL en el esquema se encargan de limpiar
  // perfiles, fotos, amistades, mensajes, etc. de forma consistente.
  await db.query(`DELETE FROM usuarios WHERE id = $1`, [id]);

  return res.json({ mensaje: 'Cuenta eliminada permanentemente. Su correo y teléfono quedaron inutilizados.' });
}

/* ---------- Moderación de fotos ---------- */
async function listarFotos(req, res) {
  const estado = req.query.estado || 'pendiente';
  const { rows } = await db.query(
    `SELECT f.id, f.ruta_archivo, f.creado_en, u.nombre
     FROM fotos f JOIN usuarios u ON u.id = f.usuario_id
     WHERE f.estado_moderacion = $1 ORDER BY f.creado_en DESC LIMIT 100`,
    [estado]
  );
  return res.json(rows);
}

async function moderarFoto(req, res) {
  const { id } = req.params;
  const { decision } = req.body; // aprobada | rechazada
  if (!['aprobada', 'rechazada'].includes(decision)) return res.status(400).json({ error: 'Decisión inválida' });
  const { rows } = await db.query(`UPDATE fotos SET estado_moderacion = $1 WHERE id = $2 RETURNING id`, [decision, id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Foto no encontrada' });
  await db.query(
    `INSERT INTO acciones_admin (admin_id, accion, motivo) VALUES ($1,$2,$3)`,
    [req.usuario.id, `foto_${decision}`, id]
  );
  return res.json({ mensaje: `Foto ${decision}` });
}

/* ---------- Reportes ---------- */
async function listarReportes(req, res) {
  const estado = req.query.estado || 'pendiente';
  const { rows } = await db.query(
    `SELECT r.id, r.motivo, r.descripcion, r.estado, r.creado_en, r.reportado_id,
            ur.nombre AS reportante_nombre, uo.nombre AS reportado_nombre
     FROM reportes r
     LEFT JOIN usuarios ur ON ur.id = r.reportante_id
     LEFT JOIN usuarios uo ON uo.id = r.reportado_id
     WHERE r.estado = $1 ORDER BY r.creado_en DESC LIMIT 100`,
    [estado]
  );
  return res.json(rows);
}

async function actualizarReporte(req, res) {
  const { id } = req.params;
  const { estado, nota } = req.body;
  if (!['en_revision', 'resuelto', 'descartado'].includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }
  const { rows } = await db.query(
    `UPDATE reportes SET estado = $1, actualizado_en = now() WHERE id = $2 RETURNING id`, [estado, id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Reporte no encontrado' });
  if (nota) {
    await db.query(`INSERT INTO historial_reportes (reporte_id, nota, admin_id) VALUES ($1,$2,$3)`, [id, nota, req.usuario.id]);
  }
  return res.json({ mensaje: 'Reporte actualizado' });
}

// Mensaje que llega SOLO a quien hizo el reporte (a su campanita)
async function mensajeAlReportante(req, res) {
  const { id } = req.params;
  const { mensaje } = req.body;
  if (!mensaje || !mensaje.trim()) return res.status(400).json({ error: 'Escribe el mensaje' });
  const { rows } = await db.query(`SELECT reportante_id FROM reportes WHERE id = $1`, [id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Reporte no encontrado' });
  await notificar(rows[0].reportante_id, `Sobre tu reporte: ${mensaje.trim()}`);
  await db.query(`INSERT INTO historial_reportes (reporte_id, nota, admin_id) VALUES ($1,$2,$3)`,
    [id, `Mensaje al reportante: ${mensaje.trim()}`, req.usuario.id]);
  return res.json({ mensaje: 'Mensaje enviado a la persona que reportó' });
}

/* ---------- Monedas ---------- */
async function listarSolicitudesMonedas(req, res) {
  const estado = req.query.estado || 'pendiente';
  const { rows } = await db.query(
    `SELECT s.id, s.cantidad_solicitada, s.mensaje, s.creado_en, u.nombre
     FROM solicitudes_monedas s JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.estado = $1 ORDER BY s.creado_en DESC LIMIT 100`,
    [estado]
  );
  return res.json(rows);
}

async function resolverSolicitudMonedas(req, res) {
  const { id } = req.params;
  const { decision } = req.body; // aprobar | rechazar
  if (!['aprobar', 'rechazar'].includes(decision)) return res.status(400).json({ error: 'Decisión inválida' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE solicitudes_monedas SET estado = $1, admin_id = $2, resuelta_en = now()
       WHERE id = $3 AND estado = 'pendiente' RETURNING usuario_id, cantidad_solicitada`,
      [decision === 'aprobar' ? 'aprobada' : 'rechazada', req.usuario.id, id]
    );
    if (rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Solicitud no encontrada' }); }

    if (decision === 'aprobar') {
      const { usuario_id, cantidad_solicitada } = rows[0];
      await client.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [cantidad_solicitada, usuario_id]);
      await client.query(
        `INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, admin_id) VALUES ($1,$2,'solicitud_aprobada',$3)`,
        [usuario_id, cantidad_solicitada, req.usuario.id]
      );
    }
    await client.query('COMMIT');
    await notificar(rows[0].usuario_id, decision === 'aprobar'
      ? `Tu solicitud de ${rows[0].cantidad_solicitada} monedas fue aprobada. ¡Ya están en tu cuenta!`
      : 'Tu solicitud de monedas fue rechazada.');
    return res.json({ mensaje: `Solicitud ${decision === 'aprobar' ? 'aprobada' : 'rechazada'}` });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return responderError(res, err, 'Error al resolver la solicitud');
  } finally {
    client.release();
  }
}

/* ---------- Compras de monedas (Wompi / Nequi) ---------- */
async function listarCompras(req, res) {
  const estado = req.query.estado || 'pendiente';
  const { rows } = await db.query(
    `SELECT c.id, c.metodo, c.cantidad_solicitada, c.monto_declarado, c.comprobante_ruta,
            c.cantidad_aprobada, c.estado, c.creado_en, u.nombre
     FROM compras_monedas c JOIN usuarios u ON u.id = c.usuario_id
     WHERE c.estado = $1 ORDER BY c.creado_en DESC LIMIT 100`,
    [estado]
  );
  return res.json(rows);
}

async function resolverCompra(req, res) {
  const { id } = req.params;
  const { decision, cantidad_aprobada } = req.body; // aprobar | rechazar
  if (!['aprobar', 'rechazar'].includes(decision)) return res.status(400).json({ error: 'Decisión inválida' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT usuario_id, cantidad_solicitada, estado FROM compras_monedas WHERE id = $1`, [id]
    );
    if (rows.length === 0 || rows[0].estado !== 'pendiente') {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Compra no encontrada o ya resuelta' });
    }
    const { usuario_id, cantidad_solicitada } = rows[0];
    const cantidadFinal = decision === 'aprobar'
      ? (Number(cantidad_aprobada) > 0 ? Number(cantidad_aprobada) : cantidad_solicitada)
      : null;

    await client.query(
      `UPDATE compras_monedas SET estado = $1, cantidad_aprobada = $2, admin_id = $3, resuelta_en = now() WHERE id = $4`,
      [decision === 'aprobar' ? 'aprobada' : 'rechazada', cantidadFinal, req.usuario.id, id]
    );

    if (decision === 'aprobar') {
      await client.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [cantidadFinal, usuario_id]);
      await client.query(
        `INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, admin_id) VALUES ($1,$2,'compra_aprobada',$3)`,
        [usuario_id, cantidadFinal, req.usuario.id]
      );
    }
    await client.query('COMMIT');
    await notificar(usuario_id, decision === 'aprobar'
      ? `Tu compra fue aprobada: se acreditaron ${cantidadFinal} monedas.`
      : 'Tu comprobante de compra fue rechazado. Si crees que es un error, escríbenos.');
    return res.json({ mensaje: `Compra ${decision === 'aprobar' ? 'aprobada' : 'rechazada'}` });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return responderError(res, err, 'Error al resolver la compra');
  } finally {
    client.release();
  }
}

// Restablecer la contraseña de alguien que la olvido: se genera una temporal (se muestra UNA vez al admin,
// quien se la entrega a la persona). Al entrar, la persona esta obligada a elegir una nueva.
async function restablecerPasswordUsuario(req, res) {
  const { rows } = await db.query(`SELECT nombre, rol FROM usuarios WHERE id = $1`, [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Usuario no encontrado' });
  if (rows[0].rol === 'admin') return res.status(400).json({ error: 'La contraseña de un administrador no se restablece desde aquí' });
  const alfabeto = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let temporal = '';
  for (let i = 0; i < 10; i++) temporal += alfabeto[crypto.randomInt(0, alfabeto.length)];
  await db.query(`UPDATE usuarios SET password_hash = $1, debe_cambiar_password = true, token_version = token_version + 1, intentos_fallidos = 0, bloqueo_hasta = NULL WHERE id = $2`, [await bcrypt.hash(temporal, 12), req.params.id]);
  await db.query(`INSERT INTO acciones_admin (admin_id, usuario_afectado_id, usuario_afectado_nombre, accion, motivo) VALUES ($1,$2,$3,'restablecer_password',$4)`,
    [req.usuario.id, req.params.id, rows[0].nombre, req.body?.motivo || null]);
  return res.json({ mensaje: 'Contraseña temporal creada', nombre: rows[0].nombre, password_temporal: temporal });
}

/* ---------- Estadisticas ---------- */
async function estadisticas(req, res) {
  const [llamadas, mensajes, monedas, registros] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS total FROM llamadas`),
    db.query(`SELECT COUNT(*)::int AS total FROM mensajes`),
    db.query(`SELECT COALESCE(SUM(cantidad),0)::int AS total FROM movimientos_monedas WHERE cantidad > 0 AND tipo IN ('compra_aprobada','solicitud_aprobada','ajuste_manual','recompensa_likes','corazones_live','promocion_admin')`),
    db.query(
      `SELECT to_char(creado_en, 'YYYY-MM-DD') AS dia, COUNT(*)::int AS total
       FROM usuarios WHERE creado_en > now() - interval '14 days'
       GROUP BY dia ORDER BY dia`
    ),
  ]);
  const { rows: dg } = await db.query(
    `SELECT
       COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'compra_aprobada'), 0)::int AS compradas,
       COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'solicitud_aprobada'), 0)::int AS solicitadas,
       COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'ajuste_manual' AND cantidad > 0), 0)::int AS ajustes_admin,
       COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'recompensa_likes'), 0)::int AS recompensas,
       COALESCE(-SUM(cantidad) FILTER (WHERE tipo IN ('consumo_mensajes','consumo_llamada')), 0)::int AS consumidas,
       COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'regalo_recibido'), 0)::int AS regalos,
       COALESCE(SUM(cantidad) FILTER (WHERE tipo = 'corazones_live'), 0)::int AS corazones
     FROM movimientos_monedas`
  );
  const iniciales = await db.query(`SELECT valor FROM configuracion_plataforma WHERE clave = 'monedas_iniciales'`);
  const totalUsuarios = await db.query(`SELECT COUNT(*)::int AS n FROM usuarios WHERE rol = 'usuario'`);
  const { rows: usuariosTop } = await db.query(`
    SELECT u.id, u.nombre, u.creado_en,
      (u.tiempo_activo_segundos + CASE WHEN u.conexion_iniciada_en IS NULL THEN 0 ELSE GREATEST(0,FLOOR(EXTRACT(EPOCH FROM now()-u.conexion_iniciada_en))::bigint) END)::bigint AS tiempo_activo_segundos,
      COALESCE(m.total_mensajes,0)::int AS mensajes,
      COALESCE(ll.total_llamadas,0)::int AS llamadas,
      COALESCE(r.recargas,0)::int AS cantidad_recargas,
      COALESCE(r.monedas,0)::int AS monedas_recargadas,
      (COALESCE(m.total_mensajes,0) + COALESCE(ll.total_llamadas,0))::int AS uso_total
    FROM usuarios u
    LEFT JOIN (SELECT remitente_id, COUNT(*) AS total_mensajes FROM mensajes GROUP BY remitente_id) m ON m.remitente_id=u.id
    LEFT JOIN (SELECT id, COUNT(*) AS total_llamadas FROM (
      SELECT usuario1_id AS id FROM llamadas UNION ALL SELECT usuario2_id AS id FROM llamadas
    ) participantes GROUP BY id) ll ON ll.id=u.id
    LEFT JOIN (SELECT usuario_id, COUNT(*) AS recargas, SUM(cantidad)::int AS monedas
      FROM movimientos_monedas WHERE tipo IN ('compra_aprobada','solicitud_aprobada') AND cantidad>0 GROUP BY usuario_id) r ON r.usuario_id=u.id
    WHERE u.rol='usuario'
    ORDER BY u.tiempo_activo_segundos DESC, uso_total DESC LIMIT 100`);
  const { rows: usuariosRecargas } = await db.query(`
    SELECT u.id,u.nombre,COUNT(*)::int AS cantidad_recargas,SUM(m.cantidad)::int AS monedas_recargadas
    FROM movimientos_monedas m JOIN usuarios u ON u.id=m.usuario_id
    WHERE u.rol='usuario' AND m.tipo IN ('compra_aprobada','solicitud_aprobada') AND m.cantidad>0
    GROUP BY u.id,u.nombre ORDER BY monedas_recargadas DESC,cantidad_recargas DESC LIMIT 100`);
  const desglose = {
    ...dg[0],
    gratis_de_bienvenida: Number(iniciales.rows[0]?.valor) * totalUsuarios.rows[0].n || 0,
    promociones: (await db.query(`SELECT COALESCE(SUM(cantidad),0)::int AS n FROM movimientos_monedas WHERE tipo='promocion_admin'`)).rows[0].n,
  };
  return res.json({
    total_llamadas: llamadas.rows[0].total,
    total_mensajes: mensajes.rows[0].total,
    monedas_entregadas: monedas.rows[0].total,
    monedas_desglose: desglose,
    registros_por_dia: registros.rows,
    usuarios_top: usuariosTop,
    usuarios_mas_recargan: usuariosRecargas,
  });
}

async function otorgarBeneficio(req, res) {
  const { tipo, cantidad, usuario_id, mensaje, idempotencia, fecha_promocion } = req.body || {};
  const n = Number(cantidad);
  if (!['monedas', 'meses'].includes(tipo) || !Number.isInteger(n) || n < 1 || n > (tipo === 'monedas' ? 100000 : 36)) {
    return res.status(400).json({ error: 'Indica un beneficio válido: monedas (1–100000) o meses (1–36).' });
  }
  if (!/^[0-9a-f-]{36}$/i.test(String(idempotencia || ''))) return res.status(400).json({ error: 'La clave idempotente de esta promoción no es válida.' });
  const nota = String(mensaje || '').trim().slice(0, 500) || (tipo === 'monedas' ? `Recibiste ${n} monedas gratis.` : `Recibiste ${n} mes(es) gratis adicionales.`);
  const programada = fecha_promocion ? new Date(fecha_promocion) : null;
  if (fecha_promocion && Number.isNaN(programada.getTime())) return res.status(400).json({ error: 'La fecha de promoción no es válida.' });
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    if (programada && programada.getTime() > Date.now()) {
      if (usuario_id) {
        const existe = await client.query(`SELECT id FROM usuarios WHERE id=$1 AND rol='usuario'`, [usuario_id]);
        if (!existe.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Usuario no encontrado.' }); }
      }
      const reg = await client.query(`INSERT INTO promociones_admin (idempotencia,tipo,usuario_id,cantidad,mensaje,tipo_destinatario,programada_para)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (idempotencia) DO NOTHING RETURNING idempotencia`,
        [idempotencia, tipo, usuario_id || null, n, nota, usuario_id ? 'individual' : 'todos', programada]);
      if (!reg.rows.length) { await client.query('COMMIT'); return res.json({ repetida: true, mensaje: 'Esta promoción ya se programó; no se duplicó.' }); }
      await client.query('COMMIT');
      return res.status(202).json({ programada: true, mensaje: `Promoción programada para ${programada.toLocaleString('es-CO')}.` });
    }
    const usuarios = usuario_id
      ? await client.query(`SELECT id FROM usuarios WHERE id=$1 AND rol='usuario'`, [usuario_id])
      : await client.query(`SELECT id FROM usuarios WHERE rol='usuario'`);
    if (!usuarios.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'No se encontraron usuarios activos para esta promoción.' }); }
    const reg = await client.query(`INSERT INTO promociones_admin (idempotencia,tipo,usuario_id,cantidad,mensaje,tipo_destinatario,aplicada_en)
      VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (idempotencia) DO NOTHING RETURNING idempotencia`,
      [idempotencia, tipo, usuario_id || null, n, nota, usuario_id ? 'individual' : 'todos']);
    if (!reg.rows.length) { await client.query('COMMIT'); return res.json({ repetida: true, mensaje: 'Esta promoción ya se aplicó; no se duplicó.' }); }
    const ids = usuarios.rows.map((u) => u.id);
    if (tipo === 'monedas') {
      await client.query(`UPDATE usuarios SET saldo_monedas=saldo_monedas+$1 WHERE id=ANY($2::uuid[])`, [n, ids]);
      await client.query(`INSERT INTO movimientos_monedas (usuario_id,cantidad,tipo,motivo)
        SELECT unnest($1::uuid[]), $2, 'promocion_admin', $3`, [ids, n, nota]);
    } else {
      await client.query(`UPDATE usuarios SET prueba_hasta =
        ((GREATEST(COALESCE(prueba_hasta,(now() AT TIME ZONE 'America/Bogota')::date),(now() AT TIME ZONE 'America/Bogota')::date) + make_interval(months => $1))::date)
        WHERE id=ANY($2::uuid[])`, [n, ids]);
    }
    await client.query(`INSERT INTO notificaciones (usuario_id,mensaje) SELECT unnest($1::uuid[]), $2`, [ids, nota]);
    await client.query(`INSERT INTO acciones_admin (admin_id,accion,motivo) VALUES ($1,$2,$3)`,
      [req.usuario.id, `promocion_${tipo}${usuario_id ? '_individual' : '_general'}`, nota]);
    await client.query('COMMIT');
    return res.json({ aplicada: true, usuarios: ids.length, mensaje: `Beneficio aplicado a ${ids.length} usuario(s).` });
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
}

async function usuariosPrueba(req, res) {
  const { rows } = await db.query(`SELECT id,nombre,creado_en,prueba_desde,prueba_hasta,
    (prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date) AS activa,
    GREATEST(0, prueba_hasta-(now() AT TIME ZONE 'America/Bogota')::date)::int AS dias_restantes
    FROM usuarios WHERE rol='usuario' ORDER BY activa DESC, prueba_hasta DESC, nombre LIMIT 500`);
  return res.json(rows);
}

/* ---------- Actividad ---------- */
async function actividad(req, res) {
  const { rows } = await db.query(
    `SELECT a.id, a.accion, a.motivo, a.creado_en, a.usuario_afectado_nombre,
            admin.nombre AS admin_nombre
     FROM acciones_admin a LEFT JOIN usuarios admin ON admin.id = a.admin_id
     ORDER BY a.creado_en DESC LIMIT 200`
  );
  return res.json(rows);
}

/* ---------- Configuracion ---------- */
async function listarConfiguracion(req, res) {
  const { rows } = await db.query(`SELECT clave, valor, descripcion FROM configuracion_plataforma ORDER BY clave`);
  return res.json(rows);
}

async function actualizarConfiguracion(req, res) {
  const { clave } = req.params;
  const { valor } = req.body;
  if (valor === undefined || valor === '') return res.status(400).json({ error: 'Falta el valor' });
  const { rows } = await db.query(
    `UPDATE configuracion_plataforma SET valor = $1, actualizado_en = now() WHERE clave = $2 RETURNING clave`,
    [String(valor), clave]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Parámetro no encontrado' });
  await db.query(`INSERT INTO acciones_admin (admin_id, accion, motivo) VALUES ($1,'configuracion_actualizada',$2)`,
    [req.usuario.id, `${clave} = ${valor}`]);
  return res.json({ mensaje: 'Configuración actualizada' });
}

module.exports = {
  dashboard, cambiarMiPassword,
  listarUsuarios, cambiarEstadoUsuario, eliminarUsuario,
  listarFotos, moderarFoto,
  listarReportes, actualizarReporte, mensajeAlReportante,
  listarSolicitudesMonedas, resolverSolicitudMonedas,
  listarCompras, resolverCompra, restablecerPasswordUsuario,
  estadisticas, actividad, otorgarBeneficio, usuariosPrueba,
  listarConfiguracion, actualizarConfiguracion,
};
