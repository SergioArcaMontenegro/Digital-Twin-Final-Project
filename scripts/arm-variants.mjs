// Genera shared/armVariants.json: para cada celda, producto y combinación de brazos
// activos, la forma de repartir y ordenar las piezas que deja el ciclo más corto sin
// que los brazos se toquen (ver armSchedule en shared/timeline.js).
import { writeFileSync } from 'node:fs';
import { armSchedule } from '../shared/timeline.js';
import { robotsOfCell } from '../shared/zones.js';
import { PRODUCTS } from '../shared/config.js';

const out = {};
for (const cell of ['CNC', 'LIJ', 'ENS', 'BAR']) {
  const n = robotsOfCell(cell).length;
  for (const product of Object.keys(PRODUCTS)) {
    const W = PRODUCTS[product].work[cell];
    if (!W) continue;
    for (let m = 1; m < (1 << n); m++) {
      const idx = [...Array(n).keys()].filter((i) => m & (1 << i));
      if (idx.length < 2) continue;
      const active = idx.map((i) => ({ index: i, share: 1 / idx.length }));
      const times = Object.fromEntries(idx.map((i) => [i, Math.round(W / idx.length * 2) / 2]));
      let best = null;
      for (const near of [false, true]) for (let rev = 0; rev < (1 << n); rev++) {
        if (rev & ~m) continue;
        const c = armSchedule(cell, product, active, times, { near, rev }).cycle;
        if (!best || c < best.c - 0.05) best = { c, near, rev };
      }
      const def = armSchedule(cell, product, active, times, null).cycle;
      const key = `${cell}|${product}|${idx.join('+')}`;
      if (best.c < def - 0.05) out[key] = { near: best.near, rev: best.rev };
      console.log(key.padEnd(24), 'nominal', (W / idx.length).toFixed(0), 's · por defecto', def.toFixed(1), '→ mejor', best.c.toFixed(1), best.near ? 'cercano' : 'equilibrado', `inv ${best.rev}`);
    }
  }
}
writeFileSync(new URL('../shared/armVariants.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
