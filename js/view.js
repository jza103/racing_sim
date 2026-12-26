// Top-down canvas view of the track, car, lines and markers.
import { LIMIT, PAST } from './sim.js?v=7f4a54f8';

export const COL = { you: '#ff8f2b', best: '#a78bfa', brake: '#ff5b49', plan: '#ffffff' };

export function makeView(canvas) {
  const ctx = canvas.getContext('2d'), V = { cam: { x: 0, y: 0, z: 5, rot: 0 }, W: 1, H: 1, dpr: 1 };
  let track = null, paths = null, skids = [];
  V.resize = () => {
    const r = canvas.getBoundingClientRect(); V.dpr = Math.min(devicePixelRatio || 1, 2); V.W = r.width; V.H = r.height;
    canvas.width = Math.round(r.width * V.dpr); canvas.height = Math.round(r.height * V.dpr);
  };
  const edge = (P, off, i0 = 0, i1 = track.closed ? track.N : track.N - 1, move = true) => {
    for (let i = i0; i <= i1; i++) { const j = ((i % track.N) + track.N) % track.N, x = track.x[j] + off * track.nx[j], y = track.y[j] + off * track.ny[j]; i === i0 && move ? P.moveTo(x, y) : P.lineTo(x, y); }
  };
  V.setTrack = t => {
    track = t; skids = []; const h = t.width / 2;
    paths = { road: new Path2D(), run: new Path2D(), l: new Path2D(), r: new Path2D(), kerb: [] };
    edge(paths.road, 0); edge(paths.run, 0); edge(paths.l, h - 0.12); edge(paths.r, -h + 0.12);
    if (t.closed) for (const k of ['road', 'run', 'l', 'r']) paths[k].closePath();
    // Kerbs: inside of each bend, and the outside where cars run wide.
    const on = new Int8Array(t.N * 2);
    for (let i = 0; i < t.N; i++) if (Math.abs(t.k[i]) > 0.0045) {
      const L = t.k[i] > 0 ? 0 : 1; for (let d = -3; d <= 3; d++) { const j = i + d; if (t.closed || (j >= 0 && j < t.N)) on[((j + t.N) % t.N) * 2 + L] = 1; }
      if (Math.abs(t.k[(i + 6) % t.N]) < 0.0045) for (let d = 2; d < 14; d++) { const j = i + d; if (t.closed || j < t.N) on[(j % t.N) * 2 + 1 - L] = 1; }
    }
    for (const c of [0, 1]) { const P = new Path2D(); for (let i = c; i < t.N - (t.closed ? 0 : 1); i += 2) for (const L of [0, 1]) if (on[i * 2 + L]) edge(P, L ? -h - 0.4 : h + 0.4, i, i + 1); paths.kerb[c] = P; }
  };
  V.linePath = (line, i0 = 0, i1 = track.closed ? track.N : track.N - 1, keep = null) => {
    const P = new Path2D(); let pen = false;
    if (!track.closed) { i0 = Math.max(0, i0); i1 = Math.min(track.N - 1, i1); }
    for (let i = i0; i <= i1; i++) { const j = ((i % track.N) + track.N) % track.N; if (keep && !keep(j)) { pen = false; continue; } pen ? P.lineTo(line.x[j], line.y[j]) : P.moveTo(line.x[j], line.y[j]); pen = true; }
    return P;
  };
  V.toScreen = (x, y) => { const { cam } = V, dx = x - cam.x, dy = y - cam.y, c = Math.cos(cam.rot), s = Math.sin(cam.rot); return [V.W / 2 + (cam.ox || 0) + (dx * c - dy * s) * cam.z, V.H / 2 + (cam.oy || 0) - (dx * s + dy * c) * cam.z]; };
  V.toWorld = (px, py) => { const { cam } = V, u = (px - V.W / 2 - (cam.ox || 0)) / cam.z, v = -(py - V.H / 2 - (cam.oy || 0)) / cam.z, c = Math.cos(cam.rot), s = Math.sin(cam.rot); return [cam.x + u * c + v * s, cam.y - u * s + v * c]; };
  /** Fit stations i0..i1 into the free part of the canvas. */
  V.fit = (i0, i1, pad = 40, bottom = 0, top = 0) => {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (let i = i0; i <= i1; i++) { const j = track.closed ? ((i % track.N) + track.N) % track.N : Math.max(0, Math.min(track.N - 1, i)); a = Math.min(a, track.x[j]); b = Math.max(b, track.x[j]); c = Math.min(c, track.y[j]); d = Math.max(d, track.y[j]); }
    const w = b - a + track.width * 2, h = d - c + track.width * 2, W = V.W - pad * 2, H = V.H - bottom - top - pad * 2;
    const turn = (w > h) !== (W > H) && Math.max(w / h, h / w) > 1.25;
    const z = turn ? Math.min(W / h, H / w) : Math.min(W / w, H / h);
    V.cam = { x: (a + b) / 2, y: (c + d) / 2, z: Math.min(z, 14), rot: turn ? Math.PI / 2 : 0, ox: 0, oy: (top - bottom) / 2 };
  };
  const world = () => { const { cam, dpr } = V, c = Math.cos(cam.rot) * cam.z * dpr, s = Math.sin(cam.rot) * cam.z * dpr; ctx.setTransform(c, -s, -s, -c, (V.W / 2 + (cam.ox || 0)) * dpr - cam.x * c + cam.y * s, (V.H / 2 + (cam.oy || 0)) * dpr + cam.x * s + cam.y * c); };
  const px = n => n / V.cam.z; // pixels to metres

  V.base = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#b7c2a8'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    world(); ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    // Mown stripes give a sense of speed over the grass.
    const step = 24, R = Math.hypot(V.W, V.H) / V.cam.z / 2 + 40;
    if (V.cam.z > 2) { ctx.fillStyle = '#afbb9f'; for (let x = Math.floor((V.cam.x - R) / step) * step; x < V.cam.x + R; x += step) if (Math.round(x / step) % 2) ctx.fillRect(x, V.cam.y - R, step, 2 * R); }
    ctx.lineWidth = track.width + 7; ctx.strokeStyle = '#cbc7b2'; ctx.stroke(paths.run);
    ctx.lineWidth = Math.max(0.8, px(1.5)); ctx.strokeStyle = '#c5402d'; ctx.stroke(paths.kerb[0]); ctx.strokeStyle = '#f4f2ea'; ctx.stroke(paths.kerb[1]);
    ctx.lineWidth = track.width; ctx.strokeStyle = '#474c51'; ctx.stroke(paths.road);
    ctx.lineWidth = Math.max(0.24, px(1)); ctx.strokeStyle = '#eceae0'; ctx.stroke(paths.l); ctx.stroke(paths.r);
    if (track.closed) { const h = track.width / 2; ctx.lineWidth = 1; ctx.strokeStyle = '#f4f2ea'; ctx.beginPath(); ctx.moveTo(track.x[0] + h * track.nx[0], track.y[0] + h * track.ny[0]); ctx.lineTo(track.x[0] - h * track.nx[0], track.y[0] - h * track.ny[0]); ctx.stroke(); }
    if (skids.length) { ctx.lineWidth = Math.max(0.24, px(2)); ctx.strokeStyle = 'rgba(12,12,12,.6)'; ctx.beginPath(); for (const s of skids) { ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); } ctx.stroke(); }
  };
  V.stroke = (P, color, w, dash) => { world(); ctx.lineCap = dash ? 'butt' : 'round'; ctx.setLineDash(dash ? dash.map(px) : []); ctx.lineWidth = Math.max(px(w), 0.18); ctx.strokeStyle = color; ctx.stroke(P); ctx.setLineDash([]); };
  V.trail = (S, i0, color, w) => { world(); ctx.beginPath(); for (let i = i0; i < S.length; i++) i === i0 ? ctx.moveTo(S[i].x, S[i].y) : ctx.lineTo(S[i].x, S[i].y); ctx.lineWidth = px(w); ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.stroke(); };
  /** Only the parts of a driven line where test(sample) holds. */
  V.trailWhere = (S, test, color, w) => { world(); ctx.beginPath(); let on = false; for (const q of S) { const t = test(q); if (t) on ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); on = t; } ctx.lineWidth = px(w); ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.stroke(); };
  /** Two-line note beside a point: side 1 puts it to the right, -1 to the left. */
  V.note = (x, y, side, title, text, floor = 8) => {
    const [sx, sy] = V.toScreen(x, y), small = V.W < 620, a = small ? 16 : 20, b = small ? 13 : 15; screen(); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = `600 ${b}px BarlowSC, sans-serif`; let w = ctx.measureText(text).width; ctx.font = `700 ${a}px BarlowSC, sans-serif`; w = Math.max(w, ctx.measureText(title).width) + 24;
    const h = a + b + 20, gap = Math.max(34, 3.2 * V.cam.z), X = Math.max(8, Math.min(V.W - w - 8, side > 0 ? sx + gap : sx - gap - w)), Y = Math.min(sy - h / 2, V.H - floor - h);
    ctx.fillStyle = '#b9331f'; ctx.beginPath(); ctx.roundRect(X, Y, w, h, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(title, X + 12, Y + 9 + a / 2); ctx.font = `600 ${b}px BarlowSC, sans-serif`; ctx.fillText(text, X + 12, Y + 12 + a + b / 2);
  };
  V.skid = (ax, ay, bx, by) => { skids.push([ax, ay, bx, by]); if (skids.length > 900) skids.splice(0, 200); };
  V.clearSkids = () => { skids = []; };

  const screen = () => ctx.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
  V.label = (x, y, text, { bg = '#1d2321', fg = '#fff', dx = 0, dy = 0, size = 13 } = {}) => {
    const [sx, sy] = V.toScreen(x, y); screen(); ctx.font = `600 ${size}px BarlowSC, sans-serif`; const w = ctx.measureText(text).width + 12;
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(sx + dx - w / 2, sy + dy - size * 0.78, w, size * 1.56, 4); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, sx + dx, sy + dy + 0.5);
  };
  V.dot = (x, y, r, fill, text, ring = '#1d2321') => {
    const [sx, sy] = V.toScreen(x, y); screen(); ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = ring; ctx.stroke();
    if (text) { ctx.fillStyle = '#1d2321'; ctx.font = `700 ${Math.round(r * 1.35)}px BarlowSC, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, sx, sy + 0.5); }
  };
  V.cone = (i, n, color) => { const j = ((i % track.N) + track.N) % track.N; V.dot(track.x[j] + n * track.nx[j], track.y[j] + n * track.ny[j], Math.max(5, 0.8 * V.cam.z), color); };
  V.board = (i, side, text) => {
    const j = ((i % track.N) + track.N) % track.N, h = track.width / 2, a = side * (h + 0.6), b = side * (h + 4.2);
    world(); ctx.lineWidth = 0.7; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(track.x[j] + a * track.nx[j], track.y[j] + a * track.ny[j]); ctx.lineTo(track.x[j] + b * track.nx[j], track.y[j] + b * track.ny[j]); ctx.stroke();
    const c = side * (h + 7); V.label(track.x[j] + c * track.nx[j], track.y[j] + c * track.ny[j], text, { bg: '#fff', fg: '#1d2321' });
  };
  V.car = (x, y, yaw, car, { color = COL.you, ghost = false, sim = null, brake = false } = {}) => {
    world(); ctx.translate(x, y); ctx.rotate(yaw); const s = Math.max(1, 13 / (car.len * V.cam.z)); ctx.scale(s, s);
    const L = car.len, W = car.wid; ctx.globalAlpha = ghost ? 0.62 : 1;
    if (!ghost) for (let i = 0; i < 4; i++) {
      ctx.save(); ctx.translate(i < 2 ? car.a : -car.b, (i % 2 ? -1 : 1) * W * 0.47); if (sim && i < 2) ctx.rotate(sim.delta);
      ctx.fillStyle = '#15181a'; ctx.fillRect(-0.36, -0.15, 0.72, 0.3); ctx.restore();
    }
    // The body shifts a little with weight transfer.
    const bx = sim ? -sim.ax * 0.011 : 0, by = sim ? -sim.ay * 0.011 : 0;
    ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(-L / 2 + bx, -W / 2 + by + 0.08, L, W - 0.16, [0.4, 0.75, 0.75, 0.4]); ctx.fill();
    if (!ghost) { ctx.fillStyle = '#1d2321'; ctx.beginPath(); ctx.roundRect(-L * 0.24 + bx, -W * 0.38 + by, L * 0.45, W * 0.76, 0.35); ctx.fill(); ctx.fillStyle = color; ctx.fillRect(-L * 0.15 + bx, -W * 0.33 + by, L * 0.23, W * 0.66); if (sim?.brk > 0.05) { ctx.fillStyle = '#ff2a1c'; ctx.fillRect(-L / 2 + bx, -W * 0.42, 0.22, W * 0.24); ctx.fillRect(-L / 2 + bx, W * 0.18, 0.22, W * 0.24); } }
    if (ghost && brake) { ctx.fillStyle = '#ff2a1c'; ctx.globalAlpha = 0.9; ctx.fillRect(-L / 2, -W * 0.42, 0.3, W * 0.84); }
    ctx.globalAlpha = 1;
  };
  /** Small map of the whole track in a corner of the screen, with one part picked out. */
  V.mini = (box, i0, i1) => {
    const xs = track.x, ys = track.y; let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (let i = 0; i < track.N; i++) { a = Math.min(a, xs[i]); b = Math.max(b, xs[i]); c = Math.min(c, ys[i]); d = Math.max(d, ys[i]); }
    screen(); ctx.fillStyle = 'rgba(29,35,33,.88)'; ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 10); ctx.fill();
    const turned = V.cam.rot > 1, w = turned ? d - c : b - a, h = turned ? b - a : d - c, z = Math.min((box.w - 28) / w, (box.h - 28) / h), cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const P = i => { const q = track.closed ? ((i % track.N) + track.N) % track.N : Math.max(0, Math.min(track.N - 1, i)), u = xs[q] - (a + b) / 2, v = ys[q] - (c + d) / 2; return turned ? [cx - v * z, cy - u * z] : [cx + u * z, cy - v * z]; };
    const run = (s, e, col, lw) => { ctx.beginPath(); for (let i = s; i <= e; i += 2) { const [x, y] = P(i); i === s ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.lineWidth = lw; ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = col; ctx.stroke(); };
    run(0, track.closed ? track.N : track.N - 1, '#8b938c', 3); run(i0, i1, '#fff', 5);
    const [x0, y0] = P(i0); ctx.beginPath(); ctx.arc(x0, y0, 5, 0, 7); ctx.fillStyle = COL.you; ctx.fill();
  };
  /** Close-up map of the turns ahead, entry pointing up. o: {i0, i1, now: [a, b], turns, title, car}. */
  V.ahead = (box, o) => {
    const at = i => (track.closed ? ((i % track.N) + track.N) % track.N : Math.max(0, Math.min(track.N - 1, i))), h = track.th[at(o.i0 + 6)], c = Math.sin(h), s = Math.cos(h), T = (x, y) => [x * c - y * s, -(x * s + y * c)];
    const P = i => T(track.x[at(i)], track.y[at(i)]); let a = 1e9, b = -1e9, e = 1e9, d = -1e9;
    for (let i = o.i0; i <= o.i1; i += 2) { const [x, y] = P(i); a = Math.min(a, x); b = Math.max(b, x); e = Math.min(e, y); d = Math.max(d, y); }
    const big = box.w > 160, size = big ? 15 : 13, top = size + 14, pad = big ? 28 : 19, z = Math.min((box.w - pad * 2) / Math.max(b - a, 1), (box.h - top - pad * 1.6) / Math.max(d - e, 1), 1.4), X = box.x + box.w / 2, Y = box.y + top + (box.h - top) / 2, Q = ([x, y]) => [X + (x - (a + b) / 2) * z, Y + (y - (e + d) / 2) * z];
    screen(); ctx.fillStyle = 'rgba(29,35,33,.86)'; ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 10); ctx.fill();
    const road = (i0, i1, col, w) => { ctx.beginPath(); for (let i = i0; i <= i1; i++) ctx.lineTo(...Q(P(i))); ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke(); };
    road(o.i0, o.i1, '#a3aca5', big ? 6 : 4); road(...o.now, '#fff', big ? 8 : 6);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `700 ${size}px BarlowSC, sans-serif`;
    for (const t of o.turns) { const j = at(t.i), [x, y] = Q(P(t.i)), [nx, ny] = T(track.nx[j], track.ny[j]), g = (big ? 19 : 14) * t.side; ctx.fillStyle = t.now ? '#fff' : '#d4d9d3'; ctx.fillText(t.text, x + nx * g, y + ny * g); }
    if (o.car) { const [x, y] = Q(T(...o.car)); ctx.beginPath(); ctx.arc(x, y, big ? 6 : 5, 0, 7); ctx.fillStyle = COL.you; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#1d2321'; ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText(o.title, box.x + 10, box.y + 8 + size / 2);
  };
  /** Load on each tyre, drawn at the wheels: size is weight, colour is grip in use. */
  V.weights = (x, y, yaw, car, fz, use, slide, ghost) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), k = Math.max(1, 21 / (car.wid * V.cam.z)), unit = Math.max(8, 0.9 * V.cam.z);
    for (let i = 0; i < 4; i++) { // spread out a little so the circles stay readable around a small car
      const px = (i < 2 ? car.a : -car.b) * Math.max(1, k * 0.62), py = (i % 2 ? -1 : 1) * car.tw * 0.62 * k;
      const [sx, sy] = V.toScreen(x + px * c - py * s, y + px * s + py * c), q = Math.max(0, fz[i] / car.fz0);
      screen(); ctx.beginPath(); ctx.arc(sx, sy, Math.max(1.5, unit * Math.min(q, 2.2)), 0, 7);
      ctx.fillStyle = ghost ? 'rgba(167,139,250,.5)' : slide?.[i] ? 'rgba(255,96,76,.92)' : use && use[i] > LIMIT ? 'rgba(255,205,64,.95)' : 'rgba(236,240,236,.82)'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = ghost ? 'rgba(77,43,156,.8)' : '#1d2321'; ctx.stroke();
    }
  };
  return V;
}

/** Four tyres: circle size is load, fill is how much of the grip is in use. Plain purple when only the load is known (the best lap). */
export function drawTyres(cv, S) {
  const c = cv.getContext('2d'); c.clearRect(0, 0, cv.width, cv.height);
  c.strokeStyle = '#717b76'; c.lineWidth = 4; c.beginPath(); c.roundRect(64, 34, 48, 140, 18); c.stroke();
  for (let i = 0; i < 4; i++) {
    const x = i % 2 ? 134 : 42, y = i < 2 ? 52 : 156, r = 8 + 25 * Math.sqrt(Math.max(0, S.fz[i]) / (S.car.fz0 * 1.6)), u = S.use ? S.use[i] : 1;
    const slide = S.ask && S.ask[i < 2 ? 0 : 1] > PAST;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = '#56605b'; c.fill();
    c.beginPath(); c.arc(x, y, r * Math.min(1, Math.sqrt(u)), 0, 7); c.fillStyle = !S.use ? S.color || '#a78bfa' : slide ? '#ff6a57' : u > LIMIT ? '#f3c64b' : '#d8ddd8'; c.fill();
  }
}
