const crypto = require('crypto');
const fs = require('fs');

const extensiones = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'application/pdf': '.pdf' };
function extensionSegura(mime) { return extensiones[mime] || ''; }
function errorSubida(mensaje) { const e = new Error(mensaje); e.status = 400; return e; }

function validarPassword(password, datos = []) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 200) return 'La contraseña debe tener entre 12 y 200 caracteres.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) return 'Usa mayúsculas, minúsculas y números.';
  const p = password.toLowerCase();
  if (datos.filter(Boolean).some((d) => String(d).length >= 4 && p.includes(String(d).toLowerCase()))) return 'La contraseña no debe contener tus datos personales.';
  return null;
}

function claveCifrado() {
  const raw = process.env.DATA_ENCRYPTION_KEY || '';
  if (raw.length < 16) throw new Error('DATA_ENCRYPTION_KEY debe tener al menos 16 caracteres.');
  return crypto.createHash('sha256').update(raw).digest();
}
function cifrar(valor) {
  if (valor == null || valor === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', claveCifrado(), iv);
  const cifrado = Buffer.concat([cipher.update(String(valor), 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${cifrado.toString('base64')}`;
}
function descifrar(valor) {
  if (valor == null || !String(valor).startsWith('enc:v1:')) return valor;
  try {
    const [, , iv, tag, data] = String(valor).split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', claveCifrado(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch { throw new Error('No se pudo descifrar el dato privado. Verifica DATA_ENCRYPTION_KEY.'); }
}

const firmas = { 'image/jpeg': [[0, [0xff, 0xd8, 0xff]]], 'image/png': [[0, [0x89, 0x50, 0x4e, 0x47]]], 'image/webp': [[0, [0x52, 0x49, 0x46, 0x46]]], 'application/pdf': [[0, [0x25, 0x50, 0x44, 0x46]]], 'video/mp4': [[4, [0x66, 0x74, 0x79, 0x70]]], 'video/quicktime': [[4, [0x66, 0x74, 0x79, 0x70]]], 'video/webm': [[0, [0x1a, 0x45, 0xdf, 0xa3]]], 'audio/webm': [[0, [0x1a, 0x45, 0xdf, 0xa3]]], 'audio/ogg': [[0, [0x4f, 0x67, 0x67, 0x53]]], 'audio/mp4': [[4, [0x66, 0x74, 0x79, 0x70]]] };
function verificarArchivos(req, res, next) {
  const archivos = [req.file, ...(req.files ? Object.values(req.files).flat() : [])].filter(Boolean);
  try {
    for (const f of archivos) {
      const fd = fs.openSync(f.path, 'r'); const buf = Buffer.alloc(16);
      try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
      const checks = firmas[f.mimetype];
      if (!checks || !checks.some(([offset, bytes]) => bytes.every((b, i) => buf[offset + i] === b))) throw errorSubida('El contenido del archivo no coincide con su formato.');
    }
    next();
  } catch (e) {
    archivos.forEach((f) => { try { fs.unlinkSync(f.path); } catch {} });
    next(e);
  }
}
module.exports = { extensionSegura, errorSubida, validarPassword, cifrar, descifrar, verificarArchivos };
