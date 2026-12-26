// Track layouts. Each is a chain of [length m, turn degrees] pieces; + is left.
// Corners group the pieces that belong to one named turn.

const s = len => ({ p: [[len, 0]] });
const arc = (r, deg) => [Math.abs(r * deg * Math.PI / 180), deg];
const c = (id, name, type, ...p) => ({ id, name, type, p });

export const TYPES = {
  hairpin: { label: 'Hairpin', apex: 'Late', rule: 'Slow it down in a straight line, turn in late, and point the car at the exit.', why: 'You spend so little distance here that entry speed is worth almost nothing. What you carry out is worth a whole straight.' },
  sweeper: { label: 'Fast sweeper', apex: 'Mid', rule: 'One steering input and one wide arc. Use every bit of road.', why: 'At speed, a slightly bigger radius is worth a lot, and any correction scrubs speed you cannot get back.' },
  exit: { label: 'Onto a straight', apex: 'Late', rule: 'Give up a little on the way in so you can be flat out sooner.', why: 'Extra exit speed is carried all the way to the next braking point, so this corner pays for longer than any other.' },
  chicane: { label: 'Chicane / esses', apex: 'Straighten it', rule: 'Drive the straightest path through, and sacrifice the first part to be placed for the last.', why: 'Each part sets where you start the next one. Only the last one gets to use all the road on exit.' },
  double: { label: 'Double apex', apex: 'Two', rule: 'Touch the first apex, let the car drift out a little, then turn again for a late second apex.', why: 'Hugging the inside all the way round makes the arc tighter than it needs to be.' },
  tightening: { label: 'Tightening', apex: 'Later', rule: 'Stay wide and wait longer than feels natural before you go for the apex.', why: 'The tightest part is at the end. Apex early and you run out of road exactly when you need it.' },
  opening: { label: 'Opening', apex: 'Early', rule: 'Get the turning done early, then let the car run out as the road opens up.', why: 'The tightest part is at the start, so an earlier apex lets you use the wide part for acceleration.' },
  setup: { label: 'Set-up corner', apex: 'Depends on next', rule: 'Give up this exit. Finish on the side the next corner needs.', why: 'Running wide here leaves you on the wrong side of the road for the corner that matters more.' },
  trail: { label: 'Long entry', apex: 'Late', rule: 'Brake hard in a straight line, then trade brake for steering: as the wheel goes on, the brake comes off.', why: 'Brake weight on the nose gives the front tyres more grip to turn with. It also lets you brake later, because the slowing carries on into the corner.' },
  kink: { label: 'Kink', apex: 'Mid', rule: 'Join it up with what follows. The straighter you make it, the better placed you are.', why: 'It barely slows the car, but it decides where you are on the road at the next braking point.' },
};

const DEFS = [
  // ---- Lessons: one idea each. Open stretches of road.
  { id: 'l-90', group: 'Lessons', name: 'The basic corner', width: 11, v0: 44, lesson: 'Outside, apex, outside. One smooth arc, the widest circle the corner allows.',
    parts: [s(190), c('90', 'The ninety', 'exit', arc(32, 90)), s(230)] },
  { id: 'l-hairpin', group: 'Lessons', name: 'Hairpin', width: 11, v0: 48, lesson: 'Brake straight, turn late, point it at the exit.',
    parts: [s(210), c('HP', 'Hairpin', 'hairpin', arc(17, -180)), s(280)] },
  { id: 'l-trail', group: 'Lessons', name: 'Trail braking', width: 11, v0: 48, lesson: 'Keep some brake on as you turn in, and let it fade as the steering goes on.',
    parts: [s(210), c('TB', 'Trail braking', 'trail', arc(62, 40), arc(26, 75)), s(280)] },
  { id: 'l-sweeper', group: 'Lessons', name: 'Fast sweeper', width: 11, v0: 50, lesson: 'Carry speed with one input. Little or no trail braking.',
    parts: [s(200), c('SW', 'Sweeper', 'sweeper', arc(120, 75)), s(230)] },
  { id: 'l-exit', group: 'Lessons', name: 'Onto a long straight', width: 11, v0: 44, lesson: 'Slow in, fast out: the straight afterwards is where the time is.',
    parts: [s(180), c('EX', 'Onto the straight', 'exit', arc(28, -110)), s(620)] },
  { id: 'l-chicane', group: 'Lessons', name: 'Chicane', width: 10, v0: 48, lesson: 'Straighten it, and place yourself for the second part.',
    parts: [s(200), c('CH', 'Chicane', 'chicane', arc(26, 55), [14, 0], arc(26, -55)), s(300)] },
  { id: 'l-esses', group: 'Lessons', name: 'Esses', width: 11, v0: 48, lesson: 'A rhythm section. Give up early parts to win the last one.',
    parts: [s(180), c('ES', 'Esses', 'chicane', arc(42, 50), [10, 0], arc(42, -85), [10, 0], arc(42, 80), [10, 0], arc(40, -60)), s(320)] },
  { id: 'l-double', group: 'Lessons', name: 'Double apex', width: 12, v0: 46, lesson: 'Two apexes, with a small drift out between them.',
    parts: [s(190), c('DA', 'Double apex', 'double', arc(30, 78), [42, 12], arc(28, 82)), s(300)] },
  { id: 'l-tight', group: 'Lessons', name: 'Tightening corner', width: 11, v0: 46, lesson: 'It closes up on you. Wait for the apex.',
    parts: [s(190), c('TI', 'Tightening', 'tightening', arc(95, -45), arc(48, -45), arc(21, -60)), s(300)] },
  { id: 'l-open', group: 'Lessons', name: 'Opening corner', width: 11, v0: 46, lesson: 'Do the work early, then let the road open up.',
    parts: [s(190), c('OP', 'Opening', 'opening', arc(22, 60), arc(48, 45), arc(95, 45)), s(300)] },
  { id: 'l-next-a', group: 'Lessons', name: 'What comes next, A: a straight', width: 11, v0: 44, lesson: 'The first corner is identical in A and B. Here a straight follows, so use all the road on exit.',
    parts: [s(180), c('A1', 'First corner', 'exit', arc(30, -90)), s(420)] },
  { id: 'l-next-b', group: 'Lessons', name: 'What comes next, B: another corner', width: 11, v0: 44, lesson: 'Same first corner as A, but a left follows shortly after. Give up the first exit to win the second.',
    parts: [s(180), c('B1', 'Same first corner', 'setup', arc(30, -90)), s(45), c('B2', 'The one that counts', 'exit', arc(30, 100)), s(420)] },

  // ---- Circuits
  { id: 'classroom', group: 'Circuits', name: 'Classroom Ring', width: 11, closed: true, lesson: 'A made-up circuit with every corner type on one lap.',
    parts: [s(300), c('T1', 'Hairpin', 'hairpin', arc(20, 170)), s(170),
      c('T2', 'Esses', 'chicane', arc(48, -50), [12, 0], arc(48, 80), [12, 0], arc(48, -60)), s(180),
      c('T3', 'Tightening', 'tightening', arc(90, -40), arc(48, -45), arc(26, -50)), s(170),
      c('T4', 'Double apex', 'double', arc(32, 85), [42, 12], arc(30, 83)), s(230),
      c('T5', 'Fast sweeper', 'sweeper', arc(140, 62)), s(200),
      c('T6', 'Set-up right', 'setup', arc(34, -55)), s(34),
      c('T7', 'Onto the straight', 'exit', arc(30, 118)), s(260)] },
  { id: 'limerock', group: 'Circuits', name: 'Lime Rock Park', real: true, width: 9.2, closed: true, length: 2372, lesson: 'Seven turns, only one left. Short, fast, and every exit matters.',
    parts: [s(320), c('T1–2', 'Big Bend', 'double', arc(92, -75), [22, -4], arc(56, -108)), s(75),
      c('T3', 'The Left-Hander', 'setup', arc(50, 84)), s(48),
      c('T4', 'The Right-Hander', 'exit', arc(66, -80)), s(120),
      { p: [arc(320, 11), [60, 0], arc(320, -13)] }, s(130),
      c('T5', 'The Uphill', 'exit', arc(88, -66)), s(120),
      c('T6', 'West Bend', 'sweeper', arc(92, -60)), s(190),
      c('T7', 'The Downhill', 'exit', arc(130, -49)), s(210)] },
  { id: 'laguna', group: 'Circuits', name: 'Laguna Seca', real: true, width: 11.5, closed: true, length: 3602, lesson: 'Eleven turns, famous for the Corkscrew. Elevation is not modelled yet.',
    parts: [s(190), c('T1', 'Turn 1', 'kink', arc(260, 24)), s(200),
      c('T2', 'Andretti Hairpin', 'double', arc(32, 82), [26, 16], arc(31, 80)), s(125),
      c('T3', 'Turn 3', 'exit', arc(50, -88)), s(215),
      c('T4', 'Turn 4', 'sweeper', arc(82, -80)), s(370),
      c('T5', 'Turn 5', 'exit', arc(47, 98)), s(330),
      c('T6', 'Turn 6', 'exit', arc(56, 82)), s(330),
      { p: [arc(300, -11)] }, s(100),
      c('T8', 'The Corkscrew', 'chicane', arc(19, 100), [16, 0], arc(27, -76)), s(130),
      c('T9', 'Rainey Curve', 'sweeper', arc(78, 106)), s(150),
      c('T10', 'Turn 10', 'exit', arc(56, -82)), s(215),
      c('T11', 'Turn 11', 'hairpin', arc(20, 109)), s(110)] },
];

function integrate(pcs, step) {
  let L = 0; for (const p of pcs) L += p[0];
  const N = Math.round(L / step), ds = L / N, kap = new Float64Array(N);
  // Exact turn per cell, so any piece length works.
  let q = 0, at = 0;
  for (let i = 0; i < N; i++) {
    let left = ds, turn = 0;
    while (left > 1e-9 && q < pcs.length) {
      const take = Math.min(left, pcs[q][0] - at);
      turn += (pcs[q][1] * take) / pcs[q][0]; at += take; left -= take;
      if (at >= pcs[q][0] - 1e-9) { q++; at = 0; }
    }
    kap[i] = (turn * Math.PI) / 180 / ds;
  }
  return { L, N, ds, kap };
}

function lay(pcs, step, closed) {
  const { L, N, ds, kap } = integrate(pcs, step);
  // Blend curvature like real road transitions (about 14 m each side).
  const w = Math.round(8 / ds); let k = kap;
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let a = 0;
      for (let j = -w; j <= w; j++) { const q = i + j; a += closed ? k[(q + N) % N] : k[Math.max(0, Math.min(N - 1, q))]; }
      o[i] = a / (2 * w + 1);
    }
    k = o;
  }
  const x = new Float64Array(N), y = new Float64Array(N), th = new Float64Array(N);
  let X = 0, Y = 0, H = 0;
  for (let i = 0; i < N; i++) {
    x[i] = X; y[i] = Y; th[i] = H;
    const m = H + (k[i] * ds) / 2; X += Math.cos(m) * ds; Y += Math.sin(m) * ds; H += k[i] * ds;
  }
  return { L, N, ds, x, y, th, k, ex: X, ey: Y, eh: H };
}

/** Smallest change to lengths and angles that joins the loop up at the target length. */
function closeLoop(pcs, target) {
  const turn = Math.sign(pcs.reduce((a, p) => a + p[1], 0)) * 2 * Math.PI;
  const len0 = target || pcs.reduce((a, p) => a + p[0], 0);
  const err = q => { const g = lay(q, 2, true); return [g.ex / 50, g.ey / 50, g.eh - turn, (q.reduce((a, p) => a + p[0], 0) - len0) / 50]; };
  let cur = pcs.map(p => [...p]);
  const vars = [];
  pcs.forEach((p, i) => { vars.push([i, 0, p[1] ? p[0] * 0.1 : p[0] * 0.45]); if (p[1]) vars.push([i, 1, 1 + Math.abs(p[1]) * 0.1]); });
  for (let it = 0; it < 14; it++) {
    const e = err(cur), Jt = vars.map(([i, j, w]) => {
      const q = cur.map(p => [...p]), h = w * 0.02; q[i][j] += h;
      const f = err(q); return f.map((v, m) => (v - e[m]) / 0.02);
    });
    const A = e.map((_, r) => [...e.map((_, col) => Jt.reduce((a, J) => a + J[r] * J[col], 0) + (r === col ? 1e-9 : 0)), -e[r]]);
    for (let i = 0; i < 4; i++) {
      let p = i; for (let r = i + 1; r < 4; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]];
      for (let r = 0; r < 4; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let m = i; m < 5; m++) A[r][m] -= f * A[i][m]; }
    }
    const z = A.map((r, i) => r[4] / r[i]);
    vars.forEach(([i, j, w], n) => { cur[i][j] += w * Jt[n].reduce((a, v, m) => a + v * z[m], 0); });
  }
  return cur;
}

const cache = {};
export const trackList = () => DEFS.map(({ id, group, name, lesson, real }) => ({ id, group, name, lesson, real }));

export function getTrack(id) {
  if (cache[id]) return cache[id];
  const D = DEFS.find(d => d.id === id);
  let pcs = D.parts.flatMap(p => p.p);
  if (D.closed) pcs = closeLoop(pcs, D.length);
  const g = lay(pcs, 3, D.closed), N = g.N;
  const t = { ...g, id, name: D.name, lesson: D.lesson, real: !!D.real, group: D.group, width: D.width, closed: !!D.closed, v0: D.v0, corners: [] };
  if (D.closed) { // spread the last few centimetres of rounding around the lap
    const turn = Math.sign(g.eh) * 2 * Math.PI, fix = (turn - g.eh) / N;
    let X = 0, Y = 0, H = 0;
    for (let i = 0; i < N; i++) { t.k[i] += fix / g.ds; t.x[i] = X; t.y[i] = Y; t.th[i] = H; const m = H + (t.k[i] * g.ds) / 2; X += Math.cos(m) * g.ds; Y += Math.sin(m) * g.ds; H += t.k[i] * g.ds; }
    for (let i = 0; i < N; i++) { t.x[i] -= (X * i) / N; t.y[i] -= (Y * i) / N; }
  }
  t.nx = t.th.map(h => -Math.sin(h)); t.ny = t.th.map(h => Math.cos(h));
  let at = 0, q = 0;
  for (const part of D.parts) {
    const from = at, dirs = [];
    for (const p of part.p) { at += pcs[q][0]; if (Math.abs(p[1]) > 3) dirs.push(Math.sign(p[1])); q++; }
    if (part.id) t.corners.push({ id: part.id, name: part.name, type: part.type, s0: from, s1: at, dir: dirs[0], lastDir: dirs[dirs.length - 1], deg: Math.round(part.p.reduce((a, p) => a + Math.abs(p[1]), 0)) });
  }
  return (cache[id] = t);
}

/** Nearest station to a point, searching near a known one. Returns {s, n, i}. */
export function locate(t, px, py, hint = -1) {
  let best = 1e18, bi = 0;
  const test = i => { const dx = px - t.x[i], dy = py - t.y[i], d = dx * dx + dy * dy; if (d < best) { best = d; bi = i; } };
  if (hint < 0) for (let i = 0; i < t.N; i++) test(i);
  else for (let j = -12; j <= 25; j++) { const i = hint + j; if (t.closed) test((i + t.N) % t.N); else if (i >= 0 && i < t.N) test(i); }
  const dx = px - t.x[bi], dy = py - t.y[bi];
  const n = dx * t.nx[bi] + dy * t.ny[bi];
  // Off-centre in a bend, a metre driven is not a metre of centreline.
  const along = (dx * Math.cos(t.th[bi]) + dy * Math.sin(t.th[bi])) / Math.max(0.4, 1 - n * t.k[bi]);
  return { i: bi, s: bi * t.ds + along, n, h: t.th[bi] + t.k[bi] * along };
}
