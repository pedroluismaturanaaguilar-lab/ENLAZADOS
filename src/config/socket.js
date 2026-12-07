const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { validarCuenta } = require('../middleware/auth');
const db = require('./db');
const { enviarMensajeInterno, avisarMensajeNuevo } = require('../controllers/chatController');
const { setIO } = require('./io');
const { numeroConexiones } = require('./presencia');
const { registrarEventosLive } = require('./livesSocket');
const { registrarEventosJuegos } = require('./juegosSocket');
const { puedenInteractuar } = require('../services/compatibilidad');

const { marcarConectado, marcarDesconectado, estaConectado } = require('./presencia');

// Cola simple de emparejamiento para videollamada aleatoria
let colaBusqueda = [];
let ioRef = null;
const paresVideollamada = new Map();
const exclusionesVideollamada = new Map();
const llamadasPrivadas = new Map();
const llamadaPrivadaDeUsuario = new Map();

function excluirTemporalmente(a, b) {
  const vence = Date.now() + 5 * 60 * 1000;
  for (const [uid, otro] of [[a, b], [b, a]]) {
    const mapa = exclusionesVideollamada.get(uid) || new Map();
    mapa.set(otro, vence);
    exclusionesVideollamada.set(uid, mapa);
  }
}

function excluido(a, b) {
  const mapa = exclusionesVideollamada.get(a);
  const vence = mapa?.get(b) || 0;
  if (vence <= Date.now()) { mapa?.delete(b); return false; }
  return true;
}

function cerrarPar(a, b, motivo) {
  if (!a || !b || paresVideollamada.get(a) !== b) return false;
  paresVideollamada.delete(a); paresVideollamada.delete(b);
  colaBusqueda = colaBusqueda.filter((id) => id !== a && id !== b);
  ioRef?.to(`usuario:${b}`).emit('llamada:finalizada-por-otro', { motivo });
  return true;
}

async function puedeBuscarVideollamada(usuarioId) {
  const { rows } = await db.query(`
    SELECT u.prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date AS prueba_activa,
           u.prueba_hasta, u.llamadas_gratis_usadas, u.saldo_monedas,
           COALESCE((SELECT valor::int FROM configuracion_plataforma WHERE clave='llamadas_gratis'), 2) AS llamadas_gratis,
           COALESCE((SELECT valor::int FROM configuracion_plataforma WHERE clave='minutos_por_5_monedas'), 3) AS minutos_por_5
      FROM usuarios u WHERE u.id = $1 AND u.estado_cuenta = 'activo'`, [usuarioId]);
  const u = rows[0];
  if (!u) return false;
  if (u.prueba_activa) return true;
  if (!u.prueba_hasta && u.llamadas_gratis_usadas < u.llamadas_gratis) return true;
  return u.saldo_monedas >= Math.ceil(5 / Math.max(1, u.minutos_por_5));
}

function inicializarSocket(io) {
  ioRef = io;
  setIO(io);
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('No autenticado'));
      const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      const v = await validarCuenta(payload);
      if (!v.ok) return next(new Error(v.error));
      if (v.debeCambiar) return next(new Error('Debes cambiar tu contraseña temporal'));
      if (numeroConexiones(payload.id) >= 8) return next(new Error('Demasiadas conexiones abiertas con esta cuenta'));
      socket.usuario = { id: payload.id, rol: v.rol };
      next();
    } catch (err) {
      next(new Error('Token inválido'));
    }
  });

  io.on('connection', async (socket) => {
    // Todos los eventos pasan por aqui: un dato inesperado (null, tipo equivocado...) NUNCA debe
    // causar una excepcion sin atender; se registra y, si el evento espera respuesta, se avisa.
    const registrarOriginal = socket.on.bind(socket);
    socket.on = (evento, manejador) => registrarOriginal(evento, async (...args) => {
      try { await manejador(...args); }
      catch (err) {
        console.error(`[socket ${evento}]`, err && err.message);
        const ack = args[args.length - 1];
        if (typeof ack === 'function') ack({ error: 'Solicitud no válida' });
      }
    });

    const miId = socket.usuario.id;
    const primeraConexion = numeroConexiones(miId) === 0;
    marcarConectado(miId, socket.id);
    socket.join(`usuario:${miId}`);
    await db.query(`UPDATE usuarios SET ultima_conexion = now(),
      tiempo_activo_segundos = tiempo_activo_segundos + CASE WHEN $2 AND conexion_iniciada_en IS NOT NULL
        THEN GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (now()-conexion_iniciada_en)))::bigint) ELSE 0 END,
      conexion_iniciada_en = CASE WHEN $2 THEN now() ELSE conexion_iniciada_en END WHERE id = $1`, [miId, primeraConexion]);
    io.emit('presencia:cambio', { usuario_id: miId, en_linea: true });

    // ---------- Chat ----------
    socket.on('chat:unirse', ({ otroId }) => {
      // sala compartida por los dos participantes, ordenada para que sea la misma siempre
      const sala = [miId, otroId].sort().join(':');
      socket.join(`chat:${sala}`);
    });

    socket.on('chat:escribiendo', ({ otroId }) => {
      io.to(`usuario:${otroId}`).emit('chat:escribiendo', { usuario_id: miId });
    });

    socket.on('chat:mensaje', async ({ otroId, contenido }, callback) => {
      try {
        const resultado = await enviarMensajeInterno({ miId, otroId, tipo: 'texto', contenido });
        if (resultado.error) {
          if (callback) callback({ error: resultado.error, limite_alcanzado: resultado.limite_alcanzado });
          return;
        }
        await avisarMensajeNuevo(resultado.mensaje, miId, otroId);
        if (callback) callback({ ok: true, mensaje: resultado.mensaje });
      } catch (err) {
        console.error(err);
        if (callback) callback({ error: 'Error al enviar el mensaje' });
      }
    });

    // Llamadas privadas del chat: separadas del emparejador de videollamadas aleatorias.
    socket.on('chat:llamada:iniciar', async ({ otroId, tipo } = {}, cb) => {
      const responder = (r) => typeof cb === 'function' && cb(r);
      if (!otroId || otroId === miId || !['voz','video'].includes(tipo)) return responder({ error: 'Solicitud de llamada no válida.' });
      const amistad = await db.query(`SELECT 1 FROM amistades WHERE (usuario1_id=$1 AND usuario2_id=$2) OR (usuario1_id=$2 AND usuario2_id=$1)`, [miId, otroId]);
      const bloqueado = await db.query(`SELECT 1 FROM bloqueos WHERE (usuario_id=$1 AND bloqueado_id=$2) OR (usuario_id=$2 AND bloqueado_id=$1)`, [miId, otroId]);
      if (!amistad.rows.length || bloqueado.rows.length) return responder({ error: 'Las llamadas privadas están disponibles entre amigos.' });
      if (llamadaPrivadaDeUsuario.has(miId) || llamadaPrivadaDeUsuario.has(otroId)) return responder({ error: 'Una de las personas ya está en una llamada.' });
      const id = crypto.randomUUID();
      const nombre = (await db.query(`SELECT nombre FROM usuarios WHERE id=$1`, [miId])).rows[0]?.nombre || 'Tu amigo';
      const llamada = { id, de: miId, para: otroId, tipo, estado: 'sonando', creada: Date.now() };
      llamadasPrivadas.set(id, llamada); llamadaPrivadaDeUsuario.set(miId, id); llamadaPrivadaDeUsuario.set(otroId, id);
      io.to(`usuario:${otroId}`).emit('chat:llamada:entrante', { llamadaId: id, de: miId, nombre, tipo });
      setTimeout(() => {
        const vigente = llamadasPrivadas.get(id);
        if (vigente?.estado === 'sonando') {
          io.to(`usuario:${miId}`).emit('chat:llamada:estado', { llamadaId: id, estado: 'sin_respuesta' });
          io.to(`usuario:${otroId}`).emit('chat:llamada:estado', { llamadaId: id, estado: 'cancelada' });
          llamadasPrivadas.delete(id); llamadaPrivadaDeUsuario.delete(miId); llamadaPrivadaDeUsuario.delete(otroId);
        }
      }, 40000);
      responder({ ok: true, llamadaId: id });
    });

    socket.on('chat:llamada:responder', ({ llamadaId, accion } = {}, cb) => {
      const llamada = llamadasPrivadas.get(llamadaId);
      if (!llamada || llamada.para !== miId || llamada.estado !== 'sonando' || !['aceptar','rechazar'].includes(accion)) return cb?.({ error: 'La llamada ya no está disponible.' });
      if (accion === 'rechazar') {
        io.to(`usuario:${llamada.de}`).emit('chat:llamada:estado', { llamadaId, estado: 'rechazada' });
        llamadasPrivadas.delete(llamadaId); llamadaPrivadaDeUsuario.delete(llamada.de); llamadaPrivadaDeUsuario.delete(llamada.para);
        return cb?.({ ok: true });
      }
      llamada.estado = 'conectada';
      io.to(`usuario:${llamada.de}`).emit('chat:llamada:estado', { llamadaId, estado: 'aceptada', tipo: llamada.tipo });
      cb?.({ ok: true, llamada });
    });

    socket.on('chat:llamada:senial', ({ llamadaId, datos } = {}) => {
      const llamada = llamadasPrivadas.get(llamadaId);
      if (!llamada || llamada.estado !== 'conectada' || ![llamada.de, llamada.para].includes(miId)) return;
      const otro = llamada.de === miId ? llamada.para : llamada.de;
      io.to(`usuario:${otro}`).emit('chat:llamada:senial', { llamadaId, de: miId, datos });
    });

    socket.on('chat:llamada:finalizar', ({ llamadaId } = {}) => {
      const llamada = llamadasPrivadas.get(llamadaId);
      if (!llamada || ![llamada.de, llamada.para].includes(miId)) return;
      const otro = llamada.de === miId ? llamada.para : llamada.de;
      io.to(`usuario:${otro}`).emit('chat:llamada:estado', { llamadaId, estado: 'finalizada' });
      llamadasPrivadas.delete(llamadaId); llamadaPrivadaDeUsuario.delete(llamada.de); llamadaPrivadaDeUsuario.delete(llamada.para);
    });

    // ---------- Videollamada aleatoria (señalización WebRTC) ----------
    socket.on('llamada:buscar', async () => {
      if (!(await puedeBuscarVideollamada(miId))) {
        colaBusqueda = colaBusqueda.filter((id) => id !== miId);
        socket.emit('llamada:error', { mensaje: 'Tu periodo gratis terminó y no tienes monedas suficientes para iniciar una videollamada. Recarga monedas para continuar.' });
        return;
      }
      if (paresVideollamada.has(miId)) return;
      colaBusqueda = colaBusqueda.filter((id) => id !== miId && estaConectado(id));
      // Solo se empareja con quien esta buscando AHORA y es compatible (hombre<->mujer, sin bloqueos)
      let otroId = null;
      for (const candidato of colaBusqueda) {
        if (!excluido(miId, candidato) && !excluido(candidato, miId) && !paresVideollamada.has(candidato) && await puedenInteractuar(miId, candidato)) { otroId = candidato; break; }
      }
      if (otroId) {
        colaBusqueda = colaBusqueda.filter((id) => id !== otroId);
        paresVideollamada.set(miId, otroId); paresVideollamada.set(otroId, miId);
        const salaLlamada = [miId, otroId].sort().join(':');
        io.to(`usuario:${miId}`).emit('llamada:encontrada', { otroId, salaLlamada, iniciador: true });
        io.to(`usuario:${otroId}`).emit('llamada:encontrada', { otroId: miId, salaLlamada, iniciador: false });
      } else {
        if (!colaBusqueda.includes(miId)) colaBusqueda.push(miId);
        socket.emit('llamada:buscando');
      }
    });

    socket.on('llamada:cancelar-busqueda', () => {
      colaBusqueda = colaBusqueda.filter((id) => id !== miId);
    });

    socket.on('llamada:senial', ({ salaLlamada, otroId, datos } = {}) => {
      if (!otroId || paresVideollamada.get(miId) !== otroId || salaLlamada !== [miId, otroId].sort().join(':')) return;
      io.to(`usuario:${otroId}`).emit('llamada:senial', { salaLlamada, de: miId, datos });
    });

    socket.on('llamada:cambiar', ({ otroId } = {}, cb) => {
      if (!otroId || paresVideollamada.get(miId) !== otroId) return cb?.({ error: 'La llamada ya no está conectada.' });
      excluirTemporalmente(miId, otroId);
      cerrarPar(miId, otroId, 'cambio');
      cb?.({ ok: true });
    });

    socket.on('llamada:finalizar', ({ otroId }) => {
      if (otroId && paresVideollamada.get(miId) === otroId) cerrarPar(miId, otroId, 'fin');
    });

    // ---------- Desconexion ----------
    registrarEventosLive(io, socket);
    registrarEventosJuegos(io, socket);

    socket.on('disconnect', async () => {
      marcarDesconectado(miId, socket.id);
      colaBusqueda = colaBusqueda.filter((id) => id !== miId);
      if (!estaConectado(miId)) {
        const llamadaId = llamadaPrivadaDeUsuario.get(miId);
        if (llamadaId) {
          const llamada = llamadasPrivadas.get(llamadaId); const otro = llamada?.de === miId ? llamada.para : llamada?.de;
          if (otro) io.to(`usuario:${otro}`).emit('chat:llamada:estado', { llamadaId, estado: 'finalizada' });
          llamadasPrivadas.delete(llamadaId); if (llamada) { llamadaPrivadaDeUsuario.delete(llamada.de); llamadaPrivadaDeUsuario.delete(llamada.para); }
        }
        const pareja = paresVideollamada.get(miId);
        if (pareja) cerrarPar(miId, pareja, 'desconexion');
        await db.query(`UPDATE usuarios SET ultima_conexion = now(),
          tiempo_activo_segundos = tiempo_activo_segundos + COALESCE(GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (now()-conexion_iniciada_en)))::bigint),0),
          conexion_iniciada_en = NULL WHERE id = $1`, [miId]);
        io.emit('presencia:cambio', { usuario_id: miId, en_linea: false });
      }
    });
  });
}

module.exports = { inicializarSocket, estaConectado };
