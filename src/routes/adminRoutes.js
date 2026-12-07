const express = require('express');
const router = express.Router();
const { requiereAuth, requiereAdmin } = require('../middleware/auth');
const c = require('../controllers/adminController');
const notif = require('../controllers/notificationsController');
const posts = require('../controllers/postsController');
const livesC = require('../controllers/livesController');
const temaC = require('../controllers/temaController');

router.use(requiereAuth, requiereAdmin);

router.get('/dashboard', c.dashboard);
router.put('/mi-password', c.cambiarMiPassword);

router.get('/usuarios', c.listarUsuarios);
router.get('/usuarios/prueba', c.usuariosPrueba);
router.post('/promociones', c.otorgarBeneficio);
router.patch('/usuarios/:id/estado', c.cambiarEstadoUsuario);
router.post('/usuarios/:id/restablecer-password', c.restablecerPasswordUsuario);
router.delete('/usuarios/:id', c.eliminarUsuario);

router.get('/fotos', c.listarFotos);
router.patch('/fotos/:id', c.moderarFoto);

router.get('/reportes', c.listarReportes);
router.patch('/reportes/:id', c.actualizarReporte);

router.get('/monedas/solicitudes', c.listarSolicitudesMonedas);
router.patch('/monedas/solicitudes/:id', c.resolverSolicitudMonedas);
router.get('/monedas/compras', c.listarCompras);
router.patch('/monedas/compras/:id', c.resolverCompra);

router.post('/notificaciones', notif.enviarAdmin);
router.get('/temporadas', temaC.adminTemporadas);
router.post('/temporada', temaC.adminCambiarTemporada);
router.post('/temporadas', temaC.adminCrearTemporada);
router.patch('/temporadas/:clave/fechas', temaC.adminGuardarFechas);
router.get('/lives', livesC.adminLives);
router.get('/live-videos', livesC.adminListarVideos);
router.get('/live-videos/:id/archivo', livesC.adminServirVideo);
router.delete('/live-videos/:id', livesC.adminEliminarVideo);
router.post('/lives/:hostId/finalizar', livesC.adminFinalizarLive);
router.get('/regalos', livesC.adminListarRegalos);
router.patch('/regalos/:clave', livesC.adminEditarRegalo);
router.get('/partidas', livesC.adminPartidas);
router.get('/publicaciones', posts.adminListar);
router.delete('/publicaciones/:id', posts.adminEliminar);
router.post('/reportes/:id/mensaje', c.mensajeAlReportante);

router.get('/estadisticas', c.estadisticas);
router.get('/actividad', c.actividad);

router.get('/configuracion', c.listarConfiguracion);
router.patch('/configuracion/:clave', c.actualizarConfiguracion);

module.exports = router;
