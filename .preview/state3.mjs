import { engine } from '../src/sim/engine.js';
import { logistics } from '../src/sim/logistics.js';
engine.reset(); engine.speed=6;   // visual 6x
const L=logistics; const seen={};
for (let i=0;i<=20000;i++){ engine.step(0.1);
  for (const a of L.agvs){ const k=a.id+a.state+(a.load?'L':''); if(!seen[k]){ seen[k]=(i/10).toFixed(1); console.log(seen[k]+'s real', a.id, a.state, a.load?'cargado':'', a.mission, a.pos.map(v=>v.toFixed(1)).join(',')); } }
}
