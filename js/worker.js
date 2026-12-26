import { makeCar, envelope } from './car.js?v=7f4a54f8';
import { getTrack } from './tracks.js?v=7f4a54f8';
import { solve, evaluate } from './solver.js?v=7f4a54f8';
import { sections } from './analysis.js?v=7f4a54f8';
import { makePlanner } from './paths.js?v=7f4a54f8';

onmessage = ({ data: { id, trackId, spec, iters, paths, first } }) => {
  const car = makeCar(spec), env = envelope(car), track = getTrack(trackId);
  if (!paths) { const r = solve(track, car, env, { iters, onProgress: p => postMessage({ id, progress: p }) }); postMessage({ id, n: r.n }); return; }
  // Ready-made paths for every turn, the open one first, then whole laps.
  const line = evaluate(track, env, paths), secs = sections(track, line), P = makePlanner(track, car, env, line, secs);
  for (let q = 0; q < secs.length; q++) { const k = (first + q) % secs.length; postMessage({ id, k, turn: [0, 1, 2, 3].map(h => P.turn(k, h).n) }); }
  postMessage({ id, lap: secs.length > 1 ? [0, 1, 2].map(h => P.lap(h).n) : [] });
};
