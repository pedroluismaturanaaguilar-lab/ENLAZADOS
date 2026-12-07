'use strict';

const API_V2 = 'https://api.geoapify.com/v2';
const API_V1 = 'https://api.geoapify.com/v1';

const PLACE_CATEGORIES = [
  { label: 'Restaurantes', values: ['catering.restaurant'] },
  { label: 'Bares', values: ['catering.bar', 'catering.pub'] },
  { label: 'Discotecas', values: ['entertainment.nightclub'] },
  { label: 'Hoteles', values: ['accommodation.hotel'] },
  { label: 'Moteles', values: ['accommodation.motel'] },
  { label: 'Parques', values: ['leisure.park'] },
  { label: 'Piscinas y centros recreativos', values: ['sport.swimming_pool', 'sport.sports_centre', 'entertainment.water_park', 'leisure.spa'] },
  { label: 'Cines', values: ['entertainment.cinema'] },
  { label: 'Miradores', values: ['tourism.attraction.viewpoint'] },
  { label: 'Sitios turísticos', values: ['tourism.attraction', 'tourism.sights'] },
  { label: 'Lugares para caminar', values: ['leisure.park', 'national_park', 'natural.protected_area'] },
  { label: 'Entretenimiento', values: ['entertainment'] },
  { label: 'Otros lugares para salir', values: ['leisure', 'tourism', 'commercial'] },
  { label: 'Centros comerciales', values: ['commercial.shopping_mall'] },
  { label: 'Fincas y descanso', values: ['camping.camp_site', 'camping.camp_pitch', 'accommodation.chalet', 'accommodation.guest_house'] },
];

function key() {
  if (!process.env.GEOAPIFY_API_KEY) {
    const err = new Error('Geoapify no está configurado. Define GEOAPIFY_API_KEY en el servidor.');
    err.status = 503;
    throw err;
  }
  return process.env.GEOAPIFY_API_KEY;
}

async function request(base, path, params) {
  const url = new URL(`${base}${path}`);
  Object.entries({ ...params, apiKey: key() }).forEach(([name, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
  });
  const response = await fetch(url);
  if (!response.ok) {
    const err = new Error(`Geoapify no pudo completar la solicitud (HTTP ${response.status}).`);
    err.status = response.status === 429 ? 503 : 502;
    throw err;
  }
  return response.json();
}

function normalized(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('es');
}

async function geocodeCity({ city, municipality, department }) {
  if (!String(city || '').trim()) {
    const err = new Error('Completa tu ciudad en Ajustes para buscar lugares.');
    err.status = 400;
    throw err;
  }
  const text = [city, municipality, department, 'Colombia'].filter(Boolean).join(', ');
  const data = await request(API_V1, '/geocode/search', {
    text,
    format: 'json',
    limit: 5,
    type: 'city',
    lang: 'es',
    filter: 'countrycode:co',
  });
  const candidates = data.results || [];
  const wanted = normalized(city);
  const result = candidates.find((r) => normalized(r.city || r.town || r.village || r.name) === wanted)
    || candidates.find((r) => normalized(r.city || r.town || r.village || r.name).includes(wanted));
  if (!result || !Number.isFinite(result.lat) || !Number.isFinite(result.lon)) {
    const err = new Error(`Geoapify no encontró la ciudad ${city} en Colombia. Revisa la ciudad de tu perfil.`);
    err.status = 404;
    throw err;
  }
  return {
    lat: result.lat,
    lon: result.lon,
    city: result.city || result.town || result.village || result.name || city,
    bbox: result.bbox || null,
    placeId: result.place_id || null,
  };
}

function withinCityBounds(lon, lat, bbox) {
  if (!bbox) return true;
  const west = Number(bbox.lon1), south = Number(bbox.lat1), east = Number(bbox.lon2), north = Number(bbox.lat2);
  return [west, south, east, north].every(Number.isFinite) && lon >= west && lon <= east && lat >= south && lat <= north;
}

async function searchPlaces({ city, municipality, department, category, search }) {
  const center = await geocodeCity({ city, municipality, department });
  const term = normalized(search);
  const aliases = {
    restaurantes: 'Restaurantes', restaurant: 'Restaurantes', hotels: 'Hoteles', hotel: 'Hoteles', hoteles: 'Hoteles', motel: 'Moteles', moteles: 'Moteles',
    parques: 'Parques', parque: 'Parques', piscina: 'Piscinas y centros recreativos', piscinas: 'Piscinas y centros recreativos', cine: 'Cines', cines: 'Cines',
    mirador: 'Miradores', miradores: 'Miradores', turismo: 'Sitios turísticos', 'sitios turisticos': 'Sitios turísticos', caminar: 'Lugares para caminar',
    entretenimiento: 'Entretenimiento', 'centro comercial': 'Centros comerciales', 'centros comerciales': 'Centros comerciales', finca: 'Fincas y descanso', fincas: 'Fincas y descanso',
    bar: 'Bares', bares: 'Bares', pub: 'Bares', discoteca: 'Discotecas', discotecas: 'Discotecas',
  };
  const categoryBySearch = aliases[term];
  const chosen = PLACE_CATEGORIES.find((item) => item.label === category)
    || PLACE_CATEGORIES.find((item) => item.label === categoryBySearch);
  const categories = (chosen ? chosen.values : PLACE_CATEGORIES.flatMap((item) => item.values).filter((v, i, a) => a.indexOf(v) === i)).join(',');
  const params = {
    categories,
    bias: `proximity:${center.lon},${center.lat}`,
    limit: 100,
    lang: 'es',
  };
  if (search && !categoryBySearch) params.name = String(search).trim().slice(0, 80);
  if (center.placeId) {
    params.filter = `place:${center.placeId}`;
  } else if (center.bbox) {
    params.filter = `rect:${center.bbox.lon1},${center.bbox.lat1},${center.bbox.lon2},${center.bbox.lat2}`;
  } else {
    params.filter = `circle:${center.lon},${center.lat},20000`;
  }
  const data = await request(API_V2, '/places', params);
  const seen = new Set();
  const wantedCity = normalized(city);
  const lugares = (data.features || []).map((feature) => {
    const p = feature.properties || {};
    const [lon, lat] = feature.geometry?.coordinates || [];
    if (!p.name || !Number.isFinite(lon) || !Number.isFinite(lat) || !withinCityBounds(lon, lat, center.bbox)) return null;
    const placeCity = p.city || p.town || p.village || p.municipality || '';
    if (!center.placeId && placeCity && normalized(placeCity) !== wantedCity && !(municipality && normalized(placeCity) === normalized(municipality))) return null;
    const id = p.place_id || `${normalized(p.name)}|${p.formatted || ''}|${lon},${lat}`;
    if (seen.has(id)) return null;
    seen.add(id);
    const rawCats = p.categories || [];
    const matched = (chosen ? [chosen] : PLACE_CATEGORIES).find((item) => item.values.some((value) => rawCats.some((raw) => raw === value || raw.startsWith(`${value}.`) || value === 'entertainment' && raw.startsWith('entertainment.'))));
    return {
      id,
      name: p.name,
      address: p.formatted || p.address_line1 || 'Dirección no disponible',
      city: city || center.city,
      category: matched?.label || 'Sitio turístico',
      description: p.datasource?.raw?.description || `Lugar de tipo ${(matched?.label || 'interés').toLocaleLowerCase('es')} en ${placeCity || center.city}.`,
      lat,
      lon,
    };
  }).filter(Boolean);
  return { lugares, centro: { lat: center.lat, lon: center.lon, ciudad: center.city } };
}

async function directions({ fromLat, fromLon, toLat, toLon, mode }) {
  if (!['drive', 'walk', 'motorcycle'].includes(mode)) {
    const err = new Error('El modo de ruta debe ser drive, walk o motorcycle.');
    err.status = 400;
    throw err;
  }
  return request(API_V1, '/routing', {
    waypoints: `${fromLat},${fromLon}|${toLat},${toLon}`,
    mode,
    format: 'geojson',
  });
}

module.exports = { PLACE_CATEGORIES, geocodeCity, searchPlaces, directions };
