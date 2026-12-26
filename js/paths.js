// Ready-made paths: the fastest line when you only think so far ahead.
//
// For each turn the solver is told to care about the clock only up to a cut-off:
// the end of this turn, the run after it, the next turn, or the next two. The
// car is then held to that path as far as the turn's exit, and from there
// it makes the best of wherever that left it. Comparing the results shows which
// later turns change the line through an earlier one, and what ignoring them costs.

import { basis, pathFromOffsets, profile, evaluate, usable } from './solver.js?v=7f4a54f8';

export const LOOK = [
  { key: 'solo', name: 'This turn only' },
  { key: 'run', name: 'With the run after it' },
  { key: 'one', name: 'With the next turn' },
  { key: 'two', name: 'With the next two turns' },
];

function spline(B, N) {
  const K = B.K, offs = kn => { const n = new Float64Array(N); for (let i = 0; i < N * 4; i++) n[i >> 2] += B.w[i] * kn[B.idx[i]]; return n; };
  /** Spline knots behind a solved line (conjugate gradient on the least-squares fit). */
  function knots(n) {
    const At = r => { const g = new Float64Array(K); for (let i = 0; i < N * 4; i++) g[B.idx[i]] += B.w[i] * r[i >> 2]; return g; };
    const x = new Float64Array(K); let r = At(n), p = Float64Array.from(r), rr = r.reduce((s, v) => s + v * v, 0);
    for (let it = 0; it < 200 && rr > 1e-12; it++) { const q = At(offs(p)); let pq = 0; for (let j = 0; j < K; j++) pq += p[j] * q[j]; const a = rr / pq; let r2 = 0; for (let j = 0; j < K; j++) { x[j] += a * p[j]; r[j] -= a * q[j]; r2 += r[j] * r[j]; } for (let j = 0; j < K; j++) p[j] = r[j] + (r2 / rr) * p[j]; rr = r2; }
    return x;
  }
  return { offs, knots };
}
/** Stored lines are rounded to millimetres. Back on the solver's own curve they are smooth again. */
export function polish(track, n) { const { offs, knots } = spline(basis(track.N, track.closed), track.N); return offs(knots(n)); }

export function makePlanner(track, car, env, line, secs, { iters = 420 } = {}) {
  const { N, closed, ds } = track, B = basis(N, closed), K = B.K, lim = usable(track, car), step = closed ? N / K : (N - 1) / (K - 3);
  const mod = (i, n) => ((i % n) + n) % n, st = i => (closed ? mod(i, N) : i), kt = j => (closed ? mod(j, K) : j);
  const { offs, knots } = spline(B, N);
  const base = knots(line.n);

  /** Improve the knots that only touch stations from..to, for the time spent between i0 and i1. */
  function improve(kn, { i0, from, to, i1, v0 }) {
    if (!closed) { i0 = Math.max(0, i0); i1 = Math.min(N - 1, i1); }
    const M = i1 - i0 + 1, j0 = Math.ceil(from / step) + 3, j1 = Math.min(Math.floor(to / step) - 1, closed ? 1e9 : K - 1), F = j1 - j0 + 1; if (F < 1) return kn;
    const x = new Float64Array(M), y = new Float64Array(M), m = new Float64Array(F), s = new Float64Array(F), cur = Float64Array.from(kn), fixed = i0 === 0 && !closed;
    let best = { J: Infinity, kn: cur };
    for (let it = 1; it <= iters; it++) {
      for (let q = 0; q < M; q++) { const i = st(i0 + q); let n = 0; for (let c = 0; c < 4; c++) n += B.w[i * 4 + c] * cur[B.idx[i * 4 + c]]; x[q] = track.x[i] + n * track.nx[i]; y[q] = track.y[i] + n * track.ny[i]; }
      const r = profile(x, y, env, { closed: false, v0: fixed ? track.v0 || 99 : v0, grad: true, smooth: 60 });
      if (r.J < best.J) best = { J: r.J, kn: Float64Array.from(cur) };
      const g = new Float64Array(F);
      for (let q = 0; q < M; q++) { const i = st(i0 + q), e = r.gx[q] * track.nx[i] + r.gy[q] * track.ny[i]; const f = Math.floor((i0 + q) / step + 1e-9); for (let c = 0; c < 4; c++) { let j = B.idx[i * 4 + c]; if (closed) j += Math.round((f + 1.5 - j) / K) * K; if (j >= j0 && j <= j1) g[j - j0] += B.w[i * 4 + c] * e; } }
      const lr = 0.22 * (1 - it / (iters + 1)) ** 1.5 + 0.0015;
      for (let j = 0; j < F; j++) { m[j] = 0.9 * m[j] + 0.1 * g[j]; s[j] = 0.99 * s[j] + 0.01 * g[j] * g[j]; const k = kt(j0 + j); cur[k] = Math.max(-lim, Math.min(lim, cur[k] - (lr * m[j]) / (1 - 0.9 ** it) / (Math.sqrt(s[j] / (1 - 0.99 ** it)) + 1e-5))); }
    }
    return best.kn;
  }

  const C = secs.length, sec = q => (closed ? { ...secs[q % C], o: Math.floor(q / C) * N } : { ...secs[q], o: 0 }), has = q => closed || q < C;
  const brake = q => sec(q).start + sec(q).o + Math.round(35 / ds), out = q => sec(q).b + sec(q).o;
  /** Where the clock stops for each amount of looking ahead. */
  function cut(k, h) {
    if (h === 0) return out(k) + Math.round(12 / ds);
    const q = k + h; if (has(q) && (!closed || h < C)) return Math.max(out(q - 1) + Math.round(12 / ds), brake(q));
    return closed ? out(k) + N - 60 : N - 1;
  }
  const back = Math.round(120 / ds), far = Math.round(150 / ds);
  /** Free path from station c on, clock stopping at the cut-off. */
  const reach = (kn, v, k, h, c) => improve(kn, { i0: c - back, from: c, to: cut(k, h) + 4 * step, i1: cut(k, h), v0: v[st(Math.max(0, c - back))] });
  const settle = (kn, v, k) => { const q = Math.min(k + 3, closed ? k + C - 1 : C - 1), to = q > k ? out(q) + 20 : out(k) + 100; return improve(kn, { i0: out(k) - back, from: out(k), to, i1: to + far, v0: v[st(Math.max(0, out(k) - back))] }); };
  const begin = k => (closed ? sec(k).start : Math.max(-3 * step, sec(k).start));

  /** One turn driven with h steps of looking ahead, on an otherwise best lap. */
  function turn(k, h) {
    const a = reach(base, line.v, k, h, begin(k)), v = evaluate(track, env, offs(a)).v;
    return evaluate(track, env, offs(settle(a, v, k)));
  }
  /** A whole lap that never looks further ahead than h steps. */
  function lap(h) {
    let kn = base, v = line.v;
    for (let k = 0; k < C; k++) { kn = reach(kn, v, k, h, k ? out(k - 1) : begin(0)); v = evaluate(track, env, offs(kn)).v; }
    return evaluate(track, env, offs(settle(kn, v, C - 1)));
  }
  return { turn, lap };
}

/** Time spent in each turn's part of the lap, from its braking area to the next one's. */
export function split(track, secs, L) {
  const at = i => (track.closed ? L.t[((i % track.N) + track.N) % track.N] + Math.floor(i / track.N) * L.T : L.t[Math.max(0, Math.min(track.N - 1, i))]);
  return secs.map((s, k) => (k + 1 < secs.length ? at(secs[k + 1].start) : track.closed ? at(secs[0].start + track.N) : L.T) - (k || track.closed ? at(s.start) : 0));
}

const NOISE = 0.03; // seconds: smaller differences are within the solver's own accuracy
/** Compare the four paths for one turn: which are really the same, and what each step of looking ahead changes. */
export function compare(track, sec, line, R) {
  const N = track.N, gap = (p, q) => { let m = 0; for (let i = Math.max(sec.start, track.closed ? sec.start : 0); i <= sec.b; i++) { const w = ((i % N) + N) % N; m = Math.max(m, Math.abs(p.n[w] - q.n[w])); } return m; };
  const alike = (dt, m) => m < 0.15 || (Math.abs(dt) < NOISE && m < 0.4), loss = R.map(r => r.T - line.T), same = [null, null, null, null];
  for (let h = 3; h >= 0; h--) if (alike(loss[h], gap(R[h], line))) { same[h] = 'best'; loss[h] = 0; } else if (h < 3 && alike(loss[h] - loss[h + 1], gap(R[h], R[h + 1]))) same[h] = same[h + 1] || LOOK[h + 1].key;
  const step = h => { const gain = loss[h] - loss[h + 1], m = gap(R[h], R[h + 1]); return { gain, move: m, matters: gain >= NOISE && m >= 0.15 }; };
  return { loss: loss.map(v => (Math.abs(v) < NOISE ? 0 : v)), same, off: R.map(r => gap(r, line)), run: step(0), one: step(1), two: step(2) };
}
