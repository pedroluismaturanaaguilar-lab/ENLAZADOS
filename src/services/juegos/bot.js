const LINEAS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
const ganador = (b) => LINEAS.find((l) => l.every((i) => b[i] !== null && b[i] === b[l[0]]))?.map((i) => b[i])[0];

function elegirTriqui(estado, idx, nivel) {
  const disponibles = estado.tablero.map((v, i) => v === null ? i : -1).filter((i) => i >= 0);
  if (nivel !== 'dificil') {
    const ganar = disponibles.find((c) => { const b = [...estado.tablero]; b[c] = idx; return ganador(b) === idx; });
    if (ganar !== undefined) return { celda: ganar };
    if (nivel === 'normal') {
      const bloquear = disponibles.find((c) => { const b = [...estado.tablero]; b[c] = 1 - idx; return ganador(b) === 1 - idx; });
      if (bloquear !== undefined) return { celda: bloquear };
      for (const preferida of [4,0,2,6,8,1,3,5,7]) if (disponibles.includes(preferida)) return { celda: preferida };
    }
    return { celda: disponibles[Math.floor(Math.random() * disponibles.length)] };
  }
  function minimax(b, turno, profundidad) {
    const g = ganador(b);
    if (g === idx) return 10 - profundidad;
    if (g === 1 - idx) return profundidad - 10;
    const libres = b.map((v, i) => v === null ? i : -1).filter((i) => i >= 0);
    if (!libres.length) return 0;
    const scores = libres.map((c) => { b[c] = turno; const s = minimax(b, 1 - turno, profundidad + 1); b[c] = null; return s; });
    return turno === idx ? Math.max(...scores) : Math.min(...scores);
  }
  let mejor = -Infinity, jugada = disponibles[0];
  for (const c of disponibles) {
    const b = [...estado.tablero]; b[c] = idx;
    const score = minimax(b, 1 - idx, 1);
    if (score > mejor) { mejor = score; jugada = c; }
  }
  return { celda: jugada };
}

function elegirDomino(estado, idx) {
  const mano = estado.manos[idx];
  for (const ficha of mano) {
    if (!estado.extremos) return { accion: 'jugar', ficha, lado: 'der' };
    if (ficha.includes(estado.extremos[0])) return { accion: 'jugar', ficha, lado: 'izq' };
    if (ficha.includes(estado.extremos[1])) return { accion: 'jugar', ficha, lado: 'der' };
  }
  if (estado.pozo.length) return { accion: 'robar' };
  return { accion: 'pasar' };
}

function elegirMovimiento(juego, estado, idx, dificultad = 'normal') {
  if (juego === 'triqui') return elegirTriqui(estado, idx, dificultad);
  if (juego === 'domino') return elegirDomino(estado, idx);
  if (juego === 'cartas') return { accion: 'voltear' };
  return null;
}

module.exports = { elegirMovimiento };
