import net from 'node:net';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { MqttPublisher } from '../server/mqtt.mjs';

const run = promisify(execFile);
const NAME = 'dtw-mqtt-test';
const BROKER = 'mqtt://127.0.0.1:18830';
const children = new Set();
let failures = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => false)]);

function check(label, ok, detail) {
  const extra = !ok && detail !== undefined ? ` (${String(detail).slice(0, 120).toLowerCase()})` : '';
  console.log(`${ok ? 'ok' : 'fail'} ${label}${extra}`);
  if (!ok) failures++;
}

async function waitFor(predicate, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await sleep(50);
  }
  return predicate();
}

async function docker(...args) {
  const { stdout, stderr } = await run('docker', args, { maxBuffer: 32 * 1024 * 1024 });
  return `${stdout}${stderr}`.trim();
}

async function readOne(topic, wait = 5) {
  try {
    return await docker('exec', NAME, 'mosquitto_sub', '-t', topic, '-C', '1', '-W', String(wait));
  } catch {
    return null;
  }
}

function subscribe(topic, count, wait = 10) {
  const child = spawn('docker', ['exec', NAME, 'mosquitto_sub', '-t', topic, '-v', '-C', String(count), '-W', String(wait)]);
  children.add(child);
  const lines = [];
  let rest = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    lines.push(...parts);
  });
  const done = new Promise((resolve) => child.on('close', () => {
    children.delete(child);
    if (rest) lines.push(rest);
    resolve(lines);
  }));
  return { lines, done };
}

function readFrames(buf, onFrame) {
  for (;;) {
    let length = 0;
    let i = 1;
    let byte = 0x80;
    for (let mul = 1; byte & 0x80; mul *= 128) {
      if (i >= buf.length) return buf;
      byte = buf[i++];
      length += (byte & 0x7f) * mul;
    }
    if (buf.length < i + length) return buf;
    onFrame({ header: buf[0], type: buf[0] >> 4, lengthBytes: [...buf.subarray(1, i)], body: buf.subarray(i, i + length), at: Date.now() });
    buf = buf.subarray(i + length);
  }
}

function readStrings(body, offset) {
  const out = [];
  while (offset + 2 <= body.length) {
    const n = body.readUInt16BE(offset);
    out.push(body.subarray(offset + 2, offset + 2 + n).toString('utf8'));
    offset += 2 + n;
  }
  return out;
}

async function wireChecks() {
  const frames = [];
  const fake = { refuse: 0, pong: true };
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      buf = readFrames(Buffer.concat([buf, chunk]), (frame) => {
        frames.push(frame);
        if (frame.type === 1) sock.write(Buffer.from([0x20, 2, 0, fake.refuse]));
        if (frame.type === 12 && fake.pong) sock.write(Buffer.from([0xd0, 0]));
      });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const of = (type) => frames.filter((f) => f.type === type);

  fake.refuse = 5;
  const refused = new MqttPublisher({ url: `mqtt://127.0.0.1:${port}`, clientId: 'wire-refused' });
  refused.connect();
  await waitFor(() => of(1).length >= 3, 6000);
  const [a, b, c] = of(1).map((f) => f.at);
  check('connack refusal detected', !refused.connected && refused.lastError === 'connection refused: not authorized', refused.lastError);
  check(`reconnect backoff doubles (${b - a} ms, ${c - b} ms)`, b - a >= 900 && b - a < 1500 && c - b >= 1900 && c - b < 2600);
  await refused.close();

  frames.length = 0;
  fake.refuse = 0;
  const client = new MqttPublisher({ url: `mqtt://user:p%40ss%20w@127.0.0.1:${port}`, clientId: 'wire-ok', keepalive: 2, will: { topic: 'w/estado' } });
  check('connect to fake broker', await within(client.connect(), 3000) === true);
  const connect = of(1)[0].body;
  check('connect header mqtt level 4 keepalive 2', connect.subarray(0, 7).equals(Buffer.from([0, 4, 0x4d, 0x51, 0x54, 0x54, 4])) && connect.readUInt16BE(8) === 2);
  check('connect flags clean will retain user password', connect[7] === 0xe6, connect[7]);
  const fields = readStrings(connect, 10);
  check('connect payload fields', JSON.stringify(fields) === JSON.stringify(['wire-ok', 'w/estado', 'offline', 'user', 'p@ss w']), fields.join(' '));
  await waitFor(() => of(3).length >= 1, 1000);
  const online = of(3)[0];
  check('online published retained on connect', online?.header === 0x31 && readStrings(online.body, 0)[0] === 'w/estado' && online.body.subarray(10).toString() === 'online');

  const sizes = [[127, 1], [128, 2], [16383, 2], [16384, 3], [2097151, 3], [2097152, 4]];
  for (const [n] of sizes) client.publish('t', 'x'.repeat(n - 3));
  await waitFor(() => of(3).length >= 1 + sizes.length, 3000);
  sizes.forEach(([n, bytes], i) => {
    const frame = of(3)[i + 1];
    check(`remaining length ${n} uses ${bytes} bytes`, frame?.lengthBytes.length === bytes && frame.body.length === n, frame?.lengthBytes);
  });
  check('remaining length 2097152 encoded as 80 80 80 01', JSON.stringify(of(3)[6]?.lengthBytes) === '[128,128,128,1]');
  client.publish('w/ñ', { texto: 'año' });
  await waitFor(() => of(3).length >= 8, 1000);
  const utf = of(3)[7]?.body;
  check('utf8 topic and json payload', utf?.readUInt16BE(0) === 4 && utf.subarray(2, 6).toString() === 'w/ñ' && utf.subarray(6).toString() === '{"texto":"año"}');

  await waitFor(() => of(12).length >= 1, 2000);
  const pingDelay = of(12)[0]?.at - of(1)[0].at;
  check(`pingreq at keepalive half (${pingDelay} ms)`, pingDelay >= 900 && pingDelay < 1500);
  fake.pong = false;
  check('missing pingresp forces reconnect', await waitFor(() => of(1).length >= 2, 5000));
  fake.pong = true;
  await waitFor(() => client.connected, 2000);
  const before = frames.length;
  await client.close();
  await waitFor(() => frames.length >= before + 2, 1000);
  const [offline, disconnect] = frames.slice(-2);
  check('close publishes retained offline then disconnect', offline?.header === 0x31 && offline.body.subarray(10).toString() === 'offline' && disconnect?.type === 14);
  server.close();
}

async function brokerChecks() {
  await run('docker', ['rm', '-f', NAME]).catch(() => {});
  await docker('run', '-d', '--rm', '--pull', 'never', '--name', NAME, '-p', '127.0.0.1:18830:1883',
    'eclipse-mosquitto:2', 'mosquitto', '-c', '/mosquitto-no-auth.conf');
  console.log('broker started');

  const pub = new MqttPublisher({ url: BROKER, clientId: 'dtw-test-pub', keepalive: 2, will: { topic: 'test/estado', payload: 'offline' } });
  check('publish before connect is dropped', pub.publish('test/x', 'x') === false && pub.dropped === 1);
  check('connect', await within(pub.connect(), 15000) === true && pub.connected, pub.lastError);
  check('retained online status on connect', await readOne('test/estado') === 'online');

  const sub = subscribe('test/#', 5);
  await waitFor(() => sub.lines.length >= 1, 10000);
  check('subscriber ready', sub.lines[0] === 'test/estado online', sub.lines[0]);
  const sent = [
    ['test/data/retained', { n: 1, texto: 'ñandú 25 °C' }, true],
    ['test/data/plain', 'hello', false],
    ['test/data/two', 'a'.repeat(200), false],
    ['test/data/three', 'b'.repeat(1000000), false],
  ];
  for (const [topic, payload, retain] of sent) check(`publish ${topic}`, pub.publish(topic, payload, { retain }));
  const lines = await sub.done;
  sent.forEach(([topic, payload], i) => {
    const expected = `${topic} ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`;
    check(`received ${topic} (${expected.length - topic.length - 1} chars)`, lines[i + 1] === expected, lines[i + 1]);
  });
  check('retained message kept by broker', await readOne('test/data/retained') === JSON.stringify(sent[0][1]));
  check('non retained message not kept', await readOne('test/data/plain', 2) === null);

  const socket = pub.socket;
  await sleep(4000);
  check('keepalive pings hold an idle session', pub.connected && pub.socket === socket, pub.lastError);

  await pub.close();
  check('close clears connected', !pub.connected);
  check('retained offline status after close', await readOne('test/estado') === 'offline');
  check('publish after close is dropped', pub.publish('test/x', 'x') === false && pub.dropped === 2);
  check('close sends disconnect', /Client dtw-test-pub \[[^\]]+\] disconnected\.$/m.test(await docker('logs', NAME)));

  const crash = new MqttPublisher({ url: BROKER, clientId: 'dtw-test-crash', will: { topic: 'test/will' } });
  check('second client connects', await within(crash.connect(), 10000) === true, crash.lastError);
  const watch = subscribe('test/will', 3, 15);
  await waitFor(() => watch.lines.length >= 1, 10000);
  crash.socket.destroy();
  check('publish while disconnected is dropped', crash.publish('test/x', 'x') === false && crash.dropped === 1);
  const willLines = await watch.done;
  check('last will fires on abrupt socket loss', willLines[1] === 'test/will offline', willLines.join(' | '));
  check('broker saw no disconnect packet', /Client dtw-test-crash \[[^\]]+\] disconnected: connection closed by client/.test(await docker('logs', NAME)));
  check('reconnect after socket loss republishes online', willLines[2] === 'test/will online', willLines.join(' | '));

  const before = crash.socket;
  await docker('restart', NAME);
  console.log('broker restarted');
  check('connection lost on broker restart', await waitFor(() => !crash.connected || crash.socket !== before, 5000));
  check('reconnect after broker restart', await waitFor(() => crash.connected, 40000), crash.lastError);
  const lost = await readOne('test/data/retained', 2) === null;
  check('online republished after restart', lost && await readOne('test/will') === 'online');
  crash.publish('test/after', 'back', { retain: true });
  check('publish after restart', await readOne('test/after') === 'back');
  await crash.close();
  check('retained offline status after final close', await readOne('test/will') === 'offline');
}

async function cleanup() {
  for (const child of children) child.kill();
  await run('docker', ['rm', '-f', NAME]).catch(() => {});
  console.log('broker removed');
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try { execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' }); } catch {}
    process.exit(1);
  });
}

try {
  console.log('wire checks against a local fake broker');
  await wireChecks();
  console.log('integration checks against mosquitto');
  await brokerChecks();
} catch (err) {
  check('test run', false, err.message);
} finally {
  await cleanup();
}
console.log(failures ? `mqtt test failed ${failures}` : 'mqtt test passed');
process.exit(failures ? 1 : 0);
