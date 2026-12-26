import { makeCar, envelope } from './car.js?v=0511c9e6';
import { getTrack } from './tracks.js?v=0511c9e6';
import { solve } from './solver.js?v=0511c9e6';

onmessage = ({ data: { id, trackId, spec, iters } }) => {
  const car = makeCar(spec), env = envelope(car);
  const r = solve(getTrack(trackId), car, env, { iters, onProgress: p => postMessage({ id, progress: p }) });
  postMessage({ id, n: r.n });
};
