import { parentPort } from 'node:worker_threads';
import { runJob } from '../shared/sim/jobs.js';

parentPort.on('message', ({ id, job }) => {
  try {
    const it = runJob(job);
    let last = 0;
    for (;;) {
      const r = it.next();
      if (r.done) { parentPort.postMessage({ id, result: r.value }); return; }
      const now = Date.now();
      if (now - last > 250) { last = now; parentPort.postMessage({ id, progress: r.value }); }
    }
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});
