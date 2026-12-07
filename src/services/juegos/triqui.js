// Triqui (tres en raya). Juego de habilidad: permite apuesta.
const LINEAS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

function crear() {
  return { tablero: Array(9).fill(null), turno: Math.random() < 0.5 ? 0 : 1, fin: null };
}

function mover(s, idx, mov) {
  if (s.fin) return { error: 'La partida ya terminó' };
  if (s.turno !== idx) return { error: 'No es tu turno' };
  const c = Number(mov && mov.celda);
  if (!Number.isInteger(c) || c < 0 || c > 8) return { error: 'Casilla inválida' };
  if (s.tablero[c] !== null) return { error: 'Esa casilla ya está ocupada' };
  s.tablero[c] = idx;
  const linea = LINEAS.find((l) => l.every((i) => s.tablero[i] === idx));
  if (linea) s.fin = { ganador: idx, motivo: 'normal', linea };
  else if (s.tablero.every((x) => x !== null)) s.fin = { ganador: null, motivo: 'empate' };
  else s.turno = 1 - idx;
  return { ok: true };
}

function vista(s, idx) {
  return { juego: 'triqui', yo: idx, turno: s.turno, tablero: s.tablero, simbolos: ['X', 'O'], fin: s.fin };
}

module.exports = { clave: 'triqui', nombre: 'Triqui', emoji: '❌⭕', permiteApuesta: true, crear, mover, vista };
