// Rink drawing. Coordinates are feet; origin top-left; NHL-size 200 x 85.

export const RINK = { W: 200, H: 85, R: 28 };
/** The drawing surfaces: ice (the rink), or dryland — a gym floor / field of the same size, no ice markings. Absent = ice. */
export const SURFACES = { ice: 'Ice', dryland: 'Dryland' };
export const surfaceOf = p => (p?.surface === 'dryland' ? 'dryland' : 'ice');
export const isDryland = p => surfaceOf(p) === 'dryland';

export const VIEWS = {
  full:      { x: -3,   y: -3, w: 206, h: 91 },
  leftHalf:  { x: -3,   y: -3, w: 106, h: 91 },
  rightHalf: { x: 97,   y: -3, w: 106, h: 91 },
  leftZone:  { x: -3,   y: -3, w: 82,  h: 91 },
  neutral:   { x: 72,   y: -3, w: 56,  h: 91 },
  rightZone: { x: 121,  y: -3, w: 82,  h: 91 },
};

/** Nearest point on the boards (the rounded-rectangle rink edge) to p. */
export function nearestBoardPoint(p) {
  const { W, H, R } = RINK;
  const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // The boards are everywhere exactly R from the inner rectangle [R, W-R] x [R, H-R].
  const qx = cl(p.x, R, W - R), qy = cl(p.y, R, H - R);
  const dx = p.x - qx, dy = p.y - qy, d = Math.hypot(dx, dy);
  if (d > 1e-9) return { x: qx + dx / d * R, y: qy + dy / d * R };
  // Inside the inner rectangle: head straight for the nearest board.
  const sides = [[p.x - R, -1, 0], [W - R - p.x, 1, 0], [p.y - R, 0, -1], [H - R - p.y, 0, 1]];
  const [dd, nx, ny] = sides.sort((a, b) => a[0] - b[0])[0];
  return { x: p.x + nx * (dd + R), y: p.y + ny * (dd + R) };
}

export const SVG_STYLE = `
  .ice{fill:#f7fbff}
  .boards{fill:none;stroke:#1d2430;stroke-width:1.2}
  .floor{fill:#f1e8d6} /* dryland: a gym floor */
  .floor-grid{stroke:#d9cdb3;stroke-width:.14} /* 10-ft squares for spacing stations */
  .floor-mid{stroke:#b9a988;stroke-width:.35;stroke-dasharray:2 1.5}
  .walls{fill:none;stroke:#4a4034;stroke-width:1}
  .goal-line{stroke:#d7263d;stroke-width:.35}
  .blue-line{fill:#1f5fd6}
  .red-line{fill:#d7263d}
  .circle-blue{fill:none;stroke:#1f5fd6;stroke-width:.3}
  .circle-red{fill:none;stroke:#d7263d;stroke-width:.3}
  .dot-blue{fill:#1f5fd6}
  .dot-red{fill:#d7263d}
  .hash{stroke:#d7263d;stroke-width:.25}
  .crease{fill:#9ec9ee;fill-opacity:.75;stroke:#d7263d;stroke-width:.3}
  .trap{stroke:#d7263d;stroke-width:.3}
  .path-line{fill:none;stroke-width:.25;stroke-opacity:.55;stroke-linecap:round;stroke-linejoin:round} /* skating routes stay light: the skaters, pucks and stations are what the eye should land on */
  .path-cross{stroke-width:.3} /* a crossover stretch: thin line with cross ticks */
  .path-ticks{fill:none;stroke-width:.2;stroke-opacity:.55;stroke-linecap:round}
  .path-hit{fill:none;stroke:#000;stroke-width:2.6;stroke-opacity:0;pointer-events:stroke}
  .arrow-line{fill:none;stroke-width:.6;stroke-linecap:round;stroke-linejoin:round}
  .skater-body .body{stroke:#fff;stroke-width:.3}
  .stick-outline{fill:none;stroke:#111;stroke-width:.68;stroke-linecap:round;stroke-linejoin:round}
  .stick-outline.blade{stroke-width:.88}
  .stick-outline.paddle{stroke-width:.8}
  .stick-shaft{fill:none;stroke:#e9d9b8;stroke-width:.3;stroke-linecap:round}
  .stick-blade{fill:none;stroke:#e9d9b8;stroke-width:.44;stroke-linecap:round}
  .stick-tape{fill:none;stroke-width:.14;stroke-opacity:.75;stroke-linecap:butt}
  .stick-paddle{fill:none;stroke:#e9d9b8;stroke-width:.38;stroke-linecap:round}
  .stick-outline.gpaddle{stroke-width:.95;stroke-linecap:round}
  .stick-outline.gblade{stroke-width:.95;stroke-linecap:round}
  .stick-gpaddle{fill:none;stroke:#e9d9b8;stroke-width:.55;stroke-linecap:round}
  .stick-gblade{fill:none;stroke:#e9d9b8;stroke-width:.55;stroke-linecap:round}
  .skater-body.sliding .body{stroke-dasharray:.6 .4}
  .skater-body text{font-family:system-ui,sans-serif;pointer-events:none}
  .coach-body .body{stroke:#fff;stroke-width:.35}
  .coach-body text{font-family:system-ui,sans-serif;pointer-events:none}
  .drop-preview{opacity:.65;pointer-events:none}
  .puck{fill:#111}
  .pile-count{font-family:system-ui,sans-serif;pointer-events:none}
  .handle{fill:#fff;stroke:#3b82f6;stroke-width:.35;cursor:move}
  .rhandle{fill:#fff;stroke:#3b82f6;stroke-width:.35}
  .rhandle.nw,.rhandle.se{cursor:nwse-resize}
  .rhandle.ne,.rhandle.sw{cursor:nesw-resize}
  .handle.hot{fill:#fde68a;stroke:#b45309;stroke-width:.6;r:1.7} /* the waypoint row hovered in the Selection panel */
  .handle:hover{fill:#bfdbfe}
  .obj{cursor:pointer}
  .selection{fill:none;stroke:#3b82f6;stroke-width:.4;stroke-dasharray:1 .8;pointer-events:none}
  .zone text,.obstacle text,.txt{font-family:system-ui,sans-serif}
  .barricade .core{fill:none;stroke:#222;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
  .pass-line{fill:none;stroke:#333;stroke-width:.22;stroke-opacity:.7;stroke-dasharray:1.2 .9}
  .bank-mark circle{fill:#fff;stroke:#f07f13;stroke-width:.35}
  .bank-mark text{fill:#333;font-family:system-ui,sans-serif;font-weight:700;pointer-events:none}
  .bank-mark.draggable{cursor:move}
  .bank-mark.draggable circle{stroke:#3b82f6;stroke-width:.45}
  .shot-line{fill:none;stroke:#8a8f99;stroke-width:.22;stroke-opacity:.8;stroke-dasharray:2.4 1.2} /* lighter and long-dashed, so a shot reads apart from the short-dashed pass */
  .shot-overlay{opacity:.5;pointer-events:none}
  .dump-line{fill:none;stroke:#b45309;stroke-width:.3;stroke-opacity:.8;stroke-dasharray:.6 1} /* a dumped puck: dotted, in the coach's amber */
  .ev-mark.dump circle{stroke:#b45309}
  .puck-ring{fill:none;stroke:#3b82f6;stroke-width:.3}
  .ev-mark circle{fill:#fff;stroke:#333;stroke-width:.3}
  .ev-mark.shoot circle{stroke:#d7263d}
  .ev-mark.receive circle{stroke:#1f9d55}
  .ev-mark text{fill:#333;font-family:system-ui,sans-serif;font-weight:700;pointer-events:none}
  .ev-mark.draggable{cursor:move}
  .ev-mark.draggable circle{stroke:#3b82f6;stroke-width:.4}
  .ev-mark.release circle{stroke-dasharray:.6 .45} /* the derived end of a receiver-timed pass: it follows the R */
  .arrive-mark circle{fill:#fff;stroke:#1f9d55;stroke-width:.3}
  .arrive-mark text{fill:#1f9d55;font-family:system-ui,sans-serif;font-weight:700;pointer-events:none}
  .arrive-mark.draggable{cursor:move}
  .arrive-mark.draggable circle{stroke:#3b82f6;stroke-width:.4}
  .wp-label{pointer-events:none} /* display-only badges: clicks must reach the waypoint handle beneath */
  .wp-label circle{fill:#fff;stroke:#555;stroke-width:.2}
  .wp-label.cued circle{fill:#fde68a;stroke:#b45309} /* a spoken cue fires here */
  .wp-label text{fill:#333;font-family:system-ui,sans-serif;font-weight:700;pointer-events:none}
  .rot-handle line{stroke:#3b82f6;stroke-width:.3}
  .rot-handle circle{fill:#fff;stroke:#3b82f6;stroke-width:.35;cursor:grab}
  .contact-zone{fill:#f59e0b;fill-opacity:.12;stroke:#b45309;stroke-width:.28;stroke-dasharray:.9 .7}
  .contact-t{font-family:system-ui,sans-serif;font-size:1.5px;font-weight:700;fill:#b45309}
  .warn-t{fill:#dc2626}
  .contact-star{fill:#f59e0b;fill-opacity:.9;stroke:#b45309;stroke-width:.25}
  .fx-burst{pointer-events:none}
  .skater-body.hit .body,.coach-body.hit .body{stroke:#dc2626;stroke-width:.5}
  .fx-burst polygon{fill:#fbbf24;stroke:#b45309;stroke-width:.2}
  .fx-burst circle{fill:none;stroke:#f59e0b;stroke-width:.4}
  .path-head{fill-opacity:.6}
  .pass-head{fill-opacity:.7}
  .shot-head{fill-opacity:.8}
  .barricade .stripe{fill:none;stroke:#f5a623;stroke-width:.7;stroke-dasharray:2 2;stroke-linecap:butt}
  .focus-veil{fill:#f7fbff}
  .focus .core{fill:none;stroke:#222;stroke-width:.9;stroke-linejoin:round} /* a thin barricade around the focus area */
  .focus .stripe{fill:none;stroke:#f5a623;stroke-width:.4;stroke-dasharray:1.4 1.4;stroke-linecap:butt}
`;

export function rinkSVG(surface = 'ice') {
  if (surface === 'dryland') return floorSVG();
  const { W, H, R } = RINK;
  const cx = W / 2, cy = H / 2;
  const p = [];
  p.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="${R}" ry="${R}" class="ice"/>`);
  p.push(`<clipPath id="rinkClip"><rect x="0" y="0" width="${W}" height="${H}" rx="${R}" ry="${R}"/></clipPath>`);
  p.push(`<g clip-path="url(#rinkClip)">`);
  // goal lines
  for (const x of [11, W - 11]) p.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" class="goal-line"/>`);
  // trapezoids behind the goals
  p.push(`<line x1="11" y1="${cy - 11}" x2="0" y2="${cy - 14}" class="trap"/><line x1="11" y1="${cy + 11}" x2="0" y2="${cy + 14}" class="trap"/>`);
  p.push(`<line x1="${W - 11}" y1="${cy - 11}" x2="${W}" y2="${cy - 14}" class="trap"/><line x1="${W - 11}" y1="${cy + 11}" x2="${W}" y2="${cy + 14}" class="trap"/>`);
  // blue lines & center line
  for (const x of [75, W - 75]) p.push(`<rect x="${x - 0.5}" y="0" width="1" height="${H}" class="blue-line"/>`);
  p.push(`<rect x="${cx - 0.5}" y="0" width="1" height="${H}" class="red-line"/>`);
  // center circle
  p.push(`<circle cx="${cx}" cy="${cy}" r="15" class="circle-blue"/><circle cx="${cx}" cy="${cy}" r="1" class="dot-blue"/>`);
  // end-zone faceoff circles with hash marks
  for (const x of [31, W - 31]) for (const y of [cy - 22, cy + 22]) {
    p.push(`<circle cx="${x}" cy="${y}" r="15" class="circle-red"/><circle cx="${x}" cy="${y}" r="1" class="dot-red"/>`);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      p.push(`<line x1="${x + sx * 2.8}" y1="${y + sy * 15}" x2="${x + sx * 2.8}" y2="${y + sy * 17}" class="hash"/>`);
    }
  }
  // neutral-zone dots
  for (const x of [80, W - 80]) for (const y of [cy - 22, cy + 22]) p.push(`<circle cx="${x}" cy="${y}" r="1" class="dot-red"/>`);
  // creases
  p.push(crease(11, cy, 1));
  p.push(crease(W - 11, cy, -1));
  p.push(`</g>`);
  p.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="${R}" ry="${R}" class="boards"/>`);
  return p.join('');
}

/** Dryland: a plain floor the size of the rink, 10-ft grid squares to pace stations by, a dashed centre line, walls. */
function floorSVG() {
  const { W, H } = RINK;
  const p = [`<rect x="0" y="0" width="${W}" height="${H}" rx="2" ry="2" class="floor"/>`];
  for (let x = 10; x < W; x += 10) p.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" class="floor-grid"/>`);
  for (let y = 10; y < H; y += 10) p.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" class="floor-grid"/>`);
  p.push(`<line x1="${W / 2}" y1="0" x2="${W / 2}" y2="${H}" class="floor-mid"/>`);
  p.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="2" ry="2" class="walls"/>`);
  return p.join('');
}

function crease(x, cy, dir) {
  const sweep = dir > 0 ? 1 : 0;
  const fx = x + 4.5 * dir;
  return `<path class="crease" d="M${x},${cy - 4} L${fx},${cy - 4} A6,6 0 0 ${sweep} ${fx},${cy + 4} L${x},${cy + 4} Z"/>`;
}
