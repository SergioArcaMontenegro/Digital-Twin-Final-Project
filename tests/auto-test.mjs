// Modo automático: compara 3 días con y sin piloto automático (mismas condiciones).
import { World } from '../shared/sim/world.js';
import { fmtEur } from '../shared/config.js';
const days = +(process.argv[2] || 3);
const out = {};
const raw = {};
for (const auto of [true, false]) {
  const w = new World();
  w.settings.autoMode = auto;
  const t0 = Date.now();
  w.run(days * 86400, 0.5);
  const E = w.eco;
  const shipped = E.orders.filter((o) => o.status === 'ENVIADO');
  const open = E.orders.filter((o) => ['ACEPTADO', 'EN_PRODUCCION', 'LISTO'].includes(o.status));
  const lateOpen = open.filter((o) => o.due < w.t).length;
  out[auto ? 'automático' : 'manual (automatismos sueltos)'] = {
    caja: fmtEur(E.cash), producidas: Object.values(w.kpi.produced).reduce((a, b) => a + b, 0),
    enviados: shipped.length, aTiempo: `${shipped.length ? Math.round(100 * shipped.filter((o) => !o.late).length / shipped.length) : 0} %`,
    abiertosRetrasados: lateOpen, rechazados: E.orders.filter((o) => o.status === 'RECHAZADO').length, caducados: E.orders.filter((o) => o.status === 'CADUCADA').length,
    paradas: w.kpi.unplanned, ms: Date.now() - t0,
  };
  raw[auto] = { cash: E.cash, lateOpen, shipped: shipped.length, lost: E.orders.filter((o) => o.status === 'LISTO' && o.produced > o.shipped && o.due < w.t - 4 * 3600).length };
  if (auto) console.log(w.auto.kpi);
}
console.table(out);
const ok = raw.true.cash > raw.false.cash && raw.true.lateOpen === 0 && raw.true.lost === 0 && raw.true.shipped >= raw.false.shipped * 0.95;
console.log(ok ? 'OK modo automático' : 'FALLO modo automático');
process.exit(ok ? 0 : 1);
