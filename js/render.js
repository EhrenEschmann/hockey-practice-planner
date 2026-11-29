// Pure SVG-string rendering of drill objects.
import { smoothPath, closestOnPolyline } from './geometry.js';
import { makeSim, skaterPoints, stickRotation, CARRY } from './sim.js';
export { skaterPoints };

// The jersey colours a skater can be given. Coaches are drawn dark by default (COACH_COLOR) but can take any of these.
export const SKATER_COLORS = {
  blue: '#1e56d6', red: '#d62828', green: '#1f9d55', teal: '#0d9488',
  yellow: '#e6b800', pink: '#e0218a', orange: '#f07f13', purple: '#7b3fbf',
};
export const COACH_COLOR = '#222222';
// Older drills may still carry the retired 'black' / 'white' jerseys: they keep drawing as they were.
export const skaterHex = o => SKATER_COLORS[o.color] || ({ black: '#222222', white: '#f5f5f5' })[o.color] || o.color || null;
export const ZONE_COLORS = ['#2b6cb0', '#c05621', '#2f855a', '#805ad5', '#b83280', '#4a5568'];
export const ARROW_STYLES = { skate: 'Skate', pass: 'Pass (dashed)', shot: 'Shot (thick)', backward: 'Backward (dotted)', line: 'Line (no arrowhead)', dashed: 'Dashed line (no arrowhead)' };

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n = v => Math.round((+v || 0) * 100) / 100;
const ptsStr = pts => pts.map(p => `${n(p.x)},${n(p.y)}`).join(' ');

function arrowHead(dense, color, size = 2.2, cls = '') {
  if (dense.length < 2) return '';
  let i = dense.length - 2;
  while (i > 0 && Math.hypot(dense[i].x - dense[dense.length - 1].x, dense[i].y - dense[dense.length - 1].y) < 0.3) i--;
  const a = dense[i], b = dense[dense.length - 1];
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const p = (r, da) => `${n(b.x + r * Math.cos(ang + da))},${n(b.y + r * Math.sin(ang + da))}`;
  return `<polygon${cls ? ` class="${cls}"` : ''} points="${n(b.x)},${n(b.y)} ${p(size, Math.PI - 0.5)} ${p(size, Math.PI + 0.5)}" fill="${color}"/>`;
}

/** Numbered waypoint badges (shown while a puck is selected, or a player is triggered by a waypoint). */
/** A zone's constraints as bullet lines word-wrapped to its width, cut to what fits under the title. */
function zoneRuleLines(o) {
  const maxChars = Math.max(6, Math.floor((o.w - 2.8) / (2.1 * 0.52))); // ~0.52 em per character
  const out = [];
  for (const raw of String(o.constraints || '').split('\n').map(x => x.trim()).filter(Boolean)) {
    let cur = '• ';
    for (const w of raw.split(/\s+/)) {
      if (cur.length > 2 && (cur + w).length > maxChars) { out.push(cur.trimEnd()); cur = '\u00a0\u00a0'; }
      cur += w + ' ';
    }
    out.push(cur.trimEnd());
  }
  return out.slice(0, Math.max(0, Math.floor((o.h - 4.2) / 2.6)));
}

function wpLabels(o) {
  return (o.path || []).map((p, i) => `<g class="wp-label${p.cue?.trim() ? ' cued' : ''}" transform="translate(${n(p.x)} ${n(p.y)})"><circle r="1.1"/><text y=".5" font-size="1.4" text-anchor="middle">${i + 1}</text></g>`).join('');
}

/** Corner handles for resizing a box (zone, focus area); which corner is in data-corner. */
function cornerHandles(o) {
  const cs = [['nw', o.x, o.y], ['ne', o.x + o.w, o.y], ['sw', o.x, o.y + o.h], ['se', o.x + o.w, o.y + o.h]];
  return cs.map(([c, x, y]) => `<rect class="rhandle ${c}" data-corner="${c}" x="${n(x - 1.1)}" y="${n(y - 1.1)}" width="2.2" height="2.2" rx=".3"/>`).join('');
}
/** The rotate grip above a focus area: drag to spin the shape around its centre. */
function rotHandle(o) {
  const cx = o.x + o.w / 2, top = o.y;
  return `<g class="rot-handle" data-rot="1"><line x1="${n(cx)}" y1="${n(top)}" x2="${n(cx)}" y2="${n(top - 3.5)}"/><circle cx="${n(cx)}" cy="${n(top - 3.5)}" r="1.1"><title>Drag to rotate (5° steps)</title></circle></g>`;
}

function handles(pts) {
  return pts.map((p, i) => `<circle class="handle" data-handle="${i}" cx="${n(p.x)}" cy="${n(p.y)}" r="1"/>`).join('');
}

// Goalies draw as pseudo-type 'goalie': above pucks so shot lines pass under them.
const Z_ORDER = ['zone', 'barricade', 'obstacle', 'jumppad', 'net', 'arrow', 'tire', 'raisedpad', 'cone', 'minicone', 'pile', 'text', 'coach', 'skater', 'puck', 'goalie', 'contact', 'focus'];
const zType = o => (o.type === 'skater' && o.role === 'G' ? 'goalie' : o.type);

/**
 * A player's skating path (line + arrowhead), or '' if there is none to draw. Backward stretches (from `backward` /
 * waypoint pivots) draw dotted with a ⇄ marker at each pivot; crossover stretches (`cross` on the start or a waypoint:
 * side-stepping, facing left or right of travel) draw with short cross ticks, the hockey-diagram mark for crossovers.
 */
function playerPath(o, opts, selected = false) {
  if (!o.path?.length || (opts.showPaths === false && !selected)) return ''; // paths hidden: only the selected player's route shows, so it can still be edited
  const isCoach = o.type === 'coach';
  const color = skaterHex(o) || (isCoach ? COACH_COLOR : SKATER_COLORS.blue);
  const pts = skaterPoints(o);
  const dense = smoothPath(pts);
  const dash = style => isCoach ? 'stroke-dasharray="2.5 1.5"' : style === 'back' ? 'stroke-dasharray="1.5 1.2"' : '';
  const hit = `<polyline class="path-hit" points="${ptsStr(dense)}"/>`; // fat invisible stroke: forgiving click / double-click target
  // Full-stop badges: the skater holds at these waypoints
  const stopMarks = pts.filter((p, i) => i > 0 && +p.stop > 0).map(p =>
    `<g class="pivot-mark" transform="translate(${n(p.x)} ${n(p.y)})"><circle r="1.15" fill="#fff" stroke="${color}" stroke-width=".3"/><text y=".4" font-size="1.05" text-anchor="middle" fill="${color}">⏸${+p.stop}</text></g>`).join('');
  const pivots = pts.filter((p, i) => i > 0 && p.pivot);
  const crossAt = i => { const c = i === 0 ? o.cross : pts[i].cross; return c === 'L' || c === 'R' ? c : null; };
  const anyCross = pts.some((_, i) => i + 1 < pts.length && crossAt(i));
  if (!pivots.length && !anyCross) return `${hit}<polyline class="path-line" points="${ptsStr(dense)}" stroke="${color}" ${dash(o.backward ? 'back' : 'fwd')}/>${arrowHead(dense, color, 1.3, 'path-head')}${stopMarks}`;
  // One style per stretch between waypoints: forward / backward (alternating at pivots) / crossovers; alike neighbours merge so dashes run on.
  const idxOf = p => { let bi = 0, bd = Infinity; for (let i = 0; i < dense.length; i++) { const d = (dense[i].x - p.x) ** 2 + (dense[i].y - p.y) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  const cuts = pts.map(idxOf); cuts[0] = 0; cuts[cuts.length - 1] = dense.length - 1;
  let back = !!o.backward;
  const stretches = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    if (i > 0 && pts[i].pivot) back = !back;
    const style = crossAt(i) ? 'cross' : back ? 'back' : 'fwd', last = stretches[stretches.length - 1];
    if (last && last.style === style) last.b = cuts[i + 1]; else stretches.push({ a: cuts[i], b: cuts[i + 1], style });
  }
  const ticks = slice => { // short cross ticks every 2 ft along a crossover stretch
    const out = []; let acc = 1;
    for (let i = 1; i < slice.length; i++) {
      const p0 = slice[i - 1], p1 = slice[i], seg = Math.hypot(p1.x - p0.x, p1.y - p0.y); if (seg < 1e-6) continue;
      while (acc <= seg) { const t = acc / seg, x = p0.x + (p1.x - p0.x) * t, y = p0.y + (p1.y - p0.y) * t, nx = -(p1.y - p0.y) / seg, ny = (p1.x - p0.x) / seg;
        out.push(`M${n(x + nx * 0.9)},${n(y + ny * 0.9)}L${n(x - nx * 0.9)},${n(y - ny * 0.9)}`); acc += 2; }
      acc -= seg;
    }
    return out.join('');
  };
  const segs = stretches.map(st => { const slice = dense.slice(st.a, st.b + 1); if (slice.length < 2) return '';
    return st.style === 'cross'
      ? `<polyline class="path-line path-cross" points="${ptsStr(slice)}" stroke="${color}"/><path class="path-ticks" d="${ticks(slice)}" stroke="${color}"/>`
      : `<polyline class="path-line" points="${ptsStr(slice)}" stroke="${color}" ${dash(st.style)}/>`; }).join('');
  const marks = pivots.map(p => `<g class="pivot-mark" transform="translate(${n(p.x)} ${n(p.y)})"><circle r=".95" fill="#fff" stroke="${color}" stroke-width=".3"/><text y=".45" font-size="1.2" text-anchor="middle" fill="${color}">${p.pivot === 'L' ? '⟲' : p.pivot === 'R' ? '⟳' : '⇄'}</text></g>`).join('')
    + pts.map((p, i) => i > 0 && i + 1 < pts.length && crossAt(i) ? `<g class="pivot-mark" transform="translate(${n(p.x)} ${n(p.y)})"><circle r=".95" fill="#fff" stroke="${color}" stroke-width=".3"/><text y=".4" font-size="1" text-anchor="middle" fill="${color}">×${crossAt(i)}</text></g>` : '').join('');
  return hit + segs + arrowHead(dense, color, 1.3, 'path-head') + marks + stopMarks;
}

export function renderObjects(drill, selId, opts = {}) {
  const objs = drill.objects
    .map((o, i) => ({ o, i }))
    .sort((a, b) => (Z_ORDER.indexOf(zType(a.o)) - Z_ORDER.indexOf(zType(b.o))) || (a.i - b.i))
    .map(x => x.o);
  const o2 = { ...opts, sim: opts.sim || makeSim(drill), objs: drill.objects };
  // Inside a focus area the rink's own markings step back: an ice-coloured veil under the objects
  // (none on dryland — a gym floor has no markings to fade).
  const veils = o2.dryland ? '' : drill.objects
    .filter(o => o.type === 'focus' && +(o.fade ?? 0.5) > 0)
    .map(o => {
      const d = o.points?.length >= 2
        ? 'M' + o.points.map(q => `${n(q.x)},${n(q.y)}`).join(' L') + ' Z'
        : `M${n(o.x)},${n(o.y)} h${n(o.w)} v${n(o.h)} h${n(-o.w)} Z`;
      return `<path class="focus-veil" d="${d}" fill-opacity="${Math.min(1, +(o.fade ?? 0.5))}" pointer-events="none"/>`;
    }).join('');
  // Players' paths all draw in one underlay beneath every player body, so a busy drill's path lines
  // never cover another skater. The underlay groups repeat the player's data-id so clicking a path
  // still selects its player.
  const playerZ = Z_ORDER.indexOf('coach');
  const below = objs.filter(o => Z_ORDER.indexOf(zType(o)) < playerZ);
  const above = objs.filter(o => Z_ORDER.indexOf(zType(o)) >= playerZ);
  const pathLayer = above.filter(o => o.type === 'skater' || o.type === 'coach')
    .map(o => { const p = playerPath(o, o2, o.id === selId); return p ? `<g class="obj ${o.type} path-under" data-id="${o.id}">${p}</g>` : ''; }).join('');
  // Raised pads are drawn in two parts: tires in normal order, and the slab on top of everything so
  // skaters visibly slide underneath it.
  return veils + below.map(o => (draw[o.type] ? draw[o.type](o, o.id === selId, o2) : '')).join('')
    + pathLayer
    + above.filter(o => o.type !== 'focus').map(o => (draw[o.type] ? draw[o.type](o, o.id === selId, o2) : '')).join('')
    + objs.filter(o => o.type === 'raisedpad').map(raisedPadTop).join('')
    + shotOverlay(o2)
    + objs.filter(o => o.type === 'focus').map(o => draw.focus(o, o.id === selId, o2)).join(''); // the gray-out sits above everything
}

/**
 * Goalies draw above shot lines; so a shot at a defended net stays fully readable, any shot line
 * that passes through a goalie's body is echoed as a translucent copy on top of everything.
 */
function shotOverlay(opts) {
  if (opts.showPaths === false) return ''; // hidden along with the shot lines it echoes
  const goalies = opts.objs.filter(o => o.type === 'skater' && o.role === 'G');
  if (!goalies.length) return '';
  const lines = [];
  for (const o of opts.objs) {
    if (o.type !== 'puck') continue;
    for (const r of opts.sim.puck(o.id).info) {
      if (r.type !== 'shoot' || !r.ok || !r.from) continue;
      const pts = r.bank ? [r.from, r.bank, r.to] : [r.from, r.to];
      if (!goalies.some(g => closestOnPolyline(pts, g).dist < 2.8)) continue;
      lines.push(`<polyline class="shot-line" fill="none" points="${ptsStr(pts)}"/>${arrowHead(pts.slice(-2), '#8a8f99', 1.5, 'shot-head')}`);
    }
  }
  return lines.length ? `<g class="shot-overlay">${lines.join('')}</g>` : '';
}

/** An 8-point star as an SVG points string, centred on the origin. */
export function starPoints(r, inner = 0.45) {
  const pts = [];
  for (let k = 0; k < 16; k++) {
    const rr = k % 2 ? r * inner : r, a = k * Math.PI / 8;
    pts.push(`${(rr * Math.cos(a)).toFixed(2)},${(rr * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}


const draw = {
  contact(o, sel, opts) {
    const info = opts.sim.contactSync?.(o.id) || { ok: false };
    return `<g class="obj contact" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
      <circle r="2.7" class="contact-zone"/>
      <polygon class="contact-star" points="${starPoints(1.9)}"/>
      ${info.ok ? `<text class="contact-t" y="4.6" text-anchor="middle">${info.t.toFixed(1)}s</text>` : `<text class="contact-t warn-t" y="4.6" text-anchor="middle">?</text>`}
    </g>`;
  },

  // Focus area: thin barricades around the box, and everything outside it grayed out. The mask is one even-odd
  // path (the whole view minus the box) that ignores the pointer, so objects under it stay clickable; the box is grabbed by its edge.
  focus(o, sel) {
    const d = Math.min(0.95, Math.max(0.1, +o.dim || 0.55));
    if (o.points?.length >= 2) { // polygon focus (2 points = still being drawn)
      const s = ptsStr(o.points);
      const poly = 'M' + o.points.map(q => `${n(q.x)},${n(q.y)}`).join(' L') + ' Z';
      return `<g class="obj focus" data-id="${o.id}">
        <path class="focus-mask" fill-rule="evenodd" d="M-300,-300 H500 V400 H-300 Z ${poly}" fill="#0f1116" fill-opacity="${d}" pointer-events="none"/>
        <polygon class="focus-hit" points="${s}" fill="none" stroke="transparent" stroke-width="2.6" pointer-events="stroke"/>
        ${sel ? `<polygon class="focus-sel" points="${s}" fill="none" stroke="#3b82f6" stroke-width="1.6" stroke-opacity=".45" pointer-events="none"/>` : ''}
        <polygon class="focus-edge core" points="${s}" fill="none" pointer-events="none"/>
        <polygon class="stripe" points="${s}" fill="none" pointer-events="none"/>
        ${sel ? handles(o.points) + rotHandle(o) : ''}
      </g>`;
    }
    const x = n(o.x), y = n(o.y), w = n(o.w), h = n(o.h);
    return `<g class="obj focus" data-id="${o.id}">
      <path class="focus-mask" fill-rule="evenodd" d="M-300,-300 H500 V400 H-300 Z M${x},${y} h${w} v${h} h${n(-o.w)} Z" fill="#0f1116" fill-opacity="${d}" pointer-events="none"/>
      <rect class="focus-hit" x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="transparent" stroke-width="2.6" pointer-events="stroke"/>
      ${sel ? `<rect class="focus-sel" x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#3b82f6" stroke-width="1.6" stroke-opacity=".45" pointer-events="none"/>` : ''}
      <rect class="focus-edge core" x="${x}" y="${y}" width="${w}" height="${h}" pointer-events="none"/>
      <rect class="stripe" x="${x}" y="${y}" width="${w}" height="${h}" pointer-events="none"/>
      ${sel ? cornerHandles(o) + rotHandle(o) : ''}
    </g>`;
  },

  zone(o, sel) {
    const c = o.color || ZONE_COLORS[0];
    return `<g class="obj zone" data-id="${o.id}">
      <rect x="${n(o.x)}" y="${n(o.y)}" width="${n(o.w)}" height="${n(o.h)}" rx=".6" fill="${c}" fill-opacity=".16" stroke="${c}" stroke-width=".45" stroke-dasharray="2 1.5"/>
      <text x="${n(o.x + 1.2)}" y="${n(o.y + 3.2)}" font-size="2.8" font-weight="700" fill="${c}">${esc(o.label)}</text>
      ${zoneRuleLines(o).map((l, i) => `<text x="${n(o.x + 1.4)}" y="${n(o.y + 3.2 + 2.6 * (i + 1))}" font-size="2.1" fill="#1f2937" paint-order="stroke" stroke="#fff" stroke-width=".55" stroke-linejoin="round">${esc(l)}</text>`).join('')}
      ${sel ? cornerHandles(o) : ''}
    </g>`;
  },

  barricade(o, sel) {
    const s = ptsStr(o.points);
    return `<g class="obj barricade" data-id="${o.id}">
      <polyline class="core" points="${s}"/>
      <polyline class="stripe" points="${s}"/>
      ${sel ? handles(o.points) : ''}
    </g>`;
  },

  obstacle(o) {
    const w = o.w || 4, h = o.h || 2;
    return `<g class="obj obstacle" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)}) rotate(${n(o.rot || 0)})">
      <rect x="${n(-w / 2)}" y="${n(-h / 2)}" width="${n(w)}" height="${n(h)}" rx=".4" fill="#8c93a3" stroke="#3a3f4b" stroke-width=".35"/>
      ${o.label ? `<text y=".6" font-size="${Math.min(2, h * 0.7)}" text-anchor="middle" fill="#111" font-weight="600">${esc(o.label)}</text>` : ''}
    </g>`;
  },

  net(o) {
    return `<g class="obj net" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)}) rotate(${n(o.rot || 0)})">
      <path d="M0,-3 L-3.5,-2.2 L-3.5,2.2 L0,3 Z" fill="#fff" stroke="#d7263d" stroke-width=".45"/>
      <path d="M-1.2,-2.6 L-1.2,2.6 M-2.4,-2.4 L-2.4,2.4 M-3.5,-1 L0,-1 M-3.5,0 L0,0 M-3.5,1 L0,1" stroke="#c99" stroke-width=".15"/>
      <line x1="0" y1="-3" x2="0" y2="3" stroke="#d7263d" stroke-width=".7"/>
    </g>`;
  },

  arrow(o, sel) {
    const color = o.color || '#111';
    const dense = smoothPath(o.points);
    let dash = '';
    if (o.style === 'pass') dash = 'stroke-dasharray="2 1.5"';
    if (o.style === 'backward') dash = 'stroke-dasharray=".4 1.2"';
    if (o.style === 'dashed') dash = 'stroke-dasharray="2 1.5"';
    const plain = o.style === 'line' || o.style === 'dashed'; // a drawn line on the ice: no arrowhead
    const w = +o.width > 0 ? +o.width : o.style === 'shot' ? 1.1 : 0;
    const width = w ? `stroke-width="${n(w)}"` : '';
    return `<g class="obj arrow" data-id="${o.id}">
      <polyline class="arrow-line" points="${ptsStr(dense)}" stroke="${color}" ${dash} ${width}/>
      ${plain ? '' : arrowHead(dense, color, o.style === 'shot' ? 2.8 : Math.max(2.2, w * 2.2))}
      ${sel ? handles(o.points) : ''}
    </g>`;
  },

  jumppad(o) {
    const w = o.w || 6, h = o.h || 1.5;
    const stripes = [-1, 0, 1].map(i => `<line x1="${n(i * w / 4 - h / 2)}" y1="${n(-h / 2)}" x2="${n(i * w / 4 + h / 2)}" y2="${n(h / 2)}" stroke="#333" stroke-width=".35"/>`).join('');
    return `<g class="obj jumppad" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)}) rotate(${n(o.rot || 0)})">
      <rect x="${n(-w / 2)}" y="${n(-h / 2)}" width="${n(w)}" height="${n(h)}" rx=".3" fill="#f4c542" stroke="#333" stroke-width=".35"/>
      ${stripes}
      ${o.label ? `<text y="${n(-h / 2 - 0.6)}" font-size="1.6" text-anchor="middle" fill="#111" font-weight="600">${esc(o.label)}</text>` : ''}
    </g>`;
  },

  raisedpad(o) {
    const w = o.w || 6, h = o.h || 2;
    const tx = Math.max(0, w / 2 - 1.3);
    const tire = x => `<g transform="translate(${n(x)} 0)"><circle r="1.4" fill="#222"/><circle r=".7" fill="#dfe3ea"/></g>`;
    return `<g class="obj raisedpad" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)}) rotate(${n(o.rot || 0)})">
      <rect x="${n(-w / 2)}" y="${n(-h / 2 - 1)}" width="${n(w)}" height="${n(h + 2)}" fill="transparent"/>
      ${tire(-tx)}${tire(tx)}
    </g>`;
  },

  tire(o) {
    return `<g class="obj tire" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
      <circle r="1.4" fill="#222"/><circle r=".7" fill="#dfe3ea"/>
    </g>`;
  },

  cone(o) {
    const c = o.color || '#ff6a00';
    return `<g class="obj cone" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
      <ellipse cy=".7" rx="1.3" ry=".5" fill="#333"/>
      <polygon points="0,-1.4 -1,.7 1,.7" fill="${c}" stroke="#7a3300" stroke-width=".15"/>
    </g>`;
  },

  pile(o, sel, opts) {
    // A heap of pucks: a few discs in a fixed scatter plus a badge with how many are left.
    const spots = [[0, 0], [1.1, .3], [-1, .5], [.4, -1], [-.5, -.9], [1.3, -.8], [-1.3, -.4]];
    const count = Math.max(0, Math.round(+o.count || 0));
    const taken = (opts.objs || []).filter(p => p.type === 'puck' && p.pile === o.id).length;
    const left = Math.max(0, count - taken);
    const discs = spots.slice(0, Math.min(spots.length, Math.max(1, left))).map(([x, y]) => `<circle cx="${n(x)}" cy="${n(y)}" r=".65" class="puck"/>`).join('');
    return `<g class="obj pile" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
      <circle r="3.4" fill="transparent"/>
      <circle r="2.6" fill="#fff" fill-opacity=".6" stroke="#666" stroke-width=".2" stroke-dasharray=".6 .5"/>
      ${discs}
      <g class="pile-badge" transform="translate(2.3 -2.1)"><circle r="1.25" fill="#fff" stroke="#333" stroke-width=".2"/><text class="pile-count" y=".5" font-size="1.4" text-anchor="middle" fill="#111" font-weight="700">${left}</text></g>
    </g>`;
  },

  minicone(o) {
    const c = o.color || '#ffb300';
    return `<g class="obj minicone" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
      <circle r="1.4" fill="transparent"/>
      <ellipse cy=".4" rx=".75" ry=".3" fill="#333"/>
      <polygon points="0,-.9 -.6,.4 .6,.4" fill="${c}" stroke="#7a4a00" stroke-width=".12"/>
    </g>`;
  },

  puck(o, sel, opts) {
    const sim = opts.sim;
    const ps = sim.puck(o.id);
    const pos = sim.puckPos(o.id, 0);
    const lines = opts.showPaths === false ? '' : ps.info.map((r, i) => {
      if (!r.ok || !r.from) return '';
      if (r.type !== 'pass') {
        const cls = r.type === 'dump' ? 'dump-line' : 'shot-line', col = r.type === 'dump' ? '#b45309' : '#8a8f99';
        if (!r.bank) return `<line class="${cls}" x1="${n(r.from.x)}" y1="${n(r.from.y)}" x2="${n(r.to.x)}" y2="${n(r.to.y)}"/>${arrowHead([r.from, r.to], col, 1.5, 'shot-head')}`;
        return `<polyline class="${cls}" fill="none" points="${ptsStr([r.from, r.bank, r.to])}"/>${arrowHead([r.bank, r.to], col, 1.5, 'shot-head')}
        <g class="bank-mark${sel ? ' draggable' : ''}" data-bank="${i}" transform="translate(${n(r.bank.x)} ${n(r.bank.y)})"><circle r="1.1"/><text y=".5" font-size="1.3" text-anchor="middle">B</text></g>`;
      }
      // The arrival end of a pass is a handle too: dragging it along the receiver's path times the pass by the
      // receiver ("arriving as they reach…"). A receiver-timed pass already shows its R mark there instead.
      const ev = o.events?.[i];
      const rcvMoves = !!(opts.objs || []).find(x => x.id === ev?.to)?.path?.length;
      const arrive = r.by !== 'receiver' && rcvMoves && !r.bank // a bounce's landing is set by the release and bounce points — not a handle
        ? `<g class="arrive-mark${sel ? ' draggable' : ''}" data-arrive="${i}" transform="translate(${n(r.to.x)} ${n(r.to.y)})"><circle r="1.25"/><text y=".55" font-size="1.4" text-anchor="middle">→</text></g>` : ''
      // a receiver-timed pass keeps a P at the release too: drag it to pin the release instead (the R re-derives)
      + (r.by === 'receiver' && r.releaseMark
        ? `<g class="ev-mark pass release${sel ? ' draggable' : ''}" data-release="${i}" transform="translate(${n(r.releaseMark.x)} ${n(r.releaseMark.y)})"><circle r="1.25"/><text y=".55" font-size="1.5" text-anchor="middle">P</text></g>` : '');
      if (!r.bank) return `<line class="pass-line" x1="${n(r.from.x)}" y1="${n(r.from.y)}" x2="${n(r.to.x)}" y2="${n(r.to.y)}"/>${arrowHead([r.from, r.to], '#333', 1.2, 'pass-head')}${arrive}`;
      return `<polyline class="pass-line" points="${ptsStr([r.from, r.bank, r.to])}"/>${arrowHead([r.bank, r.to], '#333', 1.2, 'pass-head')}
        <g class="bank-mark${sel ? ' draggable' : ''}" data-bank="${i}" transform="translate(${n(r.bank.x)} ${n(r.bank.y)})"><circle r="1.1"/><text y=".5" font-size="1.3" text-anchor="middle">B</text></g>${arrive}`;
    }).join('');
    const letter = { pass: 'P', shoot: 'S', dump: 'D', pickup: 'U' };
    const marks = opts.showPaths === false ? '' : ps.info.map((r, i) => {
      if (!(r.ok && r.mark)) return '';
      // The R of a banked pass is derived from where the reflected puck crosses the receiver's path:
      // it is shown but not draggable (move the P or the B instead).
      const lock = r.type === 'pass' && r.by === 'receiver' && !!r.bank;
      return `<g class="ev-mark ${r.type}${r.by === 'receiver' ? ' receive' : ''}${sel && !lock ? ' draggable' : ''}"${lock ? '' : ` data-evmark="${i}"`} transform="translate(${n(r.mark.x)} ${n(r.mark.y)})"><circle r="1.25"/><text y=".55" font-size="1.5" text-anchor="middle">${r.by === 'receiver' ? 'R' : letter[r.type] || '?'}</text>${lock ? '<title>Where the bounce arrives — set by the release (P) and bounce (B) points</title>' : ''}</g>`;
    }).join('');
    return `<g class="obj puck" data-id="${o.id}"><g class="puck-lines">${lines}</g>${marks}
      <g class="puck-disc" data-puck="${o.id}" transform="translate(${n(pos.x)} ${n(pos.y)})"><circle r="1.6" fill="transparent"/><circle r=".65" class="puck"/>${sel ? '<circle r="1.3" class="puck-ring"/>' : ''}</g></g>`;
  },

  coach(o, sel, opts) {
    const color = skaterHex(o) || COACH_COLOR;
    const textFill = (o.color === 'white' || o.color === 'yellow') ? '#111' : '#fff';
    const h = sel ? handles(o.path || []) : ''; // the path itself draws in the underlay (see renderObjects); a selected player's path shows even with paths hidden
    const wps = opts.numberWaypoints && (opts.showPaths !== false || sel) ? wpLabels(o) : ''; // numbered waypoints only along a path that is on screen
    // Tackle pad: a padded bumper held out in the facing direction.
    const hd = o.pad && opts.sim ? opts.sim.skaterPose(o.id, 0).heading * 180 / Math.PI : 0;
    const pad = o.pad ? `<g transform="rotate(${n(hd)})"><rect x="1.9" y="-1.8" width="1.15" height="3.6" rx=".55" fill="#c05621" stroke="#7a3a12" stroke-width=".22"/></g>` : '';
    // A stick (optional): a player's stick, squared to the facing like a goalie's — it turns with the coach and, during
    // playback, toward the puck (js/main.js animateFrame), never swinging with a carried puck's side.
    const stick = o.stick ? `<g class="dir" transform="rotate(${opts.sim ? stickRotation(opts.sim.skaterPose(o.id, 0), 'coach') : 0})">${playerStick(color)}</g>` : '';
    return `<g class="obj coach" data-id="${o.id}">${h}${wps}
      <g class="coach-body" data-skater="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
        ${pad}${stick}<g class="figure"><polygon class="body" points="0,-2.5 2.5,0 0,2.5 -2.5,0" fill="${color}"/>
        <text y=".65" font-size="1.8" text-anchor="middle" fill="${textFill}" font-weight="700">${esc(o.label)}</text></g>
      </g>
    </g>`;
  },

  text(o) {
    return `<g class="obj text" data-id="${o.id}">
      <text class="txt" x="${n(o.x)}" y="${n(o.y)}" font-size="${n(o.size || 3)}" font-weight="600" fill="${o.color || '#111'}">${esc(o.text)}</text>
    </g>`;
  },

  skater(o, sel, opts) {
    const color = skaterHex(o) || SKATER_COLORS.blue;
    const h = sel && !o.follow ? handles(o.path || []) : ''; // path draws in the underlay; a follower's route is edited via its leader
    const body = o.role === 'G'
      ? `<rect class="body" x="-1.8" y="-1.8" width="3.6" height="3.6" rx=".7" fill="${color}"/>`
      : `<circle class="body" r="1.75" fill="${color}"/>`;
    const textFill = (o.color === 'white' || o.color === 'yellow') ? '#111' : '#fff';
    const wps = opts.numberWaypoints && (opts.showPaths !== false || sel) ? wpLabels(o) : ''; // numbered waypoints only along a path that is on screen
    // The stick, seen from above, shows which way the skater faces: it points along the body heading (path tangent,
    // flipped when backward, or the facing when standing), swung toward the puck's side so the blade meets a carried
    // puck (CARRY.lead ft ahead). The whole group is rotated per frame by animateFrame (js/main.js).
    const dir0 = opts.sim ? stickRotation(opts.sim.skaterPose(o.id, 0), o.role) : stickRotation({ heading: 0 }, o.role);
    return `<g class="obj skater" data-id="${o.id}">${h}${wps}
      <g class="skater-body" data-skater="${o.id}" transform="translate(${n(o.x)} ${n(o.y)})">
        <ellipse class="shadow" rx="1.9" ry="1.2" fill="#000" fill-opacity=".22" style="display:none"/>
        <g class="dir" transform="rotate(${dir0})">${o.role === 'G' ? goalieStick(color) : playerStick(color)}</g>
        <g class="figure">${body}<text y=".7" font-size="1.9" text-anchor="middle" fill="${textFill}" font-weight="700">${esc(o.label)}</text></g>
      </g>
    </g>`;
  },
};

/**
 * A player's stick seen from above: a long straight shaft from the hands at the body's edge, then the blade — a hook
 * that turns off the heel to one side and curves out to the toe. Drawn along +x with the blade passing the spot a
 * carried puck sits (CARRY.lead ft out, on the puck's side of the group's rotation). A white halo keeps it crisp over lines.
 */
function playerStick(color) {
  const b = CARRY.lead, s = -0.45; // the shaft runs slightly to one side so the blade's curve wraps the puck spot
  const shaft = `M1.3,${s} L${n(b - 0.4)},${s}`;
  const heel = { x: b - 0.5, y: s }, ctrl = { x: b + 0.3, y: s }, toe = { x: b + 0.8, y: s + 0.6 }; // heel → curved blade → toe
  const blade = `M${n(heel.x)},${n(heel.y)} Q${n(ctrl.x)},${n(ctrl.y)} ${n(toe.x)},${n(toe.y)}`;
  // Outlined: a dark outline under a lighter shaft and blade; the blade is taped wrap by wrap, heel and toe left bare.
  return `<path class="stick-outline" d="${shaft}"/><path class="stick-outline blade" d="${blade}"/><path class="stick-shaft" d="${shaft}"/><path class="stick-blade" d="${blade}"/>${tape(heel, ctrl, toe, color)}`;
}
/**
 * A goalie's stick from above, short and squared to the facing: the shaft comes off the blocker hand at the body's
 * right, the wide paddle runs down to the heel at the right-front, and the flat blade lies across the ice in front of
 * the goalie, heel to toe right to left with a slight curve — taped in the team colour through its middle, ends bare.
 * It turns with the goalie's facing only (no swing toward the puck, unlike a player's stick).
 */
function goalieStick(color) {
  const shaft = 'M1.1,2.15 L1.7,1.95';                       // a stub of shaft at the blocker hand
  const paddle = { a: { x: 1.7, y: 1.95 }, b: { x: 2.75, y: 1.2 } };  // hand → heel, the wide part
  const heel = { x: 2.75, y: 1.2 }, ctrl = { x: 3.05, y: 0.35 }, toe = { x: 2.9, y: -0.55 }; // a short blade across the front, a little clear of the body
  const pd = `M${n(paddle.a.x)},${n(paddle.a.y)} L${n(paddle.b.x)},${n(paddle.b.y)}`;
  const blade = `M${n(heel.x)},${n(heel.y)} Q${n(ctrl.x)},${n(ctrl.y)} ${n(toe.x)},${n(toe.y)}`;
  return `<path class="stick-outline" d="${shaft}"/><path class="stick-outline gpaddle" d="${pd}"/><path class="stick-outline gblade" d="${blade}"/>
    <path class="stick-shaft" d="${shaft}"/><path class="stick-gpaddle" d="${pd}"/><path class="stick-gblade" d="${blade}"/>${tape(heel, ctrl, toe, color, 0.34)}`;
}
/** Tape on the middle of a blade (a quadratic curve heel → ctrl → toe): one short line across the blade per wrap in the skater's colour, a touch see-through; the heel and toe end bare. */
function tape(heel, ctrl, toe, color, half = 0.27) {
  const at = t => ({ x: (1 - t) ** 2 * heel.x + 2 * (1 - t) * t * ctrl.x + t * t * toe.x, y: (1 - t) ** 2 * heel.y + 2 * (1 - t) * t * ctrl.y + t * t * toe.y });
  const tan = t => ({ x: 2 * (1 - t) * (ctrl.x - heel.x) + 2 * t * (toe.x - ctrl.x), y: 2 * (1 - t) * (ctrl.y - heel.y) + 2 * t * (toe.y - ctrl.y) });
  const wraps = [];
  for (let t = 0.24; t <= 0.78; t += 0.09) { // the taped stretch: about the middle half of the blade
    const p = at(t), d = tan(t), len = Math.hypot(d.x, d.y) || 1, nx = -d.y / len * half, ny = d.x / len * half;
    wraps.push(`M${n(p.x - nx)},${n(p.y - ny)} L${n(p.x + nx)},${n(p.y + ny)}`);
  }
  return `<path class="stick-tape" d="${wraps.join(' ')}" stroke="${color}"/>`;
}

/** The slab of a raised pad, drawn above skaters (see renderObjects). */
function raisedPadTop(o) {
  const w = o.w || 6, h = o.h || 2;
  return `<g class="obj raisedpad-top" data-id="${o.id}" transform="translate(${n(o.x)} ${n(o.y)}) rotate(${n(o.rot || 0)})">
    <rect x="${n(-w / 2 + 0.3)}" y="${n(-h / 2 + 0.4)}" width="${n(w)}" height="${n(h)}" rx=".4" fill="#000" fill-opacity=".18"/>
    <rect x="${n(-w / 2)}" y="${n(-h / 2)}" width="${n(w)}" height="${n(h)}" rx=".4" fill="#c7cdd8" fill-opacity=".85" stroke="#3a3f4b" stroke-width=".35"/>
    ${o.label ? `<text y=".6" font-size="${Math.min(1.8, h * 0.7)}" text-anchor="middle" fill="#111" font-weight="600">${esc(o.label)}</text>` : ''}
  </g>`;
}

/** Standalone SVG document string for export/print. `opts` passes through to renderObjects (e.g. { showPaths: false }). */
export function standaloneSVG(drill, rinkSVG, style, view, opts) {
  opts = { dryland: /class="floor"/.test(rinkSVG || ''), ...opts };
  const v = view || drill.view;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(v.x)} ${n(v.y)} ${n(v.w)} ${n(v.h)}" width="${n(v.w * 6)}" height="${n(v.h * 6)}">
  <style>${style}</style><rect x="${n(v.x)}" y="${n(v.y)}" width="${n(v.w)}" height="${n(v.h)}" fill="#fff"/>
  ${rinkSVG}${renderObjects(drill, null, opts)}</svg>`;
}
