// Cloudflare Pages Function: GET /api/places?lat=..&lon=..&r=..
// Queries OpenStreetMap's Overpass API from Cloudflare's network, tries several
// public servers, and caches each answer for a week so popular towns are instant.

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const UA = 'UndergroundMapOfYourTown/1.0 (+https://underground-map.pages.dev)';

function query(lat, lon, R) {
  const dLat = R / 110540, dLon = R / (111320 * Math.cos(lat * Math.PI / 180));
  const bbox = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map(n => n.toFixed(5)).join(',');
  return `[out:json][timeout:60][bbox:${bbox}];
(
  nwr["railway"="station"]["name"];
  nwr["amenity"~"^(bus_station|townhall|theatre|university|college|hospital|arts_centre|cinema|marketplace)$"]["name"];
  node["place"~"^(town|village|suburb|quarter|neighbourhood|hamlet)$"]["name"];
  nwr["historic"~"^(castle|manor|abbey|ruins|archaeological_site|monument|fort|city_gate)$"]["name"];
  nwr["tourism"~"^(museum|attraction|gallery|viewpoint|zoo|theme_park)$"]["name"];
  nwr["leisure"~"^(park|nature_reserve|stadium|common|golf_course)$"]["name"];
  nwr["natural"="wood"]["name"];
  nwr["landuse"="forest"]["name"];
  nwr["shop"="mall"]["name"];
  nwr["boundary"="administrative"]["admin_level"~"^(9|10)$"]["name"];
  nwr["amenity"="place_of_worship"]["name"]["wikidata"];
  nwr["amenity"="pub"]["name"]["wikidata"];
);
out center tags qt;
way["waterway"~"^(river|canal)$"];
way["highway"~"^(trunk|primary)$"]["name"];
out geom qt;`;
}

const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...extra },
});

export async function onRequestGet({ request, waitUntil }) {
  const u = new URL(request.url);
  const lat = +u.searchParams.get('lat'), lon = +u.searchParams.get('lon'), R = +u.searchParams.get('r');
  if (!isFinite(lat) || !isFinite(lon) || !isFinite(R) || R < 500 || R > 20000) return json({ error: 'bad parameters' }, 400);
  // UK only, keeps the cache and the free servers for what the site is for
  if (lat < 49.8 || lat > 61 || lon < -8.7 || lon > 2) return json({ error: 'UK places only' }, 400);

  const key = new Request(`https://cache.local/places-v4/${lat.toFixed(3)}/${lon.toFixed(3)}/${Math.round(R)}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit;

  const body = 'data=' + encodeURIComponent(query(lat, lon, R));
  const errors = [];
  for (const ep of ENDPOINTS) {
    try {
      const res = await fetch(ep, {
        method: 'POST', body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(40000),
      });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`${res.status} not JSON`); }
      if (data.error || !Array.isArray(data.elements)) throw new Error(String(data.error || 'no elements').slice(0, 120));
      if (data.remark && /error|timed out/i.test(data.remark)) throw new Error(data.remark.slice(0, 120));
      if (!data.elements.length) throw new Error('empty');
      const out = json({ elements: data.elements, source: new URL(ep).host }, 200, { 'Cache-Control': 'public, max-age=604800' });
      waitUntil(cache.put(key, out.clone()));
      return out;
    } catch (e) {
      errors.push(`${new URL(ep).host}: ${e.message}`);
    }
  }
  return json({ error: 'All map data servers are busy', detail: errors }, 503);
}
