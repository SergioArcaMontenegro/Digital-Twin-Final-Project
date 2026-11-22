import { qrMatrix, qrSvg, rsRemainder, formatBits, versionBits } from '../shared/qr.js';

const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const GROUPS_M = [
  null,
  [[1, 16]],
  [[1, 28]],
  [[1, 44]],
  [[2, 32]],
  [[2, 43]],
  [[4, 27]],
  [[4, 31]],
  [[2, 38], [2, 39]],
  [[3, 36], [2, 37]],
  [[4, 43], [1, 44]],
];
const CAPACITY_M_BYTES = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
const ALIGNMENT = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const FORMAT_M = [
  '101010000010010',
  '101000100100101',
  '101111001111100',
  '101101101001011',
  '100010111111001',
  '100000011001110',
  '100111110010111',
  '100101010100000',
];
const VERSION_INFO = {
  7: '000111110010010100',
  8: '001000010110111100',
  9: '001001101010011001',
  10: '001010010011010011',
};

let passed = 0;
let failed = 0;

function report(ok, name, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok' : 'fail'} ${name}${detail ? ' ' + detail : ''}`);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function gfMul(a, b) {
  let product = 0;
  while (b > 0) {
    if (b & 1) product ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>= 1;
  }
  return product;
}

function syndromesAreZero(codeword, ecLength) {
  let alpha = 1;
  for (let j = 0; j < ecLength; j++) {
    let s = 0;
    for (const value of codeword) s = gfMul(s, alpha) ^ value;
    if (s !== 0) return false;
    alpha = gfMul(alpha, 2);
  }
  return true;
}

function binary(value, length) {
  return value.toString(2).padStart(length, '0');
}

function formatCoordinates(size) {
  const first = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const second = [];
  for (let r = size - 1; r >= size - 7; r--) second.push([r, 8]);
  for (let c = size - 8; c <= size - 1; c++) second.push([8, c]);
  return [first, second];
}

function versionCoordinates(size) {
  const topRight = [];
  const bottomLeft = [];
  for (let i = 17; i >= 0; i--) {
    topRight.push([Math.floor(i / 3), size - 11 + (i % 3)]);
    bottomLeft.push([size - 11 + (i % 3), Math.floor(i / 3)]);
  }
  return [topRight, bottomLeft];
}

function readBits(grid, coordinates) {
  return coordinates.map(([r, c]) => (grid[r][c] ? '1' : '0')).join('');
}

function alignmentCenters(version) {
  const list = ALIGNMENT[version];
  const centers = [];
  for (const r of list) {
    for (const c of list) {
      const nearFinder = (r === 6 && c === 6) || (r === 6 && c === list[list.length - 1]) || (r === list[list.length - 1] && c === 6);
      if (!nearFinder) centers.push([r, c]);
    }
  }
  return centers;
}

function functionTest(version) {
  const size = version * 4 + 17;
  const centers = alignmentCenters(version);
  return (r, c) => {
    if (r < 9 && c < 9) return true;
    if (r < 9 && c >= size - 8) return true;
    if (r >= size - 8 && c < 9) return true;
    if (r === 6 || c === 6) return true;
    if (version >= 7 && r < 6 && c >= size - 11 && c < size - 8) return true;
    if (version >= 7 && c < 6 && r >= size - 11 && r < size - 8) return true;
    return centers.some(([ar, ac]) => Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2);
  };
}

function maskBit(mask, i, j) {
  switch (mask) {
    case 0: return (i + j) % 2 === 0;
    case 1: return i % 2 === 0;
    case 2: return j % 3 === 0;
    case 3: return (i + j) % 3 === 0;
    case 4: return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
    case 5: return ((i * j) % 2) + ((i * j) % 3) === 0;
    case 6: return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
    case 7: return (((i + j) % 2) + ((i * j) % 3)) % 2 === 0;
    default: throw new Error('bad mask');
  }
}

function toggleMask(grid, version, mask) {
  const isFunction = functionTest(version);
  return grid.map((row, i) => row.map((dark, j) => (!isFunction(i, j) && maskBit(mask, i, j) ? !dark : dark)));
}

function decode(grid) {
  const size = grid.length;
  check(grid.every((row) => row.length === size), 'matrix is not square');
  const version = (size - 17) / 4;
  check(Number.isInteger(version) && version >= 1 && version <= 10, `bad size ${size}`);

  const [first, second] = formatCoordinates(size).map((coordinates) => readBits(grid, coordinates));
  check(first === second, `format copies differ ${first} ${second}`);
  const mask = FORMAT_M.indexOf(first);
  check(mask >= 0, `format ${first} is not a level m format word`);
  check(grid[4 * version + 9][8] === true, 'dark module missing');

  if (version >= 7) {
    const [topRight, bottomLeft] = versionCoordinates(size).map((coordinates) => readBits(grid, coordinates));
    check(topRight === VERSION_INFO[version], `version info top right ${topRight}`);
    check(bottomLeft === VERSION_INFO[version], `version info bottom left ${bottomLeft}`);
  }

  const raw = toggleMask(grid, version, mask);
  const isFunction = functionTest(version);
  const bits = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < size; k++) {
      const r = upward ? size - 1 - k : k;
      for (const c of [col, col - 1]) {
        if (!isFunction(r, c)) bits.push(raw[r][c] ? 1 : 0);
      }
    }
    upward = !upward;
  }
  const total = TOTAL_CODEWORDS[version];
  check(bits.length === total * 8 + REMAINDER_BITS[version], `data modules ${bits.length} for ${total} codewords`);
  check(bits.slice(total * 8).every((b) => b === 0), 'remainder bits are not zero');
  const codewords = [];
  for (let i = 0; i < total; i++) {
    codewords.push(bits.slice(i * 8, i * 8 + 8).reduce((v, b) => (v << 1) | b, 0));
  }

  const lengths = [];
  for (const [count, length] of GROUPS_M[version]) for (let k = 0; k < count; k++) lengths.push(length);
  const dataTotal = lengths.reduce((a, b) => a + b, 0);
  const ecLength = (total - dataTotal) / lengths.length;
  check(Number.isInteger(ecLength), 'ec length is not an integer');
  const blocks = lengths.map(() => []);
  let index = 0;
  for (let i = 0; i < Math.max(...lengths); i++) {
    lengths.forEach((length, b) => {
      if (i < length) blocks[b].push(codewords[index++]);
    });
  }
  for (let i = 0; i < ecLength; i++) blocks.forEach((block) => block.push(codewords[index++]));
  check(index === total, 'codewords left over after deinterleaving');
  blocks.forEach((block, b) => check(syndromesAreZero(block, ecLength), `block ${b} has nonzero syndromes`));

  const data = blocks.flatMap((block, b) => block.slice(0, lengths[b]));
  const stream = data.flatMap((value) => binary(value, 8).split('').map(Number));
  let position = 0;
  const take = (n) => {
    check(position + n <= stream.length, 'bit stream ended early');
    let value = 0;
    for (let k = 0; k < n; k++) value = (value << 1) | stream[position++];
    return value;
  };
  check(take(4) === 0b0100, 'mode is not byte mode');
  const count = take(version < 10 ? 8 : 16);
  const bytes = [];
  for (let k = 0; k < count; k++) bytes.push(take(8));
  if (stream.length - position >= 4) check(take(4) === 0, 'terminator is not zero');
  while (position % 8 !== 0) check(take(1) === 0, 'bit padding is not zero');
  for (let k = 0; position < stream.length; k++) {
    check(take(8) === (k % 2 === 0 ? 0xec : 0x11), 'pad codewords are wrong');
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
  return { text, version, mask, raw };
}

function penalty(grid) {
  const n = grid.length;
  const lines = [];
  for (let i = 0; i < n; i++) {
    lines.push(grid[i].map((v) => (v ? '1' : '0')).join(''));
    lines.push(grid.map((row) => (row[i] ? '1' : '0')).join(''));
  }
  let score = 0;
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) || []) score += 3 + (run.length - 5);
    const padded = '0000' + line + '0000';
    for (let k = 0; k + 11 <= padded.length; k++) {
      const window = padded.slice(k, k + 11);
      if (window === '10111010000') score += 40;
      if (window === '00001011101') score += 40;
    }
  }
  for (let r = 0; r + 1 < n; r++) {
    for (let c = 0; c + 1 < n; c++) {
      const sum = grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
      if (sum === 0 || sum === 4) score += 3;
    }
  }
  const dark = grid.flat().filter(Boolean).length;
  score += 10 * Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n));
  return score;
}

function bestMask(raw, version) {
  const size = raw.length;
  let best = -1;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = toggleMask(raw, version, mask);
    for (const coordinates of formatCoordinates(size)) {
      coordinates.forEach(([r, c], k) => {
        grid[r][c] = FORMAT_M[mask][k] === '1';
      });
    }
    const score = penalty(grid);
    if (score < bestScore) {
      best = mask;
      bestScore = score;
    }
  }
  return best;
}

function structure(grid, version) {
  const size = grid.length;
  check(size === version * 4 + 17, 'size does not match version');
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        check(grid[top + r][left + c] === (border || center), `finder at ${top},${left} wrong at ${r},${c}`);
      }
    }
    for (let k = -1; k <= 7; k++) {
      for (const [r, c] of [[top - 1, left + k], [top + 7, left + k], [top + k, left - 1], [top + k, left + 7]]) {
        if (r >= 0 && r < size && c >= 0 && c < size) check(grid[r][c] === false, `separator at ${r},${c} is dark`);
      }
    }
  }
  for (let k = 8; k <= size - 9; k++) {
    check(grid[6][k] === (k % 2 === 0), `horizontal timing wrong at ${k}`);
    check(grid[k][6] === (k % 2 === 0), `vertical timing wrong at ${k}`);
  }
  check(grid[4 * version + 9][8] === true, 'dark module missing');
  const centers = alignmentCenters(version);
  const expectedCount = version === 1 ? 0 : ALIGNMENT[version].length ** 2 - 3;
  check(centers.length === expectedCount, 'alignment count wrong');
  for (const [ar, ac] of centers) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const ring = Math.max(Math.abs(dr), Math.abs(dc));
        check(grid[ar + dr][ac + dc] === (ring !== 1), `alignment at ${ar},${ac} wrong at ${dr},${dc}`);
      }
    }
  }
}

function svgGrid(svg, margin) {
  const viewBox = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  check(viewBox && viewBox[1] === viewBox[2], 'svg viewbox missing');
  check((svg.match(/<path /g) || []).length === 1, 'svg must have one path');
  check(svg.includes('shape-rendering="crispEdges"'), 'svg is not crisp');
  const full = Number(viewBox[1]);
  const size = full - margin * 2;
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const d = svg.match(/ d="([^"]*)"/)[1];
  for (const [, x, y, w] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let k = 0; k < Number(w); k++) grid[Number(y) - margin][Number(x) - margin + k] = true;
  }
  return grid;
}

function expectedVersion(byteLength) {
  return CAPACITY_M_BYTES.findIndex((capacity, v) => v > 0 && capacity >= byteLength);
}

function randomStrings(count, seed) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ./:-_?=&#áéíóúñÑüç·€';
  const result = [];
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state;
  };
  for (let i = 0; i < count; i++) {
    let text = '';
    const target = 1 + (next() % 200);
    while (new TextEncoder().encode(text).length < target) text += alphabet[next() % alphabet.length];
    result.push(text);
  }
  return result;
}

const helloData = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
const helloEc = [196, 35, 39, 119, 235, 215, 231, 226, 93, 23];
const ec = rsRemainder(helloData, 10);
report(ec.join(' ') === helloEc.join(' '), 'reed solomon hello world 16 data 10 ec', ec.join(' '));
report(syndromesAreZero([...helloData, ...helloEc], 10), 'reed solomon hello world syndromes zero');
const helloDataQ = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236];
const helloEcQ = [168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16];
report(rsRemainder(helloDataQ, 13).join(' ') === helloEcQ.join(' '), 'reed solomon hello world version 1 level q 13 data 13 ec');

for (let mask = 0; mask < 8; mask++) {
  const bits = binary(formatBits(mask), 15);
  report(bits === FORMAT_M[mask], `format information level m mask ${mask}`, bits);
}

for (const version of [7, 8, 9, 10]) {
  const bits = binary(versionBits(version), 18);
  report(bits === VERSION_INFO[version], `version information ${version}`, bits);
}

const samples = [
  '',
  'a',
  'HELLO WORLD',
  'Haya · Nogal · Señal',
  'http://192.168.1.40:8080/pasaporte/PL-1234',
  'http://192.168.1.40:8080/pasaporte/PL-1234?lote=2026-W47&especie=haya',
  'https://gemelo.example.org/pasaporte/PL-0001',
  'Pasaporte de producto: mesa de roble macizo, acabado al aceite natural',
  'Ñandú, pingüino, acción, corazón, árbol, camión, cigüeña',
  '{"id":"PL-1234","especie":"haya","humedad":11.5,"lote":"2026-W47","celda":"CNC"}',
  '🌲🪵 madera certificada',
  '0123456789',
  'ñññññññ',
  'ññññññña',
  'line one\nline two\ttab',
];
for (let v = 1; v <= 10; v++) {
  samples.push('x'.repeat(CAPACITY_M_BYTES[v]));
  if (v < 10) samples.push('y'.repeat(CAPACITY_M_BYTES[v] + 1));
}
samples.push('ñ'.repeat(106) + 'a');
for (const [char, count] of [['0', 16], ['a', 22], ['@', 15], ['@', 58], ['~', 28], ['~', 207], [' ', 28], ['.', 7], ['x', 40], ['-', 164]]) {
  samples.push(char.repeat(count));
}
samples.push(...randomStrings(20, 2026));

const versionsSeen = new Set();
const masksSeen = new Set();
samples.forEach((text, index) => {
  const byteLength = new TextEncoder().encode(text).length;
  const name = `roundtrip ${index} bytes ${byteLength}`;
  try {
    const result = qrMatrix(text);
    check(result.size === result.modules.length, 'size field mismatch');
    check(result.version === expectedVersion(byteLength), `version ${result.version} is not the smallest ${expectedVersion(byteLength)}`);
    structure(result.modules, result.version);
    const decoded = decode(result.modules);
    check(decoded.text === text, 'decoded text differs');
    check(decoded.version === result.version, 'decoded version differs');
    check(decoded.mask === result.mask, 'decoded mask differs');
    const best = bestMask(decoded.raw, decoded.version);
    check(best === result.mask, `mask ${result.mask} is not the lowest penalty mask ${best}`);
    versionsSeen.add(result.version);
    masksSeen.add(result.mask);
    report(true, name, `version ${result.version} mask ${result.mask}`);
  } catch (error) {
    report(false, name, error.message.toLowerCase());
  }
});
const missing = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((v) => !versionsSeen.has(v));
report(missing.length === 0, 'versions 1 to 10 covered', missing.length ? `missing ${missing.join(' ')}` : '');
report(samples.length >= 30, 'at least 30 roundtrip strings', String(samples.length));
console.log(`info masks used ${[...masksSeen].sort().join(' ')}`);

for (const text of ['x'.repeat(214), 'ñ'.repeat(107)]) {
  let message = '';
  try {
    qrMatrix(text);
  } catch (error) {
    message = error instanceof Error ? error.message : '';
  }
  report(message.includes('too long'), `too long text throws bytes ${new TextEncoder().encode(text).length}`);
}

for (const [text, margin] of [['http://192.168.1.40:8080/pasaporte/PL-1234', 4], ['Haya · Nogal · Señal', 2], ['x'.repeat(150), 0]]) {
  try {
    const svg = qrSvg(text, { scale: 3, margin, dark: '#123', light: '#fed' });
    const { modules, size } = qrMatrix(text);
    check(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'svg header missing');
    check(svg.includes(`width="${(size + 2 * margin) * 3}"`), 'svg width wrong');
    check(svg.includes('<rect width') && svg.includes('fill="#fed"') && svg.includes('fill="#123"'), 'svg colors missing');
    const grid = svgGrid(svg, margin);
    check(JSON.stringify(grid) === JSON.stringify(modules), 'svg path differs from matrix');
    report(true, `svg matches matrix margin ${margin}`);
  } catch (error) {
    report(false, `svg matches matrix margin ${margin}`, error.message.toLowerCase());
  }
}

console.log(`passed ${passed} failed ${failed}`);
if (failed > 0) process.exit(1);
