// Fetches real places from OpenStreetMap (Nominatim + Overpass) and picks
// the best 15 to 30 to become "stations".

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OVERPASS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function cacheGet(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (Date.now() - t > 7 * 864e5) return null; // one week
    return v;
  } catch { return null; }
}
function cacheSet(key, v) {
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch { /* storage full or blocked */ }
}

export async function geocode(query) {
  const key = 'geo:' + query.trim().toLowerCase();
  const hit = cacheGet(key);
  if (hit) return hit;
  const url = `${NOMINATIM}?format=jsonv2&limit=5&countrycodes=gb&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { 'Accept-Language': 'en-GB' } });
  if (!res.ok) throw new Error('The place search service is busy. Try again in a minute.');
  const json = await res.json();
  if (!json.length) throw new Error(`Couldn't find "${query}" in the UK. Try adding the county, e.g. "Marlow, Buckinghamshire".`);
  // Prefer real settlements over shops, streets or other matches with the same name
  const SETTLEMENTS = ['city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood', 'municipality', 'county', 'state_district'];
  const r = json.find(x => SETTLEMENTS.includes(x.addresstype || x.type)) || json[0];
  const type = r.addresstype || r.type || '';
  const radius = { city: 7000, town: 4000, village: 2200, hamlet: 1800, suburb: 2500, neighbourhood: 1800,
    county: 15000, state_district: 15000, municipality: 6000 }[type] || 4000;
  const out = { name: r.name || query, lat: +r.lat, lon: +r.lon, type, radius, display: r.display_name };
  cacheSet(key, out);
  return out;
}

// Locate a user-supplied landmark: "lat,lon" or a postcode / address in the UK.
export async function locate(text) {
  const m = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,2}(?:\.\d+)?)$/);
  if (m) {
    const lat = +m[1], lon = +m[2];
    if (lat < 49 || lat > 61 || lon < -9 || lon > 2) throw new Error('Those coordinates are not in the UK.');
    return { lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` };
  }
  const key = 'loc:' + text.trim().toLowerCase();
  const hit = cacheGet(key);
  if (hit) return hit;
  const url = `${NOMINATIM}?format=jsonv2&limit=1&countrycodes=gb&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, { headers: { 'Accept-Language': 'en-GB' } });
  if (!res.ok) throw new Error('The place search service is busy. Try again in a minute.');
  const json = await res.json();
  if (!json.length) throw new Error(`Couldn't find "${text}". Try a full postcode, or latitude,longitude.`);
  const out = { lat: +json[0].lat, lon: +json[0].lon, label: json[0].display_name };
  cacheSet(key, out);
  return out;
}

function overpassQuery(lat, lon, R) {
  const a = `(around:${R},${lat},${lon})`;
  return `[out:json][timeout:90];
(
  nwr["railway"="station"]["name"]${a};
  nwr["amenity"~"^(bus_station|townhall|theatre|university|college|hospital|arts_centre|cinema|marketplace)$"]["name"]${a};
  node["place"~"^(town|village|suburb|quarter|neighbourhood|hamlet)$"]["name"]${a};
  nwr["historic"~"^(castle|manor|abbey|ruins|archaeological_site|monument|fort|city_gate)$"]["name"]${a};
  nwr["tourism"~"^(museum|attraction|gallery|viewpoint|zoo|theme_park)$"]["name"]${a};
  nwr["leisure"~"^(park|nature_reserve|stadium|common|golf_course)$"]["name"]${a};
  nwr["natural"="wood"]["name"]${a};
  nwr["landuse"="forest"]["name"]${a};
  nwr["shop"="mall"]["name"]${a};
  nwr["boundary"="administrative"]["admin_level"~"^(9|10)$"]["name"]${a};
  nwr["amenity"="place_of_worship"]["name"]["wikidata"]${a};
  nwr["amenity"="pub"]["name"]["wikidata"]${a};
);
out center tags;
way["waterway"~"^(river|canal)$"]${a};
way["highway"~"^(trunk|primary)$"]["name"]${a};
out geom;`;
}

export async function fetchPlaces(lat, lon, R) {
  const key = `osm4:${lat.toFixed(4)},${lon.toFixed(4)},${R}`;
  const hit = cacheGet(key);
  if (hit && hit.pois && hit.pois.length) return hit;
  let lastErr;
  // 1. Our own Cloudflare function (cached, fetched server-side)
  try {
    const res = await fetch(`/api/places?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&r=${Math.round(R)}`);
    const json = await res.json();
    if (Array.isArray(json.elements) && json.elements.length) {
      const out = parse(json.elements);
      if (out.pois.length) { cacheSet(key, out); return out; }
    }
    lastErr = new Error(json.error || 'no data');
  } catch (e) { lastErr = e; }
  // 2. Fall back to public servers straight from the browser
  const body = 'data=' + encodeURIComponent(overpassQuery(lat, lon, R));
  for (const ep of OVERPASS) {
    try {
      const res = await fetch(ep, { method: 'POST', body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let json;
      try { json = JSON.parse(await res.text()); } catch { throw new Error('not JSON'); }
      if (json.error || !Array.isArray(json.elements)) throw new Error(json.error || 'no data');
      if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
      const out = parse(json.elements);
      if (out.pois.length) cacheSet(key, out);
      return out;
    } catch (e) { lastErr = e; }
  }
  throw new Error('The map data service is busy right now (' + (lastErr && lastErr.message) + '). Please try again shortly.');
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

function classify(t) {
  if (t.waterway) return null;
  if (t.railway === 'station') return ['Rail station', 100, 'rail'];
  const am = { bus_station: ['Bus station', 55, 'bus'], townhall: ['Town hall', 50, 'civic'],
    theatre: ['Theatre', 50, 'culture'], university: ['University', 60, 'education'],
    college: ['College', 35, 'education'], hospital: ['Hospital', 45, 'civic'],
    arts_centre: ['Arts centre', 35, 'culture'], cinema: ['Cinema', 25, 'culture'],
    marketplace: ['Market', 40, 'civic'], place_of_worship: ['Church', 30, 'worship'],
    pub: ['Pub', 25, 'pub'] }[t.amenity];
  if (am) return am;
  const pl = { town: 80, village: 75, suburb: 70, quarter: 50, neighbourhood: 45, hamlet: 35 }[t.place];
  if (pl) return [cap(t.place), pl, 'place'];
  const hi = { castle: 85, abbey: 65, manor: 60, fort: 60, ruins: 45, city_gate: 45, archaeological_site: 40, monument: 35 }[t.historic];
  if (hi) return [cap(t.historic), hi, 'heritage'];
  const to = { zoo: 65, theme_park: 65, museum: 60, attraction: 45, gallery: 40, viewpoint: 30 }[t.tourism];
  if (to) return [cap(t.tourism), to, 'culture'];
  const le = { stadium: 60, common: 50, nature_reserve: 45, park: 35, golf_course: 25 }[t.leisure];
  if (le) return [cap(t.leisure), le, t.leisure === 'stadium' ? 'sport' : 'nature'];
  if (t.natural === 'wood' || t.landuse === 'forest') return ['Woods', 35, 'nature'];
  if (t.shop === 'mall') return ['Shopping centre', 45, 'shop'];
  if (t.boundary === 'administrative' && (t.admin_level === '9' || t.admin_level === '10')) return ['Ward', 40, 'ward'];
  return null;
}

function parse(elements) {
  const pois = [];
  const rivers = [];
  const roads = [];
  for (const el of elements) {
    const t = el.tags || {};
    if (t.highway && t.name && el.geometry) {
      roads.push({ name: t.name, pts: el.geometry.map(g => [g.lat, g.lon]) });
      continue;
    }
    if (t.waterway && el.geometry) {
      rivers.push({ name: t.name || '', kind: t.waterway, pts: el.geometry.map(g => [g.lat, g.lon]) });
      continue;
    }
    const c = classify(t);
    if (!c || !t.name) continue;
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null) continue;
    let score = c[1] + (t.wikidata ? 20 : 0) + (t.wikipedia ? 5 : 0);
    pois.push({ id: el.type[0] + el.id, name: cleanName(t.name), lat, lon, kind: c[0], score, cat: c[2] });
  }
  return { pois, rivers, roads };
}

function cleanName(n) {
  return n.replace(/\s+(Railway|Train) Station$/i, '').replace(/\s+Station$/i, '').trim();
}

const norm = n => n.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');

export function distM(a, b) {
  const k = Math.cos(a.lat * Math.PI / 180);
  return Math.hypot((a.lon - b.lon) * k * 111320, (a.lat - b.lat) * 110540);
}

const CAT_CAP = { ward: 8, nature: 6, worship: 3, pub: 2, education: 3, culture: 6, heritage: 6, civic: 4, sport: 2, shop: 2, bus: 1 };

// Returns { hub, candidates, selected:Set } where candidates are deduped and ranked.
export function pickStations(place, pois, maxStops) {
  const townKey = norm(place.name);
  // Dedupe by name, keeping the highest score
  const byName = new Map();
  for (const p of pois) {
    const k = norm(p.name);
    if (!k) continue;
    if (k === townKey && p.cat === 'place') continue; // the town itself
    const prev = byName.get(k);
    if (!prev || p.score > prev.score) byName.set(k, p);
  }
  const ranked = [...byName.values()].sort((a, b) => b.score - a.score);

  // Hub: a rail station close to the centre, else a synthetic "Town Centre"
  const near = place.radius * 0.22;
  let hub = ranked.filter(p => p.cat === 'rail' && distM(p, place) < near)
    .sort((a, b) => distM(a, place) - distM(b, place))[0];
  if (hub) hub = { ...hub, isHub: true };
  else hub = { id: 'hub', name: place.name + ' Centre', lat: place.lat, lon: place.lon, kind: 'Town centre', score: 999, cat: 'hub', isHub: true };

  const candidates = ranked.filter(p => p.id !== hub.id).slice(0, 90);
  const minSep = Math.max(place.radius * 0.05, 140);
  const chosen = [hub];
  const counts = {};
  for (const p of candidates) {
    if (chosen.length >= maxStops) break;
    if (distM(p, place) > place.radius * 1.05) continue;
    if (chosen.some(c => distM(c, p) < minSep)) continue;
    if ((counts[p.cat] || 0) >= (CAT_CAP[p.cat] ?? 99)) continue;
    counts[p.cat] = (counts[p.cat] || 0) + 1;
    chosen.push(p);
  }
  return { hub, candidates, selected: new Set(chosen.slice(1).map(c => c.id)) };
}
