// Turns a drive (or a drawn plan) into corner-by-corner coaching.
//
// Everything is compared station by station with the solved ideal, so the time
// lost in each part of a corner is measured rather than guessed.
import { G, NV, VSTEP, SLIP_PEAK, slipFor, drag, downforce, driveForce } from './car.js?v=7f4a54f8';
import { profile, evaluate, usable } from './solver.js?v=7f4a54f8';
import { LIMIT, PAST } from './sim.js?v=7f4a54f8';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const MPH = 2.23694;
export const units = { metric: false };
export const spd = v => Math.round(units.metric ? v * 3.6 : v * MPH);
export const spdUnit = () => (units.metric ? 'km/h' : 'mph');

/** Pedal positions the ideal car would need. */
export function idealPedals(track, car, line) {
  const N = track.N, thr = new Float64Array(N), brk = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const j = track.closed ? (i + 1) % N : Math.min(i + 1, N - 1), k = j === i ? i - 1 : i, v = line.v[k];
    const F = car.mass * (line.v[j] ** 2 - v * v) / (2 * (j === i ? track.ds : line.d[k] || track.ds)) + drag(car, v);
    if (F > 0) thr[i] = clamp((F / driveForce(car, v)) * 1.04, 0, 1); else if (F < -car.mass * 0.4) brk[i] = clamp(-F / car.fBrakeMax, 0, 1);
  }
  return { thr, brk };
}

/** Split a lap into one section per corner; each ends where the next begins. */
export function sections(track, line) {
  const N = track.N, ds = track.ds, C = track.corners;
  const starts = C.map((c, k) => {
    const a = Math.round(c.s0 / ds), b = Math.round(c.s1 / ds), floor = k ? Math.round((C[k - 1].s0 + C[k - 1].s1) / 2 / ds) : 0; // braking can start before the last corner ends
    let m = a; for (let i = Math.max(floor, a - 15); i <= b; i++) if (line.v[i % N] < line.v[m % N]) m = i;
    // Walk back to where the slowing begins, stepping over small ripples in speed.
    const back = i => { while (i > floor && (line.v[i - 1] >= line.v[i] - 1e-3 || [3, 6].some(d => line.v[Math.max(floor, i - d)] > line.v[i] + 0.02))) i--; return i; };
    const p = Math.min(back(m), back(a));
    return Math.max(floor, Math.min(p, a) - Math.round(35 / ds));
  });
  return C.map((c, k) => {
    const last = k === C.length - 1, start = starts[k]; // the clock starts about 35 m before the brakes
    const a = Math.round(c.s0 / ds), b = Math.round(c.s1 / ds);
    const end = last ? (track.closed ? N + starts[0] : N - 2) : starts[k + 1];
    return { k, corner: c, a, b, start, end, lapStart: k ? start : 0, lapEnd: last ? (track.closed ? N : N - 2) : starts[k + 1], drillEnd: Math.min(end, b + Math.round(220 / ds)), next: last ? (track.closed ? C[0] : null) : C[k + 1] };
  });
}

/** What the road does after this corner, in words. */
export function whatsNext(track, sec) {
  const c = sec.corner, n = sec.next;
  if (!n) return { gap: null, linked: false, text: `Then a straight of about ${Math.round((track.N - sec.b) * track.ds / 10) * 10} m. Exit speed is carried all the way down it.` };
  const gap = (n.s0 - c.s1 + track.L) % track.L, side = n.dir > 0 ? 'left' : 'right', opp = n.dir > 0 ? 'right' : 'left';
  const linked = gap < 90;
  const same = n.dir === c.lastDir;
  const text = linked
    ? `Then ${n.id} (${n.name}, ${side}) only ${Math.round(gap)} m later. You want to be on the ${opp} side for it${same ? '.' : ', so do not run wide here.'}`
    : `Then ${Math.round(gap / 10) * 10} m to ${n.id} (${n.name}, ${side}). ${gap > 180 ? 'That is a long run, so exit speed matters more than entry speed.' : 'Let the car run out, then move to the ' + opp + ' side.'}`;
  return { gap, linked, text };
}

/** Resample a recorded run onto stations i0..i1 (unwrapped). Returns null if not covered. */
export function resample(run, track, i0, i1) {
  const S = run.samples, ds = track.ds, n = i1 - i0 + 1;
  if (n < 5 || !S.length || S[0].s > i0 * ds + ds || S[S.length - 1].s < i1 * ds - ds) return null;
  const keys = ['t', 'n', 'x', 'y', 'v', 'thr', 'brk', 'steer', 'slipF', 'slipR', 'cut', 'gF', 'gR', 'off', 'lock', 'spin', 'w0', 'w1', 'w2', 'w3'];
  const o = { i0, i1, len: n }; for (const k of keys) o[k] = new Float64Array(n);
  let q = 1;
  for (let i = 0; i < n; i++) {
    const s = (i0 + i) * ds;
    while (q < S.length - 1 && S[q].s < s) q++;
    const a = S[q - 1], b = S[q], f = clamp((s - a.s) / Math.max(b.s - a.s, 1e-6), 0, 1);
    for (const k of keys) o[k][i] = a[k] * (1 - f) + b[k] * f;
  }
  return o;
}

/** Share of the corner, turn-in to exit, spent below, at and past the tyres' limit. */
export function gripShare(r) {
  const c = r.ch, a = Math.max(0, r.you.turn), b = Math.min(c.len - 1, r.sec.b - c.i0), o = { under: 0, at: 0, past: 0, T: 0 };
  for (let i = a; i < b; i++) { const g = Math.max(c.gF[i], c.gR[i]), dt = c.t[i + 1] - c.t[i]; o[g > PAST ? 'past' : g >= LIMIT ? 'at' : 'under'] += dt; o.T += dt; }
  return o.T > 0.2 ? o : null;
}

export function idealChannels(track, car, line, ped, i0, i1) {
  const N = track.N, n = i1 - i0 + 1, o = { i0, i1, len: n };
  for (const k of ['t', 'n', 'x', 'y', 'v', 'thr', 'brk']) o[k] = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = i0 + i, w = track.closed ? ((j % N) + N) % N : clamp(j, 0, N - 1), lap = Math.floor(j / N);
    o.t[i] = line.t[w] + (track.closed ? lap * line.T : 0); o.n[i] = line.n[w]; o.x[i] = line.x[w]; o.y[i] = line.y[w]; o.v[i] = line.v[w]; o.thr[i] = ped.thr[w]; o.brk[i] = ped.brk[w];
  }
  return o;
}

const smooth = (a, r) => { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { let s = 0, w = 0; for (let j = -r; j <= r; j++) { const q = i + j; if (q < 0 || q >= a.length) continue; const g = Math.exp(-(j * j) / (r * r * 0.5)); s += g * a[q]; w += g; } o[i] = s / w; } return o; };
function curvature(ch) {
  const x = smooth(ch.x, 3), y = smooth(ch.y, 3), n = x.length, k = new Float64Array(n);
  for (let i = 2; i < n - 2; i++) {
    const ax = x[i] - x[i - 2], ay = y[i] - y[i - 2], bx = x[i + 2] - x[i], by = y[i + 2] - y[i];
    k[i] = (2 * (ax * by - ay * bx)) / (Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(ax + bx, ay + by) + 1e-9);
  }
  return k;
}

/** Key points of one corner: brake, turn-in, apex, slowest point, throttle, exit. */
export function features(track, ch, sec, lim) {
  const { corner: c } = sec, ds = track.ds, at = i => clamp(i - ch.i0, 0, ch.len - 1);
  const a = at(sec.a), b = at(sec.b), k = curvature(ch), chic = c.type === 'chicane', dbl = c.type === 'double';
  const dir = chic ? c.lastDir : c.dir;
  const lo = chic ? Math.round(b - (b - a) * 0.38) : dbl ? Math.round((a + b) / 2) : a - 3, hi = Math.min(ch.len - 1, b + 5);
  let mx = -99; for (let i = Math.max(0, lo); i <= hi; i++) mx = Math.max(mx, dir * ch.n[i]);
  let p0 = -1, p1 = -1; for (let i = Math.max(0, lo); i <= hi; i++) if (dir * ch.n[i] > mx - 0.25) { if (p0 < 0) p0 = i; p1 = i; }
  const apex = (p0 + p1) / 2, ai = Math.round(apex);
  let iv = Math.max(0, a - 6); for (let i = iv; i <= Math.min(b + 8, ch.len - 1); i++) if (ch.v[i] < ch.v[iv] - 1e-3) iv = i;
  let km = 0; const d0 = c.dir; for (let i = Math.max(0, a - 12); i <= Math.min(b, ai + 2); i++) km = Math.max(km, d0 * k[i]);
  let turn = Math.max(0, a - 16); while (turn < ai && d0 * k[turn] < 0.35 * km) turn++;
  let bon = -1, bend = -1, peak = 0;
  for (let i = 0; i <= Math.min(ai + 3, ch.len - 1); i++) { if (ch.brk[i] > 0.12) { if (bon < 0) bon = i; bend = i; } peak = Math.max(peak, ch.brk[i]); }
  let ton = Math.max(0, iv - 2); while (ton < ch.len - 1 && ch.thr[ton] < 0.12) ton++;
  let full = Math.max(ton, chic ? lo : a); while (full < ch.len - 1 && ch.thr[full] < 0.88) full++;
  let out = -99, oi = ai; for (let i = ai; i <= Math.min(ch.len - 1, b + Math.round(45 / ds)); i++) if (-dir * ch.n[i] > out) { out = -dir * ch.n[i]; oi = i; }
  let coast = 0; for (let i = 0; i < Math.min(ch.len - 1, b); i++) if (ch.thr[i] < 0.06 && ch.brk[i] < 0.06) coast += ch.t[i + 1] - ch.t[i];
  const xe = Math.min(ch.len - 1, b + Math.round(12 / ds)), S = i => (ch.i0 + i) * ds;
  return { dir, turn, turnS: S(turn), turnN: ch.n[turn], apex, apexS: S(apex), apexGap: lim - mx, vmin: ch.v[iv], vminS: S(iv), iv,
    brakeS: bon < 0 ? null : S(bon), brakeEndS: bend < 0 ? null : S(bend), peak, thrS: S(ton), ton, fullS: S(full), full, exitGap: lim - out, exitS: S(oi), vexit: ch.v[xe], vend: ch.v[ch.len - 1], coast };
}

const SHEETS = { 1: 'Braking points', 2: 'The racing line', 3: 'Trail braking', 6: 'Throttle control', 7: 'Where to look', 8: 'Understeer & oversteer', 9: 'Weight transfer', 12: 'The perfect corner' };
const m = v => `${Math.round(Math.abs(v))} m`, pc = v => `${Math.round(v * 100)}%`;

/** Steering and tyre loads the best lap has at every station, in the same units as the sim. */
export function idealState(track, car, env, line) {
  const N = track.N, w = i => (track.closed ? (i + N) % N : clamp(i, 0, N - 1)), fz = [0, 1, 2, 3].map(() => new Float64Array(N)), steer = new Float64Array(N);
  let ax = new Float64Array(N); for (let i = 0; i < N; i++) { const j = w(i + 1), k = j === i ? i - 1 : i; ax[i] = j === i ? ax[i - 1] : (line.v[j] ** 2 - line.v[k] ** 2) / (2 * line.d[k]); } ax = smooth(ax, 2);
  for (let i = 0; i < N; i++) {
    const v = line.v[i], ay = v * v * line.k[i], W = car.mass * G, df = downforce(car, v), dl = (car.mass * ax[i] * car.h) / car.wb, lf = clamp((2 * ay * car.h) / (G * car.tw), -1, 1);
    const f = W * car.wf + df * 0.45 - dl, b = W * (1 - car.wf) + df * 0.55 + dl, q = v / VSTEP, a = Math.min(NV - 2, q | 0), top = env.ayMax[a] + (env.ayMax[a + 1] - env.ayMax[a]) * Math.min(1, q - a);
    fz[0][i] = f / 2 * (1 - lf); fz[1][i] = f / 2 * (1 + lf); fz[2][i] = b / 2 * (1 - lf); fz[3][i] = b / 2 * (1 + lf);
    steer[i] = Math.sign(ay) * slipFor(Math.min(1, Math.abs(ay) / top)) / (SLIP_PEAK * 1.2);
  }
  return { fz, steer };
}

/** Share of the car's weight on the front tyres along the ideal line. */
function idealFront(car, I) {
  const f = new Float64Array(I.len);
  for (let i = 0; i < I.len; i++) {
    const a = Math.max(0, i - 1), b = Math.min(I.len - 1, i + 1), ax = (I.v[b] - I.v[a]) / Math.max(I.t[b] - I.t[a], 1e-6), W = car.mass * G, df = downforce(car, I.v[i]);
    f[i] = (W * car.wf + 0.45 * df - (car.mass * ax * car.h) / car.wb) / (W + df);
  }
  return smooth(f, 2);
}

/** Where the weight sat at the moments that matter, for you and the best lap. */
export function weightPoints(r) {
  const { ch, I, you, best } = r, N = ch.len, at = (c, s) => clamp(Math.round(s / r.ds) - c.i0, 0, N - 1);
  const hard = (c, f) => { if (f.brakeS == null) return null; let p = at(c, f.brakeS); for (let i = p; i <= at(c, f.turnS); i++) if (c.brk[i] > c.brk[p] + 0.02) p = i; return Math.min(N - 1, p + 3); };
  const pts = [['Braking', hard(ch, you), hard(I, best)], ['Turn-in', at(ch, you.turnS), at(I, best.turnS)], ['Apex', at(ch, you.apexS), at(I, best.apexS)], ['Exit', at(ch, r.sec.b * r.ds), at(I, r.sec.b * r.ds)]];
  return pts.filter(p => p[1] != null).map(([name, i, j]) => ({ name, i, fz: [ch.w0[i], ch.w1[i], ch.w2[i], ch.w3[i]], you: ch.front[i], best: j == null ? null : I.front[j] }));
}

/** Compare driver (or plan) channels with the ideal over one section. */
export function analyse({ track, car, env, line, ped, sec, ch, plan = false }) {
  const lim = usable(track, car), N = ch.len, I = idealChannels(track, car, line, ped, ch.i0, ch.i1);
  const you = features(track, ch, sec, lim), best = features(track, I, sec, lim);
  if (!plan) { I.front = idealFront(car, I); ch.front = new Float64Array(N); for (let i = 0; i < N; i++) ch.front[i] = (ch.w0[i] + ch.w1[i]) / Math.max(1, ch.w0[i] + ch.w1[i] + ch.w2[i] + ch.w3[i]); }
  const delta = new Float64Array(N); for (let i = 0; i < N; i++) delta[i] = (ch.t[i] - ch.t[0]) - (I.t[i] - I.t[0]);
  const d = i => delta[clamp(Math.round(i), 0, N - 1)];
  const pIn = d(best.turn), pMid = d(best.apex) - d(best.turn), pOut = d(N - 1) - d(best.apex);

  // The straight after the section: what does the exit speed do further along?
  let carry = 0;
  if (sec.end > ch.i1 + 2) {
    const J = idealChannels(track, car, line, ped, ch.i1, sec.end);
    const run = v0 => profile(J.x, J.y, env, { closed: false, v0 }).T;
    carry = Math.max(0, run(ch.v[N - 1]) - run(I.v[N - 1]));
  }
  const total = delta[N - 1] + carry;

  // Your line, driven perfectly. The gap to ideal is the line's fault; the rest is driving.
  let lineLoss = total;
  if (!plan) {
    const T = (c, v0) => profile(smooth(c.x, 4), smooth(c.y, 4), env, { closed: false, v0 }).T;
    const v0 = Math.max(ch.v[0], I.v[0]);
    lineLoss = clamp(T(ch, v0) - T(I, v0), 0, Math.max(total, 0) + 9);
  }
  lineLoss = Math.min(lineLoss, Math.max(total, 0));
  const driveLoss = Math.max(0, total - lineLoss);

  const F = [], add = (key, score, title, detail, fix, sheet) => { if (score > 0.012) F.push({ key, score, title, detail, fix, sheet, sheetName: SHEETS[sheet] }); };
  const dA = you.apexS - best.apexS, dT = you.turnS - best.turnS, exit = Math.max(0, pOut + carry), mid = Math.max(0, pMid), inn = Math.max(0, pIn);
  const chic = sec.corner.type === 'chicane', any = Math.max(total, 0);
  const isPt = !chic;

  if (!plan) {
    let offT = 0; for (let i = 0; i < N - 1; i++) if (ch.off[i] >= 1.5) offT += ch.t[i + 1] - ch.t[i];
    if (offT > 0.1) add('off', any * 2 + 1, 'You left the track', `Two or more wheels were on the grass for ${offT.toFixed(1)} s.`, you.vmin > best.vmin + 1 ? 'You carried more speed than the corner allows. Brake one car length earlier and get the exit clean first.' : 'Take one step back: a slower entry that keeps you on the road, then build up again.', 1);
  }
  if (isPt && dA < -7) add('early', (exit + mid) * 1.25 + 0.01, 'Early apex', `You were closest to the inside ${m(dA)} before the best apex${you.exitGap < 0.3 ? ', and that pushed you to the edge on exit' : ''}.`, dT < -4 ? `Turn in about ${m(dT)} later. Look at the apex before you move the wheel.` : 'Turn in a little later and with more steering at first, so the car is pointing at the exit by the apex.', 2);
  if (isPt && dA > 10) add('late', (exit * 0.5 + mid) * 1.1, 'Apex too late', `You were closest to the inside ${m(dA)} after the best apex, so you drove extra distance around the outside.`, 'Turn in a touch earlier and let the car run to the inside sooner.', 2);
  if (you.apexGap - best.apexGap > 1.1) add('miss', (mid + exit * 0.7) * (0.6 + (you.apexGap - best.apexGap) * 0.25), 'Missed the apex', `You left ${(you.apexGap - best.apexGap).toFixed(1)} m of road unused on the inside.`, !plan && you.vmin > best.vmin + 0.8 ? 'Too much speed on entry stopped the car turning. Brake slightly earlier, then aim for the kerb.' : 'Pick the kerb out with your eyes before you turn, and drive right to it.', 7);
  const outside = -you.dir * 0 - sec.corner.dir;
  const entryGap = (outside * I.n[best.turn]) - (outside * ch.n[best.turn]);
  if (entryGap > 1.2) add('entry', (mid + exit * 0.5 + inn * 0.3), 'Not using the road on entry', `You were ${entryGap.toFixed(1)} m further from the outside edge than the best line when it was time to turn.`, `Be out to the ${sec.corner.dir > 0 ? 'right' : 'left'} before you brake. A wider start makes a bigger arc.`, 2);
  const exitDiff = you.exitGap - best.exitGap;
  if (exitDiff > 1.3) add('exitw', exit * 0.75, 'Road left over on exit', `You stayed ${exitDiff.toFixed(1)} m further from the outside edge than the best line on the way out.`, 'Unwind the steering earlier and let the car drift out as you add power. If it will not go there, you can carry more speed.', 2);
  if (exitDiff < -1.6 && sec.next && whatsNext(track, sec).linked) add('place', exit + 0.03, 'Out of place for the next corner', `You ran ${m(exitDiff)} wider than the best line, which puts you on the wrong side for ${sec.next.id}.`, `Hold a tighter exit here. Losing a little now is worth it for ${sec.next.id}.`, 2);
  // How far into the corner the brake is still on (negative: released before turning).
  const trailOf = f => (f.brakeEndS == null ? null : f.brakeEndS - f.turnS), trB = trailOf(best), trY = trailOf(you);
  const noTrail = !plan && trB > 6 && trY != null && trY < trB * 0.35 && trY < trB - 7;
  if (!plan) {
    const hasB = best.brakeS != null;
    if (hasB && you.brakeS != null) {
      const dB = you.brakeS - best.brakeS;
      // Doing all the braking in a straight line forces an early brake point, so name the cause first.
      if (dB < -9) add('bearly', inn * (noTrail ? 0.7 : 1.1), 'Braked early', `You were on the brake ${m(dB)} before the best point.`, noTrail ? 'Braking into the corner is what lets you brake later. Fix the release first, then move your marker.' : 'Move your marker about 5 m later and keep everything else the same.', 1);
      if (dB > 5 && (mid + exit > inn)) add('blate', (mid + exit) * 0.9, 'Braked too late', `You braked ${m(dB)} after the best point. The time you won there cost more later in the corner.`, 'Go back one car length. A clean exit is worth more than a late brake.', 1);
      if (you.peak < best.peak * 0.72) add('soft', inn * 0.95, 'Soft on the brake', `Your peak was ${pc(you.peak)}, and this stop needs about ${pc(best.peak)}.`, 'Squeeze to full pressure quickly while the car is straight, then ease off as you slow.', 1);
      if (noTrail) add('trail', (mid + inn) * 1.15, 'No trail braking', `You were off the brake ${trY < 0 ? m(trY) + ' before turning in' : m(trY) + ' after turning in'}. The best lap still has some brake on for ${m(trB)} into the corner.`, 'Trade brake for steering: as one goes up, the other comes down. Keep weight on the front to help it turn.', 3);
    } else if (!hasB && you.brakeS != null && you.peak > 0.15) add('nobrake', inn + mid, 'This one needs no brakes', 'The best lap stays on or near the throttle all the way in.', 'Try a small lift instead. Then try none.', 1);
    if (you.coast - best.coast > 0.25) add('coast', Math.min(you.coast - best.coast, any) * (noTrail ? 0.4 : 0.6), 'Coasting', `${you.coast.toFixed(1)} s with neither pedal pressed.`, 'You should be braking or on the throttle. Brake later, or pick the throttle up sooner.', 12);
    if (you.vmin < best.vmin - 1.3) add('slow', (mid + inn * 0.4 + (you.fullS - best.fullS > 12 ? 0 : exit * 0.6)) * 0.85, 'Slowed down too much', `Your slowest speed was ${spd(you.vmin)} ${spdUnit()}. This line allows about ${spd(best.vmin)}.`, 'Ease off the brake a little sooner and trust the grip.', 3);
    if (you.vmin > best.vmin + 1.3 && exit > 0.04) add('fast', exit * 0.95, 'Too much speed in the middle', `You were ${spd(you.vmin) - spd(best.vmin)} ${spdUnit()} faster than ideal at the slowest point, and paid for it on the way out.`, 'Slow in, fast out. Give up a little here to be on the power earlier.', 12);
    const dF = you.fullS - best.fullS, dO = you.thrS - best.thrS;
    if (dF > 12) add('throttle', exit * 1.0, 'Late to full throttle', `You were flat out ${m(dF)} after the best lap${dO > 10 ? `, and first touched the throttle ${m(dO)} later` : ''}.`, dA < -7 ? 'The early apex is why: you had to wait for the car to finish turning. Fix the apex first.' : 'Get the car pointed at the exit, then squeeze on in one movement as you straighten the wheel.', 6);
    // Counted over the driven traces
    let stabs = 0, up = 0, dn = 0, usE = 0, usM = 0, osE = 0, osX = 0, lk = 0, sp = 0, cut = 0, saw = 0, lastS = 0, dirS = 0;
    let hiT = 0;
    for (let i = 0; i < N - 1; i++) {
      const dt = ch.t[i + 1] - ch.t[i];
      if (i >= you.ton && i < Math.min(N, sec.b - ch.i0 + 25)) { hiT = Math.max(hiT, ch.thr[i]); if (hiT > 0.35 && ch.thr[i] < hiT - 0.3) { stabs++; hiT = 0; } }
      const us = ch.slipF[i] > 1.12 && ch.slipF[i] > ch.slipR[i] + 0.1, os = ch.slipR[i] > 1.2 && ch.slipR[i] > ch.slipF[i];
      if (ch.v[i] > 6) { if (us) { if (ch.brk[i] > 0.15) usE += dt; else if (ch.thr[i] > 0.4) usM += dt; else usM += dt; } if (os) { if (ch.brk[i] > 0.1 || i < you.iv) osE += dt; else osX += dt; } }
      if (ch.lock[i] > 0.5) lk += dt; if (ch.spin[i] > 0.5) sp += dt;
      if (ch.thr[i] > 0.5 && ch.cut[i] > 0.12 && Math.abs(ch.steer[i]) > 0.35) cut += dt;
      if (i >= you.turn && i < Math.min(N, sec.b - ch.i0)) { const e = ch.steer[i] - lastS; if (Math.abs(e) > 0.3) { if (Math.sign(e) !== dirS && dirS) saw++; dirS = Math.sign(e); lastS = ch.steer[i]; } } else lastS = ch.steer[i];
    }
    if (stabs >= 1) add('stab', exit * 0.8 + 0.01 * stabs, 'Lifted after picking up the throttle', `You came off the throttle ${stabs === 1 ? 'once' : stabs + ' times'} on the way out.`, 'You went too early. Wait a moment longer, then press once and only add.', 6);
    if (usE > 0.25) add('usEntry', (mid + inn) * 0.8 + 0.015, 'Front slid on entry (understeer)', `The front tyres were past their limit for ${usE.toFixed(1)} s while you were braking.`, 'Do the heavy braking before you turn, and ease off as the steering goes in.', 8);
    if (usM > 0.35) add('usMid', (mid + exit * 0.5) * 0.7 + 0.01, 'Too much steering (understeer)', `The front tyres were past their limit for ${usM.toFixed(1)} s. Extra lock only scrubs off speed.`, 'Unwind the wheel slightly. If you still need more steering, you need less throttle or a slower entry.', 8);
    if (osE > 0.15) add('osEntry', mid + inn + 0.02, 'Rear slid on entry (oversteer)', `The rear stepped out for ${osE.toFixed(1)} s with weight still on the nose.`, 'Finish the hard braking before turning in, and release it smoothly.', 9);
    if (osX > 0.15) add('osExit', exit + 0.02, 'Rear slid on the power (oversteer)', `The rear tyres were past their limit for ${osX.toFixed(1)} s on exit.`, 'Squeeze the throttle and add only as you straighten the wheel.', 6);
    if (lk > 0.12) add('lock', inn + mid + 0.02, 'Locked the wheels', `Locked for ${lk.toFixed(1)} s. A locked tyre cannot steer.`, 'Ease the pressure as the car slows: less speed needs less brake.', 1);
    if (sp > 0.15) add('spin', exit + 0.02, 'Wheelspin', `The driven wheels spun for ${sp.toFixed(1)} s.`, 'Ask for less throttle until the wheel is nearly straight.', 6);
    if (cut > 0.45) add('cut', exit * 0.3 + 0.01, 'Asking for more than the tyres have', `For ${cut.toFixed(1)} s you wanted power and steering the tyres could not give together. The driving aids held it back.`, 'Feed the throttle in as you unwind the wheel.', 6);
    if (saw >= 3) add('saw', (mid + exit * 0.4) * 0.6 + 0.01, 'Sawing at the wheel', `${saw} steering corrections through the corner.`, 'One smooth input. Look at the exit, not just ahead of the car.', 9);
  }
  F.sort((p, q) => q.score - p.score);

  const good = [];
  if (!plan && best.brakeS != null && you.brakeS != null && Math.abs(you.brakeS - best.brakeS) <= 6) good.push('Braking point');
  if (!plan && trB > 6 && trY != null && trY >= trB * 0.6 && trY <= trB + 15) good.push('Trail braking');
  if (Math.abs(dA) <= 6 && you.apexGap - best.apexGap < 0.7) good.push('Apex');
  if (Math.abs(you.vmin - best.vmin) <= 1) good.push('Minimum speed');
  if (!plan && you.fullS - best.fullS <= 8) good.push('Full throttle');
  if (Math.abs(exitDiff) < 0.8) good.push('Exit width');
  const span = I.t[N - 1] - I.t[0], rel = total / Math.max(span, 1);
  const grade = F[0]?.key === 'off' ? 3 : rel < 0.018 ? 0 : rel < 0.045 ? 1 : rel < 0.09 ? 2 : 3;
  return { ds: track.ds, sec, you, best, delta, total, carry, phases: { entry: pIn, mid: pMid, exit: pOut + carry }, lineLoss, driveLoss, findings: F, good, grade, ch, I, clean: F[0]?.key !== 'off', time: ch.t[N - 1] - ch.t[0] };
}

export const GRADES = ['On the limit', 'Strong', 'Getting there', 'Time to find'];

/** Rows for the you-versus-best table. */
export function table(r) {
  const { you: y, best: b } = r, at = (a, c, unit = 'm') => { const d = Math.round(a - c); return Math.abs(d) < 1 ? 'spot on' : `${Math.abs(d)} ${unit} ${d < 0 ? 'early' : 'late'}`; };
  const S = v => `${spd(v)}`, diff = (a, c) => { const d = spd(a) - spd(c); return d === 0 ? 'same' : `${d > 0 ? '+' : '−'}${Math.abs(d)}`; };
  const trail = f => (f.brakeEndS == null ? 'none' : `${Math.max(0, Math.round(f.brakeEndS - f.turnS))} m`);
  const gap = v => `${Math.max(0, v).toFixed(1)} m`;
  return [
    ['Brake point', y.brakeS == null ? 'none' : '', b.brakeS == null ? 'none' : '', y.brakeS != null && b.brakeS != null ? at(y.brakeS, b.brakeS) : '–'],
    ['Peak brake', pc(y.peak), pc(b.peak), ''],
    ['Brake still on after turn-in', trail(y), trail(b), ''],
    ['Turn-in', '', '', at(y.turnS, b.turnS)],
    ['Apex', '', '', at(y.apexS, b.apexS)],
    ['Gap to inside at apex', gap(y.apexGap), gap(b.apexGap), ''],
    [`Slowest speed (${spdUnit()})`, S(y.vmin), S(b.vmin), diff(y.vmin, b.vmin)],
    ['Slowest point', '', '', at(y.vminS, b.vminS)],
    ['First throttle', '', '', at(y.thrS, b.thrS)],
    ['Full throttle', '', '', at(y.fullS, b.fullS)],
    [`Exit speed (${spdUnit()})`, S(y.vexit), S(b.vexit), diff(y.vexit, b.vexit)],
    ['Road left on exit', gap(y.exitGap), gap(b.exitGap), ''],
  ];
}

// ---- Planning: a line drawn by hand through one section
export function planHandles(track, sec) {
  const { a, b, start } = sec, L = b - a, dbl = ['double', 'chicane', 'tightening', 'opening'].includes(sec.corner.type);
  const pts = dbl ? [start + (a - start) * 0.5, a - 3, a + L * 0.2, a + L * 0.4, a + L * 0.6, a + L * 0.8, b + 2, b + 14] : [start + (a - start) * 0.5, a - 3, a + L * 0.25, a + L * 0.5, a + L * 0.75, b + 2, b + 14];
  return pts.map(i => ({ i: Math.round(i), n: 0 }));
}

export function planOffsets(track, line, handles, lim) {
  const H = [...handles].sort((p, q) => p.i - q.i), N = track.N, n = Float64Array.from(line.n), get = i => line.n[track.closed ? ((i % N) + N) % N : clamp(i, 0, N - 1)];
  const lead = 22, X = [H[0].i - lead, ...H.map(h => h.i), H[H.length - 1].i + lead], Y = [get(X[0]), ...H.map(h => h.n), get(X[X.length - 1])];
  const D = X.slice(1).map((x, i) => (Y[i + 1] - Y[i]) / Math.max(1, x - X[i])), M = X.map((_, i) => (i === 0 || i === X.length - 1 ? 0 : D[i - 1] * D[i] <= 0 ? 0 : (2 * D[i - 1] * D[i]) / (D[i - 1] + D[i])));
  const seg = new Float64Array(X[X.length - 1] - X[0] + 1);
  for (let q = 0, i = X[0]; i <= X[X.length - 1]; i++) {
    while (q < X.length - 2 && i > X[q + 1]) q++;
    const h = Math.max(1, X[q + 1] - X[q]), t = (i - X[q]) / h, t2 = t * t, t3 = t2 * t;
    seg[i - X[0]] = Y[q] * (2 * t3 - 3 * t2 + 1) + h * M[q] * (t3 - 2 * t2 + t) + Y[q + 1] * (3 * t2 - 2 * t3) + h * M[q + 1] * (t3 - t2);
  }
  const sm = smooth(seg, 5);
  for (let j = 0; j < sm.length; j++) { const i = X[0] + j, w = track.closed ? ((i % N) + N) % N : i; if (w >= 0 && w < N) { const e = Math.min(1, j / 6, (sm.length - 1 - j) / 6); n[w] = clamp(sm[j] * e + n[w] * (1 - e), -lim, lim); } }
  return n;
}

/** Score a drawn plan as if it were driven perfectly. */
export function scorePlan({ track, car, env, line, ped, sec, handles, given }) {
  const mine = given || evaluate(track, env, planOffsets(track, line, handles, usable(track, car))), p2 = idealPedals(track, car, mine);
  const ch = idealChannels(track, car, mine, p2, sec.start, sec.end);
  const r = analyse({ track, car, env, line, ped, sec, ch, plan: true });
  r.total = mine.T - line.T; r.mine = mine;
  return r;
}
