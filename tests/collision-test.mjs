// Anticolisión: (1) vehículos (AGV y carretilla) nunca solapan sus huellas durante horas
// de simulación; (2) los brazos de una misma celda nunca se tocan en ningún reparto.
import { World } from '../shared/sim/world.js';
import { footprint, overlap } from '../shared/sim/logistics.js';
import { armSchedule, armClock, cellPlan, poseAt, armsTouch } from '../shared/timeline.js';
import { armPoints, armRadii, lerpJoints } from '../shared/ik.js';
import { robotsOfCell } from '../shared/zones.js';
import { PRODUCTS } from '../shared/config.js';

const hours = +(process.argv[2] || 8);
let fail = 0;

// 1 · vehículos
const w = new World();
const A = w.logistics.agvs;
let hits = 0;
for (let i = 0; i < hours * 3600 * 2; i++) {
  w.stepSim(0.5);
  for (let p = 0; p < A.length; p++) for (let q = p + 1; q < A.length; q++) {
    if (Math.hypot(A[p].x - A[q].x, A[p].z - A[q].z) > 3.6) continue;
    if (overlap(footprint(A[p].type, A[p].x, A[p].z, A[p].h), footprint(A[q].type, A[q].x, A[q].z, A[q].h))) hits++;
  }
}
const units = Object.values(w.kpi.produced).reduce((a, b) => a + b, 0);
console.log(`${hits ? 'FALLO' : 'ok'} vehículos: ${hits} solapes en ${hours} h · ${units} unidades`);
if (hits || units < 50 * hours / 8) fail++;

// 2 · brazos
let touches = 0, cases = 0;
for (const cell of ['CNC', 'LIJ', 'ENS', 'BAR']) {
  const R = robotsOfCell(cell);
  for (const product of Object.keys(PRODUCTS)) {
    const W = PRODUCTS[product].work[cell];
    if (!W) continue;
    for (let m = 1; m < (1 << R.length); m++) {
      const idx = R.map((r) => r.index).filter((i) => m & (1 << i));
      const active = idx.map((i) => ({ index: i, share: 1 / idx.length }));
      const times = Object.fromEntries(idx.map((i) => [i, Math.round(W / idx.length * 2) / 2]));
      const S = armSchedule(cell, product, active, times);
      const plan = cellPlan(cell, product, active);
      cases++;
      for (let u = 0; u <= S.cycle; u += S.cycle / 1500) {
        const P = R.map((r) => {
          const c = idx.length > 1 ? armClock(S, r.index, u) : u;
          const st = poseAt(plan.byRobot[r.index] || [], plan.home[r.index], times[r.index] || 0, c);
          return armPoints({ model: r.model, pos: r.local, yaw: r.yaw, inverted: r.inverted }, lerpJoints(st.from.q, st.to.q, st.k));
        });
        for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) if (armsTouch(P[i], armRadii(R[i].model), P[j], armRadii(R[j].model), 0)) { touches++; if (touches < 4) console.log('  toque', cell, product, idx.join('+'), u.toFixed(1)); }
      }
    }
  }
}
console.log(`${touches ? 'FALLO' : 'ok'} brazos: ${touches} toques en ${cases} combinaciones de celda, producto y brazos`);
if (touches) fail++;
process.exit(fail ? 1 : 0);
