// HUD additions of the wood twin: crisis banner, weather chip and "Pregúntale a la planta".
import { useState } from 'react';
import { AlertTriangle, MessageSquareText, CloudRain, X, ArrowRight } from 'lucide-react';
import { useNet, live } from '../../net/client.js';
import { fmtClock } from '../../../shared/config.js';
import { ask, EXAMPLES } from '../../../shared/ask.js';

export function CrisisBanner() {
  useNet((s) => s.tickT);
  const c = live.tick?.hud?.crisis;
  if (!c) return null;
  return <div className="crisis-banner"><AlertTriangle size={15} aria-hidden="true" /> Crisis en curso · {c.name}</div>;
}

export function AirChip() {
  useNet((s) => s.tickT);
  const a = live.tick?.hud?.air;
  if (!a) return null;
  const src = a.src === 'open-meteo' ? 'previsión real' : a.src === 'crisis' ? 'crisis' : 'sintético';
  return (
    <div className="kpi" title={`Humedad de equilibrio de la madera: patio ${a.emcExt} %, cubierta del secadero ${a.emcCov} % · fuente: ${src}`}>
      <span>Aire · {src}</span>
      <b className={a.emcCov > 14 ? 'warn' : ''}>{a.tExt}° · {a.hrExt} %{a.rain > 0.2 ? <CloudRain size={13} aria-label="lluvia" style={{ marginLeft: 4, verticalAlign: -2 }} /> : ''}</b>
    </div>
  );
}

export function AskBubble() {
  const st = useNet((s) => s.state);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState(null);
  const send = (text) => {
    const t = (text ?? q).trim();
    if (!t || !st) return;
    setAnswer({ q: t, lines: ask(st, t).lines });
    setQ('');
  };
  if (!open) return <button className="ask-fab panel" onClick={() => setOpen(true)}><MessageSquareText size={15} aria-hidden="true" /> Pregúntale a la planta</button>;
  return (
    <div className="ask-panel panel">
      <div className="row"><b>Pregúntale a la planta</b><span className="spacer" /><button className="btn icon ghost" title="Cerrar" onClick={() => setOpen(false)}><X size={14} aria-hidden="true" /></button></div>
      {answer ? (
        <div className="ask-answer"><p className="ask-q">{answer.q}</p>{answer.lines.map((l, i) => <p key={i}>{l}</p>)}</div>
      ) : <p className="muted small">Solo lee el gemelo{st ? ` (${fmtClock(st.t)})` : ''}: no da órdenes a las máquinas.</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="¿Qué madera muevo primero?" />
        <button className="btn icon" title="Preguntar" disabled={!q.trim()}><ArrowRight size={15} aria-hidden="true" /></button>
      </form>
      <div className="ask-examples">{EXAMPLES.slice(0, 5).map((e) => <button key={e} className="btn sm ghost" onClick={() => send(e)}>{e}</button>)}</div>
    </div>
  );
}
