const triqui = require('./triqui');
const domino = require('./domino');
const cartas = require('./cartas');
const JUEGOS = { triqui, domino, cartas };
const catalogo = () => Object.values(JUEGOS).map((j) => ({ clave: j.clave, nombre: j.nombre, emoji: j.emoji, permite_apuesta: j.permiteApuesta }));
module.exports = { JUEGOS, catalogo };
