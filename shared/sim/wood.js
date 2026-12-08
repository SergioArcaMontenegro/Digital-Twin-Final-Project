// Wood as a perishable material: lots with origin, moisture and quality, remaining life,
// FEFO decisions, yard sprinklers, biomass loop, crisis scenarios and product passports.
import {
  SPECIES, SPECIES_IDS, WOOD, MC_TARGET, Q_EXPIRED, BOARD_M3, BOARDS_PER_LOG, BOARDS_PER_LAYER, PRODUCTS, COSTS, gradeOf,
  unitPrice, fmtEur, fmtClock,
} from '../config.js';
import { Climate } from '../climate.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const H = 3600;
const LIFE_CAP = 240;

export const ORIGINS = [
  { municipio: 'Lalín', provincia: 'Pontevedra', lat: 42.661, lon: -8.111, cert: 'PEFC' },
  { municipio: 'Monterroso', provincia: 'Lugo', lat: 42.793, lon: -7.834, cert: 'PEFC' },
  { municipio: 'Boimorto', provincia: 'A Coruña', lat: 43.003, lon: -8.129, cert: 'FSC' },
  { municipio: 'Chantada', provincia: 'Lugo', lat: 42.609, lon: -7.771, cert: 'PEFC' },
  { municipio: 'A Estrada', provincia: 'Pontevedra', lat: 42.689, lon: -8.488, cert: 'FSC' },
  { municipio: 'O Irixo', provincia: 'Ourense', lat: 42.512, lon: -8.103, cert: 'PEFC' },
  { municipio: 'Mondoñedo', provincia: 'Lugo', lat: 43.428, lon: -7.363, cert: 'PEFC' },
  { municipio: 'Bergerac', provincia: 'Dordoña (Francia)', lat: 44.851, lon: 0.483, cert: 'PEFC' },
];

export const CRISES = {
  humedad: { name: 'Ola de humedad', text: 'Frente atlántico: lluvia persistente y aire al 97 % de humedad durante 18 h' },
  calor: { name: 'Ola de calor', text: 'Aire caliente y húmedo (29 °C) durante 24 h: el azulado avanza muy rápido en los troncos del patio' },
  secadero: { name: 'Avería del secadero', text: 'Fallo de los ventiladores del secadero: la cámara deja de secar hasta que se repare' },
  pedido: { name: 'Pedido urgente', text: 'Una cadena hotelera pide 60 sillas de roble para dentro de 14 h, pagando un 30 % más' },
  plaga: { name: 'Plaga en un camión', text: 'Aviso de sanidad vegetal: el próximo camión de pino viene de una zona con perforadores' },
};

/** Quality loss per hour of logs or green boards exposed to air `air`. */
export function stainRate(species, air, sprinkler = false, factor = 1) {
  const f = clamp((air.t - 4) / 14, 0, 1.6) * (0.5 + (0.5 * air.rh) / 100);
  return WOOD[species].stain * f * factor * (sprinkler ? 0.15 : 1);
}
/** Quality loss per hour of dried wood that has taken moisture back. */
export const dryLossRate = (mc) => (0.03 * Math.max(0, mc - 12)) / 4;

/** Hours until a dried stack with moisture mc and quality q drops below the threshold at equilibrium `emcEnv`. */
export function dryLife(mc, q, emcEnv) {
  let m = mc, qq = q;
  for (let h = 0; h < LIFE_CAP; h++) {
    m = emcEnv + (m - emcEnv) * Math.exp(-1 / 30);
    qq -= dryLossRate(m);
    if (qq < Q_EXPIRED) return h + 1;
  }
  return Infinity;
}

export class Wood {
  constructor(w, s = {}) {
    this.w = w;
    this.climate = new Climate(s.climate);
    this.seq = s.seq || { lot: 100, stack: 1 };
    this.lots = s.lots || null;
    this.sprinklers = s.sprinklers || {};
    this.biomass = { silo: 18, cap: 60, produced: 0, burned: 0, sold: 0, savedTotal: 0, ...(s.biomass || {}) };
    this.kpi = { expired: 0, rescued: 0, nearMiss: 0, qualityLoss: 0, grades: { A: 0, B: 0, C: 0 }, fefoSaves: 0, ...(s.kpi || {}) };
    this.passports = s.passports || [];
    this.crisis = s.crisis || null;
    this.crisisLog = s.crisisLog || [];
    this.kilnFault = s.kilnFault || null;
    this.quarantineNext = s.quarantineNext || null;
    this.nearMisses = s.nearMisses || [];
    this.acc = 0;
    this.savedToday = s.savedToday || {};
    this.rngState = s.rngState ?? 777013;
    if (!this.lots) this.seedLots();
    const L = w.logistics;
    for (const s of L.kiln.stacks) if (!s.id) {
      const drying = s.left > 0, mc0 = WOOD[s.species].mc0 * 0.8;
      Object.assign(s, this.newStackMeta({}, drying ? mc0 : MC_TARGET, 0.96), drying ? { mc0, inAt: w.t - (w.settings.kilnTime - s.left) } : { kilnH: 1 });
    }
    if (L.greenPad.layers && L.greenPad.q === undefined) Object.assign(L.greenPad, { q: 0.97, mc: WOOD[L.greenPad.species].mc0, comp: {} });
  }

  serialize() {
    const { seq, lots, sprinklers, biomass, kpi, passports, crisis, crisisLog, kilnFault, quarantineNext, nearMisses, savedToday, rngState } = this;
    return {
      rngState,
      climate: this.climate.serialize(), seq, lots: lots.filter((l) => l.logs > 0 || this.w.t - l.arrivedAt < 3 * 86400).slice(-60),
      sprinklers, biomass, kpi, passports: passports.slice(-150), crisis, crisisLog: crisisLog.slice(-20), kilnFault, quarantineNext,
      nearMisses: nearMisses.slice(-30), savedToday,
    };
  }

  rng() {
    let a = (this.rngState = (this.rngState + 0x6d2b79f5) | 0);
    a = Math.imul(a ^ (a >>> 15), 1 | a);
    a = (a + Math.imul(a ^ (a >>> 7), 61 | a)) ^ a;
    return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
  }
  air(t = this.w.t) { return this.climate.at(t); }

  // ── Lots ──────────────────────────────────────────────────────────────────
  newLot(species, logs, arrivedAt, purchaseId = null) {
    const o = species === 'nogal' && this.rng() < 0.5 ? ORIGINS[7] : ORIGINS[Math.floor(this.rng() * 7)];
    const pol = 1 + Math.floor(this.rng() * 40), par = 1 + Math.floor(this.rng() * 900);
    const lot = {
      id: `LT-${++this.seq.lot}`, species, purchaseId, logs, logsIn: logs, arrivedAt,
      felledAt: arrivedAt - (2 + this.rng() * 8) * 86400,
      origin: { ...o, lat: +(o.lat + (this.rng() - 0.5) * 0.06).toFixed(4), lon: +(o.lon + (this.rng() - 0.5) * 0.06).toFixed(4), parcel: `${o.provincia.slice(0, 2).toUpperCase()}-${pol}-${par}` },
      mc: WOOD[species].mc0 * (0.95 + this.rng() * 0.1), q: 1, status: 'PATIO', expired: false, sawn: 0,
    };
    this.lots.push(lot);
    return lot;
  }

  seedLots() {
    this.lots = [];
    const L = this.w.logistics, t = this.w.t;
    const ages = { pino: [30, 8], haya: [20], roble: [40], nogal: [15] };
    for (const sp of SPECIES_IDS) {
      let n = L.yard[sp] || 0;
      const parts = ages[sp];
      parts.forEach((age, i) => {
        const take = i === parts.length - 1 ? n : Math.ceil(n / parts.length);
        if (take <= 0) return;
        n -= take;
        const lot = this.newLot(sp, take, t - age * H);
        const air = this.air(t);
        lot.q = clamp(1 - stainRate(sp, { t: air.tExt, rh: air.hrExt }) * age, 0.75, 1);
      });
    }
  }

  yardLots(species) { return this.lots.filter((l) => l.species === species && l.logs > 0 && l.status === 'PATIO'); }
  sawable(species) { return this.yardLots(species).reduce((a, l) => a + l.logs, 0); }
  lot(id) { return this.lots.find((l) => l.id === id); }

  /** A log of `species` unloaded into the yard. */
  logArrived(species, purchaseId) {
    let lot = this.lots.find((l) => l.purchaseId === purchaseId && purchaseId && l.species === species);
    if (!lot) {
      lot = this.newLot(species, 0, this.w.t, purchaseId);
      lot.logsIn = 0;
      if (this.quarantineNext === species) {
        this.quarantineNext = null;
        lot.status = 'CUARENTENA';
        this.w.staff.addTask({ type: 'INSPECCION', role: 'aserrador', zone: 'ASE', ref: `INSP:${lot.id}`, urgent: true,
          title: `Inspeccionar el lote ${lot.id} (posible plaga)`, detail: `Camión ${purchaseId} de ${lot.origin.municipio}. El lote queda en cuarentena: no se sierra hasta revisarlo. Comprobar orificios y serrín en la corteza; los troncos afectados se devuelven.` });
        this.w.log('warn', `Sanidad vegetal: el lote ${lot.id} (${SPECIES[species].name.toLowerCase()}) entra en cuarentena hasta su inspección`);
      }
    }
    lot.logs++; lot.logsIn++;
    return lot;
  }

  /** Remaining life (h) of a yard lot at the current air. */
  lotLife(lot, air = this.air()) {
    const r = stainRate(lot.species, { t: air.tExt, rh: air.hrExt }, !!this.sprinklers[lot.species] && !air.rain);
    return r > 0 ? Math.max(0, (lot.q - Q_EXPIRED) / r) : Infinity;
  }

  /** Lot to saw next for `species`: FEFO (least remaining life) or FIFO (oldest arrival). */
  takeLog(species) {
    const lots = this.yardLots(species);
    if (!lots.length) return null;
    const air = this.air();
    const fifo = lots.slice().sort((a, b) => a.arrivedAt - b.arrivedAt)[0];
    const pick = this.w.settings.fefo ? lots.slice().sort((a, b) => this.lotLife(a, air) - this.lotLife(b, air))[0] : fifo;
    if (pick !== fifo) this.kpi.fefoSaves++;
    pick.logs--; pick.sawn++;
    if (pick.logs === 0) pick.status = 'CONSUMIDO';
    return pick;
  }

  /** Species whose yard lot expires first, if it is close to expiring (FEFO hint for the saw plan). */
  urgentSpecies(hours = 10) {
    const air = this.air();
    let best = null, bl = hours;
    for (const l of this.lots) if (l.logs > 0 && l.status === 'PATIO') { const life = this.lotLife(l, air); if (life < bl) { bl = life; best = l.species; } }
    return best;
  }

  /** Residues of one sawn log go to the biomass silo. */
  sawResidue(species) {
    const t = 0.6 * 0.45 * (WOOD[species].density * 1.6) / 1000;
    this.biomass.silo += t; this.biomass.produced += t;
  }

  // ── Stacks (metadata carried by the physical stacks in Logistics) ───────────
  newStackMeta(comp, mc, q) { return { id: `PI-${this.seq.stack++}`, comp, mc, q }; }

  /** Quality after drying: drying faster than the species tolerates checks the wood. */
  kilnPenalty(species) {
    const share = this.w.settings.kilnTime / (WOOD[species].kilnSafe * 300);
    return share >= 1 ? 0 : (1 - share) * 0.5;
  }

  kilnDown() { return !!this.kilnFault; }

  // ── Step ─────────────────────────────────────────────────────────────────
  step(dt) {
    this.acc += dt;
    if (this.acc < 30) return;
    const h = this.acc / H;
    this.acc = 0;
    const w = this.w, L = w.logistics, air = this.air();
    const yardAir = { t: air.tExt, rh: air.hrExt };
    const covAir = { t: air.tCov, rh: air.hrCov };
    const wet = air.rain > 0.2;
    for (const l of this.lots) {
      if (l.logs <= 0) continue;
      l.q = Math.max(0, l.q - stainRate(l.species, yardAir, !!this.sprinklers[l.species] && !wet) * h);
      l.mc += ((this.sprinklers[l.species] || wet ? WOOD[l.species].mc0 : Math.max(35, air.emcExt)) - l.mc) * (h / 400);
      this.checkExpired(l, `lote ${l.id} de ${SPECIES[l.species].name.toLowerCase()} en el patio`);
    }
    const gp = L.greenPad;
    if (gp.layers > 0 && gp.species) gp.q = Math.max(0, (gp.q ?? 1) - stainRate(gp.species, covAir, false, 1.4) * h);
    const dryAt = (s, emcEnv) => {
      s.mc = emcEnv + (s.mc - emcEnv) * Math.exp(-h / 30);
      s.q = Math.max(0, s.q - dryLossRate(s.mc) * h);
    };
    for (const s of L.kiln.stacks) if (s.left <= 0 && s.mc !== undefined) { dryAt(s, air.emcCov); this.checkExpired(s, `pila seca ${s.id} esperando a la salida del secadero`); }
    for (const s of L.sec) if (s) { dryAt(s, air.emcSec); this.checkExpired(s, `pila ${s.id} del almacén de secos`); }
    for (const p of L.dryPad.parts || []) dryAt(p, air.emcInt);
    this.stepCosts(h);
    this.stepCrisis();
    this.proposeTasks(air);
  }

  checkExpired(o, what) {
    if (o.expired || o.q >= Q_EXPIRED) return;
    o.expired = true;
    this.kpi.expired++;
    this.w.log('warn', `Madera degradada: ${what} baja de calidad (${Math.round(o.q * 100)} %) · se venderá como calidad inferior`);
  }

  stepCosts(h) {
    const w = this.w, E = w.eco, L = w.logistics;
    const pumps = SPECIES_IDS.filter((s) => this.sprinklers[s] && this.yardLots(s).length).length;
    if (pumps) E.acc.otros = (E.acc.otros || 0) + COSTS.sprinkler * pumps * h;
    if (L.sec.some(Boolean)) E.acc.energia += COSTS.drystore * h;
    const drying = L.kiln.stacks.some((s) => s.left > 0) && !this.kilnDown();
    if (drying) {
      const need = 0.35 * h;
      const burn = Math.min(need, this.biomass.silo);
      this.biomass.silo -= burn; this.biomass.burned += burn;
      const saved = COSTS.energy.kiln * h * (burn / need);
      this.biomass.savedTotal += saved;
      const day = Math.floor(w.t / 86400) + 1;
      this.savedToday[day] = (this.savedToday[day] || 0) + saved;
      for (const k of Object.keys(this.savedToday)) if (+k < day - 7) delete this.savedToday[k];
    }
    if (this.biomass.silo > this.biomass.cap) {
      const t = this.biomass.silo - this.biomass.cap * 0.85;
      this.biomass.silo -= t; this.biomass.sold += t;
      E.book('biomasa', t * COSTS.biomassSale, `Venta de ${t.toFixed(1)} t de astilla y corteza sobrantes`);
    }
  }

  /** Share of the kiln heat that the biomass boiler covers right now (0–1). */
  kilnBiomassShare() { return this.biomass.silo > 0.05 ? 1 : 0; }

  // ── Decisions proposed to people (tasks) ──────────────────────────────────
  proposeTasks(air) {
    const w = this.w, L = w.logistics, S = w.staff;
    if (!w.settings.fefo) return;
    const wet = air.rain > 0.2;
    for (const sp of SPECIES_IDS) {
      const lots = this.yardLots(sp);
      const on = !!this.sprinklers[sp];
      const worst = lots.reduce((m, l) => Math.min(m, this.lotLife(l, air)), Infinity);
      if (!on && !wet && lots.length && air.tExt > 6 && (worst < 14 || (worst < 30 && air.tExt > 18))) {
        S.addTask({ type: 'RIEGO', role: 'aserrador', zone: 'ASE', ref: `RIEGO:${sp}:on`, title: `Activar el riego del montón de ${SPECIES[sp].name.toLowerCase()}`,
          detail: `El lote más expuesto aguanta ${worst.toFixed(1)} h al aire (${air.tExt} °C, ${air.hrExt} %). Mojar los troncos frena el azulado. Coste: ${COSTS.sprinkler.toFixed(1)} €/h.` });
      }
      if (on && (wet || (air.tExt < 12 && worst > 40))) {
        S.addTask({ type: 'RIEGO', role: 'aserrador', zone: 'ASE', ref: `RIEGO:${sp}:off`, title: `Apagar el riego del montón de ${SPECIES[sp].name.toLowerCase()}`,
          detail: wet ? 'Está lloviendo: el riego no hace falta.' : `Con ${air.tExt} °C el azulado apenas avanza: el riego solo gasta agua.` });
      }
    }
    if (!w.staff.postStaffed('CAR')) return;
    const freeSec = L.sec.findIndex((s) => !s) >= 0;
    for (const s of L.kiln.stacks) {
      if (s.left > 0 || s.reserved || s.mc === undefined || !freeSec) continue;
      const life = dryLife(s.mc, s.q, air.emcCov);
      const needed = L.boardsNeeded(s.species) > 0;
      if (life < 16 && !needed) {
        S.addTask({ type: 'MOVER', role: 'carretillero', zone: 'SEC', ref: `MOVER:SEC:${s.id}`, life: Math.round(life),
          title: `Pila ${s.id} de ${SPECIES[s.species].name.toLowerCase()} → almacén de secos`,
          detail: `Seca, sin pedidos de esta especie y esperando bajo la cubierta sin calefacción (equilibrio ${air.emcCov} %): aguanta ${Math.round(life)} h antes de perder calidad. En el almacén de secos (${air.emcSec} %) se conserva hasta que se necesite.` });
      }
    }
  }

  applySprinklerTask(t, u, accept) {
    const [, sp, mode] = t.ref.split(':');
    if (accept) {
      this.sprinklers[sp] = mode === 'on';
      this.w.log('info', `${u.name} ${mode === 'on' ? 'activa' : 'apaga'} el riego del montón de ${SPECIES[sp].name.toLowerCase()}`);
    }
    this.w.staff.closeTaskByRef(t.ref, u.name);
    return true;
  }
  setSprinkler(species, on, by) {
    if (!SPECIES[species]) return { ok: false, error: 'Especie desconocida' };
    this.sprinklers[species] = !!on;
    this.w.staff.cancelTaskByRef(`RIEGO:${species}:${on ? 'on' : 'off'}`);
    this.w.log('info', `${by}: riego del montón de ${SPECIES[species].name.toLowerCase()} ${on ? 'activado' : 'apagado'}`);
    return { ok: true };
  }

  inspectLot(t, u) {
    const lot = this.lot(t.ref.split(':')[1]);
    if (!lot || lot.status !== 'CUARENTENA') { this.w.staff.closeTaskByRef(t.ref, u.name); return true; }
    const bad = Math.max(1, Math.round(lot.logs * (0.2 + this.rng() * 0.15)));
    lot.logs -= bad; lot.rejected = bad; lot.status = lot.logs > 0 ? 'PATIO' : 'RECHAZADO'; lot.inspectedBy = u.name; lot.inspectedAt = this.w.t;
    this.w.logistics.yard[lot.species] = Math.max(0, this.w.logistics.yard[lot.species] - bad);
    const p = this.w.eco.purchase(lot.purchaseId);
    if (p) this.w.eco.book('madera', bad * p.unit, `${lot.purchaseId} · abono de ${bad} troncos devueltos por plaga`);
    this.w.log('ok', `${u.name} inspecciona el lote ${lot.id}: ${bad} troncos afectados se devuelven al proveedor y el resto (${lot.logs}) queda liberado`);
    this.w.staff.closeTaskByRef(t.ref, u.name);
    if (this.crisis?.type === 'plaga') this.endCrisis();
    return true;
  }

  // ── Crisis ────────────────────────────────────────────────────────────────
  startCrisis(type, by) {
    const w = this.w, c = CRISES[type];
    if (!c) return { ok: false, error: 'Crisis desconocida' };
    if (this.crisis) return { ok: false, error: `Ya hay una crisis en curso: ${this.crisis.name}` };
    const t = w.t;
    this.crisis = { type, name: c.name, text: c.text, since: t, until: null, by };
    if (type === 'humedad') {
      this.crisis.until = t + 18 * H;
      this.climate.override = { until: this.crisis.until, air: { t: 13, rh: 97, rain: 2.4 } };
    } else if (type === 'calor') {
      this.crisis.until = t + 24 * H;
      this.climate.override = { until: this.crisis.until, air: { t: 29, rh: 72, rain: 0 } };
    } else if (type === 'secadero') {
      this.kilnFault = { since: t, repairEnd: null };
      w.staff.addTask({ type: 'OT_SEC', role: 'mantenimiento', zone: 'KILN', ref: `OTSEC:${t}`, urgent: true, title: 'Reparar los ventiladores del secadero',
        detail: 'La cámara no circula aire: las pilas dentro no se secan. Reparación estimada: 2 h.' });
    } else if (type === 'pedido') {
      const o = w.eco.newOrder({ client: 'Hoteles Atlántico (urgente)', product: 'silla', species: 'roble', tone: 'nogal', qty: 60, due: t + 14 * H, price: Math.round(unitPrice('silla', 'roble') * 1.3 * 100) / 100 });
      w.eco.offerTask(o);
      this.crisis.ref = o.id;
      this.crisis.until = t + 14 * H;
    } else if (type === 'plaga') {
      this.quarantineNext = 'pino';
      if (!w.eco.purchases.some((p) => p.species === 'pino' && p.status === 'EN_CAMINO')) w.eco.buyLogs('pino', 12, 'Compras (crisis)');
    }
    this.crisisLog.push({ type, name: c.name, since: t, by });
    w.log('warn', `CRISIS: ${c.name} · ${c.text}`);
    return { ok: true };
  }

  endCrisis(manual = false) {
    if (!this.crisis) return;
    const c = this.crisis;
    if (manual && c.type === 'secadero' && this.kilnFault) {
      if (this.kilnFault.ref) this.w.staff.closeTaskByRef(this.kilnFault.ref);
      this.w.staff.tasks.filter((x) => x.type === 'OT_SEC' && x.status === 'PENDIENTE').forEach((x) => { x.status = 'CANCELADA'; });
      this.kilnFault = null;
    }
    if (manual && c.type === 'plaga') this.quarantineNext = null;
    const rec = this.crisisLog.findLast((x) => x.type === c.type && !x.until);
    if (rec) rec.until = this.w.t;
    if (c.type === 'humedad' || c.type === 'calor') this.climate.override = null;
    this.w.log('ok', `Fin de la crisis: ${c.name} (${Math.round((this.w.t - c.since) / 60)} min)`);
    this.crisis = null;
  }

  stepCrisis() {
    const c = this.crisis, w = this.w;
    if (this.kilnFault?.repairEnd && w.t >= this.kilnFault.repairEnd) {
      w.staff.closeTaskByRef(this.kilnFault.ref);
      this.kilnFault = null;
      w.log('ok', 'Secadero reparado: vuelve a secar');
      if (c?.type === 'secadero') this.endCrisis();
    }
    if (!c) return;
    if (c.until && w.t >= c.until) this.endCrisis();
    else if (c.type === 'pedido') { const o = w.eco.order(c.ref); if (o && ['ENVIADO', 'RECHAZADO', 'CADUCADA'].includes(o.status)) this.endCrisis(); }
  }

  startKilnRepair(t, u) {
    if (!this.kilnFault || this.kilnFault.repairEnd) return false;
    this.kilnFault.repairEnd = this.w.t + 2 * H;
    this.kilnFault.ref = t.ref;
    this.w.log('plc', `${u.name} empieza a reparar los ventiladores del secadero (2 h)`);
    return true;
  }

  // ── Safety ────────────────────────────────────────────────────────────────
  nearMiss(a, b, x, z, d) {
    this.kpi.nearMiss++;
    this.nearMisses.push({ t: this.w.t, a, b, x: +x.toFixed(1), z: +z.toFixed(1), d: +d.toFixed(2) });
    if (this.nearMisses.length > 30) this.nearMisses.shift();
    this.w.log('warn', `Seguridad: casi-choque entre ${a} y ${b} (${d.toFixed(1)} m)`);
  }

  // ── Product passport ──────────────────────────────────────────────────────
  palletPassport(pl) {
    const w = this.w, items = pl.items;
    const product = items[0].product, species = items[0].species;
    const lotIds = [...new Set(items.flatMap((i) => i.lots || []))];
    const q = items.reduce((a, i) => a + (i.q ?? 1), 0) / items.length;
    const kg = items.length * PRODUCTS[product].boards * BOARD_M3 * WOOD[species].density;
    const stored = kg * 0.5 * 44 / 12;
    const emitted = kg * (this.biomass.silo > 0 ? 0.06 : 0.32) + 0.05 * kg;
    const pp = {
      id: pl.id, product, species, tone: items[0].tone, units: items.length, orderId: pl.orderId, madeAt: w.t,
      grade: gradeOf(q).id, q: +q.toFixed(3), mc: +(items.reduce((a, i) => a + (i.mc ?? MC_TARGET), 0) / items.length).toFixed(1),
      kg: +kg.toFixed(1), co2Stored: +stored.toFixed(1), co2Emitted: +emitted.toFixed(1),
      lots: lotIds.map((id) => { const l = this.lot(id); return l ? { id, species: l.species, origin: l.origin, felledAt: l.felledAt, arrivedAt: l.arrivedAt, inspected: l.inspectedAt ? { by: l.inspectedBy, rejected: l.rejected } : null } : { id }; }),
      kiln: items.find((i) => i.kiln)?.kiln || null,
      shift: w.staff ? fmtClock(w.t) : null,
    };
    this.passports.push(pp);
    if (this.passports.length > 150) this.passports.shift();
    this.kpi.grades[pp.grade] = (this.kpi.grades[pp.grade] || 0) + items.length;
    return pp;
  }
  passport(id) { return this.passports.find((p) => p.id === id) || null; }

  // ── Snapshot for the apps ─────────────────────────────────────────────────
  summary() {
    const w = this.w, L = w.logistics, air = this.air();
    const life = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
    const lots = this.lots.filter((l) => l.logs > 0).map((l) => ({
      id: l.id, species: l.species, logs: l.logs, status: l.status, q: +l.q.toFixed(3), mc: Math.round(l.mc), arrivedAt: l.arrivedAt,
      life: l.status === 'PATIO' ? life(this.lotLife(l, air)) : null, origin: l.origin, sprinkler: !!this.sprinklers[l.species],
    })).sort((a, b) => (a.life ?? 1e9) - (b.life ?? 1e9));
    const stack = (s, where, emcEnv) => ({ id: s.id, species: s.species, boards: s.boards, where, q: +(s.q ?? 1).toFixed(3), mc: +(s.mc ?? MC_TARGET).toFixed(1),
      life: life(dryLife(s.mc ?? MC_TARGET, s.q ?? 1, emcEnv)), reserved: !!s.reserved });
    const day = Math.floor(w.t / 86400) + 1;
    return {
      climate: air, lots, fefo: !!w.settings.fefo, sprinklers: this.sprinklers,
      greenPad: L.greenPad.layers ? { species: L.greenPad.species, boards: L.greenPad.layers * BOARDS_PER_LAYER, q: +(L.greenPad.q ?? 1).toFixed(3) } : null,
      kilnStacks: L.kiln.stacks.map((s) => (s.left > 0 ? { id: s.id, species: s.species, boards: s.boards, where: 'secando', left: Math.round(s.left), q: +(s.q ?? 1).toFixed(3), mc: +(s.mc ?? 60).toFixed(1) } : stack(s, 'salida del secadero', air.emcCov))),
      sec: L.sec.map((s) => (s ? stack(s, 'almacén de secos', air.emcSec) : null)),
      dryPad: { species: L.dryPad.species, boards: L.dryPad.boards, q: L.dryPad.parts?.length ? +(L.dryPad.parts.reduce((a, p) => a + p.q * p.boards, 0) / Math.max(1, L.dryPad.parts.reduce((a, p) => a + p.boards, 0))).toFixed(3) : null },
      biomass: { ...this.biomass, silo: +this.biomass.silo.toFixed(1), produced: +this.biomass.produced.toFixed(1), burned: +this.biomass.burned.toFixed(1), sold: +this.biomass.sold.toFixed(1), savedToday: Math.round(this.savedToday[day] || 0), savedTotal: Math.round(this.biomass.savedTotal) },
      kpi: this.kpi, crisis: this.crisis, crisisLog: this.crisisLog.slice(-8), kilnFault: this.kilnFault, nearMisses: this.nearMisses.slice(-10),
      passports: this.passports.slice(-25).reverse().map(({ id, product, species, units, grade, madeAt, orderId, co2Stored }) => ({ id, product, species, units, grade, madeAt, orderId, co2Stored })),
      kilnPenalty: Object.fromEntries(SPECIES_IDS.map((s) => [s, +this.kilnPenalty(s).toFixed(2)])),
    };
  }
}

export { fmtEur };
