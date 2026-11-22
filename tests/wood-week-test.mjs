import { World } from '../shared/sim/world.js';
import { START_CASH } from '../shared/config.js';

const days = +(process.argv[2] || 3);
const seeds = (process.argv[3] || '1,2,3').split(',').map(Number);
const crisis = process.argv[4] || 'humedad';

function run(seed, on) {
  const w = new World({ v: 2, seed, rngState: seed });
  w.wood.rngState = seed * 7919;
  w.settings.fefo = on;
  w.run(30 * 3600);
  if (crisis !== 'none') w.action(w.staff.users[0], 'crisis', { type: crisis });
  w.run((days * 24 - 30) * 3600);
  const k = w.wood.kpi;
  const ledger = Object.values(w.eco.days).reduce((a, d) => a + Object.values(d).reduce((x, y) => x + y, 0), 0);
  return {
    degradados: k.expired, perdida_calidad: Math.round(k.qualityLoss), calidad_b: k.grades.B || 0, calidad_c: k.grades.C || 0,
    rescatadas: k.rescued, casi_choques: k.nearMiss, unidades: Object.values(w.kpi.produced).reduce((a, b) => a + b, 0),
    caja: Math.round(w.eco.cash), cuadra: Math.abs(w.eco.cash - START_CASH - ledger) < 1,
  };
}

const rows = {};
const total = { on: {}, off: {} };
for (const seed of seeds) for (const on of [true, false]) {
  const r = run(seed, on);
  rows[`semilla ${seed} ${on ? 'con' : 'sin'} gemelo`] = r;
  const T = total[on ? 'on' : 'off'];
  for (const [k, v] of Object.entries(r)) T[k] = typeof v === 'boolean' ? (T[k] ?? true) && v : (T[k] || 0) + v;
}
rows['total con gemelo de la madera'] = total.on;
rows['total sin gemelo de la madera'] = total.off;
console.table(rows);
const on = total.on, off = total.off;
const ok = on.cuadra && off.cuadra && on.degradados <= off.degradados && on.perdida_calidad <= off.perdida_calidad && on.unidades >= 0.95 * off.unidades;
console.log(ok ? 'ok' : 'fallo');
process.exit(ok ? 0 : 1);
