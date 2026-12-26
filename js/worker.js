import { makeCar, envelope } from './car.js?v=a6ea16a3';
import { getTrack } from './tracks.js?v=a6ea16a3';
import { solve } from './solver.js?v=a6ea16a3';

onmessage = ({ data: { id, trackId, spec, iters } }) => {
  const car = makeCar(spec), env = envelope(car);
  const r = solve(getTrack(trackId), car, env, { iters, onProgress: p => postMessage({ id, progress: p }) });
  postMessage({ id, n: r.n });
};
