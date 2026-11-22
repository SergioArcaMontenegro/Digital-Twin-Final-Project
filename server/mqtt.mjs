import net from 'node:net';
import { randomBytes } from 'node:crypto';

const CONNACK_ERRORS = ['', 'unacceptable protocol version', 'identifier rejected', 'server unavailable', 'bad username or password', 'not authorized'];
const PINGREQ = Buffer.from([0xc0, 0]);
const DISCONNECT = Buffer.from([0xe0, 0]);
const MAX_BACKOFF = 30000;

function encodeLength(n) {
  if (n > 268435455) throw new RangeError('mqtt packet too large');
  const bytes = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    bytes.push(b);
  } while (n > 0);
  return Buffer.from(bytes);
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  return Buffer.from(typeof value === 'string' ? value : (JSON.stringify(value) ?? ''), 'utf8');
}

function encodeString(value) {
  const data = toBuffer(value);
  if (data.length > 65535) throw new RangeError('mqtt string too long');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(data.length);
  return Buffer.concat([length, data]);
}

function packet(header, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([header]), encodeLength(body.length), body]);
}

export class MqttPublisher {
  #host; #port; #username; #password; #keepalive; #will;
  #connected = false;
  #closing = false;
  #awaitingPong = false;
  #backoff = 1000;
  #buffer = Buffer.alloc(0);
  #ready; #resolve; #connectTimer; #pingTimer; #retryTimer;

  constructor({ url = 'mqtt://127.0.0.1:1883', clientId, keepalive = 30, will = {} } = {}) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'mqtt:' && parsed.protocol !== 'tcp:') throw new TypeError(`unsupported protocol ${parsed.protocol}`);
    if (!Number.isInteger(keepalive) || keepalive < 0 || keepalive > 65535) throw new RangeError('keepalive must be 0..65535 seconds');
    this.#host = parsed.hostname.replace(/^\[|\]$/g, '');
    this.#port = Number(parsed.port) || 1883;
    this.#username = decodeURIComponent(parsed.username);
    this.#password = decodeURIComponent(parsed.password);
    this.#keepalive = keepalive;
    this.#will = will?.topic ? { topic: will.topic, payload: will.payload ?? 'offline', retain: will.retain ?? true } : null;
    this.clientId = clientId || `dtw-${randomBytes(4).toString('hex')}`;
    this.dropped = 0;
    this.lastError = null;
    this.socket = null;
  }

  get connected() {
    return this.#connected;
  }

  connect() {
    this.#closing = false;
    if (!this.#ready) {
      this.#ready = new Promise((resolve) => { this.#resolve = resolve; });
      this.#open();
    }
    return this.#ready;
  }

  publish(topic, payload, { retain = false } = {}) {
    if (!this.#connected || !this.socket?.writable) {
      this.dropped++;
      return false;
    }
    this.socket.write(this.#publishPacket(topic, payload, retain));
    return true;
  }

  async close() {
    this.#closing = true;
    clearTimeout(this.#retryTimer);
    this.#ready = null;
    this.#settle(false);
    const socket = this.socket;
    if (!socket) return;
    if (this.#connected) {
      this.#connected = false;
      if (this.#will) socket.write(this.#publishPacket(this.#will.topic, this.#will.payload, this.#will.retain));
      socket.end(DISCONNECT);
    } else {
      socket.destroy();
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => socket.destroy(), 2000);
      socket.once('close', () => { clearTimeout(timer); resolve(); });
    });
  }

  #open() {
    this.#buffer = Buffer.alloc(0);
    this.#awaitingPong = false;
    const socket = net.connect({ host: this.#host, port: this.#port });
    this.socket = socket;
    socket.setNoDelay(true);
    this.#connectTimer = setTimeout(() => this.#fail('connect timeout'), 10000);
    socket.on('connect', () => socket.write(this.#connectPacket()));
    socket.on('data', (chunk) => this.#onData(chunk));
    socket.on('error', (err) => { this.lastError = err.message; });
    socket.on('close', () => this.#onClose(socket));
  }

  #onClose(socket) {
    if (socket !== this.socket) return;
    clearTimeout(this.#connectTimer);
    clearInterval(this.#pingTimer);
    this.#connected = false;
    this.socket = null;
    if (this.#closing) return;
    this.#retryTimer = setTimeout(() => this.#open(), this.#backoff);
    this.#backoff = Math.min(this.#backoff * 2, MAX_BACKOFF);
  }

  #fail(reason) {
    this.lastError = reason;
    this.socket?.destroy();
  }

  #settle(value) {
    this.#resolve?.(value);
    this.#resolve = null;
  }

  #onData(chunk) {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    while (this.#buffer.length >= 2) {
      let length = 0;
      let offset = 1;
      let byte = 0x80;
      while (byte & 0x80) {
        if (offset > 4) return this.#fail('malformed remaining length');
        if (offset >= this.#buffer.length) return;
        byte = this.#buffer[offset];
        length += (byte & 0x7f) * 128 ** (offset - 1);
        offset++;
      }
      if (this.#buffer.length < offset + length) return;
      const type = this.#buffer[0] >> 4;
      const body = this.#buffer.subarray(offset, offset + length);
      this.#buffer = this.#buffer.subarray(offset + length);
      this.#handle(type, body);
    }
  }

  #handle(type, body) {
    if (type === 13) {
      this.#awaitingPong = false;
      return;
    }
    if (type !== 2) return;
    clearTimeout(this.#connectTimer);
    const code = body[1];
    if (code !== 0) return this.#fail(`connection refused: ${CONNACK_ERRORS[code] || `code ${code}`}`);
    this.#connected = true;
    this.#backoff = 1000;
    this.lastError = null;
    if (this.#keepalive > 0) this.#pingTimer = setInterval(() => this.#ping(), this.#keepalive * 500);
    if (this.#will) this.publish(this.#will.topic, 'online', { retain: this.#will.retain });
    this.#settle(true);
  }

  #ping() {
    if (this.#awaitingPong) return this.#fail('ping timeout');
    this.#awaitingPong = true;
    this.socket?.write(PINGREQ);
  }

  #connectPacket() {
    let flags = 0x02;
    const payload = [encodeString(this.clientId)];
    if (this.#will) {
      flags |= 0x04 | (this.#will.retain ? 0x20 : 0);
      payload.push(encodeString(this.#will.topic), encodeString(this.#will.payload));
    }
    if (this.#username) {
      flags |= 0x80;
      payload.push(encodeString(this.#username));
      if (this.#password) {
        flags |= 0x40;
        payload.push(encodeString(this.#password));
      }
    }
    const header = Buffer.from([0, 4, 0x4d, 0x51, 0x54, 0x54, 4, flags, this.#keepalive >> 8, this.#keepalive & 0xff]);
    return packet(0x10, header, ...payload);
  }

  #publishPacket(topic, payload, retain) {
    return packet(0x30 | (retain ? 1 : 0), encodeString(topic), toBuffer(payload));
  }
}
