// ─────────────────────────────────────────────────────────────────────────────
// Servidor del gemelo digital
//
//   · Ejecuta la simulación (una sola planta compartida por todas las pantallas).
//   · Sirve las tres aplicaciones:  /  visor 3D · /admin  administración · /app  móvil
//   · WebSocket en /ws para el estado en directo y las acciones de los usuarios.
//   · Guarda el estado en DATA_DIR/estado.json cada 30 s y al apagarse.
//
//   node server/index.mjs            producción (sirve ./dist)
//   node server/index.mjs --dev      desarrollo (Vite en modo middleware, recarga en caliente)
//
// Variables: PORT (8080) · DATA_DIR (./data) · HOST (0.0.0.0)
//            WEATHER=off (no real forecast) · LAT, LON, PLACE (forecast location)
//            MQTT_URL (e.g. mqtt://127.0.0.1:1883) to publish the twin on fabrica/madera/#
// ─────────────────────────────────────────────────────────────────────────────
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { WebSocketServer } from 'ws';
import { World } from '../shared/sim/world.js';
import { Hub } from '../shared/sim/hub.js';
import { mqttMessages, PREFIX } from '../shared/sim/mqttTopics.js';
import { MqttPublisher } from './mqtt.mjs';
import { passportHtml } from './passport.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEV = process.argv.includes('--dev');
const PORT = +(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const STATE_FILE = path.join(DATA_DIR, 'estado.json');
const DIST = path.join(ROOT, 'dist');

// ── Estado persistente ─────────────────────────────────────────────────────
function loadWorld() {
  try {
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const w = new World(saved);
    console.log(`[estado] cargado de ${STATE_FILE}`);
    return w;
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`[estado] no se pudo leer (${e.message}); se empieza de cero`);
    return new World();
  }
}
function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(hub.world.serialize()));
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) { console.warn(`[estado] no se pudo guardar: ${e.message}`); }
}

// ── Heavy jobs (layout optimizer, forked futures) in a worker thread ───────
const worker = new Worker(new URL('./jobs-worker.mjs', import.meta.url));
const pending = new Map();
let jobSeq = 0;
worker.on('message', (m) => {
  const p = pending.get(m.id);
  if (!p) return;
  if (m.progress !== undefined) return p.onProgress(m.progress);
  pending.delete(m.id);
  if (m.error) p.onError(m.error); else p.onDone(m.result);
});
worker.on('error', (e) => { for (const p of pending.values()) p.onError(e.message); pending.clear(); });
worker.unref();
const jobs = { run(job, onProgress, onDone, onError) { const id = ++jobSeq; pending.set(id, { onProgress, onDone, onError }); worker.postMessage({ id, job }); } };

const hub = new Hub(loadWorld(), { jobs });

// ── Real weather (Open-Meteo, no key) ──────────────────────────────────────
const LAT = +(process.env.LAT || 42.88), LON = +(process.env.LON || -8.54), PLACE = process.env.PLACE || 'Santiago de Compostela';
async function fetchWeather() {
  if (process.env.WEATHER === 'off') return;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&hourly=temperature_2m,relative_humidity_2m,precipitation&forecast_days=3&timezone=Europe%2FMadrid`;
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const H = (await r.json()).hourly;
    const hours = H.time.map((time, i) => ({ time, t: H.temperature_2m[i], rh: H.relative_humidity_2m[i], rain: H.precipitation[i] ?? 0 })).filter((h) => h.t !== null && h.rh !== null);
    hub.setForecast({ place: PLACE, lat: LAT, lon: LON, fetchedAt: new Date().toISOString(), hours });
    console.log(`[clima] previsión real de Open-Meteo para ${PLACE}: ${hours.length} h`);
  } catch (e) { console.warn(`[clima] sin previsión real (${e.message}); se usa el clima sintético`); }
}
fetchWeather();
setInterval(fetchWeather, 3_600_000).unref();

// ── MQTT (optional) ────────────────────────────────────────────────────────
let mqtt = null;
if (process.env.MQTT_URL) {
  mqtt = new MqttPublisher({ url: process.env.MQTT_URL, clientId: 'gemelo-madera', will: { topic: `${PREFIX}/estado`, payload: 'offline', retain: true } });
  mqtt.connect().then((ok) => ok && console.log(`[mqtt] publicando en ${process.env.MQTT_URL} (${PREFIX}/#)`));
  setInterval(() => { if (mqtt.connected) for (const m of mqttMessages(hub.world)) mqtt.publish(m.topic, m.payload, { retain: true }); }, 2000);
}
const lanIps = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);

// ── HTTP: estáticos (producción) o Vite (desarrollo) ───────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.glb': 'model/gltf-binary', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const APPS = ['3d', 'admin', 'app'];

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/salud' || p === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, t: hub.world.t, clientes: hub.conns.size })); }
  if (p === '/api/estado') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(hub.world.state())); }
  if (p === '/api/red') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ips: lanIps(), port: PORT })); }
  const pp = p.match(/^\/(api\/)?pasaporte\/([A-Za-z0-9-]{1,20})$/);
  if (pp) {
    const data = hub.world.wood.passport(pp[2]);
    if (pp[1]) { res.writeHead(data ? 200 : 404, { 'content-type': 'application/json' }); return res.end(JSON.stringify(data)); }
    res.writeHead(data ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(passportHtml(data));
  }
  let file = path.join(DIST, p);
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    // rutas de las aplicaciones: /3d/…, /admin/…, /app/… → su index.html
    const app = APPS.find((a) => p === `/${a}` || p.startsWith(`/${a}/`));
    file = path.join(DIST, app || '', 'index.html');
    if (p === `/${app}`) { res.writeHead(301, { location: `/${app}/` }); return res.end(); }
  }
  if (!fs.existsSync(file)) {
    // dist/ antiguo o sin compilar: decirlo claro en vez de un 404 seco
    if (!fs.existsSync(path.join(DIST, 'admin', 'index.html'))) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('La web no está compilada o la carpeta dist/ es de una versión antigua.\nEjecuta: npm install && npm run build && npm start\n(o con Docker: docker compose up --build)');
    }
    res.writeHead(404); return res.end('No encontrado');
  }
  const ext = path.extname(file);
  const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
  if (p.startsWith('/assets/')) headers['cache-control'] = 'public, max-age=31536000, immutable';
  else if (ext === '.glb') headers['cache-control'] = 'public, max-age=604800';
  else headers['cache-control'] = 'no-cache';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

let handler = serveStatic;
const server = http.createServer((req, res) => handler(req, res));

if (DEV) {
  const { createServer } = await import('vite');
  const vite = await createServer({ root: ROOT, server: { middlewareMode: true, ws: { server } }, appType: 'mpa' });
  handler = (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/salud' || u.pathname.startsWith('/api/') || u.pathname.startsWith('/pasaporte/')) return serveStatic(req, res);
    // /3d, /admin y /app sin barra final → con barra (Vite sirve admin/index.html)
    if (APPS.includes(u.pathname.slice(1))) { res.writeHead(301, { location: `${u.pathname}/` }); return res.end(); }
    vite.middlewares(req, res, () => { res.writeHead(404); res.end('No encontrado'); });
  };
}

// ── WebSocket ──────────────────────────────────────────────────────────────
const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return;      // el resto (HMR de Vite) lo atiende Vite
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});
wss.on('connection', (ws, req) => {
  const conn = hub.connect((msg) => {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > 4e6 && (msg.type === 'tick' || msg.type === 'scene')) return;   // cliente lento: se saltan instantáneas
    ws.send(JSON.stringify(msg));
  }, { ip: req.socket.remoteAddress });
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    hub.handle(conn, msg);
  });
  ws.on('close', () => hub.disconnect(conn));
  ws.on('error', () => hub.disconnect(conn));
});

// ── Bucle de simulación ────────────────────────────────────────────────────
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  hub.step(dt);
}, 50);
setInterval(save, 30_000);

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { save(); await mqtt?.close(); console.log('\n[estado] guardado · hasta luego'); process.exit(0); });

server.listen(PORT, HOST, () => {
  const ips = lanIps();
  console.log(`\nGemelo digital · planta de madera ${DEV ? '(desarrollo)' : ''}`);
  console.log(`  Portada          http://localhost:${PORT}`);
  console.log(`  Planta 3D        http://localhost:${PORT}/3d/`);
  console.log(`  Administración   http://localhost:${PORT}/admin/   (usuario de gerencia: digitaltwins)`);
  console.log(`  App móvil        http://localhost:${PORT}/app/     (usuarios creados en Administración → Plantilla)`);
  for (const ip of ips) console.log(`  En la red local  http://${ip}:${PORT}/app/`);
  console.log(`  Estado guardado en ${STATE_FILE}\n`);
});
