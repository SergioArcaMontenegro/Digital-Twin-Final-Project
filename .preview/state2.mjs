import { engine } from '../src/sim/engine.js';
import { logistics } from '../src/sim/logistics.js';
engine.reset();
const L=logistics;
for (let i=0;i<=200;i++){ if(i%20===0) console.log((i/10).toFixed(1)+'s','pal',L.pal.state,'moves',L.pal.moves.length,'outQ',L.outQueue.length,'saw',L.saw.state,L.saw.logX.toFixed(1),'deck',L.deckLog,'g',L.logGantry.pos.y.toFixed(1)); engine.step(0.1); }
