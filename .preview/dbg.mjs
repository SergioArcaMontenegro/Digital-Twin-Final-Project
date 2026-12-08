import { ROBOTS, workPointsFor } from '../src/sim/layout.js';
import { worldToRobot } from '../src/sim/ik.js';
import { ROBOT_SPECS } from '../src/robots/robotSpecs.js';
const r=ROBOTS.find(r=>r.id==='BAR-1'); const S=ROBOT_SPECS.paint;
for (const w of workPointsFor(r)){ const l=worldToRobot(w.p,r.pos,r.yaw,true); const g=-w.g; const Lt=0.49;
 const rT=Math.hypot(l[0],l[2]); const rW=rT-Lt*Math.cos(g)-S.a1, hW=l[1]-Lt*Math.sin(g)-S.d1;
 console.log(w.p.map(v=>v.toFixed(2)).join(','), 'local',l.map(v=>v.toFixed(2)).join(','),'rW',rW.toFixed(2),'hW',hW.toFixed(2),'dist',Math.hypot(rW,hW).toFixed(2)); }
