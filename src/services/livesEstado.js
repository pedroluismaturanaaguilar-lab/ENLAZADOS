// Estado en memoria de las transmisiones en vivo activas.
const lives = new Map();    // anfitrionId -> live
const viewerDe = new Map(); // espectadorId -> anfitrionId
module.exports = { lives, viewerDe };
