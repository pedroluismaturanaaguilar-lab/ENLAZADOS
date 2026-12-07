require('dotenv').config();
// Sin esto, un error dentro de una funcion async de Express (por ejemplo un id invalido en la URL)
// se convertia en una "promesa rechazada sin atender" y TUMBABA TODO EL SERVIDOR.
require('express-async-errors');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');

const authRoutes = require('./routes/authRoutes');
const profileRoutes = require('./routes/profileRoutes');
const adminRoutes = require('./routes/adminRoutes');
const friendsRoutes = require('./routes/friendsRoutes');
const discoverRoutes = require('./routes/discoverRoutes');
const chatRoutes = require('./routes/chatRoutes');
const coinsRoutes = require('./routes/coinsRoutes');
const notificationsRoutes = require('./routes/notificationsRoutes');
const postsRoutes = require('./routes/postsRoutes');
const livesRoutes = require('./routes/livesRoutes');
const { temaPublico } = require('./controllers/temaController');
const { iniciarLimpieza } = require('./services/limpieza');
const { crearAdminInicial } = require('./services/adminInicial');
const { cifrarCedulasAntiguas } = require('./services/migraciones');
const { recuperarPartidasHuerfanas } = require('./config/juegosSocket');
const { cerrarLivesHuerfanos } = require('./config/livesSocket');
const db = require('./config/db');
const { inicializarSocket } = require('./config/socket');
const places = require('./controllers/placesController');

// Aseguramos que existan las carpetas de subidas (por si el ZIP no las trajo)
['photos', 'chat', 'comprobantes', 'publicaciones'].forEach((d) => fs.mkdirSync(path.join(__dirname, '../uploads', d), { recursive: true }));

// Red de seguridad: un error inesperado se registra, pero el servidor SIGUE funcionando
process.on('unhandledRejection', (err) => console.error('[error no controlado]', err && err.message ? err.message : err));
process.on('uncaughtException', (err) => console.error('[excepcion no controlada]', err && err.message ? err.message : err));

const PROD = process.env.NODE_ENV === 'production';

// En produccion el servidor SE NIEGA A ARRANCAR con secretos debiles o de ejemplo:
// asi nunca queda publicada una plataforma con llaves adivinables.
(function exigirConfiguracionSegura() {
  const problemas = [];
  const jwt = process.env.JWT_SECRET || '';
  if (jwt.length < 32 || /cambia_esto|clave-de-prueba|changeme|secret/i.test(jwt)) problemas.push('JWT_SECRET debe tener al menos 32 caracteres aleatorios.');
  if ((process.env.DATA_ENCRYPTION_KEY || '').length < 32) problemas.push('DATA_ENCRYPTION_KEY debe tener al menos 32 caracteres aleatorios.');
  if (!problemas.length) return;
  const texto = '⚠️  Configuración insegura:\n  - ' + problemas.join('\n  - ');
  if (PROD) { console.error(texto + '\nEl servidor no arrancará hasta corregirlo.'); process.exit(1); }
  console.warn(texto + '\n(En producción esto impediría arrancar.)');
})();

const app = express();
// Detras de un proxy/tunel (Render, Cloudflare, ngrok...) hay que confiar en el para ver la IP real;
// si no, TODOS los usuarios compartirian el mismo limite de intentos de inicio de sesion.
if (process.env.TRUST_PROXY !== '0') app.set('trust proxy', 1);
app.disable('x-powered-by');
// En produccion todo el trafico debe ir cifrado (https): si llega por http se redirige
if (PROD) {
  app.use((req, res, next) => {
    if (req.headers['x-forwarded-proto'] === 'http' && req.path !== '/api/salud') return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    next();
  });
}
const servidorHttp = http.createServer(app);
const io = new Server(servidorHttp);
inicializarSocket(io);

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'no-referrer' },
  hsts: PROD ? { maxAge: 31536000, includeSubDomains: true } : false,   // https siempre (solo cuando esta publicada)
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'upgrade-insecure-requests': PROD ? [] : null,    // en local (http://192.168...) no se fuerza https
      'img-src': ["'self'", 'data:', 'blob:', 'https://unpkg.com', 'https://*.tile.openstreetmap.org'],
      'script-src': ["'self'", 'https://unpkg.com'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
      'media-src': ["'self'", 'blob:'],
      'connect-src': ["'self'", 'ws:', 'wss:'],
      'frame-ancestors': ["'none'"],                   // nadie puede meter la pagina en un iframe (clickjacking)
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
    },
  },
}));
// El navegador solo puede usar la camara/microfono en esta misma pagina; nada mas
app.use((req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()'); next(); });

// CORS cerrado: el sitio y la API son el mismo origen. Solo se abre si defines CORS_ORIGINS=https://tudominio.com
const origenes = (process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
app.use(cors({ origin: origenes.length ? origenes : false }));
app.use(express.json({ limit: '200kb' }));

// Limites de peticiones por conexion (frenan abuso, fuerza bruta y saturacion)
const limiteApi = rateLimit({ windowMs: 60 * 1000, max: Number(process.env.API_RATE_LIMIT) || 600, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiadas solicitudes. Espera un momento.' } });
const limiteSubidas = rateLimit({ windowMs: 60 * 60 * 1000, max: 80, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados archivos subidos. Inténtalo más tarde.' } });
app.use('/api', limiteApi);
app.post(['/api/fotos', '/api/publicaciones', '/api/monedas/comprar', '/api/chat/:otroId/archivo'], limiteSubidas);

// Los comprobantes de pago NO se sirven de forma publica (solo el dueño y el admin, por /api/comprobantes/...)
app.use('/uploads/comprobantes', (req, res) => res.status(404).json({ error: 'No encontrado' }));
app.use('/uploads', express.static(path.join(__dirname, '../uploads'), {
  dotfiles: 'deny', index: false,
  setHeaders: (res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");   // un archivo subido jamas puede ejecutar codigo
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Robots-Tag', 'noindex');
  },
}));
app.use(express.static(path.join(__dirname, '../public'), {
  setHeaders: (res, ruta) => { if (/\.(html|js|css)$/.test(ruta)) res.setHeader('Cache-Control', 'no-cache'); },
}));

// IMPORTANTE: /api/salud (y /api/tema) van ANTES de montar los routers que usan
// router.use(requiereAuth) sin un path especifico: ese middleware intercepta
// CUALQUIER /api/* que llegue hasta ese router.
app.get('/api/salud', (req, res) => res.json({ estado: 'ok' }));
app.get('/api/tema', temaPublico);          // publico: la decoracion de temporada tambien se ve antes de iniciar sesion
// Proxy de mosaicos Geoapify: conserva la API key en el servidor y reemplaza el endpoint OSM bloqueado.
app.get('/mapa/tiles/:z/:x/:y.png', rateLimit({ windowMs: 60 * 1000, max: 240, standardHeaders: true, legacyHeaders: false }), places.mosaicoGeoapify);

app.use('/api/auth', authRoutes);
app.use('/api', profileRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', friendsRoutes);
app.use('/api', discoverRoutes);
app.use('/api', chatRoutes);
app.use('/api', notificationsRoutes);
app.use('/api', coinsRoutes);
app.use('/api', postsRoutes);
app.use('/api', livesRoutes);

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  // Identificador mal escrito en la URL (uuid invalido) -> 400 en vez de un error interno
  if (err && err.code === '22P02') return res.status(400).json({ error: 'Identificador inválido' });
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status >= 500) console.error('[error]', err.message);
  const mensaje = err.code === 'LIMIT_FILE_SIZE' ? 'El archivo es demasiado grande'
    : (status >= 500 ? 'Ocurrió un error en el servidor. Inténtalo de nuevo.' : err.message);
  res.status(status).json({ error: mensaje });
});

const PORT = process.env.PORT || 3000;

// El esquema es idempotente (CREATE ... IF NOT EXISTS / ON CONFLICT DO NOTHING):
// se aplica en cada arranque, asi las tablas nuevas aparecen SIN borrar tus datos.
async function aplicarEsquema() {
  const sql = fs.readFileSync(path.join(__dirname, 'db/schema.sql'), 'utf8');
  await db.query(sql);
  // Lo que haya quedado abierto por un reinicio: partidas con apuesta (se devuelven las monedas) y transmisiones
  await recuperarPartidasHuerfanas();
  await cerrarLivesHuerfanos();
  await cifrarCedulasAntiguas();
  await crearAdminInicial();
}

aplicarEsquema()
  .then(() => {
    servidorHttp.listen(PORT, () => {
      console.log(`Servidor escuchando en el puerto interno ${PORT} (HTTP + Socket.IO)`);
      iniciarLimpieza();
    });
  })
  .catch((err) => { console.error('[inicio] no se pudo preparar la aplicación:', err.message); process.exitCode = 1; servidorHttp.close(); db.pool.end(); });
