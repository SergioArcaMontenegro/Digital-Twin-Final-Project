import { engine } from '../src/sim/engine.js';
import { logistics } from '../src/sim/logistics.js';
engine.reset(); engine.speed = 6;
const all=[]; const orig=logistics.onLog; logistics.onLog=(l,m)=>{all.push(m); orig(l,m);};
let maxWait={};
for (let i=0;i<60*60*2*10;i++){ engine.step(0.1); for(const a of logistics.agvs){ maxWait[a.id]=Math.max(maxWait[a.id]||0,a.waitT);} }
const s=engine.snapshot().logistics;
console.log('pallets',s.counters.pallets,'shipped',s.counters.shipped,'rack',s.rackFilled,'trucks',s.counters.trucks,'dry',s.counters.dryStacks,'green',s.counters.greenStacks);
console.log('maxWait',JSON.stringify(maxWait));
const cnt={}; for(const m of all){const k=m.split(/[:·]/)[0]; cnt[k]=(cnt[k]||0)+1;} console.log(cnt);
console.log(all.filter(m=>/supervisi|Tráfico/.test(m)).slice(0,8));
console.log(s.agvs.map(a=>a.id+' '+a.state+' '+a.mission).join(' | '));
