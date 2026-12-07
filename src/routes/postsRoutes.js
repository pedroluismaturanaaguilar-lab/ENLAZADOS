const express = require('express');
const router = express.Router();
const { verificarArchivos } = require('../services/seguridad');
const { requiereAuth } = require('../middleware/auth');
const upload = require('../middleware/uploadPublicacion');
const c = require('../controllers/postsController');

router.get('/publicaciones', requiereAuth, c.listarMural);
router.post('/publicaciones', requiereAuth, upload.single('archivo'), verificarArchivos, c.crearPublicacion);
router.post('/publicaciones/:id/me-gusta', requiereAuth, c.alternarMeGusta);
router.get('/publicaciones/:id/comentarios', requiereAuth, c.listarComentarios);
router.post('/publicaciones/:id/comentarios', requiereAuth, c.comentar);
router.delete('/publicaciones/:id', requiereAuth, c.eliminarMiPublicacion);

module.exports = router;
