// Respuesta de error uniforme: un identificador mal escrito (uuid invalido) es un error del usuario (400),
// no un fallo del servidor (500).
function responderError(res, err, mensajePorDefecto) {
  if (err && err.code === '22P02') return res.status(400).json({ error: 'Identificador inválido' });
  console.error('[error]', err && err.message);
  return res.status(500).json({ error: mensajePorDefecto });
}
module.exports = { responderError };
