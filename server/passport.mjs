import { SPECIES, TONES, fmtClock, unitName } from '../shared/config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (t) => (t === null || t === undefined ? '—' : t < 0 ? 'antes del arranque' : fmtClock(t));
const n1 = (v) => Number(v).toLocaleString('es-ES', { maximumFractionDigits: 1 });
const ago = (from, to) => {
  const h = Math.max(0, (to - from) / 3600);
  return h >= 48 ? `${Math.round(h / 24)} días` : `${Math.round(h)} h`;
};

/** Public product passport page (opened from the pallet QR code). */
export function passportHtml(pp) {
  if (!pp) return page('Pasaporte no encontrado', '<p>Este palé no existe o es muy antiguo.</p>');
  const S = SPECIES[pp.species];
  const lots = pp.lots.map((l) => `
    <div class="card">
      <div class="row"><b>${esc(l.id)}</b><span>${esc(SPECIES[l.species]?.name || '')}</span></div>
      ${l.origin ? `<div>${esc(l.origin.municipio)} (${esc(l.origin.provincia)}) · parcela ${esc(l.origin.parcel)}</div>
      <div class="muted">${l.origin.lat}, ${l.origin.lon} · certificado ${esc(l.origin.cert)}</div>
      <div class="muted">Talado ${esc(ago(l.felledAt, pp.madeAt))} antes de fabricarse · ${esc(ago(l.arrivedAt, pp.madeAt))} desde que entró en el patio</div>` : ''}
      ${l.inspected ? `<div class="muted">Inspección sanitaria: ${esc(l.inspected.by)}, ${l.inspected.rejected} troncos devueltos</div>` : ''}
    </div>`).join('');
  const body = `
    <div class="hero" style="--c:${esc(S.wood)}">
      <div class="kicker">Pasaporte del producto · ${esc(pp.id)}</div>
      <h1>${pp.units} ${esc(unitName(pp.product, pp.units))} de ${esc(S.name.toLowerCase())}</h1>
      <div>${esc(TONES[pp.tone]?.name || pp.tone)} · fabricado ${esc(day(pp.madeAt))}${pp.orderId ? ` · pedido ${esc(pp.orderId)}` : ''}</div>
    </div>
    <div class="grid">
      <div class="kpi"><span>Calidad</span><b>${esc(pp.grade)}</b><small>la madera conserva el ${Math.round(pp.q * 100)} % de sus propiedades</small></div>
      <div class="kpi"><span>Humedad al fabricar</span><b>${n1(pp.mc)} %</b><small>objetivo 10 %</small></div>
      <div class="kpi"><span>CO₂ guardado</span><b>${n1(pp.co2Stored)} kg</b><small>en ${n1(pp.kg)} kg de madera</small></div>
      <div class="kpi"><span>CO₂ emitido</span><b>${n1(pp.co2Emitted)} kg</b><small>secado y transporte (estimación)</small></div>
    </div>
    ${pp.kiln ? `<h2>Secado</h2><div class="card">${pp.kiln.hours !== null ? `${n1(pp.kiln.hours)} h en el secadero` : 'Secadero'}${pp.kiln.mcIn ? ` · de ${pp.kiln.mcIn} % a 10 % de humedad` : ''}</div>` : ''}
    <h2>Origen de la madera</h2>
    ${lots || '<p class="muted">Sin lotes registrados (palé anterior a la trazabilidad).</p>'}
    <p class="foot">Datos sintéticos: generados por un gemelo digital de una planta de madera inspirada en una visita a una fábrica real. Las parcelas y coordenadas son inventadas.</p>`;
  return page(`Pasaporte ${pp.id}`, body);
}

function page(title, body) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
:root{--bg:#f6f3ee;--ink:#1f1b16;--muted:#6b6258;--card:#fff;--line:#e4ddd2}
@media (prefers-color-scheme:dark){:root{--bg:#171512;--ink:#f1ece4;--muted:#a79d90;--card:#211e1a;--line:#36312b}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:640px;margin:0 auto;padding:16px}
.hero{border-radius:14px;padding:18px;background:linear-gradient(135deg,var(--c),#6b4a2f);color:#1b140c}
.hero h1{margin:4px 0;font-size:26px}.kicker{font-size:13px;opacity:.8;text-transform:uppercase;letter-spacing:.04em}
h2{font-size:17px;margin:22px 0 8px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}
.kpi,.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
.kpi span,.kpi small{display:block;color:var(--muted);font-size:13px}.kpi b{font-size:24px}
.card{margin-bottom:8px}.row{display:flex;justify-content:space-between;gap:8px}.muted{color:var(--muted);font-size:14px}
.foot{color:var(--muted);font-size:12px;margin-top:24px}
</style></head><body><main>${body}</main></body></html>`;
}
