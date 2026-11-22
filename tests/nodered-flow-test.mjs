import fs from 'node:fs';

const FILE = new URL('../nodered/flujo_gemelo.json', import.meta.url);
let failures = 0;

function check(label, ok, detail) {
  const extra = !ok && detail !== undefined ? ` (${String(detail).slice(0, 160).toLowerCase()})` : '';
  console.log(`${ok ? 'ok' : 'fail'} ${label}${extra}`);
  if (!ok) failures++;
}

let flow;
try {
  flow = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch (err) {
  check('flow json parses', false, err.message);
  process.exit(1);
}
check('flow json parses to a node list', Array.isArray(flow) && flow.length > 0);

const byId = new Map(flow.map((n) => [n.id, n]));
check('node ids are unique', byId.size === flow.length);

const refs = { z: 'tab', group: 'ui_group', broker: 'mqtt-broker' };
const broken = [];
for (const node of flow) {
  for (const [key, type] of Object.entries(refs)) {
    if (key === 'broker' && node.type === 'mqtt-broker') continue;
    if (node[key] && byId.get(node[key])?.type !== type) broken.push(`${node.id}.${key}`);
  }
  if (node.type === 'ui_group' && byId.get(node.tab)?.type !== 'ui_tab') broken.push(`${node.id}.tab`);
  if (node.type === 'ui_template' && node.templateScope === 'local' && !node.group) broken.push(`${node.id}.group missing`);
  for (const target of (node.wires || []).flat()) if (!byId.has(target)) broken.push(`${node.id}.wires ${target}`);
  if ((node.type === 'function' || node.type === 'switch') && node.outputs !== node.wires.length) broken.push(`${node.id}.outputs`);
}
check('every z group broker tab and wire reference resolves', broken.length === 0, broken.join(' '));

const functions = flow.filter((n) => n.type === 'function');
const compiled = {};
for (const node of functions) {
  try {
    compiled[node.id] = new Function('msg', 'node', 'flow', 'Date', node.func);
    check(`function ${node.name} compiles`, true);
  } catch (err) {
    check(`function ${node.name} compiles`, false, err.message);
  }
}

const mqttIn = flow.find((n) => n.type === 'mqtt in');
const broker = byId.get(mqttIn?.broker);
check('subscribes to fabrica/madera/# on mosquitto:1883', mqttIn?.topic === 'fabrica/madera/#' && broker?.broker === 'mosquitto' && broker?.port === '1883');
check('tick inject every 5 s', flow.some((n) => n.type === 'inject' && n.repeat === '5' && n.topic === 'tick'));
check('dashboard tab name', flow.some((n) => n.type === 'ui_tab' && n.name === 'Gemelo · planta de madera'));
const formats = flow.filter((n) => n.type === 'ui_template').map((n) => n.format).join('\n');
check('banner and stale texts present', formats.includes('SIN CONEXION CON EL GEMELO desde') && formats.includes('dato caducado'));

const store = flow.find((n) => n.type === 'function' && n.wires.length === 2 && n.wires[0].some((id) => byId.get(id)?.type === 'switch'));
const route = byId.get(store?.wires[0][0]);
if (store && compiled[store.id]) {
  const context = {};
  const clock = { now: 1_800_000_000_000 };
  const ctx = { get: (k) => context[k], set: (k, v) => { context[k] = v; } };
  const call = (msg) => compiled[store.id](msg, { warn() {}, status() {} }, ctx, { now: () => clock.now });
  const data = (topic, body = {}, pub = clock.now) => call({ topic: `fabrica/madera/${topic}`, payload: JSON.stringify({ ts: 100, pub, ...body }) });
  const one = (res) => res[0][0].payload;

  let res = call({ topic: 'tick' });
  const sections = res[0].map((m) => m.section);
  check('tick emits every section with no data yet', res[0].length === 8 && res[0].every((m) => m.payload.data === null && m.payload.stale));
  check('switch routes every section', sections.every((s) => route.rules.some((r) => r.v === s)) && route.rules.length === sections.length);
  check('banner offline before any message', res[1].payload.offline && res[1].payload.since === clock.now);

  call({ topic: 'fabrica/madera/estado', payload: 'online' });
  res = data('kpi', { caja: 1000 });
  check('fresh kpi shows admissible age and is not stale', one(res).maxAge === 30 && one(res).age === 0 && !one(res).stale && !res[1].payload.offline);
  clock.now += 31000;
  res = call({ topic: 'tick' });
  const kpi = res[0].find((m) => m.section === 'kpi').payload;
  check('kpi older than 30 s turns stale', kpi.stale && kpi.age === 31 && kpi.pub === clock.now - 31000);
  check('banner after 15 s of silence', res[1].payload.offline && res[1].payload.since === clock.now - 31000);

  res = data('lotes', { lotes: [] }, clock.now - 61000);
  check('retained lotes older than 60 s arrive stale', one(res).stale && one(res).maxAge === 60);
  res = data('reloj', { hora: '08:00', dia: 1, velocidad: 60 }, clock.now - 9000);
  check('reloj 9 s old is fresh with 10 s limit', !one(res).stale && one(res).maxAge === 10);

  data('agv/2', { estado: 'IDLE', mision: 'En base', bateria: 80 });
  res = data('carretilla/1', { estado: 'MOVING', mision: 'Secadero', bateria: 50 }, clock.now - 40000);
  const fleet = one(res).data.vehicles;
  check('agv and carretilla merge into one fleet with own freshness', fleet.length === 2 && fleet[0].kind === 'agv' && !fleet[0].stale && fleet[1].stale);

  res = data('alarmas', { activas: [{ nivel: 'alta', texto: 'x', desde: 90060 }] });
  check('alarm start shown as simulation day and time', one(res).data.activas[0].desde === 'dia 2 01:01');
  res = data('crisis', { activa: null });
  check('crisis null passes through', one(res).data.activa === null);

  const lastPub = clock.now;
  clock.now += 2000;
  res = call({ topic: 'fabrica/madera/estado', payload: 'offline' });
  check('banner when estado is offline, since last publication', res[1].payload.offline && res[1].payload.since === lastPub);
  call({ topic: 'fabrica/madera/estado', payload: 'online' });
  res = data('clima', { tExt: 12, tInt: 18, hrExt: 80, hrInt: 55, emcExt: 16, emcInt: 10 });
  check('banner clears when data arrives again', !res[1].payload.offline);

  const gauges = flow.find((n) => n.type === 'function' && n.outputs === 6);
  const out = compiled[gauges.id]({ payload: { ...one(res), stale: true } });
  check('clima gauges get values and grey class when stale', out.length === 6 && out[0].payload === 12 && out.every((m) => m.className === 'dtw-stale'));
} else {
  check('store function found', false);
}

console.log(failures ? `nodered flow test failed ${failures}` : 'nodered flow test passed');
process.exit(failures ? 1 : 0);
