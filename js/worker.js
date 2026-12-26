import { makeCar, envelope } from './car.js?v=e763eef1';
import { getTrack } from './tracks.js?v=e763eef1';
import { solve } from './solver.js?v=e763eef1';

onmessage = ({ data: { id, trackId, spec, iters } }) => {
  const car = makeCar(spec), env = envelope(car);
  const r = solve(getTrack(trackId), car, env, { iters, onProgress: p => postMessage({ id, progress: p }) });
  postMessage({ id, n: r.n });
};
