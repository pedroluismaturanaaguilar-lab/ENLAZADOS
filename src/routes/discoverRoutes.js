const express = require('express');
const router = express.Router();
const { requiereAuth } = require('../middleware/auth');
const c = require('../controllers/discoverController');

router.use(requiereAuth);
router.get('/conocer', c.conocer);
router.get('/conectados', c.conectados);

module.exports = router;
