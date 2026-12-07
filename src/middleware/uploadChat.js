const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { extensionSegura, errorSubida } = require('../services/seguridad');

const TIPOS_PERMITIDOS = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'audio/webm', 'audio/ogg', 'audio/mp4'];

const storage = multer.diskStorage({
  destination: path.join(__dirname, '../../uploads/chat'),
  filename: (req, file, cb) => {
    cb(null, `${crypto.randomBytes(16).toString('hex')}${extensionSegura(file.mimetype)}`);
  },
});

module.exports = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!TIPOS_PERMITIDOS.includes(file.mimetype)) {
      return cb(errorSubida('Formato de archivo no permitido'));
    }
    cb(null, true);
  },
});
