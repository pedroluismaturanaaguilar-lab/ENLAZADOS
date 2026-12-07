// Presencia en tiempo real: quien tiene al menos un socket abierto AHORA.
// Vive en su propio modulo para que socket.js y los controladores lo usen
// sin dependencias circulares.
const conectados = new Map(); // usuarioId -> Set de socket.id

function marcarConectado(usuarioId, socketId) {
  if (!conectados.has(usuarioId)) conectados.set(usuarioId, new Set());
  conectados.get(usuarioId).add(socketId);
}
function marcarDesconectado(usuarioId, socketId) {
  const set = conectados.get(usuarioId);
  if (!set) return;
  set.delete(socketId);
  if (set.size === 0) conectados.delete(usuarioId);
}
function estaConectado(usuarioId) { return conectados.has(usuarioId); }
function idsConectados() { return Array.from(conectados.keys()); }

function numeroConexiones(usuarioId) { return conectados.has(usuarioId) ? conectados.get(usuarioId).size : 0; }

module.exports = { numeroConexiones, marcarConectado, marcarDesconectado, estaConectado, idsConectados };
