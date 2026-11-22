const MAX_VERSION = 10;

const BLOCKS = [
  null,
  { ec: 10, data: [16] },
  { ec: 16, data: [28] },
  { ec: 26, data: [44] },
  { ec: 18, data: [32, 32] },
  { ec: 24, data: [43, 43] },
  { ec: 16, data: [27, 27, 27, 27] },
  { ec: 18, data: [31, 31, 31, 31] },
  { ec: 22, data: [38, 38, 39, 39] },
  { ec: 22, data: [36, 36, 36, 37, 37] },
  { ec: 26, data: [43, 43, 43, 43, 44] },
];

const ALIGNMENT = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a] + LOG[b]) % 255];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

/** Reed-Solomon error correction codewords (GF(256), poly 0x11d) for the given data codewords. */
export function rsRemainder(data, ecLength) {
  const generator = rsGenerator(ecLength);
  const rem = new Array(ecLength).fill(0);
  for (const value of data) {
    const factor = value ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLength; i++) rem[i] ^= gfMul(generator[i + 1], factor);
  }
  return rem;
}

function bchCode(value, poly, degree) {
  let rem = value << degree;
  for (let bit = 31 - Math.clz32(rem); bit >= degree; bit--) {
    if ((rem >>> bit) & 1) rem ^= poly << (bit - degree);
  }
  return (value << degree) | rem;
}

/** 15-bit format information for error correction level M and the given mask. */
export function formatBits(mask) {
  return bchCode(mask, 0x537, 10) ^ 0x5412;
}

/** 18-bit version information for versions 7 and above. */
export function versionBits(version) {
  return bchCode(version, 0x1f25, 12);
}

function utf8(text) {
  return Array.from(new TextEncoder().encode(String(text)));
}

function countBits(version) {
  return version < 10 ? 8 : 16;
}

function dataCapacity(version) {
  return BLOCKS[version].data.reduce((sum, n) => sum + n, 0);
}

function chooseVersion(byteLength) {
  for (let version = 1; version <= MAX_VERSION; version++) {
    const needed = 4 + countBits(version) + byteLength * 8;
    if (needed <= dataCapacity(version) * 8) return version;
  }
  const max = Math.floor((dataCapacity(MAX_VERSION) * 8 - 4 - countBits(MAX_VERSION)) / 8);
  throw new Error(`text too long for a qr code up to version ${MAX_VERSION} level m: ${byteLength} utf-8 bytes, maximum ${max}`);
}

function encodeData(bytes, version) {
  const capacityBits = dataCapacity(version) * 8;
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits(version));
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    codewords.push(value);
  }
  const pads = [0xec, 0x11];
  for (let i = 0; codewords.length < capacityBits / 8; i++) codewords.push(pads[i % 2]);
  return codewords;
}

function interleave(data, version) {
  const { ec, data: lengths } = BLOCKS[version];
  const dataBlocks = [];
  let offset = 0;
  for (const length of lengths) {
    dataBlocks.push(data.slice(offset, offset + length));
    offset += length;
  }
  const ecBlocks = dataBlocks.map((block) => rsRemainder(block, ec));
  const result = [];
  const longest = Math.max(...lengths);
  for (let i = 0; i < longest; i++) {
    for (const block of dataBlocks) if (i < block.length) result.push(block[i]);
  }
  for (let i = 0; i < ec; i++) {
    for (const block of ecBlocks) result.push(block[i]);
  }
  return result;
}

function grid(size, value) {
  return Array.from({ length: size }, () => new Array(size).fill(value));
}

function formatCells(size) {
  const cells = [];
  for (let i = 0; i < 15; i++) {
    let first;
    if (i < 6) first = [i, 8];
    else if (i < 8) first = [i + 1, 8];
    else if (i === 8) first = [8, 7];
    else first = [8, 14 - i];
    const second = i < 8 ? [8, size - 1 - i] : [size - 15 + i, 8];
    cells.push([first, second]);
  }
  return cells;
}

function writeFormat(modules, mask) {
  const bits = formatBits(mask);
  formatCells(modules.length).forEach((pair, i) => {
    for (const [r, c] of pair) modules[r][c] = ((bits >>> i) & 1) === 1;
  });
}

function functionPatterns(version) {
  const size = version * 4 + 17;
  const modules = grid(size, false);
  const reserved = grid(size, false);
  const set = (r, c, dark) => {
    modules[r][c] = dark;
    reserved[r][c] = true;
  };

  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const ring = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        set(r, c, ring !== 2 && ring !== 4);
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  const centers = ALIGNMENT[version];
  const last = centers.length - 1;
  centers.forEach((row, i) => {
    centers.forEach((col, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          set(row + dr, col + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    });
  });

  for (const pair of formatCells(size)) {
    for (const [r, c] of pair) set(r, c, false);
  }
  set(size - 8, 8, true);

  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  return { size, modules, reserved };
}

function placeData(modules, reserved, codewords) {
  const size = modules.length;
  const bitCount = codewords.length * 8;
  let index = 0;
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (reserved[r][c]) continue;
        modules[r][c] = index < bitCount && ((codewords[index >> 3] >> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
    upward = !upward;
  }
}

function applyMask(modules, reserved, mask) {
  const result = modules.map((row, r) => row.map((dark, c) => (!reserved[r][c] && MASKS[mask](r, c) ? !dark : dark)));
  writeFormat(result, mask);
  return result;
}

function linePenalty(line) {
  let score = 0;
  let run = 1;
  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] === line[i - 1]) {
      run++;
    } else {
      if (run >= 5) score += run - 2;
      run = 1;
    }
  }
  const padded = [false, false, false, false, ...line, false, false, false, false];
  const finder = [true, false, true, true, true, false, true];
  const core = (start) => finder.every((dark, k) => padded[start + k] === dark);
  const light = (start) => padded.slice(start, start + 4).every((dark) => !dark);
  for (let i = 0; i + 11 <= padded.length; i++) {
    if (core(i) && light(i + 7)) score += 40;
    if (light(i) && core(i + 4)) score += 40;
  }
  return score;
}

function penalty(modules) {
  const size = modules.length;
  let score = 0;
  for (let i = 0; i < size; i++) {
    score += linePenalty(modules[i]);
    score += linePenalty(modules.map((row) => row[i]));
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (modules[r][c + 1] === v && modules[r + 1][c] === v && modules[r + 1][c + 1] === v) score += 3;
    }
  }
  const total = size * size;
  const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  score += 10 * Math.floor(Math.abs(dark * 20 - total * 10) / total);
  return score;
}

/** Encodes text as a QR code (byte mode, UTF-8, level M, versions 1 to 10). */
export function qrMatrix(text) {
  const bytes = utf8(text);
  const version = chooseVersion(bytes.length);
  const codewords = interleave(encodeData(bytes, version), version);
  const { size, modules, reserved } = functionPatterns(version);
  placeData(modules, reserved, codewords);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMask(modules, reserved, mask);
    const score = penalty(candidate);
    if (best === null || score < best.score) best = { mask, score, modules: candidate };
  }
  return { size, version, mask: best.mask, modules: best.modules };
}

function attr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Renders text as an SVG QR code with a quiet zone of `margin` modules. */
export function qrSvg(text, { scale = 4, margin = 4, dark = '#000', light = '#fff' } = {}) {
  const { size, modules } = qrMatrix(text);
  const full = size + margin * 2;
  let d = '';
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r][c]) {
        c++;
        continue;
      }
      let end = c;
      while (end < size && modules[r][end]) end++;
      d += `M${c + margin} ${r + margin}h${end - c}v1h${c - end}z`;
      c = end;
    }
  }
  const px = full * scale;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges">` +
    `<rect width="${full}" height="${full}" fill="${attr(light)}"/>` +
    `<path fill="${attr(dark)}" d="${d}"/>` +
    `</svg>`
  );
}
