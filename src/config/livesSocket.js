// En vivo: la persona transmite su camara y los espectadores se conectan directamente con ella
// (WebRTC punto a punto; Socket.IO solo reenvia las señales de conexion). Hay corazones, regalos
// que se convierten en monedas para quien transmite, y comentarios.
const db = require('./db');
const { emitirA } = require('./io');
const { estaConectado, marcarDesconectado } = require('./presencia');
const { puedenInteractuar } = require('../services/compatibilidad');
const { emitirSaldo, cfgNum, cfgNumCache } = require('../services/saldo');
const { lives, viewerDe } = require('../services/livesEstado');
const { conCandado } = require('../services/candado');

let ioRef = null;
const sala = (hostId) => `live:${hostId}`;
const ultimoEvento = new Map(); // limitador simple por persona y tipo

function limitado(uid, tipo, ms) {
  const k = `${uid}:${tipo}`; const ahora = Date.now();
  if (ahora - (ultimoEvento.get(k) || 0) < ms) return true;
  ultimoEvento.set(k, ahora);
  return false;
}

function conteo(live) {
  ioRef.to(sala(live.hostId)).emit('live:conteo', { espectadores: live.espectadores.size, corazones: live.corazones });
}

async function terminarLive(live, motivo) {
  if (!lives.has(live.hostId)) return;
  lives.delete(live.hostId);
  for (const uid of live.espectadores.keys()) viewerDe.delete(uid);
  ioRef.to(sala(live.hostId)).emit('live:terminado', { motivo: motivo || 'fin', hostId: live.hostId });
  ioRef.in(sala(live.hostId)).socketsLeave(sala(live.hostId));
  try {
    await db.query(
      `UPDATE lives SET finalizado_en = now(), max_espectadores = $1, corazones = $2, monedas_corazones = $3, monedas_regalos = $4 WHERE id = $5`,
      [live.maxEspectadores, live.corazones, live.monedasCorazones, live.monedasRegalos, live.id]);
  } catch (err) { console.error('[live] error al cerrar', err.message); }
  ioRef.emit('live:lista-cambio');
}

function salirComoEspectador(uid, socket) {
  const hostId = viewerDe.get(uid);
  const live = hostId && lives.get(hostId);
  viewerDe.delete(uid);
  if (!live) return;
  live.espectadores.delete(uid);
  if (socket) socket.leave(sala(hostId));
  emitirA(hostId, 'live:espectador-salio', { viewerId: uid });
  conteo(live);
}

// Cierra todas las transmisiones (reinicio del servidor): se llama al arrancar para limpiar registros abiertos
async function cerrarLivesHuerfanos() {
  await db.query(`UPDATE lives SET finalizado_en = now() WHERE finalizado_en IS NULL`);
}

function terminarPorAdmin(hostId) {
  const live = lives.get(hostId);
  if (!live) return false;
  terminarLive(live, 'admin');
  return true;
}

function registrarEventosLive(io, socket) {
  ioRef = io;
  const miId = socket.usuario.id;
  const nombreDe = async () => (await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [miId])).rows[0]?.nombre || 'Alguien';

  socket.on('live:iniciar', ({ titulo } = {}, cb) => conCandado(`live:${miId}`, async () => {
    const r = (x) => typeof cb === 'function' && cb(x);
    try {
      if (lives.has(miId)) return r({ error: 'Ya estás transmitiendo' });
      if (viewerDe.has(miId)) salirComoEspectador(miId, socket);
      const nombre = await nombreDe();
      const foto = await db.query(`SELECT ruta_archivo FROM fotos_identidad WHERE usuario_id=$1 AND tipo='perfil'`, [miId]);
      const t = String(titulo || '').trim().slice(0, 100) || `En vivo con ${nombre}`;
      const ins = await db.query(`INSERT INTO lives (anfitrion_id, titulo) VALUES ($1,$2) RETURNING id`, [miId, t]);
      const live = {
        id: ins.rows[0].id, hostId: miId, nombre, titulo: t, hostSocketId: socket.id, iniciado: Date.now(),
        foto: foto.rows[0]?.ruta_archivo || null, espectadores: new Map(), maxEspectadores: 0, corazones: 0, corazonesContados: 0,
        corazonesPorEspectador: new Map(), monedasCorazones: 0, monedasRegalos: 0,
      };
      lives.set(miId, live);
      socket.join(sala(miId));
      io.emit('live:lista-cambio');
      r({ ok: true, liveId: live.id, foto: live.foto, anfitrion: live.nombre, maxEspectadores: await cfgNum('lives_max_espectadores', 8) });
    } catch (err) { console.error(err); r({ error: 'No se pudo iniciar la transmisión' }); }
  }));

  socket.on('live:unirse', async ({ hostId } = {}, cb) => {
    const r = (x) => typeof cb === 'function' && cb(x);
    try {
      const live = lives.get(hostId);
      if (!live) return r({ error: 'Esta transmisión ya terminó' });
      if (hostId === miId) return r({ error: 'Esa es tu propia transmisión' });
      if (!(await puedenInteractuar(miId, hostId))) return r({ error: 'Esta transmisión no está disponible para ti' });
      const bloqueado = await db.query(`SELECT 1 FROM live_usuarios_control WHERE live_id=$1 AND usuario_id=$2 AND estado='bloqueado'`, [live.id, miId]);
      if (bloqueado.rows.length) return r({ error: 'El anfitrión bloqueó tu acceso a esta transmisión' });
      if (viewerDe.has(miId) && viewerDe.get(miId) !== hostId) salirComoEspectador(miId, socket);
      const max = await cfgNum('lives_max_espectadores', 8);
      if (!live.espectadores.has(miId) && live.espectadores.size >= max) return r({ error: `La transmisión está llena (máximo ${max} espectadores)` });
      live.espectadores.set(miId, socket.id);
      viewerDe.set(miId, hostId);
      live.maxEspectadores = Math.max(live.maxEspectadores, live.espectadores.size);
      socket.join(sala(hostId));
      emitirA(hostId, 'live:espectador-nuevo', { viewerId: miId, nombre: await nombreDe() });
      conteo(live);
      const seg = (await db.query(`SELECT COUNT(*)::int AS n FROM seguidores WHERE seguido_id = $1`, [hostId])).rows[0].n;
      const sigo = (await db.query(`SELECT 1 FROM seguidores WHERE seguidor_id = $1 AND seguido_id = $2`, [miId, hostId])).rows.length > 0;
      const [foto, fijado] = await Promise.all([
        db.query(`SELECT ruta_archivo FROM fotos_identidad WHERE usuario_id=$1 AND tipo='perfil'`, [hostId]),
        db.query(`SELECT id,autor_id,texto,nombre FROM (SELECT c.id,c.autor_id,c.texto,u.nombre FROM live_comentarios c LEFT JOIN usuarios u ON u.id=c.autor_id WHERE c.live_id=$1 AND c.fijado=true AND c.eliminado=false) x LIMIT 1`, [live.id]),
      ]);
      r({ ok: true, liveId: live.id, titulo: live.titulo, anfitrion: live.nombre, anfitrionId: hostId,
        foto: foto.rows[0]?.ruta_archivo || null, comentarioFijado: fijado.rows[0] || null,
        corazones: live.corazones, espectadores: live.espectadores.size, seguidores: seg, siguiendo: sigo });
    } catch (err) { console.error(err); r({ error: 'No se pudo entrar a la transmisión' }); }
  });

  // Reenvio de las señales de conexion WebRTC (solo entre quien transmite y sus espectadores)
  socket.on('live:senial', ({ para, datos } = {}) => {
    const miLive = lives.get(miId);
    const esAnfitrionDePara = miLive && miLive.espectadores.has(para);
    const esEspectadorDelHost = viewerDe.get(miId) === para && lives.has(para);
    if (esAnfitrionDePara || esEspectadorDelHost) emitirA(para, 'live:senial', { de: miId, datos });
  });

  socket.on('live:salir', () => salirComoEspectador(miId, socket));

  socket.on('live:finalizar', async () => {
    const live = lives.get(miId);
    if (live) await terminarLive(live, 'fin');
  });

  socket.on('live:comentario', async ({ texto } = {}, cb) => {
    const responder = (r) => typeof cb === 'function' && cb(r);
    const hostId = lives.has(miId) ? miId : viewerDe.get(miId);
    const live = hostId && lives.get(hostId);
    const t = String(texto || '').trim().slice(0, 200);
    if (!live || !t) return responder({ error: 'No estás dentro de una transmisión activa.' });
    if (miId !== hostId && live.espectadores.get(miId) !== socket.id) return responder({ error: 'Vuelve a entrar a la transmisión para comentar.' });
    if (limitado(miId, 'comentario', 700)) return responder({ error: 'Espera un momento antes de enviar otro comentario.' });
    if (miId !== hostId) {
      const control = await db.query(`SELECT estado FROM live_usuarios_control WHERE live_id=$1 AND usuario_id=$2`, [live.id, miId]);
      if (control.rows.some((x) => x.estado === 'silenciado' || x.estado === 'bloqueado')) return responder({ error: 'No puedes comentar en esta transmisión.' });
    }
    const { rows } = await db.query(`INSERT INTO live_comentarios(live_id,autor_id,texto) VALUES($1,$2,$3) RETURNING id,creado_en`, [live.id, miId, t]);
    const comentario = { id: rows[0].id, liveId: live.id, de: miId, nombre: await nombreDe(), texto: t, esAnfitrion: miId === hostId, creadoEn: rows[0].creado_en };
    ioRef.to(sala(hostId)).emit('live:comentario', comentario);
    responder({ ok: true, comentarioId: comentario.id });
  });

  socket.on('live:comentario-control', async ({ comentarioId, accion } = {}, cb) => {
    const responder = (r) => typeof cb === 'function' && cb(r);
    const live = lives.get(miId);
    if (!live || !/^[0-9a-f-]{36}$/i.test(String(comentarioId || '')) || !['fijar', 'eliminar'].includes(accion)) return responder({ error: 'Acción de moderación no válida.' });
    const existe = await db.query(`SELECT id,autor_id FROM live_comentarios WHERE id=$1 AND live_id=$2 AND eliminado=false`, [comentarioId, live.id]);
    if (!existe.rows.length) return responder({ error: 'El comentario ya no está disponible.' });
    if (accion === 'eliminar') {
      await db.query(`UPDATE live_comentarios SET eliminado=true,fijado=false WHERE id=$1 AND live_id=$2`, [comentarioId, live.id]);
      ioRef.to(sala(miId)).emit('live:comentario-eliminado', { id: comentarioId });
    } else {
      await db.query(`UPDATE live_comentarios SET fijado=false WHERE live_id=$1`, [live.id]);
      const { rows } = await db.query(`UPDATE live_comentarios SET fijado=true WHERE id=$1 AND live_id=$2 RETURNING id,autor_id,texto`, [comentarioId, live.id]);
      const autor = await db.query(`SELECT nombre FROM usuarios WHERE id=$1`, [rows[0].autor_id]);
      ioRef.to(sala(miId)).emit('live:comentario-fijado', { ...rows[0], nombre: autor.rows[0]?.nombre || 'Espectador' });
    }
    responder({ ok: true });
  });

  socket.on('live:usuario-control', async ({ usuarioId, accion } = {}, cb) => {
    const responder = (r) => typeof cb === 'function' && cb(r);
    const live = lives.get(miId);
    const permitidas = ['silenciar', 'desilenciar', 'bloquear', 'desbloquear'];
    if (!live || !usuarioId || usuarioId === miId || !permitidas.includes(accion)) return responder({ error: 'Acción de usuario no válida.' });
    if (!live.espectadores.has(usuarioId) && !['desilenciar', 'desbloquear'].includes(accion)) return responder({ error: 'Ese usuario ya no está en tu transmisión.' });
    if (accion === 'silenciar' || accion === 'bloquear') {
      await db.query(`INSERT INTO live_usuarios_control(live_id,usuario_id,estado) VALUES($1,$2,$3)
        ON CONFLICT(live_id,usuario_id) DO UPDATE SET estado=EXCLUDED.estado,actualizado_en=now()`, [live.id, usuarioId, accion === 'silenciar' ? 'silenciado' : 'bloqueado']);
    } else {
      await db.query(`DELETE FROM live_usuarios_control WHERE live_id=$1 AND usuario_id=$2 AND estado=$3`, [live.id, usuarioId, accion === 'desilenciar' ? 'silenciado' : 'bloqueado']);
    }
    if (accion === 'bloquear') {
      const socketId = live.espectadores.get(usuarioId);
      live.espectadores.delete(usuarioId); viewerDe.delete(usuarioId);
      if (socketId) { ioRef.to(socketId).emit('live:expulsado', { mensaje: 'El anfitrión bloqueó tu acceso a esta transmisión.' }); ioRef.in(socketId).socketsLeave(sala(miId)); }
      emitirA(miId, 'live:espectador-salio', { viewerId: usuarioId });
      conteo(live);
    }
    responder({ ok: true, accion });
  });

  socket.on('live:ver-espectadores', async (_, cb) => {
    if (typeof cb !== 'function') return;
    const live = lives.get(miId);
    if (!live) return cb({ error: 'No estás transmitiendo.' });
    const ids = [...live.espectadores.keys()];
    if (!ids.length) return cb({ espectadores: [] });
    const { rows } = await db.query(`SELECT u.id,u.nombre,fi.ruta_archivo AS foto,c.estado
      FROM usuarios u LEFT JOIN fotos_identidad fi ON fi.usuario_id=u.id AND fi.tipo='perfil'
      LEFT JOIN live_usuarios_control c ON c.usuario_id=u.id AND c.live_id=$1
      WHERE u.id=ANY($2::uuid[]) ORDER BY u.nombre`, [live.id, ids]);
    cb({ espectadores: rows });
  });

  socket.on('live:corazon', async () => {
    const hostId = viewerDe.get(miId);
    const live = hostId && lives.get(hostId);
    if (!live || limitado(miId, 'corazon', 120)) return;
    live.corazones++;
    const maxEsp = await cfgNumCache('max_corazones_por_espectador', 25);
    const propios = live.corazonesPorEspectador.get(miId) || 0;
    let recompensa = 0;
    if (propios < maxEsp) {
      live.corazonesPorEspectador.set(miId, propios + 1);
      live.corazonesContados++;
      const porMoneda = await cfgNumCache('corazones_por_moneda', 50);
      const maxMonedas = await cfgNumCache('max_monedas_corazones_por_live', 5);
      if (porMoneda > 0 && live.corazonesContados % porMoneda === 0 && live.monedasCorazones < maxMonedas) {
        live.monedasCorazones++; recompensa = 1;
        await db.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + 1 WHERE id = $1`, [hostId]);
        await db.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,1,'corazones_live','Corazones recibidos en tu transmisión')`, [hostId]);
        emitirSaldo(hostId);
        emitirA(hostId, 'live:recompensa', { monedas: 1, motivo: 'corazones' });
      }
    }
    ioRef.to(sala(hostId)).emit('live:corazon', { total: live.corazones });
    void recompensa;
  });

  socket.on('live:regalo', async ({ clave, solicitudId } = {}, cb) => {
    const r = (x) => typeof cb === 'function' && cb(x);
    const hostId = viewerDe.get(miId);
    const live = hostId && lives.get(hostId);
    if (!live) return r({ error: 'Debes estar viendo una transmisión para enviar regalos' });
    try {
      if (live.espectadores.get(miId) !== socket.id) return r({ error: 'Vuelve a entrar a la transmisión para enviar regalos.' });
      if (!/^[0-9a-f-]{36}$/i.test(String(solicitudId || ''))) return r({ error: 'Solicitud de regalo no válida.' });
      const previo = await db.query(`SELECT id FROM regalos_enviados WHERE emisor_id=$1 AND solicitud_id=$2`, [miId, solicitudId]);
      if (previo.rows.length) return r({ ok: true, duplicado: true });
      if (limitado(miId, 'regalo', 600)) return r({ error: 'Espera un momento antes de enviar otro regalo.' });
      const { rows: cat } = await db.query(`SELECT clave, nombre, emoji, costo_monedas FROM regalos_catalogo WHERE clave = $1 AND activo = true`, [clave]);
      if (!cat.length) return r({ error: 'Ese regalo no está disponible' });
      const g = cat[0];
      const periodo = await db.query(`SELECT prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date AS activo FROM usuarios WHERE id=$1`, [miId]);
      const gratis = Boolean(periodo.rows[0]?.activo);
      const pct = await cfgNum('porcentaje_regalo_anfitrion', 100);
      const ganancia = gratis ? 0 : Math.floor((g.costo_monedas * pct) / 100);
      const limite = await cfgNum('limite_diario_monedas_regalos', 200);
      const hoy = (await db.query(`SELECT COALESCE(SUM(ganancia),0)::int AS n FROM regalos_enviados WHERE receptor_id = $1 AND creado_en >= date_trunc('day', now())`, [hostId])).rows[0].n;
      if (hoy + ganancia > limite) return r({ error: 'Esta persona alcanzó el límite de regalos de hoy. ¡Gracias por tu intención!' });

      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        if (!gratis) {
          const cobro = await client.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas - $1 WHERE id = $2 AND saldo_monedas >= $1 RETURNING saldo_monedas`, [g.costo_monedas, miId]);
          if (!cobro.rows.length) { await client.query('ROLLBACK'); return r({ error: 'No tienes monedas suficientes. Puedes recargar en "Recargar monedas".' }); }
          await client.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [ganancia, hostId]);
          await client.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'regalo_enviado',$3), ($4,$5,'regalo_recibido',$6)`,
            [miId, -g.costo_monedas, `Regalo ${g.nombre} en vivo`, hostId, ganancia, `Recibiste ${g.nombre} en tu transmisión`]);
        }
        const guardado = await client.query(`INSERT INTO regalos_enviados (live_id, emisor_id, receptor_id, regalo_clave, costo, ganancia, solicitud_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (emisor_id,solicitud_id) WHERE solicitud_id IS NOT NULL DO NOTHING RETURNING id`,
          [live.id, miId, hostId, g.clave, gratis ? 0 : g.costo_monedas, ganancia, solicitudId]);
        if (!guardado.rows.length) { await client.query('ROLLBACK'); return r({ ok: true, duplicado: true }); }
        await client.query('COMMIT');
      } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }

      live.monedasRegalos += ganancia;
      ioRef.to(sala(hostId)).emit('live:regalo', { de: await nombreDe(), clave: g.clave, nombre: g.nombre, emoji: g.emoji, costo: gratis ? 0 : g.costo_monedas });
      emitirSaldo(miId); emitirSaldo(hostId);
      r({ ok: true });
    } catch (err) { console.error(err); r({ error: 'No se pudo enviar el regalo' }); }
  });

  socket.on('disconnect', () => {
    marcarDesconectado(miId, socket.id);
    const live = lives.get(miId);
    if (live && live.hostSocketId === socket.id) terminarLive(live, 'desconexion');
    if (viewerDe.has(miId)) {
      const hostId = viewerDe.get(miId); const l = lives.get(hostId);
      if (l && l.espectadores.get(miId) === socket.id) salirComoEspectador(miId, null);
    }
  });
}

module.exports = { registrarEventosLive, terminarPorAdmin, cerrarLivesHuerfanos };
