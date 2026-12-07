const db = require('../config/db');
const { estaConectado, idsConectados } = require('../config/presencia');
const { sonCompatibles } = require('../services/compatibilidad');
const { emitirA, emitirASala } = require('../config/io');

async function obtenerConfigNum(clave, porDefecto) {
  const { rows } = await db.query(`SELECT valor FROM configuracion_plataforma WHERE clave = $1`, [clave]);
  return rows.length ? Number(rows[0].valor) : porDefecto;
}

// Modelo de mensajes: N gratis por conversacion (por persona), y despues
// 1 moneda por cada bloque de M mensajes. Ambos valores salen de la config.
async function reglasMensajes() {
  return {
    gratis: await obtenerConfigNum('mensajes_gratis_por_conversacion', 10),
    porMoneda: await obtenerConfigNum('mensajes_por_moneda', 10),
  };
}

function ordenarPar(a, b) {
  return a < b ? [a, b] : [b, a];
}

async function obtenerOCrearConversacion(miId, otroId) {
  const [u1, u2] = ordenarPar(miId, otroId);
  const existente = await db.query(
    `SELECT * FROM conversaciones WHERE usuario1_id = $1 AND usuario2_id = $2`, [u1, u2]
  );
  if (existente.rows.length > 0) return existente.rows[0];

  // ON CONFLICT: si dos mensajes llegan a la vez, la segunda no falla (usa la conversacion ya creada)
  const creada = await db.query(
    `INSERT INTO conversaciones (usuario1_id, usuario2_id, iniciada_por, estado_solicitud) VALUES ($1,$2,$3,'aceptada')
     ON CONFLICT (usuario1_id, usuario2_id) DO NOTHING RETURNING *`,
    [u1, u2, miId]
  );
  if (creada.rows.length > 0) return creada.rows[0];
  return (await db.query(`SELECT * FROM conversaciones WHERE usuario1_id = $1 AND usuario2_id = $2`, [u1, u2])).rows[0];
}

async function misConversaciones(req, res) {
  const miId = req.usuario.id;
  const { rows } = await db.query(
    `SELECT c.id, c.estado_solicitud, c.iniciada_por,
            u.id AS otro_id, u.nombre AS otro_nombre, u.ultima_conexion,
            (SELECT contenido FROM mensajes m WHERE m.conversacion_id = c.id ORDER BY m.creado_en DESC LIMIT 1) AS ultimo_mensaje,
            (SELECT creado_en FROM mensajes m WHERE m.conversacion_id = c.id ORDER BY m.creado_en DESC LIMIT 1) AS ultimo_mensaje_en,
            (SELECT COUNT(*)::int FROM mensajes m WHERE m.conversacion_id = c.id AND m.remitente_id <> $1 AND m.leido = false) AS no_leidos
     FROM conversaciones c
     JOIN usuarios u ON u.id = (CASE WHEN c.usuario1_id = $1 THEN c.usuario2_id ELSE c.usuario1_id END)
     WHERE c.usuario1_id = $1 OR c.usuario2_id = $1
     ORDER BY ultimo_mensaje_en DESC NULLS LAST, c.creado_en DESC`,
    [miId]
  );
  const ahora = Date.now();
  return res.json(rows.map((c) => ({
    ...c,
    en_linea: estaConectado(c.otro_id),
  })));
}

async function historialMensajes(req, res) {
  const miId = req.usuario.id;
  const { otroId } = req.params;
  if (!(await sonCompatibles(miId, otroId))) return res.status(403).json({ error: 'No puedes chatear con esta persona' });
  const conversacion = await obtenerOCrearConversacion(miId, otroId);

  const { rows } = await db.query(
    `SELECT id, remitente_id, tipo, contenido, ruta_archivo, leido, creado_en
     FROM mensajes WHERE conversacion_id = $1 ORDER BY creado_en ASC`,
    [conversacion.id]
  );

  await db.query(
    `UPDATE mensajes SET leido = true WHERE conversacion_id = $1 AND remitente_id <> $2 AND leido = false`,
    [conversacion.id, miId]
  );

  const reglas = await reglasMensajes();
  const { rows: trialRows } = await db.query(
    `SELECT prueba_hasta, prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date AS activa,
      CASE WHEN prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date THEN prueba_hasta - (now() AT TIME ZONE 'America/Bogota')::date ELSE 0 END AS dias_prueba_restantes
     FROM usuarios WHERE id = $1`,
    [miId]
  );
  const periodoPruebaActivo = Boolean(trialRows[0]?.activa);
  const gratis = periodoPruebaActivo ? Number.MAX_SAFE_INTEGER : (trialRows[0]?.prueba_hasta ? 0 : reglas.gratis);
  const porMoneda = reglas.porMoneda;
  const { rows: cuenta } = await db.query(
    `SELECT COUNT(*)::int AS total FROM mensajes WHERE conversacion_id = $1 AND remitente_id = $2`,
    [conversacion.id, miId]
  );
  const misEnviados = cuenta[0].total;
  let gratisRestantes = Math.max(0, gratis - misEnviados);
  let enBloquePagado = 0;
  if (misEnviados >= gratis) {
    const resto = (misEnviados - gratis) % porMoneda;
    enBloquePagado = resto === 0 ? 0 : porMoneda - resto;
  }

  return res.json({
    conversacion_id: conversacion.id,
    estado_solicitud: 'aceptada',
    iniciada_por: conversacion.iniciada_por,
    mensajes_gratis_restantes: gratisRestantes,
    mensajes_restantes_bloque_pagado: enBloquePagado,
    mensajes_por_moneda: porMoneda,
    periodo_prueba_activo: periodoPruebaActivo,
    dias_prueba_restantes: Number(trialRows[0]?.dias_prueba_restantes || 0),
    mensajes: rows,
  });
}

async function aceptarConversacion(req, res) {
  const { id } = req.params;
  const { rows } = await db.query(
    `UPDATE conversaciones SET estado_solicitud = 'aceptada'
     WHERE id = $1 AND (usuario1_id = $2 OR usuario2_id = $2) AND iniciada_por <> $2
     RETURNING id`,
    [id, req.usuario.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Conversación no encontrada' });
  return res.json({ mensaje: 'Conversación aceptada' });
}

// Usado tanto por la ruta REST (fotos/archivos) como por el socket (texto),
// para que el limite de 4 mensajes se respete sin importar el canal.
const ventanaMensajes = new Map();

async function enviarMensajeInterno({ miId, otroId, tipo, contenido, rutaArchivo }) {
  if (typeof miId !== 'string' || typeof otroId !== 'string') return { error: 'Solicitud no válida' };
  if (tipo === 'texto') {
    if (typeof contenido !== 'string' || !contenido.trim()) return { error: 'Escribe un mensaje' };
    if (contenido.length > 1000) return { error: 'El mensaje es demasiado largo (máximo 1000 caracteres)' };
    // frena el envio masivo de mensajes (spam): maximo 8 cada 10 segundos por persona
    const ahora = Date.now(); const h = (ventanaMensajes.get(miId) || []).filter((t) => ahora - t < 10000);
    if (h.length >= (Number(process.env.CHAT_MAX_POR_10S) || 8)) return { error: 'Estás enviando mensajes muy rápido. Espera unos segundos.' };
    h.push(ahora); ventanaMensajes.set(miId, h);
  }
  const bloqueado = await db.query(
    `SELECT 1 FROM bloqueos WHERE (usuario_id = $1 AND bloqueado_id = $2) OR (usuario_id = $2 AND bloqueado_id = $1)`,
    [miId, otroId]
  );
  if (bloqueado.rows.length > 0) {
    return { error: 'No puedes enviar mensajes a este usuario' };
  }

  if (!(await sonCompatibles(miId, otroId))) {
    return { error: 'No puedes chatear con esta persona' };
  }

  const conversacion = await obtenerOCrearConversacion(miId, otroId);

  const { rows: estadoPrueba } = await db.query(
    `SELECT prueba_hasta, prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date AS activa FROM usuarios WHERE id = $1`,
    [miId]
  );
  const pruebaActiva = Boolean(estadoPrueba[0]?.activa);

  const reglas = await reglasMensajes();
  const gratis = pruebaActiva ? Number.MAX_SAFE_INTEGER : (estadoPrueba[0]?.prueba_hasta ? 0 : reglas.gratis);
  const porMoneda = reglas.porMoneda;
  const { rows: cuenta } = await db.query(
    `SELECT COUNT(*)::int AS total FROM mensajes WHERE conversacion_id = $1 AND remitente_id = $2`,
    [conversacion.id, miId]
  );
  const enviados = cuenta[0].total;
  // Pasados los gratis, cada bloque nuevo de `porMoneda` mensajes cuesta 1 moneda
  if (!pruebaActiva && enviados >= gratis && (enviados - gratis) % porMoneda === 0) {
    const cobro = await db.query(
      `UPDATE usuarios SET saldo_monedas = saldo_monedas - 1 WHERE id = $1 AND saldo_monedas >= 1 RETURNING saldo_monedas`,
      [miId]
    );
    if (cobro.rows.length === 0) {
      return {
        error: `Usaste tus ${gratis} mensajes gratis en esta conversación. Necesitas monedas para seguir escribiendo (1 moneda = ${porMoneda} mensajes).`,
        limite_alcanzado: true,
      };
    }
    await db.query(
      `INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,-1,'consumo_mensajes',$2)`,
      [miId, `Bloque de ${porMoneda} mensajes con ${otroId}`]
    );
  }

  const insertado = await db.query(
    `INSERT INTO mensajes (conversacion_id, remitente_id, tipo, contenido, ruta_archivo)
     VALUES ($1,$2,$3,$4,$5) RETURNING id, conversacion_id, remitente_id, tipo, contenido, ruta_archivo, leido, creado_en`,
    [conversacion.id, miId, tipo || 'texto', contenido || null, rutaArchivo || null]
  );

  return { mensaje: insertado.rows[0], conversacion };
}

// Entrega el mensaje en tiempo real: a la sala del chat (si lo tiene abierto)
// y como notificacion a la persona (aviso, contador, lista de chat).
async function avisarMensajeNuevo(mensaje, miId, otroId) {
  const sala = [miId, otroId].sort().join(':');
  emitirASala(`chat:${sala}`, 'chat:mensaje', mensaje);
  const { rows } = await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [miId]);
  const preview = mensaje.tipo === 'foto' ? '📷 Foto' : mensaje.tipo === 'video' ? '🎥 Video' : mensaje.tipo === 'audio' ? '🎙️ Mensaje de voz' : String(mensaje.contenido || '').slice(0, 80);
  emitirA(otroId, 'chat:notificacion', { de: miId, nombre: rows[0]?.nombre, texto: preview, conversacion_id: mensaje.conversacion_id });
}

async function marcarLeidos(req, res) {
  const { rows } = await db.query(
    `SELECT id FROM conversaciones WHERE (usuario1_id = $1 AND usuario2_id = $2) OR (usuario1_id = $2 AND usuario2_id = $1)`,
    [req.usuario.id, req.params.otroId]
  );
  if (rows.length) {
    await db.query(`UPDATE mensajes SET leido = true WHERE conversacion_id = $1 AND remitente_id <> $2 AND leido = false`, [rows[0].id, req.usuario.id]);
  }
  return res.json({ mensaje: 'ok' });
}

async function enviarMensajeTexto(req, res) {
  const { otroId } = req.params;
  const { contenido } = req.body;
  if (!contenido || !contenido.trim()) return res.status(400).json({ error: 'El mensaje no puede estar vacío' });

  const resultado = await enviarMensajeInterno({ miId: req.usuario.id, otroId, tipo: 'texto', contenido: typeof contenido === 'string' ? contenido.trim() : '' });
  if (resultado.error) return res.status(403).json(resultado);
  await avisarMensajeNuevo(resultado.mensaje, req.usuario.id, otroId);
  return res.status(201).json(resultado.mensaje);
}

async function enviarArchivo(req, res) {
  const { otroId } = req.params;
  if (!req.file) return res.status(400).json({ error: 'No se recibió ningún archivo' });

  const tipo = req.file.mimetype.startsWith('video') ? 'video' : req.file.mimetype.startsWith('audio') ? 'audio' : 'foto';
  const rutaArchivo = `/uploads/chat/${req.file.filename}`;
  const resultado = await enviarMensajeInterno({ miId: req.usuario.id, otroId, tipo, rutaArchivo });
  if (resultado.error) return res.status(403).json(resultado);
  await avisarMensajeNuevo(resultado.mensaje, req.usuario.id, otroId);
  return res.status(201).json(resultado.mensaje);
}

module.exports = {
  misConversaciones, historialMensajes, aceptarConversacion,
  enviarMensajeTexto, enviarArchivo, enviarMensajeInterno, obtenerOCrearConversacion,
  avisarMensajeNuevo, marcarLeidos,
};
