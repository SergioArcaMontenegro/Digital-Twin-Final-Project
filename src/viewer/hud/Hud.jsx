// Interfaz superpuesta del visor 3D.
import { useEffect, useMemo, useState } from 'react';
import { ZONES, ZONE_IDS, DEFAULT_PLACEMENTS } from '../../../shared/zones.js';
import { fmtClock, fmtEur, fmtDur, SIM_SPEEDS, SHIFTS, ROLES, PRODUCTS, SPECIES, TONES } from '../../../shared/config.js';
import { T_ALARM } from '../../../shared/sim/twin.js';
import { useNet, live } from '../../net/client.js';
import { useUI } from '../ui.js';
import { CrisisBanner, AirChip, AskBubble } from './WoodHud.jsx';
import {
  Pause, Play, Tag, Move, Home, LayoutDashboard, Smartphone, LogIn, LogOut, Workflow, ChevronDown, ChevronLeft, ChevronRight,
  ArrowLeft, MousePointer2, X, Users, Truck, Factory, RotateCw,
} from 'lucide-react';

const I = (C, size = 15) => <C size={size} strokeWidth={1.8} aria-hidden="true" />;

// Secciones agrupadas en el orden en que pasa la madera
const GROUPS = [
  { name: 'Madera', ids: ['ASE', 'KILN', 'SEC'] },
  { name: 'Línea de producción', ids: ['CEP', 'CNC', 'LIJ', 'ENS', 'BAR', 'PAL'] },
  { name: 'Logística', ids: ['ALM', 'DOCK', 'AGVB'] },
  { name: 'Apoyo', ids: ['CTRL', 'MANT'] },
];
const STATIONS = ['CEP', 'CNC', 'LIJ', 'ENS', 'BAR', 'PAL'];
const SPEEDS_UI = SIM_SPEEDS.filter((v) => v <= 60);
const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } } };

function Fold({ id, title, icon, extra, children, open: def = true }) {
  const [open, setOpen] = useState(() => store.get(`fold.${id}`, def));
  const toggle = () => { setOpen(!open); store.set(`fold.${id}`, !open); };
  return (
    <section className={`fold ${open ? 'open' : ''}`}>
      <button className="fold-head" onClick={toggle} aria-expanded={open}>
        {icon && I(icon, 14)}<span>{title}</span>{extra}<ChevronDown size={14} className="chev" aria-hidden="true" />
      </button>
      {open && <div className="fold-body">{children}</div>}
    </section>
  );
}

const EV_CLASS = { err: 'err', warn: 'warn', ok: 'ok', twin: 'info', plc: 'info', info: '', auto: 'auto' };

function useToast() {
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (!msg) return undefined; const t = setTimeout(() => setMsg(null), 3500); return () => clearTimeout(t); }, [msg]);
  return [msg, setMsg];
}

function LoginModal({ api, onClose, reason }) {
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    const r = await api.login(u, p);
    if (!r.ok) setErr(r.error || 'No se pudo iniciar sesión'); else onClose();
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="panel modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>Iniciar sesión</h3>
        <p className="muted small">{reason || 'Para cambiar la planta hace falta el usuario de gerencia.'}</p>
        <label>Usuario<input value={u} onChange={(e) => setU(e.target.value)} autoFocus /></label>
        <label>Clave<input type="password" value={p} onChange={(e) => setP(e.target.value)} /></label>
        {err && <p className="err small">{err}</p>}
        <div className="row"><button className="btn primary" type="submit">Entrar</button><button className="btn ghost" type="button" onClick={onClose}>Cancelar</button></div>
      </form>
    </div>
  );
}

function TopBar({ api, toast }) {
  const t = useNet((s) => s.tickT);
  const mode = useNet((s) => s.mode), status = useNet((s) => s.status);
  const user = useNet((s) => s.user);
  const tk = live.tick;
  const hud = tk?.hud || {};
  const isAdmin = user?.role === 'gerente';
  const edit = useUI((s) => s.edit);
  const showLabels = useUI((s) => s.showLabels);
  const placements = useNet((s) => s.scene?.placements);
  const [login, setLogin] = useState(null);
  const act = async (a, p) => { const r = await api.action(a, p); if (!r.ok) toast(r.error || 'No se pudo'); };
  const need = (why, fn) => (isAdmin ? fn() : setLogin(why));
  const startEdit = () => need('Para mover las secciones hace falta el usuario de gerencia.', () => useUI.getState().setEdit(true, placements || DEFAULT_PLACEMENTS));
  const conn = mode === 'local' ? 'Simulación local' : status === 'conectado' ? 'En línea' : 'Reconectando…';
  return (
    <header className="topbar panel">
      <div className="brand">
        <div className="logo">GD</div>
        <div><h1>Planta de madera</h1><p><i className={`dot ${status === 'conectado' || mode === 'local' ? 'ok' : 'warn'}`} />{conn}</p></div>
      </div>

      <div className="clock">
        <b>{tk ? fmtClock(t) : '—'}</b>
        <span>Turno de {SHIFTS[hud.shift]?.name.toLowerCase() || '—'}</span>
      </div>

      <div className="play" title="Velocidad de la simulación (×1 = tiempo real)">
        <button className="btn icon" aria-label={tk?.running ? 'Pausa' : 'Continuar'} onClick={() => need('Para pausar la simulación hace falta el usuario de gerencia.', () => act('setRunning', { running: !tk?.running }))}>
          {tk?.running ? I(Pause) : I(Play)}
        </button>
        <div className="seg">
          {SPEEDS_UI.map((v) => (
            <button key={v} className={tk?.speed === v ? 'on' : ''} onClick={() => need('Para cambiar la velocidad hace falta el usuario de gerencia.', () => act('setSimSpeed', { speed: v }))}>×{v}</button>
          ))}
        </div>
      </div>

      <div className="kpis">
        <div className="kpi"><span>Caja</span><b className={hud.cash < 0 ? 'err' : ''}>{fmtEur(hud.cash || 0)}</b></div>
        <div className="kpi"><span>Línea</span><b className={tk?.line?.blocked ? 'warn' : 'ok'} title={tk?.line?.blocked || ''}><i className={`dot ${tk?.line?.blocked ? 'warn' : 'ok'}`} />{tk?.line?.blocked ? 'Parada' : 'En marcha'}</b></div>
        <div className="kpi"><span>Pedidos</span><b>{hud.openOrders ?? 0}{hud.offers ? <small className="warn"> +{hud.offers}</small> : null}</b></div>
        <div className="kpi"><span>Unidades turno</span><b>{hud.shiftUnits ?? 0}</b></div>
        <AirChip />
      </div>

      <div className="group actions">
        <button className={`auto-chip ${hud.auto ? 'on' : ''}`} title={hud.auto ? `Modo automático activo${hud.autoLast ? ` · última decisión: ${hud.autoLast.text}` : ''}` : 'Modo manual'}
          onClick={() => need('Para cambiar el modo automático hace falta el usuario de gerencia.', () => act('setSetting', { key: 'autoMode', value: !hud.auto }))}>
          {I(Workflow, 14)}{hud.auto ? 'Automático' : 'Manual'}
        </button>
        <button className={`btn icon ${showLabels ? 'on' : ''}`} title={showLabels ? 'Ocultar etiquetas' : 'Mostrar etiquetas'} aria-pressed={showLabels} onClick={() => useUI.getState().toggleLabels()}>{I(Tag)}</button>
        {!edit && <button className="btn icon" title="Editar la distribución de la planta" onClick={startEdit}>{I(Move)}</button>}
        <span className="sep" />
        <a className="btn icon" href="/" title="Inicio">{I(Home)}</a>
        <a className="btn icon" href="/admin/" target="_blank" rel="noreferrer" title="Administración">{I(LayoutDashboard)}</a>
        <a className="btn icon" href="/app/" target="_blank" rel="noreferrer" title="App móvil">{I(Smartphone)}</a>
        {user ? <button className="btn ghost" title="Cerrar sesión" onClick={() => api.logout()}>{user.name.split(' ')[0]} {I(LogOut, 14)}</button>
          : <button className="btn ghost" onClick={() => setLogin('')}>{I(LogIn, 14)} Entrar</button>}
      </div>
      {login !== null && <LoginModal api={api} reason={login} onClose={() => setLogin(null)} />}
    </header>
  );
}

function focusZone(plant, id) {
  const z = plant.zones[id];
  const [lx, lz] = z.def.size;
  const d = Math.max(lx, lz) * 0.9 + 6;
  useUI.getState().setFocus({ pos: [z.pl.x + d * 0.35, d * 0.75, z.pl.z + d * 0.95], target: [z.pl.x, 1, z.pl.z] });
}

function stationState(tk, id) {
  const i = STATIONS.indexOf(id);
  if (i < 0 || !tk?.line) return null;
  const tr = tk.line.trays[i], w = tk.line.work?.[id];
  if (!tr) return { tone: '', text: 'vacía' };
  if (id !== 'PAL' && !tr.route.includes(id)) return { tone: '', text: 'no pasa' };
  if (w?.wait) return { tone: 'warn', text: 'espera' };
  if (w && !w.done && tk.line.phase === 'WORK') return { tone: 'ok', text: 'trabajando' };
  return { tone: 'ok', text: 'lista' };
}

function LeftPanel({ plant }) {
  const [open, setOpen] = useState(() => store.get('panel.left', true));
  const sel = useUI((s) => s.selected);
  useNet((s) => s.tickT);
  const tk = live.tick;
  const toggle = (v) => { setOpen(v); store.set('panel.left', v); };
  if (!open) return <aside className="side left panel collapsed"><button className="collapse" title="Mostrar panel" onClick={() => toggle(true)}>{I(ChevronRight, 14)}</button></aside>;
  const posts = Object.values(tk?.posts || {});
  const missing = posts.filter((p) => !p.staffed).length;
  const agvs = tk?.logistics?.agvs || [];
  return (
    <aside className="side left panel">
      <button className="collapse" title="Ocultar panel" onClick={() => toggle(false)}>{I(ChevronLeft, 14)}</button>
      <section className="side-title"><h2>{I(Factory, 14)} Planta</h2><p className="muted small">Pulsa una sección para ir a ella.</p></section>
      {GROUPS.map((g) => (
        <Fold key={g.name} id={`g.${g.name}`} title={g.name}>
          <div className="zone-list">
            {g.ids.filter((id) => ZONES[id]).map((id) => {
              const s = stationState(tk, id);
              return (
                <button key={id} className="zone-item" onClick={() => focusZone(plant, id)}>
                  <i style={{ background: ZONES[id].color }} /><span className="zn">{ZONES[id].short}</span>
                  {ZONES[id].cell && tk ? <ZoneRobots id={id} /> : s ? <span className={`right st ${s.tone}`}>{s.text}</span> : null}
                </button>
              );
            })}
          </div>
        </Fold>
      ))}
      <Fold id="vehiculos" title="Vehículos" icon={Truck} extra={<span className="count">{agvs.filter((a) => a.state === 'MOVING' || a.state === 'ACTION').length}/{agvs.length} activos</span>}>
        {agvs.map((a) => (
          <button key={a.id} className={`agv-row ${sel === a.id ? 'on' : ''}`} onClick={() => useUI.getState().select(a.id)}>
            <b>{a.id}</b>
            <span className={`st ${a.state === 'WAIT' ? 'warn' : a.state === 'IDLE' ? '' : 'ok'}`}>{a.state === 'MOVING' ? 'en ruta' : a.state === 'WAIT' ? 'espera' : a.state === 'ACTION' ? 'cargando' : 'libre'}</span>
            <span className="muted small ellipsis">{a.state === 'WAIT' ? a.wait : a.mission}</span>
            <span className="batt" title={`Batería ${Math.round(a.battery)} %`}><i style={{ width: `${a.battery}%`, background: a.battery < 25 ? 'var(--err)' : 'var(--ok)' }} /></span>
          </button>
        ))}
      </Fold>
      <Fold id="personal" title="Personal del turno" icon={Users} open={false} extra={missing ? <span className="count warn">{missing} sin cubrir</span> : <span className="count">completo</span>}>
        {posts.map((p) => (
          <div key={p.id} className="post">
            <span className={`dot ${p.staffed ? 'ok' : 'err'}`} />
            <div><b>{p.name}</b><p className="muted small">{p.staffed ? p.who.join(', ') : `Sin personal · se detiene ${p.stops}`}</p></div>
          </div>
        ))}
      </Fold>
    </aside>
  );
}
function ZoneRobots({ id }) {
  const rs = Object.values(live.tick.robots).filter((r) => r.cellId === id);
  return <span className="right zr">{rs.map((r) => <i key={r.id} className={`dot ${r.status === 'FAULT' ? 'err' : r.status === 'MAINT' ? 'info' : r.temp > T_ALARM - 10 ? 'warn' : 'ok'}`} title={r.id} />)}</span>;
}

function Bar({ v, max = 1, warn, err }) {
  const k = Math.max(0, Math.min(1, v / max));
  const c = err !== undefined && v >= err ? 'var(--err)' : warn !== undefined && v >= warn ? 'var(--warn)' : 'var(--ok)';
  return <span className="bar"><i style={{ width: `${k * 100}%`, background: c }} /></span>;
}

function RobotDetail({ id, api, toast }) {
  useNet((s) => s.tickT);
  const user = useNet((s) => s.user);
  const r = live.tick?.robots?.[id];
  if (!r) return null;
  const isAdmin = user?.role === 'gerente';
  const st = { RUN: ['ok', 'En marcha'], MAINT: ['info', 'Mantenimiento'], FAULT: ['err', 'Avería'] }[r.status];
  const set = async (p) => { const res = await api.action('setRobot', { robotId: id, ...p }); if (!res.ok) toast(res.error); };
  return (
    <section>
      <h3>{id} <span className={`chip ${st[0]}`}>{st[1]}</span></h3>
      <p className="muted small">{ZONES[r.cellId].name}{r.reason ? ` · ${r.reason}` : ''}</p>
      <div className="metrics">
        <div><span>Temperatura</span><b>{r.temp.toFixed(1)} °C</b><Bar v={r.temp} max={120} warn={T_ALARM - 10} err={T_ALARM} /></div>
        <div><span>Desgaste reductora</span><b>{Math.round(r.wear * 100)} %</b><Bar v={r.wear} warn={0.6} err={0.85} /></div>
        <div><span>Vida útil estimada</span><b>{r.rul > 9999 ? '> 9999 h' : `${r.rul} h`}</b></div>
        <div><span>Ciclo (duty)</span><b>{Math.round(r.duty * 100)} %</b></div>
        <div><span>Corriente</span><b>{r.current.toFixed(1)} A</b></div>
        <div><span>Reparto</span><b>{r.share.toFixed(1)}</b></div>
        <div><span>Velocidad</span><b>{Math.round(r.speed * 100)} %{r.accelF < 1 ? ' · acel. −12 %' : ''}</b></div>
        <div><span>Ciclos</span><b>{r.cycles}</b></div>
      </div>
      {isAdmin ? (
        <div className="ctl">
          <label className="small">Velocidad del robot · {Math.round(r.speed * 100)} %
            <input type="range" min="50" max="130" step="5" value={Math.round(r.speed * 100)} onChange={(e) => set({ speed: +e.target.value / 100 })} />
          </label>
          <p className="muted small">Más velocidad = más producción, pero más calor y desgaste (× v²).</p>
        </div>
      ) : <p className="muted small">Inicia sesión como gerencia para cambiar la velocidad.</p>}
    </section>
  );
}

function AgvDetail({ id }) {
  useNet((s) => s.tickT);
  const a = live.tick?.logistics?.agvs.find((x) => x.id === id);
  if (!a) return null;
  return (
    <section>
      <h3>{a.id} <span className="chip">{a.type === 'forklift' ? 'carretilla con conductor' : a.type === 'fork' ? 'AGV de horquillas' : 'AGV de elevación'}</span></h3>
      <p className="muted small">{a.label}</p>
      <div className="metrics">
        <div><span>Estado</span><b>{{ MOVING: 'En ruta', WAIT: 'Esperando', ACTION: 'Cargando / descargando', IDLE: 'Libre' }[a.state] || a.state}</b></div>
        <div><span>Misión</span><b>{a.mission}</b></div>
        {a.wait && <div><span>Espera</span><b className="warn">{a.wait}</b></div>}
        <div><span>Batería</span><b>{Math.round(a.battery)} %</b><Bar v={100 - a.battery} max={100} warn={70} err={80} /></div>
        <div><span>Recorrido</span><b>{(a.travel / 1000).toFixed(1)} km</b></div>
        <div><span>Carga</span><b>{a.load ? (a.load.kind === 'stack' ? `Pila ${a.load.dry ? 'seca' : 'verde'} de ${SPECIES[a.load.species]?.name.toLowerCase()} (${a.load.boards} tablas)` : `Palé ${a.load.pallet?.id} · ${a.load.pallet?.units} ${PRODUCTS[a.load.pallet?.product]?.unit}`) : '—'}</b></div>
      </div>
      <p className="muted small">La línea discontinua es la ruta A* calculada sobre la rejilla de la planta.</p>
    </section>
  );
}

function LineOverview() {
  useNet((s) => s.tickT);
  const st = useNet((s) => s.state);
  const tk = live.tick;
  if (!tk) return null;
  const L = tk.line;
  return (
    <section>
      <h2>Línea de producción</h2>
      <p className={L.blocked ? 'warn' : 'ok'}><i className={`dot ${L.blocked ? 'warn' : 'ok'}`} />{L.blocked || (L.phase === 'TRANSFER' ? 'Avanzando bandejas' : 'Trabajando')}</p>
      <div className="flow" role="list">
        {STATIONS.map((s, i) => {
          const tr = L.trays[i];
          const state = stationState(tk, s);
          return (
            <div key={s} role="listitem" className={`step ${state?.tone || ''} ${tr ? '' : 'empty'}`} title={tr ? `${PRODUCTS[tr.product].name} · ${SPECIES[tr.species].name}${tr.tone !== 'natural' ? ` · ${TONES[tr.tone].name}` : ''} · ${state?.text}` : 'vacía'}>
              <b>{s}</b><span>{tr ? PRODUCTS[tr.product].short.toLowerCase() : '—'}</span>
            </div>
          );
        })}
      </div>
      <p className="muted small">Ciclo medio {L.avgCycle ? `${L.avgCycle.toFixed(0)} s` : '—'} · último {L.lastCycle ? `${L.lastCycle.toFixed(0)} s` : '—'}. Pasa el ratón por una estación para ver qué lleva.</p>
      {st && (
        <>
          <h2 className="mt">Próximas órdenes</h2>
          {st.plan.filter((p) => p.status !== 'HECHA').slice(0, 4).map((p) => (
            <div key={p.id} className="po">
              <div className="po-h"><b>{p.qty} {PRODUCTS[p.product].unit} de {SPECIES[p.species].name.toLowerCase()}</b><span className="muted small">{p.done}/{p.qty}</span></div>
              <Bar v={p.done} max={p.qty} />
              <span className="muted small">{p.id} · {p.orderId ? `pedido ${p.orderId}` : 'para stock'}</span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function RightPanel({ api, toast }) {
  const sel = useUI((s) => s.selected);
  const [open, setOpen] = useState(() => store.get('panel.right', true));
  const toggle = (v) => { setOpen(v); store.set('panel.right', v); };
  if (!open) return <aside className="side right panel collapsed"><button className="collapse" title="Mostrar panel" onClick={() => toggle(true)}>{I(ChevronLeft, 14)}</button></aside>;
  const isRobot = sel && live.tick?.robots?.[sel];
  const isAgv = sel && live.tick?.logistics?.agvs?.some((a) => a.id === sel);
  const detail = isRobot || isAgv;
  return (
    <aside className="side right panel">
      <button className="collapse" title="Ocultar panel" onClick={() => toggle(false)}>{I(ChevronRight, 14)}</button>
      {detail && <button className="back" onClick={() => useUI.getState().select(null)}>{I(ArrowLeft, 14)} Volver al resumen</button>}
      {isRobot ? <RobotDetail id={sel} api={api} toast={toast} /> : isAgv ? <AgvDetail id={sel} /> : <LineOverview />}
      {!detail && <Twin />}
      {!detail && <AutoPanel />}
    </aside>
  );
}

function Hint() {
  const [show, setShow] = useState(() => store.get('hint3d', true));
  if (!show) return null;
  return (
    <div className="hint panel">
      {I(MousePointer2, 14)}
      <span><b>Arrastra</b> para girar</span><span><b>Rueda</b> para acercar</span><span><b>Clic derecho</b> para desplazar</span><span><b>Clic</b> en un robot o vehículo para ver su estado</span>
      <button className="btn icon ghost" title="Entendido" onClick={() => { setShow(false); store.set('hint3d', false); }}>{I(X, 14)}</button>
    </div>
  );
}

function AutoPanel() {
  const st = useNet((s) => s.state);
  if (!st?.settings?.autoMode) return null;
  const d = st.auto?.decisions?.slice(0, 5) || [];
  return (
    <Fold id="auto" title="Modo automático" icon={Workflow} extra={<span className="count ok">activo</span>} open={false}>
      {d.length ? d.map((x, i) => <p key={i} className="small"><b>{fmtClock(x.t, false)} · {x.area}</b> {x.text}</p>) : <p className="muted small">Coordinando pedidos, plan, compras, máquinas, logística y plantilla…</p>}
    </Fold>
  );
}

function Twin() {
  const st = useNet((s) => s.state);
  const rec = st?.recommendation;
  if (!st) return null;
  return (
    <Fold id="twin" title="Gemelo · decisión de turno" open={false} extra={st.settings.twinEnabled ? (rec?.status === 'PENDIENTE' ? <span className="count warn">pendiente</span> : null) : <span className="count warn">desactivado</span>}>
      {!rec ? <p className="muted small">Se calcula 15 min después de cada cambio de turno.</p> : (
        <>
          <p className="small"><span className={`chip ${rec.status === 'PENDIENTE' ? 'warn' : rec.status === 'APROBADA' ? 'ok' : ''}`}>{rec.status}</span> {fmtClock(rec.at)}{rec.by ? ` · ${rec.by}` : ''}</p>
          {rec.items.map((it, i) => <p key={i} className="small">• {it.text}</p>)}
          {rec.status === 'PENDIENTE' && <p className="muted small">La aprueba el jefe de turno desde su app (o la administración).</p>}
        </>
      )}
      <p className="muted small">Paradas no programadas: <b>{st.kpi.unplanned}</b> · simultáneas: <b>{st.kpi.simultaneous}</b> · preventivos: <b>{st.kpi.maint}</b> · sin paradas: {fmtDur(st.kpi.sinceStop)}</p>
    </Fold>
  );
}

function Ticker() {
  const st = useNet((s) => s.state);
  const ev = st?.events?.slice(0, 3) || [];
  return (
    <footer className="ticker panel">
      {ev.map((e, i) => <span key={`${e.t}-${i}`} className={EV_CLASS[e.level] || ''}><b>{fmtClock(e.t, false)}</b> {e.msg}</span>)}
    </footer>
  );
}

// ── Modo edición ─────────────────────────────────────────────────────────────
function EditPanel({ api, usePlant, toast }) {
  const draft = useUI((s) => s.draft);
  const editZone = useUI((s) => s.editZone);
  const plant = usePlant();
  const placements = useNet((s) => s.scene?.placements);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const key = (e) => {
      const { editZone: z, draft: d, setDraft } = useUI.getState();
      if (!z || !ZONES[z].movable || e.target.tagName === 'INPUT') return;
      const step = e.shiftKey ? 5 : 1;
      const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (e.key === 'r' || e.key === 'R') setDraft({ ...d, [z]: { ...d[z], rot: (d[z].rot + 1) % 4 } });
      else if (mv) { e.preventDefault(); setDraft({ ...d, [z]: { ...d[z], x: d[z].x + mv[0], z: d[z].z + mv[1] } }); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const changed = useMemo(() => ZONE_IDS.filter((id) => JSON.stringify(draft[id]) !== JSON.stringify(placements?.[id])), [draft, placements]);
  const apply = async () => {
    setBusy(true);
    const r = await api.action('applyLayout', { placements: draft });
    setBusy(false);
    if (!r.ok) { toast(r.error || 'Distribución no válida'); return; }
    toast('Distribución aplicada · la planta se reorganiza');
    useUI.getState().setEdit(false);
  };
  const rot = (id) => useUI.getState().setDraft({ ...draft, [id]: { ...draft[id], rot: (draft[id].rot + 1) % 4 } });
  return (
    <aside className="side right panel edit-panel">
      <section>
        <h2>Modo edición</h2>
        <p className="small">Arrastra una sección para moverla (rejilla de 1 m). <b>R</b> gira 90°, flechas = mover (⇧ ×5).</p>
        <p className="muted small">La cinta se reenruta sola entre estaciones y los AGV recalculan sus rutas. Las zonas en rojo no son válidas.</p>
      </section>
      <section>
        <h2>Secciones</h2>
        <div className="zone-list">
          {ZONE_IDS.map((id) => (
            <div key={id} className={`zone-item ${editZone === id ? 'on' : ''}`} onClick={() => { useUI.getState().setEditZone(id); focusZone(plant, id); }}>
              <i style={{ background: ZONES[id].color }} />{ZONES[id].short}
              <span className="right muted small">{draft[id].x}, {draft[id].z} · {draft[id].rot * 90}°</span>
              {ZONES[id].movable ? <button className="btn icon" title="Girar 90°" onClick={(e) => { e.stopPropagation(); rot(id); }}>{I(RotateCw, 14)}</button> : <span className="chip">fija</span>}
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Validación</h2>
        {plant.valid ? <p className="ok">Distribución válida · cinta de {plant.conveyor.length.toFixed(1)} m</p>
          : plant.errors.slice(0, 8).map((e, i) => <p key={i} className="err small">{e.msg}</p>)}
        <p className="muted small">{changed.length ? `${changed.length} sección(es) modificada(s): ${changed.join(', ')}` : 'Sin cambios'}</p>
      </section>
      <div className="row">
        <button className="btn primary" disabled={!plant.valid || !changed.length || busy} onClick={apply}>Aplicar</button>
        <button className="btn" onClick={() => useUI.getState().setDraft(structuredClone(DEFAULT_PLACEMENTS))}>Distribución inicial</button>
        <button className="btn ghost" onClick={() => useUI.getState().setEdit(false)}>Cancelar</button>
      </div>
    </aside>
  );
}

export function Hud({ api, usePlant }) {
  const edit = useUI((s) => s.edit);
  const plant = usePlant();
  const [msg, toast] = useToast();
  return (
    <div className="hud">
      <TopBar api={api} toast={toast} />
      {!edit && <LeftPanel plant={plant} />}
      {edit ? <EditPanel api={api} usePlant={usePlant} toast={toast} /> : <RightPanel api={api} toast={toast} />}
      {!edit && <Ticker />}
      {!edit && <CrisisBanner />}
      {!edit && <AskBubble />}
      {!edit && <Hint />}
      {msg && <div className="toast panel">{msg}</div>}
      {edit && <div className="edit-banner panel">MODO EDICIÓN · los cambios no se aplican hasta pulsar «Aplicar»</div>}
    </div>
  );
}

export { ROLES };
