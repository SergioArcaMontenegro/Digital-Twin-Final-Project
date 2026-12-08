// ─────────────────────────────────────────────────────────────────────────────
// Modo automático: la propia planta coordina pedidos, plan de producción, compras de
// madera (con sus tiempos de recepción), máquinas, logística, stock y plantilla.
//
// Cada minuto de simulación hace una «planificación de necesidades» (MRP) sencilla:
//
//   1. Suministro de madera por especie, con la hora a la que cada tabla estará seca y
//      en la cepilladora: pila de la cepilladora (ya), pilas secas, pilas en el secadero
//      (cuando terminen), pila verde y troncos del patio (sierra + secado), camiones en
//      camino (llegada + descarga + sierra + secado) y compras nuevas (plazo medio).
//   2. Secuencia del plan: entrega más próxima primero, pero adelantando las órdenes
//      que ya tienen madera y agrupando especies si no pone en riesgo ningún plazo.
//   3. Con esa proyección: hora prevista de cada orden/pedido, compras justo a tiempo,
//      y aceptación de ofertas solo si se pueden servir a tiempo y dejan margen.
//
// Cada 10 minutos ajusta velocidades de robots y takt (cuello de botella), y vigila la
// plantilla (puestos sin cubrir, desequilibrios entre turnos). Todo lo que decide queda
// registrado con su motivo.
// ─────────────────────────────────────────────────────────────────────────────
import {
  PRODUCTS, SPECIES, SPECIES_IDS, BOARDS_PER_LOG, BOARDS_PER_LAYER, ROBOT_CELLS, POSTS, ROLES, SHIFTS, COSTS, fmtEur, fmtDur,
} from '../config.js';
import { ZONES } from '../zones.js';
import { T_ALARM, slowdown } from './twin.js';

const AVG_LEAD = 25 * 60;        // plazo medio de un camión de troncos en modo automático (15–35 min)
const UNLOAD = 15 * 60;          // descarga + espera en el patio
const SAW = 10 * 60;             // aserrar y apilar
const MOVE = 5 * 60;             // AGV hasta la cepilladora
const PLANT_COST_H = 210;        // coste horario aproximado de la planta en marcha (personal + energía)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ACTIVE = (p) => p.status !== 'CANCELADA' && p.status !== 'HECHA';

export class Autopilot {
  constructor(w, s = {}) {
    this.w = w;
    this.decisions = s.decisions || [];
    this.kpi = { accepted: 0, rejected: 0, bought: 0, resequenced: 0, speedChanges: 0, moves: 0, early: 0, ...(s.kpi || {}) };
    this.next = { mrp: 0, tune: 0, staff: 0 };
    this.view = null;               // última proyección (para las apps)
    this.warned = {};
  }

  serialize() { return { decisions: this.decisions.slice(0, 80), kpi: this.kpi }; }

  get on() { return !!this.w.settings.autoMode; }

  note(area, text, level = 'auto') {
    const d = { t: Math.round(this.w.t), area, text };
    this.decisions.unshift(d);
    if (this.decisions.length > 120) this.decisions.length = 120;
    this.w.log(level, `Modo automático · ${text}`);
  }

  step() {
    if (!this.on) { this.view = null; return; }
    const t = this.w.t;
    if (t >= this.next.mrp) { this.next.mrp = t + 60; this.plan(); }
    if (t >= this.next.tune) { this.next.tune = t + 600; this.tuneMachines(); }
    if (t >= this.next.staff) { this.next.staff = t + 600; this.coordinateStaff(); }
    this.logistics();
    this.twin();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Tiempos
  // ═══════════════════════════════════════════════════════════════════════
  /** Segundos por unidad de un producto con el reparto y velocidades actuales. */
  perUnit(product, route = PRODUCTS[product].route) {
    const w = this.w, T = w.twin;
    let c = w.settings.cepTime || 28;
    for (const cell of ROBOT_CELLS) {
      if (!route.includes(cell) || !(PRODUCTS[product].work[cell] > 0)) continue;
      const act = T.active(cell);
      if (!act.length) return Infinity;
      c = Math.max(c, T.workTimes(cell, product, act).cycle);
    }
    const takt = Math.max(w.settings.pace, c + w.line.transferEstimate());
    // eficiencia medida de la línea (esperas de material, paletizador…)
    const L = w.line;
    const eff = L.cycleHist?.length > 5 ? clamp(L.cycleHist.reduce((a, b) => a + b, 0) / L.cycleHist.length / Math.max(w.settings.pace, 40), 1, 1.6) : 1.1;
    return takt * eff;
  }
  kilnTime() { return this.w.settings.kilnTime; }

  /** Suministro de tablas por especie: lista de [hora a la que están listas, tablas]. */
  supply(species) {
    const w = this.w, L = w.logistics, t = w.t, K = this.kilnTime();
    const out = [];
    if (L.dryPad.species === species && L.dryPad.boards) out.push([t, L.dryPad.boards, 'pila en cepilladora']);
    for (const s of L.sec || []) if (s && s.species === species) out.push([t + MOVE, s.boards, 'almacén de secos']);
    for (const s of L.kiln.stacks) if (s.species === species) out.push([t + Math.max(0, s.left) + MOVE, s.boards, s.left > 0 ? 'secadero' : 'pila seca']);
    for (const a of L.agvs) if (a.load?.kind === 'stack' && a.load.species === species) out.push([t + (a.load.dry ? MOVE : K + MOVE), a.load.boards, 'en AGV']);
    if (L.greenPad.species === species && L.greenPad.layers) out.push([t + K + MOVE + 300, L.greenPad.layers * BOARDS_PER_LAYER, 'pila verde']);
    if (L.yard[species]) out.push([t + SAW + K + MOVE, L.yard[species] * BOARDS_PER_LOG, 'patio de troncos']);
    for (const [p, unloaded] of this.truckQueue()) if (p.species === species) out.push([unloaded + SAW + K + MOVE, p.logs * BOARDS_PER_LOG, `camión ${p.id}`]);
    out.sort((a, b) => a[0] - b[0]);
    return out;
  }

  /**
   * Cola de camiones de troncos: solo hay una zona de descarga, así que cada camión
   * descarga cuando ha llegado y ha salido el anterior. Devuelve [compra, hora de fin de descarga].
   */
  truckQueue() {
    const w = this.w, t = w.t;
    if (this._tq && this._tq.t === t) return this._tq.list;
    const open = w.eco.purchases.filter((p) => p.status !== 'RECIBIDO');
    const first = open.filter((p) => p.status !== 'EN_CAMINO');           // ya en el patio
    const rest = open.filter((p) => p.status === 'EN_CAMINO').sort((a, b) => a.eta - b.eta);
    let cur = t;
    const list = [];
    for (const p of [...first, ...rest]) {
      const arrive = Math.max(cur, p.status === 'EN_CAMINO' ? p.eta : t);
      cur = arrive + 28 + 120 + p.logs * 25;          // maniobra + recepción + descarga
      list.push([p, cur]);
    }
    this._tq = { t, list };
    return list;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 1-3 · MRP: secuencia, compras, ofertas
  // ═══════════════════════════════════════════════════════════════════════
  /** Proyecta una secuencia de órdenes: hora de inicio y fin de cada una. */
  project(seq, supplies, extraBuy = true) {
    const w = this.w, t0 = w.t;
    const used = Object.fromEntries(SPECIES_IDS.map((s) => [s, 0]));
    const cursorSupply = Object.fromEntries(SPECIES_IDS.map((s) => [s, supplies[s].map((x) => x.slice())]));
    const newBuyReady = t0 + AVG_LEAD + UNLOAD + SAW + this.kilnTime() + MOVE;
    let cur = t0 + (w.line.slots.filter(Boolean).length * 0.5 * this.perUnit('silla'));   // lo que ya está en la línea
    const res = [];
    for (const po of seq) {
      const left = Math.max(0, po.qty - po.started);
      const boards = left * PRODUCTS[po.product].boards;
      // hora a la que estarán listas las tablas necesarias (consumiendo el suministro en orden)
      const perBoards = PRODUCTS[po.product].boards;
      let need = boards, ready = t0, short = 0, firstReady = null;
      const list = cursorSupply[po.species];
      while (need > 0 && list.length) {
        const [at, n] = list[0];
        const take = Math.min(n, need);
        need -= take; ready = Math.max(ready, at);
        if (firstReady === null && boards - need >= perBoards) firstReady = ready;
        if (take === n) list.shift(); else list[0][1] -= take;
      }
      if (need > 0) { short = need; ready = Math.max(ready, extraBuy ? newBuyReady : Infinity); }
      if (firstReady === null) firstReady = ready;
      used[po.species] += boards;
      // empieza cuando la línea está libre y hay madera para la primera unidad;
      // termina cuando ha hecho todas y ha llegado la última tabla
      const per = this.perUnit(po.product, po.route);
      const start = Math.max(cur, firstReady);
      const end = left ? Math.max(start + left * per, ready + per) : start;
      cur = left ? end : cur;
      const due = po.orderId ? w.eco.order(po.orderId)?.due ?? Infinity : Infinity;
      res.push({ id: po.id, product: po.product, species: po.species, orderId: po.orderId, qty: po.qty, left, start, end, due, ready, short, late: end > due, firstReady });
    }
    return res;
  }

  /** Secuencia recomendada (entrega más próxima, agrupando especie si no hay riesgo). */
  sequence(supplies) {
    const w = this.w, E = w.eco;
    const open = E.plan.filter((p) => ACTIVE(p) && p.started < p.qty);
    const running = open.filter((p) => p.started > 0);
    const rest = open.filter((p) => p.started === 0);
    const dueOf = (p) => (p.orderId ? E.order(p.orderId)?.due ?? Infinity : Infinity);
    const seq = running.slice();
    const pad = w.logistics.dryPad.species;
    while (rest.length) {
      const proj = this.project(seq, supplies);
      let cur = proj.length ? Math.max(...proj.map((x) => (x.left ? x.end : w.t))) : w.t;
      cur = Math.max(cur, w.t);
      // candidatas críticas: se retrasarían si esperan a otra orden
      const scored = rest.map((p) => {
        const per = this.perUnit(p.product, p.route);
        const slack = dueOf(p) - (cur + (p.qty - p.started) * per);
        const lastSpecies = seq.length ? seq[seq.length - 1].species : pad;
        return { p, slack, due: dueOf(p), same: p.species === lastSpecies };
      });
      const critical = scored.filter((s) => s.slack < 2 * 3600).sort((a, b) => a.due - b.due);
      let pick = critical[0];
      if (!pick) {
        // sin urgencias: misma especie que la anterior (menos cambios de pila) y luego por entrega
        pick = scored.sort((a, b) => (b.same - a.same) || (a.due - b.due))[0];
      }
      seq.push(pick.p);
      rest.splice(rest.indexOf(pick.p), 1);
    }
    return seq;
  }

  plan() {
    const w = this.w, E = w.eco, L = w.logistics;
    const supplies = Object.fromEntries(SPECIES_IDS.map((s) => [s, this.supply(s)]));

    // ── Secuencia del plan ──
    const seq = this.sequence(supplies);
    const curOpen = E.plan.filter((p) => ACTIVE(p) && p.started < p.qty);
    if (seq.length && seq.map((p) => p.id).join() !== curOpen.map((p) => p.id).join()) {
      const ids = new Set(seq.map((p) => p.id));
      const others = E.plan.filter((p) => !ids.has(p.id));
      const firstChanged = seq.find((p, i) => curOpen[i]?.id !== p.id);
      E.plan = [...seq, ...others];
      this.kpi.resequenced++;
      if (firstChanged && seq.indexOf(firstChanged) < 2) {
        const o = firstChanged.orderId ? E.order(firstChanged.orderId) : null;
        this.note('Producción', `adelanto ${firstChanged.id} (${firstChanged.qty} ${PRODUCTS[firstChanged.product].unit} de ${SPECIES[firstChanged.species].name.toLowerCase()}${o ? `, ${o.id} entrega en ${fmtDur(o.due - w.t)}` : ', stock'})`);
      }
    }
    this._tq = null;
    let proj = this.project(seq, supplies);

    // ── Compras justo a tiempo ──
    this.buy(supplies, proj);

    // ── Ofertas: capacidad + material + margen ──
    for (const o of E.orders.filter((x) => x.status === 'OFERTA')) this.decideOffer(o, seq, supplies);

    // ── Stock: si la línea va a quedarse sin trabajo en menos de 1 h, fabricar para stock ──
    const workLeft = proj.reduce((a, x) => a + x.left * this.perUnit(x.product), 0);
    if (w.settings.autoStock && workLeft < 3600 && w.t >= (this.nextStock || 0)) {
      this.nextStock = w.t + 900;
      const n = E.plan.length;
      E.autoStock();
      if (E.plan.length > n) this.note('Stock', `la línea se quedaba sin trabajo: lanzo ${E.plan[E.plan.length - 1].id} para stock mínimo`);
    }

    // proyección final para las apps
    this._tq = null;
    const supplies2 = Object.fromEntries(SPECIES_IDS.map((s) => [s, this.supply(s)]));
    proj = this.project(E.plan.filter((p) => ACTIVE(p) && p.started < p.qty), supplies2);
    const orderEta = {};
    for (const x of proj) if (x.orderId) orderEta[x.orderId] = Math.max(orderEta[x.orderId] || 0, x.end);
    for (const o of E.orders) if (o.status === 'LISTO' && !orderEta[o.id]) orderEta[o.id] = w.t;
    this.view = {
      at: w.t, proj, orderEta,
      supply: SPECIES_IDS.map((s) => {
        const need = L.boardsNeeded(s);
        const have = supplies2[s].reduce((a, x) => a + x[1], 0);
        const next = w.eco.purchases.filter((p) => p.species === s && p.status !== 'RECIBIDO').sort((a, b) => a.eta - b.eta)[0];
        const dryNow = supplies2[s].filter((x) => x[0] <= w.t + MOVE).reduce((a, x) => a + x[1], 0);
        return { species: s, need, have, dryNow, yard: L.yard[s], inTransit: E.inTransit(s), nextEta: next ? next.eta : null, nextId: next?.id || null, coverH: need ? Math.round((have / Math.max(1, need)) * 100) : null };
      }),
      workLeft,
      trucks: this.truckQueue().map(([p, un]) => ({ id: p.id, species: p.species, logs: p.logs, eta: p.eta, status: p.status, unloaded: un, dry: un + SAW + this.kilnTime() + MOVE })),
    };
  }

  buy(supplies, proj) {
    const w = this.w, E = w.eco, L = w.logistics, t = w.t;
    const reserve = 4000, YARD_MAX = 30;
    for (const s of SPECIES_IDS) {
      const rows = proj.filter((x) => x.species === s);
      const short = rows.reduce((a, x) => a + x.short, 0);
      const stock = L.yard[s] + E.inTransit(s);
      // colchón constante en el patio para las 4 especies (mantiene las pilas visibles y el aserradero abastecido)
      const baseCushion = s === 'pino' ? 16 : rows.length ? 8 : 6;
      const cushion = Math.max(0, baseCushion - stock);
      let logs = Math.max(Math.ceil(short / BOARDS_PER_LOG), cushion);
      // precio bajo: aprovechar para el pino
      const cheap = s === 'pino' && E.market[s] < 0.9 && stock < 26 && E.cash > 30000;
      if (cheap) logs = Math.max(logs, 26 - stock);
      logs = Math.min(logs, YARD_MAX - stock);                 // el patio no admite más
      if (logs <= 0) continue;
      let left = short, trucks = 0;
      while (logs > 0 && trucks < 2) {
        const n = Math.min(12, logs < 8 && trucks === 0 ? Math.max(logs, Math.min(8, YARD_MAX - stock)) : logs);
        if (E.cash - n * E.logPrice(s) - COSTS.logTransport < reserve && !left) break;
        const r = E.buyLogs(s, n, 'Modo automático', [15, 20]);
        if (!r.ok) break;
        const p = E.purchase(r.id);
        this._tq = null;
        const ready = this.truckQueue().find(([x]) => x === p)?.[1] ?? p.eta;
        const why = left > 0 ? `faltan ${left} tablas para el plan` : cheap ? `precio bajo (${Math.round((E.market[s] - 1) * 100)} %)` : 'reponer el colchón del patio';
        this.note('Compras', `pido ${n} troncos de ${SPECIES[s].name.toLowerCase()} (${r.id}): llegan en ${fmtDur(p.eta - t)}, descargados ≈ ${fmtDur(ready - t)}, secos en la línea ≈ ${fmtDur(ready - t + SAW + this.kilnTime() + MOVE)} · ${why}`);
        this.kpi.bought++;
        logs -= n; left = Math.max(0, left - n * BOARDS_PER_LOG); trucks++;
      }
    }
  }

  decideOffer(o, seq, supplies) {
    const w = this.w, E = w.eco, t = w.t;
    // ¿hay stock libre suficiente?
    let free = 0;
    for (const p of Object.values(w.logistics.slots)) if (p && !p.orderId && p.product === o.product && p.species === o.species && p.tone === o.tone) free += p.units;
    const fake = { id: '__oferta', product: o.product, species: o.species, tone: o.tone, qty: Math.max(0, o.qty - free), started: 0, orderId: null, route: PRODUCTS[o.product].route };
    // insertar por fecha de entrega y proyectar
    const due = o.due;
    const dueOf = (p) => (p.orderId ? E.order(p.orderId)?.due ?? Infinity : Infinity);
    const before = this.project(seq, supplies);
    const i = seq.findIndex((p) => p.started === 0 && dueOf(p) > due);
    const seq2 = i < 0 ? [...seq, fake] : [...seq.slice(0, i), fake, ...seq.slice(i)];
    const after = this.project(seq2, supplies);
    const mine = after.find((x) => x.id === '__oferta');
    const eta = fake.qty ? mine.end : t;
    const broken = after.filter((x) => x.id !== '__oferta' && x.late && !before.find((y) => y.id === x.id)?.late);
    // margen: venta − madera − coste de planta del tiempo de línea
    const per = this.perUnit(o.product);
    const wood = (fake.qty * PRODUCTS[o.product].boards / BOARDS_PER_LOG) * E.logPrice(o.species);
    const margin = o.qty * o.unitPrice - wood - (fake.qty * per / 3600) * PLANT_COST_H;
    const onTime = eta <= due - 1800;
    if (onTime && !broken.length && margin > 0) {
      E.acceptOrder(o.id, 'Modo automático');
      this.kpi.accepted++;
      this.note('Pedidos', `acepto ${o.id} (${o.client}): listo ≈ ${fmtDur(eta - t)} para entregar en ${fmtDur(due - t)}${free ? ` · ${Math.min(free, o.qty)} uds desde stock` : ''} · margen ≈ ${fmtEur(margin)}`);
    } else {
      E.rejectOrder(o.id, 'Modo automático');
      this.kpi.rejected++;
      const why = !onTime ? `no llegaría a tiempo (listo ≈ ${fmtDur(eta - t)}, entrega en ${fmtDur(due - t)})` : broken.length ? `retrasaría ${broken.map((x) => x.orderId || x.id).join(', ')}` : `margen negativo (${fmtEur(margin)})`;
      this.note('Pedidos', `rechazo ${o.id} (${o.client}): ${why}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4 · Máquinas: velocidad de robots y takt según el cuello de botella
  // ═══════════════════════════════════════════════════════════════════════
  tuneMachines() {
    const w = this.w, T = w.twin;
    const workLeft = this.view?.workLeft ?? 0;
    const busy = workLeft > 1.5 * 3600;
    const tr = w.line.transferEstimate();
    // takt objetivo fijo según la carga (sin oscilar): con carga 50 s, sin carga 60 s (ritmo económico)
    const pace = busy ? 50 : 60;
    if (pace !== w.settings.pace) {
      w.settings.pace = pace;
      this.note('Máquinas', `takt de la línea a ${pace} s (${busy ? `carga pendiente de ${fmtDur(workLeft)}` : 'poca carga: ritmo económico'})`);
    }
    // cada brazo a la velocidad mínima que mantiene su celda dentro del takt (menos calor y
    // desgaste), con margen; los calientes o desgastados, más despacio
    const target = 0.92 * (pace - tr);
    const ev = T.evaluate();
    const changes = [];
    for (const r of Object.values(T.robots)) {
      if (r.status !== 'RUN') continue;
      const e = ev.robots[r.id];
      const W1 = e?.work ? e.work / slowdown(e.v || r.speed) : 0;      // trabajo a velocidad 1
      let v;
      if (!W1) v = 0.9;
      else {
        const X = target / W1;                                         // slowdown admisible
        v = X <= 0.36 ? 1.15 : clamp(0.65 / (X - 0.35), 0.8, 1.15);
      }
      if (r.temp > T_ALARM - 10 || r.wear > 0.75) v = Math.min(v, 0.9);
      v = Math.round(v * 20) / 20;
      if (Math.abs(v - r.speed) >= 0.1 || (v < r.speed && (r.temp > T_ALARM - 10))) {
        changes.push(`${r.id} ${Math.round(r.speed * 100)}→${Math.round(v * 100)} %${r.temp > T_ALARM - 10 ? ' (caliente)' : r.wear > 0.75 ? ' (desgaste)' : ''}`);
        r.speed = v;
      }
    }
    if (changes.length) {
      this.kpi.speedChanges += changes.length;
      for (const c of ROBOT_CELLS) w.robotsChanged(c);
      this.note('Máquinas', `velocidades: ${changes.join(' · ')}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5 · Logística: salida anticipada del camión
  // ═══════════════════════════════════════════════════════════════════════
  logistics() {
    const w = this.w, L = w.logistics, E = w.eco, Tk = L.truck;
    if (Tk.state !== 'DOCKED' || !Tk.pallets.length || Tk.taskOpen) return;
    if (L.truckLoading()) return;
    const onTruck = new Set(Tk.pallets.map((p) => p.orderId));
    const pending = new Set(L.shippable().map(([, p]) => p.orderId));
    const urgent = [...onTruck].map((id) => E.order(id)).filter((o) => o && o.due - w.t < 90 * 60 && !pending.has(o.id));
    if (urgent.length) {
      L.dispatchTruck('Modo automático');
      this.kpi.early++;
      this.note('Logística', `salida anticipada del camión (${Tk.pallets.length} palés) para llegar a tiempo: ${urgent.map((o) => o.id).join(', ')}`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 6 · Gemelo: las decisiones de turno se aprueban solas
  // ═══════════════════════════════════════════════════════════════════════
  twin() {
    const T = this.w.twin;
    if (T.recommendation?.status === 'PENDIENTE') {
      const n = T.recommendation.items.length;
      T.approve('Modo automático');
      this.note('Máquinas', `apruebo la decisión de turno del gemelo (${n} acción${n > 1 ? 'es' : ''})`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 7 · Plantilla: cubrir puestos y equilibrar turnos
  // ═══════════════════════════════════════════════════════════════════════
  coordinateStaff() {
    const w = this.w, S = w.staff;
    const pres = S.presentUsers();
    for (const p of POSTS) {
      if (pres.some((u) => u.role === p.role && p.zones.includes(u.zone))) continue;
      // alguien de esa función en turno pero en otra zona → a su puesto
      const u = pres.find((x) => x.role === p.role && !p.zones.includes(x.zone));
      if (u) {
        S.updateWorker(u.id, { zone: p.zones[0] });
        this.kpi.moves++;
        this.note('Plantilla', `${u.name} pasa a ${ZONES[p.zones[0]]?.short || p.zones[0]}: el puesto «${p.name}» estaba sin cubrir`);
      }
    }
    // equilibrio entre turnos: si una función tiene 2+ personas en un turno y 0 en otro
    for (const role of Object.keys(ROLES)) {
      if (role === 'gerente' || role === 'comercial') continue;
      const users = S.users.filter((u) => u.active && u.role === role);
      if (users.length < 2) continue;
      for (const sh of ['M', 'T', 'N']) {
        if (users.some((u) => u.shift === sh)) continue;
        // de un turno con 2+ de esa función, alguien que no esté trabajando ahora mismo
        const mover = users.find((u) => ['M', 'T', 'N'].includes(u.shift) && users.filter((x) => x.shift === u.shift).length >= 2 && !S.present(u));
        if (!mover) continue;
        const from = mover.shift;
        S.updateWorker(mover.id, { shift: sh });
        this.kpi.moves++;
        this.note('Plantilla', `${mover.name} pasa al turno de ${SHIFTS[sh].name.toLowerCase()}: no había ningún ${ROLES[role].name.toLowerCase()} y en ${SHIFTS[from].name.toLowerCase()} había ${users.filter((u) => u.shift === from).length + 1}`);
        break;
      }
    }
    // avisos de personal (una vez por turno)
    if (!w.settings.autoCrew) {
      const key = `${Math.floor(w.t / 28800)}`;
      for (const p of POSTS) {
        if (S.posts[p.id]?.staffed || this.warned[`${key}${p.id}`]) continue;
        this.warned[`${key}${p.id}`] = true;
        this.note('Plantilla', `no hay ${ROLES[p.role].name.toLowerCase()} en este turno: «${p.name}» parado (da de alta a alguien o activa el personal simulado)`, 'warn');
      }
    }
  }

  snapshot() {
    return { on: this.on, decisions: this.decisions.slice(0, 60), kpi: this.kpi, view: this.view };
  }
}
