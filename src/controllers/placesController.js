'use strict';

const db = require('../config/db');
const geoapify = require('../services/geoapify');
const mosaicosCache = new Map();

async function ubicacionPerfil(usuarioId) {
  const { rows } = await db.query(
    `SELECT ciudad, municipio, departamento FROM perfiles WHERE usuario_id = $1`,
    [usuarioId]
  );
  if (!rows.length || !rows[0].ciudad) {
    const err = new Error('Completa tu ciudad desde Ajustes para ver lugares cercanos.');
    err.status = 400;
    throw err;
  }
  return rows[0];
}

async function lugaresParaSalir(req, res) {
  const perfil = await ubicacionPerfil(req.usuario.id);
  const category = req.query.categoria || '';
  const search = String(req.query.buscar || '').trim().slice(0, 80);
  if (category && !geoapify.PLACE_CATEGORIES.some((item) => item.label === category)) {
    return res.status(400).json({ error: 'Categoría de lugar no válida.' });
  }
  const resultado = await geoapify.searchPlaces({ ...perfil, category, search });
  return res.json({ disponible: true, ciudad: perfil.ciudad, ...resultado, categorias: geoapify.PLACE_CATEGORIES.map((item) => item.label) });
}

async function mosaicoGeoapify(req, res) {
  const z = Number(req.params.z), x = Number(req.params.x), y = Number(req.params.y);
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > 19 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
    return res.status(400).end();
  }
  const cacheKey = `${z}/${x}/${y}`;
  const cache = mosaicosCache.get(cacheKey);
  if (cache && cache.hasta > Date.now()) {
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    return res.send(cache.datos);
  }
  if (!process.env.GEOAPIFY_API_KEY) return res.status(503).end();
  const url = `https://maps.geoapify.com/v1/tile/osm-carto/${z}/${x}/${y}.png?apiKey=${encodeURIComponent(process.env.GEOAPIFY_API_KEY)}`;
  const upstream = await fetch(url);
  if (!upstream.ok) return res.status(502).end();
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  res.set('X-Content-Type-Options', 'nosniff');
  const datos = Buffer.from(await upstream.arrayBuffer());
  if (mosaicosCache.size >= 5000) mosaicosCache.delete(mosaicosCache.keys().next().value);
  mosaicosCache.set(cacheKey, { datos, hasta: Date.now() + 24 * 60 * 60 * 1000 });
  return res.send(datos);
}

async function rutaLugar(req, res) {
  const coords = ['origenLat', 'origenLon', 'destinoLat', 'destinoLon'].map((field) => Number(req.query[field]));
  if (!coords.every(Number.isFinite) || coords[0] < -90 || coords[0] > 90 || coords[2] < -90 || coords[2] > 90 || coords[1] < -180 || coords[1] > 180 || coords[3] < -180 || coords[3] > 180) {
    return res.status(400).json({ error: 'Las coordenadas de origen o destino no son válidas.' });
  }
  const route = await geoapify.directions({ fromLat: coords[0], fromLon: coords[1], toLat: coords[2], toLon: coords[3], mode: req.query.modo || 'drive' });
  return res.json(route);
}

module.exports = { lugaresParaSalir, rutaLugar, mosaicoGeoapify };
