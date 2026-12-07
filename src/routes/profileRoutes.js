const express = require('express');
const router = express.Router();
const { verificarArchivos } = require('../services/seguridad');
const { requiereAuth } = require('../middleware/auth');
const upload = require('../middleware/upload');
const profileController = require('../controllers/profileController');
const photoController = require('../controllers/photoController');
const misPublicaciones = require('../controllers/misPublicacionesController');

router.get('/perfil/mio', requiereAuth, profileController.miPerfil);
router.put('/perfil/mio', requiereAuth, profileController.actualizarMiPerfil);
router.put('/perfil/password', requiereAuth, profileController.cambiarPassword);
router.get('/perfil/imagenes', requiereAuth, photoController.miIdentidad);
router.get('/perfil/:id', requiereAuth, profileController.verPerfilPublico);

router.get('/fotos', requiereAuth, photoController.misFotos);
router.put('/perfil/imagenes/:tipo', requiereAuth, upload.single('foto'), verificarArchivos, photoController.actualizarIdentidad);
router.delete('/perfil/imagenes/:tipo', requiereAuth, photoController.eliminarIdentidad);
router.get('/mis-publicaciones', requiereAuth, misPublicaciones.listarMias);
router.delete('/mis-publicaciones/:id', requiereAuth, misPublicaciones.eliminarMia);
router.post('/fotos', requiereAuth, upload.single('foto'), verificarArchivos, photoController.subirFoto);
router.put('/fotos/:id', requiereAuth, upload.single('foto'), verificarArchivos, photoController.reemplazarFoto);
router.patch('/fotos/:id/principal', requiereAuth, photoController.marcarPrincipal);
router.delete('/fotos/:id', requiereAuth, photoController.eliminarFoto);

module.exports = router;
