// Cola en memoria por clave: serializa operaciones que comparten estado (por ejemplo,
// iniciar dos transmisiones a la vez o aceptar dos invitaciones simultáneamente).
const colas = new Map();

async function conCandado(clave, operacion) {
  const anterior = colas.get(clave) || Promise.resolve();
  let liberar;
  const turno = new Promise((resolve) => { liberar = resolve; });
  colas.set(clave, turno);
  await anterior;
  try {
    return await operacion();
  } finally {
    liberar();
    if (colas.get(clave) === turno) colas.delete(clave);
  }
}

module.exports = { conCandado };
