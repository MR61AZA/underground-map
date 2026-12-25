import { geocode, fetchPlaces, pickStations, locate, distM } from './data.js';
import { buildMapSVG, DEFAULT_LINES, TFL_COLOURS, W, H } from './map.js';

const $ = id => document.getElementById(id);
const state = {
  place: null, hub: null, candidates: [], selected: new Set(), names: new Map(), rivers: [],
  lines: structuredClone(DEFAULT_LINES), title: '', svg: '', custom: [], roads: [],
};
let customSeq = 0;

const setStatus = (msg, err = false) => { $('status').textContent = msg; $('status').className = 'status' + (err ? ' error' : ''); };
$('maxStops').addEventListener('input', e => { $('maxOut').textContent = e.target.value; });

$('searchForm').addEventListener('submit', e => { e.preventDefault(); generate($('town').value.trim()); });

async function generate(query) {
  if (!query) return;
  const btn = $('searchForm').querySelector('button');
  btn.disabled = true;
  try {
    setStatus(`Finding ${query}…`);
    const place = await geocode(query);
    setStatus(`Using ${place.display || place.name}`);
    await runPlace(place, query);
  } catch (err) {
    console.error(err);
    setStatus(err.message || String(err), true);
  } finally { btn.disabled = false; }
}

// Build the map for a place (a town, or a point the visitor has chosen as the centre)
async function runPlace(place, query) {
  const rSel = $('radius').value;
  if (rSel !== 'auto') place.radius = +rSel;
  setStatus(`Collecting landmarks within ${(place.radius / 1000).toFixed(1)} km of ${place.name}. This can take up to 30 seconds…`);
  const { pois, rivers, roads } = await fetchPlaces(place.lat, place.lon, place.radius);
  if (pois.length < 4) throw new Error(`Only found ${pois.length} landmarks near ${place.name}. Try a bigger area.`);
  const maxStops = +$('maxStops').value;
  const picked = pickStations(place, pois, maxStops);
  // Keep the visitor's own landmarks and make sure they are on the map
  const custom = state.custom.filter(c => distM(c, place) <= place.radius * 2);
  // Main roads that leave the area become exit stops, so the roads have a place on the map
  const exits = roadExits(roads || [], place).slice(0, 4);
  const candidates = [...custom, ...exits, ...picked.candidates];
  const selected = new Set([...picked.selected, ...custom.map(c => c.id), ...exits.map(c => c.id)]);
  const hub = picked.hub;
  Object.assign(state, { place, hub, candidates, selected, rivers, roads: roads || [], names: new Map(), title: place.name, custom, query });
  $('title').value = place.name;
  $('editor').hidden = false;
  renderEditor();
  redraw();
  setStatus(`${selected.size + 1} stops from ${pois.length} landmarks. Tweak the list below, then download.`);
  const url = new URL(location.href);
  if (query) url.searchParams.set('town', query);
  if (rSel !== 'auto') url.searchParams.set('r', rSel); else url.searchParams.delete('r');
  url.searchParams.set('n', maxStops);
  history.replaceState(null, '', url);
}

// Re-centre the whole map on one of the visitor's landmarks (e.g. their home)
async function recentre(c) {
  state.custom = state.custom.filter(x => x.id !== c.id);
  const place = { ...state.place, lat: c.lat, lon: c.lon, name: state.place.name };
  const msg = $('customStatus');
  msg.textContent = `Re-centring the map on ${c.name}…`; msg.className = 'status';
  await runPlace(place, state.query);
  msg.textContent = `Map re-centred on ${c.name}.`;
  // The centre is the visitor's own point, so it takes their name rather than the place name
  if (state.hub.cat === 'hub') { state.names.set(state.hub.id, c.name); renderEditor(); redraw(); }
}

const nameOf = c => state.names.get(c.id) ?? c.name;

// A main road that starts inside the area and leaves it: stop where it exits
function roadExits(roads, place) {
  const out = [], seen = new Set();
  for (const rd of roads) {
    const key = rd.name.toLowerCase();
    if (seen.has(key)) continue;
    for (let i = 1; i < rd.pts.length; i++) {
      const a = { lat: rd.pts[i - 1][0], lon: rd.pts[i - 1][1] };
      const b = { lat: rd.pts[i][0], lon: rd.pts[i][1] };
      if (distM(a, place) <= place.radius && distM(b, place) > place.radius) {
        seen.add(key);
        out.push({ id: 'road-' + key.replace(/[^a-z0-9]+/g, '-'), name: rd.name, lat: a.lat, lon: a.lon,
          kind: 'Main road', score: 60, cat: 'road' });
        break;
      }
    }
  }
  return out;
}

// Pick a point on a real map (Leaflet + OpenStreetMap tiles)
let pickMap = null, pickMarker = null, pickLatLng = null;
function openPicker() {
  $('pickModal').hidden = false;
  if (!pickMap) {
    pickMap = window.L.map('pickMap');
    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(pickMap);
    pickMap.on('click', e => {
      pickLatLng = e.latlng;
      if (pickMarker) pickMarker.setLatLng(e.latlng); else pickMarker = window.L.marker(e.latlng).addTo(pickMap);
      $('pickConfirm').disabled = false;
    });
  }
  const here = state.place ? [state.place.lat, state.place.lon] : [54.5, -2.5];
  pickMap.setView(here, state.place ? 15 : 6);
  setTimeout(() => pickMap.invalidateSize(), 50);
}
$('pickBtn').addEventListener('click', openPicker);
$('pickCancel').addEventListener('click', () => { $('pickModal').hidden = true; });
$('pickConfirm').addEventListener('click', () => {
  if (!pickLatLng) return;
  $('customWhere').value = `${pickLatLng.lat.toFixed(5)},${pickLatLng.lng.toFixed(5)}`;
  $('pickModal').hidden = true;
});

// Visitor's own landmark: geocoded, then added as a selected stop
$('customForm').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('customName').value.trim();
  const where = $('customWhere').value.trim();
  const msg = $('customStatus');
  const show = (t, err = false) => { msg.textContent = t; msg.className = 'status' + (err ? ' error' : ''); };
  if (!state.place) { show('Make a map first, then add your own landmarks.', true); return; }
  if (!name || !where) return;
  show('Finding that place…');
  try {
    const loc = await locate(where);
    const far = distM(loc, state.place) > state.place.radius * 1.2;
    const c = { id: 'u' + (++customSeq), name, lat: loc.lat, lon: loc.lon, kind: 'Your landmark', score: 200, cat: 'custom' };
    state.custom.push(c);
    state.candidates.unshift(c);
    state.selected.add(c.id);
    renderEditor();
    redraw();
    $('customName').value = ''; $('customWhere').value = '';
    show(far ? `Added "${name}". It is outside the chosen area, so it may sit at the edge.` : `Added "${name}" as a stop.`);
    if ($('customCentre').checked) await recentre(c);
  } catch (err) {
    show(err.message || String(err), true);
  }
});

function renderEditor() {
  // Lines
  const ll = $('lineList');
  ll.innerHTML = '';
  for (const [key, cfg] of Object.entries(state.lines)) {
    const row = document.createElement('div');
    row.className = 'lineRow';
    row.innerHTML = `<span class="sw" style="background:${cfg.colour}"></span>
      <input type="text" value="${cfg.name.replace(/"/g, '&quot;')}" aria-label="Line name">
      <select aria-label="Line colour">${TFL_COLOURS.map(([n, c]) => `<option value="${c}" ${c === cfg.colour ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    row.querySelector('input').addEventListener('input', e => { cfg.name = e.target.value; redrawSoon(); });
    row.querySelector('select').addEventListener('change', e => {
      cfg.colour = e.target.value; row.querySelector('.sw').style.background = cfg.colour; redrawSoon();
    });
    ll.appendChild(row);
  }
  // Stops
  const sl = $('stopList');
  sl.innerHTML = '';
  const list = [state.hub, ...state.candidates];
  for (const c of list) {
    const isHub = c.id === state.hub.id;
    const on = isHub || state.selected.has(c.id);
    const row = document.createElement('div');
    row.className = 'stop' + (isHub ? ' hub' : '') + (on ? '' : ' off');
    row.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''} ${isHub ? 'disabled title="The central hub"' : ''}>
      <input type="text" aria-label="Stop name">
      <span class="kind">${isHub ? 'Hub' : c.kind}</span>`;
    const [cb, txt] = row.querySelectorAll('input');
    txt.value = nameOf(c);
    cb.addEventListener('change', () => {
      if (cb.checked) state.selected.add(c.id); else state.selected.delete(c.id);
      row.classList.toggle('off', !cb.checked);
      updateCount(); redrawSoon();
    });
    txt.addEventListener('input', () => { state.names.set(c.id, txt.value); redrawSoon(); });
    sl.appendChild(row);
  }
  updateCount();
}
const updateCount = () => { $('stopCount').textContent = `(${state.selected.size + 1} on map)`; };

let timer;
const redrawSoon = () => { clearTimeout(timer); timer = setTimeout(redraw, 180); };
for (const id of ['optCircle', 'optRivers', 'optZones', 'optRoundel']) $(id).addEventListener('change', redrawSoon);
$('title').addEventListener('input', e => { state.title = e.target.value; redrawSoon(); });

function redraw() {
  if (!state.hub) return;
  const stops = state.candidates.filter(c => state.selected.has(c.id)).map(c => ({ ...c, name: nameOf(c) }));
  const model = {
    title: state.title || state.place.name,
    hub: { ...state.hub, name: nameOf(state.hub) },
    stops: [{ ...state.hub, name: nameOf(state.hub) }, ...stops],
    rivers: state.rivers,
    roads: state.roads,
    lines: state.lines,
    opts: { circle: $('optCircle').checked, rivers: $('optRivers').checked, zones: $('optZones').checked, roundel: $('optRoundel').checked },
  };
  try {
    state.svg = buildMapSVG(model);
    $('map').innerHTML = state.svg;
  } catch (err) {
    console.error(err);
    setStatus('Something went wrong drawing the map: ' + err.message, true);
  }
}

// ---------- Exports ----------
let fontDataUrl;
async function fontCss() {
  if (!fontDataUrl) {
    const buf = await (await fetch('fonts/HammersmithOne.woff2')).arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    fontDataUrl = 'data:font/woff2;base64,' + btoa(bin);
  }
  return `<defs><style>@font-face{font-family:'Hammersmith One';src:url(${fontDataUrl}) format('woff2');}</style></defs>`;
}
async function standaloneSvg() {
  const css = await fontCss();
  return state.svg.replace(/(<svg[^>]*>)/, `$1${css}`);
}
const slug = () => (state.title || 'town').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-underground-map';
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

$('dlSvg').addEventListener('click', async () => {
  download(new Blob([await standaloneSvg()], { type: 'image/svg+xml' }), slug() + '.svg');
});

async function pngExport(pxW, label) {
  setStatus(`Rendering ${label} PNG…`);
  try {
    const svg = await standaloneSvg();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.decoding = 'sync';
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('Could not render the image')); img.src = url; });
    await new Promise(r => setTimeout(r, 150)); // give Safari a beat to apply the embedded font
    const pxH = Math.round(pxW * H / W);
    const canvas = document.createElement('canvas');
    canvas.width = pxW; canvas.height = pxH;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, pxW, pxH);
    c.drawImage(img, 0, 0, pxW, pxH);
    URL.revokeObjectURL(url);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('This device ran out of memory. Try the A4 size or the SVG.');
    download(blob, `${slug()}-${label}.png`);
    setStatus(`${label} PNG downloaded.`);
  } catch (err) { setStatus(err.message, true); }
}
$('dlPngA4').addEventListener('click', () => pngExport(3508, 'A4'));
$('dlPngA3').addEventListener('click', () => pngExport(4961, 'A3'));
$('printBtn').addEventListener('click', () => window.print());
$('shareBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(location.href); setStatus('Link copied. Anyone opening it gets the same starting map.'); }
  catch { setStatus('Copy this link from the address bar: ' + location.href); }
});

// ---------- Start from a shared link ----------
const qs = new URLSearchParams(location.search);
if (qs.get('r')) $('radius').value = qs.get('r');
if (qs.get('n')) { $('maxStops').value = qs.get('n'); $('maxOut').textContent = qs.get('n'); }
document.fonts.load("16px 'Hammersmith One'").finally(() => {
  if (qs.get('town')) { $('town').value = qs.get('town'); generate(qs.get('town')); }
});

// Test hook: lets a page inject data without network calls
window.__tubeMapTest = (place, pois, rivers) => {
  const { hub, candidates, selected } = pickStations(place, pois, +$('maxStops').value);
  Object.assign(state, { place, hub, candidates, selected, rivers, names: new Map(), title: place.name });
  $('title').value = place.name; $('editor').hidden = false;
  renderEditor(); redraw();
};
