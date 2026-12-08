import { engine, fmtClock } from '../src/sim/engine.js';
function run(twin, days){
  engine.reset(); engine.twinEnabled=twin; engine.autoApprove=true; engine.speed=1;
  const r0 = engine.snapshot().robots.map(r=>`${r.id} T=${r.temp.toFixed(0)} duty=${r.duty.toFixed(2)} RUL=${r.rul.toFixed(0)}h`);
  const steps = days*86400/60;
  for(let i=0;i<steps;i++){ engine.twinStep(60); }
  const s=engine.snapshot();
  console.log(`\n=== Gemelo ${twin?'ON':'OFF'} · ${days} días`);
  console.log('inicio:', r0.join(' | '));
  console.log('KPI', JSON.stringify({...s.kpi, lineDown:(s.kpi.lineDown/3600).toFixed(1)+'h', longestRun:(s.kpi.longestRun/3600).toFixed(1)+'h', produced:s.kpi.produced.toFixed(0)}));
  console.log('fin:', s.robots.map(r=>`${r.id} ${r.status} T=${r.temp.toFixed(0)} w=${r.wear.toFixed(2)} RUL=${r.rul.toFixed(0)}`).join(' | '));
  console.log(s.events.filter(e=>e.level!=='info').slice(0,14).reverse().map(e=>fmtClock(e.t)+' '+e.msg).join('\n'));
}
run(false, 7); run(true, 7);
