// "Pregúntale a la planta": answers questions in Spanish from the twin's state, read only.
// No language model: intent by keywords, answer built from the numbers of the state.
import { SPECIES, PRODUCTS, ROBOT_CELLS, fmtClock, fmtEur, fmtDur, unitName } from './config.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const n1 = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('es-ES', { maximumFractionDigits: 1 }));
const life = (h) => (h === null || h === undefined ? 'más de 10 días' : h < 1 ? 'menos de 1 h' : `${n1(h)} h`);
const sp = (k) => SPECIES[k]?.name.toLowerCase() || k;

export const EXAMPLES = [
  '¿Qué madera tengo que mover primero?',
  '¿Cómo va el secadero?',
  '¿Qué humedad hay hoy?',
  '¿Dónde está el AGV-B?',
  '¿Qué robot está peor?',
  '¿Hay pedidos en riesgo?',
  '¿Cuánto ahorramos con la biomasa?',
  '¿Cómo puedo mejorar la distribución?',
  '¿De dónde viene el palé PL-80?',
  '¿Ha habido casi-choques?',
];

const INTENTS = [
  { id: 'fefo', w: ['primero', 'caduca', 'mover', 'vida', 'fefo', 'urgente', 'lote', 'pila', 'estropea', 'pudre', 'azul'] },
  { id: 'pallet', w: ['pale', 'pasaporte', 'origen', 'viene', 'trazab', 'pl-'] },
  { id: 'kiln', w: ['secadero', 'secado', 'secar', 'camara'] },
  { id: 'climate', w: ['humedad', 'clima', 'tiempo', 'llueve', 'lluvia', 'temperatura', 'calor', 'frio', 'tiempo hace'] },
  { id: 'vehicle', w: ['agv', 'carretilla', 'car-1', 'donde esta', 'bateria'] },
  { id: 'robots', w: ['robot', 'brazo', 'desgaste', 'mantenimiento', 'averia', 'rul'] },
  { id: 'orders', w: ['pedido', 'retraso', 'tarde', 'entrega', 'cliente', 'riesgo'] },
  { id: 'biomass', w: ['biomasa', 'caldera', 'astilla', 'serrin', 'corteza'] },
  { id: 'money', w: ['caja', 'dinero', 'ganado', 'ganamos', 'ventas', 'factur', 'coste', 'gasto', 'beneficio'] },
  { id: 'layout', w: ['mejor', 'distribucion', 'optimiz', 'layout', 'mover zona', 'reorganiz'] },
  { id: 'safety', w: ['seguridad', 'choque', 'casi', 'accidente', 'peligro'] },
  { id: 'crisis', w: ['crisis', 'emergencia', 'problema', 'pasa algo'] },
  { id: 'staff', w: ['turno', 'quien', 'personal', 'plantilla', 'gente', 'operario'] },
  { id: 'production', w: ['produc', 'cuantas', 'unidades', 'fabricad', 'linea', 'cinta'] },
];

/** Answer `question` with the data in `state` (the apps' state snapshot). Returns { intent, text, lines }. */
export function ask(state, question) {
  const q = norm(question);
  const W = state?.wood;
  const at = state ? `Dato de las ${fmtClock(state.t)} (hora de la simulación).` : '';
  if (!state || !W) return { intent: 'none', text: 'Todavía no tengo datos de la planta.', lines: [] };
  const score = INTENTS.map((it) => ({ id: it.id, n: it.w.filter((w) => q.includes(w)).length })).sort((a, b) => b.n - a.n);
  const intent = score[0].n ? score[0].id : 'help';
  const L = [];
  const say = (s) => L.push(s);

  if (intent === 'fefo') {
    const items = [
      ...W.lots.filter((l) => l.status === 'PATIO').map((l) => ({ id: l.id, what: `${l.logs} troncos de ${sp(l.species)} en el patio`, life: l.life, q: l.q })),
      ...W.kilnStacks.filter((s) => s.where !== 'secando').map((s) => ({ id: s.id, what: `pila seca de ${sp(s.species)} a la salida del secadero`, life: s.life, q: s.q })),
      ...W.sec.filter(Boolean).map((s) => ({ id: s.id, what: `pila de ${sp(s.species)} en el almacén de secos`, life: s.life, q: s.q })),
    ].sort((a, b) => (a.life ?? 1e9) - (b.life ?? 1e9)).slice(0, 3);
    if (!items.length) say('No hay madera esperando ahora mismo.');
    else {
      say(`Lo primero es ${items[0].id}: ${items[0].what}, que pierde calidad en ${life(items[0].life)} (calidad actual ${Math.round(items[0].q * 100)} %).`);
      for (const it of items.slice(1)) say(`Después, ${it.id}: ${it.what} (${life(it.life)}).`);
      const quarantine = W.lots.filter((l) => l.status === 'CUARENTENA');
      if (quarantine.length) say(`Ojo: ${quarantine.map((l) => l.id).join(', ')} está en cuarentena y no se puede serrar hasta inspeccionarlo.`);
      say(W.fefo ? 'El gemelo ordena la madera por vida restante (FEFO), no por orden de llegada.' : 'El gemelo de la madera está apagado: se sigue el orden de llegada (FIFO).');
    }
  } else if (intent === 'climate') {
    const c = W.climate;
    say(`Fuera hay ${n1(c.tExt)} °C y ${c.hrExt} % de humedad${c.rain > 0.2 ? `, con lluvia (${n1(c.rain)} mm/h)` : ''} · fuente: ${c.src === 'open-meteo' ? `previsión real de Open-Meteo${c.place ? ` para ${c.place}` : ''}` : c.src === 'crisis' ? 'escenario de crisis' : 'clima sintético'}.`);
    say(`Con ese aire, la madera tiende a ${n1(c.emcExt)} % de humedad en el patio, ${n1(c.emcCov)} % bajo la cubierta del secadero, ${n1(c.emcInt)} % en la nave y ${n1(c.emcSec)} % en el almacén de secos.`);
    say(c.emcCov > 14 ? 'Las pilas secas que esperan a la salida del secadero están recuperando humedad: conviene moverlas.' : 'Las pilas secas aguantan bien a la salida del secadero.');
  } else if (intent === 'kiln') {
    const drying = W.kilnStacks.filter((s) => s.where === 'secando');
    const waiting = W.kilnStacks.filter((s) => s.where !== 'secando');
    if (W.kilnFault) say(`El secadero está averiado desde las ${fmtClock(W.kilnFault.since, false)}${W.kilnFault.repairEnd ? ` y lo están reparando (listo a las ${fmtClock(W.kilnFault.repairEnd, false)})` : ': falta que mantenimiento empiece la reparación'}.`);
    say(`${drying.length} pilas secando${drying.length ? ` (humedad media ${n1(drying.reduce((a, s) => a + s.mc, 0) / drying.length)} %; la próxima sale en ${fmtDur(Math.min(...drying.map((s) => s.left)))})` : ''} y ${waiting.length} secas esperando a la cepilladora.`);
    const pen = Object.entries(W.kilnPenalty).filter(([, v]) => v > 0);
    if (pen.length) say(`Con el programa actual se seca demasiado rápido para ${pen.map(([k, v]) => `${sp(k)} (−${Math.round(v * 100)} % de calidad)`).join(' y ')}.`);
    say(`La caldera de biomasa ${W.biomass.silo > 0.1 ? `cubre el calor del secadero (quedan ${n1(W.biomass.silo)} t de astilla)` : 'no tiene astilla: el secadero tira de energía comprada'}.`);
  } else if (intent === 'vehicle') {
    const id = (q.match(/agv-?\s?([abcd])/) || [])[1];
    const list = (state.agvs || []).filter((a) => (id ? a.id === `AGV-${id.toUpperCase()}` : q.includes('carretilla') ? a.type === 'forklift' : true));
    for (const a of list.slice(0, 5)) say(`${a.id}: ${a.mission.toLowerCase()} · ${a.state === 'MOVING' ? 'en marcha' : a.state === 'WAIT' ? `esperando (${a.wait})` : a.state === 'ACTION' ? 'cargando o descargando' : 'parado'} · batería ${a.battery} %.`);
    if (state.forkAlert && list.some((a) => a.type === 'forklift')) say(`Aviso a la carretilla: ${state.forkAlert.id} a ${n1(state.forkAlert.d)} m.`);
  } else if (intent === 'robots') {
    const rs = Object.values(state.robots || {}).sort((a, b) => b.wear - a.wear);
    const r = rs[0];
    if (r) say(`El brazo más gastado es ${r.id} (${r.cellId}): desgaste ${Math.round(r.wear * 100)} %, ${n1(r.temp)} °C, vida útil estimada ${r.rul ? `${Math.round(r.rul)} h` : '—'}.`);
    const faults = rs.filter((x) => x.status === 'FAULT');
    if (faults.length) say(`Parados por avería: ${faults.map((x) => x.id).join(', ')}.`);
    const rec = state.recommendation;
    if (rec) say(`Última propuesta del gemelo (${rec.status.toLowerCase()}): ${(rec.items || []).map((i) => i.text.replace(/\.$/, '')).join(' · ') || 'sin acciones'}.`);
  } else if (intent === 'orders') {
    const open = (state.orders || []).filter((o) => ['ACEPTADO', 'EN_PRODUCCION', 'LISTO'].includes(o.status)).sort((a, b) => a.due - b.due);
    const late = open.filter((o) => o.due < state.t);
    const soon = open.filter((o) => o.due >= state.t && o.due - state.t < 6 * 3600 && o.produced < o.qty);
    say(`${open.length} pedidos en curso: ${late.length} ya fuera de plazo y ${soon.length} que vencen en menos de 6 h sin estar terminados.`);
    for (const o of [...late, ...soon].slice(0, 3)) say(`${o.id} · ${o.client}: ${o.produced}/${o.qty} ${PRODUCTS[o.product].unit}, vence ${fmtClock(o.due)}.`);
    const offers = (state.orders || []).filter((o) => o.status === 'OFERTA').length;
    if (offers) say(offers === 1 ? 'Hay 1 oferta esperando respuesta del comercial.' : `Hay ${offers} ofertas esperando respuesta del comercial.`);
  } else if (intent === 'biomass') {
    const b = W.biomass;
    say(`El silo de astilla y corteza tiene ${n1(b.silo)} t de ${b.cap}. Hoy la caldera ha ahorrado ${fmtEur(b.savedToday)} de energía del secadero (${fmtEur(b.savedTotal)} en total).`);
    say(`Desde el arranque: ${n1(b.produced)} t producidas en la sierra, ${n1(b.burned)} t quemadas y ${n1(b.sold)} t vendidas.`);
  } else if (intent === 'money') {
    const e = state.eco;
    say(`Caja: ${fmtEur(e.cash)}. Hoy: ventas ${fmtEur(e.today.venta || 0)}, madera ${fmtEur(e.today.madera || 0)}, salarios ${fmtEur(e.today.salarios || 0)}, energía ${fmtEur(e.today.energia || 0)}.`);
    if (W.kpi.qualityLoss > 0) say(`Perdido por vender madera de calidad inferior: ${fmtEur(W.kpi.qualityLoss)}.`);
    say(`La biomasa ahorra ${fmtEur(W.biomass.savedToday)} hoy en el secadero.`);
  } else if (intent === 'layout') {
    const s = state.suggestions;
    if (s?.status === 'LISTO' && s.items?.length) {
      say(`El gemelo encontró ${s.items.length} distribuciones mejores. La mejor ahorra un ${n1(s.items[0].gain.pct)} % (${n1(s.items[0].gain.agvMin)} min de AGV por hora):`);
      for (const m of s.items[0].moves) say(`· ${m.text}`);
      say('Se aplica desde el modo edición del visor, con la cuenta de gerencia.');
    } else if (s?.status === 'CALCULANDO') say(`Estoy calculando distribuciones alternativas (${Math.round((s.progress || 0) * 100)} %).`);
    else say('Pide «Proponer distribuciones» en la pestaña Mejoras: el gemelo prueba cientos de distribuciones con las rutas reales de los AGV y te propone las mejores.');
  } else if (intent === 'pallet') {
    const id = (q.match(/pl-?\s?(\d+)/) || [])[1];
    const p = (W.passports || []).find((x) => x.id === `PL-${id}`) || (!id && W.passports?.[0]);
    if (!p) say(id ? `No tengo el pasaporte del palé PL-${id} (puede ser muy antiguo).` : 'Todavía no hay palés con pasaporte.');
    else say(`${p.id}: ${p.units} ${unitName(p.product, p.units)} de ${sp(p.species)}, calidad ${p.grade}, ${n1(p.co2Stored)} kg de CO₂ guardados. Su pasaporte completo, con las parcelas de origen, está en /pasaporte/${p.id}.`);
  } else if (intent === 'safety') {
    const nm = W.nearMisses || [];
    say(nm.length ? `${W.kpi.nearMiss} casi-choques entre la carretilla y los AGV desde el arranque. El último: ${nm[nm.length - 1].a} y ${nm[nm.length - 1].b} a ${n1(nm[nm.length - 1].d)} m a las ${fmtClock(nm[nm.length - 1].t, false)}.` : 'Ningún casi-choque registrado: los AGV frenan antes cuando ven la carretilla (campo de seguridad de 5 m).');
  } else if (intent === 'crisis') {
    say(W.crisis ? `En curso: ${W.crisis.name}. ${W.crisis.text}.` : 'No hay ninguna crisis en curso.');
  } else if (intent === 'staff') {
    const posts = Object.values(state.posts || {});
    say(`Turno de ${state.shift === 'M' ? 'mañana' : state.shift === 'T' ? 'tarde' : 'noche'}.`);
    for (const p of posts) say(`${p.name}: ${p.staffed ? p.who.join(', ') : 'sin cubrir'}.`);
  } else if (intent === 'production') {
    const pr = state.hud?.produced || state.kpi?.produced || {};
    say(`Fabricado desde el arranque: ${Object.entries(pr).map(([k, v]) => `${v} ${PRODUCTS[k].unit}`).join(', ') || 'nada todavía'}.`);
    say(state.line?.blocked ? `La línea está parada: ${state.line.blocked}.` : `La línea va a ${state.line?.avgCycle ? `${Math.round(state.line.avgCycle)} s por unidad` : 'buen ritmo'}.`);
  } else {
    say('Puedo contestar sobre la madera (qué mover primero, humedad, secadero), los vehículos, los robots, los pedidos, la caja, la biomasa, la distribución, la seguridad y los pasaportes.');
    say(`Prueba con: «${EXAMPLES[0]}» o «${EXAMPLES[3]}».`);
    say('Solo leo el gemelo: no doy órdenes a las máquinas.');
  }
  if (intent !== 'help') say(at);
  return { intent, text: L.join(' '), lines: L };
}

export { ROBOT_CELLS };
