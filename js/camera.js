// Which way the driving view points along the track. It follows the road, but
// lazily: it only turns once the road would leave a comfortable band around
// straight up, so a left straight after a right does not swing the view both ways.

/** View heading per station. dt[i] is the time from station i to i+1. */
export function viewHeading(track, dt, band = 0.6) {
  const N = track.N, th = track.th, turns = track.closed ? 2 * Math.PI * Math.round((th[N - 1] - th[0]) / (2 * Math.PI)) : 0;
  const at = (a, i) => (track.closed ? a[((i % N) + N) % N] + Math.floor(i / N) * turns : a[Math.max(0, Math.min(N - 1, i))]);
  // Least turning that stays inside the band: a string pulled tight through it.
  const u = Float64Array.from(th);
  for (let k = 0; k < 1500; k++) {
    let most = 0;
    for (let i = 0; i < N; i++) {
      const a = 1 / Math.max(dt[(i - 1 + N) % N], 1e-3), b = 1 / Math.max(dt[i], 1e-3), l = i || track.closed ? at(u, i - 1) : u[1], r = i < N - 1 || track.closed ? at(u, i + 1) : u[N - 2];
      const next = Math.max(th[i] - band, Math.min(th[i] + band, u[i] + 1.9 * ((l * a + r * b) / (a + b) - u[i])));
      most = Math.max(most, Math.abs(next - u[i])); u[i] = next;
    }
    if (most < 1e-5) break;
  }
  // Ease in and out of each turn over about a second.
  const o = new Float64Array(N), sig = 0.45;
  for (let i = 0; i < N; i++) {
    let s = u[i], w = 1;
    for (const d of [-1, 1]) for (let j = i, t = 0; ; j += d) { if (!track.closed && (j + d < 0 || j + d >= N)) break; t += dt[(((d > 0 ? j : j - 1) % N) + N) % N]; if (t > 3 * sig) break; const g = Math.exp(-0.5 * (t / sig) ** 2); s += g * at(u, j + d); w += g; }
    o[i] = s / w;
  }
  return o;
}

/** How lazy the view may be: less on narrow screens, where road at an angle soon leaves the side. */
export const viewBand = (W, H) => Math.max(0.15, Math.min(0.6, 0.75 * Math.atan2(W / 2, H * 0.77)));
