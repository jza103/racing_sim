// Minimum-lap-time solver.
//
// The line is a cubic B-spline of sideways offsets from the centreline. For any
// line, the fastest speed profile comes from a forward (accelerate) and backward
// (brake) pass against the car's envelope. An adjoint sweep gives the exact
// gradient of lap time with respect to every offset, and Adam walks downhill.

import { NW, NV, VSTEP } from './car.js?v=0511c9e6';

const out = { a: 0, dv: 0, dk: 0 };
function lookup(tab, env, v, k) {
  const fv = Math.min(Math.max(v / VSTEP, 0), NV - 1.001), i = fv | 0, tv = fv - i;
  const am = env.ayMax[i] * (1 - tv) + env.ayMax[i + 1] * tv, dam = (env.ayMax[i + 1] - env.ayMax[i]) / VSTEP;
  const u = Math.min((k * v * v) / am, 1), w = Math.sqrt(Math.max(1 - u, 0));
  const fw = Math.min(w * (NW - 1), NW - 1.001), j = fw | 0, tw = fw - j;
  const o = i * NW + j, p = o + NW;
  const a0 = tab[o] * (1 - tw) + tab[o + 1] * tw, a1 = tab[p] * (1 - tw) + tab[p + 1] * tw;
  const dw = ((tab[o + 1] - tab[o]) * (1 - tv) + (tab[p + 1] - tab[p]) * tv) * (NW - 1);
  const du = u < 1 ? -dw / (2 * Math.max(w, 0.04)) : 0;
  out.a = a0 * (1 - tv) + a1 * tv;
  out.dk = (du * v * v) / am;
  out.dv = (a1 - a0) / VSTEP + du * k * ((2 * v) / am - (v * v * dam) / (am * am));
  return out;
}

/** Highest speed a corner of curvature k allows, and its derivative. */
function latSpeed(env, k) {
  const K = env.kLat;
  if (k <= K[NV - 1]) return [(NV - 1) * VSTEP, 0];
  let lo = 1, hi = NV - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (K[m] > k) lo = m; else hi = m; }
  // ayMax is nearly linear between rows, so solve k v^2 = a + b v exactly.
  const v0 = lo * VSTEP, b = (env.ayMax[hi] - env.ayMax[lo]) / VSTEP, a = env.ayMax[lo] - b * v0;
  const v = (b + Math.sqrt(b * b + 4 * k * Math.max(a, 0.1))) / (2 * k);
  return [v, (-v * v) / (2 * k * v - b)];
}

/**
 * Fastest speed profile along the points (x, y).
 * grad: also return dT/dx, dT/dy. v0: entry speed for an open path.
 */
export function profile(x, y, env, { closed, v0 = 99, grad = false, smooth = 0 }) {
  const N = x.length, M = closed ? N : N - 1;
  const d = new Float64Array(N), k = new Float64Array(N), ks = new Float64Array(N);
  const nx = i => (i + 1 < N ? i + 1 : 0), pv = i => (i > 0 ? i - 1 : N - 1);
  for (let i = 0; i < M; i++) { const j = nx(i); d[i] = Math.hypot(x[j] - x[i], y[j] - y[i]); }
  for (let i = closed ? 0 : 1; i < (closed ? N : N - 1); i++) {
    const a = pv(i), b = nx(i);
    const cr = (x[i] - x[a]) * (y[b] - y[i]) - (y[i] - y[a]) * (x[b] - x[i]);
    ks[i] = (2 * cr) / (d[a] * d[i] * Math.hypot(x[b] - x[a], y[b] - y[a]));
    k[i] = Math.sqrt(ks[i] * ks[i] + 1e-10);
  }
  const vl = new Float64Array(N), dvl = new Float64Array(N);
  let i0 = 0;
  for (let i = 0; i < N; i++) { [vl[i], dvl[i]] = latSpeed(env, k[i]); if (closed && vl[i] < vl[i0]) i0 = i; }
  const at = q => (i0 + q) % N; // march order
  const vf = new Float64Array(N), v = new Float64Array(N);
  // partial derivatives of each step
  const fA = new Uint8Array(N), f1 = new Float64Array(N), f2 = new Float64Array(N), f3 = new Float64Array(N);
  const bA = new Uint8Array(N), b1 = new Float64Array(N), b2 = new Float64Array(N), b3 = new Float64Array(N);
  const startFixed = !closed && v0 < vl[0];
  vf[i0] = closed ? vl[i0] : Math.min(v0, vl[0]);
  for (let q = 0; q + 1 < N; q++) {
    const i = at(q), j = at(q + 1), L = lookup(env.acc, env, vf[i], k[i]);
    const c = Math.sqrt(Math.max(vf[i] * vf[i] + 2 * L.a * d[i], 1));
    if (c < vl[j]) { vf[j] = c; fA[j] = 1; f1[j] = (vf[i] + d[i] * L.dv) / c; f2[j] = (d[i] * L.dk) / c; f3[j] = L.a / c; }
    else vf[j] = vl[j];
  }
  let nextI = closed ? i0 : -1;
  if (closed) v[i0] = vf[i0]; else v[N - 1] = vf[N - 1];
  for (let q = closed ? N - 1 : N - 2; q >= (closed ? 1 : 0); q--) {
    const i = at(q), j = closed ? (q === N - 1 ? nextI : at(q + 1)) : i + 1, L = lookup(env.dec, env, v[j], k[j]);
    const c = Math.sqrt(Math.max(v[j] * v[j] + 2 * L.a * d[i], 1));
    if (c < vf[i]) { v[i] = c; bA[i] = 1; b1[i] = (v[j] + d[i] * L.dv) / c; b2[i] = (d[i] * L.dk) / c; b3[i] = L.a / c; }
    else v[i] = vf[i];
  }
  let T = 0, J = 0;
  const t = new Float64Array(N + 1);
  for (let i = 0; i < M; i++) { T += (2 * d[i]) / (v[i] + v[nx(i)]); t[i + 1] = T; }
  const res = { T, t, v, d, k: ks, x, y };
  if (!grad) return res;

  const lv = new Float64Array(N), lf = new Float64Array(N), gk = new Float64Array(N), gd = new Float64Array(N);
  for (let i = 0; i < M; i++) {
    const j = nx(i), s = v[i] + v[j], e = (-2 * d[i]) / (s * s);
    lv[i] += e; lv[j] += e; gd[i] += 2 / s;
  }
  if (closed) { gk[i0] += lv[i0] * dvl[i0]; lv[i0] = 0; }
  // Reverse of the braking pass, then of the acceleration pass. v[i0] is an
  // independent lateral-limit speed, so both chains stop there.
  const end = closed ? N : N - 1;
  for (let q = closed ? 1 : 0; q < end; q++) {
    const i = at(q), j = nx(i);
    if (bA[i]) {
      if (closed && j === i0) gk[i0] += lv[i] * b1[i] * dvl[i0]; else lv[j] += lv[i] * b1[i];
      gk[j] += lv[i] * b2[i]; gd[i] += lv[i] * b3[i];
    } else lf[i] += lv[i];
  }
  if (!closed) lf[N - 1] += lv[N - 1];
  for (let q = N - 1; q >= 1; q--) {
    const j = at(q), i = pv(j);
    if (fA[j]) { lf[i] += lf[j] * f1[j]; gk[i] += lf[j] * f2[j]; gd[i] += lf[j] * f3[j]; }
    else gk[j] += lf[j] * dvl[j];
  }
  if (!startFixed) gk[i0] += lf[i0] * dvl[i0];
  // Smoothness: a real driver cannot step the steering.
  for (let i = 0; i < M; i++) {
    const j = nx(i), e = ks[j] - ks[i];
    J += smooth * e * e;
    gk[j] += 2 * smooth * e * Math.sign(ks[j] || 1); gk[i] -= 2 * smooth * e * Math.sign(ks[i] || 1);
  }
  const gx = new Float64Array(N), gy = new Float64Array(N);
  for (let i = closed ? 0 : 1; i < (closed ? N : N - 1); i++) {
    const a = pv(i), b = nx(i), g = (gk[i] * ks[i]) / k[i];
    const ux = x[i] - x[a], uy = y[i] - y[a], wx = x[b] - x[i], wy = y[b] - y[i], cx = x[b] - x[a], cy = y[b] - y[a];
    const lc2 = cx * cx + cy * cy, s = 2 / (d[a] * d[i] * Math.sqrt(lc2));
    gd[a] -= (g * ks[i]) / d[a]; gd[i] -= (g * ks[i]) / d[i];
    // d(cross)/d(points)
    gx[a] += g * s * -wy; gy[a] += g * s * wx;
    gx[b] += g * s * -uy; gy[b] += g * s * ux;
    gx[i] += g * s * (wy + uy); gy[i] += g * s * (-wx - ux);
    const e = (g * ks[i]) / lc2;
    gx[b] -= e * cx; gy[b] -= e * cy; gx[a] += e * cx; gy[a] += e * cy;
  }
  for (let i = 0; i < M; i++) {
    const j = nx(i), ex = (x[j] - x[i]) / d[i], ey = (y[j] - y[i]) / d[i];
    gx[j] += gd[i] * ex; gy[j] += gd[i] * ey; gx[i] -= gd[i] * ex; gy[i] -= gd[i] * ey;
  }
  res.gx = gx; res.gy = gy; res.J = T + J;
  return res;
}

/** B-spline basis mapping knots to stations. */
export function basis(N, closed, every = 5) {
  const K = closed ? Math.max(8, Math.round(N / every)) : Math.max(4, Math.round((N - 1) / every)) + 3;
  const idx = new Int32Array(N * 4), w = new Float64Array(N * 4);
  for (let i = 0; i < N; i++) {
    const f = closed ? (i * K) / N : (i * (K - 3)) / (N - 1), b = closed ? Math.floor(f) : Math.min(Math.floor(f), K - 4), t = f - b;
    const c = [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
    for (let m = 0; m < 4; m++) { idx[i * 4 + m] = closed ? (b + m) % K : b + m; w[i * 4 + m] = c[m]; }
  }
  return { K, idx, w };
}

export function pathFromOffsets(track, n) {
  const N = track.N, x = new Float64Array(N), y = new Float64Array(N);
  for (let i = 0; i < N; i++) { x[i] = track.x[i] + n[i] * track.nx[i]; y[i] = track.y[i] + n[i] * track.ny[i]; }
  return [x, y];
}

/** Distance the car's centre may move from the centreline, all wheels on track. */
export const usable = (track, car) => track.width / 2 - car.wid / 2;

/** Find the fastest line. Returns offsets, speeds and times per station. */
export function solve(track, car, env, { iters = 2200, onProgress } = {}) {
  const { N, closed } = track, B = basis(N, closed), lim = usable(track, car), opt = { closed, v0: track.v0 || 99, grad: true, smooth: 60 };
  const off = kn => { const n = new Float64Array(N); for (let i = 0; i < N * 4; i++) n[i >> 2] += B.w[i] * kn[B.idx[i]]; return n; };
  let best = null;
  // Two starts (centre, and a wide-in guess) guard against poor local answers.
  const starts = [0, 1].map(g => {
    const kn = new Float64Array(B.K);
    if (g) for (let i = 0; i < N * 4; i++) kn[B.idx[i]] += (B.w[i] / 5) * Math.max(-lim, Math.min(lim, track.k[i >> 2] * 130)) ;
    return kn;
  });
  starts.forEach((kn, g) => {
    const m = new Float64Array(B.K), s = new Float64Array(B.K);
    for (let it = 1; it <= iters; it++) {
      const n = off(kn), [x, y] = pathFromOffsets(track, n), r = profile(x, y, env, opt);
      if (!best || r.J < best.J) best = { J: r.J, n };
      const gr = new Float64Array(B.K);
      for (let i = 0; i < N * 4; i++) { const q = i >> 2; gr[B.idx[i]] += B.w[i] * (r.gx[q] * track.nx[q] + r.gy[q] * track.ny[q]); }
      const lr = 0.25 * (1 - it / (iters + 1)) ** 1.5 + 0.0015;
      for (let j = 0; j < B.K; j++) {
        m[j] = 0.9 * m[j] + 0.1 * gr[j]; s[j] = 0.995 * s[j] + 0.005 * gr[j] * gr[j];
        kn[j] -= (lr * m[j]) / (1 - 0.9 ** it) / (Math.sqrt(s[j] / (1 - 0.995 ** it)) + 1e-5);
        kn[j] = Math.max(-lim, Math.min(lim, kn[j]));
      }
      if (onProgress && it % 100 === 0) onProgress((g + it / iters) / 2);
    }
  });
  return evaluate(track, env, best.n);
}

/** Drive a given set of offsets at the car's limit. */
export function evaluate(track, env, n) {
  const [x, y] = pathFromOffsets(track, n), r = profile(x, y, env, { closed: track.closed, v0: track.v0 || 99 });
  return { n, x, y, v: r.v, t: r.t, k: r.k, d: r.d, T: r.T };
}
