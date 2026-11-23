// Pestaña «Modo automático» de la administración: interruptor general, lo que el
// sistema está decidiendo y la proyección con la que lo decide (plan, madera, camiones).
import { useState } from 'react';
import { PRODUCTS, SPECIES, fmtClock, fmtDur } from '../../shared/config.js';
import { Chip, Empty, productLabel } from '../ui/common.jsx';
import { ProductIcon } from './icons.jsx';

const AREAS = ['Todas', 'Pedidos', 'Producción', 'Compras', 'Máquinas', 'Logística', 'Plantilla', 'Stock'];
const AREA_TONE = { Pedidos: 'info', Producción: 'ok', Compras: 'warn', Máquinas: '', Logística: 'info', Plantilla: 'warn', Stock: '' };

export function AutoBadge({ st }) {
  return st.settings.autoMode ? <Chip tone="ok">automático</Chip> : <Chip>manual</Chip>;
}

export function Automatico({ st, act }) {
  const A = st.auto || {};
  const on = !!st.settings.autoMode;
  const [area, setArea] = useState('Todas');
  const v = A.view;
  const k = A.kpi || {};
  const list = (A.decisions || []).filter((d) => area === 'Todas' || d.area === area);
  const rel = (t) => (t <= st.t + 30 ? 'ahora' : `en ${fmtDur(t - st.t)}`);
  return (
    <div className="grid">
      <section className={`card span2 auto-hero ${on ? 'on' : ''}`}>
        <div className="row">
          <div>
            <h2>Modo automático</h2>
            <p className="big">{on ? 'La planta se coordina sola' : 'Desactivado: decides tú'}</p>
          </div>
          <span className="spacer" />
          <label className="switch big"><input type="checkbox" checked={on} onChange={(e) => act('setSetting', { key: 'autoMode', value: e.target.checked }, e.target.checked ? 'Modo automático activado' : 'Modo automático desactivado')} /><span>{on ? 'Activado' : 'Activar'}</span></label>
        </div>
        <div className="auto-areas">
          <div><b>Pedidos</b><span>Acepta solo lo que puede entregar a tiempo sin retrasar otros pedidos y con margen.</span></div>
          <div><b>Producción</b><span>Ordena el plan por fecha de entrega, adelanta lo que ya tiene madera y agrupa especies.</span></div>
          <div><b>Compras y recepciones</b><span>Calcula cuándo estará seca cada tabla (camión, descarga, sierra, secadero) y compra justo a tiempo.</span></div>
          <div><b>Máquinas</b><span>Ajusta el takt y la velocidad de cada robot al cuello de botella; frena los calientes o desgastados y aprueba el gemelo.</span></div>
          <div><b>Logística</b><span>Las tareas de muelle y patio se hacen al momento y el camión sale antes si un pedido no llega.</span></div>
          <div><b>Plantilla y stock</b><span>Lleva a cada trabajador a su puesto, equilibra turnos y fabrica para stock si la línea se va a quedar sin trabajo.</span></div>
        </div>
        {on && <p className="muted small">Puedes seguir tocando todo a mano: el sistema lo respeta, pero cada minuto vuelve a ordenar el plan y cada 10 minutos revisa máquinas y plantilla.</p>}
      </section>

      <section className="card span2">
        <div className="kpis">
          <div className="kpi ok"><span>Pedidos aceptados</span><b>{k.accepted || 0}</b><small>{k.rejected || 0} rechazados por plazo o margen</small></div>
          <div className="kpi"><span>Compras de madera</span><b>{k.bought || 0}</b><small>camiones pedidos</small></div>
          <div className="kpi"><span>Replanificaciones</span><b>{k.resequenced || 0}</b><small>cambios de orden del plan</small></div>
          <div className="kpi"><span>Ajustes de máquinas</span><b>{k.speedChanges || 0}</b><small>velocidades de robot</small></div>
          <div className="kpi"><span>Plantilla</span><b>{k.moves || 0}</b><small>cambios de zona o turno</small></div>
          <div className="kpi"><span>Salidas anticipadas</span><b>{k.early || 0}</b><small>camiones de expedición</small></div>
        </div>
      </section>

      <section className="card span2">
        <h2>Plan proyectado</h2>
        {!on || !v ? <Empty>Activa el modo automático para ver la proyección.</Empty> : v.proj.length ? (
          <table className="tbl">
            <thead><tr><th>Orden</th><th>Producto</th><th>Destino</th><th>Madera lista</th><th>Empieza</th><th>Termina</th><th>Entrega</th><th>Holgura</th></tr></thead>
            <tbody>{v.proj.map((x) => {
              const slack = x.due === null || !Number.isFinite(x.due) ? null : x.due - x.end;
              return (
                <tr key={x.id}>
                  <td><b>{x.id}</b></td>
                  <td><ProductIcon id={x.product} /> {productLabel({ ...x, qty: x.left })}</td>
                  <td>{x.orderId ? <Chip tone="info">{x.orderId}</Chip> : <Chip>stock</Chip>}</td>
                  <td className={x.ready > st.t + 60 ? 'warn' : 'ok'}>{x.short ? 'falta comprar' : rel(x.ready)}</td>
                  <td>{rel(x.start)}</td>
                  <td>{fmtClock(x.end)}</td>
                  <td>{slack === null ? '—' : fmtClock(x.due)}</td>
                  <td>{slack === null ? <span className="muted">—</span> : <Chip tone={slack < 0 ? 'err' : slack < 3600 ? 'warn' : 'ok'}>{slack < 0 ? `−${fmtDur(-slack)}` : fmtDur(slack)}</Chip>}</td>
                </tr>
              );
            })}</tbody>
          </table>
        ) : <Empty>No hay órdenes pendientes.</Empty>}
      </section>

      <section className="card">
        <h2>Madera por especie</h2>
        {!on || !v ? <Empty>—</Empty> : (
          <table className="tbl">
            <thead><tr><th>Especie</th><th className="num">Necesita</th><th className="num">En proceso</th><th className="num">Seca ya</th><th className="num">Patio</th><th>Próximo camión</th></tr></thead>
            <tbody>{v.supply.map((s) => (
              <tr key={s.species}>
                <td><i className="roledot" style={{ background: SPECIES[s.species].wood }} /> {SPECIES[s.species].name}</td>
                <td className="num">{s.need}</td>
                <td className={`num ${s.have < s.need ? 'warn' : ''}`}>{s.have}</td>
                <td className="num">{s.dryNow}</td>
                <td className="num">{s.yard}{s.inTransit ? <small className="muted"> +{s.inTransit}</small> : null}</td>
                <td>{s.nextEta ? `${s.nextId} · ${rel(s.nextEta)}` : <span className="muted">—</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <p className="muted small">Tablas: «En proceso» incluye pila de la cepilladora, secadero, pila verde, patio y camiones en camino.</p>
      </section>

      <section className="card">
        <h2>Recepción de camiones de troncos</h2>
        {!on || !v?.trucks?.length ? <Empty>No hay camiones en camino.</Empty> : (
          <table className="tbl">
            <thead><tr><th>Compra</th><th>Carga</th><th>Llega</th><th>Descargado</th><th>Seco en línea</th></tr></thead>
            <tbody>{v.trucks.map((x) => (
              <tr key={x.id}>
                <td><b>{x.id}</b></td>
                <td>{x.logs} de {SPECIES[x.species].name.toLowerCase()}</td>
                <td>{x.status === 'EN_CAMINO' ? rel(x.eta) : <Chip tone="info">{x.status.toLowerCase().replace('_', ' ')}</Chip>}</td>
                <td>{rel(x.unloaded)}</td>
                <td>{rel(x.dry)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <p className="muted small">Hay una sola zona de descarga: los camiones esperan turno; el sistema lo tiene en cuenta al decidir cuándo comprar.</p>
      </section>

      <section className="card span2">
        <div className="row"><h2>Decisiones</h2><span className="spacer" />
          <div className="seg">{AREAS.map((a) => <button key={a} className={area === a ? 'on' : ''} onClick={() => setArea(a)}>{a}</button>)}</div>
        </div>
        {list.length ? (
          <ul className="events auto-log">{list.map((d, i) => (
            <li key={`${d.t}-${i}`}><time>{fmtClock(d.t)}</time><span><Chip tone={AREA_TONE[d.area]}>{d.area}</Chip> {d.text}</span></li>
          ))}</ul>
        ) : <Empty>Sin decisiones todavía.</Empty>}
      </section>
    </div>
  );
}
