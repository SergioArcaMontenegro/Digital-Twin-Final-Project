// ─────────────────────────────────────────────────────────────────────────────
// Librería compartida de texturas PBR procedurales (albedo, bump/relieve y
// roughness) cacheadas una sola vez para ofrecer calidad fotorrealista en VR
// (Meta Quest 3) manteniendo 72–90 FPS estables y mínimo uso de VRAM.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';

const cache = new Map();

function makeTex(key, w, h, draw, { srgb = true, repeat = [1, 1], anisotropy = 16 } = {}) {
  if (cache.has(key)) return cache.get(key);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  cache.set(key, tex);
  return tex;
}

/** Ruido determinista rápido para vetas, hormigón y metal cepillado. */
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Triplete PBR de hormigón industrial pulido con epoxi (albedo + roughness + bump).
 * Proporciona reflejos especulares realistas bajo las luminarias en VR.
 */
export function getConcreteFloorPBR() {
  const map = makeTex('concrete_map', 512, 512, (ctx, W, H) => {
    ctx.fillStyle = '#adb6bf';
    ctx.fillRect(0, 0, W, H);
    // Variación mineral sutil en manchas grandes (efecto llana mecánica)
    for (let i = 0; i < 48; i++) {
      const x = hash2(i, 1) * W;
      const y = hash2(i, 2) * H;
      const r = 40 + hash2(i, 3) * 85;
      const g = ctx.createRadialGradient(x, y, 4, x, y, r);
      const tone = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(30,41,59,0.048)';
      g.addColorStop(0, tone);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Árido mineral fino
    for (let i = 0; i < 2600; i++) {
      const x = (i * 97 + (i % 13) * 7) % W;
      const y = (i * 193 + (i % 17) * 11) % H;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.055)' : 'rgba(15,23,42,0.045)';
      ctx.fillRect(x, y, 2 + (i % 3), 2 + (i % 2));
    }
    // Juntas de dilatación biseladas
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.28)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(4, 4, W - 8, H - 8);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H);
    ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2);
    ctx.stroke();
  }, { srgb: true, repeat: [32, 14] });

  const roughnessMap = makeTex('concrete_rough', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#929292'; // roughness medio (~0.57) para brillo epoxi realista
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 65; i++) {
      const x = hash2(i, 7) * W;
      const y = hash2(i, 8) * H;
      const r = 18 + hash2(i, 9) * 44;
      const v = 115 + Math.floor(hash2(i, 10) * 65);
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, `rgba(${v},${v},${v},0.45)`);
      g.addColorStop(1, 'rgba(146,146,146,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Juntas más mates
    ctx.strokeStyle = '#d8d8d8';
    ctx.lineWidth = 3;
    ctx.strokeRect(1, 1, W - 2, H - 2);
  }, { srgb: false, repeat: [32, 14] });

  const bumpMap = makeTex('concrete_bump', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 1600; i++) {
      const x = (i * 73) % W;
      const y = (i * 151) % H;
      const v = 110 + (i % 38);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.strokeStyle = '#383838';
    ctx.lineWidth = 3;
    ctx.strokeRect(1, 1, W - 2, H - 2);
    ctx.beginPath();
    ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H);
    ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2);
    ctx.stroke();
  }, { srgb: false, repeat: [32, 14] });

  return { map, roughnessMap, bumpMap };
}

/** Textura de panel sándwich arquitectónico acanalado para muros y secadero. */
export function getCladdingPBR(repeatX = 18, repeatY = 1) {
  const key = `clad_${repeatX}_${repeatY}`;
  const map = makeTex(`${key}_map`, 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#e3e8ee';
    ctx.fillRect(0, 0, W, H);
    // Acanalado arquitectónico vertical
    for (let x = 0; x < W; x += 32) {
      const g = ctx.createLinearGradient(x, 0, x + 32, 0);
      g.addColorStop(0, '#cfd7e0');
      g.addColorStop(0.2, '#eef2f6');
      g.addColorStop(0.55, '#e3e8ee');
      g.addColorStop(0.85, '#d5dde6');
      g.addColorStop(1, '#c7d0db');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 32, H);
    }
    // Juntas horizontales de paneles
    ctx.fillStyle = 'rgba(30, 41, 59, 0.14)';
    ctx.fillRect(0, 84, W, 2);
    ctx.fillRect(0, 170, W, 2);
  }, { srgb: true, repeat: [repeatX, repeatY] });

  const bumpMap = makeTex(`${key}_bump`, 256, 256, (ctx, W, H) => {
    for (let x = 0; x < W; x += 32) {
      const g = ctx.createLinearGradient(x, 0, x + 32, 0);
      g.addColorStop(0, '#555');
      g.addColorStop(0.25, '#ccc');
      g.addColorStop(0.75, '#aaa');
      g.addColorStop(1, '#444');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 32, H);
    }
  }, { srgb: false, repeat: [repeatX, repeatY] });

  return { map, bumpMap };
}

/** Acero cepillado PBR (bump + roughness) para máquinas, robots, conductos y rodillos. */
export function getBrushedMetalPBR() {
  const bumpMap = makeTex('metal_brush_bump', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y++) {
      const v = 112 + Math.floor(hash2(y, 3) * 34);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, W, 1);
    }
    for (let i = 0; i < 420; i++) {
      const x = hash2(i, 11) * W;
      const y = hash2(i, 12) * H;
      const len = 30 + hash2(i, 13) * 90;
      const v = i % 2 === 0 ? 158 : 98;
      ctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
      ctx.fillRect(x, y, len, 1);
    }
  }, { srgb: false, repeat: [2, 2] });

  const roughnessMap = makeTex('metal_brush_rough', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#555555';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 2) {
      const v = 58 + Math.floor(hash2(y, 19) * 52);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, W, 2);
    }
  }, { srgb: false, repeat: [2, 2] });

  return { bumpMap, roughnessMap };
}

/** Micro-textura de pintura industrial powder-coat para robots, cabinas y máquinas. */
export function getPowderCoatBump() {
  return makeTex('powder_bump', 128, 128, (ctx, W, H) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 2400; i++) {
      const x = (i * 47) % W;
      const y = (i * 89) % H;
      const v = 116 + (i % 26);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }, { srgb: false, repeat: [6, 6] });
}

/** Chapa lagrimada antideslizante (diamond plate) para escaleras, muelles y pasarelas. */
export function getDiamondPlatePBR(repeat = [4, 4]) {
  const key = `dp_${repeat[0]}_${repeat[1]}`;
  const bumpMap = makeTex(`${key}_bump`, 128, 128, (ctx, W, H) => {
    ctx.fillStyle = '#505050';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#d8d8d8';
    for (let y = 16; y < H; y += 32) {
      for (let x = 16; x < W; x += 32) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(((x + y) / 32) % 2 === 0 ? Math.PI / 4 : -Math.PI / 4);
        ctx.beginPath();
        ctx.ellipse(0, 0, 10, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }, { srgb: false, repeat });
  return { bumpMap };
}

/** Rejilla metálica fina / policarbonato industrial para los vallados de seguridad de celdas. */
export function getFenceMeshTexture(tint = '#8ea4b8') {
  return makeTex(`fence_${tint}`, 256, 256, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H);
    // Policarbonato ligeramente tintado
    ctx.fillStyle = tint;
    ctx.globalAlpha = 0.14;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    // Malla electrosoldada industrial nítida
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= W; i += 32) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(W, i); ctx.stroke();
    }
    // Franja amarilla de seguridad en el zócalo inferior del panel
    ctx.fillStyle = 'rgba(234, 179, 8, 0.85)';
    ctx.fillRect(0, H - 22, W, 22);
    ctx.fillStyle = '#181c22';
    for (let x = -24; x < W + 24; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, H); ctx.lineTo(x + 14, H);
      ctx.lineTo(x + 28, H - 22); ctx.lineTo(x + 14, H - 22);
      ctx.closePath(); ctx.fill();
    }
  }, { srgb: true, repeat: [1, 1] });
}

/** Franjas de advertencia amarillo/negro reutilizable. */
export function getHazardStripeTexture(repeatX = 2) {
  return makeTex(`hazard_${repeatX}`, 256, 64, (ctx, W, H) => {
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#14181f';
    for (let x = -64; x < W + 64; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, H); ctx.lineTo(x + 24, H);
      ctx.lineTo(x + 56, 0); ctx.lineTo(x + 32, 0);
      ctx.closePath(); ctx.fill();
    }
  }, { srgb: true, repeat: [repeatX, 1] });
}

/**
 * Textura PBR realista de veta de madera (albedo en escala de grises teñible por `material.color`
 * + bumpMap de fibras). Al ser neutra se combina con cualquier especie o barniz sin crear cientos de canvas.
 */
export function getWoodGrainPBR() {
  const map = makeTex('wood_grain_map', 512, 256, (ctx, W, H) => {
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(0, 0, W, H);
    // Bandas onduladas de veta longitudinal
    for (let y = 0; y < H; y++) {
      const wave = Math.sin(y * 0.16) * 0.5 + Math.sin(y * 0.43 + 1.2) * 0.35 + Math.sin(y * 0.05) * 0.4;
      const v = Math.max(175, Math.min(252, Math.round(226 + wave * 24)));
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, W, 1);
    }
    // Fibras finas longitudinales
    for (let i = 0; i < 650; i++) {
      const x = hash2(i, 1) * W;
      const y = hash2(i, 2) * H;
      const len = 60 + hash2(i, 3) * 180;
      const dark = i % 2 === 0;
      ctx.fillStyle = dark ? 'rgba(110,95,80,0.16)' : 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, y, len, 1 + (i % 2));
    }
    // Nudos sutiles
    for (let k = 0; k < 3; k++) {
      const kx = 80 + k * 170;
      const ky = 45 + (k * 73) % (H - 90);
      const g = ctx.createRadialGradient(kx, ky, 2, kx, ky, 18);
      g.addColorStop(0, 'rgba(85,70,55,0.42)');
      g.addColorStop(0.6, 'rgba(120,100,80,0.18)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(kx, ky, 24, 10, 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
  }, { srgb: true, repeat: [1, 1] });

  const bumpMap = makeTex('wood_grain_bump', 256, 128, (ctx, W, H) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y++) {
      const v = Math.round(128 + Math.sin(y * 0.35) * 26 + (hash2(y, 5) - 0.5) * 28);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, W, 1);
    }
  }, { srgb: false, repeat: [1, 1] });

  return { map, bumpMap };
}

/** Textura PBR de corteza rugosa de tronco (albedo neutro + bump profundo). */
export function getBarkPBR() {
  const map = makeTex('bark_map', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#cfcfcf';
    ctx.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 4) {
      const v = 135 + Math.floor(hash2(x, 2) * 95);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, 0, 4, H);
    }
    // Grietas oscuras verticales
    for (let i = 0; i < 160; i++) {
      const x = hash2(i, 4) * W;
      const y = hash2(i, 5) * H;
      const h = 35 + hash2(i, 6) * 95;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(35,28,22,0.58)' : 'rgba(255,255,255,0.16)';
      ctx.fillRect(x, y, 2 + (i % 4), h);
    }
  }, { srgb: true, repeat: [2, 2] });

  const bumpMap = makeTex('bark_bump', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#707070';
    ctx.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 4) {
      const v = 45 + Math.floor(hash2(x, 9) * 165);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, 0, 4, H);
    }
  }, { srgb: false, repeat: [2, 2] });

  return { map, bumpMap };
}

/** Textura de anillos anuales concéntricos para el corte transversal de los troncos. */
export function getLogEndPBR() {
  const map = makeTex('log_end_map', 256, 256, (ctx, W, H) => {
    const cx = W / 2, cy = H / 2;
    ctx.fillStyle = '#ececec';
    ctx.fillRect(0, 0, W, H);
    for (let r = 120; r > 4; r -= 7) {
      ctx.strokeStyle = r % 14 === 0 ? 'rgba(110,85,55,0.45)' : 'rgba(150,120,85,0.22)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Grietas radiales sutiles de secado
    ctx.strokeStyle = 'rgba(70,50,35,0.38)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      const a = i * 1.28 + 0.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * 95, cy + Math.sin(a) * 95);
      ctx.stroke();
    }
  }, { srgb: true, repeat: [1, 1] });
  return { map };
}

/** Textura de listones de madera de europalé industrial. */
export function getPalletWoodPBR() {
  const map = makeTex('pallet_wood_map', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#c29a68';
    ctx.fillRect(0, 0, W, H);
    // 5 tablas paralelas con juntas oscuras
    for (let i = 0; i < 5; i++) {
      const y = i * 51;
      ctx.fillStyle = i % 2 === 0 ? '#c8a06e' : '#b88f5c';
      ctx.fillRect(0, y + 4, W, 44);
      ctx.fillStyle = '#473522';
      ctx.fillRect(0, y, W, 4);
      // Clavos metálicos en extremos y centro
      ctx.fillStyle = '#334155';
      for (const nx of [18, 128, 238]) {
        ctx.beginPath(); ctx.arc(nx, y + 16, 2.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(nx, y + 36, 2.5, 0, Math.PI * 2); ctx.fill();
      }
    }
  }, { srgb: true, repeat: [1, 1] });
  return { map };
}

/** Textura de rejilla metálica de suelo para cabina de barnizado (ATEX). */
export function getGratePBR() {
  const map = makeTex('grate_map', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#1e252e';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#9aa6b4';
    ctx.lineWidth = 4;
    for (let i = 0; i <= W; i += 24) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(W, i); ctx.stroke();
    }
  }, { srgb: true, repeat: [8, 5] });

  const bumpMap = makeTex('grate_bump', 256, 256, (ctx, W, H) => {
    ctx.fillStyle = '#181818';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#ececec';
    ctx.lineWidth = 5;
    for (let i = 0; i <= W; i += 24) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(W, i); ctx.stroke();
    }
  }, { srgb: false, repeat: [8, 5] });

  return { map, bumpMap };
}
