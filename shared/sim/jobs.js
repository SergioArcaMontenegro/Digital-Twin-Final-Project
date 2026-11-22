// Heavy jobs that run apart from the live plant: layout optimization and forked futures.
// Each job is a generator that yields progress (0–1) and returns its result.
import { World } from './world.js';
import { optimizeLayout } from '../layoutOpt.js';

const units = (w) => Object.values(w.kpi.produced).reduce((a, b) => a + b, 0);

function applyChanges(w, ch = {}) {
  if (ch.settings) for (const [k, v] of Object.entries(ch.settings)) if (k in w.settings) w.settings[k] = v;
  if (ch.placements) w.applyLayout(ch.placements);
  if (ch.kilnExtra) w.logistics.kilnExtra = ch.kilnExtra;
  if (ch.robotSpeed) for (const r of Object.values(w.twin.robots)) r.speed = ch.robotSpeed;
  if (ch.crisis) { if (w.wood.crisis && w.wood.crisis.type !== ch.crisis) w.wood.endCrisis(true); if (!w.wood.crisis) w.wood.startCrisis(ch.crisis, 'Escenario'); }
}

function measure(w, t0) {
  return {
    cash: Math.round(w.eco.cash), units: units(w) - t0.units, unplanned: w.kpi.unplanned - t0.unplanned,
    expired: w.wood.kpi.expired - t0.expired, qualityLoss: Math.round(w.wood.kpi.qualityLoss - t0.qualityLoss),
    rescued: w.wood.kpi.rescued - t0.rescued, nearMiss: w.wood.kpi.nearMiss - t0.nearMiss,
    lateOrders: w.eco.orders.filter((o) => o.late && o.deliveredAt > t0.t).length,
  };
}

/** Run each scenario from the same snapshot for `hours` and record an hourly series. */
export function* forkJob({ snapshot, scenarios, hours }) {
  const results = [];
  const total = scenarios.length * hours;
  let done = 0;
  for (const sc of scenarios) {
    const w = new World(JSON.parse(JSON.stringify(snapshot)));
    const t0 = { t: w.t, cash: w.eco.cash, units: units(w), unplanned: w.kpi.unplanned, expired: w.wood.kpi.expired, qualityLoss: w.wood.kpi.qualityLoss, rescued: w.wood.kpi.rescued, nearMiss: w.wood.kpi.nearMiss };
    applyChanges(w, sc.changes);
    const series = [];
    for (let h = 1; h <= hours; h++) {
      w.run(3600, 0.5);
      series.push({ h, cash: Math.round(w.eco.cash), units: units(w) - t0.units });
      done++;
      yield done / total;
    }
    results.push({ id: sc.id, name: sc.name, start: Math.round(t0.cash), end: measure(w, t0), series });
  }
  return { results };
}

export function* runJob(job) {
  if (job.type === 'optimize') return yield* optimizeLayout(job.placements, { iterations: job.iterations });
  if (job.type === 'fork') return yield* forkJob(job);
  throw new Error(`unknown job ${job.type}`);
}

/** Runs jobs in the same thread in small slices (browser without server). */
export function localJobRunner(sliceMs = 12) {
  return {
    run(job, onProgress, onDone, onError) {
      const it = runJob(job);
      const tick = () => {
        const t0 = performance.now();
        try {
          while (performance.now() - t0 < sliceMs) {
            const r = it.next();
            if (r.done) { onDone(r.value); return; }
            onProgress(r.value);
          }
        } catch (e) { onError(e.message); return; }
        setTimeout(tick, 0);
      };
      setTimeout(tick, 0);
    },
  };
}
