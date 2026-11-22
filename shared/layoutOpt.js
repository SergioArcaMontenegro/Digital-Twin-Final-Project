// Layout optimizer: simulated annealing over the movable zones, scored with the real
// AGV routes (A* on the plant grid) and the conveyor transfer of each candidate layout.
import { buildPlant, normalizePlacements } from './layout.js';
import { ZONES, ZONE_IDS } from './zones.js';

export const FLOWS = [
  { from: 'ASE.pad', to: 'KILN.in', trips: 1.2, name: 'Pila verde → secadero' },
  { from: 'KILN.out', to: 'CEP.pad', trips: 1.2, name: 'Pila seca → cepilladora' },
  { from: 'KILN.out', to: 'SEC.in', trips: 0.3, name: 'Secadero → almacén de secos' },
  { from: 'SEC.in', to: 'CEP.pad', trips: 0.3, name: 'Almacén de secos → cepilladora' },
  { from: 'PAL.pallet', to: 'ALM.rack_0_3', trips: 3, name: 'Palé → almacén' },
  { from: 'ALM.rack_1_3', to: 'DOCK.load', trips: 3, name: 'Almacén → camión' },
];
const AGV_SPEED = 1.2;
const CYCLES_PER_HOUR = 60;

function pathLength(plant, a, b) {
  const A = plant.ports[a], B = plant.ports[b];
  if (!A || !B) return null;
  const r = plant.nav.findPath(A.ax ?? A.x, A.az ?? A.z, B.ax ?? B.x, B.az ?? B.z);
  if (!r) return null;
  let s = 0;
  for (let i = 1; i < r.length; i++) s += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]);
  return s;
}

/** Score of a layout (lower is better): AGV minutes per hour plus conveyor transfer minutes per hour. */
export function scoreLayout(placements) {
  const plant = buildPlant(placements);
  if (!plant.valid) return null;
  const flows = [];
  for (const f of FLOWS) {
    const m = pathLength(plant, f.from, f.to);
    if (m === null) return null;
    flows.push({ name: f.name, m: +m.toFixed(1), trips: f.trips });
  }
  const agvMin = flows.reduce((a, f) => a + (f.trips * 2 * f.m) / AGV_SPEED / 60, 0);
  let gap = 0;
  for (let i = 1; i < plant.stations.length; i++) gap = Math.max(gap, plant.stations[i].s - plant.stations[i - 1].s);
  const transfer = gap / 1.6 + 1.2;
  const lineMin = (transfer * CYCLES_PER_HOUR) / 60;
  return { score: +(agvMin + lineMin).toFixed(3), agvMin: +agvMin.toFixed(2), lineMin: +lineMin.toFixed(2), transfer: +transfer.toFixed(1), conveyor: +plant.conveyor.length.toFixed(1), flows };
}

function mulberry(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const DIRS = (dx, dz) => [dx ? `${Math.abs(dx)} m a la ${dx > 0 ? 'derecha' : 'izquierda'}` : '', dz ? `${Math.abs(dz)} m hacia ${dz > 0 ? 'abajo' : 'arriba'}` : ''].filter(Boolean).join(' y ');

/** Plain-language list of the changes from `base` to `next`. */
export function describeMoves(base, next) {
  const out = [];
  for (const id of ZONE_IDS) {
    const a = base[id], b = next[id];
    if (!a || !b || (a.x === b.x && a.z === b.z && a.rot === b.rot)) continue;
    const parts = [DIRS(Math.round(b.x - a.x), Math.round(b.z - a.z))];
    if (a.rot !== b.rot) parts.push(`girado ${((b.rot - a.rot + 4) % 4) * 90}°`);
    out.push({ zone: id, name: ZONES[id].short, text: `${ZONES[id].short}: ${parts.filter(Boolean).join(', ')}` });
  }
  return out;
}

/** Generator: yields progress 0–1 and returns the three best distinct layouts better than `base`. */
export function* optimizeLayout(baseIn, { iterations = 600, seed = 20261122 } = {}) {
  const rng = mulberry(seed);
  const base = normalizePlacements(baseIn);
  const baseS = scoreLayout(base);
  if (!baseS) return { base: null, items: [], error: 'La distribución actual no es válida' };
  const movable = ZONE_IDS.filter((z) => ZONES[z].movable);
  let cur = base, curS = baseS, T = baseS.score * 0.05;
  const pool = [];
  let tried = 0, valid = 0;
  for (let i = 0; i < iterations; i++) {
    const cand = JSON.parse(JSON.stringify(cur));
    const n = rng() < 0.3 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const z = movable[Math.floor(rng() * movable.length)];
      if (rng() < 0.2) cand[z].rot = (cand[z].rot + (rng() < 0.5 ? 1 : 3)) % 4;
      else { cand[z].x += Math.round((rng() - 0.5) * 14); cand[z].z += Math.round((rng() - 0.5) * 10); }
    }
    tried++;
    const s = scoreLayout(cand);
    if (s) {
      valid++;
      if (s.score < curS.score || rng() < Math.exp((curS.score - s.score) / Math.max(1e-6, T))) { cur = cand; curS = s; }
      if (s.score < baseS.score - 0.05) pool.push({ placements: cand, ...s });
    }
    T *= 0.993;
    if (i % 10 === 0) yield i / iterations;
  }
  pool.sort((a, b) => a.score - b.score);
  const simplify = (c) => {
    let best = c;
    for (const z of movable) {
      const p = best.placements;
      if (p[z].x === base[z].x && p[z].z === base[z].z && p[z].rot === base[z].rot) continue;
      const trial = { ...JSON.parse(JSON.stringify(p)), [z]: { ...base[z] } };
      const s = scoreLayout(trial);
      if (s && s.score <= best.score + 0.02) best = { placements: trial, ...s };
    }
    return best;
  };
  const items = [];
  for (const raw of pool.slice(0, 40)) {
    const c = simplify(raw);
    yield 1;
    const moves = describeMoves(base, c.placements);
    const key = moves.map((m) => m.zone).sort().join(',');
    if (!moves.length || items.some((x) => x.key === key || Math.abs(x.score - c.score) < 0.08)) continue;
    items.push({ ...c, key, moves });
    if (items.length === 3) break;
  }
  return {
    base: baseS, tried, valid,
    items: items.map(({ placements, moves, score, agvMin, lineMin, transfer, conveyor, flows }) => ({
      placements, moves, score, agvMin, lineMin, transfer, conveyor, flows,
      gain: { agvMin: +(baseS.agvMin - agvMin).toFixed(2), lineMin: +(baseS.lineMin - lineMin).toFixed(2), pct: +((100 * (baseS.score - score)) / baseS.score).toFixed(1),
        dryM: +(baseS.flows[1].m - flows[1].m).toFixed(1) },
    })),
  };
}
