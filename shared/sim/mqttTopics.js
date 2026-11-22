// What the twin publishes over MQTT (topic contract shared with nodered/flujo_gemelo.json).
import { SPECIES, Q_EXPIRED, fmtClock, shiftKey } from '../config.js';

export const PREFIX = 'fabrica/madera';

/** Messages to publish now: [{ topic, payload }]. `pub` is the real time of publication (ms). */
export function mqttMessages(w, pub = Date.now(), prefix = PREFIX) {
  const ts = Math.round(w.t);
  const W = w.wood.summary();
  const day = Math.floor(w.t / 86400) + 1;
  const out = [];
  const put = (topic, data) => out.push({ topic: `${prefix}/${topic}`, payload: { ts, pub, ...data } });
  const hora = fmtClock(w.t, false);
  put('reloj', { hora, dia: day, velocidad: w.speed });
  const graded = Object.values(W.kpi.grades).reduce((a, b) => a + b, 0);
  put('kpi', {
    caja: Math.round(w.eco.cash), ventasHoy: Math.round(w.eco.days[day]?.venta || 0), unidadesTurno: w.zoneCount[shiftKey(w.t)]?.PAL || 0,
    paradasNoProgramadas: w.kpi.unplanned, preventivos: w.kpi.maint, lotesCaducados: W.kpi.expired,
    calidadMedia: graded ? +((W.kpi.grades.A * 1 + W.kpi.grades.B * 0.85 + W.kpi.grades.C * 0.6) / graded).toFixed(3) : 1,
    biomasaT: W.biomass.silo, ahorroBiomasaHoy: W.biomass.savedToday,
  });
  const c = W.climate;
  put('clima', { fuente: c.src === 'open-meteo' ? 'open-meteo' : 'sintetico', tExt: c.tExt, hrExt: c.hrExt, tInt: c.tInt, hrInt: c.hrInt, emcExt: c.emcExt, emcInt: c.emcInt, lluvia: c.rain });
  const lotes = [
    ...W.lots.map((l) => ({ id: l.id, especie: SPECIES[l.species].name, lugar: l.status === 'CUARENTENA' ? 'patio (cuarentena)' : 'patio', humedad: l.mc, calidad: l.q, vidaH: l.life })),
    ...W.kilnStacks.filter((s) => s.where !== 'secando').map((s) => ({ id: s.id, especie: SPECIES[s.species].name, lugar: s.where, humedad: s.mc, calidad: s.q, vidaH: s.life })),
    ...W.sec.filter(Boolean).map((s) => ({ id: s.id, especie: SPECIES[s.species].name, lugar: s.where, humedad: s.mc, calidad: s.q, vidaH: s.life })),
  ].sort((a, b) => (a.vidaH ?? 1e9) - (b.vidaH ?? 1e9)).slice(0, 10).map((l, i) => ({ ...l, prioridad: i + 1 }));
  put('lotes', { lotes });
  const drying = W.kilnStacks.filter((s) => s.where === 'secando');
  put('secadero', { pilas: W.kilnStacks.length, secando: drying.length, esperando: W.kilnStacks.length - drying.length,
    humedadMedia: drying.length ? +(drying.reduce((a, s) => a + s.mc, 0) / drying.length).toFixed(1) : null, averiado: !!W.kilnFault });
  for (const a of w.logistics.agvs) put(`${a.type === 'forklift' ? 'carretilla' : 'agv'}/${a.id}`, { estado: a.state, mision: a.mission, bateria: Math.round(a.battery) });
  const alarms = [];
  if (W.kilnFault) alarms.push({ nivel: 'alta', texto: 'Secadero averiado: no seca', desde: W.kilnFault.since });
  for (const r of Object.values(w.twin.robots)) if (r.status === 'FAULT') alarms.push({ nivel: 'alta', texto: `${r.id} parado por avería`, desde: ts });
  for (const l of lotes) if (l.calidad < Q_EXPIRED) alarms.push({ nivel: 'media', texto: `${l.id} (${l.especie}) degradado`, desde: ts });
  else if (l.vidaH !== null && l.vidaH < 6) alarms.push({ nivel: 'media', texto: `${l.id} (${l.especie}) caduca en ${l.vidaH} h`, desde: ts });
  for (const a of w.logistics.agvs) if (a.battery < 20) alarms.push({ nivel: 'baja', texto: `${a.id} con batería baja (${Math.round(a.battery)} %)`, desde: ts });
  const nm = W.nearMisses.filter((n) => w.t - n.t < 3600);
  if (nm.length) alarms.push({ nivel: 'alta', texto: `${nm.length} casi-choque(s) carretilla-AGV en la última hora`, desde: nm[0].t });
  put('alarmas', { activas: alarms });
  put('crisis', { activa: W.crisis ? { tipo: W.crisis.type, texto: `${W.crisis.name}: ${W.crisis.text}`, desde: W.crisis.since, hasta: W.crisis.until } : null });
  return out;
}
