// Portada: estado de la planta y dirección para abrir la app desde el móvil.
import './home.css';
import { fmtClock } from '../../shared/config.js';

const $ = (id) => document.getElementById(id);

async function refresh() {
  try {
    const r = await fetch('/salud', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    const s = await r.json();
    $('dot').className = 'dot ok';
    $('estado').textContent = `Planta en marcha · ${fmtClock(s.t)} · ${s.clientes} pantalla${s.clientes === 1 ? '' : 's'} conectada${s.clientes === 1 ? '' : 's'}`;
  } catch {
    $('dot').className = 'dot warn';
    $('estado').textContent = 'Sin servidor: cada aplicación simulará la planta en este navegador';
  }
}

async function lan() {
  try {
    const r = await fetch('/api/red', { cache: 'no-store' });
    const { ips, port } = await r.json();
    const ip = ips?.[0];
    if (ip && ['localhost', '127.0.0.1'].includes(location.hostname)) $('red').textContent = `Desde el móvil: http://${ip}:${port}/app/`;
  } catch { /* sin servidor */ }
}

refresh();
lan();
setInterval(refresh, 5000);
