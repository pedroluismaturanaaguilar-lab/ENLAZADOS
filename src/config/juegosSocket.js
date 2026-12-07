// Zona de juegos: invitaciones, partidas en tiempo real y apuestas de monedas.
// Las monedas de la apuesta quedan RETENIDAS al empezar (se descuentan a los dos) y al terminar
// se le pagan al ganador, o se devuelven si hay empate o la partida se cancela. Asi nadie puede
// quedar en negativo ni perder monedas por una caida del servidor.
const db = require('./db');
const { emitirA } = require('./io');
const { estaConectado, marcarDesconectado } = require('./presencia');
const { puedenInteractuar } = require('../services/compatibilidad');
const { emitirSaldo, cfgNum } = require('../services/saldo');
const { JUEGOS } = require('../services/juegos');
const { elegirMovimiento } = require('../services/juegos/bot');
const { conCandado } = require('../services/candado');
const crypto = require('crypto');

const partidas = new Map();      // id -> { id, juego, motor, estado, jugadores:[a,b], nombres:[..], apuesta, cerrada, timers:{} }
const partidaDe = new Map();     // usuarioId -> partidaId
const invitaciones = new Map();  // id -> { id, de, a, juego, apuesta, timeout }
let contadorInv = 0;

const nombreDe = async (id) => (await db.query(`SELECT nombre FROM usuarios WHERE id = $1`, [id])).rows[0]?.nombre || 'Jugador';

async function sonAmigos(a, b) {
  const { rows } = await db.query(
    `SELECT 1 FROM amistades WHERE (usuario1_id = $1 AND usuario2_id = $2) OR (usuario1_id = $2 AND usuario2_id = $1)`, [a, b]);
  return rows.length > 0;
}

function emitirEstado(p) {
  const reparto=!!p.animarInicio;
  p.jugadores.forEach((uid, idx) => {
    if (!uid) return;                                   // la maquina no recibe mensajes
    emitirA(uid, 'juego:estado', {
      id: p.id, apuesta: p.apuesta, solitario: !!p.solitario, dificultad: p.dificultad,
      marcador: p.marcador || [0,0], numeroRonda: p.numeroRonda || 1, puntosParaGanar: 3, reparto,
      oponente: { id: p.jugadores[1 - idx], nombre: p.nombres[1 - idx] },
      ...p.motor.vista(p.estado, idx),
    });
  });
  p.animarInicio=false;
}

async function finalizar(p, ganadorIdx, motivo) {
  if (p.cerrada) return;
  p.cerrada = true;
  clearTimeout(p.timerRonda);
  Object.values(p.timers).forEach(clearTimeout);
  p.jugadores.forEach((uid) => { if (partidaDe.get(uid) === p.id) partidaDe.delete(uid); });
  partidas.delete(p.id);

  let premio = 0;
  const ganadorId = ganadorIdx === null || ganadorIdx === undefined ? null : p.jugadores[ganadorIdx];
  try {
    if (!p.solitario && p.apuesta > 0) {
      if (ganadorId) {
        const pozo = p.apuesta * 2;
        const pct = await cfgNum('comision_juegos_porcentaje', 0);
        premio = pozo - Math.floor((pozo * pct) / 100);
        await db.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [premio, ganadorId]);
        await db.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'premio_juego',$3)`,
          [ganadorId, premio, `Ganaste una partida de ${p.motor.nombre}`]);
      } else {
        for (const uid of p.jugadores) {
          await db.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [p.apuesta, uid]);
          await db.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'reembolso_juego',$3)`,
            [uid, p.apuesta, `Empate en ${p.motor.nombre}: se devolvió la apuesta`]);
        }
      }
    }
    if (!p.solitario) {
      await db.query(
        `UPDATE partidas SET estado = 'finalizada', ganador_id = $1, motivo_fin = $2, finalizada_en = now() WHERE id = $3`,
        [ganadorId, ganadorId ? motivo : (motivo === 'abandono' ? 'abandono' : 'empate'), p.id]
      );
    }
  } catch (err) {
    console.error('[juegos] error al cerrar la partida', p.id, err.message);
  }
  // Estado final para los dos (con el resultado) y aviso de saldo
  if (!p.estado.fin) p.estado.fin = { ganador: ganadorIdx ?? null, motivo };
  emitirEstado(p);
  p.jugadores.forEach((uid, idx) => {
    if (!uid) return;
    const hayGanador = ganadorIdx !== null && ganadorIdx !== undefined;
    emitirA(uid, 'juego:fin', {
      id: p.id, apuesta: p.apuesta, motivo, solitario: !!p.solitario,
      resultado: !hayGanador ? 'empate' : (ganadorIdx === idx ? 'ganaste' : 'perdiste'),
      premio: hayGanador && ganadorIdx === idx ? premio : 0, marcador: p.marcador || [0,0],
    });
    if (!p.solitario) emitirSaldo(uid);
  });
}

const PUNTOS_PARA_GANAR=3;
async function terminarRonda(p){
  if(p.cerrada||p.reiniciando||!p.estado.fin)return;
  p.reiniciando=true;
  const ganador=p.estado.fin.ganador;
  if(ganador!==null&&ganador!==undefined)p.marcador[ganador]++;
  const finEncuentro=p.marcador.some(x=>x>=PUNTOS_PARA_GANAR);
  if(finEncuentro){
    const ganadorEncuentro=p.marcador[0]===p.marcador[1]?null:(p.marcador[0]>p.marcador[1]?0:1);
    await finalizar(p,ganadorEncuentro,ganadorEncuentro===null?'empate':'normal');
    return;
  }
  emitirEstado(p);
  p.jugadores.forEach((uid,idx)=>{
    if(!uid)return;
    const resultado=ganador===null||ganador===undefined?'empate':ganador===idx?'ganaste':'perdiste';
    emitirA(uid,'juego:ronda-fin',{id:p.id,resultado,marcador:p.marcador,numeroRonda:p.numeroRonda,siguiente:true});
  });
  p.timerRonda=setTimeout(()=>{
    if(p.cerrada)return;
    p.numeroRonda++;
    p.estado=p.motor.crear();
    p.reiniciando=false;
    p.animarInicio=p.juego==='domino';
    emitirEstado(p);
    if(p.solitario)turnoDelBot(p);
  },3500);
}

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

// Turnos de la maquina: juega con una pausa corta para que se sienta natural
async function turnoDelBot(p) {
  if (!p.solitario || p.botOcupado || p.cerrada) return;
  p.botOcupado = true;
  try {
    for (let guardia = 0; guardia < 80; guardia++) {
      if (p.cerrada || p.estado.fin) break;
      const e = p.estado;
      const lePertenece = p.juego === 'cartas' ? (e.jugadas[0] && !e.jugadas[1]) : e.turno === 1;
      if (!lePertenece) break;
      await pausa(650 + Math.floor(Math.random() * 500));
      if (p.cerrada) break;
      let mov = elegirMovimiento(p.juego, e, 1, p.dificultad);
      let r = p.motor.mover(e, 1, mov);
      if (r.error) {                                       // red de seguridad: nunca debe quedarse trabada
        console.error('[juegos] la maquina eligio un movimiento invalido:', r.error);
        mov = elegirMovimiento(p.juego, e, 1, 'facil'); r = p.motor.mover(e, 1, mov);
        if (r.error) break;
      }
      emitirEstado(p);
      if (e.fin) { await terminarRonda(p); break; }
    }
  } finally { p.botOcupado = false; }
}

function programarAbandono(uid) {
  const id = partidaDe.get(uid);
  const p = id && partidas.get(id);
  if (!p || p.timers[uid]) return;
  cfgNum('segundos_abandono_partida', 45).then((seg) => {
    p.timers[uid] = setTimeout(() => {
      delete p.timers[uid];
      if (!p.cerrada && !estaConectado(uid)) {
        const idx = p.jugadores.indexOf(uid);
        finalizar(p, 1 - idx, 'abandono');
      }
    }, seg * 1000);
  });
}

// Partidas que quedaron "en curso" por un reinicio del servidor: se cancelan y se devuelven las apuestas
async function recuperarPartidasHuerfanas() {
  const { rows } = await db.query(`UPDATE partidas SET estado = 'cancelada', motivo_fin = 'reinicio_servidor', finalizada_en = now()
                                    WHERE estado = 'en_curso' RETURNING jugador1_id, jugador2_id, apuesta, juego`);
  for (const p of rows) {
    if (p.apuesta > 0) {
      for (const uid of [p.jugador1_id, p.jugador2_id].filter(Boolean)) {
        await db.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas + $1 WHERE id = $2`, [p.apuesta, uid]);
        await db.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'reembolso_juego','Partida cancelada por reinicio del servidor')`, [uid, p.apuesta]);
      }
    }
  }
  if (rows.length) console.log(`[juegos] ${rows.length} partidas huérfanas canceladas y apuestas devueltas`);
}

function registrarEventosJuegos(io, socket) {
  const miId = socket.usuario.id;

  // Al (re)conectarse: si tiene una partida en curso, se le reenvia el estado
  const enCurso = partidaDe.get(miId);
  if (enCurso && partidas.get(enCurso)) {
    const p = partidas.get(enCurso);
    clearTimeout(p.timers[miId]); delete p.timers[miId];
    setTimeout(() => emitirEstado(p), 200);
  }
  socket.on('juego:mi-partida', () => {
    const p = partidas.get(partidaDe.get(miId));
    if (p) emitirEstado(p);
  });

  socket.on('juego:invitar', async ({ otroId, juego, apuesta } = {}, cb) => {
    const responder = (r) => { if (typeof cb === 'function') cb(r); };
    try {
      const motor = JUEGOS[juego];
      if (!motor) return responder({ error: 'Juego no disponible' });
      if (!otroId || otroId === miId) return responder({ error: 'Elige a un amigo' });
      if (!(await sonAmigos(miId, otroId)) || !(await puedenInteractuar(miId, otroId))) return responder({ error: 'Solo puedes jugar con tus amigos' });
      if (!estaConectado(otroId)) return responder({ error: 'Tu amigo no está conectado ahora' });
      if (partidaDe.has(miId)) return responder({ error: 'Ya tienes una partida en curso' });
      if (partidaDe.has(otroId)) return responder({ error: 'Tu amigo ya está jugando otra partida' });

      let monto = Math.floor(Number(apuesta) || 0);
      if (monto < 0) monto = 0;
      const prueba = await db.query(`SELECT COALESCE(bool_or(prueba_hasta > (now() AT TIME ZONE 'America/Bogota')::date),false) AS activa
        FROM usuarios WHERE id=ANY(ARRAY[$1::uuid,$2::uuid])`, [miId, otroId]);
      if (prueba.rows[0]?.activa) monto = 0;
      const habilitadas = (await cfgNum('apuestas_habilitadas', 1)) === 1;
      const maxima = await cfgNum('apuesta_maxima', 5);
      if (monto > 0) {
        if (!motor.permiteApuesta) return responder({ error: `${motor.nombre} es de suerte: solo se juega por diversión, sin apuesta` });
        if (!habilitadas) return responder({ error: 'Las apuestas están desactivadas por ahora' });
        if (monto > maxima) return responder({ error: `La apuesta máxima es de ${maxima} monedas` });
        const { rows } = await db.query(`SELECT saldo_monedas FROM usuarios WHERE id = $1`, [miId]);
        if (rows[0].saldo_monedas < monto) return responder({ error: 'No tienes monedas suficientes para esa apuesta' });
      }
      // una sola invitacion pendiente por persona
      for (const inv of invitaciones.values()) if (inv.de === miId) { clearTimeout(inv.timeout); invitaciones.delete(inv.id); }
      const id = `inv${++contadorInv}`;
      const inv = { id, de: miId, a: otroId, juego, apuesta: monto };
      inv.timeout = setTimeout(() => {
        invitaciones.delete(id);
        emitirA(miId, 'juego:invitacion-vencida', { id });
        emitirA(otroId, 'juego:invitacion-vencida', { id });
      }, 60000);
      invitaciones.set(id, inv);
      emitirA(otroId, 'juego:invitacion', { id, de: miId, nombre: await nombreDe(miId), juego, nombre_juego: motor.nombre, emoji: motor.emoji, apuesta: monto });
      responder({ ok: true, id });
    } catch (err) { console.error(err); responder({ error: 'No se pudo enviar la invitación' }); }
  });

  // Jugar contra la maquina: sin apuestas ni monedas (solo para entretenerse)
  socket.on('juego:solitario', ({ juego, dificultad } = {}, cb) => conCandado('juegos', async () => {
    const responder = (r) => { if (typeof cb === 'function') cb(r); };
    const motor = JUEGOS[juego];
    if (!motor) return responder({ error: 'Juego no disponible' });
    if (partidaDe.has(miId)) return responder({ error: 'Ya tienes una partida en curso' });
    const nivel = ['facil', 'normal', 'dificil'].includes(dificultad) ? dificultad : 'normal';
    const id = crypto.randomUUID();
    const p = { id, juego, motor, estado: motor.crear(), jugadores: [miId, null], nombres: [await nombreDe(miId), 'Máquina 🤖'], apuesta: 0, solitario: true, dificultad: nivel, cerrada: false, timers: {}, marcador:[0,0], numeroRonda:1, animarInicio:juego==='domino' };
    partidas.set(id, p); partidaDe.set(miId, id);
    emitirA(miId, 'juego:iniciada', { id, juego });
    emitirEstado(p);
    responder({ ok: true, id });
    turnoDelBot(p);                                         // si le toca empezar a la maquina
  }));

  socket.on('juego:cancelar-invitacion', ({ id } = {}) => {
    const inv = invitaciones.get(id);
    if (inv && inv.de === miId) { clearTimeout(inv.timeout); invitaciones.delete(id); emitirA(inv.a, 'juego:invitacion-vencida', { id }); }
  });

  socket.on('juego:responder', ({ id, aceptar } = {}, cb) => conCandado('juegos', async () => {
    const responder = (r) => { if (typeof cb === 'function') cb(r); };
    const inv = invitaciones.get(id);
    if (!inv || inv.a !== miId) return responder({ error: 'La invitación ya no está disponible' });
    clearTimeout(inv.timeout); invitaciones.delete(id);
    if (!aceptar) { emitirA(inv.de, 'juego:rechazada', { id, nombre: await nombreDe(miId) }); return responder({ ok: true }); }

    try {
      if (partidaDe.has(inv.de) || partidaDe.has(inv.a)) return responder({ error: 'Alguno de los dos ya está en una partida' });
      if (!estaConectado(inv.de)) return responder({ error: 'Quien te invitó ya no está conectado' });
      const motor = JUEGOS[inv.juego];
      // Retener la apuesta de los dos (todo o nada)
      const client = await db.pool.connect();
      let partidaId;
      try {
        await client.query('BEGIN');
        if (inv.apuesta > 0) {
          for (const uid of [inv.de, inv.a]) {
            const r = await client.query(`UPDATE usuarios SET saldo_monedas = saldo_monedas - $1 WHERE id = $2 AND saldo_monedas >= $1 RETURNING id`, [inv.apuesta, uid]);
            if (r.rows.length === 0) { await client.query('ROLLBACK'); emitirA(inv.de, 'juego:rechazada', { id, motivo: 'sin_monedas' }); return responder({ error: 'Alguno de los dos no tiene monedas suficientes' }); }
            await client.query(`INSERT INTO movimientos_monedas (usuario_id, cantidad, tipo, motivo) VALUES ($1,$2,'apuesta_juego',$3)`, [uid, -inv.apuesta, `Apuesta en ${motor.nombre}`]);
          }
        }
        const ins = await client.query(`INSERT INTO partidas (juego, jugador1_id, jugador2_id, apuesta) VALUES ($1,$2,$3,$4) RETURNING id`, [inv.juego, inv.de, inv.a, inv.apuesta]);
        partidaId = ins.rows[0].id;
        await client.query('COMMIT');
      } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }

      const p = { id: partidaId, juego: inv.juego, motor, estado: motor.crear(), jugadores: [inv.de, inv.a], nombres: [await nombreDe(inv.de), await nombreDe(inv.a)], apuesta: inv.apuesta, cerrada: false, timers: {}, marcador:[0,0], numeroRonda:1, animarInicio:inv.juego==='domino' };
      partidas.set(partidaId, p);
      p.jugadores.forEach((uid) => partidaDe.set(uid, partidaId));
      p.jugadores.forEach((uid) => { emitirA(uid, 'juego:iniciada', { id: partidaId, juego: inv.juego }); emitirSaldo(uid); });
      emitirEstado(p);
      responder({ ok: true, id: partidaId });
    } catch (err) { console.error(err); responder({ error: 'No se pudo iniciar la partida' }); }
  }));

  socket.on('juego:mover', async ({ partidaId, mov } = {}, cb) => {
    const responder = (r) => { if (typeof cb === 'function') cb(r); };
    const p = partidas.get(partidaId);
    if (!p || p.cerrada) return responder({ error: 'La partida ya terminó' });
    const idx = p.jugadores.indexOf(miId);
    if (idx === -1) return responder({ error: 'No participas en esta partida' });
    const r = p.motor.mover(p.estado, idx, mov);
    if (r.error) return responder({ error: r.error });
    emitirEstado(p);
    if (p.estado.fin) await terminarRonda(p);
    else if (p.solitario) turnoDelBot(p);
    responder({ ok: true });
  });

  socket.on('juego:abandonar', async ({ partidaId } = {}) => {
    const p = partidas.get(partidaId);
    if (!p) return;
    const idx = p.jugadores.indexOf(miId);
    if (idx !== -1) await finalizar(p, 1 - idx, 'abandono');
  });

  socket.on('disconnect', () => {
    marcarDesconectado(miId, socket.id);
    if (!estaConectado(miId)) {
      programarAbandono(miId);
      for (const inv of invitaciones.values()) if (inv.de === miId) { clearTimeout(inv.timeout); invitaciones.delete(inv.id); emitirA(inv.a, 'juego:invitacion-vencida', { id: inv.id }); }
    }
  });
}

module.exports = { registrarEventosJuegos, recuperarPartidasHuerfanas };
