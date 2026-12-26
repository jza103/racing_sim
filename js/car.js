// Car definitions and the tyre / load-transfer maths shared by the lap solver
// and the drivable simulation, so both agree on what "the limit" is.

export const G = 9.81;
const RHO = 1.2;

const BASE = {
  h: 0.46,        // centre of gravity height (m)
  wb: 2.5,        // wheelbase (m)
  tw: 1.5,        // track width (m)
  len: 4.2, wid: 1.8,
  mu: 1.15,       // tyre friction at nominal load
  loadSens: 0.12, // friction lost as a tyre is loaded beyond nominal
  rear: 1.05,     // rear tyre grip relative to front (wider rears keep a car stable)
  cda: 0.65,      // drag area (m^2)
  cla: 0.0,       // downforce area (m^2)
};

export const SLIP_PEAK = 0.13; // rad, slip angle where a tyre grips best
/** Slip angle needed for a given share (0..1) of a tyre's grip. */
export function slipFor(q) { let a = q / 1.5; for (let j = 0; j < 14; j++) a = (q + 0.5 * a * a * a) / 1.5; return Math.min(a, 1) * SLIP_PEAK; }
const SLIP = Float64Array.from({ length: 66 }, (_, i) => slipFor(Math.min(i / 64, 1)));

// split = share of drive force sent to the front axle
export const DRIVE = { RWD: 0, FWD: 1, AWD: 0.4 };

export const CARS = {
  roadster: { ...BASE, id: 'roadster', name: 'Club roadster', drive: 'RWD', kw: 135, mass: 1150, wf: 0.51, wb: 2.31, len: 3.9, wid: 1.73, h: 0.45 },
  hatch: { ...BASE, id: 'hatch', name: 'Hot hatch', drive: 'FWD', kw: 220, mass: 1430, wf: 0.61, wb: 2.67, len: 4.4, wid: 1.85, h: 0.5 },
  sedan: { ...BASE, id: 'sedan', name: 'Rally sedan', drive: 'AWD', kw: 225, mass: 1580, wf: 0.58, wb: 2.65, len: 4.5, wid: 1.82, h: 0.5 },
  gt: { ...BASE, id: 'gt', name: 'Track GT', drive: 'RWD', kw: 375, mass: 1350, wf: 0.44, wb: 2.46, len: 4.55, wid: 1.9, h: 0.43, mu: 1.4, rear: 1.12, cda: 0.95, cla: 1.6 },
};

export function makeCar(spec) {
  const c = { ...BASE, ...spec };
  c.power = c.kw * 1000 * 0.88; // driveline losses
  c.split = DRIVE[c.drive];
  c.a = c.wb * (1 - c.wf); // CG to front axle
  c.b = c.wb * c.wf;       // CG to rear axle
  c.fz0 = c.mass * G / 4;
  c.iz = c.mass * c.a * c.b * 1.05;
  // Peak drive force: roughly what first gear can deliver.
  c.fDriveMax = Math.min(c.power / 9, c.mass * G * 0.95);
  c.fBrakeMax = c.mass * G * c.mu * 1.2;
  return c;
}

export const drag = (c, v) => 0.5 * RHO * c.cda * v * v;
export const downforce = (c, v) => 0.5 * RHO * c.cla * v * v;
export const driveForce = (c, v) => Math.min(c.fDriveMax, c.power / Math.max(v, 1));

/** Peak force one tyre can make at vertical load fz. */
export function tyreCap(c, fz) {
  if (fz <= 0) return 0;
  const mu = c.mu * (1 - c.loadSens * (fz / c.fz0 - 1));
  return Math.max(0.3, mu) * fz;
}

/** Combined capacity of an axle whose load is shifted sideways by ay. */
function axleCap(c, fz, ay) {
  const d = Math.min(fz / 2, (fz * Math.abs(ay) * c.h) / (G * c.tw));
  return tyreCap(c, fz / 2 + d) + tyreCap(c, fz / 2 - d);
}

/** Can the car hold lateral acceleration ay and longitudinal ax at speed v? */
function feasible(c, v, ay, ax) {
  const df = downforce(c, v), W = c.mass * G;
  const shift = (c.mass * ax * c.h) / c.wb;
  const zf = W * c.wf + df * 0.45 - shift, zr = W * (1 - c.wf) + df * 0.55 + shift;
  if (zf < 0 || zr < 0) return false;
  const yf = c.mass * ay * c.wf, yr = c.mass * ay * (1 - c.wf);
  const cf = axleCap(c, zf, ay), cr = axleCap(c, zr, ay) * c.rear;
  if (yf > cf || yr > cr) return false;
  const xf = Math.sqrt(cf * cf - yf * yf), xr = Math.sqrt(cr * cr - yr * yr);
  // Cornering tyres point slightly across the road, which costs some drive force.
  const scrub = yf * SLIP[(yf / cf * 64) | 0] + yr * SLIP[(yr / cr * 64) | 0];
  const F = c.mass * ax + drag(c, v) + scrub;
  if (F >= 0) return F <= driveForce(c, v) && F * c.split <= xf && F * (1 - c.split) <= xr;
  const bias = zf / (zf + zr); // brakes follow load, like electronic brake distribution
  return -F * bias <= xf && -F * (1 - bias) <= xr;
}

function bisect(ok, lo, hi, n = 26) { // ok(lo) assumed true
  for (let i = 0; i < n; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return lo;
}

export const VSTEP = 2, NV = 50, NW = 25; // speeds 0..98 m/s
/**
 * Performance envelope: for each speed, the largest lateral acceleration, and
 * the available acceleration / braking as cornering uses up grip.
 * Rows are spaced in w = sqrt(1-u), u = ay/ayMax, where the curve is near linear.
 */
export function envelope(c) {
  const ayMax = new Float64Array(NV), acc = new Float64Array(NV * NW), dec = new Float64Array(NV * NW), kLat = new Float64Array(NV);
  for (let i = 0; i < NV; i++) {
    const v = Math.max(i * VSTEP, 1);
    // At very high speed the car may not be able to hold speed; use a coasting car there.
    const hold = Math.min(0, (driveForce(c, v) - drag(c, v)) / c.mass - 1e-6) - 0.02 * G;
    ayMax[i] = bisect(ay => feasible(c, v, ay, hold), 0, 60);
    kLat[i] = ayMax[i] / (v * v);
    for (let j = 0; j < NW; j++) {
      const w = j / (NW - 1), ay = ayMax[i] * (1 - w * w) * 0.99999;
      acc[i * NW + j] = bisect(ax => feasible(c, v, ay, ax), hold, 25);
      dec[i * NW + j] = -bisect(ax => feasible(c, v, ay, ax), hold, -40);
    }
  }
  return { ayMax, acc, dec, kLat };
}
