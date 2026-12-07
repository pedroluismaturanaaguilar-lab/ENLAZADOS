// Domino doble-seis para 2 jugadores. Juego de habilidad (con algo de suerte): permite apuesta.
// Reglas: 7 fichas cada uno, el resto es el pozo. Si no tienes ficha que encaje debes robar
// del pozo hasta poder jugar; si el pozo esta vacio y no puedes, pasas. Gana quien se queda sin
// fichas; si ambos pasan seguidos (juego cerrado) gana quien tenga menos puntos.
function barajar(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const suma = (mano) => mano.reduce((t, f) => t + f[0] + f[1], 0);

function crear() {
  const fichas = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) fichas.push([a, b]);
  barajar(fichas);
  const manos = [fichas.slice(0, 7), fichas.slice(7, 14)];
  const pozo = fichas.slice(14);
  // empieza quien tenga el doble mas alto (si nadie tiene doble, la ficha de mayor suma)
  let turno = 0; let mejor = -1;
  manos.forEach((m, i) => m.forEach((f) => {
    const valor = f[0] === f[1] ? 100 + f[0] : f[0] + f[1];
    if (valor > mejor) { mejor = valor; turno = i; }
  }));
  return { manos, pozo, tablero: [], extremos: null, turno, pasesSeguidos: 0, fin: null };
}

const encaja = (f, extremos) => !extremos || f.includes(extremos[0]) || f.includes(extremos[1]);
const puedeJugar = (mano, extremos) => mano.some((f) => encaja(f, extremos));

function mover(s, idx, mov) {
  if (s.fin) return { error: 'La partida ya terminó' };
  if (s.turno !== idx) return { error: 'No es tu turno' };
  const mano = s.manos[idx];
  const accion = mov && mov.accion;

  if (accion === 'jugar') {
    const a = Number(mov.ficha && mov.ficha[0]); const b = Number(mov.ficha && mov.ficha[1]);
    const pos = mano.findIndex((f) => (f[0] === a && f[1] === b) || (f[0] === b && f[1] === a));
    if (pos === -1) return { error: 'Esa ficha no está en tu mano' };
    const f = mano[pos];
    if (!s.extremos) {
      s.tablero.push([f[0], f[1]]); s.extremos = [f[0], f[1]];
    } else {
      const lado = mov.lado === 'izq' ? 'izq' : mov.lado === 'der' ? 'der' : null;
      if (!lado) return { error: 'Elige en qué lado jugar' };
      if (lado === 'izq') {
        if (!f.includes(s.extremos[0])) return { error: 'Esa ficha no encaja en ese lado' };
        const nuevo = f[0] === s.extremos[0] ? f[1] : f[0];     // lo que queda libre
        const orient = f[1] === s.extremos[0] ? [f[0], f[1]] : [f[1], f[0]];
        s.tablero.unshift(orient); s.extremos[0] = nuevo;
      } else {
        if (!f.includes(s.extremos[1])) return { error: 'Esa ficha no encaja en ese lado' };
        const nuevo = f[0] === s.extremos[1] ? f[1] : f[0];
        const orient = f[0] === s.extremos[1] ? [f[0], f[1]] : [f[1], f[0]];
        s.tablero.push(orient); s.extremos[1] = nuevo;
      }
    }
    mano.splice(pos, 1);
    s.pasesSeguidos = 0;
    if (mano.length === 0) { s.fin = { ganador: idx, motivo: 'normal' }; return { ok: true }; }
    s.turno = 1 - idx;
    return { ok: true };
  }

  if (accion === 'robar') {
    if (puedeJugar(mano, s.extremos)) return { error: 'Tienes una ficha para jugar, no puedes robar' };
    if (s.pozo.length === 0) return { error: 'El pozo está vacío: debes pasar' };
    mano.push(s.pozo.pop());
    return { ok: true };
  }

  if (accion === 'pasar') {
    if (puedeJugar(mano, s.extremos)) return { error: 'Tienes una ficha para jugar, no puedes pasar' };
    if (s.pozo.length > 0) return { error: 'Aún hay fichas en el pozo: debes robar' };
    s.pasesSeguidos++;
    if (s.pasesSeguidos >= 2) {
      const s0 = suma(s.manos[0]); const s1 = suma(s.manos[1]);
      s.fin = { ganador: s0 === s1 ? null : (s0 < s1 ? 0 : 1), motivo: s0 === s1 ? 'empate' : 'cerrado', puntos: [s0, s1] };
    } else s.turno = 1 - idx;
    return { ok: true };
  }
  return { error: 'Movimiento inválido' };
}

function vista(s, idx) {
  return {
    juego: 'domino', yo: idx, turno: s.turno, tablero: s.tablero, extremos: s.extremos,
    miMano: s.manos[idx], fichasOponente: s.manos[1 - idx].length, pozo: s.pozo.length,
    puedoJugar: s.turno === idx ? puedeJugar(s.manos[idx], s.extremos) : false,
    fin: s.fin, manoOponente: s.fin ? s.manos[1 - idx] : undefined,
  };
}

module.exports = { clave: 'domino', nombre: 'Dominó', emoji: '🁫', permiteApuesta: true, crear, mover, vista };
