const express = require('express');
const router = express.Router();
const { requiereAuth } = require('../middleware/auth');
const c = require('../controllers/livesController');
const uploadVideo = require('../middleware/uploadLiveVideo');
const { verificarArchivos } = require('../services/seguridad');

router.get('/lives', requiereAuth, c.listarLives);
router.get('/regalos', requiereAuth, c.listarRegalos);
router.post('/usuarios/:id/seguir', requiereAuth, c.seguir);
router.delete('/usuarios/:id/seguir', requiereAuth, c.dejarDeSeguir);
router.get('/seguidores', requiereAuth, c.misSeguidores);
router.get('/siguiendo', requiereAuth, c.siguiendo);
router.get('/lives/videos', requiereAuth, c.listarVideos);
router.get('/lives/videos/:id/archivo', requiereAuth, c.servirVideo);
router.post('/lives/videos', requiereAuth, uploadVideo.single('archivo'), verificarArchivos, c.subirVideo);
router.post('/lives/videos/:id/reportar', requiereAuth, c.reportarVideo);
router.get('/ganancias', requiereAuth, c.misGanancias);
router.get('/juegos/config', requiereAuth, c.configJuegos);

module.exports = router;
