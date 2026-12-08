import { engine } from '../src/sim/engine.js';
import { logistics } from '../src/sim/logistics.js';
engine.reset(); engine.speed = 6;
const seen = new Set();
for (let i=0;i<60*60*0.5*10;i++){ engine.step(0.1); }   // 30 min reales a 6x → 3 h visuales
const s = engine.snapshot();
console.log(JSON.stringify(s.logistics, null, 0));
console.log(s.events.slice(0,25).reverse().map(e=>e.msg).join('\n'));
