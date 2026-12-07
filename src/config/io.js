// Guarda la instancia de Socket.IO para poder emitir eventos desde los
// controladores (avisos de amistad, mensajes, notificaciones...).
let io = null;
function setIO(instancia) { io = instancia; }
function emitirA(usuarioId, evento, datos) { if (io) io.to(`usuario:${usuarioId}`).emit(evento, datos || {}); }
function emitirASala(sala, evento, datos) { if (io) io.to(sala).emit(evento, datos); }
function emitirATodos(evento, datos) { if (io) io.emit(evento, datos || {}); }
module.exports = { emitirATodos, setIO, emitirA, emitirASala };
