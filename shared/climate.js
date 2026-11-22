// Climate around the plant and wood equilibrium moisture content (EMC).
// EMC: Hailwood-Horrobin fit by Simpson (1973), USDA Wood Handbook, eq. 13-1.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Equilibrium moisture content of wood (% dry basis) for air at tC (°C) and rh (%). */
export function emc(tC, rh) {
  const T = tC * 1.8 + 32;
  const h = clamp(rh, 1, 99) / 100;
  const W = 330 + 0.452 * T + 0.00415 * T * T;
  const K = 0.791 + 4.63e-4 * T - 8.44e-7 * T * T;
  const K1 = 6.34 + 7.75e-4 * T - 9.35e-5 * T * T;
  const K2 = 1.09 + 2.84e-2 * T - 9.04e-5 * T * T;
  const Kh = K * h;
  return (1800 / W) * (Kh / (1 - Kh) + (K1 * Kh + 2 * K1 * K2 * Kh * Kh) / (1 + K1 * Kh + K1 * K2 * Kh * Kh));
}

/** Saturation vapour pressure (hPa), Magnus formula. */
export const psat = (tC) => 6.112 * Math.exp((17.62 * tC) / (243.12 + tC));

/** Same air heated to tIn: relative humidity inside the hall. */
export const rhInside = (tOut, rhOut, tIn) => clamp((rhOut * psat(tOut)) / psat(tIn), 20, 98);

const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** Synthetic late-autumn weather for inland Galicia (deterministic by day and hour). */
export function syntheticWeather(hourIndex) {
  const day = Math.floor(hourIndex / 24), hh = ((hourIndex % 24) + 24) % 24;
  const dayT = 10 + (hash(day) - 0.5) * 5;
  const wet = hash(day + 1000);
  const t = dayT + 3.6 * Math.sin(((hh - 9) / 24) * 2 * Math.PI);
  const rainy = wet > 0.55 && hash(hourIndex + 77) > 0.35;
  const rh = clamp(84 - 11 * Math.sin(((hh - 9) / 24) * 2 * Math.PI) + (rainy ? 9 : 0) + (wet - 0.5) * 8, 55, 99);
  return { t: +t.toFixed(1), rh: Math.round(rh), rain: rainy ? +(0.3 + hash(hourIndex) * 1.8).toFixed(1) : 0 };
}

export const HALL_MIN_T = 14;
export const DRY_STORE = { t: 18, rh: 52 };

/**
 * Climate model of the twin. Real forecast (Open-Meteo) when the server provides it,
 * synthetic weather otherwise; a crisis can override the outside air.
 */
export class Climate {
  constructor(s = {}) {
    this.forecast = s.forecast || null;
    this.override = s.override || null;
  }

  serialize() { return { forecast: this.forecast, override: this.override }; }

  setForecast(f) { this.forecast = f && Array.isArray(f.hours) && f.hours.length >= 24 ? f : null; }

  outside(t) {
    const H = Math.floor(t / 3600);
    if (this.override && t < this.override.until) return { ...this.override.air, src: 'crisis' };
    if (this.forecast) {
      const e = this.forecast.hours[H % this.forecast.hours.length];
      return { t: e.t, rh: e.rh, rain: e.rain || 0, src: 'open-meteo' };
    }
    return { ...syntheticWeather(H), src: 'sintetico' };
  }

  /** Air outside, under the unheated kiln shelter, inside the heated hall and in the dry store, with their EMC. */
  at(t) {
    const o = this.outside(t);
    const tIn = Math.max(HALL_MIN_T, o.t + 4);
    const rhIn = rhInside(o.t, o.rh, tIn);
    const tCov = o.t + 1.5;
    const rhCov = rhInside(o.t, o.rh, tCov);
    return {
      src: o.src, place: this.forecast?.place || null,
      tExt: o.t, hrExt: o.rh, rain: o.rain, emcExt: +emc(o.t, o.rh).toFixed(1),
      tInt: +tIn.toFixed(1), hrInt: Math.round(rhIn), emcInt: +emc(tIn, rhIn).toFixed(1),
      tCov: +tCov.toFixed(1), hrCov: Math.round(rhCov), emcCov: +emc(tCov, rhCov).toFixed(1),
      tSec: DRY_STORE.t, hrSec: DRY_STORE.rh, emcSec: +emc(DRY_STORE.t, DRY_STORE.rh).toFixed(1),
    };
  }
}
