// Stacked traces against distance: speed, time lost, brake, throttle.
import { spd, spdUnit } from './analysis.js?v=e763eef1';
const INK = '#1d2321', INK2 = '#58605b', GRID = '#dfe1d8', YOU = '#d9620a', BEST = '#7447d1';

export function traces(box, r, track, onHover) {
  box.innerHTML = '<canvas></canvas>'; const cv = box.firstChild, ctx = cv.getContext('2d');
  const { ch, I, delta, you, best } = r, N = ch.len, ds = track.ds;
  let hov = -1; const LEFT = W => (W < 620 ? 78 : 112);
  const draw = () => {
    const b = box.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2), W = b.width, H = b.height, small = W < 620;
    cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const rows = [{ k: 'Speed', u: spdUnit(), f: i => spd(ch.v[i]), g: i => spd(I.v[i]), h: 1.5 }, { k: 'Time lost', u: 's', f: i => delta[i], h: 1 }];
    if (!small) rows.push({ k: 'Weight on front', u: '%', f: i => ch.front[i] * 100, g: i => I.front[i] * 100, h: 0.9 }, { k: 'Brake', u: '%', f: i => ch.brk[i] * 100, g: i => I.brk[i] * 100, h: 0.8, lo: 0, hi: 100 }, { k: 'Throttle', u: '%', f: i => ch.thr[i] * 100, g: i => I.thr[i] * 100, h: 0.8, lo: 0, hi: 100 });
    const x0 = LEFT(W), x1 = W - 46, X = i => x0 + ((x1 - x0) * i) / (N - 1), top = 20, bot = 8, gap = 10;
    const tot = rows.reduce((a, q) => a + q.h, 0), un = (H - top - bot - gap * (rows.length - 1)) / tot;
    ctx.font = '600 12px BarlowSC, sans-serif'; ctx.textBaseline = 'middle';
    const marks = [[Math.round(best.turn), 'Turn-in'], [Math.round(best.apex), 'Apex'], [r.sec.b - ch.i0 + 4, 'Exit']]; let lastX = -99;
    for (const [i, t] of marks) if (i > 0 && i < N) { ctx.strokeStyle = GRID; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(i), top - 4); ctx.lineTo(X(i), H - bot); ctx.stroke(); if (X(i) - lastX > 46) { ctx.fillStyle = INK2; ctx.textAlign = 'center'; ctx.fillText(t, X(i), 10); lastX = X(i); } }
    let y = top;
    for (const q of rows) {
      const h = q.h * un; let lo = q.lo ?? 1e9, hi = q.hi ?? -1e9;
      if (q.lo === undefined) { for (let i = 0; i < N; i++) { lo = Math.min(lo, q.f(i), q.g ? q.g(i) : 0); hi = Math.max(hi, q.f(i), q.g ? q.g(i) : 0.05); } }
      const Y = v => y + h - ((v - lo) / (hi - lo || 1)) * h;
      ctx.strokeStyle = GRID; ctx.beginPath(); ctx.moveTo(x0, Y(q.g ? lo : 0)); ctx.lineTo(x1, Y(q.g ? lo : 0)); ctx.stroke();
      ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(q.k, 12, y + h / 2 - (q.h > 0.9 ? 7 : 0)); if (q.h > 0.9) { ctx.fillStyle = INK2; ctx.fillText(q.u, 12, y + h / 2 + 7); }
      const line = (f, c) => { ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath(); for (let i = 0; i < N; i++) i ? ctx.lineTo(X(i), Y(f(i))) : ctx.moveTo(X(i), Y(f(i))); ctx.stroke(); };
      if (q.g) line(q.g, BEST); line(q.f, YOU);
      ctx.fillStyle = INK2; ctx.textAlign = 'left';
      if (!q.g) ctx.fillText(`${q.f(N - 1) >= 0 ? '+' : '−'}${Math.abs(q.f(N - 1)).toFixed(2)}`, x1 + 6, Y(q.f(N - 1)));
      else if (q.h > 0.85) { hi = Math.round(hi); lo = Math.round(lo); ctx.fillText(hi, x1 + 6, Y(hi) + 5); ctx.fillText(lo, x1 + 6, Y(lo) - 5); }
      y += h + gap;
    }
    if (hov >= 0) {
      const x = X(hov); ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, top - 4); ctx.lineTo(x, H - bot); ctx.stroke();
      const L = [`You ${spd(ch.v[hov])} ${spdUnit()}, best ${spd(I.v[hov])}`, `Brake ${Math.round(ch.brk[hov] * 100)}% / ${Math.round(I.brk[hov] * 100)}%`, `Throttle ${Math.round(ch.thr[hov] * 100)}% / ${Math.round(I.thr[hov] * 100)}%`, `Weight on front ${Math.round(ch.front[hov] * 100)}% / ${Math.round(I.front[hov] * 100)}%`, `${delta[hov] >= 0 ? 'Lost' : 'Gained'} ${Math.abs(delta[hov]).toFixed(2)} s so far`];
      ctx.font = '500 13px Barlow, sans-serif'; const w = Math.max(...L.map(t => ctx.measureText(t).width)) + 18, bx = x + w + 14 > W ? x - w - 10 : x + 10;
      ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(bx, top, w, L.length * 18 + 10, 6); ctx.fill(); ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; L.forEach((t, i) => ctx.fillText(t, bx + 9, top + 14 + i * 18));
    }
  };
  const mv = e => { const b = box.getBoundingClientRect(); hov = Math.max(0, Math.min(N - 1, Math.round(((e.clientX - b.left - LEFT(b.width)) / (b.width - LEFT(b.width) - 46)) * (N - 1)))); draw(); onHover(hov); };
  cv.addEventListener('pointermove', mv); cv.addEventListener('pointerdown', mv);
  cv.addEventListener('pointerleave', () => { hov = -1; draw(); onHover(-1); });
  draw(); return draw;
}

/** Attempts as dots along a time axis: spread is as telling as the best. */
export function dots(cv, times, best) {
  const b = cv.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2); cv.width = b.width * dpr; cv.height = b.height * dpr;
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const hi = Math.max(0.3, ...times) * 1.06, X = t => 12 + (b.width - 24) * (t / hi), y = 24;
  c.strokeStyle = GRID; c.lineWidth = 2; c.beginPath(); c.moveTo(12, y); c.lineTo(b.width - 12, y); c.stroke();
  c.fillStyle = BEST; c.fillRect(11, y - 13, 3, 26);
  times.forEach((t, i) => { const last = i === times.length - 1; c.globalAlpha = last ? 1 : 0.35 + (0.4 * i) / times.length; c.beginPath(); c.arc(X(Math.max(0, t)), y, last ? 8 : 6, 0, 7); c.fillStyle = YOU; c.fill(); c.globalAlpha = 1; if (last) { c.lineWidth = 2; c.strokeStyle = INK; c.stroke(); } });
  c.font = '500 13px Barlow, sans-serif'; c.fillStyle = INK2; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText('Best possible', 10, 53); c.textAlign = 'right'; c.fillText(`+${hi.toFixed(1)} s`, b.width - 10, 53);
}
