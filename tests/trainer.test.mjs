import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { CARS, makeCar, envelope, NW } from '../js/car.js';
import { getTrack, trackList } from '../js/tracks.js';
import { solve, evaluate, profile, pathFromOffsets, usable } from '../js/solver.js';
import { makeSim, autopilot, slide, LIMIT, PAST } from '../js/sim.js';
import { viewHeading } from '../js/camera.js';
import { makePlanner, polish, compare, split } from '../js/paths.js';
import { execFileSync } from 'node:child_process';
import * as A from '../js/analysis.js';

const car = makeCar(CARS.roadster), env = envelope(car);
const setup = id => { const track = getTrack(id), line = solve(track, car, env, { iters: 900 }); return { track, car, env, line, ped: A.idealPedals(track, car, line), secs: A.sections(track, line) }; };

/** Drive a line in the real simulation. digital: keys pressed fully on or off, ramped like the app does. */
function drive({ track, car }, line, scale, digital = false, assist = 'full') {
  const S = makeSim(car, track, assist), samples = [], kb = { steer: 0, thr: 0, brk: 0 }; S.place(1, line.n[1], line.v[1], line);
  let lap = 0, last = 0, off = 0;
  const go = (k, to, up, dn) => { kb[k] += Math.max(-dn / 60, Math.min(up / 60, to - kb[k])); };
  while (S.t < 200) {
    let inp = autopilot(S, line, scale);
    if (digital) {
      const key = Math.abs(inp.steer - kb.steer) < 0.07 && Math.abs(inp.steer) > 0.1 ? kb.steer : inp.steer > kb.steer + 0.02 ? 1 : inp.steer < kb.steer - 0.02 ? -1 : 0;
      go('steer', key, 3.4, 3.4); go('thr', inp.thr > kb.thr ? 1 : 0, 4.5, 8); go('brk', inp.brk > kb.brk + 0.03 ? 1 : 0, 6, 3.6); inp = { ...kb };
    }
    for (let q = 0; q < 4; q++) S.step(1 / 240, inp);
    if (S.loc.i < track.N * 0.2 && last > track.N * 0.8) lap++; last = S.loc.i; if (S.off > 1) off++;
    samples.push({ s: S.loc.s + lap * track.L, t: S.t, n: S.loc.n, x: S.x, y: S.y, v: Math.hypot(S.vx, S.vy), thr: S.thr, brk: S.brk, steer: S.steer, slipF: S.slipF, slipR: S.slipR, cut: S.cut, off: S.off, lock: +S.lock, spin: +S.spin, w0: S.fz[0], w1: S.fz[1], w2: S.fz[2], w3: S.fz[3] });
    if (track.closed ? samples.at(-1).s > track.L + 5 : S.loc.i >= track.N - 2) break;
  }
  return { samples, t: S.t, off };
}
const report = (w, run, k = 0) => { const sec = w.secs[k]; return A.analyse({ ...w, sec, ch: A.resample(run, w.track, Math.max(2, sec.start), sec.drillEnd) }); };

test('lap-time gradient matches finite differences', () => {
  const t = getTrack('limerock'), [x, y] = pathFromOffsets(t, t.x.map((_, i) => Math.sin(i / 9) * 2)), o = { closed: true, grad: true, smooth: 60 }, r = profile(x, y, env, o), h = 1e-5;
  for (const i of [20, 150, 333, 600]) { x[i] += h; const a = profile(x, y, env, o).J; x[i] -= 2 * h; const b = profile(x, y, env, o).J; x[i] += h; assert.ok(Math.abs(r.gx[i] - (a - b) / 2 / h) < 2e-4); }
});
test('circuits close and match their published lengths', () => {
  for (const [id, L] of [['limerock', 2372], ['laguna', 3602]]) { const t = getTrack(id); assert.ok(Math.abs(t.L - L) < 2); assert.ok(Math.hypot(t.x[0] - t.x[t.N - 1], t.y[0] - t.y[t.N - 1]) < 4); }
});
test('flat out on a straight, the sim and the best lap accelerate equally', () => {
  for (const id of Object.keys(CARS)) {
    const c = makeCar(CARS[id]), e = envelope(c), t = getTrack('l-exit'), L = solve(t, c, e, { iters: 900 }), i0 = Math.round(t.corners[0].s1 / t.ds) + 25, S = makeSim(c, t);
    S.place(i0, L.n[i0], L.v[i0], L); assert.equal(S.loc.i, i0); assert.ok(Math.abs(S.loc.n - L.n[i0]) < 1e-6);
    while (S.loc.i < i0 + 130) S.step(1 / 240, { steer: 0, thr: 1, brk: 0 });
    assert.ok(Math.abs(S.vx - L.v[i0 + 130]) < 0.25, `${id} speed`); assert.ok(Math.abs(S.t - (L.t[i0 + 130] - L.t[i0])) < 0.06, `${id} time`);
  }
});
test('ideal line beats centreline and hand-made lines, and stays on the road', () => {
  for (const { id } of trackList()) { const w = setup(id), lim = usable(w.track, car); assert.ok(w.line.T < evaluate(w.track, env, new Float64Array(w.track.N)).T - 0.15, id); assert.ok(w.line.n.every(n => Math.abs(n) <= lim + 1e-6)); }
});
test('the theoretical time is close to drivable in the full simulation', () => {
  for (const id of ['l-hairpin', 'l-next-b', 'laguna']) { const w = setup(id), r = drive(w, w.line, 1); assert.equal(r.off, 0); assert.ok(r.t > w.line.T * 0.985 && r.t < w.line.T * 1.045, `${id} ${r.t} vs ${w.line.T}`); }
});
test('on/off keys can hold a line', () => {
  for (const id of ['l-90', 'l-hairpin', 'limerock']) { const w = setup(id), r = drive(w, w.line, 0.93, true); assert.equal(r.off, 0, id); }
});
test('coaching names the real mistake', () => {
  const w = setup('l-90'), N = w.track.N;
  assert.ok(report(w, drive(w, w.line, 1)).grade <= 1);
  assert.equal(report(w, drive(w, evaluate(w.track, env, w.line.n.map((_, i) => w.line.n[Math.min(N - 1, i + 5)])), 0.98)).findings[0].key, 'early');
  assert.ok(['slow', 'throttle'].includes(report(w, drive(w, w.line, 0.86)).findings[0].key));
  const mid = report(w, drive(w, evaluate(w.track, env, new Float64Array(N)), 0.98)); assert.ok(mid.lineLoss > mid.driveLoss);
});
test('every section starts before the best lap brakes for that corner', () => {
  const P = JSON.parse(readFileSync(new URL('../data/ideal.json', import.meta.url)));
  for (const id of Object.keys(CARS)) for (const { id: tid } of trackList()) {
    const t = getTrack(tid), c = makeCar(CARS[id]), L = evaluate(t, envelope(c), Float64Array.from(P[`${id}/${tid}`], v => v / 1000)), ped = A.idealPedals(t, c, L), S = A.sections(t, L);
    S.forEach((s, k) => { assert.ok(s.end > s.start && (!k || s.start > S[k - 1].start), `${tid} order`); const joined = k && s.start <= Math.round((S[k - 1].corner.s0 + S[k - 1].corner.s1) / 2 / t.ds); // linked corners can brake straight through
      if (!joined) for (let i = s.start; i < Math.min(s.start + 5, s.a); i++) assert.ok(ped.brk[i] < 0.1, `${id} ${tid} ${s.corner.id} already braking at the start (${s.start}, corner ${s.a})`); });
  }
});
test('trail braking is worth time, and coaching notices when it is missing', () => {
  const hatch = makeCar(CARS.hatch), henv = envelope(hatch), track = getTrack('l-trail'), line = solve(track, hatch, henv, { iters: 900 });
  const w = { track, car: hatch, env: henv, line, ped: A.idealPedals(track, hatch, line), secs: A.sections(track, line) }; // same car, but a driver who only brakes in a straight line
  const straight = { ...henv, dec: henv.dec.map((d, i) => { const u = 1 - ((i % NW) / (NW - 1)) ** 2; return u > 0.25 ? Math.min(d, 0.3) : d; }) };
  const none = evaluate(w.track, straight, w.line.n); assert.ok(none.T > w.line.T + 0.4);
  const r = report(w, drive(w, none, 0.99)), g = report(w, drive(w, w.line, 0.99));
  assert.equal(r.findings[0].key, 'trail'); assert.ok(g.good.includes('Trail braking')); assert.ok(r.total > g.total + 0.3);
});
test('weight moves to the front under braking, outside in the turn, and to the rear on power', () => {
  const w = setup('l-90'), r = report(w, drive(w, w.line, 0.98)), P = Object.fromEntries(A.weightPoints(r).map(p => [p.name, p]));
  assert.ok(P.Braking.you > car.wf + 0.1 && P.Exit.you < car.wf);
  assert.ok(P.Apex.fz[1] > 1.5 * P.Apex.fz[0] && P.Apex.fz[3] > 1.5 * P.Apex.fz[2]); // left turn loads the right side
  for (const p of Object.values(P)) assert.ok(Math.abs(p.you - p.best) < 0.08, p.name);
});
test('what comes next changes the line through the same corner', () => {
  const a = setup('l-next-a'), b = setup('l-next-b'), i = a.secs[0].b + 8; // on the way out of the shared first corner
  assert.ok(Math.abs(a.line.n[i] - b.line.n[i]) > 3);
});
test('car changes move the result the expected way', () => {
  const t = getTrack('l-exit'), T = o => { const c = makeCar({ ...CARS.roadster, ...o }); return solve(t, c, envelope(c), { iters: 900 }).T; };
  const base = T({ kw: 250 }); assert.ok(T({ kw: 250, drive: 'FWD' }) > base + 0.1); assert.ok(T({ kw: 350 }) < base); assert.ok(T({ kw: 250, mass: 950 }) < base);
});

test('grip reading: steady at the limit, past it when asked for too much, and the car says why', () => {
  const N = 2001, z = () => new Float64Array(N), t = { N, ds: 2, L: 4000, closed: false, width: 1e5, x: z().map((_, i) => 2 * i), y: z(), th: z(), nx: z(), ny: z().fill(1), k: z() };
  const go = (assist, inp) => { const S = makeSim(makeCar(CARS.roadster), t, assist); S.place(300, 0, 33); for (let i = 0; i < 160; i++) S.step(1 / 240, inp); return S; };
  const calm = go('full', { steer: 0.15, thr: 0, brk: 0 }); assert.ok(calm.ask[0] < LIMIT); assert.equal(slide(calm), null);
  const edge = go('full', { steer: 0.8, thr: 0, brk: 0 }); assert.ok(edge.ask[0] >= LIMIT && edge.ask[0] <= PAST, `edge ${edge.ask[0]}`);
  const lots = go('full', { steer: 1, thr: 0, brk: 0 }); assert.ok(lots.ask[0] > PAST); assert.ok(slide(lots));
  assert.ok(Math.abs(lots.ay) > 9, 'full steering still turns at the limit');
  assert.equal(slide(go('some', { steer: 1, thr: 0, brk: 1 })).fix, 'Ease the brake to turn');
  assert.equal(slide(go('off', { steer: 1, thr: 0, brk: 1 })).key, 'lock');
});

test('file version tags are current', () => { execFileSync(process.execPath, [new URL('../tools/stamp.mjs', import.meta.url).pathname, '--check']); });

test('driving view: turns slowly, does not swing through esses, keeps the road ahead near upright', () => {
  for (const id of ['l-chicane', 'l-esses', 'l-next-b', 'l-hairpin', 'classroom', 'laguna', 'limerock']) {
    const t = getTrack(id), dt = new Float64Array(t.N).fill(t.ds / 16), h = viewHeading(t, dt);
    let rate = 0, off = 0, total = 0;
    for (let i = 1; i < t.N; i++) { const d = Math.abs(h[i] - h[i - 1]); total += d; rate = Math.max(rate, d / dt[i]); off = Math.max(off, Math.abs(h[i] - t.th[i])); }
    assert.ok(rate < 0.6, `${id} turns at ${rate} rad/s`); assert.ok(off < 0.75, `${id} is ${off} rad off the road`);
    if (id === 'l-chicane' || id === 'l-esses') assert.ok(total < 0.25, `${id} swings ${total}`);
  }
});

test('ready-made paths: looking ahead never costs time, and finds the turns that are tied together', () => {
  const P = JSON.parse(readFileSync(new URL('../data/ideal.json', import.meta.url)));
  const go = id => { const t = getTrack(id), c = makeCar(CARS.roadster), e = envelope(c), line = evaluate(t, e, polish(t, Float64Array.from(P[`roadster/${id}`], v => v / 1000))), secs = A.sections(t, line), pl = makePlanner(t, c, e, line, secs); return { t, c, line, secs, pl, at: k => { const R = [0, 1, 2, 3].map(h => pl.turn(k, h)); return { R, ...compare(t, secs[k], line, R) }; } }; };
  const b = go('l-next-b'), x = b.at(0), lim = usable(b.t, b.c) + 1e-6;
  assert.ok(x.one.matters, 'the second corner should change the first'); assert.ok(x.loss[1] > 0.1 && x.loss[2] < 0.03, x.loss.join());
  for (const r of x.R) assert.ok(Math.max(...r.n.map(Math.abs)) <= lim + 0.01, `leaves the road by ${Math.max(...r.n.map(Math.abs)) - lim}`);
  const a = go('l-next-a').at(0); assert.ok(!a.one.matters && a.run.matters, 'a straight, not a turn, shapes this one');
  const lr = go('limerock'), k = lr.secs.findIndex(s => s.corner.id === 'T3'), t3 = lr.at(k); assert.ok(t3.one.matters);
  const cost = split(lr.t, lr.secs, t3.R[1]).map((v, i) => v - split(lr.t, lr.secs, lr.line)[i]);
  assert.ok(cost[k] < 0 && cost[k + 1] > 0.1, 'quicker in T3, slower in T4'); assert.ok(Math.abs(cost.reduce((p, q) => p + q, 0) - (t3.R[1].T - lr.line.T)) < 1e-6);
  const laps = [0, 1].map(h => lr.pl.lap(h).T - lr.line.T); assert.ok(laps[0] > 0.3 && laps[1] < 0.15, laps.join());
});
