import { makeCar, envelope } from './car.js';
import { getTrack } from './tracks.js';
import { solve } from './solver.js';

onmessage = ({ data: { id, trackId, spec, iters } }) => {
  const car = makeCar(spec), env = envelope(car);
  const r = solve(getTrack(trackId), car, env, { iters, onProgress: p => postMessage({ id, progress: p }) });
  postMessage({ id, n: r.n });
};
