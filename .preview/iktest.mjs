import * as THREE from 'three';
import { ROBOT_SPECS, ROBOT_MODELS, TOOL_SPECS } from '../src/robots/robotSpecs.js';
import { solveWorld } from '../src/sim/ik.js';
import { ROBOTS, workPointsFor, homePointFor, PALLETIZER, OUT_X, LINE_Z, PIECE_Y, CABINET } from '../src/sim/layout.js';
function chain(model){
  const S=ROBOT_SPECS[ROBOT_MODELS[model].spec], tcp=TOOL_SPECS[ROBOT_MODELS[model].tool].tcp;
  const n=(x,y,z,p)=>{const g=new THREE.Group(); g.position.set(x,y,z); p&&p.add(g); return g};
  const root=n(0,0,0), j1=n(0,S.baseH,0,root), j2=n(S.a1,S.d1-S.baseH,0,j1), j3=n(0,S.L2,0,j2),
   j4=n(S.L3*0.38,S.a3,0,j3), j5=n(S.L3*0.62,0,0,j4), j6=n(S.Lw,0,0,j5), t=n(tcp,0,0,j6);
  return {root,J:[j1,j2,j3,j4,j5,j6],t};
}
let worst=0;
const pal={id:'PAL',model:'palletizer',pos:PALLETIZER.pos,yaw:PALLETIZER.yaw,inverted:false};
const palPts=[{p:[OUT_X,PIECE_Y+CABINET.ly+0.05,LINE_Z],g:-Math.PI/2,kind:'pick'},
 ...[[-0.33,-0.27],[0.33,-0.27],[-0.33,0.27],[0.33,0.27]].map(([a,b])=>({p:[PALLETIZER.pallet[0]+a,0.15+CABINET.ly+0.05,PALLETIZER.pallet[1]+b],g:-Math.PI/2,kind:'place'}))];
for (const r of [...ROBOTS,pal]){
  const c=chain(r.model); c.root.position.set(...r.pos); c.root.rotation.set(r.inverted?Math.PI:0, r.yaw, 0);
  const pts = r.id==='PAL'? palPts : [...workPointsFor(r), homePointFor(r)];
  for (const w of pts){
    const q=solveWorld(r, w);
    c.J[0].rotation.y=q[0]; c.J[1].rotation.z=q[1]; c.J[2].rotation.z=q[2]; c.J[3].rotation.x=q[3]; c.J[4].rotation.z=q[4]; c.J[5].rotation.x=q[5];
    c.root.updateMatrixWorld(true); const p=new THREE.Vector3(); c.t.getWorldPosition(p);
    const e=p.distanceTo(new THREE.Vector3(...w.p)); worst=Math.max(worst,e);
    if(e>0.02) console.log(r.id, w.kind||'home', w.p.map(v=>v.toFixed(2)).join(','), 'err', e.toFixed(3));
  }
}
console.log('worst error', worst.toFixed(4));
