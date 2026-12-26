// Drivable car: planar rigid body on four tyres with weight transfer.
import { G, SLIP_PEAK, slipFor, tyreCap, drag, downforce, driveForce } from './car.js?v=a6ea16a3';
import { locate } from './tracks.js?v=a6ea16a3';

/** Lateral force share (0..1) against slip angle: rises, peaks, then falls away. */
function slipCurve(a) {
  const x = Math.abs(a) / SLIP_PEAK, f = x < 1 ? x * (1.5 - 0.5 * x * x) : Math.max(0.78, 1 - 0.12 * (x - 1));
  return Math.sign(a) * f;
}

export const ASSISTS = {
  full: { label: 'Full help', abs: 'smart', tc: 'smart', yaw: 1 },
  some: { label: 'Some help', abs: 'basic', tc: 'basic', yaw: 0.35 },
  off: { label: 'No help', abs: null, tc: null, yaw: 0 },
};

export function makeSim(car, track, assist = 'full') {
  const S = { car, track, assist: ASSISTS[assist], t: 0, x: 0, y: 0, yaw: 0, vx: 0, vy: 0, r: 0, ax: 0, ay: 0, steer: 0, thr: 0, brk: 0, delta: 0,
    fz: [1, 1, 1, 1].map(() => car.fz0), use: [0, 0, 0, 0], ask: [0, 0], slipF: 0, slipR: 0, lock: false, spin: false, cut: 0, off: 0, loc: null };
  /** Put the car at a station (an index along the track, not metres). */
  S.place = (at, n, v, line) => {
    const t = track; let i = Math.round(at); i = t.closed ? ((i % t.N) + t.N) % t.N : Math.max(0, Math.min(t.N - 1, i));
    S.x = t.x[i] + n * t.nx[i]; S.y = t.y[i] + n * t.ny[i];
    S.yaw = t.th[i];
    if (line) { const j = t.closed ? (i + 1) % t.N : Math.min(i + 1, t.N - 1); if (j !== i) S.yaw = Math.atan2(line.y[j] - line.y[i], line.x[j] - line.x[i]); }
    Object.assign(S, { ask: [0, 0], t: 0, vx: v, vy: 0, r: 0, ax: 0, ay: 0, steer: 0, thr: 0, brk: 0, delta: 0, lock: false, spin: false, cut: 0, off: 0 });
    S.loc = locate(t, S.x, S.y, i);
  };
  S.step = (dt, inp) => step(S, dt, inp);
  return S;
}

const grassAt = (S, px, py) => {
  const l = S.loc, dx = px - S.x, dy = py - S.y;
  const n = l.n + dx * -Math.sin(l.h) + dy * Math.cos(l.h);
  return Math.abs(n) > S.track.width / 2 + 0.7;
};

function step(S, dt, inp) {
  const c = S.car, v = Math.hypot(S.vx, S.vy);
  S.steer = inp.steer; S.thr = inp.thr; S.brk = inp.brk;
  // Steering works in front-tyre slip, so full input asks for a little more than
  // the best the front tyres can do, at any speed.
  const flow = v > 2 ? Math.atan2(S.vy + c.a * S.r, Math.max(S.vx, 0.5)) : 0;
  const slow = Math.min(1, v / 8);
  let want = inp.steer * (SLIP_PEAK * 1.2 * slow + 0.5 * (1 - slow)) + flow * slow;
  want = Math.max(-0.6, Math.min(0.6, want));
  S.delta += Math.max(-7 * dt, Math.min(7 * dt, want - S.delta));

  // Weight transfer, lagged a little like real springs and dampers.
  const df = downforce(c, v), W = c.mass * G;
  const dl = (c.mass * S.ax * c.h) / c.wb, zf = Math.max(0, W * c.wf + df * 0.45 - dl), zr = Math.max(0, W * (1 - c.wf) + df * 0.55 + dl);
  const lf = Math.max(-1, Math.min(1, (2 * S.ay * c.h) / (G * c.tw)));
  const target = [zf / 2 * (1 - lf), zf / 2 * (1 + lf), zr / 2 * (1 - lf), zr / 2 * (1 + lf)]; // FL FR RL RR
  const g = Math.min(1, dt / 0.07);
  for (let i = 0; i < 4; i++) S.fz[i] += (target[i] - S.fz[i]) * g;

  const F = S.fz, total = F[0] + F[1] + F[2] + F[3];
  const drive = inp.thr * driveForce(c, v), coast = inp.thr < 0.05 ? c.mass * 0.35 : 0;
  const brake = inp.brk * c.fBrakeMax;
  const ask = [0, 0], axle = [0, 0];
  let fx = 0, fy = 0, mz = 0, used = 0, avail = 0;
  S.lock = false; S.spin = false; S.off = 0; S.cut = 0;
  const cy = Math.cos(S.yaw), sy = Math.sin(S.yaw);
  for (let i = 0; i < 4; i++) {
    const front = i < 2, px = front ? c.a : -c.b, py = (i % 2 ? -1 : 1) * c.tw / 2;
    const ux = S.vx - S.r * py, uy = S.vy + S.r * px, d = front ? S.delta : 0;
    let cap = tyreCap(c, F[i]) * (front ? 1 : c.rear);
    const wx = S.x + px * cy - py * sy, wy = S.y + px * sy + py * cy;
    if (grassAt(S, wx, wy)) { cap *= 0.45; S.off++; }
    const al = v > 1 ? d - Math.atan2(uy, Math.max(Math.abs(ux), 1)) : d * v;
    const over = Math.abs(al) / SLIP_PEAK, turn = over < 1 ? Math.abs(slipCurve(al)) : over;
    let lat = slipCurve(al), share = front ? c.split / 2 : (1 - c.split) / 2;
    let lon = drive * share - (coast * (share)) - brake * (F[i] / Math.max(total, 1));
    let q = lon / Math.max(cap, 1); // fraction of grip asked for lengthways
    let push = Math.abs(q);
    if (Math.abs(q) > 0.02) {
      const mode = q < 0 ? S.assist.abs : S.assist.tc, room = Math.sqrt(Math.max(0, 1 - lat * lat));
      const lim = mode === 'smart' ? Math.max(room, q < 0 ? 0.35 : 0.06) * 0.985 : mode === 'basic' ? (q < 0 ? 0.93 : 0.88) : 1;
      if (Math.abs(q) > lim) {
        S.cut = Math.max(S.cut, Math.abs(q) - lim);
        if (mode) { q = Math.sign(q) * lim; push = lim; }
        else { if (q < 0) S.lock = true; else S.spin = true; q = Math.sign(q) * 0.85; lat *= 0.35; }
      }
    }
    lat *= Math.min(1, Math.sqrt(Math.max(0, 1 - q * q)) / Math.max(Math.abs(lat), 1e-3));
    S.use[i] = Math.hypot(q, lat);
    ask[front ? 0 : 1] += Math.hypot(push, turn) * cap; axle[front ? 0 : 1] += cap;
    used += S.use[i] * cap; avail += cap;
    const fl = lat * cap, fo = q * cap, cd = Math.cos(d), sd = Math.sin(d);
    const X = fo * cd - fl * sd, Y = fo * sd + fl * cd;
    fx += X; fy += Y; mz += px * Y - py * X;
    if (front) S.slipF = Math.abs(al) / SLIP_PEAK; else S.slipR = Math.abs(al) / SLIP_PEAK;
  }
  // Grip asked of each axle after the driving aids: 1 is the limit, more is sliding.
  S.ask = [ask[0] / Math.max(axle[0], 1), ask[1] / Math.max(axle[1], 1)];
  fx -= drag(c, v) * Math.sign(S.vx || 1);
  if (S.off >= 2) fx -= c.mass * 1.6 * Math.min(1, v / 5);
  // Yaw damping stands in for stability control and tyre relaxation.
  mz -= S.r * c.iz * (0.6 + 2.2 * S.assist.yaw) * Math.max(0, Math.min(1, S.slipR - 0.7));
  const ax = fx / c.mass, ay = fy / c.mass;
  S.vx += (ax + S.r * S.vy) * dt; S.vy += (ay - S.r * S.vx) * dt; S.r += (mz / c.iz) * dt;
  if (S.vx < 0.3 && inp.thr < 0.05) { S.vx = Math.max(0, S.vx); if (S.vx < 0.3) { S.vx = S.vy = S.r = 0; } }
  if (v < 3) { S.vy *= 0.9; S.r *= 0.97; }
  S.ax += (ax - S.ax) * Math.min(1, dt / 0.05); S.ay += (ay - S.ay) * Math.min(1, dt / 0.05);
  S.x += (S.vx * Math.cos(S.yaw) - S.vy * Math.sin(S.yaw)) * dt;
  S.y += (S.vx * Math.sin(S.yaw) + S.vy * Math.cos(S.yaw)) * dt;
  S.yaw += S.r * dt; S.t += dt; S.grip = used / Math.max(avail, 1);
  S.loc = locate(S.track, S.x, S.y, S.loc.i);
}

export const LIMIT = 0.9, PAST = 1.08; // the limit is a narrow band, not a point
/** What the tyres are doing, and what the driver can do about it. Null while they grip. */
export function slide(S) {
  const [f, r] = S.ask, v = Math.hypot(S.vx, S.vy), aided = S.assist.abs === 'smart';
  if (v < 5) return null;
  if (S.off >= 2) return { key: 'grass', title: 'On the grass', fix: 'Less than half the grip' };
  if (S.lock) return { key: 'lock', title: 'Wheels locked', fix: 'Ease the brake to steer' };
  if (r > PAST && S.slipR > 1.15 && S.slipR > S.slipF) return { key: 'rear', title: 'Rear sliding', fix: S.thr > 0.3 ? 'Ease the throttle' : S.brk > 0.2 ? 'Ease the brake' : 'Straighten the wheel' };
  if (S.spin) return { key: 'spin', title: 'Wheels spinning', fix: 'Ease the throttle' };
  if (f > PAST && Math.abs(S.steer) > 0.3) return { key: 'front', title: 'Front sliding', fix: S.brk > 0.45 && !aided ? 'Ease the brake to turn' : S.thr > 0.4 ? 'Ease the throttle to turn' : 'Too fast to turn tighter' };
  return null;
}

/** Robot driver: follows a solved line at a fraction of its speed. Used by tests and the demo lap. */
export function autopilot(S, line, scale = 0.97) {
  const t = S.track, N = t.N, v = Math.hypot(S.vx, S.vy), wrap = i => (t.closed ? ((i % N) + N) % N : Math.max(1, Math.min(N - 2, i)));
  const i = wrap(S.loc.i), ahead = wrap(i + Math.round(Math.max(4.5, v * 0.33) / t.ds));
  const dx = line.x[ahead] - S.x, dy = line.y[ahead] - S.y, head = S.yaw + Math.atan2(S.vy, Math.max(S.vx, 1));
  let e = Math.atan2(dy, dx) - head; e = Math.atan2(Math.sin(e), Math.cos(e));
  const need = (2 * Math.sin(e) * v * v) / Math.hypot(dx, dy); // pure pursuit
  const lim = S.car.mu * G * 0.95, q = Math.max(-1, Math.min(1, need / lim));
  const a = slipFor(Math.abs(q)) / SLIP_PEAK; // front slip that makes that cornering force
  const steer = Math.max(-1, Math.min(1, Math.sign(q) * Math.min(a, 1) / 1.2 - (S.r - (need / Math.max(v, 3))) * 0.12));
  const j = wrap(i + Math.max(1, Math.round((v * 0.09) / t.ds))), k = wrap(j + 1);
  const vt = line.v[j] * scale, acc = ((line.v[k] ** 2 - line.v[j] ** 2) / (2 * t.ds)) * scale * scale;
  const f = S.car.mass * (acc + (vt - v) * 3) + drag(S.car, v);
  const flat = line.v[k] > line.v[j] && acc + drag(S.car, v) / S.car.mass > (0.93 * driveForce(S.car, v)) / S.car.mass;
  return { steer, thr: f > 0 ? (flat ? 1 : Math.min(1, f / driveForce(S.car, v))) : 0, brk: f < -200 ? Math.min(1, -f / S.car.fBrakeMax) : 0 };
}
