// Mayor carta: cada ronda los dos voltean una carta y gana el punto la mas alta.
// Se juega a 5 rondas (si hay empate se sigue hasta desempatar). Es un juego de SUERTE,
// por eso NO permite apuestas: es solo para divertirse entre amigos.
const PALOS = ['♠', '♥', '♦', '♣'];
const NOMBRES = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

function crearMazo() {
  const m = [];
  for (const p of PALOS) for (let v = 2; v <= 14; v++) m.push({ v, p, txt: `${NOMBRES[v] || v}${p}` });
  for (let i = m.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [m[i], m[j]] = [m[j], m[i]]; }
  return m;
}

function crear() {
  return { mazo: crearMazo(), jugadas: [null, null], puntos: [0, 0], ronda: 1, historial: [], fin: null };
}

function mover(s, idx, mov) {
  if (s.fin) return { error: 'La partida ya terminó' };
  if (!mov || mov.accion !== 'voltear') return { error: 'Movimiento inválido' };
  if (s.jugadas[idx]) return { error: 'Ya volteaste tu carta, espera a la otra persona' };
  s.jugadas[idx] = s.mazo.pop();
  if (s.jugadas[0] && s.jugadas[1]) {
    const [a, b] = s.jugadas;
    const ganador = a.v === b.v ? null : (a.v > b.v ? 0 : 1);
    if (ganador !== null) s.puntos[ganador]++;
    s.historial.push({ ronda: s.ronda, cartas: [a.txt, b.txt], ganador });
    s.jugadas = [null, null];
    s.ronda++;
    const jugadas = s.historial.length;
    if (jugadas >= 5 && s.puntos[0] !== s.puntos[1]) {
      s.fin = { ganador: s.puntos[0] > s.puntos[1] ? 0 : 1, motivo: 'normal' };
    } else if (s.mazo.length < 2) {
      s.fin = s.puntos[0] === s.puntos[1] ? { ganador: null, motivo: 'empate' } : { ganador: s.puntos[0] > s.puntos[1] ? 0 : 1, motivo: 'normal' };
    }
  }
  return { ok: true };
}

function vista(s, idx) {
  return {
    juego: 'cartas', yo: idx, ronda: s.ronda, puntos: s.puntos,
    yaVolteeMiCarta: !!s.jugadas[idx], oponenteYaVolteo: !!s.jugadas[1 - idx],
    historial: s.historial.slice(-5), fin: s.fin,
  };
}

module.exports = { clave: 'cartas', nombre: 'Mayor carta', emoji: '🃏', permiteApuesta: false, crear, mover, vista };
