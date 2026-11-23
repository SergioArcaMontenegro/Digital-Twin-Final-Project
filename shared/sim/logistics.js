// ─────────────────────────────────────────────────────────────────────────────
// Logística coordinada de la planta.
//
//   Camión de troncos → patio (por especie) → pórtico de troncos → sierra de cinta →
//   pórtico apilador → pila verde → AGV-A → secadero → AGV-B → pila seca de la
//   cepilladora → línea → paletizador → AGV-C → almacén → AGV-D → camión → cliente.
//
// Las máquinas guardan su posición en coordenadas LOCALES de su zona: si la zona se mueve
// en el modo edición, todo lo que contiene se mueve con ella.
//
// AGV: rutas A* sobre la rejilla de la planta, giro sobre sí mismos, entrada recta a los
// puertos (bajo la pila o con las horquillas), marcha atrás para salir. Tráfico:
//   · se detienen si otro AGV está delante (cono de 3,3 m),
//   · si dos se bloquean mutuamente, el de menor prioridad replanifica rodeando al otro,
//   · el pasillo del almacén es exclusivo (un AGV dentro cada vez),
//   · supervisión: si un bloqueo dura más de 45 s se fuerza el paso y se registra.
// ─────────────────────────────────────────────────────────────────────────────
import { ZONES, PIECE_Y } from '../zones.js';
import { headingDir } from '../layout.js';
import { SPECIES, SPECIES_IDS, BOARDS_PER_LOG, LAYERS_PER_STACK, BOARDS_PER_STACK, PRODUCTS, MC_TARGET, WOOD } from '../config.js';
import { dryLife } from './wood.js';
import { DIMS, PALLET_PATTERN, PALLET_TOP } from '../products.js';
import { solveWorld } from '../ik.js';

const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

const ASE = ZONES.ASE.geo;
export const PILE_CAP = 15;
const LOG_R = 0.28;
/** Hueco i de la pila de una especie (pirámide 5-4-3-2-1 a lo largo de Z). */
export function pileSlot(species, i) {
  const rows = [5, 4, 3, 2, 1];
  let r = 0, k = i;
  while (r < rows.length && k >= rows[r]) { k -= rows[r]; r++; }
  r = Math.min(r, 4);
  const n = rows[r];
  return [ASE.pileX, LOG_R + r * LOG_R * 1.72, ASE.pileZ[species] + (k - (n - 1) / 2) * LOG_R * 2.05];
}
export const TRUCK_LOGS = 12;
export function truckSlot(i) {
  const x0 = ASE.truck.x0 + 2.4;
  return [x0 + (i % 2) * 4.4 + 2.1, 1.55 + Math.floor(i / 6) * 0.5, ASE.truck.z + ((Math.floor(i / 2) % 3) - 1) * 0.6];
}

const PAL = ZONES.PAL.geo;
const PAL_DEF = { model: 'palletizer', pos: [0, 0, 0], yaw: 0, inverted: false };
const DOWN = -Math.PI / 2;
const AGV_CFG = {
  lift: { speed: 1.5, loaded: 1.0, len: 2.2 },
  fork: { speed: 1.35, loaded: 0.95, len: 2.0 },
  forklift: { speed: 1.7, loaded: 1.1, len: 2.4 },
};
// Huella real de cada vehículo en planta (ejes locales: x hacia delante) + margen de seguridad.
// [atrás, delante, medio ancho] en metros; coincide con los modelos 3D.
const FOOTPRINT = { lift: [-1.12, 1.12, 0.65], fork: [-1.05, 1.2, 0.58], forklift: [-1.1, 1.4, 0.62] };
const SAFETY = 0.12;
function footprint(type, x, z, h) {
  const [x0, x1, hw] = FOOTPRINT[type] || FOOTPRINT.fork;
  const c = Math.cos(h), s = Math.sin(h), m = SAFETY / 2;
  return [[x0 - m, -hw - m], [x1 + m, -hw - m], [x1 + m, hw + m], [x0 - m, hw + m]]
    .map(([u, v]) => [x + u * c + v * s, z - u * s + v * c]);
}
/** Separating Axis Theorem entre dos rectángulos orientados. */
function overlap(P, Q) {
  for (const poly of [P, Q]) for (let i = 0; i < 4; i++) {
    const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % 4];
    const nx = z1 - z2, nz = x2 - x1;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of P) { const d = x * nx + z * nz; if (d < a0) a0 = d; if (d > a1) a1 = d; }
    for (const [x, z] of Q) { const d = x * nx + z * nz; if (d < b0) b0 = d; if (d > b1) b1 = d; }
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}
export { footprint, overlap, FOOTPRINT };

let palletSeq = 1;
const newPallet = (index) => ({ index, present: true, items: [], key: null, orderId: null, wrap: 0, ready: false, closing: false, reserved: false, respawn: 0, readyAt: 0 });

export class Logistics {
  constructor(w, saved = {}) {
    this.w = w;
    const s = saved;
    this.yard = { ...Object.fromEntries(SPECIES_IDS.map((k) => [k, 0])), ...(s.yard || { pino: 26, haya: 12, roble: 12, nogal: 8 }) };
    this.logTruck = { state: 'NONE', x: -60, logs: [], purchaseId: null, t: 0 };
    this.logGantry = { pos: { x: -10, z: 0, y: 6, claw: 0 }, queue: [], carrying: null, state: 'Parado' };
    this.deck = null;                       // especie del tronco en la mesa de la sierra
    this.saw = { state: 'IDLE', t: 0, logX: ASE.saw.deckX, species: null };
    this.outfeed = null;                    // capa de tablas (especie) en la mesa de salida
    this.stacker = { pos: { x: 12, z: -2, y: 3.6, vac: 0 }, queue: [], carrying: null, state: 'Parado' };
    this.greenPad = s.greenPad || { species: 'pino', layers: 3, closing: false, reserved: false };
    this.greenPad.reserved = false;
    this.kiln = { stacks: s.kilnStacks || [{ species: 'pino', boards: 36, left: 0 }, { species: 'roble', boards: 36, left: 0 }, { species: 'haya', boards: 36, left: 0 }, { species: 'pino', boards: 36, left: 1500 }, { species: 'nogal', boards: 36, left: 2400 }, { species: 'roble', boards: 36, left: 3600 }], doorIn: 0, doorOut: 0 };
    this.dryPad = s.dryPad || { species: 'pino', boards: 30 };
    if (!this.dryPad.parts) this.dryPad.parts = this.dryPad.boards ? [{ boards: this.dryPad.boards, q: 0.95, mc: MC_TARGET, lots: [], id: null }] : [];
    this.sec = s.sec || Array(6).fill(null);
    for (const x of this.sec) if (x) delete x.reserved;
    this.secRes = {};
    this.deckLot = null; this.outfeedLot = null;
    this.nmT = {};
    this.pal = this.newPalletizer();
    this.slots = {};
    const A = ZONES.ALM.geo;
    A.rowZ.forEach((_, row) => A.bays.forEach((_, bay) => A.levels.forEach((_, lvl) => { this.slots[`${row}_${bay}_${lvl}`] = null; })));
    this.slotRes = {};
    if (s.slots) { for (const [k, v] of Object.entries(s.slots)) if (k in this.slots) this.slots[k] = v; }
    else this.seedWarehouse();
    for (const p of Object.values(this.slots)) if (p) palletSeq = Math.max(palletSeq, (+String(p.id).replace(/\D/g, '') || 0) + 1);
    this.truck = { state: 'DOCKED', t: 0, x: 0, pallets: [], lastLoad: 0, taskOpen: false };
    this.counters = s.counters || { logs: 0, greenStacks: 0, dryStacks: 0, pallets: 0, shipped: 0, trucks: 0, unloaded: 0 };
    this.agvs = [
      this.newAgv('AGV-A', 'lift', 0, 'Elevación · pila verde → secadero'),
      this.newAgv('AGV-B', 'lift', 1, 'Elevación · secadero → cepilladora'),
      this.newAgv('AGV-C', 'fork', 2, 'Carretilla · palés → almacén'),
      this.newAgv('AGV-D', 'fork', 3, 'Carretilla · almacén → camión'),
      this.newForklift(),
    ];
    this.locks = {};
    this.lastCheck = 0;
  }

  serialize() {
    return {
      yard: this.yard, greenPad: { ...this.greenPad, reserved: false },
      kilnStacks: this.kiln.stacks.map(({ reserved, ...s }) => s), dryPad: this.dryPad, sec: this.sec.map((x) => (x ? (({ reserved, ...s }) => s)(x) : null)),
      slots: Object.fromEntries(Object.entries(this.slots).map(([k, p]) => [k, p])),
      counters: this.counters,
    };
  }

  seedWarehouse() {
    const put = (key, product, species, tone, units) => {
      this.slots[key] = { id: `PL-${palletSeq++}`, product, species, tone, orderId: null, units, items: Array.from({ length: units }, () => ({ product, species, tone })) };
    };
    put('0_0_0', 'silla', 'pino', 'natural', 4);
    put('0_0_1', 'silla', 'pino', 'natural', 4);
    put('1_1_0', 'tablon', 'pino', 'natural', 6);
    put('0_2_0', 'mesa', 'roble', 'miel', 2);
    put('1_3_0', 'estanteria', 'haya', 'natural', 3);
  }

  newPalletizer() {
    const home = solveWorld(PAL_DEF, { p: [0.2, 2.3, 1.4], g: DOWN });
    return { q: home.slice(), home, moves: [], clamp: 0, gap: 0.4, carrying: null, q1pick: 0,
      pallets: PAL.pallets.map((p, i) => newPallet(i)), state: 'Esperando producto' };
  }

  newAgv(id, type, chg, label) {
    const p = this.w.plant.ports[`AGVB.chg_${chg}`];
    return {
      id, type, label, homePort: `AGVB.chg_${chg}`, x: p.x, z: p.z, h: p.h,
      state: 'IDLE', mission: 'En base', battery: 65 + chg * 9, load: null,
      lift: 0, liftH: 0.15, reach: 0, reachTo: 1, steps: [], path: null, wait: null, waitT: 0, ghost: 0, moved: 0,
      prio: 4 - chg, travel: 0,
    };
  }

  newForklift() {
    const p = this.w.plant.ports['SEC.park'];
    return {
      id: 'CAR-1', type: 'forklift', label: 'Carretilla de secos · con carretillero', homePort: 'SEC.park', x: p.x, z: p.z, h: p.h,
      state: 'IDLE', mission: 'Aparcada', battery: 82, load: null, lift: 0, liftH: 0.15, reach: 0, reachTo: 1, steps: [], path: null,
      wait: null, waitT: 0, ghost: 0, moved: 0, prio: 6, travel: 0, job: null,
    };
  }
  forklift() { return this.agvs.find((a) => a.type === 'forklift'); }

  log(level, msg) { this.w.log(level, msg); }
  staffed(post) { return this.w.staff.postStaffed(post); }

  // ═══════════════════════════════════════════════════════════════════════
  step(dt) {
    this.stepLogTruck(dt);
    this.stepLogGantry(dt);
    this.stepSaw(dt);
    this.stepStacker(dt);
    this.stepKiln(dt);
    this.stepPalletizer(dt);
    this.stepTruck(dt);
    for (const a of this.agvs) this.stepAgv(a, dt);
    this.checkNearMiss();
  }

  checkNearMiss() {
    const f = this.forklift();
    if (!f || f.state !== 'MOVING') return;
    for (const a of this.agvs) {
      if (a === f || a.state !== 'MOVING') continue;
      const d = Math.hypot(a.x - f.x, a.z - f.z);
      if (d < 1.9 && (!this.nmT[a.id] || this.w.t - this.nmT[a.id] > 90)) { this.nmT[a.id] = this.w.t; this.w.wood.nearMiss(a.id, f.id, (a.x + f.x) / 2, (a.z + f.z) / 2, d); }
    }
  }

  /** Nearest moving AGV approaching the forklift (alert for the driver's PDA). */
  forkAlert() {
    const f = this.forklift();
    if (!f) return null;
    let best = null;
    for (const a of this.agvs) {
      if (a === f || a.state !== 'MOVING') continue;
      const d = Math.hypot(a.x - f.x, a.z - f.z);
      if (d < 9 && (!best || d < best.d)) best = { id: a.id, d: +d.toFixed(1) };
    }
    return best;
  }

  // ── Demanda de madera por especie (tablas) ────────────────────────────────
  boardsNeeded(species) {
    let n = 0;
    for (const po of this.w.eco.plan) if (po.species === species && po.status !== 'CANCELADA') n += Math.max(0, po.qty - po.started) * PRODUCTS[po.product].boards;
    return n;
  }
  boardsAvailable(species) {
    let n = 0;
    if (this.dryPad.species === species) n += this.dryPad.boards;
    for (const s of this.kiln.stacks) if (s.species === species) n += s.boards;
    if (this.greenPad.species === species) n += this.greenPad.layers * BOARDS_PER_LOG;
    if (this.outfeed === species) n += BOARDS_PER_LOG;
    if (this.deck === species) n += BOARDS_PER_LOG;
    if (this.logGantry.carrying === species && !this.logGantry.toPile) n += BOARDS_PER_LOG;
    for (const a of this.agvs) if (a.load?.kind === 'stack' && a.load.species === species) n += a.load.boards;
    for (const s of this.sec) if (s && s.species === species) n += s.boards;
    return n;
  }
  deficit(species) {
    const need = this.boardsNeeded(species);
    return need > 0 ? need + BOARDS_PER_STACK - this.boardsAvailable(species) : -1;
  }
  /** Especie que conviene aserrar ahora (o null si no hay demanda). */
  sawPlan() {
    const gp = this.greenPad, W = this.w.wood;
    if (gp.closing) return null;
    if (gp.layers > 0 && gp.species && W.sawable(gp.species) > 0 && this.deficit(gp.species) > 0) return gp.species;
    let best = null, bv = 0;
    for (const s of SPECIES_IDS) { const d = this.deficit(s); if (d > bv && W.sawable(s) > 0) { bv = d; best = s; } }
    if (!best && this.w.settings.fefo && !gp.layers) {
      const urgent = W.urgentSpecies(4);
      if (urgent && W.sawable(urgent) > 0 && this.kiln.stacks.filter((s) => s.left > 0).length < this.kilnCap() - 4) best = urgent;
    }
    if (best && gp.layers > 0 && gp.species !== best) { gp.closing = true; return null; }
    return best;
  }

  /** Species the planer will need next, if its pad cannot cover it. */
  planerWants() {
    const pad = this.dryPad;
    const po = this.w.eco.plan.find((p) => p.status !== 'CANCELADA' && p.started < p.qty);
    if (!po) return null;
    if (pad.species === po.species && pad.boards >= PRODUCTS[po.product].boards * 2) return null;
    return po.species;
  }

  // ── Camión de troncos ─────────────────────────────────────────────────────
  stepLogTruck(dt) {
    const T = this.logTruck, w = this.w;
    T.t += dt;
    const bayX = (ASE.truck.x0 + ASE.truck.x1) / 2;
    if (T.state === 'NONE') {
      const p = w.eco.purchases.find((x) => x.status === 'EN_CAMINO' && x.eta <= w.t);
      if (p) {
        Object.assign(T, { state: 'ARRIVING', t: 0, purchaseId: p.id, logs: Array.from({ length: p.logs }, () => p.species), x: bayX - 45 });
        p.status = 'LLEGANDO';
      }
    } else if (T.state === 'ARRIVING') {
      T.x = bayX - 45 + 45 * smooth(clamp(T.t / 14, 0, 1));
      if (T.t >= 14) {
        T.state = 'WAIT'; T.t = 0;
        const p = w.eco.purchase(T.purchaseId);
        if (p) p.status = 'EN_PATIO';
        w.staff.addTask({ type: 'RECEPCION', role: 'aserrador', zone: 'ASE', ref: `REC_LOG:${T.purchaseId}`, title: `Recibir camión de troncos ${T.purchaseId}`, detail: `${T.logs.length} troncos de ${SPECIES[T.logs[0]]?.name.toLowerCase()} en la zona de descarga. Comprobar albarán y dar entrada.` });
        this.log('info', `Patio: camión de troncos ${T.purchaseId} en la zona de descarga · pendiente de recepción`);
      }
    } else if (T.state === 'UNLOADING') {
      if (!T.logs.length && !this.logGantry.fromTruck) {
        T.state = 'LEAVING'; T.t = 0;
        const p = w.eco.purchase(T.purchaseId);
        if (p) p.status = 'RECIBIDO';
        this.log('ok', `Patio: camión ${T.purchaseId} descargado`);
      }
    } else if (T.state === 'LEAVING') {
      T.x = bayX - 45 * smooth(clamp(T.t / 14, 0, 1));
      if (T.t >= 14) Object.assign(T, { state: 'NONE', purchaseId: null, logs: [] });
    }
  }
  receiveLogs(purchaseId) {
    const T = this.logTruck;
    if (T.state !== 'WAIT' || T.purchaseId !== purchaseId) return false;
    T.state = 'UNLOADING';
    const p = this.w.eco.purchase(purchaseId);
    if (p) p.status = 'DESCARGANDO';
    this.log('info', `Patio: recepción confirmada de ${purchaseId} · el pórtico descarga los troncos`);
    return true;
  }

  // ── Pórtico de troncos ───────────────────────────────────────────────────
  stepLogGantry(dt) {
    const g = this.logGantry;
    if (runQueue(g, dt)) return;
    if (!this.staffed('ASE')) { g.state = 'Sin aserrador'; return; }
    const T = this.logTruck;
    const SP = 2.4, park = 6;
    // 1 · descargar el camión
    if (T.state === 'UNLOADING' && T.logs.length) {
      const sp = T.logs[T.logs.length - 1];
      if (this.yard[sp] < PILE_CAP * 2) {
        const from = truckSlot(T.logs.length - 1);
        const to = pileSlot(sp, Math.min(this.yard[sp], PILE_CAP - 1));
        const pid = T.purchaseId;
        g.state = 'Descargando camión';
        g.fromTruck = true;
        g.queue.push(
          { to: { x: from[0], z: from[2], y: park }, dur: travel(g.pos, { x: from[0], z: from[2] }, SP) },
          { to: { y: from[1] + 0.4 }, dur: 2 },
          { to: { claw: 1 }, dur: 0.8, done: () => { g.carrying = T.logs.pop(); g.toPile = true; } },
          { to: { y: park }, dur: 2 },
          { to: { x: to[0], z: to[2] }, dur: travel({ x: from[0], z: from[2] }, { x: to[0], z: to[2] }, SP) },
          { to: { y: to[1] + 0.45 }, dur: 2 },
          { to: { claw: 0 }, dur: 0.8, done: () => { this.yard[g.carrying]++; this.w.wood.logArrived(g.carrying, pid); g.carrying = null; g.toPile = false; g.fromTruck = false; this.counters.unloaded++; } },
          { to: { y: park }, dur: 1.8 },
        );
        return;
      }
    }
    // 2 · alimentar la sierra
    if (this.deck) { g.state = 'Esperando sierra'; return; }
    const sp = this.sawPlan();
    if (!sp) { g.state = this.greenPad.closing ? 'Esperando retirada de pila' : 'Sin demanda de madera'; return; }
    const i = this.yard[sp] - 1;
    const from = pileSlot(sp, Math.min(i, PILE_CAP - 1));
    const deck = { x: ASE.saw.deckX, z: ASE.saw.z };
    g.state = `Llevando tronco de ${SPECIES[sp].name.toLowerCase()} a la sierra`;
    const lot = this.w.wood.takeLog(sp);
    this.yard[sp]--;
    g.reserved = sp; g.lot = lot?.id || null;
    g.queue.push(
      { to: { x: from[0], z: from[2], y: park }, dur: travel(g.pos, { x: from[0], z: from[2] }, SP) },
      { to: { y: from[1] + 0.45 }, dur: 2 },
      { to: { claw: 1 }, dur: 0.8, done: () => { g.carrying = sp; g.reserved = null; } },
      { to: { y: park }, dur: 2 },
      { to: { ...deck }, dur: travel({ x: from[0], z: from[2] }, deck, SP) },
      { to: { y: ASE.saw.y + 0.75 }, dur: 2 },
      { to: { claw: 0 }, dur: 0.8, done: () => { this.deck = g.carrying; this.deckLot = g.lot; g.lot = null; g.carrying = null; } },
      { to: { y: park }, dur: 1.8 },
      { to: { x: -10, z: 0 }, dur: travel(deck, { x: -10, z: 0 }, SP) },
    );
  }

  // ── Sierra de cinta ──────────────────────────────────────────────────────
  stepSaw(dt) {
    const s = this.saw;
    if (s.state === 'IDLE') {
      s.logX = ASE.saw.deckX;
      if (this.deck && !this.outfeed && this.logGantry.pos.y > 3 && this.staffed('ASE')) { s.state = 'CUT'; s.t = 0; s.species = this.deck; }
      return;
    }
    s.t += dt;
    s.logX = ASE.saw.deckX + (ASE.saw.outX - ASE.saw.deckX) * smooth(clamp(s.t / 16, 0, 1));
    if (s.t >= 16) {
      s.state = 'IDLE'; this.outfeed = this.deck; this.outfeedLot = this.deckLot; this.deck = null; this.deckLot = null; this.counters.logs++;
      this.w.wood.sawResidue(s.species);
      this.w.countZone('ASE', 1);
    }
  }

  // ── Pórtico apilador ─────────────────────────────────────────────────────
  stepStacker(dt) {
    const g = this.stacker, gp = this.greenPad;
    if (runQueue(g, dt)) return;
    if (!this.outfeed) { g.state = 'Esperando tablas'; return; }
    if (gp.reserved) { g.state = 'Esperando a AGV-A'; return; }
    if (gp.layers >= LAYERS_PER_STACK || (gp.layers > 0 && gp.species !== this.outfeed)) {
      if (gp.layers > 0 && !gp.closing) gp.closing = true;
      g.state = 'Pila llena · esperando AGV-A';
      return;
    }
    g.state = 'Apilando';
    const top = 3.6;
    const pick = { x: ASE.saw.outX, z: ASE.saw.z }, pad = { x: ASE.pad[0], z: ASE.pad[1] };
    const layerY = 0.45 + (gp.layers + 1) * 0.13 + 0.05;
    g.queue.push(
      { to: { ...pick, y: top }, dur: travel(g.pos, pick, 1.8) },
      { to: { y: ASE.saw.y + 0.2 }, dur: 1.4 },
      { to: { vac: 1 }, dur: 0.5, done: () => { g.carrying = this.outfeed; g.lot = this.outfeedLot; this.outfeed = null; this.outfeedLot = null; } },
      { to: { y: top }, dur: 1.4 },
      { to: { ...pad }, dur: travel(pick, pad, 1.8) },
      { to: { y: layerY }, dur: 1.6 },
      { to: { vac: 0 }, dur: 0.5, done: () => {
        const lot = this.w.wood.lot(g.lot);
        if (!gp.layers) { gp.comp = {}; gp.q = lot?.q ?? 1; gp.mc = lot?.mc ?? WOOD[g.carrying].mc0; }
        else gp.q = ((gp.q ?? 1) * gp.layers + (lot?.q ?? 1)) / (gp.layers + 1);
        if (g.lot) gp.comp[g.lot] = (gp.comp[g.lot] || 0) + BOARDS_PER_LOG;
        gp.species = g.carrying; gp.layers++; g.carrying = null; g.lot = null;
        if (gp.layers >= LAYERS_PER_STACK) { this.counters.greenStacks++; this.log('info', `Aserradero: pila verde de ${SPECIES[gp.species].name.toLowerCase()} completa · solicitado AGV-A`); }
      } },
      { to: { y: top }, dur: 1.4 },
    );
  }

  // ── Secadero ─────────────────────────────────────────────────────────────
  stepKiln(dt) {
    const k = this.kiln;
    const W = this.w.wood, total = this.w.settings.kilnTime;
    if (!W.kilnDown()) for (const s of k.stacks) if (s.left > 0) {
      s.left -= dt;
      if (s.mc0 !== undefined) s.mc = MC_TARGET + (s.mc0 - MC_TARGET) * Math.pow(Math.max(0, s.left) / total, 1.4);
      if (s.left <= 0) {
        const pen = W.kilnPenalty(s.species);
        s.q = Math.max(0, (s.q ?? 1) - pen); s.mc = MC_TARGET; s.dryAt = this.w.t; s.kilnH = s.inAt !== undefined ? +((this.w.t - s.inAt) / 3600).toFixed(1) : null;
        this.counters.dryStacks++;
        this.log(pen > 0 ? 'warn' : 'info', `Secadero: pila ${s.id || ''} de ${SPECIES[s.species].name.toLowerCase()} seca (humedad ${MC_TARGET} %)${pen > 0 ? ` · secado demasiado rápido para la especie: −${Math.round(pen * 100)} % de calidad por fendas` : ''}`);
      }
    }
    const near = (port) => this.agvs.some((a) => a.atPort === port && a.state === 'ACTION');
    k.doorIn += ((near('KILN.in') ? 1 : 0) - k.doorIn) * Math.min(1, dt * 2);
    k.doorOut += ((near('KILN.out') ? 1 : 0) - k.doorOut) * Math.min(1, dt * 2);
  }
  kilnCap() { return 12 + (this.kilnExtra || 0); }

  /** Especie que necesita la cepilladora y si hay que retirar lo que queda en su pila. */
  cepNeed() {
    const pad = this.dryPad;
    const pos = this.w.eco.plan.filter((po) => po.status !== 'CANCELADA' && po.started < po.qty);
    if (!pos.length) return null;
    const usable = pos.find((po) => po.species === pad.species && pad.boards >= PRODUCTS[po.product].boards);
    if (usable && pad.boards >= PRODUCTS[usable.product].boards * 2) return null;     // hay material para un rato
    for (const po of pos) {
      const dry = this.kiln.stacks.find((s) => s.species === po.species && s.left <= 0 && !s.reserved)
        || this.sec.find((s) => s && s.species === po.species && !s.reserved);
      if (!dry) continue;
      if (pad.boards > 0 && pad.species !== po.species) {
        if (usable) return null;                                    // primero se gasta lo que hay
        return { species: po.species, returnFirst: true };
      }
      return { species: po.species, returnFirst: false };
    }
    return null;
  }

  // ── Paletizador de 4 ejes + enfardadora ──────────────────────────────────
  stepPalletizer(dt) {
    const P = this.pal, w = this.w;
    for (const pl of P.pallets) {
      if (!pl.present) {
        pl.respawn -= dt;
        if (pl.respawn <= 0) Object.assign(pl, newPallet(pl.index));
        continue;
      }
      if (pl.items.length && !pl.ready && (pl.closing || pl.items.length >= PRODUCTS[pl.items[0].product].perPallet) && P.target !== pl.index) {
        pl.wrap = Math.min(1, pl.wrap + dt / 9);
        if (pl.wrap >= 1) {
          pl.ready = true; pl.readyAt = w.t;
          pl.id = `PL-${palletSeq++}`;
          this.counters.pallets++;
          this.w.wood.palletPassport(pl);
          this.log('info', `Paletizado: palé ${pl.id} (${pl.items.length} ${PRODUCTS[pl.items[0].product].unit}) enfardado · solicitado AGV-C`);
        }
      }
    }
    if (P.moves.length) {
      const m = P.moves[0];
      m.t = (m.t || 0) + dt;
      if (!m.from) { m.from = P.q.slice(); m.c0 = P.clamp; }
      const k = smooth(clamp(m.t / m.dur, 0, 1));
      if (m.q) for (let i = 0; i < 6; i++) P.q[i] = m.from[i] + (m.q[i] - m.from[i]) * k;
      if (m.clamp !== undefined) P.clamp = m.c0 + (m.clamp - m.c0) * k;
      if (m.t >= m.dur) { P.moves.shift(); m.done?.(); }
      return;
    }
    P.target = null;
    const tray = w.line.trayAt('PAL');
    const ready = tray && !tray.picked;
    const wrapping = P.pallets.some((p) => p.present && p.items.length && !p.ready && p.wrap > 0);
    if (!ready) { P.state = wrapping ? 'Enfardando' : P.pallets.some((p) => p.ready) ? 'Palé listo · esperando AGV-C' : 'Esperando producto'; return; }
    const key = `${tray.product}|${tray.species}|${tray.tone}|${tray.orderId || ''}`;
    const per = PRODUCTS[tray.product].perPallet;
    const usable = (p) => p.present && !p.ready && p.wrap === 0 && !p.closing;
    let pl = P.pallets.find((p) => usable(p) && p.items.length && p.key === key && p.items.length < per)
      || P.pallets.find((p) => usable(p) && !p.items.length);
    if (!pl) {
      // ningún palé admite esta referencia: se cierra el palé a medias de otra referencia
      const other = P.pallets.find((p) => usable(p) && p.items.length && p.key !== key);
      if (other) other.closing = true;
      P.state = other ? 'Cambio de referencia · cerrando palé' : (wrapping ? 'Enfardando' : 'Esperando palé vacío');
      return;
    }
    P.target = pl.index;
    P.state = `Paletizando en puesto ${pl.index ? 'B' : 'A'}`;
    const [dx, dy, dz] = DIMS[tray.product];
    const slot = PALLET_PATTERN[tray.product][pl.items.length];
    const [px, pz] = PAL.pallets[pl.index];
    const line = ZONES.PAL.line.work;
    const pick = [line[0], PIECE_Y + dy + 0.04, line[1]];
    // el puesto B está girado 90°: el patrón también
    const off = pl.index ? [slot[2], slot[0]] : [slot[0], slot[2]];
    const place = [px + off[0], PALLET_TOP + slot[1] + dy + 0.04, pz + off[1]];
    const ik = (p, up = 0, rot = 0) => { const q = solveWorld(PAL_DEF, { p: [p[0], p[1] + up, p[2]], g: DOWN }); q[5] = rot; return q; };
    const qPick = ik(pick);
    const rotFor = (p) => { const q = ik(p); return q[0] - qPick[0] + (pl.index ? Math.PI / 2 : 0); };
    const rPlace = rotFor(place);
    P.gap = dz / 2 + 0.03;
    const mv = (q, dur, done) => ({ q, dur, done });
    const cl = (v, dur, done) => ({ clamp: v, dur, done });
    P.moves.push(
      mv(ik(pick, 0.5), 1.3), mv(qPick, 0.9),
      cl(1, 0.5, () => {
        tray.picked = true;
        P.carrying = { product: tray.product, species: tray.species, tone: tray.tone, orderId: tray.orderId, poId: tray.poId, q: tray.q, mc: tray.mc, lots: tray.lots, kiln: tray.kiln };
        w.line.unitPicked(tray);
      }),
      mv(ik(pick, 0.6), 0.9), mv(ik(place, 0.6, rPlace), 1.5), mv(ik(place, 0, rPlace), 0.9),
      cl(0, 0.5, () => {
        if (!pl.items.length) { pl.key = key; pl.orderId = tray.orderId || null; }
        pl.items.push(P.carrying); P.carrying = null;
        w.unitPalletized(pl.items[pl.items.length - 1]);
      }),
      mv(ik(place, 0.5, rPlace), 0.7), mv(P.home, 1.2),
    );
  }

  // ── Camión de expedición ─────────────────────────────────────────────────
  shippable() {
    return Object.entries(this.slots).filter(([k, p]) => p && p.orderId && !this.slotRes[k] && this.w.eco.order(p.orderId)?.status !== 'CANCELADO');
  }
  stepTruck(dt) {
    const T = this.truck, w = this.w;
    T.t += dt;
    if (T.state === 'DOCKED') {
      const loading = this.truckLoading();
      const full = T.pallets.length >= 10;
      const nothingMore = !this.shippable().length && !loading && w.t - T.lastLoad > 600;
      if (T.pallets.length && (full || nothingMore) && !T.taskOpen) {
        T.taskOpen = true;
        w.staff.addTask({ type: 'EXPEDICION', role: 'logistica', zone: 'DOCK', ref: `EXP:${w.t}`, title: `Confirmar salida del camión (${T.pallets.length} palés)`, detail: T.pallets.map((p) => `${p.id} · ${p.units} ${PRODUCTS[p.product].unit} · ${p.orderId}`).join('\n') });
      }
    } else if (T.state === 'LEAVING') {
      T.x = 45 * smooth(clamp(T.t / 12, 0, 1));
      if (T.t >= 12) { T.state = 'AWAY'; T.t = 0; }
    } else if (T.state === 'AWAY' && T.t >= 900) {
      T.state = 'ARRIVING'; T.t = 0; T.pallets = [];
    } else if (T.state === 'ARRIVING') {
      T.x = 45 - 45 * smooth(clamp(T.t / 12, 0, 1));
      if (T.t >= 12) { T.state = 'DOCKED'; T.x = 0; this.log('info', 'Expedición: camión vacío atracado en el muelle'); }
    }
  }
  /** ¿Hay un AGV-D de camino al camión (o yendo a por un palé para él)? */
  truckLoading() {
    return this.agvs.some((a) => a.id === 'AGV-D' && (a.steps.length > 0 || a.load)) || Object.values(this.slotRes).includes('AGV-D');
  }
  dispatchTruck(byName) {
    const T = this.truck;
    if (T.state !== 'DOCKED' || !T.pallets.length) return false;
    if (this.truckLoading()) return false;       // no salir con un palé a medio cargar
    T.state = 'LEAVING'; T.t = 0; T.taskOpen = false;
    this.counters.trucks++;
    this.w.shipPallets(T.pallets, byName);
    return true;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // AGV
  // ═══════════════════════════════════════════════════════════════════════
  port(key) { return this.w.plant.ports[key]; }

  /** Pasos para ir a un puerto: ruta A* hasta la aproximación, orientarse y entrar recto. */
  toPort(key) {
    const p = this.port(key);
    if (p.approach > 0) return [{ kind: 'goto', x: p.ax, z: p.az, lane: key }, { kind: 'face', h: p.h }, { kind: 'straight', x: p.x, z: p.z, port: key }];
    return [{ kind: 'goto', x: p.x, z: p.z }, { kind: 'face', h: p.h, port: key }];
  }
  leavePort(key) {
    const p = this.port(key);
    return p.approach > 0 ? [{ kind: 'straight', x: p.ax, z: p.az, reverse: true, leave: true, lane: key }] : [{ kind: 'call', fn: (a) => { a.atPort = null; } }];
  }
  act(kind, dur, handoff, extra = {}) { return { kind: 'act', act: kind, dur, handoff, ...extra }; }

  dispatch(a) {
    const w = this.w;
    if (a.battery < 22) { a.mission = 'Batería baja · a cargar'; a.steps = [...this.toPort(a.homePort)]; a.charging = true; return; }
    if (a.type === 'forklift') {
      const hp = this.port(a.homePort);
      if (Math.hypot(a.x - hp.x, a.z - hp.z) > 0.9) { a.mission = 'Volviendo al aparcamiento'; a.steps = this.toPort(a.homePort); }
      return;
    }
    if (a.id === 'AGV-A') {
      const gp = this.greenPad;
      if ((gp.layers >= LAYERS_PER_STACK || (gp.closing && gp.layers > 0)) && !gp.reserved && !this.w.wood.kilnDown() && this.kiln.stacks.filter((s) => s.left > 0).length < this.kilnCap()) {
        gp.reserved = true;
        a.mission = 'Hacia la pila verde';
        a.steps = [
          ...this.toPort('ASE.pad'),
          this.act('lift', 3, () => { a.load = { kind: 'stack', species: gp.species, boards: gp.layers * BOARDS_PER_LOG, dry: false, comp: gp.comp || {}, mc: gp.mc ?? WOOD[gp.species].mc0, q: gp.q ?? 1 }; gp.layers = 0; gp.closing = false; gp.reserved = false; gp.species = null; gp.comp = {}; }),
          { kind: 'call', fn: () => { a.mission = 'Pila verde → secadero'; } },
          ...this.leavePort('ASE.pad'),
          ...this.toPort('KILN.in'),
          this.act('drop', 4, () => { this.kiln.stacks.push(this.greenToKiln(a.load)); a.load = null; this.log('info', `AGV-A: pila verde entregada al secadero`); }),
          ...this.leavePort('KILN.in'),
        ];
      }
    } else if (a.id === 'AGV-B') {
      const need = this.cepNeed();
      if (need) {
        const steps = [];
        if (need.returnFirst) {
          a.mission = 'Retirando pila de otra especie';
          steps.push(
            ...this.toPort('CEP.pad'),
            this.act('lift', 3, () => { a.load = { kind: 'stack', species: this.dryPad.species, boards: this.dryPad.boards, dry: true, stack: this.padToStack() }; }),
            ...this.leavePort('CEP.pad'),
            ...this.toPort('KILN.out'),
            this.act('drop', 3, () => { this.kiln.stacks.push(a.load.stack); a.load = null; }),
          );
        }
        const fromSec = this.pickDryStack(need.species) < 0 && this.sec.some((s) => s && s.species === need.species && !s.reserved);
        const src = fromSec ? 'SEC.in' : 'KILN.out';
        if (need.returnFirst) { if (fromSec) steps.push(...this.leavePort('KILN.out'), ...this.toPort(src)); }
        else {
          a.mission = fromSec ? `Hacia el almacén de secos (${SPECIES[need.species].name.toLowerCase()})` : `Hacia el secadero (${SPECIES[need.species].name.toLowerCase()})`;
          steps.push(...this.toPort(src));
        }
        steps.push(
          this.act('lift', 4, () => {
            let s = null;
            if (fromSec) {
              const j = this.sec.findIndex((x) => x && x.species === need.species && !x.reserved);
              if (j >= 0) { s = this.sec[j]; this.sec[j] = null; }
            } else {
              const i = this.pickDryStack(need.species);
              if (i >= 0) s = this.kiln.stacks.splice(i, 1)[0];
            }
            if (!s) { a.load = null; return; }
            a.load = { kind: 'stack', species: s.species, boards: s.boards, dry: true, stack: s };
            a.mission = 'Pila seca → cepilladora';
          }),
          ...this.leavePort(src),
          { kind: 'call', fn: (ag) => { if (!ag.load) { ag.steps = []; ag.mission = 'Sin pila seca'; } } },
          ...this.toPort('CEP.pad'),
          this.act('drop', 3, () => {
            this.stackToPad(a.load.stack);
            a.load = null;
            this.log('info', `AGV-B: pila seca de ${SPECIES[this.dryPad.species].name.toLowerCase()} en la cepilladora`);
          }),
          ...this.leavePort('CEP.pad'),
        );
        a.steps = steps;
        a.needSpecies = need.species;
      }
    } else if (a.id === 'AGV-C') {
      const pl = this.pal.pallets.filter((p) => p.ready && p.present && !p.reserved).sort((p, q) => p.readyAt - q.readyAt)[0];
      if (pl) {
        const free = Object.keys(this.slots).filter((k) => !this.slots[k] && !this.slotRes[k]).sort((p, q) => slotOrder(p) - slotOrder(q))[0];
        if (!free) { a.mission = 'Almacén lleno'; return; }
        pl.reserved = a.id;
        this.slotRes[free] = a.id;
        const [row, bay, lvl] = free.split('_').map(Number);
        const portKey = `ALM.rack_${row}_${bay}`;
        const palPort = pl.index ? 'PAL.palletB' : 'PAL.pallet';
        a.mission = `Hacia el palé enfardado (puesto ${pl.index ? 'B' : 'A'})`;
        a.steps = [
          ...this.toPort(palPort),
          this.act('forkPick', 5, () => {
            a.load = { kind: 'pallet', pallet: { id: pl.id, product: pl.items[0].product, species: pl.items[0].species, tone: pl.items[0].tone, orderId: pl.orderId, units: pl.items.length, items: pl.items.slice() } };
            Object.assign(pl, newPallet(pl.index), { present: false, respawn: 6 });
            a.mission = `Palé → hueco ${slotName(free)}`;
          }, { level: 0.14 }),
          ...this.leavePort(palPort),
          ...this.toPort(portKey),
          this.act('forkPlace', 6, () => { this.slots[free] = a.load.pallet; a.load = null; delete this.slotRes[free]; this.w.palletStored(this.slots[free]); }, { level: ZONES.ALM.geo.levels[lvl] }),
          ...this.leavePort(portKey),
        ];
      }
    } else if (a.id === 'AGV-D') {
      const T = this.truck;
      if (T.state === 'DOCKED' && T.pallets.length < 10 && !T.taskOpen) {
        const cand = this.shippable().sort(([, p], [, q]) => (w.eco.order(p.orderId)?.due ?? 0) - (w.eco.order(q.orderId)?.due ?? 0))[0];
        if (!cand) return;
        const [key] = cand;
        const [row, bay, lvl] = key.split('_').map(Number);
        this.slotRes[key] = a.id;
        const portKey = `ALM.rack_${row}_${bay}`;
        a.mission = `Hacia hueco ${slotName(key)}`;
        a.steps = [
          ...this.toPort(portKey),
          this.act('forkPick', 6, () => { a.load = { kind: 'pallet', pallet: this.slots[key] }; this.slots[key] = null; delete this.slotRes[key]; a.mission = 'Palé → camión'; }, { level: ZONES.ALM.geo.levels[lvl] }),
          ...this.leavePort(portKey),
          ...this.toPort('DOCK.load'),
          this.act('forkPlace', 5, () => { T.pallets.push(a.load.pallet); T.lastLoad = w.t; a.load = null; }, { level: 1.0 }),
          ...this.leavePort('DOCK.load'),
        ];
      }
    }
    if (!a.steps.length) {
      const hp = this.port(a.homePort);
      if (Math.hypot(a.x - hp.x, a.z - hp.z) > 0.9) { a.mission = "Volviendo a base"; a.steps = this.toPort(a.homePort); }
    }
  }

  stepAgv(a, dt) {
    const w = this.w;
    if (a.type === 'forklift' && !this.staffed('CAR')) { a.state = 'IDLE'; a.wait = 'Sin carretillero'; return; }
    if (a.ghost > 0) a.ghost -= dt;
    const hp = this.port(a.homePort);
    const atHome = Math.hypot(a.x - hp.x, a.z - hp.z) < 0.9;
    if (a.state === 'MOVING') a.battery = Math.max(0, a.battery - dt * (a.load ? 0.05 : 0.035));
    else if (atHome && !a.steps.length) a.battery = Math.min(100, a.battery + dt * 0.25);
    if (a.charging && a.battery > 90) a.charging = false;

    if (!a.steps.length) {
      a.state = 'IDLE'; a.wait = null; a.atPort = atHome ? a.homePort : null;
      if (!a.charging) this.dispatch(a);
      // salir del cargador marcha atrás y en recto hasta el pasillo antes de girar
      if (a.steps.length && atHome && this.port(a.homePort).approach > 0 && !a.steps[0].leave) a.steps.unshift(...this.leavePort(a.homePort));
      if (!a.steps.length) { a.mission = atHome ? (a.battery < 99 ? 'En base · cargando' : 'En base') : a.mission; return; }
    }
    const s = a.steps[0];
    const cfg = AGV_CFG[a.type];
    const speed = a.load ? cfg.loaded : cfg.speed;

    if (s.kind === 'call') { a.steps.shift(); s.fn(a); return; }

    if (s.kind === 'face') {
      a.state = 'MOVING';
      const e = angDiff(s.h, a.h);
      if (Math.abs(e) > 0.02) {
        const r = this.turn(a, s.h, dt * 1.6, s);
        if (r) return this.waitFor(a, r, dt, s);
        return;
      }
      a.h = s.h; a.steps.shift();
      if (s.port) a.atPort = s.port;
      return;
    }

    if (s.kind === 'act') {
      a.state = 'ACTION';
      s.t = (s.t || 0) + dt;
      const k = clamp(s.t / s.dur, 0, 1);
      if (a.type === 'lift') a.lift = s.act === 'lift' ? smooth(k) : 1 - smooth(k);
      else {
        const port = this.port(a.atPort) || {};
        const L = s.level ?? 0.14;
        a.reachTo = Math.max(0.3, (port.reachTo || 1.2) - 0.95);
        const pick = s.act === 'forkPick';
        const base = L + (pick ? -0.06 : 0.1);
        if (k < 0.2) a.liftH = 0.15 + (base - 0.15) * smooth(k / 0.2);
        else if (k < 0.45) { a.liftH = base; a.reach = smooth((k - 0.2) / 0.25); }
        else if (k < 0.55) { a.reach = 1; a.liftH = base + (pick ? 0.14 : -0.14) * smooth((k - 0.45) / 0.1); }
        else if (k < 0.8) { a.reach = 1 - smooth((k - 0.55) / 0.25); }
        else { a.reach = 0; a.liftH = (base + (pick ? 0.14 : -0.14)) + (0.15 - (base + (pick ? 0.14 : -0.14))) * smooth((k - 0.8) / 0.2); }
      }
      if (!s.handed && k >= 0.5) { s.handed = true; s.handoff?.(); }
      if (s.t >= s.dur) { a.steps.shift(); a.reach = 0; a.liftH = 0.15; if (a.type === 'lift') a.lift = a.load ? 1 : 0; }
      return;
    }

    if (s.kind === 'straight') {
      a.state = 'MOVING';
      const dx = s.x - a.x, dz = s.z - a.z, d = Math.hypot(dx, dz);
      if (!s.reverse && !a.ghost) {
        const b = this.blocker(a, dx / (d || 1), dz / (d || 1));
        if (b) return this.waitFor(a, b, dt, s);
      }
      const step = Math.min(d, dt * speed * 0.6);
      if (d > 1e-4) {
        const hb = this.hardBlock(a, a.x + (dx / d) * step, a.z + (dz / d) * step, a.h);
        if (hb) return this.waitFor(a, hb, dt, s);
        a.x += (dx / d) * step; a.z += (dz / d) * step;
      }
      a.waitT = 0; a.wait = null;
      if (d - step < 0.01) {
        a.x = s.x; a.z = s.z; a.steps.shift(); if (s.port) a.atPort = s.port; if (s.leave) a.atPort = null;
        if (s.leave && s.lane && this.locks[`lane:${s.lane}`] === a.id) delete this.locks[`lane:${s.lane}`];
      }
      return;
    }

    if (s.kind === 'goto') {
      if (!s.path || s.replan) {
        // los vehículos aparcados son obstáculos desde el primer plan; al replanificar, todos
        const extra = this.othersDiscs(a, !s.replan);
        let path = w.plant.nav.findPath(a.x, a.z, s.x, s.z, extra);
        if (!path && extra) path = w.plant.nav.findPath(a.x, a.z, s.x, s.z);
        s.replan = false;
        if (!path) { a.state = 'WAIT'; a.wait = 'Sin ruta disponible'; a.waitT += dt; if (a.waitT > 20) { a.steps = []; a.waitT = 0; } return; }
        s.path = path; s.i = 1;
        a.path = path;
      }
      a.state = 'MOVING';
      // carril de entrada a un puesto: uno cada vez (el que sale marcha atrás no se cruza con el que entra)
      if (s.lane) {
        const lk = `lane:${s.lane}`, holder = this.locks[lk];
        if (holder && holder !== a.id && Math.hypot(s.x - a.x, s.z - a.z) < 5.5) {
          a.state = 'WAIT'; a.wait = `Esperando acceso (${holder})`; a.waitFor = holder; a.waitT += dt; return;
        }
        if (s.i >= s.path.length) this.locks[lk] = a.id;
      }
      if (s.i >= s.path.length) { a.steps.shift(); a.path = null; return; }
      const [tx, tz] = s.path[s.i];
      const dx = tx - a.x, dz = tz - a.z, d = Math.hypot(dx, dz);
      if (d < 0.02) { s.i++; return; }
      const hd = Math.atan2(-dz, dx);
      const e = angDiff(hd, a.h);
      if (Math.abs(e) > 0.06) {
        const r = this.turn(a, hd, dt * 1.8, s);
        if (r) return this.waitFor(a, r, dt, s);
        return;
      }
      if (this.hardBlock(a, a.x, a.z, hd)) { const hb = this.hardBlock(a, a.x, a.z, hd); return this.waitFor(a, hb, dt, s); }
      a.h = hd;
      // área exclusiva (pasillo del almacén)
      const look = Math.min(2.5, d);
      for (const ex of w.plant.exclusive) {
        const [x0, z0, x1, z1] = ex.rect;
        const inside = (x, z) => x > x0 && x < x1 && z > z0 && z < z1;
        const k = ex.zone;
        if (inside(a.x + (dx / d) * look, a.z + (dz / d) * look) || inside(a.x, a.z)) {
          if (this.locks[k] && this.locks[k] !== a.id) {
            const holder = this.agvs.find((o) => o.id === this.locks[k]);
            a.state = 'WAIT'; a.wait = `Esperando pasillo (${this.locks[k]})`; a.waitFor = holder?.id; a.waitT += dt;
            // si quien tiene el pasillo está esperando a este vehículo, este se aparta
            if (holder && holder.waitFor === a.id && a.waitT > 3 && this.backOff(a, holder)) a.waitT = 0;
            return;
          }
          this.locks[k] = a.id;
        } else if (this.locks[k] === a.id && !inside(a.x, a.z)) delete this.locks[k];
      }
      if (!a.ghost) {
        const b = this.blocker(a, dx / d, dz / d);
        if (b) return this.waitFor(a, b, dt, s);
      }
      const step = Math.min(d, dt * speed);
      const hb = this.hardBlock(a, a.x + (dx / d) * step, a.z + (dz / d) * step, a.h);
      if (hb) return this.waitFor(a, hb, dt, s);
      if (a.waitT > 4) this.log('info', `Tráfico: ${a.id} cedió el paso a ${a.waitFor}`);
      a.waitT = 0; a.wait = null; a.waitFor = null;
      a.x += (dx / d) * step; a.z += (dz / d) * step;
      a.travel += step;
      if (d - step < 0.01) s.i++;
      // libera bloqueos de áreas al salir
      for (const ex of w.plant.exclusive) {
        const [x0, z0, x1, z1] = ex.rect;
        if (this.locks[ex.zone] === a.id && !(a.x > x0 - 0.5 && a.x < x1 + 0.5 && a.z > z0 - 0.5 && a.z < z1 + 0.5)) delete this.locks[ex.zone];
      }
    }
  }

  /**
   * Comprobación dura anticolisión: ¿la pose (x, z, h) de `a` pisaría la huella de otro
   * vehículo? Se aplica siempre (también en paso forzado), así que nunca se solapan.
   * Si ya estaban solapados (estado antiguo), se permite el movimiento que los separa.
   */
  hardBlock(a, x, z, h) {
    const P = footprint(a.type, x, z, h);
    for (const o of this.agvs) {
      if (o === a || Math.hypot(o.x - x, o.z - z) > 3.6) continue;
      const Q = footprint(o.type, o.x, o.z, o.h);
      if (!overlap(P, Q)) continue;
      const now = overlap(footprint(a.type, a.x, a.z, a.h), Q);
      if (now && Math.hypot(o.x - x, o.z - z) > Math.hypot(o.x - a.x, o.z - a.z) + 1e-6) continue;
      return o;
    }
    return null;
  }

  /** Giro en el sitio sin barrer a otro vehículo: si el giro corto choca, gira por el otro lado. */
  turn(a, target, maxStep, s) {
    const e = angDiff(target, a.h);
    const dir = s.spin || Math.sign(e);
    const nh = a.h + dir * (s.spin ? maxStep : Math.min(Math.abs(e), maxStep));
    const hb = this.hardBlock(a, a.x, a.z, nh);
    if (!hb) { a.h = nh; if (s.spin && Math.abs(angDiff(target, a.h)) <= maxStep) s.spin = 0; return null; }
    if (!s.spin) { const alt = a.h - dir * maxStep; if (!this.hardBlock(a, a.x, a.z, alt)) { s.spin = -dir; a.h = alt; return null; } }
    s.spin = 0;
    return hb;
  }

  /** Atasco frente a frente: el de menor prioridad retrocede un poco si tiene sitio. */
  backOff(a, b) {
    let x, z, ok = false;
    for (const back of [3, 2.2, 1.4]) {
      x = a.x - Math.cos(a.h) * back; z = a.z + Math.sin(a.h) * back;
      if (!this.hardBlock(a, x, z, a.h) && this.w.plant.nav.isFree(x, z) && this.w.plant.nav.isFree(a.x - Math.cos(a.h) * back / 2, a.z + Math.sin(a.h) * back / 2)) { ok = true; break; }
    }
    if (!ok) return false;
    a.steps.unshift({ kind: 'straight', x, z, reverse: true });
    const s = a.steps[1]; if (s?.kind === 'goto') { s.replan = true; s.path = null; }
    this.log('info', `Tráfico: ${a.id} retrocede para dejar paso a ${b.id}`);
    return true;
  }

  /** Otro AGV delante en la dirección de avance (dx, dz). */
  blocker(a, dx, dz) {
    for (const o of this.agvs) {
      if (o === a) continue;
      const vx = o.x - a.x, vz = o.z - a.z;
      const dist = Math.hypot(vx, vz);
      // un AGV aparcado en su cargador solo estorba si está justo delante
      const parked = o.state === 'IDLE' && !o.steps.length;
      const human = o.type === 'forklift' && a.type !== 'forklift' && !parked;
      if (dist > (parked ? 2.3 : human ? 5 : 3.4)) continue;
      const ahead = vx * dx + vz * dz;
      const lat = Math.abs(vx * dz - vz * dx);
      if (ahead > 0.3 && lat < (parked ? 1.2 : human ? 2.4 : 1.75)) return o;
    }
    return null;
  }

  othersDiscs(a, parkedOnly = false) {
    const set = new Set();
    for (const o of this.agvs) {
      if (o === a) continue;
      if (parkedOnly && !(o.state === 'IDLE' && !o.steps.length)) continue;
      // no encerrar al propio vehículo: si ya está dentro del disco, se usa uno menor
      const r = Math.min(2.3, Math.max(1.3, Math.hypot(o.x - a.x, o.z - a.z) - 0.6));
      for (const c of this.w.plant.nav.disc(o.x, o.z, r)) set.add(c);
    }
    return set;
  }

  waitFor(a, b, dt, step) {
    a.state = 'WAIT'; a.waitFor = b.id; a.wait = `Cede el paso a ${b.id}`;
    a.waitT += dt;
    const mutual = b.waitFor === a.id;
    const bStill = b.state !== 'MOVING' || (b.state === 'WAIT' && b.waitFor !== a.id);
    const lower = (a.load ? 1 : 0) * 10 + a.prio < (b.load ? 1 : 0) * 10 + b.prio;
    if (step.kind === 'goto' && a.waitT > 1.5 && (bStill || (mutual && lower) || a.waitT > 10) && !(step.lastReplan > a.waitT - 3 && step.lastReplan <= a.waitT)) {
      step.replan = true; step.lastReplan = a.waitT;
    }
    if (a.waitT > 20 && ((mutual && lower) || bStill) && step.kind !== 'act' && this.backOff(a, b)) { a.waitT = 0; return; }
    if (a.waitT > 45) {
      // paso forzado: ignora la cortesía de distancia, pero la huella sigue protegida (hardBlock)
      a.ghost = 6; a.waitT = 0;
      this.log('warn', `Supervisión de tráfico: paso forzado de ${a.id} junto a ${b.id}`);
    }
  }

  /**
   * Tras mover zonas en el modo edición: los AGV se recolocan en una celda libre, se
   * olvidan las rutas antiguas y, si llevaban carga, la entregan en el nuevo destino.
   */
  relayout() {
    const nav = this.w.plant.nav;
    this.locks = {};
    for (const a of this.agvs) {
      if (a.type === 'forklift') {
        if (!nav.isFree(a.x, a.z)) { const f = nav.nearestFree(a.x, a.z); if (f) [a.x, a.z] = nav.center(f[0], f[1]); }
        a.steps = []; a.path = null; a.atPort = null; a.wait = null; a.waitT = 0; a.reach = 0; a.liftH = 0.15;
        if (a.job && a.load) a.steps = this.forkDeliverSteps(a);
        else if (a.job) this.abortForkJob(a, 'distribución cambiada');
        continue;
      }
      if (!nav.isFree(a.x, a.z)) { const f = nav.nearestFree(a.x, a.z); if (f) [a.x, a.z] = nav.center(f[0], f[1]); }
      a.steps = []; a.path = null; a.atPort = null; a.wait = null; a.waitT = 0; a.reach = 0; a.liftH = 0.15;
      if (a.type === 'lift') a.lift = a.load ? 1 : 0;
      if (!a.load) {
        if (a.id === 'AGV-A') this.greenPad.reserved = false;
        if (a.id === 'AGV-C') for (const p of this.pal.pallets) if (p.reserved === a.id) p.reserved = false;
        for (const k of Object.keys(this.slotRes)) if (this.slotRes[k] === a.id) delete this.slotRes[k];
        continue;
      }
      const L = a.load;
      if (a.id === 'AGV-A') {
        a.mission = 'Pila verde → secadero';
        a.steps = [...this.toPort('KILN.in'), this.act('drop', 4, () => { this.kiln.stacks.push(this.greenToKiln(L)); a.load = null; }), ...this.leavePort('KILN.in')];
      } else if (a.id === 'AGV-B') {
        a.mission = 'Pila seca → cepilladora';
        a.steps = [...this.toPort('CEP.pad'), this.act('drop', 3, () => { this.stackToPad(L.stack); a.load = null; }), ...this.leavePort('CEP.pad')];
      } else if (a.id === 'AGV-C') {
        let free = Object.keys(this.slotRes).find((k) => this.slotRes[k] === a.id);
        if (!free) { free = Object.keys(this.slots).find((k) => !this.slots[k] && !this.slotRes[k]); if (free) this.slotRes[free] = a.id; }
        if (!free) continue;
        const [row, bay, lvl] = free.split('_').map(Number);
        const pk = `ALM.rack_${row}_${bay}`;
        a.mission = `Palé → hueco ${slotName(free)}`;
        a.steps = [...this.toPort(pk), this.act('forkPlace', 6, () => { this.slots[free] = L.pallet; a.load = null; delete this.slotRes[free]; this.w.palletStored(L.pallet); }, { level: ZONES.ALM.geo.levels[lvl] }), ...this.leavePort(pk)];
      } else if (a.id === 'AGV-D') {
        a.mission = 'Palé → camión';
        a.steps = [...this.toPort('DOCK.load'), this.act('forkPlace', 5, () => { this.truck.pallets.push(L.pallet); this.truck.lastLoad = this.w.t; a.load = null; }, { level: 1.0 }), ...this.leavePort('DOCK.load')];
      }
    }
  }


  // ── Wood stacks between kiln, dry store and planer ───────────────────────
  greenToKiln(load) {
    const meta = this.w.wood.newStackMeta(load.comp || {}, load.mc ?? WOOD[load.species].mc0, load.q ?? 1);
    return { species: load.species, boards: load.boards, left: this.w.settings.kilnTime, ...meta, mc0: meta.mc, inAt: this.w.t };
  }

  /** Index of the dry stack of `species` to take from the kiln: least remaining life (FEFO) or first (FIFO). */
  pickDryStack(species) {
    const idx = this.kiln.stacks.map((s, i) => [s, i]).filter(([s]) => s.species === species && s.left <= 0 && !s.reserved);
    if (!idx.length) return -1;
    if (!this.w.settings.fefo) return idx[0][1];
    const emcEnv = this.w.wood.air().emcCov;
    idx.sort(([a], [b]) => dryLife(a.mc ?? MC_TARGET, a.q ?? 1, emcEnv) - dryLife(b.mc ?? MC_TARGET, b.q ?? 1, emcEnv));
    return idx[0][1];
  }

  /** What is left on the planer pad, as a dry stack. */
  padToStack() {
    const pad = this.dryPad, parts = pad.parts || [];
    const n = Math.max(1, parts.reduce((a, p) => a + p.boards, 0));
    const q = parts.reduce((a, p) => a + p.q * p.boards, 0) / n || 0.95;
    const mc = parts.reduce((a, p) => a + p.mc * p.boards, 0) / n || MC_TARGET;
    const comp = {};
    for (const p of parts) for (const l of p.lots || []) comp[l] = (comp[l] || 0) + 1;
    const s = { species: pad.species, boards: pad.boards, left: 0, ...this.w.wood.newStackMeta(comp, mc, q), kilnH: parts[0]?.kiln?.hours ?? null };
    pad.boards = 0; pad.parts = [];
    return s;
  }

  stackToPad(s) {
    const pad = this.dryPad;
    if (pad.boards > 0 && pad.species !== s.species) this.kiln.stacks.push(this.padToStack());
    pad.species = s.species; pad.boards += s.boards;
    pad.parts ||= [];
    pad.parts.push({ id: s.id, boards: s.boards, q: s.q ?? 0.95, mc: s.mc ?? MC_TARGET, lots: Object.keys(s.comp || {}), kiln: { hours: s.kilnH ?? null, mcIn: s.mc0 ? Math.round(s.mc0) : null } });
  }

  /** Boards for one unit of product: consumed in order, with the quality and lots they carry. */
  takeBoards(n) {
    const pad = this.dryPad;
    pad.boards -= n;
    let left = n, qs = 0, mcs = 0, kiln = null;
    const lots = new Set();
    while (left > 0 && pad.parts?.length) {
      const p = pad.parts[0], k = Math.min(left, p.boards);
      qs += p.q * k; mcs += p.mc * k; kiln ||= p.kiln;
      for (const l of p.lots || []) lots.add(l);
      p.boards -= k; left -= k;
      if (p.boards <= 0) pad.parts.shift();
    }
    if (left > 0) { qs += 0.95 * left; mcs += MC_TARGET * left; }
    return { q: qs / n, mc: mcs / n, lots: [...lots], kiln };
  }

  // ── Forklift jobs (accepted from the driver's PDA) ──────────────────────
  startForkJob(t, u) {
    const f = this.forklift();
    if (!f || f.job || (f.steps.length && !String(f.mission).startsWith('Volviendo'))) return false;
    if (!this.staffed('CAR')) return false;
    const [, kind, stackId] = t.ref.split(':');
    if (kind === 'SEC') {
      const s = this.kiln.stacks.find((x) => x.id === stackId && x.left <= 0 && !x.reserved);
      const slot = this.sec.findIndex((x, i) => !x && !this.secRes[i]);
      if (!s || slot < 0) { this.w.staff.cancelTaskByRef(t.ref); return false; }
      s.reserved = f.id; this.secRes[slot] = f.id;
      f.job = { kind, stackId, slot, ref: t.ref, by: u.name };
      f.mission = `Hacia la pila ${stackId} (secadero)`;
      f.steps = [
        ...this.toPort('KILN.out'),
        this.act('forkPick', 4, () => {
          const i = this.kiln.stacks.findIndex((x) => x.id === stackId);
          if (i < 0) { f.load = null; return; }
          const st = this.kiln.stacks.splice(i, 1)[0];
          delete st.reserved;
          f.load = { kind: 'stack', species: st.species, boards: st.boards, dry: true, stack: st };
        }, { level: 0.14 }),
        ...this.leavePort('KILN.out'),
        { kind: 'call', fn: (ag) => { if (!ag.load) this.abortForkJob(ag, 'la pila ya no estaba'); else ag.steps.push(...this.forkDeliverSteps(ag)); } },
      ];
    } else return false;
    this.log('info', `${u.name} acepta en la PDA: ${t.title}`);
    return true;
  }

  forkDeliverSteps(f) {
    const job = f.job;
    if (job.kind === 'SEC') {
      f.mission = `Pila ${job.stackId} → almacén de secos`;
      let slot = job.slot;
      if (this.sec[slot]) { slot = this.sec.findIndex((x, i) => !x && (!this.secRes[i] || this.secRes[i] === f.id)); job.slot = slot; }
      if (slot < 0) { f.mission = 'Pila seca → cepilladora (almacén lleno)'; return [...this.toPort('KILN.out'), this.act('forkPlace', 4, () => { this.kiln.stacks.push(f.load.stack); f.load = null; this.finishForkJob(f, false); }, { level: 0.14 }), ...this.leavePort('KILN.out')]; }
      return [
        ...this.toPort('SEC.in'),
        this.act('forkPlace', 4, () => { this.sec[slot] = f.load.stack; delete this.secRes[slot]; f.load = null; this.w.wood.kpi.rescued++; this.finishForkJob(f, true); }, { level: 0.14 }),
        ...this.leavePort('SEC.in'),
      ];
    }
    return [];
  }

  finishForkJob(f, ok) {
    const job = f.job;
    if (!job) return;
    this.w.staff.closeTaskByRef(job.ref, job.by);
    if (ok) this.log('ok', `Carretilla: pila ${job.stackId} protegida en el almacén de secos (${job.by})`);
    f.job = null;
  }

  abortForkJob(f, why) {
    const job = f.job;
    if (!job) return;
    for (const s of this.kiln.stacks) if (s.reserved === f.id) delete s.reserved;
    for (const s of this.sec) if (s && s.reserved === f.id) delete s.reserved;
    for (const k of Object.keys(this.secRes)) if (this.secRes[k] === f.id) delete this.secRes[k];
    this.w.staff.cancelTaskByRef(job.ref);
    for (const k of Object.keys(this.locks)) if (k.startsWith('lane:') && this.locks[k] === f.id && !f.atPort) delete this.locks[k];
    this.log('warn', `Carretilla: tarea anulada (${why})`);
    f.job = null; f.steps = [];
  }

  // ── Instantánea para el visor ─────────────────────────────────────────────
  snapshot() {
    const P = this.pal;
    return {
      yard: this.yard,
      logTruck: { state: this.logTruck.state, x: +this.logTruck.x.toFixed(2), logs: this.logTruck.logs },
      logGantry: { ...rnd(this.logGantry.pos), carrying: this.logGantry.carrying, state: this.logGantry.state },
      deck: this.deck, saw: { state: this.saw.state, logX: +this.saw.logX.toFixed(2), species: this.saw.species }, outfeed: this.outfeed,
      stacker: { ...rnd(this.stacker.pos), carrying: this.stacker.carrying, state: this.stacker.state },
      greenPad: { species: this.greenPad.species, layers: this.greenPad.layers, closing: this.greenPad.closing, q: +(this.greenPad.q ?? 1).toFixed(3) },
      kiln: { stacks: this.kiln.stacks.map((s) => ({ id: s.id, species: s.species, boards: s.boards, left: Math.max(0, Math.round(s.left)), q: +(s.q ?? 1).toFixed(3), mc: +(s.mc ?? MC_TARGET).toFixed(1) })), doorIn: +this.kiln.doorIn.toFixed(2), doorOut: +this.kiln.doorOut.toFixed(2), down: this.w.wood.kilnDown() },
      dryPad: { species: this.dryPad.species, boards: this.dryPad.boards },
      sec: this.sec.map((s) => (s ? { id: s.id, species: s.species, boards: s.boards, q: +(s.q ?? 1).toFixed(3) } : null)),
      sprinklers: this.w.wood.sprinklers, yardQ: Object.fromEntries(SPECIES_IDS.map((sp) => { const ls = this.w.wood.yardLots(sp); return [sp, ls.length ? +Math.min(...ls.map((l) => l.q)).toFixed(3) : null]; })),
      quarantine: Object.fromEntries(SPECIES_IDS.map((sp) => [sp, this.w.wood.lots.some((l) => l.species === sp && l.status === 'CUARENTENA' && l.logs > 0)])),
      pal: { q: P.q.map((v) => +v.toFixed(4)), clamp: +P.clamp.toFixed(3), gap: P.gap, carrying: P.carrying, state: P.state,
        target: P.target, pallets: P.pallets.map((p) => ({ index: p.index, present: p.present, items: p.items, wrap: +p.wrap.toFixed(3), ready: p.ready, closing: p.closing })) },
      truck: { state: this.truck.state, x: +this.truck.x.toFixed(2), pallets: this.truck.pallets.map(miniPallet) },
      agvs: this.agvs.map((a) => ({
        id: a.id, type: a.type, label: a.label, x: +a.x.toFixed(3), z: +a.z.toFixed(3), h: +a.h.toFixed(4), state: a.state, mission: a.mission,
        wait: a.wait, battery: +a.battery.toFixed(1), lift: +a.lift.toFixed(3), liftH: +a.liftH.toFixed(3), reach: +a.reach.toFixed(3), reachTo: a.reachTo,
        load: a.load ? (a.load.kind === 'stack' ? { kind: 'stack', species: a.load.species, boards: a.load.boards, dry: a.load.dry, q: +(a.load.stack?.q ?? a.load.q ?? 1).toFixed(3) } : { kind: 'pallet', pallet: miniPallet(a.load.pallet) }) : null,
        job: a.job ? { kind: a.job.kind, stackId: a.job.stackId, by: a.job.by } : undefined,
        path: a.state !== 'IDLE' && a.steps[0]?.kind === 'goto' && a.steps[0].path ? [[+a.x.toFixed(2), +a.z.toFixed(2)], ...a.steps[0].path.slice(a.steps[0].i)] : null,
        travel: Math.round(a.travel),
      })),
      counters: this.counters,
    };
  }
}

export const miniPallet = (p) => (p ? { id: p.id, product: p.product, species: p.species, tone: p.tone, units: p.units, orderId: p.orderId } : null);
const rnd = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]));
const slotOrder = (k) => { const [row, bay, lvl] = k.split('_').map(Number); return bay * 10 + lvl * 2 + row; };
export const slotName = (k) => { const [row, bay, lvl] = k.split('_').map(Number); return `${row ? 'B' : 'A'}${bay + 1}-${lvl + 1}`; };

/** Cola de movimientos lineales suavizados (pórticos). */
function runQueue(obj, dt) {
  const q = obj.queue;
  if (!q.length) return false;
  const st = q[0];
  if (!st.from) st.from = { ...obj.pos };
  st.t = (st.t || 0) + dt;
  const k = smooth(clamp(st.t / st.dur, 0, 1));
  for (const key of Object.keys(st.to)) obj.pos[key] = st.from[key] + (st.to[key] - st.from[key]) * k;
  if (st.t >= st.dur) { q.shift(); st.done?.(); }
  return true;
}
const travel = (from, to, speed) => Math.max(0.6, Math.hypot((to.x ?? from.x) - from.x, (to.z ?? from.z) - from.z) / speed);

export { headingDir, BOARDS_PER_STACK };
