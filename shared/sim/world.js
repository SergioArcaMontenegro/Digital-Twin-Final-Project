// ─────────────────────────────────────────────────────────────────────────────
// Mundo de la simulación: un único estado compartido por el visor 3D, la app de
// administración y la app móvil. Lo ejecuta el servidor (autoritativo) o, si no hay
// servidor, el propio navegador.
//
//   World ─┬─ Staff      plantilla, turnos, puestos, tareas, incidencias, avatares
//          ├─ Twin       brazos: térmico, desgaste, reparto, recomendaciones
//          ├─ Logistics  troncos → sierra → secadero → cepilladora … → camión (AGV)
//          ├─ Economy    caja, compras, pedidos, plan de producción
//          └─ Line       cinta con bandejas, estaciones CEP→CNC→LIJ→ENS→BAR→PAL
// ─────────────────────────────────────────────────────────────────────────────
import {
  T0, LINE_STATIONS, PRODUCTS, SPECIES, TONES, ROLES, POSTS, SHIFTS, CEP_TIME,
  hourOf, shiftKey, currentShift, fmtEur, SIM_SPEEDS, DEFAULT_SIM_SPEED,
} from '../config.js';
import { ZONES, DEFAULT_PLACEMENTS, ZONE_IDS } from '../zones.js';
import { buildPlant } from '../layout.js';
import { Staff, hashPin } from './staff.js';
import { Twin } from './twin.js';
import { Logistics } from './logistics.js';
import { Economy } from './economy.js';
import { Wood } from './wood.js';
import { Autopilot } from './autopilot.js';

export const DEFAULT_SETTINGS = {
  pace: 60,               // takt mínimo de la línea (s)
  twinEnabled: true,      // el gemelo propone decisiones de turno
  autoWorkers: true,      // los trabajadores simulados hacen sus tareas si nadie las hace desde la app
  autoCrew: true,         // los puestos sin nadie de la plantilla los cubre personal simulado
  autoSales: true,        // el comercial simulado responde a las ofertas
  autoBuy: true,          // compras automáticas de troncos según el plan
  autoStock: true,        // fabricar para stock mínimo si no hay pedidos
  kilnTime: 300,          // s de secado por pila (5 min para flujo ágil)
  cepTime: CEP_TIME,      // s por unidad en la cepilladora
  autoMode: true,         // MODO AUTOMÁTICO: la planta coordina pedidos, plan, compras, máquinas, logística y plantilla
  fefo: true,             // wood twin: FEFO, sprinkler and dry-store proposals
};

const POST_OF_STATION = { CEP: 'CEP', CNC: 'MEC', LIJ: 'MEC', ENS: 'MON', BAR: 'MON', PAL: 'LOG' };
const V_LINE = 1.6;         // m/s de la cinta en la transferencia
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// Línea: transferencia síncrona. En la fase WORK cada estación trabaja la bandeja que
// tiene; cuando todas han terminado (y ha pasado el takt mínimo) la cinta avanza todas
// las bandejas a la estación siguiente (fase TRANSFER) y entra una nueva en la cepilladora.
// ═════════════════════════════════════════════════════════════════════════════
export class Line {
  constructor(w, s = {}) {
    this.w = w;
    this.uid = s.uid || 1;
    this.slots = (s.slots || LINE_STATIONS.map(() => null)).map((t) => (t ? { ...t, picked: false } : null));
    this.phase = 'WORK';
    this.phaseStart = w.t;
    this.transferDur = 0;
    this.lastTransfer = 0;
    this.work = {};
    this.blocked = '';
    this.stopSec = 0;
    this.lastCycle = 0;
    this.cycleHist = [];
    this.cycleStart = w.t;
    for (let i = 0; i < this.slots.length; i++) if (this.slots[i]) {
      this.slots[i].s0 = this.slots[i].s1 = this.stationS(i);
      this.slots[i].t0 = this.slots[i].t1 = w.t;
    }
  }

  serialize() { return { uid: this.uid, slots: this.slots.map((t) => (t ? { ...t, picked: false } : null)) }; }

  stationS(i) { return this.w.plant.stations[i].s; }
  get idle() { return this.slots.every((t) => !t); }
  trayAt(st) {
    const i = LINE_STATIONS.indexOf(st);
    const tr = i >= 0 ? this.slots[i] : null;
    return tr && this.w.t >= (tr.t1 || 0) ? tr : null;
  }

  transferEstimate() {
    let g = 0;
    for (let i = 1; i < LINE_STATIONS.length; i++) g = Math.max(g, this.stationS(i) - this.stationS(i - 1));
    return g / V_LINE + 1.2;
  }

  unitPicked(tray) {
    const i = this.slots.indexOf(tray);
    if (i >= 0) this.slots[i] = null;
  }

  /** ¿Necesita trabajo esta estación para esta bandeja? */
  needs(st, tray) {
    if (st === 'PAL') return false;
    if (!tray.route.includes(st)) return false;
    if (st !== 'CEP' && !(PRODUCTS[tray.product].work[st] > 0)) return false;
    return !tray.done.includes(st);
  }

  startStation(i) {
    const w = this.w, st = LINE_STATIONS[i], tray = this.slots[i];
    if (!tray || !this.needs(st, tray)) return null;
    if (!w.staff.postStaffed(POST_OF_STATION[st])) return { wait: `Sin operario en ${POSTS.find((p) => p.id === POST_OF_STATION[st]).name}` };
    if (st === 'CEP') return { kind: 'CEP', start: w.t, cycle: w.settings.cepTime, product: tray.product };
    const active = w.twin.active(st);
    if (!active.length) return { wait: `Celda ${st} sin brazos disponibles` };
    const { times, cycle } = w.twin.workTimes(st, tray.product, active);
    return { kind: 'CELL', start: w.t, times, cycle, active: active.map((a) => ({ index: a.index, share: a.share, v: a.v, id: a.id })), product: tray.product };
  }

  /** Un brazo ha cambiado de estado o de velocidad: se reparte de nuevo lo que falta. */
  replan(cellId) {
    const i = LINE_STATIONS.indexOf(cellId);
    const info = this.work[cellId];
    if (!info || info.kind !== 'CELL' || info.done || !this.slots[i]) return;
    const w = this.w;
    const prog = clamp((w.t - info.start) / Math.max(1e-6, info.cycle), 0, 1);
    const active = w.twin.active(cellId);
    if (!active.length) { this.work[cellId] = { wait: `Celda ${cellId} sin brazos disponibles` }; return; }
    const { times, cycle } = w.twin.workTimes(cellId, this.slots[i].product, active);
    Object.assign(info, { times, cycle, active: active.map((a) => ({ index: a.index, share: a.share, v: a.v, id: a.id })), start: w.t - prog * cycle });
  }

  /**
   * Flujo continuo asíncrono (pipeline): cada estación procesa su bandeja de forma
   * independiente y, en cuanto termina, la envía a la siguiente estación si está libre;
   * acto seguido la estación anterior (p. ej. cepillado) recoge una nueva pieza sin
   * esperar a que el resto de la línea termine.
   */
  step(h) {
    const w = this.w, t = w.t;
    const last = LINE_STATIONS.length - 1;
    for (const r of Object.values(w.twin.robots)) r.working = false;

    this.blocked = '';

    // 1 · Avanzar el trabajo independiente de cada estación que ya tiene su bandeja parada
    for (let i = 0; i <= last; i++) {
      const st = LINE_STATIONS[i], tray = this.slots[i];
      if (!tray) { delete this.work[st]; continue; }
      if (t < (tray.t1 || 0)) { delete this.work[st]; continue; }   // bandeja en tránsito hacia esta estación
      tray.s0 = tray.s1 = this.stationS(i);

      if (st === 'PAL') {
        if (!tray.picked && t - (tray.t1 || 0) > 30) this.blocked ||= 'Paletizador ocupado';
        continue;
      }

      if (!this.needs(st, tray)) {
        this.work[st] = { done: true };
        continue;
      }

      let info = this.work[st];
      if (!info || info.wait) {
        info = this.startStation(i);
        if (!info) { this.work[st] = { done: true }; continue; }
        this.work[st] = info;
        if (info.wait) { this.blocked ||= info.wait; continue; }
      }
      if (info.done) continue;

      const el = t - info.start;
      if (info.kind === 'CELL') {
        for (const a of info.active) if (el < info.times[a.index]) {
          const r = w.twin.robots[a.id];
          if (r && r.status === 'RUN') r.working = true;
        }
      }
      if (el >= info.cycle) {
        info.done = true;
        tray.done.push(st);
        if (info.kind === 'CELL') {
          w.twin.noteMix(st, tray.product);
          for (const a of info.active) { const r = w.twin.robots[a.id]; if (r) r.cycles++; }
        }
        w.countZone(st, 1);
      }
    }

    // 2 · Transferir de forma fluida cada bandeja terminada a la siguiente estación libre (de atrás adelante)
    for (let i = last - 1; i >= 0; i--) {
      const st = LINE_STATIONS[i], tray = this.slots[i];
      if (!tray || t < (tray.t1 || 0)) continue;
      const finished = !this.needs(st, tray) || !!this.work[st]?.done;
      if (!finished || this.slots[i + 1]) continue;

      const s0 = this.stationS(i), s1 = this.stationS(i + 1);
      const dur = Math.max(0.8, (s1 - s0) / V_LINE);
      tray.s0 = s0; tray.s1 = s1;
      tray.t0 = t; tray.t1 = t + dur;
      tray.station = LINE_STATIONS[i + 1];
      this.slots[i + 1] = tray;
      this.slots[i] = null;
      delete this.work[st];

      if (i === last - 1) {
        if (this.cycleStart !== undefined) {
          this.lastCycle = t - this.cycleStart;
          this.cycleHist.push(this.lastCycle);
          if (this.cycleHist.length > 30) this.cycleHist.shift();
        }
        this.cycleStart = t;
      }
    }

    // 3 · En cuanto Cepillado (slot 0) quede libre, recoger inmediatamente la siguiente pieza
    if (!this.slots[0]) {
      const next = w.staff.postStaffed('CEP') ? w.eco.nextUnit() : null;
      if (next) {
        const s1 = this.stationS(0), s0 = Math.max(0, s1 - 4.5);
        const dur = Math.max(0.8, (s1 - s0) / V_LINE);
        this.slots[0] = {
          uid: this.uid++, ...next, done: [], station: 'CEP',
          s0, s1, t0: t, t1: t + dur, picked: false,
        };
        if (this.cycleStart === undefined) this.cycleStart = t;
      } else if (this.idle) {
        this.blocked ||= w.eco.plan.some((p) => p.status !== 'CANCELADA' && p.started < p.qty)
          ? (w.staff.postStaffed('CEP') ? 'Esperando madera seca en la cepilladora' : 'Sin cepillador')
          : '';
      }
    }

    if (this.blocked) this.stopSec += h;
    this.phase = this.slots.some((tr) => tr && t < (tr.t1 || 0)) ? 'TRANSFER' : 'WORK';
  }

  snapshot() {
    const work = {};
    for (const [st, info] of Object.entries(this.work)) {
      if (info.wait) work[st] = { wait: info.wait };
      else if (info.kind) work[st] = { kind: info.kind, start: info.start, cycle: info.cycle, times: info.times, active: info.active, product: info.product, done: !!info.done };
    }
    return {
      phase: this.phase, phaseStart: this.phaseStart, transferDur: this.transferDur, blocked: this.blocked,
      trays: this.slots.map((t) => (t ? { uid: t.uid, product: t.product, species: t.species, tone: t.tone, route: t.route, done: t.done, station: t.station, s0: t.s0, s1: t.s1, t0: t.t0 || 0, t1: t.t1 || 0, picked: t.picked, orderId: t.orderId, poId: t.poId } : null)),
      work, lastCycle: this.lastCycle,
      avgCycle: this.cycleHist.length ? this.cycleHist.reduce((a, b) => a + b, 0) / this.cycleHist.length : 0,
    };
  }
}

// ═════════════════════════════════════════════════════════════════════════════
const PERM = {
  setSimSpeed: ['gerente'], setRunning: ['gerente'], setSetting: ['gerente'], setRobot: ['gerente'], stopAllRobots: ['gerente'],
  applyLayout: ['gerente'], resetLayout: ['gerente'], createWorker: ['gerente'], updateWorker: ['gerente'], deleteWorker: ['gerente'],
  buyLogs: ['gerente', 'jefe'], addPO: ['gerente', 'jefe'], movePO: ['gerente', 'jefe'], cancelPO: ['gerente', 'jefe'],
  setRoute: ['gerente', 'jefe'], setTone: ['gerente', 'jefe'], recommend: ['gerente', 'jefe'],
  acceptOrder: ['gerente', 'comercial'], rejectOrder: ['gerente', 'comercial'],
  approveRec: ['gerente', 'jefe'], rejectRec: ['gerente', 'jefe'],
  resolveIncident: ['gerente', 'jefe', 'mantenimiento'],
  doTask: '*', report: '*', changePin: '*',
  setSprinkler: ['gerente', 'jefe', 'aserrador'], crisis: ['gerente', 'jefe'], endCrisis: ['gerente', 'jefe'],
  optimizeLayout: ['gerente'], rewind: ['gerente'], forkFuture: ['gerente', 'jefe'],
};

export class World {
  constructor(saved = null) {
    const s = saved && saved.v === 2 ? saved : {};
    this.seed = s.seed ?? 20261120;
    this.rngState = s.rngState ?? this.seed;
    this.rng = () => { const r = mulberry32(this.rngState)(); this.rngState = (this.rngState + 0x6d2b79f5) | 0; return r; };
    this.t = s.t ?? T0;
    // estados guardados antes de speedV:2 arrancaban a ×20: se pasan a tiempo real
    this.speed = s.speedV === 2 && SIM_SPEEDS.includes(s.speed) ? s.speed : DEFAULT_SIM_SPEED;
    this.running = s.running ?? true;
    this.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
    this.events = s.events || [];
    this.listeners = new Set();
    this.kpi = { unplanned: 0, simultaneous: 0, maint: 0, produced: {}, shipped: 0, pallets: 0, sinceStop: 0, ...(s.kpi || {}) };
    this.zoneCount = s.zoneCount || {};
    this.layoutVersion = s.layoutVersion || 1;
    let plant = buildPlant(s.placements || DEFAULT_PLACEMENTS);
    if (!plant.valid) plant = buildPlant(DEFAULT_PLACEMENTS);
    this.plant = plant;
    this.placements = plant.placements;
    this.staff = new Staff(this, s.staff);
    this.twin = new Twin(this, s.twin);
    this.logistics = new Logistics(this, s.logistics);
    this.wood = new Wood(this, s.wood);
    this.eco = new Economy(this, s.eco);
    this.jobs = null;
    this.history = [];
    this.suggestions = s.suggestions || null;
    this.forks = null;
    this.line = new Line(this, s.line);
    this.auto = new Autopilot(this, s.auto);
    // Migrar estados guardados con la distribución inicial v1 a la distribución mejorada
    if (saved && (!s.layoutVersion || s.layoutVersion === 1) && s.placements && JSON.stringify(s.placements) !== JSON.stringify(DEFAULT_PLACEMENTS)) {
      this.applyLayout(DEFAULT_PLACEMENTS);
    }
    this.acc = 0;
    this.lastHour = Math.floor(this.t / 3600);
    this.recAt = s.recAt ?? (saved ? null : this.t + 15 * 60);
    if (!saved) this.log('info', 'Planta en marcha · día 1, turno de mañana');
  }

  // ── Utilidades usadas por los subsistemas ──────────────────────────────────
  log(level, msg) {
    const e = { t: Math.round(this.t), level, msg };
    this.events.unshift(e);
    if (this.events.length > 300) this.events.length = 300;
    for (const fn of this.listeners) fn(e);
  }
  onEvent(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  robotsChanged(cellId) { this.line?.replan(cellId); }

  countZone(zone, n) {
    const k = shiftKey(this.t);
    const c = (this.zoneCount[k] ||= {});
    c[zone] = (c[zone] || 0) + n;
    const keys = Object.keys(this.zoneCount);
    if (keys.length > 12) delete this.zoneCount[keys[0]];
    const post = POSTS.find((p) => p.zones.includes(zone));
    if (post) for (const u of this.staff.presentUsers()) if (u.role === post.role && post.zones.includes(u.zone)) this.staff.credit(u.id, n);
  }

  unitPalletized(item) {
    this.eco.unitDone(item);
    this.kpi.produced[item.product] = (this.kpi.produced[item.product] || 0) + 1;
    this.countZone('PAL', 1);
  }
  palletStored(p) { this.kpi.pallets++; }
  shipPallets(pallets, by) {
    const total = this.eco.ship(pallets);
    this.kpi.shipped += pallets.length;
    this.log('ok', `Expedición: camión con ${pallets.length} palés · ${fmtEur(total)} facturados${by ? ` · confirmado por ${by}` : ''}`);
    return total;
  }

  // ── Avance del reloj ───────────────────────────────────────────────────────
  advance(realDt) {
    if (!this.running) return 0;
    let simDt = Math.min(realDt, 0.5) * this.speed;
    const h = this.speed >= 300 ? 0.5 : 0.25;
    let n = 0;
    while (simDt > 1e-9) { const d = Math.min(h, simDt); this.stepSim(d); simDt -= d; n++; }
    return n;
  }

  /** Avanza `seconds` de simulación de golpe (pruebas). */
  run(seconds, h = 0.5) { let s = seconds; while (s > 1e-9) { const d = Math.min(h, s); this.stepSim(d); s -= d; } }

  stepSim(h) {
    this.t += h;
    this.line.step(h);
    this.logistics.step(h);
    this.wood.step(h);
    this.acc += h;
    if (this.acc >= 1) {
      const a = this.acc; this.acc = 0;
      this.twin.step(a);
      this.eco.step(a);
      this.staff.step(a);
      this.auto.step();
      const anyFault = Object.values(this.twin.robots).some((r) => r.status === 'FAULT');
      this.kpi.sinceStop = anyFault ? 0 : this.kpi.sinceStop + a;
    }
    const hr = Math.floor(this.t / 3600);
    if (hr !== this.lastHour) {
      this.lastHour = hr;
      this.recordHistory();
      const hh = hr % 24;
      if (hh === 6 || hh === 14 || hh === 22) {
        const sh = currentShift(this.t);
        const pres = this.staff.crew().length;
        this.log('info', `Cambio de turno: entra el turno de ${SHIFTS[sh].name.toLowerCase()} (${pres} personas)`);
        this.recAt = this.t + 15 * 60;
      }
    }
    if (this.recAt && this.t >= this.recAt) {
      this.recAt = null;
      if (this.settings.twinEnabled) this.twin.makeRecommendation();
    }
  }

  // ── Modo edición ───────────────────────────────────────────────────────────
  previewLayout(placements) {
    const p = buildPlant(placements);
    return { valid: p.valid, errors: p.errors };
  }
  applyLayout(placements) {
    const p = buildPlant(placements);
    if (!p.valid) return { ok: false, errors: p.errors, error: p.errors[0]?.msg };
    this.plant = p;
    this.placements = p.placements;
    this.layoutVersion++;
    for (let i = 0; i < this.line.slots.length; i++) {
      const tr = this.line.slots[i];
      if (tr) { tr.s0 = tr.s1 = this.line.stationS(i); tr.t0 = tr.t1 = this.t; }
    }
    this.logistics.relayout();
    for (const a of Object.values(this.staff.avatars)) { a.tgt = null; if (!p.nav.isFree(a.x, a.z)) { const f = p.nav.nearestFree(a.x, a.z); if (f) [a.x, a.z] = p.nav.center(f[0], f[1]); } }
    this.log('ok', `Distribución de la planta actualizada (versión ${this.layoutVersion}) · cinta de ${p.conveyor.length.toFixed(1)} m`);
    return { ok: true, layoutVersion: this.layoutVersion };
  }

  // ── Acciones de los usuarios ───────────────────────────────────────────────
  login(username, pin) {
    const u = this.staff.byUsername(username);
    if (!u || u.pin !== hashPin(String(pin))) return null;
    return u;
  }

  action(user, type, p = {}) {
    const perm = PERM[type];
    if (!perm) return { ok: false, error: `Acción desconocida: ${type}` };
    if (perm !== '*' && !perm.includes(user.role)) return { ok: false, error: 'No tienes permiso para esta acción' };
    const S = this.staff, E = this.eco, T = this.twin;
    switch (type) {
      case 'setSimSpeed': if (!SIM_SPEEDS.includes(p.speed)) return { ok: false }; this.speed = p.speed; return { ok: true };
      case 'setRunning': this.running = !!p.running; return { ok: true };
      case 'setSetting': {
        if (!(p.key in DEFAULT_SETTINGS)) return { ok: false, error: 'Ajuste desconocido' };
        let v = p.value;
        if (typeof DEFAULT_SETTINGS[p.key] === 'number') { v = Number(v); if (!Number.isFinite(v)) return { ok: false }; }
        if (p.key === 'pace') v = clamp(v, 30, 240);
        if (p.key === 'kilnTime') v = clamp(v, 60, 6 * 3600);
        if (p.key === 'cepTime') v = clamp(v, 10, 90);
        if (typeof DEFAULT_SETTINGS[p.key] === 'boolean') v = !!v;
        this.settings[p.key] = v;
        this.log('info', `${user.name}: ajuste «${p.key}» = ${v}`);
        return { ok: true };
      }
      case 'setRobot': {
        const r = T.robots[p.robotId];
        if (!r) return { ok: false, error: 'Robot desconocido' };
        if (p.stopped !== undefined) {
          const res = T.setStopped(r.id, !!p.stopped, user.name);
          if (!res.ok) return res;
        }
        if (p.speed !== undefined) r.speed = clamp(Number(p.speed), 0.5, 1.3);
        if (p.share !== undefined) r.share = clamp(Number(p.share), 0, 3);
        if (p.speed !== undefined || p.share !== undefined) {
          this.robotsChanged(r.cellId);
          this.log('info', `${user.name}: ${r.id} velocidad ${Math.round(r.speed * 100)} % · reparto ${r.share.toFixed(1)}`);
        }
        return { ok: true };
      }
      case 'stopAllRobots': return T.setAllStopped(!!p.stopped, user.name);
      case 'applyLayout': return this.applyLayout(p.placements);
      case 'resetLayout': return this.applyLayout(DEFAULT_PLACEMENTS);
      case 'createWorker': return S.createWorker(p);
      case 'deleteWorker': return S.deleteWorker(p.id);
      case 'updateWorker': {
        const r = S.updateWorker(p.id, p);
        if (r.ok) { const u = S.user(p.id); this.log('info', `${user.name} asigna a ${u.name}: ${ZONES[u.zone]?.short || u.zone} · turno ${SHIFTS[u.shift].name.toLowerCase()}${u.active ? '' : ' · de baja'}`); }
        return r;
      }
      case 'buyLogs': return E.buyLogs(p.species, p.logs, user.name);
      case 'addPO': return E.addPO({ product: p.product, species: p.species, tone: p.tone, qty: p.qty, route: p.route });
      case 'movePO': return E.movePO(p.id, p.dir);
      case 'cancelPO': return E.cancelPO(p.id);
      case 'setRoute': return E.setRoute(p.id, p.route || []);
      case 'setTone': return E.setTone(p.id, p.tone);
      case 'recommend': T.makeRecommendation(); return { ok: true };
      case 'acceptOrder': return E.acceptOrder(p.id, user.name);
      case 'rejectOrder': return E.rejectOrder(p.id, user.name);
      case 'approveRec': return { ok: T.approve(user.name) };
      case 'rejectRec': return { ok: T.reject(user.name) };
      case 'doTask': {
        if (!ROLES[user.role].admin && !S.present(user)) return { ok: false, error: 'Estás fuera de tu turno' };
        return S.doTask(p.id, user, p.action);
      }
      case 'report': {
        if (!p.text || !String(p.text).trim()) return { ok: false, error: 'Escribe qué pasa' };
        const inc = S.report(user, p.text, p.zone);
        return { ok: true, id: inc.id };
      }
      case 'resolveIncident': {
        const inc = S.incidents.find((i) => i.id === p.id);
        if (!inc || inc.status !== 'ABIERTA') return { ok: false, error: 'No está abierta' };
        inc.status = 'RESUELTA'; inc.resolvedBy = user.name; inc.resolvedAt = this.t;
        this.log('ok', `${user.name} resuelve la incidencia ${inc.id}`);
        return { ok: true };
      }
      case 'setSprinkler': return this.wood.setSprinkler(p.species, p.on, user.name);
      case 'crisis': return this.wood.startCrisis(p.type, user.name);
      case 'endCrisis': if (!this.wood.crisis) return { ok: false, error: 'No hay ninguna crisis en curso' }; this.wood.endCrisis(true); return { ok: true };
      case 'optimizeLayout': {
        if (!this.jobs) return { ok: false, error: 'El optimizador necesita el servidor' };
        if (this.suggestions?.status === 'CALCULANDO') return { ok: false, error: 'Ya se está calculando' };
        this.suggestions = { status: 'CALCULANDO', progress: 0, at: this.t, by: user.name, base: this.placements, items: [] };
        this.jobs.run({ type: 'optimize', placements: this.placements, iterations: Math.max(100, Math.min(1500, p.iterations || 600)) },
          (prog) => { if (this.suggestions) this.suggestions.progress = prog; },
          (res) => { this.suggestions = { ...this.suggestions, status: 'LISTO', progress: 1, ...res }; this.log('ok', `Gemelo: ${res.items.length} distribuciones alternativas propuestas`); },
          (err) => { this.suggestions = { ...this.suggestions, status: 'ERROR', error: String(err) }; });
        this.log('info', `${user.name} pide al gemelo distribuciones alternativas`);
        return { ok: true };
      }
      case 'forkFuture': {
        if (!this.jobs) return { ok: false, error: 'La máquina del tiempo necesita el servidor' };
        if (this.forks?.status === 'CALCULANDO') return { ok: false, error: 'Ya hay una bifurcación en curso' };
        const hours = [12, 24, 48].includes(p.hours) ? p.hours : 24;
        const scenarios = (p.scenarios || []).slice(0, 3).map((sc, i) => ({ id: i, name: String(sc.name || `Escenario ${i + 1}`).slice(0, 60), changes: sc.changes || {} }));
        if (!scenarios.length) return { ok: false, error: 'Faltan escenarios' };
        this.forks = { status: 'CALCULANDO', progress: 0, at: this.t, hours, by: user.name, scenarios: scenarios.map(({ id, name, changes }) => ({ id, name, changes })) };
        this.jobs.run({ type: 'fork', snapshot: this.serialize(), scenarios, hours },
          (prog) => { if (this.forks) this.forks.progress = prog; },
          (res) => { this.forks = { ...this.forks, status: 'LISTO', progress: 1, results: res.results }; this.log('ok', `Máquina del tiempo: ${res.results.length} futuros simulados a ${hours} h`); },
          (err) => { this.forks = { ...this.forks, status: 'ERROR', error: String(err) }; });
        this.log('info', `${user.name} bifurca el futuro: ${scenarios.map((s) => s.name).join(' / ')} (${hours} h)`);
        return { ok: true };
      }
      case 'rewind': {
        const h = this.history.find((x) => x.t === p.t);
        if (!h) return { ok: false, error: 'No hay una foto de ese momento' };
        return { ok: true, replace: h.snap, history: this.history.filter((x) => x.t <= h.t), by: user.name };
      }
      case 'changePin': {
        if (typeof p.pin !== 'string' || p.pin.length < 4 || p.pin.length > 32) return { ok: false, error: 'La clave debe tener entre 4 y 32 caracteres' };
        user.pin = hashPin(String(p.pin));
        return { ok: true };
      }
      default: return { ok: false };
    }
  }

  // ── Instantáneas ───────────────────────────────────────────────────────────
  /** Lo que necesita el visor 3D (≈10 Hz). */
  tick() {
    return {
      t: this.t, speed: this.speed, running: this.running, layoutVersion: this.layoutVersion,
      line: this.line.snapshot(), robots: this.twin.snapshotRobots(), logistics: this.logistics.snapshot(),
      avatars: this.staff.snapshotAvatars(), posts: this.staff.posts,
      hud: this.hud(),
    };
  }

  /** Lo que cambia despacio en el visor (≈1 Hz): distribución y almacén. */
  scene() {
    const slots = {};
    for (const [k, p] of Object.entries(this.logistics.slots)) slots[k] = p ? { id: p.id, product: p.product, species: p.species, tone: p.tone, units: p.units, orderId: p.orderId } : null;
    return { layoutVersion: this.layoutVersion, placements: this.placements, slots, slotRes: this.logistics.slotRes, settings: this.settings };
  }

  /** Indicadores para el visor (videowall, barra superior). */
  hud() {
    const E = this.eco, day = Math.floor(this.t / 86400) + 1;
    const today = E.days[day] || {};
    const k = shiftKey(this.t);
    return {
      cash: Math.round(E.cash), sales: Math.round(today.venta || 0), produced: this.kpi.produced, shift: currentShift(this.t),
      shiftUnits: this.zoneCount[k]?.PAL || 0, unplanned: this.kpi.unplanned, maint: this.kpi.maint, sinceStop: Math.round(this.kpi.sinceStop),
      openOrders: E.orders.filter((o) => ['ACEPTADO', 'EN_PRODUCCION', 'LISTO'].includes(o.status)).length,
      offers: E.orders.filter((o) => o.status === 'OFERTA').length,
      tasks: this.staff.tasks.filter((t) => t.status === 'PENDIENTE').length,
      rec: this.twin.recommendation?.status || null, twin: this.settings.twinEnabled, auto: !!this.settings.autoMode,
      autoLast: this.settings.autoMode ? this.auto.decisions[0] || null : null,
      crisis: this.wood.crisis ? { type: this.wood.crisis.type, name: this.wood.crisis.name } : null,
      air: (({ tExt, hrExt, emcExt, emcCov, src, rain }) => ({ tExt, hrExt, emcExt, emcCov, src, rain }))(this.wood.air()),
      biomass: +this.wood.biomass.silo.toFixed(1),
    };
  }

  /** Lo que necesitan las apps (≈1 Hz). */
  state() {
    const E = this.eco;
    const stock = {};
    for (const p of Object.values(this.logistics.slots)) if (p) {
      const k = `${p.product}|${p.species}|${p.tone}`;
      const s = (stock[k] ||= { product: p.product, species: p.species, tone: p.tone, units: 0, free: 0, pallets: 0 });
      s.units += p.units; s.pallets++; if (!p.orderId) s.free += p.units;
    }
    const L = this.logistics;
    return {
      t: this.t, speed: this.speed, running: this.running, settings: this.settings, layoutVersion: this.layoutVersion,
      placements: this.placements,
      eco: E.summary(), orders: E.orders.slice(-60), plan: E.plan.filter((p) => p.status !== 'HECHA' && p.status !== 'CANCELADA').concat(E.plan.filter((p) => p.status === 'HECHA').slice(-10)),
      purchases: E.purchases.slice(-20),
      tasks: this.staff.tasks.slice(-80), incidents: this.staff.incidents.slice(0, 40), users: this.staff.publicUsers(), posts: this.staff.posts,
      userStats: this.staff.stats, zoneCount: this.zoneCount, shiftKey: shiftKey(this.t), shift: currentShift(this.t),
      kpi: this.kpi, events: this.events.slice(0, 80), recommendation: this.twin.recommendation, robots: this.twin.snapshotRobots(), auto: this.auto.snapshot(),
      evaluation: this.twin.evaluate(),
      line: { blocked: this.line.blocked, phase: this.line.phase, lastCycle: this.line.lastCycle, avgCycle: this.line.snapshot().avgCycle, trays: this.line.slots.filter(Boolean).length, stopSec: this.line.stopSec },
      stock: Object.values(stock), yard: L.yard, dryPad: L.dryPad, greenPad: L.greenPad,
      kiln: L.kiln.stacks.map((s) => ({ species: s.species, boards: s.boards, left: Math.max(0, Math.round(s.left)) })),
      truck: { state: L.truck.state, pallets: L.truck.pallets.length }, counters: L.counters,
      agvs: L.agvs.map((a) => ({ id: a.id, type: a.type, label: a.label, state: a.state, mission: a.mission, battery: Math.round(a.battery), wait: a.wait, job: a.job ? { kind: a.job.kind, stackId: a.job.stackId, by: a.job.by } : null })),
      forkAlert: L.forkAlert(),
      wood: this.wood.summary(),
      suggestions: this.suggestions, forks: this.forks,
      history: this.history.map((x) => ({ t: x.t, cash: x.cash, units: x.units })),
    };
  }

  serialize() {
    return {
      v: 2, speedV: 2, seed: this.seed, rngState: this.rngState, t: this.t, speed: this.speed, running: this.running, settings: this.settings,
      placements: this.placements, layoutVersion: this.layoutVersion, events: this.events.slice(0, 120), kpi: this.kpi, zoneCount: this.zoneCount, recAt: this.recAt,
      staff: this.staff.serialize(), twin: this.twin.serialize(), logistics: this.logistics.serialize(), eco: this.eco.serialize(), line: this.line.serialize(),
      wood: this.wood.serialize(), auto: this.auto.serialize(), suggestions: this.suggestions?.status === 'LISTO' ? this.suggestions : null,
    };
  }

  /** Hourly photo of the whole plant for the time machine (last 24 h, memory only). */
  recordHistory() {
    const units = Object.values(this.kpi.produced).reduce((a, b) => a + b, 0);
    this.history.push({ t: Math.round(this.t), cash: Math.round(this.eco.cash), units, snap: JSON.parse(JSON.stringify(this.serialize())) });
    if (this.history.length > 24) this.history.shift();
  }
}

export { hourOf, ZONE_IDS, TONES, SPECIES };
