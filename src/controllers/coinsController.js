const db = require('../config/db');

async function miSaldo(req, res) {
  const { rows } = await db.query(`SELECT saldo_monedas FROM usuarios WHERE id = $1`, [req.usuario.id]);
  return res.json({ saldo: rows[0]?.saldo_monedas || 0 });
}

async function solicitarMonedas(req, res) {
  const { cantidad, mensaje } = req.body;
  const cant = Number(cantidad);
  if (!cant || cant <= 0) return res.status(400).json({ error: 'Indica una cantidad válida' });

  await db.query(
    `INSERT INTO solicitudes_monedas (usuario_id, cantidad_solicitada, mensaje) VALUES ($1,$2,$3)`,
    [req.usuario.id, cant, mensaje || null]
  );
  return res.status(201).json({ mensaje: 'Solicitud enviada al administrador' });
}

async function misSolicitudes(req, res) {
  const { rows } = await db.query(
    `SELECT id, cantidad_solicitada, mensaje, estado, creado_en, resuelta_en
     FROM solicitudes_monedas WHERE usuario_id = $1 ORDER BY creado_en DESC`,
    [req.usuario.id]
  );
  return res.json(rows);
}

async function comprarConComprobante(req, res) {
  const { cantidad, monto_declarado, metodo } = req.body;
  const cant = Number(cantidad);
  if (!cant || cant <= 0) return res.status(400).json({ error: 'Indica una cantidad válida de monedas' });
  if (!['wompi', 'nequi'].includes(metodo)) return res.status(400).json({ error: 'Método inválido' });
  if (!req.file) return res.status(400).json({ error: 'Debes subir el pantallazo del comprobante' });

  const rutaRelativa = `/uploads/comprobantes/${req.file.filename}`;
  const { rows } = await db.query(
    `INSERT INTO compras_monedas (usuario_id, metodo, cantidad_solicitada, monto_declarado, comprobante_ruta)
     VALUES ($1,$2,$3,$4,$5) RETURNING id, estado, creado_en`,
    [req.usuario.id, metodo, cant, Number(monto_declarado) || null, rutaRelativa]
  );
  return res.status(201).json({ mensaje: 'Comprobante recibido. El administrador verificará tu pago.', compra: rows[0] });
}

async function misCompras(req, res) {
  const { rows } = await db.query(
    `SELECT id, metodo, cantidad_solicitada, cantidad_aprobada, estado, creado_en, resuelta_en
     FROM compras_monedas WHERE usuario_id = $1 ORDER BY creado_en DESC`,
    [req.usuario.id]
  );
  return res.json(rows);
}

// Config segura de exponer a cualquier usuario logueado (precios, links de pago, etc.)
async function configuracionPublica(req, res) {
  const { rows } = await db.query(
    `SELECT clave, valor FROM configuracion_plataforma
     WHERE clave IN ('llamadas_gratis','duracion_llamada_gratis_segundos','mensajes_gratis_por_conversacion',
                      'mensajes_por_moneda','precio_monedas_5','precio_monedas_10','precio_monedas_15',
                      'precio_monedas_20','minutos_por_5_monedas','wompi_link','nequi_numero','informacion_plataforma','likes_para_recompensa','monedas_recompensa_likes','max_video_segundos','apuestas_habilitadas','apuesta_maxima','lives_max_espectadores')`
  );
  const config = {};
  rows.forEach((r) => { config[r.clave] = r.valor; });
  return res.json(config);
}

// Servidores para conectar videollamadas y en vivo. STUN sirve en la misma red/casos simples;
// para que funcione entre redes distintas (datos moviles <-> WiFi) hace falta un servidor TURN.
function servidoresIce(req, res) {
  const ice = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  if (process.env.TURN_URL) {
    ice.push({
      urls: process.env.TURN_URL.split(',').map((u) => u.trim()),
      username: process.env.TURN_USER || undefined,
      credential: process.env.TURN_PASS || undefined,
    });
  }
  return res.json({ iceServers: ice, turn: Boolean(process.env.TURN_URL) });
}

// Comprobantes de pago: solo los puede ver quien los subio y el administrador
async function verComprobante(req, res) {
  const archivo = req.params.archivo;
  if (!/^[a-f0-9]{32}\.(png|jpg|jpeg|webp|pdf)$/i.test(archivo)) return res.status(400).json({ error: 'Archivo no válido' });
  const { rows } = await db.query(`SELECT usuario_id FROM compras_monedas WHERE comprobante_ruta = $1`, [`/uploads/comprobantes/${archivo}`]);
  if (!rows.length || (rows[0].usuario_id !== req.usuario.id && req.usuario.rol !== 'admin')) {
    return res.status(404).json({ error: 'No encontrado' });
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return res.sendFile(require('path').join(__dirname, '../../uploads/comprobantes', archivo));
}

module.exports = {
  verComprobante, servidoresIce, miSaldo, solicitarMonedas, misSolicitudes,
  comprarConComprobante, misCompras, configuracionPublica,
};
