// ─────────────────────────────────────────────────────────────────────────────
// Trayectorias de los brazos de cada celda según el producto que hay en la bandeja.
//
// Todo en coordenadas LOCALES de la zona (la bandeja está en el origen de la celda), por
// lo que es válido aunque la celda se mueva o gire en el modo edición.
//
// La misma función la usan el servidor y el visor: el robot se mueve por estos puntos y
// la pieza cambia de forma con los mismos tiempos (se corta, se lija, se monta…).
//
// Reparto: con `active` = brazos en marcha y su parte de la carga, cada brazo hace su
// lote de piezas. Cronograma de cada brazo con N puntos y tiempo T: N+1 tramos iguales
// (el último vuelve a reposo); en cada tramo el 62 % es movimiento y el resto, trabajo.
// ─────────────────────────────────────────────────────────────────────────────
import { PARTS, BLANK, DIMS, halfExtents, topOf } from './products.js';
import { PIECE_Y, BAR_BEAM_Y, robotsOfCell, SIDE_RACK } from './zones.js';
import { solveWorld, armPoints, armRadii, lerpJoints } from './ik.js';

const DOWN = -Math.PI / 2;
export const MOVE_FRAC = 0.62;
const VIA = 0.16;
// Reposo: brazo recogido sobre su pedestal, fuera del espacio de trabajo de los vecinos
let HOME_Y = 1.8, HOME_IN = 0.45;
export function _setHome(y, i) { HOME_Y = y; HOME_IN = i; }

const robotFrame = (r) => ({ model: r.model, pos: r.local, yaw: r.yaw, inverted: r.inverted });

export function homePoint(r) {
  const [x, , z] = r.local;
  if (r.inverted) return { p: [x, BAR_BEAM_Y - 1.5, z - r.side * 0.6], g: DOWN, kind: 'home' };
  return { p: [x, HOME_Y, z - r.side * HOME_IN], g: DOWN, kind: 'home' };
}

const cache = new Map();

// Variante de reparto por celda/producto/brazos activos que minimiza las esperas entre
// brazos (tabla generada con scripts/arm-variants.mjs). near: cada pieza al brazo más
// cercano; rev: máscara de brazos que recorren sus piezas en orden inverso.
import ARM_VARIANTS from './armVariants.json' with { type: 'json' };
export function planVariant(cellId, product, active) {
  return ARM_VARIANTS[`${cellId}|${product}|${active.map((a) => a.index).sort().join('+')}`] || null;
}

/**
 * Plan de una celda para un producto y un reparto.
 * @param {string} cellId
 * @param {string} product
 * @param {{index:number, share:number}[]} active  brazos activos (share normalizado)
 */
export function cellPlan(cellId, product, active, variant = planVariant(cellId, product, active)) {
  const { near = false, rev = 0 } = variant || {};
  const key = `${cellId}|${product}|${active.map((a) => `${a.index}:${a.share.toFixed(3)}`).join(',')}|${near ? 1 : 0}${rev}`;
  if (cache.has(key)) return cache.get(key);
  if (cache.size > 400) cache.clear();

  const robots = robotsOfCell(cellId);
  const parts = PARTS[product] || [];
  const byRobot = {};
  const partRobot = parts.map(() => -1);
  const partWp = parts.map(() => ({}));
  for (const a of active) byRobot[a.index] = [];
  const n = active.length;

  // Reparto de piezas: cada pieza va al brazo activo más cercano, compensando la carga
  // según la parte que tiene asignada cada brazo (así en monobrazo uno solo lo hace todo).
  const assign = () => {
    const load = active.map(() => 0);
    return parts.map((pt) => {
      let best = 0, bv = Infinity;
      active.forEach((a, k) => {
        const r = robots[a.index];
        const d = Math.hypot(pt.lay.p[0] - r.local[0], pt.lay.p[2] - r.local[2]);
        const v = near ? d : d + 0.9 * (load[k] + 1) / Math.max(a.share, 1e-6) / Math.max(1, parts.length / n);
        if (v < bv) { bv = v; best = k; }
      });
      load[best]++;
      return active[best].index;
    });
  };

  const add = (ri, wp) => { byRobot[ri].push(wp); return byRobot[ri].length - 1; };
  // recorre las piezas brazo a brazo; `rev` invierte el orden de las de algunos brazos
  const forParts = (who, fn) => {
    for (const a of active) {
      const js = parts.map((_, j) => j).filter((j) => who[j] === a.index);
      if (rev & (1 << a.index)) js.reverse();
      for (const j of js) fn(parts[j], j, a.index);
    }
  };
  const y0 = PIECE_Y;

  if (cellId === 'CNC' && BLANK[product]) {
    const who = assign();
    const topY = y0 + BLANK[product].size[1] - 0.008;
    forParts(who, (pt, j, ri) => {
      partRobot[j] = ri;
      const [hx, , hz] = halfExtents(pt.size, pt.lay.r);
      const [cx, , cz] = pt.lay.p;
      const corners = [[cx - hx, cz - hz], [cx + hx, cz - hz], [cx + hx, cz + hz], [cx - hx, cz + hz]];
      corners.forEach(([x, z], k) => { partWp[j].cut = add(ri, { p: [x, topY, z], g: DOWN, kind: k ? 'mill' : 'plunge', part: j }); });
    });
  }

  if (cellId === 'LIJ') {
    const who = assign();
    forParts(who, (pt, j, ri) => {
      partRobot[j] = ri;
      const [hx, , hz] = halfExtents(pt.size, pt.lay.r);
      const [cx, , cz] = pt.lay.p;
      const top = y0 + topOf(pt, 'lay') + 0.005;
      const along = hx >= hz;
      const e = Math.max(0.02, (along ? hx : hz) - 0.05);
      const a = along ? [cx - e, cz] : [cx, cz - e];
      const b = along ? [cx + e, cz] : [cx, cz + e];
      add(ri, { p: [a[0], top, a[1]], g: DOWN, kind: 'sand', part: j });
      partWp[j].sand = add(ri, { p: [b[0], top, b[1]], g: DOWN, kind: 'sand', part: j });
    });
  }

  if (cellId === 'ENS' && product !== 'tablon') {
    const who = assign();
    forParts(who, (pt, j, ri) => {
      partRobot[j] = ri;
      const lay = [pt.lay.p[0], y0 + topOf(pt, 'lay'), pt.lay.p[2]];
      const asm = [pt.asm.p[0], y0 + topOf(pt, 'asm'), pt.asm.p[2]];
      add(ri, { p: [lay[0], lay[1] + VIA, lay[2]], g: DOWN, kind: 'via' });
      partWp[j].pick = add(ri, { p: lay, g: DOWN, kind: 'pick', part: j });
      add(ri, { p: [lay[0], lay[1] + VIA + 0.1, lay[2]], g: DOWN, kind: 'carry', part: j });
      add(ri, { p: [asm[0], asm[1] + VIA, asm[2]], g: DOWN, kind: 'carry', part: j });
      partWp[j].place = add(ri, { p: asm, g: DOWN, kind: 'place', part: j });
      add(ri, { p: [asm[0], asm[1] + 0.02, asm[2]], g: DOWN, kind: 'screw', part: j });
    });
  }

  if (cellId === 'BAR') {
    const [dx, dy, dz] = DIMS[product];
    for (const a of active) {
      const r = robots[a.index];
      const s = r.side;
      const hx = Math.min(dx / 2 + 0.2, 0.95);
      const yTop = y0 + dy + 0.35;
      const zf = s * (dz / 2 + 0.3);
      const ri = a.index;
      add(ri, { p: [-hx, yTop, s * 0.1], g: DOWN, kind: 'spray' });
      add(ri, { p: [hx, yTop, s * 0.1], g: DOWN, kind: 'spray' });
      for (const fy of dy > 0.3 ? [0.75, 0.3] : [0.5]) {
        add(ri, { p: [hx, y0 + Math.max(0.12, dy * fy), zf], g: 0, kind: 'spray' });
        add(ri, { p: [-hx, y0 + Math.max(0.12, dy * fy), zf], g: 0, kind: 'spray' });
      }
    }
  }

  // Configuración articular de cada punto (IK en el marco local de la celda)
  for (const a of active) {
    const r = robots[a.index];
    const F = robotFrame(r);
    for (const wp of byRobot[a.index]) wp.q = solveWorld(F, wp);
  }
  const home = {};
  for (const r of robots) { const h = homePoint(r); h.q = solveWorld(robotFrame(r), h); home[r.index] = h; }

  const plan = { byRobot, home, partRobot, partWp, parts };
  cache.set(key, plan);
  return plan;
}

/** Tiempos (inicio, llegada, fin de trabajo) del punto i de una lista de n puntos en T s. */
export function wpTimes(n, T, i) {
  const seg = T / (n + 1);
  return { t0: i * seg, tm: i * seg + MOVE_FRAC * seg, t1: (i + 1) * seg };
}

/**
 * Pose del brazo en el instante u del ciclo: devuelve { from, to, k (0..1 de movimiento),
 * dwelling, wp } para que el visor interpole las articulaciones y active la herramienta.
 */
export function poseAt(wps, home, T, u) {
  const n = wps.length;
  if (!n || T <= 0 || u >= T) return { from: home, to: home, k: 1, dwelling: false, wp: null };
  const seg = T / (n + 1);
  const i = Math.min(n, Math.floor(u / seg));
  const f = (u - i * seg) / seg;
  const from = i === 0 ? home : wps[i - 1];
  const to = i >= n ? home : wps[i];
  const m = Math.min(1, f / MOVE_FRAC);
  return { from, to, k: m * m * (3 - 2 * m), dwelling: f >= MOVE_FRAC, wp: i < n ? to : null, index: i };
}

/**
 * Estado de cada pieza en el instante u (para dibujarla):
 *   CNC: cortada o no · LIJ: lijada o no · ENS: 'lay' | 'carried' | 'asm'
 * `times[ri]` = tiempo de trabajo del brazo ri en este ciclo.
 */
export function partStates(cellId, plan, times, u0, sched = null) {
  return plan.parts.map((_, j) => {
    const ri = plan.partRobot[j];
    if (ri < 0 || !plan.byRobot[ri]) return null;
    const u = sched ? armClock(sched, ri, u0) : u0;
    const n = plan.byRobot[ri].length, T = times[ri] || 0;
    const w = plan.partWp[j];
    const done = (wi) => wi !== undefined && u >= wpTimes(n, T, wi).t1;
    if (cellId === 'CNC') return done(w.cut) ? 'cut' : 'blank';
    if (cellId === 'LIJ') return done(w.sand) ? 'sanded' : 'planed';
    if (cellId === 'ENS') {
      if (done(w.place)) return 'asm';
      if (w.pick !== undefined && u >= wpTimes(n, T, w.pick).tm + (wpTimes(n, T, w.pick).t1 - wpTimes(n, T, w.pick).tm) * 0.8) {
        const a = wpTimes(n, T, w.pick).t1, b = wpTimes(n, T, w.place).t1;
        return { carried: ri, k: Math.max(0, Math.min(1, (u - a) / Math.max(1e-3, b - a))) };
      }
      return 'lay';
    }
    return null;
  });
}

export { SIDE_RACK };

// ─────────────────────────────────────────────────────────────────────────────
// Enclavamiento entre brazos de la misma celda
//
// Cuando dos brazos trabajan la misma pieza, sus trayectorias pueden cruzarse. Se simula
// el ciclo a pasos cortos: cada brazo avanza por su programa salvo que su siguiente pose
// toque a otro brazo; entonces espera quieto (como haría el PLC con una zona compartida).
// El resultado es un reloj por brazo (tiempo de programa en función del tiempo real) y la
// duración real del ciclo, que la simulación usa para la producción.
// ─────────────────────────────────────────────────────────────────────────────
const CLEAR = 0.1;    // holgura mínima entre superficies (m), cubre el muestreo
const schedCache = new Map();

function segDist(p1, q1, p2, q2) {
  const d1 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]];
  const d2 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]];
  const r = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2);
  const den = a * e - b * b;
  let sv = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
  let t = e > 1e-9 ? (b * sv + f) / e : 0;
  if (t < 0) { t = 0; sv = a > 1e-9 ? Math.min(1, Math.max(0, -c / a)) : 0; }
  else if (t > 1) { t = 1; sv = a > 1e-9 ? Math.min(1, Math.max(0, (b - c) / a)) : 0; }
  return Math.hypot(r[0] + d1[0] * sv - d2[0] * t, r[1] + d1[1] * sv - d2[1] * t, r[2] + d1[2] * sv - d2[2] * t);
}

/** ¿Se tocan dos brazos (puntos de armPoints + radios)? */
export function armsTouch(P, RP, Q, RQ, clear = CLEAR) {
  // descarte rápido por cajas envolventes
  const m = 0.55 + clear;
  for (let ax = 0; ax < 3; ax++) {
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (let i = 1; i < 5; i++) { const v = P[i][ax]; if (v < p0) p0 = v; if (v > p1) p1 = v; const w = Q[i][ax]; if (w < q0) q0 = w; if (w > q1) q1 = w; }
    if (p0 - m > q1 || q0 - m > p1) return false;
  }
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
    if (segDist(P[a], P[a + 1], Q[b], Q[b + 1]) < RP[a] + RQ[b] + clear) return true;
  }
  return false;
}

/**
 * Calendario con enclavamiento para una celda (reserva por tramos).
 * Los brazos se planifican por orden de prioridad (más trabajo primero). Cada tramo del
 * programa (ir al punto + trabajar) solo empieza si durante todo el tramo el brazo no toca
 * a los ya planificados; mientras, espera quieto en su punto anterior. Si ese punto de
 * espera va a ser invadido, retrasa también el tramo anterior (espera más atrás).
 * @returns {{ du:number, clocks:Record<number, Float32Array>, cycle:number, forced:number }}
 */
export function armSchedule(cellId, product, active, times, variant = planVariant(cellId, product, active)) {
  const key = `${cellId}|${product}|${active.map((a) => `${a.index}:${a.share.toFixed(3)}:${(times[a.index] || 0).toFixed(1)}`).join(',')}|${variant?.near ? 1 : 0}${variant?.rev || 0}`;
  if (schedCache.has(key)) return schedCache.get(key);
  if (schedCache.size > 600) schedCache.clear();
  const robots = robotsOfCell(cellId);
  const plan = cellPlan(cellId, product, active, variant);
  const T = {}; let base = 0;
  for (const r of robots) { T[r.index] = times[r.index] || 0; base = Math.max(base, T[r.index]); }
  const frames = robots.map((r) => ({ model: r.model, pos: r.local, yaw: r.yaw, inverted: r.inverted }));
  const radii = robots.map((r) => armRadii(r.model));
  const du = Math.max(0.15, base / 320);
  const progPose = (r, c) => {
    const st = poseAt(plan.byRobot[r.index] || [], plan.home[r.index], T[r.index], c);
    return armPoints(frames[r.index], lerpJoints(st.from.q, st.to.q, st.k, new Array(6)));
  };
  // reloj de un brazo ya planificado: tiempo de programa en el instante real u
  const clockOf = (S, d, n, Tr, u) => {
    for (let k = 0; k <= n; k++) {
      const st = S[k], prevEnd = k ? S[k - 1] + d : 0;
      if (u < st) return u < prevEnd ? (k - 1) * d + (u - S[k - 1]) : k * d;
      if (u < st + d) return k * d + (u - st);
    }
    return Tr;
  };
  const planned = [];   // { r, S, d, n, poses[] }
  const plannedPose = (pl, u) => {
    const i = Math.round(u / du);
    let P = pl.poses[i];
    if (!P) { P = progPose(pl.r, clockOf(pl.S, pl.d, pl.n, T[pl.r.index], i * du)); pl.poses[i] = P; }
    return P;
  };
  // poses del propio programa en la rejilla de tiempo (se reutilizan en cada intento)
  const own = new Map();
  const ownPose = (r, c) => { const k = `${r.index}|${Math.round(c / du * 4)}`; let P = own.get(k); if (!P) { P = progPose(r, c); own.set(k, P); } return P; };
  const freeAt = (r, P, u) => planned.every((pl) => !armsTouch(P, radii[r.index], plannedPose(pl, u), radii[pl.r.index]));
  const homeAll = robots.map((r) => progPose(r, 0));
  let forced = 0;
  const order = robots.filter((r) => T[r.index] > 0).sort((a, b) => T[b.index] - T[a.index] || a.index - b.index);
  const horizon = () => Math.max(base, ...planned.map((pl) => pl.S[pl.n] + pl.d)) + base + 30;
  for (const r of order) {
    const n = (plan.byRobot[r.index] || []).length, d = T[r.index] / (n + 1);
    const S = new Array(n + 1).fill(0), earliest = new Array(n + 1).fill(0);
    let k = 0, guard = 0;
    while (k <= n && guard++ < 20000) {
      const prevEnd = k ? S[k - 1] + d : 0;
      let tau = Math.ceil(Math.max(earliest[k], prevEnd) / du - 1e-9) * du, ok = false, backtrack = false;
      const wait = k ? ownPose(r, k * d) : homeAll[r.index];
      for (; tau < horizon(); tau += du) {
        // 1) ¿sigue libre el punto de espera hasta tau?
        let invaded = -1;
        for (let u = prevEnd; u <= tau; u += du) if (!freeAt(r, wait, u)) { invaded = u; break; }
        if (invaded >= 0) { if (k > 0) { backtrack = true; earliest[k - 1] = S[k - 1] + du * 2; } else { forced++; ok = true; } break; }
        // 2) ¿el tramo completo está libre?
        let clash = false;
        for (let x = 0; x <= d + 1e-9; x += du) if (!freeAt(r, ownPose(r, k * d + Math.min(x, d)), tau + x)) { clash = true; break; }
        if (!clash) { ok = true; break; }
      }
      if (backtrack) { k--; continue; }
      if (!ok) { forced++; tau = Math.max(earliest[k], prevEnd); }
      S[k] = tau; k++;
    }
    planned.push({ r, S, d, n, poses: [] });
  }
  const end = Math.max(base, ...planned.map((pl) => pl.S[pl.n] + pl.d));
  const clocks = {};
  for (const pl of planned) {
    const a = new Float32Array(Math.ceil(end / du) + 2);
    for (let i = 0; i < a.length; i++) a[i] = Math.min(T[pl.r.index], clockOf(pl.S, pl.d, pl.n, T[pl.r.index], i * du));
    clocks[pl.r.index] = a;
  }
  // fin real de cada brazo (con sus esperas): hasta ahí está en ciclo y con los motores en carga
  const ends = Object.fromEntries(planned.map((pl) => [pl.r.index, pl.S[pl.n] + pl.d]));
  const out = { du, clocks, cycle: end, ends, forced };
  schedCache.set(key, out);
  return out;
}

/** Tiempo de programa del brazo `index` en el instante real `u` del ciclo. */
export function armClock(sched, index, u) {
  const a = sched?.clocks?.[index];
  if (!a) return u;
  const x = u / sched.du;
  if (x >= a.length - 1) return a[a.length - 1] + (x - (a.length - 1)) * sched.du;
  if (x <= 0) return 0;
  const i = Math.floor(x), f = x - i;
  return a[i] + (a[i + 1] - a[i]) * f;
}
