import { World } from '../shared/sim/world.js';
import { forkJob } from '../shared/sim/jobs.js';
import { optimizeLayout, scoreLayout } from '../shared/layoutOpt.js';
import { DEFAULT_PLACEMENTS } from '../shared/zones.js';
import { buildPlant } from '../shared/layout.js';

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok' : 'fallo'} ${msg}`); if (!ok) fail++; };
const drain = (it) => { let r; while (!(r = it.next()).done); return r.value; };

const opt = drain(optimizeLayout(DEFAULT_PLACEMENTS, { iterations: 400 }));
check(opt.items.length > 0, `optimizador: ${opt.items.length} propuestas`);
for (const it of opt.items) {
  check(buildPlant(it.placements).valid, `propuesta valida (${it.moves.length} zonas movidas)`);
  check(scoreLayout(it.placements).score < opt.base.score, `propuesta mejor que la actual (${it.gain.pct} %)`);
}

const w = new World();
w.run(4 * 3600);
const snapshot = JSON.parse(JSON.stringify(w.serialize()));
const scenarios = [{ id: 0, name: 'tal cual', changes: {} }, { id: 1, name: 'humedad', changes: { crisis: 'humedad' } }];
const a = drain(forkJob({ snapshot, scenarios, hours: 3 }));
const b = drain(forkJob({ snapshot, scenarios, hours: 3 }));
check(JSON.stringify(a) === JSON.stringify(b), 'bifurcacion determinista: mismo resultado con la misma foto');
check(a.results.length === 2 && a.results[0].series.length === 3, 'bifurcacion: dos futuros con serie horaria');

const back = new World(JSON.parse(JSON.stringify(snapshot)));
check(Math.abs(back.t - w.t) < 1e-6 && back.wood.lots.length === w.wood.lots.length, 'maquina del tiempo: la foto rehace la planta');

console.log(fail ? 'fallo' : 'ok');
process.exit(fail ? 1 : 0);
