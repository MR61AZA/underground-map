// Turns a set of real places into a Harry Beck style schematic SVG.
// Rules: lines only run horizontal, vertical or at 45 degrees; north is up;
// the centre is inflated and the outskirts compressed.

export const W = 1414, H = 1000;
const G = 24;            // snapping grid
const LW = 8;            // line width
const NAVY = '#1C3F94';
export const FONT = "'Hammersmith One', 'Johnston ITC', 'Gill Sans', 'Gill Sans MT', Calibri, sans-serif";

export const TFL_COLOURS = [
  ['Bakerloo', '#B36305'], ['Central', '#E32017'], ['Circle', '#FFD300'], ['District', '#00782A'],
  ['Elizabeth', '#6950A1'], ['Hammersmith & City', '#F3A9BB'], ['Jubilee', '#A0A5A9'],
  ['Metropolitan', '#9B0056'], ['Northern', '#000000'], ['Piccadilly', '#003688'],
  ['Victoria', '#0098D4'], ['Waterloo & City', '#95CDBA'], ['Overground', '#EE7C0E'], ['DLR', '#00A499'],
];

export const DEFAULT_LINES = {
  ns: { name: 'Northern line', colour: '#000000' },
  ew: { name: 'Central line', colour: '#E32017' },
  nesw: { name: 'Piccadilly line', colour: '#003688' },
  nwse: { name: 'Metropolitan line', colour: '#9B0056' },
  circle: { name: 'Circle line', colour: '#FFD300' },
};

// Screen directions (y down): E, NE, N, NW, W, SW, S, SE
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1]];
const LINE_SECTORS = { ns: [2, 6], ew: [4, 0], nwse: [3, 7], nesw: [1, 5] };

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = n => Math.round(n * 10) / 10;
const unit = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

let ctx;
export function textW(t, size) {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${size}px ${FONT}`;
  return ctx.measureText(t).width;
}

function wrap(name) {
  if (name.length <= 14 || !name.includes(' ')) return [name];
  const words = name.split(' ');
  let best = [name], bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const d = Math.abs(a.length - b.length);
    if (d < bestDiff) { bestDiff = d; best = [a, b]; }
  }
  return best;
}

function rectsOverlap(a, b, pad = 0) {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
}

function roundedPath(pts, rad = 16) {
  // drop duplicates and collinear points
  const p = [];
  for (const q of pts) {
    const last = p[p.length - 1];
    if (last && last[0] === q[0] && last[1] === q[1]) continue;
    if (p.length >= 2) {
      const a = p[p.length - 2], b = last;
      const u1 = unit([b[0] - a[0], b[1] - a[1]]), u2 = unit([q[0] - b[0], q[1] - b[1]]);
      if (Math.abs(u1[0] - u2[0]) < 1e-6 && Math.abs(u1[1] - u2[1]) < 1e-6) p.pop();
    }
    p.push(q);
  }
  if (p.length < 2) return '';
  let d = `M${r1(p[0][0])},${r1(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1], b = p[i], c = p[i + 1];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const r = Math.min(rad, l1 / 2, l2 / 2);
    const s = [b[0] + (a[0] - b[0]) * r / l1, b[1] + (a[1] - b[1]) * r / l1];
    const e = [b[0] + (c[0] - b[0]) * r / l2, b[1] + (c[1] - b[1]) * r / l2];
    d += ` L${r1(s[0])},${r1(s[1])} Q${r1(b[0])},${r1(b[1])} ${r1(e[0])},${r1(e[1])}`;
  }
  const z = p[p.length - 1];
  return d + ` L${r1(z[0])},${r1(z[1])}`;
}

function simplify(pts, tol) { // Douglas-Peucker
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = -1, max = 0;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / L;
    if (d > max) { max = d; idx = i; }
  }
  if (max <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

function smoothPath(pts) { // Catmull-Rom to cubic Bezier
  if (pts.length < 2) return '';
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${r1(c1[0])},${r1(c1[1])} ${r1(c2[0])},${r1(c2[1])} ${r1(p2[0])},${r1(p2[1])}`;
  }
  return d;
}

function brSymbol(x, y, s = 1) {
  // British Rail style double arrow, 24 x 14 box at (x, y)
  return `<g transform="translate(${r1(x)},${r1(y)}) scale(${s})" fill="none" stroke="#E32017" stroke-width="2.4" stroke-linejoin="miter">
<path d="M0,4 H24 L18,-1"/><path d="M24,11 H0 L6,16"/><path d="M8,4 L16,11"/></g>`;
}

function roundel(cx, cy, label) {
  const size = 15;
  const bw = Math.max(112, textW(label.toUpperCase(), size) + 34);
  return `<g>
<circle cx="${cx}" cy="${cy}" r="35" fill="none" stroke="#E32017" stroke-width="14"/>
<rect x="${r1(cx - bw / 2)}" y="${cy - 12}" width="${r1(bw)}" height="24" fill="#003688"/>
<text x="${cx}" y="${cy + 5.5}" text-anchor="middle" font-size="${size}" fill="#fff" letter-spacing="0.5">${esc(label.toUpperCase())}</text>
</g>`;
}

/**
 * model = { title, hub:{id,name,lat,lon}, stops:[{id,name,lat,lon,cat}], rivers:[{name,pts}],
 *           lines:{key:{name,colour}}, opts:{zones,rivers,circle,roundel} }
 */
export function buildMapSVG(model) {
  const { hub, stops, rivers = [], roads = [], lines: lineCfg, opts, title } = model;
  const lat0 = hub.lat, lon0 = hub.lon, kx = Math.cos(lat0 * Math.PI / 180);
  const proj = (lat, lon) => [(lon - lon0) * kx * 111320, (lat - lat0) * 110540];
  const EXP = 0.62;

  const H0 = { ...hub, isHub: true, x: 0, y: 0, r: 0, d: 0 };
  const P = stops.filter(s => s.id !== hub.id).map(s => {
    const [x, y] = proj(s.lat, s.lon);
    return { ...s, x, y, r: Math.hypot(x, y), th: Math.atan2(y, x) };
  });
  const rmax = Math.max(300, ...P.map(p => p.r));
  const distort = (x, y) => {
    const r = Math.hypot(x, y);
    if (!r) return [0, 0];
    const rr = Math.pow(r / rmax, EXP);
    return [x / r * rr, -y / r * rr];
  };
  P.forEach(p => {
    [p.u, p.v] = distort(p.x, p.y);
    p.d = Math.pow(p.r / rmax, EXP);
    p.sector = ((Math.round(p.th / (Math.PI / 4)) % 8) + 8) % 8;
  });

  const all = [H0, ...P];
  const layout = (area) => {
  // Fit into the page, allowing a little independent x/y stretch (Beck did)
  const us = [0, ...P.map(p => p.u)], vs = [0, ...P.map(p => p.v)];
  const umin = Math.min(...us), umax = Math.max(...us), vmin = Math.min(...vs), vmax = Math.max(...vs);
  let sx = (area.x1 - area.x0) / Math.max(umax - umin, 0.3);
  let sy = (area.y1 - area.y0) / Math.max(vmax - vmin, 0.3);
  const ratio = 1.45;
  if (sx > sy * ratio) sx = sy * ratio;
  if (sy > sx * ratio) sy = sx * ratio;
  const ox = (area.x0 + area.x1) / 2 - sx * (umin + umax) / 2;
  const oy = (area.y0 + area.y1) / 2 - sy * (vmin + vmax) / 2;
  const toS = (u, v) => [ox + sx * u, oy + sy * v];
  const snap = n => Math.round(n / G) * G;

  [H0.X, H0.Y] = toS(0, 0).map(snap);
  P.forEach(p => { const s = toS(p.u, p.v); p.X = snap(s[0]); p.Y = snap(s[1]); });

  const separate = (T) => {
    for (let it = 0; it < 80; it++) {
      let moved = false;
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        if (Math.abs(a.X - b.X) < T && Math.abs(a.Y - b.Y) < T) {
          const m = a.isHub ? b : b.isHub ? a : (a.d > b.d ? a : b);
          const dir = DIRS[m.sector];
          m.X += dir[0] * G; m.Y += dir[1] * G; moved = true;
        }
      }
      if (!moved) break;
    }
  };
  separate(G * 2);

  // Build sector lines through the hub
  const lineDefs = [];
  for (const [key, [sa, sb]] of Object.entries(LINE_SECTORS)) {
    const A = P.filter(p => p.sector === sa).sort((a, b) => b.d - a.d);
    const B = P.filter(p => p.sector === sb).sort((a, b) => a.d - b.d);
    if (!A.length && !B.length) continue;
    lineDefs.push({ key, seq: [...A, H0, ...B], hubIdx: A.length, dirA: DIRS[sa], dirB: DIRS[sb] });
  }

  // Straighten near-misses, working outwards from the hub
  const T = G * 1.5;
  const align = (prev, p) => {
    const dx = p.X - prev.X, dy = p.Y - prev.Y, ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax && ax <= T && ay > ax) p.X = prev.X;
    else if (ay && ay <= T && ax > ay) p.Y = prev.Y;
    else if (ax > T && ay > T && Math.abs(ax - ay) <= T) {
      const m = Math.max(ax, ay); p.X = prev.X + Math.sign(dx) * m; p.Y = prev.Y + Math.sign(dy) * m;
    }
  };
  for (const L of lineDefs) {
    for (let i = L.hubIdx - 1; i >= 0; i--) align(L.seq[i + 1], L.seq[i]);
    for (let i = L.hubIdx + 1; i < L.seq.length; i++) align(L.seq[i - 1], L.seq[i]);
  }
  separate(G);

  // Optional Circle line linking one mid-distance stop per sector
  if (opts.circle) {
    const picks = [];
    for (let s = 0; s < 8; s++) {
      const c = P.filter(p => p.sector === s && p.d > 0.28 && p.d < 0.92)
        .sort((a, b) => Math.abs(a.d - 0.55) - Math.abs(b.d - 0.55))[0];
      if (c) picks.push(c);
    }
    if (picks.length >= 5) lineDefs.unshift({ key: 'circle', seq: [...picks, picks[0]], loop: true });
  }

  // Octilinear routing between consecutive stops
  const hubPt = [H0.X, H0.Y];
  const legs = (a, b, firstDir) => {
    const dx = b.X - a.X, dy = b.Y - a.Y, ax = Math.abs(dx), ay = Math.abs(dy);
    if (!ax || !ay || ax === ay) return [[b.X, b.Y]];
    const m = Math.min(ax, ay), sgx = Math.sign(dx), sgy = Math.sign(dy);
    const diag = [sgx * m, sgy * m];
    const straight = ax > ay ? [sgx * (ax - m), 0] : [0, sgy * (ay - m)];
    const e1 = [a.X + diag[0], a.Y + diag[1]], e2 = [a.X + straight[0], a.Y + straight[1]];
    let diagFirst;
    if (firstDir) diagFirst = dot(unit(diag), unit(firstDir)) >= dot(unit(straight), unit(firstDir));
    else diagFirst = Math.hypot(e1[0] - hubPt[0], e1[1] - hubPt[1]) >= Math.hypot(e2[0] - hubPt[0], e2[1] - hubPt[1]);
    return [diagFirst ? e1 : e2, [b.X, b.Y]];
  };

  const membership = new Map();   // stop id -> [line keys]
  const tangents = new Map();     // stop id -> unit tangent
  const linePaths = [];
  const samples = [];             // points along lines for label collision
  for (const L of lineDefs) {
    const cfg = lineCfg[L.key] || DEFAULT_LINES[L.key];
    const pts = [[L.seq[0].X, L.seq[0].Y]];
    const vIdx = [0];
    for (let i = 1; i < L.seq.length; i++) {
      const a = L.seq[i - 1], b = L.seq[i];
      let seg;
      if (L.loop) seg = legs(a, b, null);
      else if (a.isHub) seg = legs(a, b, L.dirB);
      else if (b.isHub) {
        const rev = legs(b, a, L.dirA);
        seg = rev.length > 1 ? [rev[0], [b.X, b.Y]] : [[b.X, b.Y]];
      } else seg = legs(a, b, null);
      pts.push(...seg);
      vIdx.push(pts.length - 1);
    }
    L.seq.forEach((s, i) => {
      if (L.loop && i === L.seq.length - 1) return;
      const m = membership.get(s.id) || [];
      if (!m.includes(L.key)) m.push(L.key);
      membership.set(s.id, m);
      if (!tangents.has(s.id) || L.key !== 'circle') {
        const k = vIdx[i];
        const a = pts[k > 0 ? k - 1 : k], b = pts[k > 0 ? k : k + 1] || pts[k];
        tangents.set(s.id, unit([b[0] - a[0], b[1] - a[1]]));
      }
    });
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5);
      for (let j = 0; j <= n; j++) samples.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
    }
    linePaths.push({ key: L.key, colour: cfg.colour, name: cfg.name, d: roundedPath(pts), seq: L.seq });
  }

  return { lineDefs, samples, linePaths, membership, tangents, toS };
  };
  let area = { x0: 115, x1: W - 115, y0: 155, y1: H - 75 };
  let L0 = layout(area);
  {
    const nLines = L0.linePaths.length;
    const legW0 = Math.max(250, ...L0.linePaths.map(l => textW(l.name, 15) + 90));
    const legH0 = 52 + nLines * 26 + 2 * 28 + 30;
    const stationsIn = (r) => all.filter(p => p.X > r.x - 25 && p.X < r.x + r.w + 25 && p.Y > r.y - 25 && p.Y < r.y + r.h + 25).length;
    const br = { x: W - 30 - legW0, y: H - 30 - legH0, w: legW0, h: legH0 }, bl = { x: 30, y: H - 30 - legH0, w: legW0, h: legH0 };
    if (stationsIn(br) && stationsIn(bl)) {
      area = { ...area, x1: W - 60 - legW0 };
      L0 = layout(area);
    }
  }
  const { lineDefs, samples, linePaths, membership, tangents, toS } = L0;
  // ---- Title block and legend: pick the emptier corners ----
  const countIn = (r) => all.filter(p => p.X > r.x - 25 && p.X < r.x + r.w + 25 && p.Y > r.y - 25 && p.Y < r.y + r.h + 25).length * 400
    + samples.filter(q => q[0] > r.x - 8 && q[0] < r.x + r.w + 8 && q[1] > r.y - 8 && q[1] < r.y + r.h + 8).length;
  const titleText = `${title.toUpperCase()} UNDERGROUND MAP`;
  const subText = 'A schematic guide to local landmarks and villages';
  const showRoundel = opts.roundel !== false;
  const roundelW = showRoundel ? Math.max(112, textW(title.toUpperCase(), 15) + 34) : 0;
  const titleBlockW = Math.min(W - 80, roundelW + 24 + Math.max(textW(titleText, 30), textW(subText, 15)) + 28);
  const tL = { x: 30, y: 26, w: titleBlockW, h: 100 }, tR = { x: W - 30 - titleBlockW, y: 26, w: titleBlockW, h: 100 };
  const titleRect = countIn(tR) < countIn(tL) ? tR : tL;

  const usedLines = linePaths.slice().sort((a, b) => (a.key === 'circle') - (b.key === 'circle'));
  const legW = Math.max(250, ...usedLines.map(l => textW(l.name, 15) + 90));
  const legH = 52 + usedLines.length * 26 + 2 * 28 + 30;
  const lBR = { x: W - 30 - legW, y: H - 30 - legH, w: legW, h: legH }, lBL = { x: 30, y: H - 30 - legH, w: legW, h: legH };
  const legRect = countIn(lBL) < countIn(lBR) ? lBL : lBR;

  // ---- Zones ----
  let zonesSvg = '';
  const zoneRects = [];
  if (opts.zones) {
    const xs = all.map(p => p.X), ys = all.map(p => p.Y);
    const ext = { l: H0.X - Math.min(...xs) + 40, r: Math.max(...xs) - H0.X + 40, t: H0.Y - Math.min(...ys) + 40, b: Math.max(...ys) - H0.Y + 40 };
    const fills = ['#F4F7FB', '#EAF0F8', '#DFE8F4'];
    const busy = (r) => {
      let n = 0;
      if (r.x < 24 || r.y < 24 || r.x + r.w > W - 24 || r.y + r.h > H - 24) n += 1e4;
      if (rectsOverlap(r, titleRect, 4) || rectsOverlap(r, legRect, 4)) n += 1e4;
      for (const q of samples) if (q[0] > r.x - 4 && q[0] < r.x + r.w + 4 && q[1] > r.y - 4 && q[1] < r.y + r.h + 4) n++;
      for (const p of all) if (p.X > r.x - 30 && p.X < r.x + r.w + 30 && p.Y > r.y - 12 && p.Y < r.y + r.h + 12) n += 50;
      return n;
    };
    const putLabel = (text, opts2) => {
      let best = null;
      for (const r of opts2) { const sc = busy(r); if (!best || sc < best.sc) best = { sc, r }; }
      if (!best || best.sc >= 1e4) return;
      zonesSvg += `<text x="${r1(best.r.x + 3)}" y="${r1(best.r.y + 14)}" font-size="13" fill="#8C9BB4">${text}</text>`;
      zoneRects.push(best.r);
    };
    const rects = [0.86, 0.58, 0.3].map(f => ({ x: H0.X - ext.l * f, y: H0.Y - ext.t * f, w: (ext.l + ext.r) * f, h: (ext.t + ext.b) * f }));
    rects.forEach((z, i) => {
      zonesSvg += `<rect x="${r1(z.x)}" y="${r1(z.y)}" width="${r1(z.w)}" height="${r1(z.h)}" rx="${r1(Math.min(z.w, z.h) * 0.18)}" fill="${fills[i]}"/>`;
    });
    const LW_ = 50, LH_ = 18;
    const along = (z, inside) => {
      const out = [];
      const pad = Math.min(z.w, z.h) * 0.18 + 6;
      for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
        const x = z.x + pad + (z.w - 2 * pad - LW_) * fx;
        out.push({ x, y: inside ? z.y + 6 : z.y - LH_ - 6, w: LW_, h: LH_ });
        out.push({ x, y: inside ? z.y + z.h - LH_ - 6 : z.y + z.h + 6, w: LW_, h: LH_ });
      }
      return out;
    };
    rects.forEach((z, i) => putLabel(`Zone ${3 - i}`, along(z, true)));
    putLabel('Zone 4', along(rects[0], false));
  }

  // ---- Labels ----
  const placed = [titleRect, legRect, ...zoneRects];
  const markers = all.map(p => ({ x: p.X - 11, y: p.Y - 11, w: 22, h: 22, id: p.id }));
  const LABEL_DIRS = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [1, 1], [-1, -1], [-1, 1]];
  const labelOut = [];
  const tickOut = [];
  const order = [H0, ...P.slice().sort((a, b) => a.d - b.d)];
  for (const p of order) {
    const m = membership.get(p.id) || [];
    if (!m.length && !p.isHub) continue;
    const inter = p.isHub || m.length > 1 || p.cat === 'rail' || p.cat === 'bus';
    p.inter = inter;
    const size = p.isHub ? 17 : 14.5;
    const lh = size * 1.12;
    const variants = [[p.name]];
    if (p.name.length > 9) {
      const words = p.name.split(' ');
      for (let i = 1; i < words.length; i++) variants.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
    }
    const t = tangents.get(p.id) || [1, 0];
    const outward = unit([p.X - H0.X || 1, p.Y - H0.Y]);
    const off = inter ? (p.isHub ? 22 : 13) : 15;
    let best = null;
    for (const linesTxt of variants) {
      const widths = linesTxt.map((tx, i) => textW(tx, size) + (i === 0 && p.cat === 'rail' ? 30 : 0));
      const w = Math.max(...widths), h = linesTxt.length * lh;
      for (const dir of LABEL_DIRS) {
        const du = unit(dir);
        const diag = dir[0] && dir[1];
        const cx = p.X + dir[0] * off * (diag ? 0.8 : 1), cy = p.Y + dir[1] * off * (diag ? 0.8 : 1);
        const x0 = dir[0] > 0 ? cx : dir[0] < 0 ? cx - w : cx - w / 2;
        const y0 = dir[1] > 0 ? cy - (diag ? 4 : 0) : dir[1] < 0 ? cy - h + (diag ? 4 : 0) : cy - h / 2;
        const rect = { x: x0, y: y0, w, h };
        let pen = linesTxt.length > 1 ? 25 + 4 * Math.abs(linesTxt[0].length - linesTxt[1].length) : 0;
        if (x0 < 22 || x0 + w > W - 22 || y0 < 22 || y0 + h > H - 22) pen += 10000;
        for (const q of placed) if (rectsOverlap(rect, q, 3)) pen += 3000;
        for (const q of markers) if (q.id !== p.id && rectsOverlap(rect, q, 1)) pen += 1500;
        for (const sp of samples) if (sp[0] > x0 - 5 && sp[0] < x0 + w + 5 && sp[1] > y0 - 5 && sp[1] < y0 + h + 5) pen += 45;
        pen += 60 * Math.abs(dot(du, t));      // prefer perpendicular to the line
        pen -= 12 * dot(du, outward);           // prefer the outer side
        if (diag) pen += 15;
        if (!best || pen < best.pen) best = { pen, rect, dir, du, linesTxt, widths };
      }
    }
    const { linesTxt, widths } = best;
    placed.push(best.rect);
    const { rect, dir } = best;
    linesTxt.forEach((txt, i) => {
      const lw = widths[i];
      const lx = dir[0] > 0 ? rect.x : dir[0] < 0 ? rect.x + rect.w - lw : rect.x + (rect.w - lw) / 2;
      const ly = rect.y + size * 0.86 + i * lh;
      labelOut.push(`<text x="${r1(lx)}" y="${r1(ly)}" font-size="${size}" fill="${NAVY}" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${esc(txt)}</text>`);
      if (i === 0 && p.cat === 'rail') labelOut.push(brSymbol(lx + textW(txt, size) + 6, ly - 11, 0.95));
    });
    if (!inter) {
      const key = m[0];
      const col = (lineCfg[key] || DEFAULT_LINES[key]).colour;
      let n = [-t[1], t[0]];
      if (dot(n, best.du) < 0) n = [-n[0], -n[1]];
      tickOut.push(`<line x1="${p.X}" y1="${p.Y}" x2="${r1(p.X + n[0] * 9)}" y2="${r1(p.Y + n[1] * 9)}" stroke="${col}" stroke-width="${LW * 0.75}"/>`);
    }
  }

  // ---- Rivers ----
  let riversSvg = '', riverLabels = '';
  if (opts.rivers && rivers.length) {
    const byName = new Map();
    rivers.forEach((rv, i) => {
      let pts = rv.pts.map(([la, lo]) => { const [x, y] = proj(la, lo); return toS(...distort(x, y)); });
      pts = pts.filter(q => q[0] > -400 && q[0] < W + 400 && q[1] > -400 && q[1] < H + 400);
      if (pts.length < 2) return;
      pts = simplify(pts, 2.5);
      if (pts[0][0] > pts[pts.length - 1][0]) pts.reverse();
      const d = smoothPath(pts);
      const width = rv.kind === 'canal' ? 6 : 10;
      riversSvg += `<path id="rv${i}" d="${d}" fill="none" stroke="#9CCFE6" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
      let len = 0;
      const onPage = pts.filter(q => q[0] > 40 && q[0] < W - 40 && q[1] > 40 && q[1] < H - 40);
      for (let k = 1; k < onPage.length; k++) len += Math.hypot(onPage[k][0] - onPage[k - 1][0], onPage[k][1] - onPage[k - 1][1]);
      if (rv.name && len > 160) {
        const prev = byName.get(rv.name);
        if (!prev || len > prev.len) byName.set(rv.name, { len, id: `rv${i}`, pts });
      }
    });
    for (const [name, { id, pts }] of byName) {
      // slide the label along the river to the quietest on-page stretch
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
      const at = (dd) => {
        let k = 1; while (k < cum.length - 1 && cum[k] < dd) k++;
        const f = (dd - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1);
        return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f];
      };
      const Ltxt = textW(name, 13) + 20, total = cum[cum.length - 1];
      let mid = null, bestSc = Infinity;
      for (let o = Ltxt / 2; o <= total - Ltxt / 2; o += 20) {
        let sc = 0, ok = true;
        for (let dd = o - Ltxt / 2; dd <= o + Ltxt / 2; dd += 8) {
          const q = at(dd);
          if (q[0] < 40 || q[0] > W - 40 || q[1] < 40 || q[1] > H - 40) { ok = false; break; }
          for (const r of [titleRect, legRect]) if (q[0] > r.x - 10 && q[0] < r.x + r.w + 10 && q[1] > r.y - 20 && q[1] < r.y + r.h + 10) sc += 500;
          for (const sp of samples) if (Math.abs(sp[0] - q[0]) < 14 && Math.abs(sp[1] - q[1] + 9) < 14) sc++;
          for (const p of all) if (Math.abs(p.X - q[0]) < 16 && Math.abs(p.Y - q[1] + 9) < 16) sc += 30;
        }
        if (ok && sc < bestSc) { bestSc = sc; mid = o; }
      }
      if (mid === null) continue;
      riverLabels += `<text font-size="13" fill="#3D8DB5" font-style="italic" dy="-9" stroke="#fff" stroke-width="3" paint-order="stroke"><textPath href="#${id}" startOffset="${r1(mid)}" text-anchor="middle">${esc(name)}</textPath></text>`;
    }
  }

  // ---- Main roads: muted dashed grey, as the project rules suggest for bypasses ----
  let roadsSvg = '';
  for (const rd of roads) {
    let pts = rd.pts.map(([la, lo]) => { const [x, y] = proj(la, lo); return toS(...distort(x, y)); });
    pts = pts.filter(q => q[0] > -400 && q[0] < W + 400 && q[1] > -400 && q[1] < H + 400);
    if (pts.length < 2) continue;
    pts = simplify(pts, 2.5);
    roadsSvg += `<path d="M${pts.map(q => q.map(r1).join(' ')).join(' L')}" fill="none" stroke="#9a9a9a" stroke-width="7" stroke-dasharray="16 9" stroke-linejoin="round" stroke-linecap="butt"/>`;
  }

  // ---- Markers ----
  let markerSvg = '';
  for (const p of all) {
    if (!p.inter) continue;
    const r = p.isHub ? 12 : 8;
    markerSvg += `<circle cx="${p.X}" cy="${p.Y}" r="${r}" fill="#fff" stroke="#000" stroke-width="${p.isHub ? 4 : 3.2}"/>`;
  }

  // ---- Title block ----
  let titleSvg = `<rect x="${titleRect.x}" y="${titleRect.y}" width="${r1(titleRect.w)}" height="${titleRect.h}" rx="10" fill="#fff"/>`;
  const rcx = titleRect.x + 14 + roundelW / 2, rcy = titleRect.y + 50;
  if (showRoundel) titleSvg += roundel(r1(rcx), rcy, title);
  const tx = titleRect.x + (showRoundel ? roundelW + 34 : 14);
  titleSvg += `<text x="${r1(tx)}" y="${titleRect.y + 48}" font-size="30" fill="#003688">${esc(titleText)}</text>`;
  titleSvg += `<text x="${r1(tx)}" y="${titleRect.y + 74}" font-size="15" fill="#555">${esc(subText)}</text>`;

  // ---- Legend ----
  const lx = legRect.x, ly = legRect.y;
  let legSvg = `<rect x="${lx}" y="${ly}" width="${r1(legRect.w)}" height="${legRect.h}" rx="8" fill="#fff" stroke="#003688" stroke-width="2"/>`;
  legSvg += `<text x="${lx + 18}" y="${ly + 32}" font-size="17" fill="#003688">Key to lines</text>`;
  let yy = ly + 58;
  for (const l of usedLines) {
    legSvg += `<line x1="${lx + 18}" y1="${yy - 5}" x2="${lx + 64}" y2="${yy - 5}" stroke="${l.colour}" stroke-width="${LW}"/>`;
    legSvg += `<text x="${lx + 76}" y="${yy}" font-size="15" fill="${NAVY}">${esc(l.name)}</text>`;
    yy += 26;
  }
  yy += 6;
  legSvg += `<circle cx="${lx + 41}" cy="${yy - 5}" r="8" fill="#fff" stroke="#000" stroke-width="3.2"/><text x="${lx + 76}" y="${yy}" font-size="15" fill="${NAVY}">Interchange</text>`;
  yy += 28;
  legSvg += brSymbol(lx + 29, yy - 12, 0.95) + `<text x="${lx + 76}" y="${yy}" font-size="15" fill="${NAVY}">National Rail</text>`;
  yy += 24;
  legSvg += `<text x="${lx + 18}" y="${yy}" font-size="10.5" fill="#888">Map data © OpenStreetMap contributors</text>`;

  const lineSvg = linePaths.map(l =>
    `<path d="${l.d}" fill="none" stroke="${l.colour}" stroke-width="${LW}" stroke-linejoin="round" stroke-linecap="butt"/>`).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(FONT)}">
<rect width="${W}" height="${H}" fill="#fff"/>
<g id="zones">${zonesSvg}</g>
<g id="rivers">${riversSvg}${riverLabels}</g>
<g id="roads">${roadsSvg}</g>
<g id="lines">${lineSvg}${tickOut.join('')}</g>
<g id="stations">${markerSvg}</g>
<g id="labels">${labelOut.join('')}</g>
<g id="title">${titleSvg}</g>
<g id="legend">${legSvg}</g>
</svg>`;
}
