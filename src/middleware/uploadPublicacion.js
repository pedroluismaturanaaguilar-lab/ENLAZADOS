const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { extensionSegura, errorSubida } = require('../services/seguridad');

const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'];

module.exports = multer({
  storage: multer.diskStorage({
    destination: path.join(__dirname, '../../uploads/publicaciones'),
    filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}${extensionSegura(file.mimetype)}`),
  }),
  limits: { fileSize: 40 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!TIPOS.includes(file.mimetype)) return cb(errorSubida('Formato no permitido (fotos JPG/PNG/WEBP o videos MP4/WEBM/MOV)'));
    cb(null, true);
  },
});
