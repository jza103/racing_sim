import { CARS, makeCar, envelope, DRIVE } from './car.js?v=7f4a54f8';
import { trackList, getTrack, TYPES } from './tracks.js?v=7f4a54f8';
import { evaluate, usable } from './solver.js?v=7f4a54f8';
import { makeSim, autopilot, ASSISTS, slide, LIMIT, PAST } from './sim.js?v=7f4a54f8';
import * as A from './analysis.js?v=7f4a54f8';
import { makeView, drawTyres, COL } from './view.js?v=7f4a54f8';
import { LOOK, polish, split, compare } from './paths.js?v=7f4a54f8';
import { traces, dots } from './charts.js?v=7f4a54f8';
import { viewHeading, viewBand } from './camera.js?v=7f4a54f8';
import { makeInput } from './input.js?v=7f4a54f8';
import { TECH, SYMPTOMS } from './techniques.js?v=7f4a54f8';

const $ = id => document.getElementById(id), body = document.body;
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('rlt.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('rlt.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const sgn = (v, p = 2) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(p)}`;
const lapFmt = t => (t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}` : t.toFixed(2));

const set = { assist: 'full', guide: 2, ghost: true, camera: 'heading', metric: false, mouse: false, weight: true, planView: 'next', ahead: true, marks: true, warn: true, full: true, zoom: 1, pedals: 'hold', ...store.get('set', {}) };
if (!store.get('two', 0)) { set.planView = 'next'; store.set('two', 1); store.set('set', set); } // planning now opens on the next two turns
A.units.metric = set.metric;
let customSpec = store.get('custom', null);
const G = { mode: 'drive', state: 'ready', trackId: 'l-90', carId: 'roadster', secIdx: 0 };
let presets = null, track, car, env, line, ped, state, secs, sim, run, ideal, view, input, report = null, lapReport = null, redraw = null, hover = -1, guidePaths = null;
const lineCache = {};

// ---------- Solver worker
const worker = new Worker(new URL('./worker.js?v=7f4a54f8', import.meta.url), { type: 'module' });
const jobs = {}; let jobId = 0;
worker.onmessage = ({ data }) => { const j = jobs[data.id]; if (!j) return; if (data.n) { delete jobs[data.id]; j.ok(data.n); } else j.progress?.(data.progress); };
worker.onerror = e => { for (const k in jobs) { jobs[k].fail(e); delete jobs[k]; } };
const solveAsync = (trackId, spec, iters, progress) => new Promise((ok, fail) => { jobs[++jobId] = { ok, fail, progress }; worker.postMessage({ id: jobId, trackId, spec, iters }); });
const specKey = s => [s.id, s.drive, s.kw, s.mass, s.mu].join('_');

async function lineFor(trackId, spec, progress) {
  const key = trackId + '|' + specKey(spec); if (lineCache[key]) return lineCache[key];
  const t = getTrack(trackId), c = makeCar(spec), e = envelope(c), pre = !spec.custom && presets[`${spec.id}/${trackId}`];
  const n = polish(t, pre && pre.length === t.N ? Float64Array.from(pre, v => v / 1000) : await solveAsync(trackId, spec, 1600, progress));
  const L = evaluate(t, e, n);
  return (lineCache[key] = { trackId, spec, track: t, car: c, env: e, line: L, ped: A.idealPedals(t, c, L), state: A.idealState(t, c, e, L), secs: A.sections(t, L) });
}

// ---------- Ready-made paths: worked out in the background when planning opens
let planner = null, cur = null;
function wantPaths() {
  const c = cur; if (!c || c.paths) return;
  c.paths = { turns: [], lap: null };
  planner?.w.terminate(); if (planner && !planner.c.paths.lap) planner.c.paths = null;
  const w = new Worker(new URL('./worker.js?v=7f4a54f8', import.meta.url), { type: 'module' }); planner = { w, c };
  const L = n => evaluate(c.track, c.env, n), ref = split(c.track, c.secs, c.line), cost = l => split(c.track, c.secs, l).map((t, k) => t - ref[k]);
  w.onmessage = ({ data }) => {
    if (data.turn) { const R = data.turn.map(L); c.paths.turns[data.k] = { R, cost: R.map(cost), ...compare(c.track, c.secs[data.k], c.line, R) }; }
    else { c.paths.lap = data.lap.map(n => { const l = L(n); return { L: l, cost: cost(l) }; }); w.terminate(); }
    if (c === cur && G.mode === 'plan' && !(plan?.drag >= 0) && (planView() === 'all' || !data.turn || data.k === plan.s.k || plan.pick)) scorePlan();
  };
  w.onerror = () => { c.paths.failed = true; if (c === cur && G.mode === 'plan') planPanel(); };
  w.postMessage({ id: 0, trackId: c.trackId, spec: c.spec, paths: c.line.n, first: Math.max(0, G.secIdx) });
}

const specOf = id => (id === 'custom' && customSpec ? customSpec : CARS[id] || CARS.roadster);
let loadSeq = 0;
async function load() {
  const seq = ++loadSeq; store.set('last', { trackId: G.trackId, carId: G.carId });
  $('hint').innerHTML = 'Working out the fastest line…';
  let r; try { r = await lineFor(G.trackId, specOf(G.carId), p => { if (seq === loadSeq) $('hint').innerHTML = `Working out the fastest line… ${Math.round(p * 100)}%`; }); } catch { $('hint').textContent = 'Could not work out a line for this car. Pick another car.'; return; }
  if (seq !== loadSeq) return;
  ({ track, car, env, line, ped, state, secs } = r); cur = r;
  view.setTrack(track); lapReport = null; report = null;
  if (G.secIdx >= secs.length) G.secIdx = 0;
  if (G.secIdx < 0 && secs.length === 1) G.secIdx = 0;
  // Red where the ideal lap brakes: solid for full pressure, fading as it eases off.
  guidePaths = { all: view.linePath(line), brake: [0.1, 0.25, 0.42, 0.58].map((lo, q, a) => view.linePath(line, 0, track.closed ? track.N : track.N - 1, i => ped.brk[i] > lo || (q === 0 && ped.brk[wrap(i - 1)] > lo))) };
  fillSelects(); chips(); setMode(G.mode === 'watch' ? 'drive' : G.mode);
}

// ---------- Runs
const sec = () => (G.secIdx < 0 ? null : secs[G.secIdx]);
const wrap = i => (track.closed ? ((i % track.N) + track.N) % track.N : Math.max(0, Math.min(track.N - 1, i)));
const histKey = () => `h2.${track.id}.${specKey(specOf(G.carId))}.${G.secIdx}`;

function reset() {
  const s = sec(); let i0, i1;
  if (s) { i0 = track.closed ? s.start : Math.max(6, s.start); i1 = s.drillEnd; } else { i0 = track.closed ? 0 : 6; i1 = track.closed ? track.N : track.N - 2; }
  // Roll in from a straight bit of road, so the car is settled when the clock starts.
  let sp = i0 - Math.round(45 / track.ds), lim = i0 - Math.round(190 / track.ds);
  while (sp > lim && Math.abs(line.k[wrap(sp)]) > 0.004) sp--;
  if (!track.closed) sp = Math.max(1, sp);
  if (!sim || sim.car !== car || sim.track !== track || sim.level !== set.assist) { sim = makeSim(car, track, set.assist); sim.level = set.assist; }
  sim.place(sp, line.n[wrap(sp)], line.v[wrap(sp)], line);
  ideal = A.idealChannels(track, car, line, ped, sp, i1 + 2);
  run = { i0, i1, sp, samples: [], base: Math.floor(sp / track.N), last: sim.loc.i, auto: true, acc: 0, k: 0, tick: 0, secDone: 0, results: [], stuck: 0 };
  report = null; hover = -1; view.clearSkids(); input.clear();
  $('charts').hidden = true; redraw = null; $('toast').className = '';
  setState('run'); camSnap = true;
}
function setState(s) { G.state = s; body.dataset.state = s; if (s !== 'done') $('legend').innerHTML = ''; view.resize(); }

const prevW = {};
function physics(dt) {
  const inp = input.poll(dt), S = sim;
  if (run.auto && input.active) run.auto = false;
  if (inp.auto) inp.thr = inp.brk > 0.05 ? 0 : easyThrottle();
  run.acc += Math.min(dt, 0.05);
  const h = 1 / 240;
  while (run.acc >= h) {
    run.acc -= h;
    const s0 = (S.loc.s + run.base * track.L) / track.ds;
    // Until the clock starts, keep at least the best lap's throttle so a key press never costs speed.
    let use = inp; if (s0 < run.i0) { const ap = autopilot(S, line, 1); use = run.auto ? ap : { ...inp, thr: inp.brk > 0.05 ? inp.thr : Math.max(inp.thr, ap.thr) }; }
    S.step(h, use);
    if (track.closed) { if (S.loc.i < track.N * 0.2 && run.last > track.N * 0.8) run.base++; else if (S.loc.i > track.N * 0.8 && run.last < track.N * 0.2) run.base--; }
    run.last = S.loc.i;
    if (++run.k % 4 === 0) {
      const v = Math.hypot(S.vx, S.vy);
      run.samples.push({ s: S.loc.s + run.base * track.L, t: S.t, n: S.loc.n, x: S.x, y: S.y, v, thr: S.thr, brk: S.brk, steer: S.steer, slipF: S.slipF, slipR: S.slipR, cut: S.cut, gF: S.ask[0], gR: S.ask[1], off: S.off, lock: +S.lock, spin: +S.spin, w0: S.fz[0], w1: S.fz[1], w2: S.fz[2], w3: S.fz[3] });
      for (let w = 0; w < 4; w++) { // tyre marks
        const f = w < 2, x = S.x + (f ? car.a : -car.b) * Math.cos(S.yaw) - (w % 2 ? -1 : 1) * car.tw / 2 * Math.sin(S.yaw), y = S.y + (f ? car.a : -car.b) * Math.sin(S.yaw) + (w % 2 ? -1 : 1) * car.tw / 2 * Math.cos(S.yaw);
        const sl = S.ask[f ? 0 : 1] > PAST || ((S.lock || S.spin) && S.use[w] > 0.8);
        if (sl && v > 4 && prevW[w]) view.skid(prevW[w][0], prevW[w][1], x, y);
        prevW[w] = sl ? [x, y] : null;
      }
      const at = S.loc.s / track.ds + run.base * track.N;
      if (G.secIdx < 0 && run.secDone < secs.length && at >= secs[run.secDone].lapEnd + 1) sectionDone();
      if (at >= run.i1 + 1 || (!track.closed && S.loc.i >= track.N - 2)) { finish(); return; }
      if (v < 1.5) run.stuck += 1 / 60; else run.stuck = 0;
    }
  }
  if (sim.ask[0] > PAST || sim.ask[1] > PAST || S.lock || S.spin) input.rumble(0.35, sim.slipR > sim.slipF ? 0.8 : 0.3); else if (S.off) input.rumble(0.5, 0.5);
}

// Works the throttle on a phone: builds up to the best lap's speed and holds it there. It never brakes.
function easyThrottle() { const v = Math.hypot(sim.vx, sim.vy), i = wrap(Math.round((sim.loc.s + v * 0.1) / track.ds)); return Math.max(0, Math.min(1, ped.thr[i] + (line.v[i] - v) * 0.6)); }

function analyseSec(s, i0, i1) {
  const ch = A.resample(run, track, i0, i1); if (!ch) return null;
  return A.analyse({ track, car, env, line, ped, sec: s, ch });
}
function sectionDone() {
  const s0 = secs[run.secDone++], s = { ...s0, start: s0.lapStart, end: s0.lapEnd };
  const r = analyseSec(s, Math.max(s.start, track.closed ? 0 : run.i0), s.end); if (!r) return;
  run.results.push(r); const f = r.findings[0];
  toast(`${s.corner.id} ${sgn(r.total)} s. ${r.grade === 0 || !f ? 'On the limit.' : f.title + '.'}`);
}
function finish() {
  if (G.secIdx < 0) {
    while (run.secDone < secs.length) { const before = run.results.length; sectionDone(); if (run.results.length === before && run.secDone >= secs.length) break; }
    const a = run.samples, at = i => { let q = 0; while (q < a.length - 1 && a[q].s < i * track.ds) q++; return a[q].t; };
    lapReport = { results: run.results, time: at(run.i1) - at(run.i0), ideal: ideal.t[run.i1 - run.sp] - ideal.t[run.i0 - run.sp], samples: run.samples };
    lapReport.loss = lapReport.time - lapReport.ideal; lapReport.clean = run.results.every(r => r.clean);
    pushHist(lapReport.loss, lapReport.clean); setState('done'); chips(); lapPanel(); frameLap(); $('toast').className = '';
  } else {
    const r = analyseSec(sec(), run.i0, Math.min(run.i1, track.closed ? run.i1 : track.N - 2));
    if (!r) { reset(); return; }
    showReport(r, run.samples); pushHist(r.total, r.clean); chips(); drillPanel();
  }
}
function pushHist(v, clean) { const h = store.get(histKey(), []); h.push([Math.round(v * 1000) / 1000, clean ? 1 : 0]); store.set(histKey(), h.slice(-15)); const b = store.get(histKey() + '.b', null); if (clean && (b == null || v < b)) store.set(histKey() + '.b', v); }
function showReport(r, samples) {
  report = r; r.samples = samples; setState('done'); $('legend').innerHTML = ''; $('charts').hidden = view.H < 240; $('toast').className = '';
  frameReport(); redraw = traces($('charts'), r, track, i => { hover = i; });
}
function frameReport() { const h = $('charts').hidden ? 0 : $('charts').getBoundingClientRect().height, r = report; if (!r) return; const k = view.W < 620 ? 0.5 : 1; view.fit(Math.max(r.ch.i0, r.sec.a - Math.round(45 * k)), Math.min(r.ch.i1, r.sec.b + Math.round(28 * k)), 34 * k, h, k < 1 ? 48 : 0); }
function frameLap() { view.fit(0, track.N - 1, 40); }
let toastT; function toast(t) { $('toast').textContent = t; $('toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').className = ''; }, 3200); }

// ---------- Panels
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const btn = (a, t, alt) => `<button data-a="${a}" class="${alt ? 'alt' : ''}">${t}</button>`;
function briefing(s, open = true) {
  const T = TYPES[s.corner.type], nx = A.whatsNext(track, s), b = A.features(track, A.idealChannels(track, car, line, ped, s.start, s.drillEnd), s, usable(track, car));
  const trail = b.brakeS != null ? b.brakeEndS - b.turnS : 0;
  const stop = b.brakeS != null ? `Brake about ${Math.max(5, Math.round((b.turnS - b.brakeS) / 5) * 5)} m before you turn in${trail > 6 ? `, then ease it off over the first ${Math.round(trail)} m of the corner` : ', and be nearly off it as you turn'}. ` : 'No real braking needed. ';
  const two = turnsAhead(s), gap = two[1] && (two[1].q.corner.s0 - two[0].q.corner.s1 + track.L) % track.L;
  const after = two[1] ? ` After that, ${esc(two[1].q.corner.id)} (${esc(two[1].q.corner.name)}, ${sideOf(two[1].q.corner)}) is ${gap < 90 ? `only ${Math.round(gap)} m further on, so ${esc(two[0].q.corner.id)} has to set you up for it too.` : `${Math.round(gap / 10) * 10} m further on.`}` : '';
  return `${open ? `<span class="tag">${T.label}</span><span class="tag">Apex: ${T.apex.toLowerCase()}</span>` : ''}<p>${T.rule}</p><p class="sub">${T.why}</p>
    <h3>What comes next</h3><p>${esc(nx.text)}${after}</p><h3>Targets in this car</h3><p>${stop}Slowest point about ${A.spd(b.vmin)} ${A.spdUnit()}, and ${A.spd(b.vexit)} ${A.spdUnit()} just after the corner.</p>`;
}
function readyPanel() {
  const s = sec(); let h;
  if (s) h = `<h2>${esc(track.closed ? s.corner.id + ' ' + s.corner.name : track.name)}</h2><p class="sub">${esc(track.closed ? track.name : track.lesson)}</p>${briefing(s)}<div class="act">${btn('reset', 'Start')}${btn('plan', 'Plan my line first', 1)}${btn('watch', 'Watch the best lap', 1)}</div>`;
  else h = `<h2>${esc(track.name)}</h2><p class="sub">${esc(track.lesson)}</p><p>Fastest possible lap in this car: <b>${lapFmt(line.T)}</b></p>
    <div class="act">${btn('reset', 'Start a lap')}${btn('watch', 'Watch the best lap', 1)}</div>${track.real ? '<p class="sub">Built from published length, width and corner descriptions, not a survey. The shape and corner speeds are close, but distances are approximate.</p>' : ''}
    <h3>Corners</h3><div class="rows">${secs.map(q => `<button data-sec="${q.k}"><span>${esc(q.corner.id)} ${esc(q.corner.name)}<small>${TYPES[q.corner.type].label}. Apex: ${TYPES[q.corner.type].apex.toLowerCase()}</small></span></button>`).join('')}</div>`;
  panel(h);
}
const lossBar = r => { const t = Math.max(0.001, r.lineLoss + r.driveLoss); return `<div class="split" role="img" aria-label="Line ${r.lineLoss.toFixed(2)} s, driving ${r.driveLoss.toFixed(2)} s"><i style="background:var(--best);flex:${r.lineLoss / t}"></i><i style="background:var(--you);flex:${r.driveLoss / t}"></i></div><div class="key"><span><i style="background:var(--best)"></i>Your line <b>${sgn(r.lineLoss)}</b></span><span><i style="background:var(--you)"></i>How you drove it <b>${sgn(r.driveLoss)}</b></span></div>`; };
// Small cars seen from above, nose up: circle size is the weight on that tyre.
function weightHtml(r) {
  const P = A.weightPoints(r), pc = v => Math.round(v * 100) + '%', t = P.find(p => p.name === 'Turn-in'), diff = t.best - t.you;
  const cars = P.map(p => `<figure><svg viewBox="0 0 76 100" role="img" aria-label="${p.name}: ${pc(p.you)} of the weight on the front tyres"><rect x="25" y="14" width="26" height="72" rx="9" fill="none" stroke="#8b938c" stroke-width="2"/><path d="M31 32h14" stroke="#8b938c" stroke-width="2"/>${p.fz.map((f, i) => `<circle cx="${i % 2 ? 57 : 19}" cy="${i < 2 ? 27 : 73}" r="${Math.max(1.5, 9 * Math.min(2, f / car.fz0)).toFixed(1)}" fill="#d9620a" fill-opacity=".85"/>`).join('')}</svg><figcaption><b>${p.name}</b>${pc(p.you)} front${p.best == null ? '' : `<small>Best ${pc(p.best)}</small>`}</figcaption></figure>`).join('');
  const say = r.best.brakeS == null ? 'This corner is taken with little or no brake, so the weight mostly moves from side to side.' : diff > 0.04 ? `At turn-in you had less weight on the front tyres than the best lap, so they had less grip to turn the car. ${r.best.brakeEndS - r.best.turnS > 6 ? 'Keep a little more brake on as you turn.' : 'Turn while the nose is still loaded from braking.'}` : diff < -0.04 ? 'At turn-in you had more weight on the front than the best lap. Ease off the brake a little more before you turn.' : 'Your weight at turn-in matches the best lap.';
  return `<h3>Where the weight was</h3><div class="wt">${cars}</div><p class="sub">${say} Bigger circles carry more weight. ${$('charts').hidden ? '' : 'Move along the traces to see it on the car.'}</p>`;
}
function gripHtml(r) {
  const g = A.gripShare(r); if (!g) return ''; const p = { under: Math.round(g.under / g.T * 100), past: Math.round(g.past / g.T * 100) }; p.at = 100 - p.under - p.past;
  const say = p.past >= 25 ? 'Past the limit the tyres slide and the car will not turn any tighter. Slow a little more before you turn, or ease the pedal you are on.' : p.under >= 45 ? 'There was grip left over. You can carry more speed or use the pedals more.' : 'You kept the tyres close to their limit for most of the corner.';
  const cols = [['under', '#a9b1aa', 'Grip to spare'], ['at', '#d9a400', 'At the limit'], ['past', '#c22d1a', 'Sliding']];
  return `<h3>How close to the limit</h3><div class="split" role="img" aria-label="${cols.map(c => `${c[2]} ${p[c[0]]}%`).join(', ')}">${cols.filter(c => p[c[0]] > 0).map(c => `<i style="background:${c[1]};flex:${p[c[0]]}"></i>`).join('')}</div><div class="key">${cols.map(c => `<span><i style="background:${c[1]}"></i>${c[2]} <b>${p[c[0]]}%</b></span>`).join('')}</div><p class="sub">${say}</p>`;
}
function reportBody(r) {
  const f = r.findings, p = r.phases, worst = Object.entries(p).sort((a, b) => b[1] - a[1])[0];
  const first = f[0] && (r.grade > 0 || !r.clean) ? `<div class="first"><small>Fix this first</small><h3>${f[0].title}</h3><p>${f[0].detail}</p><p class="do">${f[0].fix}</p><small>Sheet ${String(f[0].sheet).padStart(2, '0')}, ${f[0].sheetName}</small></div>` : '<div class="first"><h3>Nothing left to fix here</h3><p>You are within a whisker of the best this car can do. Repeat it, or move to another corner.</p></div>';
  return `<div class="big g${r.grade}">${sgn(Math.abs(r.total) < 0.005 ? 0 : r.total)} s</div><p class="sub"><b class="g${r.grade}">${A.GRADES[r.grade]}.</b> Compared with the best possible${r.carry > 0.02 ? `, including ${r.carry.toFixed(2)} s you will lose on the straight that follows` : ''}.</p>
    ${lossBar(r)}${first}
    ${f.length > 1 ? `<h3>After that</h3>${f.slice(1, 4).map(x => `<div class="more"><b>${x.title}</b><p>${x.detail}</p><small>${x.fix}</small></div>`).join('')}` : ''}
    ${r.good.length ? `<h3>Already right</h3><p>${r.good.join(', ')}.</p>` : ''}
    ${gripHtml(r)}${weightHtml(r)}
    <h3>Where the time went</h3><table><tr><th>Way in</th><th>Middle</th><th>Way out</th></tr><tr>${['entry', 'mid', 'exit'].map((k, i) => `<td style="${i ? '' : 'text-align:left'}">${worst[0] === k && worst[1] > 0.03 ? '<b>' : ''}${sgn(p[k])} s</td>`).join('')}</tr></table>
    <h3>You and the best line</h3><table><tr><th>Point</th><th>You</th><th>Best</th><th>Difference</th></tr>${A.table(r).map(q => `<tr>${q.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
}
function history() {
  const h = store.get(histKey(), []), c = h.filter(q => q[1]).map(q => q[0]); if (h.length < 2) return '';
  const last = c.slice(-5), spread = last.length > 2 ? Math.max(...last) - Math.min(...last) : null;
  return `<h3>Your last ${h.length} attempts</h3><canvas class="dots"></canvas><p class="sub">${spread == null ? 'Get three clean runs to see how consistent you are.' : spread < 0.25 ? `Your last ${last.length} clean runs are within ${spread.toFixed(2)} s. That is consistent, so change one thing now.` : `Your last ${last.length} clean runs vary by ${spread.toFixed(2)} s. Aim to repeat the same run before pushing harder.`}</p>`;
}
function drawDots() { const cv = document.querySelector('.dots'); if (cv) dots(cv, store.get(histKey(), []).map(q => q[0])); }
function drillPanel() {
  const r = report, s = r.sec, next = G.secIdx + 1 < secs.length;
  panel(`<h2>${esc(track.closed ? s.corner.id + ' ' + s.corner.name : track.name)}</h2>${reportBody(r)}<div class="act">${btn('reset', 'Try again')}${lapReport ? btn('lap', 'Back to lap report', 1) : ''}${next ? btn('next', 'Next corner', 1) : ''}${btn('plan', 'Plan this corner', 1)}</div>${history()}<details><summary>About this corner</summary>${briefing(s)}</details>`); drawDots();
}
function lapPanel() {
  const L = lapReport, R = [...L.results].sort((a, b) => b.total - a.total), top = R[0], b = store.get(histKey() + '.b', null);
  panel(`<h2>${lapFmt(L.time)}</h2><p class="sub">Best possible ${lapFmt(L.ideal)}. You are ${sgn(L.loss)} s away.${b != null ? ` Your best clean lap is ${sgn(b)} s.` : ''}${L.clean ? '' : ' This lap left the track.'}</p>
    ${top && top.findings[0] ? `<div class="first"><small>Start here</small><h3>${esc(top.sec.corner.id)} ${esc(top.sec.corner.name)}, ${sgn(top.total)} s</h3><p>${top.findings[0].title}. ${top.findings[0].detail}</p><p class="do">${top.findings[0].fix}</p><div class="act"><button data-sec="${top.sec.k}" style="background:#fff;color:#1d2321">Practise ${esc(top.sec.corner.id)}</button></div></div>` : ''}
    <h3>Time lost by corner</h3><div class="rows">${R.map(r => `<button data-rep="${r.sec.k}"><span>${esc(r.sec.corner.id)} ${esc(r.sec.corner.name)}<small>${r.findings[0] ? r.findings[0].title : 'Nothing to fix'}</small></span><b class="t g${r.grade}">${sgn(r.total)}</b></button>`).join('')}</div>
    <div class="act">${btn('reset', 'Another lap')}</div>${history()}`); drawDots();
}
function panel(h, keep) { const p = $('panel'), y = p.scrollTop; p.innerHTML = h; p.scrollTop = keep ? y : 0; }

// ---------- Plan mode
let plan = null;
const pickKey = k => `pick.${track.id}.${k}`;
const pathOf = (k, h) => cur.paths?.turns[k]?.R[h]; // h: how far ahead that path looks
function openPlan() {
  if (G.secIdx < 0) G.secIdx = 0; const s = sec();
  const saved = store.get(`plan.${track.id}.${G.secIdx}`, null), pick = store.get(pickKey(G.secIdx), null);
  if (planGuide) planGuide = null;
  plan = { s, handles: saved || A.planHandles(track, s), show: (plan?.show && plan.s === s) || !!pick, drag: -1, touched: !!saved, pick, lap: plan?.track === track ? plan.lap : null, track };
  wantPaths(); framePlan(); scorePlan(); chips();
}
// How much road to show while planning: this corner, on to the next one, or everything.
const planViews = () => (secs.length > 1 ? [['corner', 'This corner'], ['next', secs.length > 2 ? 'Next two turns' : 'And the next'], ['all', 'Whole track']] : [['corner', 'This corner'], ['all', 'Whole track']]);
const planView = () => (planViews().some(v => v[0] === set.planView) ? set.planView : 'corner');
const nextSec = s => (s.k + 1 < secs.length ? { q: secs[s.k + 1], o: 0 } : track.closed && secs.length > 1 ? { q: secs[0], o: track.N } : null);
/** The turns after this one, up to two, with their distance along the lap. */
const turnsAhead = (s, n = 2) => { const o = []; for (let k = 1; k <= n && k < secs.length; k++) { const j = s.k + k; if (j < secs.length) o.push({ q: secs[j], o: 0 }); else if (track.closed) o.push({ q: secs[j - secs.length], o: track.N }); } return o; };
const sideOf = c => (c.dir > 0 ? 'left' : 'right');
function framePlan() {
  const v = planView(), s = plan.s, n = turnsAhead(s).pop(), top = 52;
  if (v === 'all') view.fit(0, track.N - 1, 40, 0, top); else view.fit(s.start, v === 'next' && n ? n.q.b + n.o + 24 : s.b + 30, 46, 0, top);
  $('views').innerHTML = planViews().map(([k, t]) => `<button data-v="${k}" aria-pressed="${k === v}">${t}</button>`).join('') + '<button data-v="fit" title="Fit to screen" aria-label="Fit to screen">Fit</button>';
}
function setPlanView(v) { if (v !== 'fit') { set.planView = v; store.set('set', set); } framePlan(); planPanel(); chips(); }
const savedPlan = k => (plan && k === plan.s.k ? (plan.touched ? plan.handles : null) : store.get(`plan.${track.id}.${k}`, null));
const pickOf = k => (plan && k === plan.s.k ? plan.pick : store.get(pickKey(k), null)), hOf = key => LOOK.findIndex(l => l.key === key);
/** Every corner planned so far, joined into one line. Corners not planned yet use the best line. */
function wholePlan() {
  if (plan.lap && cur.paths?.lap) { const L = cur.paths.lap[hOf(plan.lap) ? hOf(plan.lap) - 1 : 0]?.L; if (L) { const path = view.linePath(L); return { mine: L, done: [], path, drawn: path }; } }
  let n = Float64Array.from(line.n); const done = [], lim = usable(track, car), on = new Uint8Array(track.N), mark = (a, b) => { for (let i = a; i <= b; i++) if (track.closed || (i >= 0 && i < track.N)) on[wrap(i)] = 1; };
  secs.forEach((s, k) => {
    const h = savedPlan(k), p = pickOf(k), P = p && pathOf(k, hOf(p));
    if (P) { // a ready-made path carries on into the next turns, unless those have a ready-made path too
      const nx = nextSec(s), fade = nx && pickOf(nx.q.k) ? [s.b, Math.max(s.b + 12, nx.q.a + nx.o)] : null;
      for (let j = 0; j < track.N; j++) { const i = s.start - 40 + j, w = wrap(i); if (!track.closed && (i < 0 || i >= track.N)) continue; const u = fade ? Math.max(0, Math.min(1, (i - fade[0]) / (fade[1] - fade[0]))) : 0; n[w] = Math.max(-lim, Math.min(lim, n[w] + (P.n[w] - line.n[w]) * (1 - u * u * (3 - 2 * u)))); }
      done.push(k); mark(s.start, s.b);
    } else if (h && !p) { n = ownOffsets(n, h, k); done.push(k); mark(h[0].i - 22, h[h.length - 1].i + 22); }
  });
  const mine = evaluate(track, env, n); return { mine, done, path: view.linePath(mine), drawn: view.linePath(mine, 0, track.closed ? track.N : track.N - 1, i => on[i]) };
}
/** Your own line. If it began as a ready-made path, the points bend that path rather than replace it. */
function ownOffsets(n, handles, k) {
  const lim = usable(track, car), key = store.get(`base.${track.id}.${k}`, null), B = key && pathOf(k, hOf(key));
  if (!B) return A.planOffsets(track, { n }, handles, lim);
  const d = A.planOffsets(track, { n: new Float64Array(track.N) }, handles.map(h => ({ i: h.i, n: h.n - B.n[wrap(h.i)] })), 2 * lim);
  return n.map((v, i) => Math.max(-lim, Math.min(lim, v + B.n[i] - line.n[i] + d[i])));
}
const planCost = L => { const ref = split(track, secs, line); return split(track, secs, L).map((t, k) => t - ref[k]); };
function scorePlan(quiet) {
  const given = plan.pick ? pathOf(plan.s.k, hOf(plan.pick)) : evaluate(track, env, ownOffsets(line.n, plan.handles, plan.s.k)), near = turnsAhead(plan.s).pop();
  plan.r = A.scorePlan({ track, car, env, line, ped, sec: plan.s, handles: plan.handles, given });
  plan.path = view.linePath(plan.r.mine, plan.s.start - 25, (plan.pick || store.get(`base.${track.id}.${plan.s.k}`, null)) && near ? near.q.b + near.o + 20 : plan.s.b + 45);
  plan.all = wholePlan();
  if (!quiet) planPanel(true); else { const b = document.querySelector('#plg'); if (b) b.textContent = sgn(plan.r.total) + ' s'; }
}
/** Choose a ready-made path for this turn, or null for your own line. */
function choosePath(key) {
  plan.pick = key; store.set(pickKey(plan.s.k), key); if (key) plan.show = true;
  scorePlan(); chips();
}
/** Grab a point on a ready-made path: your own line starts from there. */
function ownFromPick() {
  const L = pathOf(plan.s.k, hOf(plan.pick)); if (L) plan.handles.forEach(h => { h.n = L.n[wrap(h.i)]; });
  store.set(`base.${track.id}.${plan.s.k}`, plan.pick); plan.pick = null; store.set(pickKey(plan.s.k), null); plan.touched = true;
}
const planLine = () => plan.r.mine;
const lossTag = (v, same) => `<b class="t g${v < 0.03 ? 0 : v < 0.2 ? 1 : v < 0.5 ? 2 : 3}">${v < 0.005 || same === 'best' ? 'Best' : sgn(v)}</b>`;
/** Names for the four paths, using the real turn numbers. */
function pathNames(s) {
  const me = esc(s.corner.id), n = turnsAhead(s).map(t => esc(t.q.corner.id));
  return [[`${me} only`, 'Fastest through this turn, ignoring what follows'], [`${me} and the run after it`, n[0] ? `As if the road stayed clear until ${n[0]}` : 'The turn and the straight that follows'], ...(n[0] ? [[`${me} with ${n[0]} in mind`, 'Gives up what it must here to be right for the next turn']] : []), ...(n[1] ? [[`${me} with ${n[0]} and ${n[1]} in mind`, 'Looks two turns ahead']] : [])];
}
function pathPicker(s) {
  const p = cur.paths?.turns[s.k], names = pathNames(s), sameAs = h => (p.same[h] === 'best' ? 'Same line as the best lap' : p.same[h] ? `Same line as “${names[hOf(p.same[h])]?.[0] || 'the best lap'}”` : names[h][1]);
  if (cur.paths?.failed && !p) return '';
  return `<h3>Pick a path</h3>${p ? `<div class="rows picks">${names.map((n, h) => `<button data-pick="${LOOK[h].key}" aria-pressed="${plan.pick === LOOK[h].key}"><span>${n[0]}<small>${sameAs(h)}</small></span>${lossTag(p.loss[h], p.same[h])}</button>`).join('')}<button data-pick="own" aria-pressed="${!plan.pick}"><span>My own line<small>Drag the white points</small></span></button></div>` : '<p class="sub">Working out the paths for this turn…</p>'}`;
}
/** Seconds gained or lost in this turn and the ones after it. */
function costRows(cost, k, only) {
  const rows = [0, 1, 2].map(j => (secs.length > j && (track.closed || k + j < secs.length) ? (k + j) % secs.length : -1)).filter(q => q >= 0), top = Math.max(0.08, ...rows.map(q => Math.abs(cost[q])));
  return `<div class="cost">${rows.map(q => { const v = cost[q], z = Math.abs(v) < 0.01; return `<span>${esc(secs[q].corner.id)}${q === k ? ' and its exit' : ''}</span><i><u style="${v < 0 ? 'right' : 'left'}:50%;width:${z ? 0 : (Math.abs(v) / top) * 50}%;background:var(--${v < 0 ? 'good' : 'bad'})"></u></i><b>${z ? 'No change' : sgn(v) + ' s'}</b>`; }).join('')}</div>`;
}
const metres = v => (v < 1 ? `${Math.round(v * 100)} cm` : `${v.toFixed(1)} m`);
/** In words: what decides the line through this turn. */
function impactText(s) {
  const p = cur.paths?.turns[s.k]; if (!p) return ''; const n = turnsAhead(s).map(t => esc(t.q.corner.id)), me = esc(s.corner.id), o = [];
  if (p.run.matters) o.push(`The run after ${me} shapes this line. Planning for it moves the car up to ${metres(p.run.move)} and saves ${p.run.gain.toFixed(2)} s.`);
  if (n[0]) o.push(p.one.matters ? `<b>${n[0]} changes the line here.</b> Allowing for it moves the car up to ${metres(p.one.move)} and saves ${p.one.gain.toFixed(2)} s.` : `${n[0]} does not change the line here by enough to matter.`);
  if (n[1]) o.push(p.two.matters ? `<b>${n[1]} matters here too.</b> It moves the car up to ${metres(p.two.move)} and saves ${p.two.gain.toFixed(2)} s.` : `${n[1]} makes no real difference${p.one.matters ? '' : ' either'}.`);
  return o.join(' ');
}
const linked = k => { const p = cur.paths?.turns[k]; return p && (p.one.matters || p.two.matters); };
function planOverview(keep) {
  const w = plan.all, d = w.mine.T - line.T, g = d < 0.05 ? 0 : d < 0.4 ? 1 : d < 1.2 ? 2 : 3, P = cur.paths, laps = P?.lap, cost = planCost(w.mine), ready = P ? P.turns.filter(Boolean).length : 0;
  const tie = secs.filter(s => linked(s.k)), names = [['solo', 'One turn at a time', 'Never thinks past the exit'], ['one', 'One turn ahead', 'Always sets up for the next turn'], ['two', 'Two turns ahead', 'Sets up for the next two']];
  const tag = s => { const p = P?.turns[s.k], n = turnsAhead(s).map(t => esc(t.q.corner.id)); return !p ? 'Working it out…' : p.one.matters && p.run.matters ? `<b>Set by ${n[0]} and the run to it</b>` : p.one.matters ? `<b>Set by ${n[0]}</b>, worth ${p.one.gain.toFixed(2)} s` : p.two.matters ? `<b>Set by ${n[1]}</b>, worth ${p.two.gain.toFixed(2)} s` : p.run.matters ? `Set by the run after it, worth ${p.run.gain.toFixed(2)} s` : 'Stands alone: nothing later changes it'; };
  panel(`<h2>Plan ${track.closed ? 'the lap' : 'the whole road'}</h2>
    <h3>Which turns affect each other</h3><p>${ready < secs.length ? `Working through the turns, ${ready} of ${secs.length} done…` : tie.length ? `${tie.map(s => `<b>${esc(s.corner.id)}</b>`).join(', ')} ${tie.length > 1 ? 'have lines' : 'has a line'} that a later turn changes, marked in amber on the map. The others you can plan one at a time, as long as you protect the run after them.` : 'In this car, no turn here changes the line through the one before it. Plan each turn with the run after it and you have the best lap.'}</p>
    <div class="rows">${secs.map(s => `<button data-plan="${s.k}" class="${linked(s.k) ? 'tied' : ''}"><span>${esc(s.corner.id)} ${esc(s.corner.name)}<small>${tag(s)}</small></span><small>${pickOf(s.k) ? 'Path picked' : savedPlan(s.k) ? 'Your line' : ''}</small></button>`).join('')}</div>
    ${laps?.length ? `<h3>Pick a path for the whole ${track.closed ? 'lap' : 'road'}</h3><div class="rows picks">${names.map(([k, t, sub], i) => `<button data-lap="${k}" aria-pressed="${plan.lap === k}"><span>${t}<small>${sub}</small></span>${lossTag(Math.max(0, laps[i].L.T - line.T), laps[i].L.T - line.T < 0.03 ? 'best' : '')}</button>`).join('')}<button data-lap="mine" aria-pressed="${!plan.lap}"><span>My plan<small>${w.done.length || plan.lap ? 'The turns you have planned, best line elsewhere' : 'Nothing planned yet, so this is the best line'}</small></span></button></div>` : ''}
    ${plan.lap || w.done.length ? `<div class="big g${g}">${sgn(Math.abs(d) < 0.005 ? 0 : d)} s</div><p class="sub">${plan.lap ? 'Compared with the best lap.' : `${w.done.length} of ${secs.length} planned.`} ${(() => { const q = cost.map((v, k) => [v, k]).filter(x => x[0] >= 0.03).sort((x, y) => y[0] - x[0]).slice(0, 3); return q.length ? `Most of it goes at ${q.map(([v, k]) => `${esc(secs[k].corner.id)} (${sgn(v)} s)`).join(', ')}.` : ''; })()}</p>` : ''}
    <div class="act">${btn('reveal', plan.show ? 'Hide best line' : 'Show best line')}${btn('watchplan', 'Watch it', 1)}${plan.lap || w.done.length ? btn('driveall', track.closed ? 'Drive this lap' : 'Drive it', 1) : ''}</div>`, keep);
}
function planPanel(keep) {
  if (planView() === 'all' && secs.length > 1) return planOverview(keep);
  const r = plan.r, s = plan.s, y = r.you, b = r.best, U = A.spdUnit(), g = r.total < 0.05 ? 0 : r.total < 0.2 ? 1 : r.total < 0.5 ? 2 : 3, own = !plan.pick, why = impactText(s);
  panel(`<h2>Plan ${esc(track.closed ? s.corner.id + ' ' + s.corner.name : track.name)}</h2><p class="sub">Pick a ready-made path, or drag the white points to draw your own. Times assume perfect driving, so you are comparing the lines alone.</p>
    ${pathPicker(s)}
    <div class="big g${g}" id="plg">${sgn(Math.abs(r.total) < 0.005 ? 0 : r.total)} s</div><p class="sub">${track.closed ? 'On the whole lap, compared with the best line' : 'Compared with the best line'}</p>
    ${secs.length > 1 && (!own || plan.touched) ? `<h3>What this path does further on</h3>${costRows(planCost(r.mine), s.k)}` : ''}
    ${why ? `<h3>Do later turns matter here?</h3><p>${why}</p>` : ''}
    <div class="act">${btn('reveal', plan.show ? 'Hide best line' : 'Show best line')}${btn('watchplan', 'Watch it', 1)}${btn('driveplan', 'Drive it', 1)}${own && plan.touched ? btn('clearplan', 'Start over', 1) : ''}</div>
    <table><tr><th></th><th>${own ? 'Your line' : 'This path'}</th><th>Best</th></tr><tr><td>Slowest speed (${U})</td><td>${A.spd(y.vmin)}</td><td>${plan.show ? A.spd(b.vmin) : '?'}</td></tr><tr><td>Speed after the corner (${U})</td><td>${A.spd(y.vexit)}</td><td>${plan.show ? A.spd(b.vexit) : '?'}</td></tr></table>
    ${!own ? '' : g === 0 ? '<div class="first"><h3>That is the line</h3><p>There is almost nothing left in it. Now go and drive it.</p></div>' : r.findings[0] ? `<div class="first"><small>Biggest thing to change</small><h3>${r.findings[0].title}</h3><p>${plan.show ? r.findings[0].detail : r.findings[0].fix}</p></div>` : '<p>The shape is close. Smooth out any tight spots: the arc is only as fast as its tightest part.</p>'}
    <h3>About this turn</h3>${briefing(s)}`, keep);
}

// ---------- Watch: the best lap, or a planned path beside it, with the camera on it
let watch = null;
/** o: {L, name} for a path to follow next to the best lap, or nothing for the best lap alone. */
function openWatch(o = {}) {
  const from = G.mode === 'watch' ? watch.from : G.mode, s = sec(), solo = !o.L, L = o.L || line, near = s && turnsAhead(s).pop();
  const i0 = s && !o.lap ? (track.closed ? s.start - 15 : Math.max(0, s.start - 15)) : 0, i1 = s && !o.lap ? (solo || !near ? s.drillEnd : near.q.b + near.o + 25) : track.closed ? track.N : track.N - 1;
  const p = solo ? ped : A.idealPedals(track, car, L), st = solo ? state : A.idealState(track, car, env, L);
  watch = { from, o, solo, L, ped: p, state: st, name: o.name || 'Best lap', i0, i1, t: 0, rate: watch?.rate || 1, play: true, a: A.idealChannels(track, car, L, p, i0, i1), b: A.idealChannels(track, car, line, ped, i0, i1), path: solo ? null : view.linePath(L), hold: 0 };
  G.mode = 'watch'; body.dataset.mode = 'watch'; $('charts').hidden = true; $('hint').innerHTML = ''; $('toast').className = ''; report = null; run = null; setState('run'); view.clearSkids(); chips(); watchBar(); watchPanel(); camSnap = true;
  body.classList.toggle('solo', solo); $('hud').classList.toggle('vs', true); $('you').textContent = watch.name; $('besth').textContent = 'Best lap';
}
function closeWatch(go) { const f = watch?.from; watch = null; $('you').textContent = 'You'; $('besth').textContent = 'Best lap, same point'; if (go !== false) setMode(f && f !== 'watch' && f !== 'learn' ? f : 'drive'); }
function watchBar() {
  $('watchbar').innerHTML = `<button data-w="play" aria-label="${watch.play ? 'Pause' : 'Play'}">${watch.play ? 'Pause' : 'Play'}</button><input id="wpos" type="range" min="0" max="1000" value="0" aria-label="Position">${[0.25, 0.5, 1].map(r => `<button data-w="${r}" aria-pressed="${watch.rate === r}">${r === 1 ? '1×' : r === 0.5 ? '½×' : '¼×'}</button>`).join('')}<button data-w="close">Close</button>`;
}
function watchPanel() {
  const s = sec();
  panel(`<h2>Watch: ${esc(watch.name)}</h2><p class="sub">${watch.solo ? 'The fastest lap this car can do. The view follows it, and the panel shows what the driver is doing.' : 'The orange car takes this path and the purple one takes the best lap. They start level, so any gap comes from the path.'}</p>
    <div class="act">${btn('reset', watch.solo ? 'Drive it yourself' : 'Drive this path')}${btn('closewatch', 'Close', 1)}</div>${s && !watch.o.lap ? briefing(s) : ''}`);
}
function watchFrame(dt) {
  const w = watch, T = w.a.t[w.a.len - 1] - w.a.t[0];
  if (w.play) { if (w.t >= T) { w.hold += dt; if (w.hold > 1) { w.t = 0; w.hold = 0; camSnap = true; } } else w.t = Math.min(T, w.t + dt * w.rate); }
  if (document.activeElement !== $('wpos')) $('wpos').value = (w.t / T) * 1000;
  const spot = c => { const t = c.t[0] + w.t; let lo = 0, hi = c.len - 1; if (t >= c.t[hi]) lo = hi - 1; else while (hi - lo > 1) { const m = (lo + hi) >> 1; c.t[m] > t ? (hi = m) : (lo = m); } const j = lo + 1, f = Math.min(1, (t - c.t[lo]) / (c.t[j] - c.t[lo])), mix = k => c[k][lo] + (c[k][j] - c[k][lo]) * f; return { q: lo + f, i: wrap(w.i0 + Math.round(lo + f)), s: (w.i0 + lo + f) * track.ds, n: mix('n'), x: mix('x'), y: mix('y'), yaw: Math.atan2(c.y[j] - c.y[lo], c.x[j] - c.x[lo]) }; };
  const a = spot(w.a), b = spot(w.b);
  driveCam(dt, { s: a.s, n: a.n }, w.i0, w.i1); view.base();
  if (set.guide === 2) { view.stroke(guidePaths.all, COL.best, 2.5); if (w.solo) for (const p of guidePaths.brake) view.stroke(p, 'rgba(255,80,60,.42)', 3); }
  if (w.path) view.stroke(w.path, COL.you, 2.5);
  markers();
  const draw = (p, st, pd, color, ghost) => { if (set.weight) view.weights(p.x, p.y, p.yaw, car, st.fz.map(z => z[p.i]), null, null, ghost); view.car(p.x, p.y, p.yaw, car, { color, ghost, brake: pd.brk[p.i] > 0.05 }); };
  if (!w.solo) draw(b, state, ped, COL.best, true);
  draw(a, w.state, w.ped, w.solo ? COL.best : COL.you, false);
  if (set.ahead && secs.length > 1) aheadMap(a);
  $('tnow').textContent = lapFmt(w.t); reading('b', line, ped, state, b.i);
  if (w.solo) { $('tdelta').textContent = ''; $('tgap').textContent = ''; }
  else { const q = a.q | 0, d = w.a.t[q] - w.a.t[0] - (w.b.t[q] - w.b.t[0]), m = Math.round(b.s - a.s); $('tdelta').textContent = sgn(d); $('tdelta').style.color = d < 0.02 ? '#c3b0ff' : '#ffb27a'; $('tgap').textContent = Math.abs(m) < 1 ? 'Level' : `${Math.abs(m)} m ${m > 0 ? 'behind' : 'ahead'}`; reading('', w.L, w.ped, w.state, a.i); }
}
/** Fill one readings panel from a solved line at station i. */
function reading(id, L, pd, st, i) {
  $(id + 'spd').textContent = A.spd(L.v[i]); $(id ? 'bb' : 'pb').style.transform = `scaleY(${pd.brk[i]})`; $(id ? 'bt' : 'pt').style.transform = `scaleY(${pd.thr[i]})`; $(id ? 'bw' : 'pw').style.transform = `translateX(${-st.steer[i] * 43}px)`;
  drawTyres($(id + 'tyres'), { fz: st.fz.map(a => a[i]), car, color: id ? null : '#d8ddd8' });
}

// ---------- Compare mode
const cmp = { drive: 'FWD', kw: 135, mass: 1150, mu: 1.15, busy: false, r: null };
function openCompare() { const c = specOf(G.carId); if (cmp.of !== specKey(c)) Object.assign(cmp, { of: specKey(c), drive: c.drive === 'FWD' ? 'RWD' : 'FWD', kw: c.kw, mass: c.mass, mu: c.mu }); cmp.r = null; comparePanel(); frameCompare(); runCompare(); }
const cmpSpec = () => ({ ...specOf(G.carId), id: 'custom', name: 'Car B', custom: true, drive: cmp.drive, kw: cmp.kw, mass: cmp.mass, mu: cmp.mu });
function frameCompare() { const s = sec(); s ? view.fit(s.a - 14, s.b + 16, 46) : frameLap(); }
let cmpT, cmpSeq = 0;
function runCompare() {
  clearTimeout(cmpT); const seq = ++cmpSeq; cmp.busy = true; cmpOut();
  cmpT = setTimeout(async () => {
    let r; try { r = await lineFor(G.trackId, cmpSpec()); } catch { r = null; }
    if (seq !== cmpSeq || G.mode !== 'compare') return; cmp.busy = false; cmp.r = r; if (r) cmp.path = view.linePath(r.line); cmpOut();
  }, 260);
}
function comparePanel() {
  const a = specOf(G.carId), sl = (k, t, lo, hi, st, u) => `<label class="fld"><span>${t}<b id="v-${k}">${u(cmp[k])}</b></span><input type="range" data-k="${k}" min="${lo}" max="${hi}" step="${st}" value="${cmp[k]}"></label>`;
  panel(`<h2>Compare cars</h2><p class="sub">Car A is your ${esc(a.name.toLowerCase())}. Change one thing on car B and see whether the best line moves.</p><p>Same car, but with:</p>
    <div class="act">${['RWD', 'FWD', 'AWD'].filter(d => d !== a.drive).map(d => `<button class="alt" data-q="${d}">${{ RWD: 'Rear drive', FWD: 'Front drive', AWD: 'All-wheel drive' }[d]}</button>`).join('')}<button class="alt" data-q="pow">Double power</button><button class="alt" data-q="light">25% lighter</button></div>
    <div id="cmpout"></div><h3>Car B</h3>
    <div class="fld"><span>Driven wheels</span><div class="seg">${Object.keys(DRIVE).map(d => `<button data-d="${d}" aria-pressed="${cmp.drive === d}">${{ RWD: 'Rear', FWD: 'Front', AWD: 'All' }[d]}</button>`).join('')}</div></div>
    ${sl('kw', 'Power', 60, 600, 5, hp)}${sl('mass', 'Weight', 600, 2200, 10, kg)}${sl('mu', 'Tyre grip', 0.8, 1.6, 0.05, v => v.toFixed(2) + ' g')}
    <div class="act">${btn('drivecustom', 'Drive car B')}</div>`); cmpOut();
}
const hp = v => `${Math.round(v * 1.341)} hp`, kg = v => (A.units.metric ? `${v} kg` : `${Math.round(v * 2.2046 / 10) * 10} lb`);
function cmpOut() {
  const o = $('cmpout'); if (!o) return;
  if (cmp.busy || !cmp.r) { o.innerHTML = cmp.busy ? '<p class="sub">Working out the best line for car B…</p>' : '<p>Could not work out car B. Try different settings.</p>'; $('legend').innerHTML = ''; return; }
  const B = cmp.r, L2 = B.line, lim = usable(track, car), rows = secs.map((s, k) => {
    const f = (l, p, c, q) => A.features(track, A.idealChannels(track, c, l, p, q.start, q.end), q, lim);
    const a = f(line, ped, car, s), b = f(L2, B.ped, B.car, { ...s }), t = l => { const g = i => l.t[wrap(i)] + (track.closed ? Math.floor(i / track.N) * l.T : 0); return g(s.end) - g(s.start); };
    let dev = 0; for (let i = s.a - 12; i <= s.b + 14; i++) dev = Math.max(dev, Math.abs(L2.n[wrap(i)] - line.n[wrap(i)]));
    return { s, k, dt: t(L2) - t(line), dap: Math.round(b.apexS - a.apexS), dv: A.spd(b.vmin) - A.spd(a.vmin), dfull: Math.round(b.fullS - a.fullS), dev };
  });
  const pick = G.secIdx >= 0 ? rows[G.secIdx] : [...rows].sort((p, q) => q.dev - p.dev)[0], dT = L2.T - line.T;
  const say = pick.dev < 0.5 ? 'The best line barely moves here. The time difference comes from how fast each car can drive nearly the same path.' : `The lines are up to ${pick.dev.toFixed(1)} m apart${G.secIdx < 0 ? ` at ${pick.s.corner.id}` : ''}. ${pick.dap >= 4 ? `Car B wants an apex about ${pick.dap} m later` : pick.dap <= -4 ? `Car B wants an apex about ${-pick.dap} m earlier` : 'The apex stays in the same place'}${pick.dv <= -1 ? `, with ${-pick.dv} ${A.spdUnit()} less at the slowest point.` : pick.dv >= 1 ? `, with ${pick.dv} ${A.spdUnit()} more at the slowest point.` : '.'}`;
  o.innerHTML = `<div class="first"><small>${G.secIdx < 0 || !track.closed ? 'Best possible time, B compared with A' : 'Best possible lap, B compared with A'}</small><h3>${sgn(dT)} s</h3><p>${say}</p></div>
    <table><tr><th>Corner</th><th>Time</th><th>Apex</th><th>Slowest</th><th>Lines apart</th></tr>${rows.map(r => `<tr><td>${esc(r.s.corner.id)}</td><td>${sgn(r.dt)}</td><td>${Math.abs(r.dap) < 4 ? 'same' : `${Math.abs(r.dap)} m ${r.dap > 0 ? 'later' : 'earlier'}`}</td><td>${r.dv ? sgn(r.dv, 0) : 'same'}</td><td>${r.dev.toFixed(1)} m</td></tr>`).join('')}</table>
    <p class="sub" style="margin-top:8px">Both cars use the same tyres, weight balance and gearing unless you change them, so only your change shows. Gear changes and wheelspin are not modelled here.</p>`;
  $('legend').innerHTML = `<span><i style="background:${COL.best}"></i>Car A</span><span><i style="background:${COL.you}"></i>Car B</span>`;
}

// ---------- Techniques
function learnPanel() {
  panel(`<h2>Techniques</h2><p class="sub">Pick what sounds like your driving, or read through the ideas. Each one opens a corner to practise it on.</p>
    <h3>What does it feel like?</h3><div class="rows">${SYMPTOMS.map(s => `<button data-track="${s[2]}"><span>${s[0]}<small>${s[1]}</small></span></button>`).join('')}</div>
    <h3>The ideas</h3>${TECH.map(t => `<details><summary>${t.t}</summary><p><b>${t.a}</b></p><p>${t.b}</p><button class="btn alt" style="margin-top:9px" data-track="${t.d}">Practise on ${esc(trackList().find(q => q.id === t.d).name)}</button></details>`).join('')}
    <p class="sub" style="margin-top:14px">Sheet numbers refer to the QuickerLaps Essential 12 cheat sheets, at quickerlaps.com.</p>`);
}

// ---------- Mode, chips, selects
function setMode(m) {
  if (watch) closeWatch(false);
  G.mode = m; body.dataset.mode = m; $('charts').hidden = true; $('legend').innerHTML = ''; $('hint').innerHTML = ''; hover = -1;
  document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  setState('ready'); report = null; run = null;
  if (m === 'plan') openPlan();
  else if (m === 'compare') { openCompare(); chips(); }
  else { chips(); reset(); setState('ready'); m === 'learn' ? learnPanel() : readyPanel(); if (m === 'learn') frameLap(); else hintStart(); }
}
function hintStart() { $('hint').innerHTML = G.mode !== 'drive' ? '' : body.classList.contains('touch') ? (set.pedals === 'auto' ? 'Touch the brake to start' : 'Hold the gas to start') : '<b>Throttle to start.</b> Arrow keys or WASD, or a controller'; }
function chips() {
  const h = secs.map((s, k) => { const b = store.get(`h2.${track.id}.${specKey(specOf(G.carId))}.${k}.b`, null); return `<button data-sec="${k}" aria-pressed="${G.secIdx === k && !(G.mode === 'plan' && secs.length > 1 && planView() === 'all')}">${esc(track.closed || secs.length > 1 ? s.corner.id : s.corner.name)}${b != null ? `<small title="Your best">${sgn(b)}</small>` : ''}</button>`; }).join('');
  $('corners').innerHTML = (secs.length > 1 && G.mode !== 'plan' ? `<button data-sec="-1" aria-pressed="${G.secIdx < 0}">${track.closed ? 'Full lap' : 'Whole thing'}</button>` : '') + h;
}
function fillSelects() {
  const L = trackList(); $('track').innerHTML = ['Lessons', 'Circuits'].map(g => `<optgroup label="${g}">${L.filter(t => t.group === g).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</optgroup>`).join(''); $('track').value = G.trackId;
  const d = { RWD: 'rear drive', FWD: 'front drive', AWD: 'all-wheel drive' };
  $('car').innerHTML = Object.values(CARS).map(c => `<option value="${c.id}">${c.name}, ${d[c.drive]}, ${hp(c.kw)}</option>`).join('') + (customSpec ? `<option value="custom">Car B, ${d[customSpec.drive]}, ${hp(customSpec.kw)}</option>` : ''); $('car').value = G.carId;
}
function pickSec(k) { G.secIdx = k; if (G.mode === 'watch') { openWatch(); return; } if (G.mode === 'plan') openPlan(); else if (G.mode === 'compare') { chips(); frameCompare(); cmpOut(); } else { if (G.mode === 'learn') G.mode = 'drive'; setMode('drive'); } }
function pickTrack(id, mode = G.mode) { G.trackId = id; G.secIdx = getTrack(id).corners.length > 1 ? -1 : 0; G.mode = mode; load(); }

// ---------- Settings
function settings() {
  const seg = (k, o) => `<div class="seg">${o.map(([v, t]) => `<button data-set="${k}" data-v="${v}" aria-pressed="${String(set[k]) === String(v)}">${t}</button>`).join('')}</div>`;
  const map = input.pad && store.get('pads', {})[input.pad];
  $('settings').innerHTML = `<h3>Driving help</h3>${seg('assist', Object.entries(ASSISTS).map(([k, a]) => [k, a.label]))}<p>Full help keeps the car stable and stops the pedals overpowering the tyres. With no help you can lock wheels and spin.</p>
    ${body.classList.contains('touch') ? `<h3>Phone pedals</h3>${seg('pedals', [['hold', 'Hold'], ['auto', 'Auto gas'], ['slide', 'Slide'], ['size', 'Finger size']])}<p>${{ hold: 'Hold a pedal and it goes down smoothly by itself. Let go and it eases off. Roll your thumb across to swap pedals.', auto: 'The gas is worked for you, so you only steer and brake. Best for learning lines and braking points.', slide: 'How high you press sets how hard the pedal goes down.', size: 'Experimental: a fingertip presses lightly and a flat thumb presses fully. Set it up below first.' }[set.pedals]}</p>${set.pedals === 'size' ? '<div id="sizepad">Press here with a fingertip, then flat<u></u></div><p id="sizeout" role="status">' + (store.get('size', null) ? 'Already set up. Press again to redo it.' : 'Not set up yet, so pedals work like Hold.') + '</p>' : ''}` : ''}
    <h3>Line on the road</h3>${seg('guide', [[2, 'Full line'], [1, 'Markers'], [0, 'None']])}<p>Red is braking, and it fades where you should ease off. Try markers once you know the corner.</p>
    <h3>Ghost car</h3>${seg('ghost', [[true, 'Show'], [false, 'Hide']])}<h3>Best-lap readings</h3>${seg('marks', [[true, 'Show'], [false, 'Hide']])}<p>A second panel with the best lap's speed, pedals, steering and weight at the same point on the road. It works with the ghost car hidden too.</p>
    <h3>While driving</h3>${seg('full', [[true, 'Big view'], [false, 'Keep panels']])}<p>Big view hides the menus and side panel until you finish. Zoom with + and −, or the mouse wheel.</p>
    <h3>Turns ahead</h3>${seg('ahead', [[true, 'Show'], [false, 'Hide']])}<p>A small map of this turn and the next two while you drive.</p>
    <h3>Sliding warning</h3>${seg('warn', [[true, 'Show'], [false, 'Hide']])}<p>A note beside the car when the tyres go past their limit, with what to ease.</p>
    <h3>Weight on the car</h3>${seg('weight', [[true, 'Show'], [false, 'Hide']])}<p>Circle size is the weight on each tyre. Gold is at the limit of grip, which is where you want to be. Red is past it, and sliding.</p>
    <h3>View</h3>${seg('camera', [['heading', 'Turns with the road'], ['fixed', 'Never turns']])}<p>Either way, steering and pedals do not move the view.</p>
    <h3>Units</h3>${seg('metric', [[false, 'mph'], [true, 'km/h']])}
    <h3>Controller</h3><p id="padname">${input.pad ? 'Connected: ' + esc(input.pad.replace(/\(.*/, '')) + (map ? ' (custom set-up)' : '') : 'Plug one in and press any button.'}</p>
    <div class="keys"><b>Left stick</b><span>Steer</span><b>Right trigger</b><span>Throttle</span><b>Left trigger</b><span>Brake</span><b>A or Start</b><span>Restart</span><b>D-pad, bumpers</b><span>Previous or next corner</span><b>Y / X / Back</b><span>Line / ghost car / view</span></div>
    <div class="act"><button class="alt" data-cal="1">Set up a wheel or other controller</button>${map ? '<button class="alt" data-cal="0">Use standard set-up</button>' : ''}</div><p id="cal" role="status" style="color:var(--ink);font-weight:600"></p>
    <h3>Mouse steering</h3>${seg('mouse', [[false, 'Off'], [true, 'On']])}<p>Left and right steers. Up is throttle, down is brake.</p>
    <h3>Keys</h3><div class="keys"><kbd>R</kbd><span>Restart (Space also works)</span><kbd>N</kbd><span>Next corner. <kbd>B</kbd> goes back</span><kbd>L</kbd><span>Line on the road</span><kbd>G</kbd><span>Ghost car on or off</span><kbd>H</kbd><span>Watch the best lap</span><kbd>F</kbd><span>Big view on or off</span><kbd>+</kbd><span>Zoom in. <kbd>−</kbd> zooms out</span><kbd>V</kbd><span>View</span></div>`;
  sizeTest();
}
function change(k, v) {
  set[k] = v; store.set('set', set); tools(); A.units.metric = set.metric; input.mouseOn = set.mouse; pedalSetup(); if (k === 'pedals' && G.state === 'ready' && G.mode === 'drive') hintStart(); document.querySelectorAll('.unit').forEach(e => { e.textContent = A.spdUnit(); });
  if (k === 'assist' && run && G.state !== 'done') { reset(); setState('ready'); }
  if (k === 'metric') { fillSelects(); if (G.mode === 'compare') comparePanel(); else if (G.mode === 'plan') planPanel(); else if (G.state === 'done') { report ? drillPanel() : lapPanel(); } else if (G.mode === 'drive') readyPanel(); redraw?.(); }
  if (!$('settings').hidden) settings();
}

function pedalSetup() { input.pedals = set.pedals; input.sizeRange = store.get('size', null); body.dataset.pedals = set.pedals; }
/** Finger-size test: does this phone report how much finger is down, and how far does it range? */
function sizeTest() {
  const n = $('sizepad'); if (!n) return; let lo = Infinity, hi = 0;
  const read = e => { const r = input.radius(e); lo = Math.min(lo, r); hi = Math.max(hi, r); n.querySelector('u').style.transform = `scaleX(${Math.min(1, r / 60)})`; $('sizeout').textContent = `Now ${r.toFixed(0)}, smallest ${lo.toFixed(0)}, largest ${hi.toFixed(0)}`; };
  n.addEventListener('touchstart', read, { passive: true }); n.addEventListener('touchmove', read, { passive: true });
  n.addEventListener('touchend', () => { if (hi - lo >= Math.max(4, lo * 0.25)) { store.set('size', [lo + (hi - lo) * 0.1, hi - (hi - lo) * 0.1]); input.sizeRange = store.get('size', null); $('sizeout').textContent = `Saved: light ${lo.toFixed(0)}, flat ${hi.toFixed(0)}. Try it on the pedals.`; } else $('sizeout').textContent = `Hardly any change (${lo.toFixed(0)} to ${hi.toFixed(0)}). Try once with a fingertip and once with your thumb flat. If it still does not move, your phone does not report it.`; });
}

function tools() {
  body.classList.toggle('full', set.full);
  for (const [t, on] of [['ghost', set.ghost], ['guide', set.guide > 0], ['full', set.full]]) document.querySelector(`#tools [data-t=${t}]`).setAttribute('aria-pressed', on);
}

// ---------- Actions
function action(a) {
  if (a === 'watch') { G.mode === 'watch' ? closeWatch() : openWatch(); }
  else if (a === 'closewatch' || (a === 'menu' && G.mode === 'watch')) closeWatch();
  else if (a === 'watchplan') { const all = planView() === 'all' && secs.length > 1, best = all ? !plan.lap && !plan.all.done.length : false, L = all ? plan.all.mine : planLine(), names = pathNames(plan.s); openWatch(best ? { lap: true } : { L, lap: all, drive: all ? plan.all.path : plan.path, name: all ? (plan.lap ? { solo: 'One turn at a time', one: 'One turn ahead', two: 'Two turns ahead' }[plan.lap] : 'My plan') : plan.pick ? names[hOf(plan.pick)][0].replace(/&amp;/g, '&') : 'My line' }); }
  else if (a === 'reset' && G.mode === 'watch') { const o = watch.o; if (o.lap) G.secIdx = secs.length > 1 ? -1 : 0; planGuide = o.drive ? { sec: G.secIdx, track: track.id, path: o.drive } : null; setMode('drive'); }
  else if (a === 'reset') { if (G.mode === 'drive') { $('hint').innerHTML = ''; reset(); } else if (G.mode === 'learn') setMode('drive'); }
  else if (a === 'guide') { change('guide', (set.guide + 2) % 3); toast(['Line hidden', 'Markers only', 'Full line'][set.guide]); }
  else if (a === 'ghost') { change('ghost', !set.ghost); toast(set.ghost ? 'Ghost car shown' : 'Ghost car hidden'); }
  else if (a === 'full') change('full', !set.full);
  else if (a === 'in' || a === 'out') { change('zoom', Math.max(0.6, Math.min(2.2, set.zoom * (a === 'in' ? 1.12 : 1 / 1.12)))); camSnap = true; }
  else if (a === 'camera') { change('camera', set.camera === 'heading' ? 'fixed' : 'heading'); }
  else if ((a === 'next' || a === 'prev') && secs) { const lo = secs.length > 1 && G.mode !== 'plan' ? -1 : 0, n = secs.length - lo; const playing = G.state === 'run'; pickSec(lo + ((G.secIdx - lo + (a === 'next' ? 1 : -1) + n) % n)); if (playing && G.mode === 'drive') reset(); }
  else if (a === 'menu') { if (G.mode === 'drive' && G.state === 'run') setMode('drive'); }
  else if (a === 'plan') { G.secIdx = Math.max(0, G.secIdx); setMode('plan'); }
  else if (a === 'lap') { G.secIdx = -1; report = null; setState('done'); $('legend').innerHTML = ''; $('charts').hidden = true; chips(); lapPanel(); frameLap(); }
  else if (a === 'reveal') { plan.show = !plan.show; planPanel(); }
  else if (a === 'driveall') { const path = plan.all.path; G.secIdx = secs.length > 1 ? -1 : 0; planGuide = { sec: G.secIdx, track: track.id, path }; setMode('drive'); }
  else if (a === 'clearplan') { plan.touched = false; store.set(`base.${track.id}.${G.secIdx}`, null); plan.handles = A.planHandles(track, plan.s); store.set(`plan.${track.id}.${G.secIdx}`, null); scorePlan(); chips(); }
  else if (a === 'driveplan') { const p = plan; setMode('drive'); run.plan = p.path; planGuide = { sec: G.secIdx, track: track.id, path: p.path }; }
  else if (a === 'drivecustom') { customSpec = cmpSpec(); store.set('custom', customSpec); G.carId = 'custom'; G.mode = 'drive'; load(); }
}
let planGuide = null;

function wire() {
  $('modes').onclick = e => { const m = e.target.dataset.m; if (m && secs) setMode(m); };
  $('track').onchange = e => { pickTrack(e.target.value); e.target.blur(); };
  $('car').onchange = e => { G.carId = e.target.value; load(); e.target.blur(); };
  $('corners').onclick = e => { const b = e.target.closest('[data-sec]'); if (b) { pickSec(+b.dataset.sec); b.blur(); } };
  $('reset').onclick = e => { action('reset'); e.currentTarget.blur(); };
  $('tools').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { action(b.dataset.t); b.blur(); } };
  $('stage').addEventListener('wheel', e => { if (G.mode !== 'drive' || G.state === 'done') return; e.preventDefault(); change('zoom', Math.max(0.6, Math.min(2.2, set.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.002)))); camSnap = true; }, { passive: false });
  $('watchbar').onclick = e => { const v = e.target.dataset.w; if (!v) return; if (v === 'close') return closeWatch(); if (v === 'play') watch.play = !watch.play; else watch.rate = +v; watchBar(); };
  $('watchbar').oninput = e => { const w = watch; w.t = (e.target.value / 1000) * (w.a.t[w.a.len - 1] - w.a.t[0]); w.play = false; camSnap = true; $('watchbar').querySelector('[data-w=play]').textContent = 'Play'; };
  $('watchbar').onchange = e => e.target.blur();
  $('menu').onclick = () => action('menu');
  $('gear').onclick = () => { const s = $('settings'); s.hidden = !s.hidden; $('gear').setAttribute('aria-expanded', !s.hidden); if (!s.hidden) settings(); };
  document.addEventListener('pointerdown', e => { if (!$('settings').hidden && !e.target.closest('#settings,#gear')) { $('settings').hidden = true; $('gear').setAttribute('aria-expanded', false); } });
  $('settings').onclick = e => { const b = e.target.closest('[data-set]'), c = e.target.closest('[data-cal]'); if (b) { const v = b.dataset.v; change(b.dataset.set, v === 'true' ? true : v === 'false' ? false : isNaN(v) ? v : +v); }
    if (c) { if (c.dataset.cal === '1') input.calibrate(t => { const el = $('cal'); if (el) el.textContent = t; }); else { const p = store.get('pads', {}); delete p[input.pad]; store.set('pads', p); settings(); } } };
  $('panel').onclick = e => {
    const q = e.target.closest('button'); if (!q) return; const d = q.dataset;
    if (d.a) action(d.a); else if (d.pick) choosePath(d.pick === 'own' ? null : d.pick); else if (d.lap) { plan.lap = d.lap === 'mine' ? null : d.lap; if (plan.lap) plan.show = true; scorePlan(); } else if (d.plan) { set.planView = 'next'; store.set('set', set); pickSec(+d.plan); } else if (d.sec) { pickSec(+d.sec); } else if (d.track) pickTrack(d.track, 'drive');
    else if (d.rep) { const r = lapReport.results.find(x => x.sec.k === +d.rep); G.secIdx = +d.rep; showReport(r, lapReport.samples); chips(); drillPanel(); }
    else if (d.d) { cmp.drive = d.d; comparePanel(); runCompare(); }
    else if (d.q) { const s = specOf(G.carId); Object.assign(cmp, { drive: s.drive, kw: s.kw, mass: s.mass, mu: s.mu }); if (d.q === 'pow') cmp.kw = Math.min(600, s.kw * 2); else if (d.q === 'light') cmp.mass = Math.round(s.mass * 0.075) * 10; else cmp.drive = d.q; comparePanel(); runCompare(); }
    q.blur();
  };
  $('panel').oninput = e => { const k = e.target.dataset.k; if (!k) return; cmp[k] = +e.target.value; $('v-' + k).textContent = { kw: hp, mass: kg, mu: v => v.toFixed(2) + ' g' }[k](cmp[k]); runCompare(); };
  const cv = $('view'), pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  $('views').onclick = e => { const v = e.target.dataset.v; if (v) { setPlanView(v); e.target.blur(); } };
  // Wheel or pinch zooms, dragging empty ground moves the map.
  const zoomAt = (x, y, f) => { const c = view.cam, [wx, wy] = view.toWorld(x, y); c.z = Math.max(0.12, Math.min(24, c.z * f)); const [nx, ny] = view.toWorld(x, y); c.x += wx - nx; c.y += wy - ny; };
  const touches = new Map(); let pan = null;
  cv.addEventListener('wheel', e => { if (G.mode !== 'plan' || !plan) return; e.preventDefault(); zoomAt(...pos(e), Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0035)); }, { passive: false });
  const labelAt = (x, y) => { let b = -1, d = 26; if (planView() === 'all') secs.forEach(s => { const [lx, ly] = view.toScreen(...labelPos(s)), q = Math.hypot(lx - x, ly - y); if (q < d) { d = q; b = s.k; } }); return b; };
  const near = (x, y) => { let b = -1, d = Math.min(30, view.cam.z * 9); if (planView() === 'all' && view.cam.z < 1.6) return -1; plan.handles.forEach((h, i) => { const [hx, hy] = view.toScreen(...hxy(h)), q = Math.hypot(hx - x, hy - y); if (q < d) { d = q; b = i; } }); return b; };
  cv.addEventListener('pointerdown', e => { if (G.mode !== 'plan') return; const [x, y] = pos(e); e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
    touches.set(e.pointerId, [x, y]); if (touches.size > 1) { plan.drag = -1; pan = null; return; }
    plan.drag = near(x, y); if (plan.drag >= 0 && plan.pick) { ownFromPick(); scorePlan(); } if (plan.drag < 0) pan = { x, y, moved: 0, mini: miniBox && x > miniBox.x && x < miniBox.x + miniBox.w && y > miniBox.y && y < miniBox.y + miniBox.h }; });
  cv.addEventListener('pointermove', e => {
    if (G.mode !== 'plan' || !plan) return; const [x, y] = pos(e);
    if (touches.size > 1 && touches.has(e.pointerId)) { // pinch
      const o = [...touches.entries()].find(t => t[0] !== e.pointerId)[1], p = touches.get(e.pointerId), was = Math.hypot(p[0] - o[0], p[1] - o[1]), now = Math.hypot(x - o[0], y - o[1]);
      touches.set(e.pointerId, [x, y]); if (was > 10) zoomAt((x + o[0]) / 2, (y + o[1]) / 2, now / was); return;
    }
    if (touches.has(e.pointerId)) touches.set(e.pointerId, [x, y]);
    if (pan) { const [ax, ay] = view.toWorld(pan.x, pan.y), [bx, by] = view.toWorld(x, y); pan.moved += Math.hypot(x - pan.x, y - pan.y); if (pan.moved > 5) { view.cam.x += ax - bx; view.cam.y += ay - by; } pan.x = x; pan.y = y; return; }
    if (plan.drag < 0) { cv.style.cursor = near(x, y) >= 0 ? 'grab' : labelAt(x, y) >= 0 ? 'pointer' : 'move'; return; }
    const H = plan.handles, i = plan.drag, [wx, wy] = view.toWorld(x, y), lim = usable(track, car); let best = 1e9, at = H[i].i;
    const lo = i ? H[i - 1].i + 3 : plan.s.start - 8, hi = i < H.length - 1 ? H[i + 1].i - 3 : plan.s.b + 36;
    for (let j = lo; j <= hi; j++) { const w = wrap(j), d = (track.x[w] - wx) ** 2 + (track.y[w] - wy) ** 2; if (d < best) { best = d; at = j; } }
    const w = wrap(at); H[i] = { i: at, n: Math.max(-lim, Math.min(lim, (wx - track.x[w]) * track.nx[w] + (wy - track.y[w]) * track.ny[w])) }; plan.touched = true; scorePlan(true);
  });
  const up = e => { touches.delete(e.pointerId); if (pan) { const p = pan; pan = null; if (p.moved <= 5) { const k = labelAt(p.x, p.y); if (k >= 0) { set.planView = 'next'; store.set('set', set); pickSec(k); } else if (p.mini) setPlanView('all'); } }
    if (plan?.drag >= 0) { plan.drag = -1; store.set(`plan.${track.id}.${G.secIdx}`, plan.handles); planPanel(); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  new ResizeObserver(() => { view.resize(); if (!secs) return; camSnap = true; if (G.mode === 'plan') framePlan(); else if (G.mode === 'compare') frameCompare(); else if (G.mode === 'learn') frameLap(); else if (G.state === 'done') { report ? frameReport() : frameLap(); redraw?.(); } }).observe($('stage'));
}
const hxy = h => { const w = wrap(h.i), P = plan.pick && pathOf(plan.s.k, hOf(plan.pick)), n = P ? P.n[w] : h.n; return [track.x[w] + n * track.nx[w], track.y[w] + n * track.ny[w]]; };

// ---------- Frame
let camSnap = true, lastT = 0, zoom = 6;
// The camera follows the road, not the car. Steering and pedals move the car
// across the screen; the view itself only turns when the track does (camera.js).
let rail = null, camN = 0;
function buildRail(band) {
  const N = track.N, r = Math.round(24 / track.ds), x = new Float64Array(N), y = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let X = 0, Y = 0, W = 0;
    for (let j = -r; j <= r; j++) if (track.closed || (i >= r && i < N - r)) { const q = wrap(i + j), e = Math.exp(-14 * (j / r) ** 2); X += e * track.x[q]; Y += e * track.y[q]; W += e; }
    x[i] = W ? X / W : track.x[i]; y[i] = W ? Y / W : track.y[i];
  }
  rail = { track, line, band, x, y, h: viewHeading(track, Float64Array.from(line.v, v => track.ds / Math.max(v, 3)), band) };
}
function driveCam(dt, at = { s: sim.loc.s, n: sim.loc.n }, from = run.sp, to = run.i1) {
  const band = viewBand(view.W, view.H); if (rail?.track !== track || rail.line !== line || Math.abs(rail.band - band) > 0.03) { buildRail(band); camSnap = true; }
  const small = Math.min(view.W, view.H) < 520, head = set.camera === 'heading';
  if (camSnap) { // one zoom for the whole run, wide enough for its fastest braking zone
    let top = 0; for (let i = from; i <= to; i++) top = Math.max(top, line.v[wrap(i)]);
    zoom = (head ? view.H : Math.min(view.W, view.H)) / (small ? 58 + top * 1.2 : 56 + top * 0.95) * set.zoom;
  }
  const f = Math.max(0, track.closed ? (((at.s / track.ds) % track.N) + track.N) % track.N : Math.min(track.N - 1, at.s / track.ds)), i = Math.floor(f), j = wrap(i + 1), u = f - i;
  const mix = a => a[i] + (a[j] - a[i]) * u, turn = Math.atan2(Math.sin(rail.h[j] - rail.h[i]), Math.cos(rail.h[j] - rail.h[i])), h = rail.h[i] + turn * u;
  // Only slide sideways if the car is well off the road, so it stays in view.
  const room = track.width / 2 + 3, over = Math.sign(at.n) * Math.max(0, Math.abs(at.n) - room);
  camN = camSnap ? over : camN + (over - camN) * (1 - Math.exp(-dt * 3));
  const lead = head ? 0 : 24, tx = mix(rail.x) - Math.sin(h) * camN + Math.cos(h) * lead, ty = mix(rail.y) + Math.cos(h) * camN + Math.sin(h) * lead;
  const rot = head ? Math.PI / 2 - h : 0, d = Math.atan2(Math.sin(rot - view.cam.rot), Math.cos(rot - view.cam.rot));
  const k = camSnap ? 1 : 1 - Math.exp(-dt * 6), kp = camSnap ? 1 : 1 - Math.exp(-dt * 14);
  view.cam = { x: view.cam.x + (tx - view.cam.x) * kp, y: view.cam.y + (ty - view.cam.y) * kp, z: zoom, rot: view.cam.rot + d * k, ox: 0, oy: head ? view.H * (small ? 0.16 : 0.27) : 0 };
  camSnap = false;
}
function markers() {
  const near = i => { const w = wrap(i), dx = track.x[w] - view.cam.x, dy = track.y[w] - view.cam.y; return dx * dx + dy * dy < 48400; };
  for (const s of secs) {
    s.f ||= A.features(track, A.idealChannels(track, car, line, ped, s.start, s.drillEnd), s, usable(track, car));
    const f = s.f, ti = Math.round(f.turnS / track.ds), side = -s.corner.dir;
    if (f.brakeS != null) for (const m of [150, 100, 50]) { const i = ti - Math.round(m / track.ds); if ((track.closed || i > 0) && i > (s.k ? secs[s.k - 1].b : -999) && near(i)) view.board(i, side, m); }
    if (!set.guide) continue;
    const lim = track.width / 2 + 0.5;
    if (near(ti)) view.cone(ti, side * lim, '#ffd84d');
    const ap = Math.round(f.apexS / track.ds); if (near(ap)) view.cone(ap, f.dir * lim, '#58c784');
    const ex = Math.round(f.exitS / track.ds); if (near(ex)) view.cone(ex, -f.dir * lim, '#fff');
  }
}
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min((now - lastT) / 1000 || 0, 0.1); lastT = now;
  if (!track || !line) return;
  if (G.mode === 'plan' || G.mode === 'compare' || G.mode === 'learn') { input.poll(dt); return drawStatic(); }
  if (G.mode === 'watch') { input.poll(dt); return watchFrame(dt); }
  if (!run) return;
  if (G.state === 'ready') { input.poll(dt); driveCam(dt); drawDrive(); if (input.active) { $('hint').innerHTML = ''; reset(); } return; }
  if (G.state === 'run') { physics(dt); if (G.state === 'run') { driveCam(dt); drawDrive(); hud(); return; } } else input.poll(dt);
  drawReview();
}
function drawStatic() {
  view.base(); view.clearSkids();
  if (G.mode === 'compare') { view.stroke(guidePaths.all, COL.best, 3); if (cmp.r && !cmp.busy) view.stroke(cmp.path, COL.you, 3); cornerLabels(); }
  else if (G.mode === 'learn') { view.stroke(guidePaths.all, COL.best, 2.5); cornerLabels(); }
  else {
    if (plan.show) view.stroke(guidePaths.all, COL.best, 3); if (!plan.lap || planView() !== 'all') view.stroke(plan.path, COL.plan, 3, plan.show ? [9, 6] : null);
    const all = planView() === 'all', z = view.cam.z;
    if (all) for (const s of secs) if (linked(s.k)) { const t = turnsAhead(s)[cur.paths.turns[s.k].one.matters ? 0 : 1]; view.stroke(view.linePath(track, s.a, t.q.b + t.o), 'rgba(240,180,41,.75)', 9); } view.stroke(plan.all.drawn, 'rgba(255,255,255,.75)', 2.5);
    if (!all || z >= 1.6) plan.handles.forEach((h, i) => view.dot(...hxy(h), plan.drag === i ? 12 : Math.min(9, 4 + z), '#fff'));
    if (secs.length > 1) for (const s of secs) if (all || s.k !== plan.s.k) view.label(...labelPos(s), s.corner.id, { size: 14, bg: linked(s.k) ? '#f0b429' : '#1d2321', fg: linked(s.k) ? '#1d2321' : '#fff' });
    if (all) runs();
    $('legend').innerHTML = `<span><i style="background:#fff;outline:1px solid #58605b"></i>${plan.pick || (all && plan.lap) ? 'This path' : 'Your line'}</span>${plan.show ? `<span><i style="background:${COL.best}"></i>Best</span>` : ''}`;
    arrow(all ? 0 : plan.s.start);
    const small = view.W < 620, side = small ? 104 : 176; miniBox = !all && (secs.length > 1) ? { x: 12, y: view.H - side - 12, w: side, h: side } : null;
    if (miniBox) view.mini(miniBox, plan.s.start, plan.s.b + 8);
  }
}
function arrow(i) { const w = wrap(i), q = wrap(i + 4); view.label(track.x[w], track.y[w], Math.abs(track.x[q] - track.x[w]) > Math.abs(track.y[q] - track.y[w]) !== (view.cam.rot > 1) ? ((view.cam.rot > 1 ? track.y[q] > track.y[w] : track.x[q] > track.x[w]) !== (view.cam.rot > 1) ? 'Start →' : '← Start') : 'Start', { size: 14 }); }
let miniBox = null;
const labelPos = s => { const i = wrap(Math.round((s.a + s.b) / 2)), o = -s.corner.dir * (track.width / 2 + 17 / view.cam.z); return [track.x[i] + o * track.nx[i], track.y[i] + o * track.ny[i]]; };
/** Lengths of the longer runs between corners: the ones that make an exit worth protecting. */
function runs() {
  secs.forEach(s => {
    const n = nextSec(s), end = n ? n.q.a + n.o : track.closed ? s.a + track.N : track.N - 1, m = (end - s.b) * track.ds; if (m < 150 || m * view.cam.z < 60) return;
    const i = wrap(Math.round((s.b + end) / 2)), o = s.corner.lastDir * (track.width / 2 + 20 / view.cam.z); view.label(track.x[i] + o * track.nx[i], track.y[i] + o * track.ny[i], `${Math.round(m / 10) * 10} m`, { size: 13, bg: 'rgba(251,250,246,.9)', fg: '#1d2321' });
  });
}
function cornerLabels() { if (!track.closed && secs.length < 2) return; for (const s of secs) { const i = wrap(Math.round((s.a + s.b) / 2)), o = -s.corner.dir * (track.width / 2 + 17 / view.cam.z); view.label(track.x[i] + o * track.nx[i], track.y[i] + o * track.ny[i], s.corner.id, { size: 14 }); } }
function idealAt(t) { // where the best-lap car is after t seconds from the clock start
  const T = ideal.t, t0 = T[run.i0 - run.sp] + t; if (t0 <= T[0]) return null; let lo = 0, hi = T.length - 1; if (t0 >= T[hi]) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; T[m] > t0 ? (hi = m) : (lo = m); }
  const f = (t0 - T[lo]) / (T[hi] - T[lo]); return { at: lo + f, x: ideal.x[lo] + (ideal.x[hi] - ideal.x[lo]) * f, y: ideal.y[lo] + (ideal.y[hi] - ideal.y[lo]) * f, yaw: Math.atan2(ideal.y[hi] - ideal.y[lo], ideal.x[hi] - ideal.x[lo]) };
}
const clock = () => { if (run.t0 == null) { const S = run.samples, q = S.length - 1; if (q > 0 && S[q].s >= run.i0 * track.ds) run.t0 = S[q].t - (S[q].s - run.i0 * track.ds) / Math.max(S[q].v, 1); } return run.t0 == null ? null : sim.t - run.t0; };
function drawDrive() {
  view.base();
  const pg = planGuide && planGuide.track === track.id && planGuide.sec === G.secIdx;
  if (pg) view.stroke(planGuide.path, COL.plan, 2.5, [10, 8]);
  else if (set.guide === 2) { view.stroke(guidePaths.all, COL.best, 2.5); for (const b of guidePaths.brake) view.stroke(b, 'rgba(255,80,60,.42)', 3); }
  markers(); view.trail(run.samples, 0, COL.you, 1.5);
  if (set.ghost && G.state === 'run') { const c = clock(), g = c != null && idealAt(c); if (g) { const i = wrap(run.sp + Math.round(g.at)); if (set.weight) view.weights(g.x, g.y, g.yaw, car, state.fz.map(a => a[i]), null, null, true); view.car(g.x, g.y, g.yaw, car, { color: COL.best, ghost: true, brake: ped.brk[i] > 0.05 }); } }
  if (set.weight) { const f = sim.ask[0] > PAST, b = sim.ask[1] > PAST; view.weights(sim.x, sim.y, sim.yaw, car, sim.fz, sim.use, [f, f, b, b]); }
  view.car(sim.x, sim.y, sim.yaw, car, { sim });
  if (set.ahead && secs.length > 1 && (G.state === 'run' || !body.classList.contains('touch'))) aheadMap();
  if (G.state === 'run' && set.warn) slideNote();
}
// This turn and the next two, on a small map that stays still until the turn is done.
function aheadMap(at = { s: sim.loc.s, x: sim.x, y: sim.y }) {
  const pos = (((at.s / track.ds) % track.N) + track.N) % track.N, s = secs.find(q => pos < q.b) || (track.closed ? secs[0] : null); if (!s) return;
  const lap = pos > s.b ? track.N : 0, then = turnsAhead(s), end = then.length ? then[then.length - 1] : { q: s, o: 0 };
  const touch = body.classList.contains('touch'), W = view.W, box = !touch ? { x: W - 246, y: 112, w: 230, h: 230 } : view.H < 480 ? { x: W - 322, y: 10, w: 122, h: 104 } : { x: W - 116, y: 168, w: 104, h: 136 };
  const m = Math.max(0, (s.a + lap - pos) * track.ds), mid = (q, o) => Math.round((q.a + q.b) / 2) + o;
  view.ahead(box, { i0: s.start - 6, i1: end.q.b + end.o + 10, now: [s.a, s.b], title: `${s.corner.id} ${sideOf(s.corner)}${m > 5 ? `, ${Math.round(m / 10) * 10} m` : ''}`, car: !lap && pos >= s.start - 6 ? [at.x, at.y] : null,
    turns: [{ i: mid(s, 0), text: s.corner.id, side: -s.corner.dir, now: true }, ...then.map(t => ({ i: mid(t.q, t.o), text: t.q.corner.id, side: -t.q.corner.dir }))] });
}
// Says which end is sliding and what frees it. Waits a moment before showing or
// going away, so brushing the limit does not make it flicker.
let note = { s: null, side: 1, want: null, since: 0, seen: 0 };
function slideNote() {
  const s = slide(sim), t = sim.t; if (t < note.since || t < note.seen) note = { s: null, side: 1, want: null, since: t, seen: t };
  if (s?.key !== note.want) { note.want = s?.key; note.since = t; }
  if (s && (note.s?.key === s.key || t - note.since > 0.12)) { if (!note.s) note.side = sim.steer < 0 ? -1 : 1; note.s = s; note.seen = t; }
  if (note.s && t - note.seen > 0.35) note.s = null;
  if (note.s) view.note(sim.x, sim.y, note.side, note.s.title, note.s.fix, body.classList.contains('touch') ? 142 : 8);
}
const gripNow = [0, 0];
function hud() {
  const c = clock(), at = sim.loc.s / track.ds + run.base * track.N;
  $('tnow').textContent = c == null ? '0.00' : lapFmt(Math.max(0, c));
  if (c != null) { const q = Math.max(0, Math.min(ideal.len - 2, at - run.sp)), i = q | 0, d = c - (ideal.t[i] + (ideal.t[i + 1] - ideal.t[i]) * (q - i) - ideal.t[run.i0 - run.sp]); $('tdelta').textContent = sgn(d); $('tdelta').style.color = d < 0.05 ? '#c3b0ff' : d < 0.4 ? '#8fe0ac' : '#ffb27a'; } else $('tdelta').textContent = '';
  // The best lap at this same point on the road, in its own panel.
  const show = set.marks, i = wrap(Math.round(at)), v = Math.hypot(sim.vx, sim.vy); $('hud').classList.toggle('vs', show);
  if (show) {
    reading('b', line, ped, state, i);
    const g = c != null && idealAt(c), m = g ? Math.round((run.sp + g.at - at) * track.ds) : null; $('tgap').textContent = m == null ? '' : Math.abs(m) < 2 ? 'Level' : `${Math.abs(m)} m ${m > 0 ? 'behind' : 'ahead'}`;
  } else $('tgap').textContent = '';
  $('spd').textContent = A.spd(v); $('pb').style.transform = `scaleY(${sim.brk})`; $('pt').style.transform = `scaleY(${sim.thr})`; $('pw').style.transform = `translateX(${-sim.steer * 43}px)`;
  for (const [k, id] of ['gf', 'gr'].entries()) {
    gripNow[k] += (sim.ask[k] - gripNow[k]) * 0.35; const g = Math.min(1.5, gripNow[k]), el = $(id);
    el.style.transform = `translateX(${(g / 1.5) * 100}%)`; el.parentNode.className = g > PAST ? 'past' : g >= LIMIT ? 'at' : '';
  }
  drawTyres($('tyres'), sim);
  const stuck = run.stuck > 1.6 || Math.abs(sim.loc.n) > 45; if (stuck !== run.told) { run.told = stuck; $('hint').innerHTML = stuck ? `Press <b>${body.classList.contains('touch') ? 'Restart' : input.source === 'controller' ? 'A' : 'R'}</b> to go again` : ''; }
}
function drawReview() {
  view.base(); view.stroke(guidePaths.all, COL.best, 3);
  if (!report) { view.trail(lapReport.samples, 0, COL.you, 2.5); for (const r of lapReport.results) { const s = r.sec, i = wrap(Math.round((s.a + s.b) / 2)), o = -s.corner.dir * (track.width / 2 + 20 / view.cam.z); view.label(track.x[i] + o * track.nx[i], track.y[i] + o * track.ny[i], `${s.corner.id} ${sgn(r.total)}`, { size: 14, bg: r.grade > 2 ? '#b9331f' : '#1d2321' }); } }
  else {
    const r = report, S = r.samples.filter(q => q.s >= r.ch.i0 * track.ds - 3 && q.s <= r.ch.i1 * track.ds + 3); view.trail(S, 0, COL.you, 3); view.trailWhere(S, q => q.gF > PAST || q.gR > PAST, '#e0301e', 6);
    const p = (ch, s) => { const q = Math.max(0, Math.min(ch.len - 1, Math.round(s / track.ds - ch.i0))); return [ch.x[q], ch.y[q]]; };
    for (const [ch, f, c] of [[r.I, r.best, COL.best], [r.ch, r.you, COL.you]]) for (const [s, t] of [[f.brakeS, 'B'], [f.turnS, 'T'], [f.apexS, 'A'], [f.fullS, 'F']]) if (s != null && s < r.ch.i1 * track.ds - 6) view.dot(...p(ch, s), view.W < 620 ? 7 : 9, c, t);
    if (hover >= 0) { view.dot(r.I.x[hover], r.I.y[hover], 7, COL.best, '', '#fff'); const c = r.ch, a = Math.max(0, hover - 1), b = Math.min(c.len - 1, hover + 1), yaw = Math.atan2(c.y[b] - c.y[a], c.x[b] - c.x[a]);
      view.weights(c.x[hover], c.y[hover], yaw, car, [c.w0[hover], c.w1[hover], c.w2[hover], c.w3[hover]]); view.car(c.x[hover], c.y[hover], yaw, car); }
  }
  if (!$('legend').innerHTML) $('legend').innerHTML = `<span><i style="background:${COL.you}"></i>You</span><span><i style="background:${COL.best}"></i>Best</span>${report ? '<span><i style="background:#e0301e;height:6px"></i>Sliding</span><span>B brake, T turn-in, A apex, F full throttle</span>' : ''}`;
}

// ---------- Start
view = makeView($('view'));
input = makeInput($('stage'), { onAction: a => { if (secs) action(a); }, getMap: id => store.get('pads', {})[id], saveMap: (id, m) => { store.set('pads', { ...store.get('pads', {}), [id]: m }); settings(); } });
input.drives = () => G.mode === 'drive'; input.mouseOn = set.mouse; pedalSetup(); input.waiting = () => G.state === 'ready';
addEventListener('gamepadconnected', e => { toast('Controller connected'); if (!$('settings').hidden) setTimeout(settings, 100); });
const touchy = on => { body.classList.toggle('touch', on); if (G.state === 'ready' && secs) hintStart(); };
touchy(matchMedia('(pointer:coarse)').matches && !matchMedia('(any-pointer:fine)').matches);
addEventListener('pointerdown', e => { if (e.pointerType === 'touch') touchy(true); }, true);
addEventListener('keydown', e => { if (KEYISH.test(e.code) && body.classList.contains('touch')) touchy(false); });
const KEYISH = /^(Arrow|Key[WASDR])/;
wire(); tools(); view.resize(); document.querySelectorAll('.unit').forEach(e => { e.textContent = A.spdUnit(); });
const last = store.get('last', null); if (last && trackList().some(t => t.id === last.trackId)) { G.trackId = last.trackId; G.carId = last.carId === 'custom' && !customSpec ? 'roadster' : last.carId; G.secIdx = getTrack(G.trackId).corners.length > 1 ? -1 : 0; }
try { presets = await (await fetch(new URL('../data/ideal.json?v=7f4a54f8', import.meta.url))).json(); } catch { presets = {}; }
await load(); requestAnimationFrame(frame);
if (new URLSearchParams(location.search).has('debug')) window.__t = { G, get sim() { return sim; }, get run() { return run; }, get line() { return line; }, get report() { return report; }, get lap() { return lapReport; }, get secs() { return secs; }, get track() { return track; }, get plan() { return plan; }, autopilot, view, physics, driveCam, get cmp() { return cmp; }, input };
