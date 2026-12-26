// Keyboard, game controller (or wheel), mouse and touch, merged into one input.
const KEYS = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dead = (v, d) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));

export function makeInput(stage, { onAction, getMap, saveMap }) {
  const down = {}, kb = { steer: 0, thr: 0, brk: 0 }, touch = { steer: 0, thr: 0, brk: 0, on: false }, mouse = { steer: 0, thr: 0, brk: 0 };
  const I = { mouseOn: false, source: 'keyboard', pad: null, active: false };
  addEventListener('keydown', e => {
    if (/SELECT|INPUT|TEXTAREA/.test(e.target.tagName) && KEYS[e.code]) return;
    if (KEYS[e.code]) { if (I.drives()) { down[KEYS[e.code]] = 1; e.preventDefault(); } return; }
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' && e.target.tagName === 'BUTTON' && e.target.id !== 'reset') return;
    const a = { KeyR: 'reset', Space: 'reset', KeyL: 'guide', KeyG: 'ghost', KeyV: 'camera', KeyN: 'next', KeyB: 'prev', Escape: 'menu', KeyH: 'watch', KeyF: 'full', Equal: 'in', NumpadAdd: 'in', Minus: 'out', NumpadSubtract: 'out' }[e.code];
    if (a) { onAction(a); e.preventDefault(); }
  });
  addEventListener('keyup', e => { if (KEYS[e.code]) down[KEYS[e.code]] = 0; });
  addEventListener('blur', () => { for (const k in down) down[k] = 0; });
  I.drives = () => true;

  stage.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !I.mouseOn) return;
    const r = stage.getBoundingClientRect(), y = (e.clientY - r.top) / r.height - 0.5;
    mouse.steer = clamp(((r.left + r.width / 2 - e.clientX) / r.width) * 3, -1, 1);
    mouse.thr = clamp((-y - 0.05) * 3.5, 0, 1); mouse.brk = clamp((y - 0.05) * 3.5, 0, 1);
  });

  const el = id => document.getElementById(id);
  const drag = (node, move, end) => {
    let id = null, x0 = 0;
    node.addEventListener('pointerdown', e => { id = e.pointerId; x0 = e.clientX; try { node.setPointerCapture(id); } catch { /* synthetic pointers */ } touch.on = true; I.source = 'touch'; move(e, x0); e.preventDefault(); });
    node.addEventListener('pointermove', e => { if (e.pointerId === id) move(e, x0); });
    for (const t of ['pointerup', 'pointercancel']) node.addEventListener(t, e => { if (e.pointerId === id) { id = null; end(); } });
  };
  const bar = (n, v) => { n.querySelector('u').style.transform = `scaleY(${v})`; };
  drag(el('tsteer'), (e, x0) => { touch.steer = clamp((x0 - e.clientX) / 62, -1, 1); el('tsteer').querySelector('u').style.transform = `translateX(${-touch.steer * 62}px)`; }, () => { touch.steer = 0; el('tsteer').querySelector('u').style.transform = ''; });
  // Pedals. 'hold': press anywhere and the pedal goes down by itself, let go and it
  // eases off. 'auto': the same, with the throttle worked for you. 'slide': height sets
  // the pedal. 'size': how much finger is on the glass sets it.
  // One thumb can roll from one pedal to the other without lifting.
  const area = el('touch'), onPads = new Map(); let contact = 0;
  I.pedals = 'hold'; I.waiting = () => false;
  const pedalAt = x => { if (I.pedals === 'auto') return 'brk'; const r = el('tgas').getBoundingClientRect(), q = el('tbrk').getBoundingClientRect(); return x > (q.right + r.left) / 2 ? 'thr' : 'brk'; };
  const height = (e, k) => { const r = el(k === 'brk' ? 'tbrk' : 'tgas').getBoundingClientRect(); return clamp(0.35 + (r.bottom - e.clientY) / r.height * 0.95, 0, 1); };
  for (const id of ['tbrk', 'tgas']) {
    const n = el(id), set = e => { const k = I.pedals === 'slide' ? (id === 'tbrk' ? 'brk' : 'thr') : pedalAt(e.clientX); onPads.set(e.pointerId, { k, v: I.pedals === 'slide' ? height(e, k) : 1 }); };
    n.addEventListener('pointerdown', e => { try { n.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ } touch.on = true; I.source = 'touch'; e.preventDefault(); if (I.pedals === 'auto' && I.waiting()) { touch.go = true; return; } set(e); });
    n.addEventListener('pointermove', e => { if (onPads.has(e.pointerId)) set(e); });
    for (const t of ['pointerup', 'pointercancel']) n.addEventListener(t, e => onPads.delete(e.pointerId));
  }
  /** Contact radius in CSS pixels, from the browser's touch events. */
  I.radius = e => { let r = 0; for (const t of e.targetTouches) r = Math.max(r, Math.sqrt((t.radiusX || 0) * (t.radiusY || 0))); return r; };
  for (const t of ['touchstart', 'touchmove']) area.addEventListener(t, e => { if (e.target.closest?.('#tbrk,#tgas')) contact = I.radius(e); }, { passive: true });
  I.sizeRange = null; // [light, flat], measured in Settings
  function pedals(dt) {
    let thr = 0, brk = 0; for (const h of onPads.values()) { if (h.k === 'thr') thr = Math.max(thr, h.v); else brk = Math.max(brk, h.v); }
    if (I.pedals === 'slide') { touch.thr = thr; touch.brk = brk; }
    else {
      const z = I.sizeRange, amt = I.pedals === 'size' && z ? clamp(0.25 + 0.75 * (contact - z[0]) / (z[1] - z[0]), 0.25, 1) : 1;
      const go = (k, on, up, dn) => { const to = on * amt; touch[k] += clamp(to - touch[k], -dn * dt, up * dt); };
      go('thr', thr, 4.5, 8); go('brk', brk, 6, 3.6);
    }
    bar(el('tbrk'), touch.brk); bar(el('tgas'), touch.thr);
  }

  // ---- Controller
  let held = {}, cal = null;
  const pads = () => [...(navigator.getGamepads?.() || [])].filter(Boolean);
  const read = (p, b) => (b.t === 'a' ? clamp((p.axes[b.i] - b.r) / (b.e - b.r || 1), 0, 1) : (p.buttons[b.i]?.value ?? 0));
  function pad() {
    const p = pads().find(q => q.axes.length || q.buttons.length); I.pad = p ? p.id : null;
    if (!p) return null;
    if (cal) { calibrate(p); return null; }
    const m = getMap(p.id), btn = i => p.buttons[i]?.pressed;
    const acts = m ? { [m.reset.i]: 'reset' } : { 0: 'reset', 9: 'reset', 3: 'guide', 2: 'ghost', 5: 'next', 4: 'prev', 15: 'next', 14: 'prev', 8: 'camera' };
    for (const i in acts) { const on = btn(i); if (on && !held[i]) onAction(acts[i]); held[i] = on; }
    let steer, thr, brk;
    if (m) { steer = read(p, { ...m.right, e: 2 * m.right.r - m.right.e }) - read(p, m.right); thr = read(p, m.thr); brk = read(p, m.brk); steer = dead(steer, 0.015); }
    else {
      steer = -dead(p.axes[0] || 0, 0.09); steer = Math.sign(steer) * Math.abs(steer) ** 1.35;
      thr = dead(p.buttons[7]?.value || 0, 0.03); brk = dead(p.buttons[6]?.value || 0, 0.03);
    }
    return { p, steer, thr: clamp(thr, 0, 1), brk: clamp(brk, 0, 1) };
  }
  const STEPS = [['right', 'Turn fully right and hold'], ['thr', 'Release, then press the throttle fully'], ['brk', 'Release, then press the brake fully'], ['reset', 'Release, then press a button to use for Restart']];
  /** Teach the app an unusual controller: watches what moves most at each prompt. */
  I.calibrate = say => { const p = pads()[0]; if (!p) { say('No controller found. Press any button on it first.'); return; } cal = { step: 0, rest: snap(p), map: {}, wait: 0, say, id: p.id, armed: true }; say(STEPS[0][1]); };
  const snap = p => ({ a: [...p.axes], b: p.buttons.map(b => b.value) });
  function calibrate(p) {
    const s = snap(p), [key, ] = STEPS[cal.step]; let best = null, d = 0;
    if (key !== 'reset') s.a.forEach((v, i) => { const e = Math.abs(v - cal.rest.a[i]); if (e > d) { d = e; best = { t: 'a', i, r: cal.rest.a[i], e: v }; } });
    s.b.forEach((v, i) => { const e = Math.abs(v - cal.rest.b[i]); if (e > d) { d = e; best = { t: 'b', i }; } });
    if (!cal.armed) { if (d < 0.15) cal.armed = true; return; }
    if (d < 0.4) { cal.wait = 0; cal.peak = 0; return; }
    if (d > cal.peak + 0.02) { cal.peak = d; cal.wait = 0; }
    if (++cal.wait < 35) return;
    cal.map[key] = best; cal.step++; cal.wait = 0; cal.peak = 0; cal.armed = false;
    if (cal.step === STEPS.length) { saveMap(cal.id, cal.map); cal.say('Controller saved.'); cal = null; } else cal.say(STEPS[cal.step][1]);
  }

  let lastRumble = 0;
  I.rumble = (strong, weak) => { const now = performance.now(); if (I.source !== 'controller' || now - lastRumble < 90) return; lastRumble = now; pads()[0]?.vibrationActuator?.playEffect?.('dual-rumble', { duration: 110, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => {}); };

  I.poll = dt => {
    pedals(dt);
    // Keys are on/off, so pedals and steering ramp like a quick foot and hand.
    const ramp = (k, to, up, dn) => { kb[k] += clamp(to - kb[k], -dn * dt, up * dt); };
    ramp('thr', down.u ? 1 : 0, 4.5, 8); ramp('brk', down.d ? 1 : 0, 6, 3.6);
    const to = (down.l || 0) - (down.r || 0), rate = to === 0 || Math.sign(to) !== Math.sign(kb.steer) ? 7 : 3.4;
    kb.steer += clamp(to - kb.steer, -rate * dt, rate * dt);
    const g = pad(), any = o => Math.abs(o.steer) > 0.02 || o.thr > 0.03 || o.brk > 0.03;
    if (down.l || down.r || down.u || down.d) I.source = 'keyboard'; else if (g && any(g)) I.source = 'controller'; else if (I.mouseOn && any(mouse) && I.source !== 'controller') I.source = 'mouse';
    const src = I.source === 'controller' && g ? g : I.source === 'touch' ? touch : I.source === 'mouse' && I.mouseOn ? mouse : kb;
    const auto = src === touch && I.pedals === 'auto';
    I.active = any(src) || !!touch.go; touch.go = false;
    return { steer: src.steer, thr: src.thr, brk: src.brk, auto };
  };
  I.clear = () => { touch.brk = 0; if (I.pedals === 'slide') touch.thr = 0; kb.steer = 0; kb.thr = down.u ? 1 : 0; kb.brk = 0; };
  return I;
}
