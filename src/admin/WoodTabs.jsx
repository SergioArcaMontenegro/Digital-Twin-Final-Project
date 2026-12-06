// Admin tabs for the wood twin: wood, improvements, scenarios (crisis and time machine),
// traceability and "Pregúntale a la planta".
import { Forklift } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNet } from '../net/client.js';
import { SPECIES, SPECIES_IDS, fmtEur, fmtClock, unitName } from '../../shared/config.js';
import { CRISES } from '../../shared/sim/wood.js';
import { ask, EXAMPLES } from '../../shared/ask.js';
import { qrSvg } from '../../shared/qr.js';
import { Bar, Chip, Empty } from '../ui/common.jsx';

const n1 = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('es-ES', { maximumFractionDigits: 1 }));
const lifeTone = (h) => (h === null || h === undefined ? 'ok' : h < 6 ? 'err' : h < 24 ? 'warn' : 'ok');
const lifeText = (h) => (h === null || h === undefined ? '> 10 días' : `${n1(h)} h`);
const sp = (k) => SPECIES[k]?.name || k;

function Kpi({ label, value, sub, tone }) {
  return <div className={`kpi ${tone || ''}`}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
}

// ── Madera ───────────────────────────────────────────────────────────────────
export function Madera({ st, act }) {
  const W = st.wood, c = W.climate;
  const stacks = [
    ...W.kilnStacks.filter((s) => s.where !== 'secando'),
    ...W.sec.filter(Boolean),
  ].sort((a, b) => (a.life ?? 1e9) - (b.life ?? 1e9));
  const drying = W.kilnStacks.filter((s) => s.where === 'secando');
  const g = W.kpi.grades;
  return (
    <div className="grid">
      <section className="card span2">
        <div className="row">
          <h2>Gemelo de la madera</h2><span className="spacer" />
          <label className="switch"><input type="checkbox" checked={!!st.settings.fefo} onChange={(e) => act('setSetting', { key: 'fefo', value: e.target.checked })} /><span>FEFO, riego y rescate de pilas</span></label>
        </div>
        <p className="muted small">Cada lote tiene humedad, calidad y vida restante según el aire que respira. Con el gemelo activo se sierra y se mueve primero lo que caduca antes (FEFO, no el orden de llegada), se propone regar los troncos con calor y se rescatan al almacén de secos las pilas que recuperan humedad. Apágalo para comparar.</p>
        <div className="kpis">
          <Kpi label="Lotes y pilas degradados" value={W.kpi.expired} tone={W.kpi.expired ? 'warn' : 'ok'} sub="bajaron del 70 % de calidad" />
          <Kpi label="Pilas rescatadas" value={W.kpi.rescued} sub="al almacén de secos" />
          <Kpi label="Perdido por calidad" value={fmtEur(W.kpi.qualityLoss)} tone={W.kpi.qualityLoss > 0 ? 'warn' : 'ok'} sub="ventas con descuento" />
          <Kpi label="Calidad de lo fabricado" value={`${g.A || 0} A`} sub={`${g.B || 0} B (−15 %) · ${g.C || 0} C (−40 %)`} />
          <Kpi label="Casi-choques" value={W.kpi.nearMiss} tone={W.kpi.nearMiss ? 'err' : 'ok'} sub="carretilla y AGV" />
          <Kpi label="Silo de biomasa" value={`${n1(W.biomass.silo)} t`} sub={`ahorro hoy ${fmtEur(W.biomass.savedToday)}`} />
        </div>
      </section>
      <section className="card">
        <h2>Clima y humedad de equilibrio</h2>
        <p><Chip tone={c.src === 'open-meteo' ? 'ok' : c.src === 'crisis' ? 'err' : ''}>{c.src === 'open-meteo' ? 'previsión real' : c.src === 'crisis' ? 'crisis' : 'sintético'}</Chip> {c.src === 'open-meteo' ? `Open-Meteo${c.place ? ` · ${c.place}` : ''}` : c.src === 'crisis' ? 'aire forzado por el escenario' : 'otoño gallego simulado (sin conexión)'}</p>
        <table className="tbl">
          <thead><tr><th>Dónde</th><th className="num">Aire</th><th className="num">HR</th><th className="num">La madera tiende a</th></tr></thead>
          <tbody>
            <tr><td>Patio de troncos (fuera){c.rain > 0.2 ? ' · lloviendo' : ''}</td><td className="num">{n1(c.tExt)} °C</td><td className="num">{c.hrExt} %</td><td className="num"><b>{n1(c.emcExt)} %</b></td></tr>
            <tr><td>Cubierta del secadero (sin calefacción)</td><td className="num">{n1(c.tCov)} °C</td><td className="num">{c.hrCov} %</td><td className="num"><b className={c.emcCov > 14 ? 'warn' : ''}>{n1(c.emcCov)} %</b></td></tr>
            <tr><td>Nave (cepilladora)</td><td className="num">{n1(c.tInt)} °C</td><td className="num">{c.hrInt} %</td><td className="num"><b>{n1(c.emcInt)} %</b></td></tr>
            <tr><td>Almacén de secos climatizado</td><td className="num">{n1(c.tSec)} °C</td><td className="num">{c.hrSec} %</td><td className="num"><b className="ok">{n1(c.emcSec)} %</b></td></tr>
          </tbody>
        </table>
        <p className="muted small">Humedad de equilibrio de la madera con la ecuación de Hailwood-Horrobin (USDA Wood Handbook). Una pila seca al 10 % que espera en un aire de equilibrio alto recupera agua y pierde calidad.</p>
      </section>
      <section className="card">
        <h2>Secadero y biomasa</h2>
        {W.kilnFault && <p className="err">Secadero averiado desde {fmtClock(W.kilnFault.since)}{W.kilnFault.repairEnd ? ` · reparación hasta ${fmtClock(W.kilnFault.repairEnd)}` : ' · pendiente de mantenimiento'}</p>}
        <p>{drying.length} pilas secando{drying.length ? ` · humedad media ${n1(drying.reduce((a, s) => a + s.mc, 0) / drying.length)} %` : ''} · {W.kilnStacks.length - drying.length} secas esperando</p>
        {Object.entries(W.kilnPenalty).filter(([, v]) => v > 0).map(([k, v]) => <p key={k} className="warn small">Programa demasiado corto para {sp(k).toLowerCase()}: −{Math.round(v * 100)} % de calidad por fendas.</p>)}
        <div className="kv"><span>Silo de astilla</span><span className="grow"><Bar v={W.biomass.silo} max={W.biomass.cap} /></span><b>{n1(W.biomass.silo)} / {W.biomass.cap} t</b></div>
        <p className="small">Producida {n1(W.biomass.produced)} t · quemada {n1(W.biomass.burned)} t · vendida {n1(W.biomass.sold)} t · ahorro total {fmtEur(W.biomass.savedTotal)}</p>
        <p className="muted small">La corteza y el serrín de la sierra alimentan la caldera que calienta el secadero; lo que sobra se vende.</p>
      </section>
      <section className="card span2">
        <div className="row"><h2>Troncos en el patio (orden FEFO)</h2><span className="spacer" />
          {SPECIES_IDS.map((s) => <button key={s} className={`btn sm ${W.sprinklers[s] ? 'primary' : ''}`} onClick={() => act('setSprinkler', { species: s, on: !W.sprinklers[s] })}>Riego {sp(s).toLowerCase()} {W.sprinklers[s] ? 'ON' : 'off'}</button>)}
        </div>
        {W.lots.length ? (
          <table className="tbl">
            <thead><tr><th>Lote</th><th>Especie</th><th className="num">Troncos</th><th>Calidad</th><th className="num">Humedad</th><th>Vida</th><th>Origen</th><th>Estado</th></tr></thead>
            <tbody>{W.lots.map((l) => (
              <tr key={l.id}>
                <td><b>{l.id}</b></td><td>{sp(l.species)}</td><td className="num">{l.logs}</td>
                <td><Bar v={l.q} tone={l.q < 0.7 ? 'err' : l.q < 0.85 ? 'warn' : ''} /> {Math.round(l.q * 100)} %</td>
                <td className="num">{l.mc} %</td>
                <td><Chip tone={lifeTone(l.life)}>{l.status === 'PATIO' ? lifeText(l.life) : '—'}</Chip></td>
                <td className="small">{l.origin.municipio} · {l.origin.cert}</td>
                <td>{l.status === 'CUARENTENA' ? <Chip tone="err">cuarentena</Chip> : l.sprinkler ? <Chip tone="info">regado</Chip> : ''}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <Empty>El patio está vacío.</Empty>}
      </section>
      <section className="card span2">
        <h2>Pilas secas esperando</h2>
        {stacks.length ? (
          <table className="tbl">
            <thead><tr><th>Pila</th><th>Especie</th><th>Dónde</th><th className="num">Tablas</th><th className="num">Humedad</th><th>Calidad</th><th>Vida</th></tr></thead>
            <tbody>{stacks.map((s) => (
              <tr key={s.id}><td><b>{s.id}</b>{s.reserved ? <Forklift size={14} className="lic" aria-label="reservada por la carretilla" style={{ marginLeft: 6, verticalAlign: -2 }} /> : ''}</td><td>{sp(s.species)}</td><td>{s.where}</td><td className="num">{s.boards}</td><td className="num">{n1(s.mc)} %</td>
                <td><Bar v={s.q} tone={s.q < 0.7 ? 'err' : s.q < 0.85 ? 'warn' : ''} /> {Math.round(s.q * 100)} %</td><td><Chip tone={lifeTone(s.life)}>{lifeText(s.life)}</Chip></td></tr>
            ))}</tbody>
          </table>
        ) : <Empty>No hay pilas secas esperando.</Empty>}
        {W.dryPad.boards > 0 && <p className="muted small">En la cepilladora: {W.dryPad.boards} tablas de {sp(W.dryPad.species).toLowerCase()}{W.dryPad.q ? ` · calidad ${Math.round(W.dryPad.q * 100)} %` : ''}.</p>}
      </section>
      {W.nearMisses.length > 0 && (
        <section className="card span2">
          <h2>Casi-choques entre la carretilla y los AGV</h2>
          <table className="tbl"><tbody>{W.nearMisses.slice().reverse().map((n, i) => <tr key={i}><td className="muted">{fmtClock(n.t)}</td><td>{n.a} y {n.b}</td><td className="num">{n1(n.d)} m</td><td className="muted small">x {n.x} · z {n.z}</td></tr>)}</tbody></table>
        </section>
      )}
    </div>
  );
}

// ── Mejoras (layout optimizer) ──────────────────────────────────────────────
export function Mejoras({ st, act }) {
  const S = st.suggestions;
  return (
    <div className="grid">
      <section className="card span2">
        <div className="row"><h2>El gemelo propone la distribución</h2><span className="spacer" />
          <button className="btn primary" disabled={S?.status === 'CALCULANDO'} onClick={() => act('optimizeLayout', { iterations: 800 }, 'Calculando distribuciones…')}>Proponer distribuciones</button>
        </div>
        <p className="muted small">Prueba cientos de distribuciones (recocido simulado) y puntúa cada una con las rutas reales de los AGV sobre la planta (A*) y la transferencia de la cinta. Solo propone las que son válidas: dentro de la nave, sin solapes y con todos los puntos de carga alcanzables.</p>
        {S?.status === 'CALCULANDO' && <div className="kv"><span>Calculando</span><span className="grow"><Bar v={S.progress || 0} /></span><b>{Math.round((S.progress || 0) * 100)} %</b></div>}
        {S?.status === 'ERROR' && <p className="err">{S.error}</p>}
        {S?.status === 'LISTO' && S.base && (
          <p className="small">Distribución actual: {n1(S.base.agvMin)} min de AGV por hora · cinta de {n1(S.base.conveyor)} m · {S.tried} distribuciones probadas ({S.valid} válidas).</p>
        )}
      </section>
      {S?.status === 'LISTO' && (S.items?.length ? S.items.map((it, i) => (
        <section key={i} className="card">
          <div className="row"><h2>Propuesta {i + 1}</h2><Chip tone="ok">−{n1(it.gain.pct)} %</Chip><span className="spacer" />
            <button className="btn" onClick={() => { if (confirm('¿Aplicar esta distribución a la planta? Los AGV recalculan sus rutas al momento.')) act('applyLayout', { placements: it.placements }, 'Distribución aplicada'); }}>Aplicar</button>
          </div>
          <ul>{it.moves.map((m) => <li key={m.zone}>{m.text}</li>)}</ul>
          <p className="small">{n1(it.gain.agvMin)} min de AGV menos por hora{it.gain.lineMin > 0 ? ` · ${n1(it.gain.lineMin)} min de cinta menos` : ''}{it.gain.dryM ? ` · la madera seca recorre ${n1(Math.abs(it.gain.dryM))} m ${it.gain.dryM > 0 ? 'menos' : 'más'}` : ''}</p>
          <table className="tbl small"><tbody>{it.flows.map((f) => <tr key={f.name}><td>{f.name}</td><td className="num">{n1(f.m)} m</td></tr>)}</tbody></table>
        </section>
      )) : <section className="card span2"><Empty>No ha encontrado ninguna distribución mejor que la actual.</Empty></section>)}
    </div>
  );
}

// ── Escenarios: crisis and time machine ─────────────────────────────────────
const PRESETS = [
  { name: 'Tal como está', changes: {} },
  { name: 'Ola de humedad', changes: { crisis: 'humedad' } },
  { name: 'Ola de calor', changes: { crisis: 'calor' } },
  { name: 'Avería del secadero', changes: { crisis: 'secadero' } },
  { name: 'Sin gemelo de la madera', changes: { settings: { fefo: false } } },
  { name: 'Sin gemelo de los robots', changes: { settings: { twinEnabled: false } } },
  { name: 'Secado rápido (40 min)', changes: { settings: { kilnTime: 2400 } } },
  { name: 'Segundo secadero (+6 pilas)', changes: { kilnExtra: 6 } },
  { name: 'Robots al 120 %', changes: { robotSpeed: 1.2 } },
];
const COLORS = ['#39c0ff', '#f2b705', '#e0663a'];

function MultiChart({ results, key2 = 'units', fmt = (v) => Math.round(v).toLocaleString('es-ES') }) {
  const all = results.flatMap((r) => r.series.map((p) => p[key2]));
  if (!all.length) return null;
  const W = 600, H = 160, pad = 34, n = results[0].series.length;
  const y0 = Math.min(...all), y1 = Math.max(...all) + 1e-9;
  const X = (i) => pad + (i / Math.max(1, n - 1)) * (W - pad - 8);
  const Y = (v) => H - 20 - ((v - y0) / (y1 - y0)) * (H - 32);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img">
      {[0, 0.5, 1].map((k) => { const v = y0 + (y1 - y0) * k; return <g key={k}><line x1={pad} x2={W - 8} y1={Y(v)} y2={Y(v)} className="gl" /><text x={2} y={Y(v) + 4} className="axis">{fmt(v)}</text></g>; })}
      {results.map((r, j) => <path key={r.id} d={r.series.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p[key2]).toFixed(1)}`).join(' ')} fill="none" stroke={COLORS[j]} strokeWidth="2.2" vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

export function Escenarios({ st, act }) {
  const W = st.wood;
  const [pick, setPick] = useState([0, 1]);
  const [hours, setHours] = useState(24);
  const presets = useMemo(() => {
    const best = st.suggestions?.status === 'LISTO' ? st.suggestions.items?.[0] : null;
    return best ? [...PRESETS, { name: 'Distribución propuesta nº 1', changes: { placements: best.placements } }] : PRESETS;
  }, [st.suggestions]);
  const F = st.forks;
  const toggle = (i) => setPick((p) => (p.includes(i) ? p.filter((x) => x !== i) : p.length < 3 ? [...p, i] : p));
  return (
    <div className="grid">
      <section className="card">
        <div className="row"><h2>Crisis en directo</h2><span className="spacer" />{W.crisis && <button className="btn sm" onClick={() => act('endCrisis', {}, 'Crisis terminada')}>Terminar crisis</button>}</div>
        {W.crisis ? <p className="err"><b>{W.crisis.name}</b> desde {fmtClock(W.crisis.since)}{W.crisis.until ? ` hasta ${fmtClock(W.crisis.until)}` : ''}. {W.crisis.text}.</p> : <p className="muted">Lanza una crisis y mira cómo replanifica el gemelo: tareas nuevas en las PDA, prioridades FEFO, riego, rescate de pilas…</p>}
        <div className="crisis-grid">
          {Object.entries(CRISES).map(([k, c]) => (
            <button key={k} className="btn" disabled={!!W.crisis} onClick={() => act('crisis', { type: k }, `Crisis: ${c.name}`)} title={c.text}><b>{c.name}</b></button>
          ))}
        </div>
        {W.crisisLog.length > 0 && <p className="muted small">Anteriores: {W.crisisLog.slice().reverse().map((c) => `${c.name} (${fmtClock(c.since)})`).join(' · ')}</p>}
      </section>
      <section className="card">
        <h2>Máquina del tiempo · volver atrás</h2>
        <p className="muted small">El gemelo guarda una foto de toda la planta cada hora (las últimas 24). Volver a una foto rehace la planta tal como estaba; la plantilla se conserva.</p>
        {st.history?.length ? (
          <table className="tbl"><tbody>{st.history.slice().reverse().map((h) => (
            <tr key={h.t}><td>{fmtClock(h.t)}</td><td className="num">{fmtEur(h.cash)}</td><td className="num">{h.units} uds</td>
              <td className="actions"><button className="btn sm" onClick={() => { if (confirm(`¿Volver a ${fmtClock(h.t)}? Se pierde lo ocurrido después.`)) act('rewind', { t: h.t }, 'Planta devuelta a esa hora'); }}>Volver aquí</button></td></tr>
          ))}</tbody></table>
        ) : <Empty>La primera foto se toma al cambiar de hora.</Empty>}
      </section>
      <section className="card span2">
        <div className="row"><h2>Máquina del tiempo · bifurcar el futuro</h2><span className="spacer" />
          <div className="seg">{[12, 24, 48].map((h) => <button key={h} className={hours === h ? 'on' : ''} onClick={() => setHours(h)}>{h} h</button>)}</div>
          <button className="btn primary" disabled={!pick.length || F?.status === 'CALCULANDO'} onClick={() => act('forkFuture', { hours, scenarios: pick.map((i) => presets[i]) }, 'Simulando futuros…')}>Simular {pick.length} futuro{pick.length === 1 ? '' : 's'}</button>
        </div>
        <p className="muted small">Copia la planta de ahora mismo y simula hasta 3 futuros a la vez, en paralelo a la planta en directo, para comparar decisiones antes de tomarlas.</p>
        <div className="crisis-grid">{presets.map((p, i) => <button key={p.name} className={`btn sm ${pick.includes(i) ? 'primary' : ''}`} onClick={() => toggle(i)}>{p.name}</button>)}</div>
        {F?.status === 'CALCULANDO' && <div className="kv"><span>Simulando {F.hours} h</span><span className="grow"><Bar v={F.progress || 0} /></span><b>{Math.round((F.progress || 0) * 100)} %</b></div>}
        {F?.status === 'ERROR' && <p className="err">{F.error}</p>}
        {F?.status === 'LISTO' && F.results && (
          <>
            <p className="small">Desde {fmtClock(F.at)} · {F.hours} h simuladas · {F.by}</p>
            <table className="tbl">
              <thead><tr><th>Futuro</th><th className="num">Unidades</th><th className="num">Caja al final</th><th className="num">Paradas</th><th className="num">Madera degradada</th><th className="num">Perdido por calidad</th><th className="num">Pilas rescatadas</th></tr></thead>
              <tbody>{F.results.map((r, j) => (
                <tr key={r.id}><td><i className="roledot" style={{ background: COLORS[j] }} /> {r.name}</td><td className="num">{r.end.units}</td><td className="num">{fmtEur(r.end.cash)}</td><td className="num">{r.end.unplanned}</td><td className="num">{r.end.expired}</td><td className="num">{fmtEur(r.end.qualityLoss)}</td><td className="num">{r.end.rescued}</td></tr>
              ))}</tbody>
            </table>
            <p className="small muted">Unidades fabricadas a lo largo del tiempo</p>
            <MultiChart results={F.results} />
            <p className="small muted">Caja</p>
            <MultiChart results={F.results} key2="cash" fmt={(v) => fmtEur(v)} />
          </>
        )}
      </section>
    </div>
  );
}

// ── Trazabilidad ─────────────────────────────────────────────────────────────
export function Trazabilidad({ st }) {
  const mode = useNet((s) => s.mode);
  const list = st.wood.passports;
  const [sel, setSel] = useState(null);
  const [base, setBase] = useState(location.origin);
  const [pp, setPp] = useState(null);
  useEffect(() => {
    if (mode !== 'remote') return;
    fetch('/api/red').then((r) => r.json()).then((d) => { if (['localhost', '127.0.0.1'].includes(location.hostname) && d.ips?.length) setBase(`http://${d.ips[0]}:${d.port}`); }).catch(() => {});
  }, [mode]);
  const id = sel || list[0]?.id;
  useEffect(() => {
    if (!id || mode !== 'remote') return;
    fetch(`/api/pasaporte/${id}`).then((r) => (r.ok ? r.json() : null)).then(setPp).catch(() => {});
  }, [id, mode]);
  const shown = pp && pp.id === id ? pp : null;
  const url = id ? `${base}/pasaporte/${id}` : null;
  const svg = useMemo(() => (url ? qrSvg(url, { scale: 5, margin: 3 }) : ''), [url]);
  return (
    <div className="grid">
      <section className="card">
        <h2>Palés con pasaporte</h2>
        {list.length ? (
          <table className="tbl"><tbody>{list.map((p) => (
            <tr key={p.id} className={p.id === id ? 'sel' : ''} onClick={() => setSel(p.id)} style={{ cursor: 'pointer' }}>
              <td><b>{p.id}</b></td><td>{p.units} {unitName(p.product, p.units)} de {sp(p.species).toLowerCase()}</td><td><Chip tone={p.grade === 'A' ? 'ok' : p.grade === 'B' ? 'warn' : 'err'}>{p.grade}</Chip></td><td className="muted small">{fmtClock(p.madeAt)}</td>
            </tr>
          ))}</tbody></table>
        ) : <Empty>Cada palé enfardado recibe su pasaporte.</Empty>}
      </section>
      <section className="card">
        <h2>Pasaporte {id || ''}</h2>
        {mode !== 'remote' ? <Empty>El pasaporte público necesita el servidor (el QR abre una página servida por la planta).</Empty> : id ? (
          <>
            <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="small">Escanéalo con el móvil (misma red): <a href={url} target="_blank" rel="noreferrer">{url}</a></p>
            {shown && (
              <>
                <p>Calidad <b>{shown.grade}</b> · humedad {n1(shown.mc)} % · {n1(shown.co2Stored)} kg de CO₂ guardados · {n1(shown.co2Emitted)} kg emitidos</p>
                {shown.lots.map((l) => <p key={l.id} className="small">{l.id}: {l.origin ? `${l.origin.municipio} (${l.origin.provincia}) · parcela ${l.origin.parcel} · ${l.origin.cert}` : 'sin origen'}{l.inspected ? ' · inspeccionado' : ''}</p>)}
              </>
            )}
          </>
        ) : <Empty>Aún no hay palés.</Empty>}
      </section>
    </div>
  );
}

// ── Pregúntale a la planta ───────────────────────────────────────────────────
export function Pregunta({ st }) {
  const [log, setLog] = useState([]);
  const [q, setQ] = useState('');
  const send = (text) => {
    const t = (text ?? q).trim();
    if (!t) return;
    const r = ask(st, t);
    setLog((l) => [...l.slice(-20), { q: t, a: r.lines }]);
    setQ('');
  };
  return (
    <div className="grid">
      <section className="card span2">
        <h2>Pregúntale a la planta</h2>
        <p className="muted small">Responde con los datos del gemelo en este momento. Solo lee: no da órdenes a las máquinas (como en la S12, el asistente tiene lectura sobre el gemelo y nunca escritura sobre el mundo físico). Funciona sin internet.</p>
        <div className="chat">
          {log.map((m, i) => (
            <div key={i}><p className="ask-q">{m.q}</p><div className="ask-a">{m.a.map((l, j) => <p key={j}>{l}</p>)}</div></div>
          ))}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Escribe una pregunta…" />
          <button className="btn primary" disabled={!q.trim()}>Preguntar</button>
        </form>
        <div className="crisis-grid">{EXAMPLES.map((e) => <button key={e} className="btn sm" onClick={() => send(e)}>{e}</button>)}</div>
      </section>
    </div>
  );
}

