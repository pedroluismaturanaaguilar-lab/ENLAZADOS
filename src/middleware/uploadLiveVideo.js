const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { extensionSegura, errorSubida } = require('../services/seguridad');

module.exports = multer({
  storage: multer.diskStorage({
    destination: path.join(__dirname, '../../uploads/publicaciones'),
    filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}${extensionSegura(file.mimetype)}`),
  }),
  limits: { fileSize: 40 * 1024 * 1024 },
  fileFilter: (req, file, cb) => file.mimetype === 'video/mp4' ? cb(null, true) : cb(errorSubida('Los videos cortos deben estar en formato MP4.')),
});
