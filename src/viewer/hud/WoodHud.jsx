// HUD additions of the wood twin: crisis banner, weather chip and "Pregúntale a la planta".
import { useState } from 'react';
import { AlertTriangle, MessageSquare, Send, X } from 'lucide-react';
import { useNet, live } from '../../net/client.js';
import { fmtClock } from '../../../shared/config.js';
import { ask, EXAMPLES } from '../../../shared/ask.js';

export function CrisisBanner() {
  useNet((s) => s.tickT);
  const c = live.tick?.hud?.crisis;
  if (!c) return null;
  return (
    <div className="crisis-banner">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>CRISIS EN CURSO · {c.name}</span>
    </div>
  );
}

export function AirChip() {
  useNet((s) => s.tickT);
  const a = live.tick?.hud?.air;
  if (!a) return null;
  const src = a.src === 'open-meteo' ? 'previsión real' : a.src === 'crisis' ? 'crisis' : 'sintético';
  return (
    <div className="kpi-inline" title={`Humedad de equilibrio de la madera: patio ${a.emcExt} %, cubierta del secadero ${a.emcCov} % · fuente: ${src}`}>
      <span>Aire</span>
      <b className={a.emcCov > 14 ? 'warn' : ''}>{a.tExt}° · {a.hrExt}%{a.rain > 0.2 ? ' · lluvia' : ''}</b>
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
  if (!open) {
    return (
      <button className="ask-fab panel" onClick={() => setOpen(true)} title="Pregúntale a la planta">
        <MessageSquare size={15} aria-hidden="true" />
        <span>Consultar</span>
      </button>
    );
  }
  return (
    <div className="ask-panel panel">
      <div className="ask-head">
        <b>Pregúntale a la planta</b>
        <button className="btn ghost icon" onClick={() => setOpen(false)} aria-label="Cerrar"><X size={15} /></button>
      </div>
      {answer ? (
        <div className="ask-answer"><p className="ask-q">{answer.q}</p>{answer.lines.map((l, i) => <p key={i}>{l}</p>)}</div>
      ) : <p className="muted small">Consulta en lenguaje natural el estado actual ({st ? fmtClock(st.t) : '…'}).</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="¿Qué madera muevo primero?" />
        <button className="btn primary icon" disabled={!q.trim()} aria-label="Enviar"><Send size={14} /></button>
      </form>
      <div className="ask-examples">{EXAMPLES.slice(0, 4).map((e) => <button key={e} className="btn small ghost" onClick={() => send(e)}>{e}</button>)}</div>
    </div>
  );
}
