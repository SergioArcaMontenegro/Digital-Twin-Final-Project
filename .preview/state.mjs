import { engine } from '../src/sim/engine.js';
import { logistics } from '../src/sim/logistics.js';
engine.reset(); engine.speed=1;
for (let i=0;i<45*10;i++) engine.step(0.1);     // 45 s reales
const L=logistics;
console.log('vis time', engine.line, 'outQ', L.outQueue.length, 'pal', L.pal.state, L.pal.moves.length, 'items', L.pal.pallet.items.length);
console.log('saw', L.saw, 'deck', L.deckLog, 'gantry', L.logGantry.state, L.logGantry.queue.length, L.logGantry.pos);
console.log('stacker', L.stacker.state, L.sawPad);
console.log(engine.pieces.map(p=>p.station));
