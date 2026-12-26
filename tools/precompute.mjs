// Solves every preset car on every track and stores the ideal lines.
// Run with `npm run precompute` after changing car.js, solver.js or tracks.js.
import { writeFileSync } from 'node:fs';
import { CARS, makeCar, envelope } from '../js/car.js';
import { trackList, getTrack } from '../js/tracks.js';
import { solve } from '../js/solver.js';

const out = {};
for (const id of Object.keys(CARS)) {
  const car = makeCar(CARS[id]), env = envelope(car);
  for (const { id: tid } of trackList()) {
    const r = solve(getTrack(tid), car, env, { iters: 4000 });
    out[`${id}/${tid}`] = Array.from(r.n, v => Math.round(v * 1000));
    console.log(id, tid, r.T.toFixed(3));
  }
}
writeFileSync(new URL('../data/ideal.json', import.meta.url), JSON.stringify(out));
