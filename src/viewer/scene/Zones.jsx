// ─────────────────────────────────────────────────────────────────────────────
// Secciones de la planta. Cada zona se dibuja dentro de un grupo con su colocación
// (posición + giro): moverla en el modo edición mueve todo lo que contiene.
// ─────────────────────────────────────────────────────────────────────────────
import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ZONES, PIECE_Y, BAR_BEAM_Y, SIDE_RACK, robotsOfCell } from '../../../shared/zones.js';
import { fmtClock, fmtEur, SHIFTS } from '../../../shared/config.js';
import { live } from '../../net/client.js';
import { useUI } from '../ui.js';
import { ZoneFloor, Fence, HangingSign, FloorLabel, steel } from './common.jsx';
import { RobotArm, RobotCabinet } from './RobotArm.jsx';
import { SawZone, KilnZone, PlanerZone, PalletizerZone, WarehouseZone, DockZone } from './Machines.jsx';
import { DryStoreZone, YardWater, KilnAlarm } from './WoodScene.jsx';
import { ZoneProcessScreen } from './ProcessScreens.jsx';
import {
  getBrushedMetalPBR,
  getConcreteFloorPBR,
  getDiamondPlatePBR,
  getGratePBR,
  getHazardStripeTexture,
  getPowderCoatBump,
  getWoodGrainPBR,
} from './pbrTextures.js';

/** Textura SCADA de alta nitidez para los monitores de la sala de control (cacheada). */
let _scadaTex = null;
function getScadaMonitorTexture() {
  if (_scadaTex) return _scadaTex;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#07111d'; ctx.fillRect(0, 0, 512, 320);
  ctx.fillStyle = '#0ea5e9'; ctx.fillRect(0, 0, 512, 8);
  ctx.fillStyle = '#e2e8f0'; ctx.font = '700 20px "Segoe UI", sans-serif';
  ctx.fillText('SCADA · TELEMETRÍA PLANTA 4.0', 18, 36);
  // Tarjetas KPI
  const cards = [['OEE', '91.4%', '#22c55e'], ['FLUJO', '14.2 u/h', '#38bdf8'], ['ALARMAS', '0 ACT.', '#22c55e']];
  cards.forEach(([k, v, col], i) => {
    const x = 18 + i * 162;
    ctx.fillStyle = '#101d2e'; ctx.fillRect(x, 54, 150, 74);
    ctx.strokeStyle = 'rgba(56,189,248,0.28)'; ctx.strokeRect(x, 54, 150, 74);
    ctx.fillStyle = '#94a3b8'; ctx.font = '600 13px sans-serif'; ctx.fillText(k, x + 12, 76);
    ctx.fillStyle = col; ctx.font = '700 26px sans-serif'; ctx.fillText(v, x + 12, 112);
  });
  // Gráfica de tendencia
  ctx.fillStyle = '#0e1928'; ctx.fillRect(18, 144, 310, 154);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  for (let gy = 170; gy < 290; gy += 30) { ctx.beginPath(); ctx.moveTo(26, gy); ctx.lineTo(320, gy); ctx.stroke(); }
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3; ctx.beginPath();
  [255, 240, 222, 232, 205, 198, 184, 192, 174, 168].forEach((py, idx) => {
    const px = 28 + idx * 32;
    if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 2.5; ctx.beginPath();
  [272, 266, 258, 250, 246, 238, 232, 228, 222, 214].forEach((py, idx) => {
    const px = 28 + idx * 32;
    if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.stroke();
  // Mini mapa de estados de celdas
  ctx.fillStyle = '#0e1928'; ctx.fillRect(342, 144, 152, 154);
  const cells = ['ASE', 'KILN', 'CEP', 'CNC', 'LIJ', 'ENS', 'BAR', 'PAL'];
  cells.forEach((id, i) => {
    const cx = 352 + (i % 2) * 68, cy = 158 + Math.floor(i / 2) * 34;
    ctx.fillStyle = '#16283e'; ctx.fillRect(cx, cy, 60, 26);
    ctx.fillStyle = '#22c55e'; ctx.fillRect(cx, cy, 6, 26);
    ctx.fillStyle = '#e2e8f0'; ctx.font = '700 13px sans-serif'; ctx.fillText(id, cx + 14, cy + 18);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  _scadaTex = tex;
  return tex;
}

const SawZoneWood = () => <><SawZone /><YardWater /></>;
const KilnZoneWood = () => <><KilnZone /><KilnAlarm /></>;

// ── Equipos de las celdas ────────────────────────────────────────────────────
function CncEquipment() {
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  return (
    <group>
      {/* Pórtico de sujeción neumática con cartelas */}
      {[-1.05, 1.05].map((dx) => (
        <group key={dx} position={[dx, 0, -0.75]}>
          <mesh position={[0, 1.25, 0]} castShadow><boxGeometry args={[0.16, 1.02, 0.16]} /><meshStandardMaterial color="#334155" metalness={0.72} roughness={0.3} bumpMap={powderBump} bumpScale={0.002} /></mesh>
          <mesh position={[0, 0.76, 0]}><boxGeometry args={[0.24, 0.06, 0.24]} /><meshStandardMaterial color="#1f2937" metalness={0.78} roughness={0.28} /></mesh>
        </group>
      ))}
      <mesh position={[0, 1.78, -0.75]} castShadow><boxGeometry args={[2.35, 0.16, 0.2]} /><meshStandardMaterial color="#334155" metalness={0.72} roughness={0.3} bumpMap={powderBump} bumpScale={0.002} /></mesh>
      {[-0.6, 0.6].map((dx) => (
        <group key={dx} position={[dx, PIECE_Y + 0.12, -0.32]}>
          <mesh castShadow><boxGeometry args={[0.14, 0.09, 0.22]} /><meshPhysicalMaterial color="#dc2626" metalness={0.38} roughness={0.28} clearcoat={0.7} /></mesh>
          <mesh position={[0, 0.08, -0.05]}><cylinderGeometry args={[0.025, 0.025, 0.1, 12]} /><meshStandardMaterial color="#dce4ee" metalness={0.95} roughness={0.16} bumpMap={metalPbr.bumpMap} /></mesh>
        </group>
      ))}
      {/* Campana de aspiración tronco-piramidal y conducto galvanizado cepillado con bridas */}
      <mesh position={[0, 3.55, 0]} castShadow><boxGeometry args={[2.5, 0.36, 1.65]} /><meshStandardMaterial color="#c4ccd5" metalness={0.82} roughness={0.26} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      <mesh position={[0, 3.92, 0]} rotation={[0, Math.PI / 4, 0]} castShadow><cylinderGeometry args={[0.32, 0.95, 0.42, 4]} /><meshStandardMaterial color="#adb7c2" metalness={0.84} roughness={0.26} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      <mesh position={[0, 6.05, 0]}><cylinderGeometry args={[0.24, 0.24, 4.2, 18]} /><meshStandardMaterial color="#c4ccd5" metalness={0.86} roughness={0.24} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      {[4.3, 6.0, 7.6].map((fy) => (
        <mesh key={fy} position={[0, fy, 0]}><cylinderGeometry args={[0.285, 0.285, 0.055, 18]} /><meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} /></mesh>
      ))}
      {/* Almacén cambiador de herramientas HSK */}
      <group position={[-5.4, 0, 3.4]}>
        <mesh position={[0, 0.6, 0]} castShadow><boxGeometry args={[1.15, 1.2, 0.54]} /><meshPhysicalMaterial color="#252e3a" metalness={0.62} roughness={0.34} clearcoat={0.35} bumpMap={powderBump} bumpScale={0.002} /></mesh>
        <mesh position={[0, 0.08, 0.28]}><boxGeometry args={[1.14, 0.14, 0.02]} /><meshStandardMaterial map={hazardTex} roughness={0.45} /></mesh>
        <mesh position={[0, 1.22, 0]}><boxGeometry args={[1.2, 0.06, 0.58]} /><meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.24} bumpMap={metalPbr.bumpMap} /></mesh>
        {[-0.36, -0.12, 0.12, 0.36].map((x) => (
          <group key={x} position={[x, 1.32, 0]}>
            <mesh><cylinderGeometry args={[0.042, 0.036, 0.16, 14]} /><meshPhysicalMaterial color="#d4ab48" metalness={0.96} roughness={0.2} clearcoat={0.4} /></mesh>
            <mesh position={[0, 0.12, 0]}><cylinderGeometry args={[0.015, 0.015, 0.1, 12]} /><meshStandardMaterial color="#e2e8f0" metalness={0.96} roughness={0.16} /></mesh>
          </group>
        ))}
      </group>
    </group>
  );
}
function LijEquipment() {
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  return (
    <group>
      <mesh position={[0, 3.35, 0]} castShadow><boxGeometry args={[3.3, 0.42, 2.25]} /><meshStandardMaterial color="#c4ccd5" metalness={0.82} roughness={0.26} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      <mesh position={[0, 3.76, 0]} rotation={[0, Math.PI / 4, 0]} castShadow><cylinderGeometry args={[0.36, 1.25, 0.44, 4]} /><meshStandardMaterial color="#adb7c2" metalness={0.84} roughness={0.26} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      <mesh position={[0, 5.95, 0]}><cylinderGeometry args={[0.26, 0.26, 4.2, 18]} /><meshStandardMaterial color="#c4ccd5" metalness={0.86} roughness={0.24} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      {[4.2, 5.9, 7.5].map((fy) => (
        <mesh key={fy} position={[0, fy, 0]}><cylinderGeometry args={[0.305, 0.305, 0.055, 18]} /><meshStandardMaterial color="#334155" metalness={0.82} roughness={0.28} /></mesh>
      ))}
      <group position={[5.2, 0, -3.6]}>
        <mesh position={[0, 0.55, 0]} castShadow><boxGeometry args={[0.84, 1.1, 0.84]} /><meshPhysicalMaterial color="#252e3a" metalness={0.6} roughness={0.34} clearcoat={0.35} bumpMap={powderBump} bumpScale={0.002} /></mesh>
        <mesh position={[0, 1.12, 0]}><boxGeometry args={[0.88, 0.04, 0.88]} /><meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.24} bumpMap={metalPbr.bumpMap} /></mesh>
        {[0, 1, 2, 3].map((i) => <mesh key={i} position={[0, 1.16 + i * 0.032, 0]}><cylinderGeometry args={[0.13, 0.13, 0.022, 20]} /><meshStandardMaterial color="#8a5a32" roughness={0.94} bumpMap={powderBump} bumpScale={0.006} /></mesh>)}
      </group>
    </group>
  );
}
function EnsEquipment() {
  const wood = useMemo(() => getWoodGrainPBR(), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  return (
    <group>
      {robotsOfCell('ENS').map((r) => {
        const rx = r.local[0] + (r.index === 2 ? 0.8 : 0), rz = r.local[2] + r.side * SIDE_RACK.dz;
        return (
          <group key={r.id} position={[rx, 0, rz]}>
            <mesh position={[0, SIDE_RACK.y / 2, 0]} castShadow><boxGeometry args={[0.9, SIDE_RACK.y, 0.8]} /><meshPhysicalMaterial color="#1d5b9c" metalness={0.46} roughness={0.32} clearcoat={0.5} bumpMap={powderBump} bumpScale={0.002} /></mesh>
            {[0, 1, 2, 3, 4].map((i) => (
              <mesh key={i} position={[0, SIDE_RACK.y + 0.012 + i * 0.022, 0]} castShadow>
                <boxGeometry args={[0.52, 0.018, 0.74]} />
                <meshStandardMaterial color="#e2c497" map={wood.map} bumpMap={wood.bumpMap} bumpScale={0.01} roughness={0.62} />
              </mesh>
            ))}
          </group>
        );
      })}
      {/* Alimentador vibratorio de tornillería en acero inoxidable */}
      <group position={[5.2, 0, 3.6]}>
        <mesh position={[0, 0.7, 0]} castShadow><boxGeometry args={[0.7, 1.4, 0.7]} /><meshPhysicalMaterial color="#dce2e8" metalness={0.34} roughness={0.3} clearcoat={0.55} bumpMap={powderBump} bumpScale={0.002} /></mesh>
        <mesh position={[0, 1.55, 0]} castShadow><cylinderGeometry args={[0.28, 0.14, 0.35, 20]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
        <mesh position={[0, 1.75, 0]}><cylinderGeometry args={[0.3, 0.3, 0.04, 20]} /><meshStandardMaterial color="#d4ab48" metalness={0.94} roughness={0.22} /></mesh>
      </group>
    </group>
  );
}
function VarnishBooth() {
  const [L, W, H] = ZONES.BAR.geo.booth;
  const grate = useMemo(() => getGratePBR(), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const glass = { color: '#cde6f6', transparent: true, opacity: 0.17, metalness: 0.16, roughness: 0.06, clearcoat: 0.92, clearcoatRoughness: 0.05, depthWrite: false, side: THREE.DoubleSide };
  const frame = { color: '#222b36', metalness: 0.72, roughness: 0.3, bumpMap: powderBump, bumpScale: 0.002 };
  const edges = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) edges.push([sx * L / 2, H / 2, sz * W / 2, 0.11, H, 0.11]);
  for (const sz of [-1, 1]) edges.push([0, H, sz * W / 2, L, 0.13, 0.13]);
  for (const sz of [-1, 1]) edges.push([0, 0.08, sz * W / 2, L, 0.16, 0.12]);
  for (const sx of [-1, 1]) edges.push([sx * L / 2, H, 0, 0.13, 0.13, W]);
  for (let i = -2; i <= 2; i++) for (const sz of [-1, 1]) edges.push([i * L / 6, H / 2, sz * W / 2, 0.065, H, 0.065]);
  return (
    <group>
      <mesh position={[0, H / 2, W / 2]}><planeGeometry args={[L, H]} /><meshPhysicalMaterial {...glass} /></mesh>
      <mesh position={[0, H / 2, -W / 2]}><planeGeometry args={[L, H]} /><meshPhysicalMaterial {...glass} /></mesh>
      {[-1, 1].map((sx) => (
        <group key={sx}>
          {[-1, 1].map((sz) => <mesh key={sz} position={[sx * L / 2, H / 2, sz * (W / 4 + 0.8)]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[W / 2 - 1.6, H]} /><meshPhysicalMaterial {...glass} /></mesh>)}
          <mesh position={[sx * L / 2, H - 0.75, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[3.2, 1.5]} /><meshPhysicalMaterial {...glass} /></mesh>
        </group>
      ))}
      {edges.map(([ex, ey, ez, w, h, d], i) => <mesh key={i} position={[ex, ey, ez]} castShadow><boxGeometry args={[w, h, d]} /><meshStandardMaterial {...frame} /></mesh>)}
      {/* Plénum de impulsión de aire filtrado + conductos de extracción superiores */}
      <mesh position={[0, H + 0.42, 0]}><boxGeometry args={[L, 0.72, W]} /><meshStandardMaterial color="#f1f5f9" transparent opacity={0.18} roughness={0.35} depthWrite={false} /></mesh>
      {[-1, 1].map((s) => <mesh key={s} position={[0, H + 0.42, s * (W / 2 - 0.28)]} castShadow><boxGeometry args={[L, 0.72, 0.56]} /><meshStandardMaterial color="#dce3ea" roughness={0.34} metalness={0.48} bumpMap={metalPbr.bumpMap} /></mesh>)}
      {[-3.2, 3.2].map((dx) => (
        <mesh key={`bd-${dx}`} position={[dx, H + 1.8, 0]}><cylinderGeometry args={[0.32, 0.34, 2.2, 18]} /><meshStandardMaterial color="#b8c2cc" metalness={0.85} roughness={0.24} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
      ))}
      {/* Rejilla metálica ATEX de extracción inferior */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]} receiveShadow>
        <planeGeometry args={[L - 0.4, W - 0.4]} />
        <meshStandardMaterial map={grate.map} bumpMap={grate.bumpMap} bumpScale={0.025} metalness={0.76} roughness={0.34} />
      </mesh>
      {/* Luminarias LED estancas ATEX en el interior de la cabina */}
      {[-1, 1].map((sz) => (
        <mesh key={`led-${sz}`} position={[0, H - 0.06, sz * (W / 2 - 0.35)]}>
          <boxGeometry args={[L - 1.4, 0.04, 0.14]} />
          <meshStandardMaterial color="#ffffff" emissive="#e0f2fe" emissiveIntensity={1.8} toneMapped={false} />
        </mesh>
      ))}
      {robotsOfCell('BAR').map((r) => (
        <group key={r.id}>
          <mesh position={[0, BAR_BEAM_Y + 0.18, r.local[2]]} castShadow><boxGeometry args={[L - 0.4, 0.3, 0.42]} /><meshStandardMaterial color="#6e7782" metalness={0.78} roughness={0.28} bumpMap={metalPbr.bumpMap} /></mesh>
          <mesh position={[r.local[0], BAR_BEAM_Y + 0.02, r.local[2]]}><boxGeometry args={[0.9, 0.06, 0.9]} /><meshStandardMaterial color="#334155" metalness={0.82} roughness={0.26} /></mesh>
          {[-1, 1].map((sx) => <mesh key={sx} position={[sx * (L / 2 - 0.4), (BAR_BEAM_Y + H) / 2 + 0.1, r.local[2]]}><boxGeometry args={[0.2, H - BAR_BEAM_Y + 0.2, 0.2]} /><meshStandardMaterial color="#6e7782" metalness={0.76} roughness={0.3} /></mesh>)}
        </group>
      ))}
    </group>
  );
}

/** Baliza de estado de la celda (verde marcha · ámbar espera · rojo avería · azul mantenimiento). */
function LightTower({ cellId, at }) {
  const lamps = useRef([]);
  useFrame(({ clock }) => {
    const tk = live.tick; if (!tk) return;
    const rs = Object.values(tk.robots).filter((r) => r.cellId === cellId);
    const fault = rs.some((r) => r.status === 'FAULT'), maint = rs.some((r) => r.status === 'MAINT'), stopped = rs.some((r) => r.status === 'STOP');
    const w = tk.line.work?.[cellId];
    const run = w && w.kind && !w.done;
    const blink = Math.sin(clock.elapsedTime * 7) > 0;
    const on = [fault && blink, !fault && (!run || stopped), run && !fault && !stopped, maint];
    lamps.current.forEach((m, i) => { if (m) m.emissiveIntensity = on[i] ? 2.4 : 0.06; });
  });
  const colors = ['#ff3030', '#ffb020', '#29d36a', '#2f8cff'];
  return (
    <group position={[at[0], 0, at[1]]}>
      <mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.1, 0.12, 0.04, 14]} /><meshStandardMaterial color="#1f2937" metalness={0.8} roughness={0.3} /></mesh>
      <mesh position={[0, 1.2, 0]}><cylinderGeometry args={[0.03, 0.034, 2.4, 12]} /><meshStandardMaterial {...steel} /></mesh>
      <mesh position={[0, 3.04, 0]}><cylinderGeometry args={[0.072, 0.072, 0.04, 16]} /><meshStandardMaterial color="#111827" metalness={0.6} roughness={0.35} /></mesh>
      {colors.map((c, i) => (
        <group key={c} position={[0, 2.95 - i * 0.16, 0]}>
          <mesh>
            <cylinderGeometry args={[0.07, 0.07, 0.13, 18]} />
            <meshPhysicalMaterial ref={(r) => { lamps.current[i] = r; }} color={c} emissive={c} emissiveIntensity={0.06} roughness={0.14} clearcoat={0.9} toneMapped={false} />
          </mesh>
          <mesh position={[0, -0.075, 0]}><cylinderGeometry args={[0.073, 0.073, 0.022, 16]} /><meshStandardMaterial color="#111827" metalness={0.6} roughness={0.35} /></mesh>
        </group>
      ))}
    </group>
  );
}

function RobotCell({ id }) {
  const robots = robotsOfCell(id);
  const cabinets = robots.map((r, i) => [2.2 + i * 2.2, r.side * (id === 'BAR' ? 5.25 : 4.9)]);
  return (
    <group>
      {id === 'CNC' && <CncEquipment />}
      {id === 'LIJ' && <LijEquipment />}
      {id === 'ENS' && <EnsEquipment />}
      {id === 'BAR' && <VarnishBooth />}
      {robots.map((r) => <RobotArm key={r.id} def={r} />)}
      {robots.map((r, i) => <RobotCabinet key={r.id} def={r} at={cabinets[i]} />)}
      <LightTower cellId={id} at={[-6.9, 5.35]} />
    </group>
  );
}

// ── Base de AGVs, sala de control y taller ───────────────────────────────────
function AgvBase() {
  const G = ZONES.AGVB.geo;
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  return (
    <group>
      {G.chargers.map((x, i) => (
        <group key={x} position={[x, 0, 0.15]}>
          {/* Plaza delimitada y bobina de carga inductiva luminosa en el suelo */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}><planeGeometry args={[1.6, 2.6]} /><meshStandardMaterial color="#0ea5e9" transparent opacity={0.18} /></mesh>
          <mesh position={[0, 0.012, -0.35]} receiveShadow><boxGeometry args={[0.92, 0.024, 0.92]} /><meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} /></mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.026, -0.35]}>
            <ringGeometry args={[0.24, 0.34, 28]} />
            <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.5} toneMapped={false} />
          </mesh>
          {/* Tope de rueda con franjas de seguridad */}
          <mesh position={[0, 0.045, -1.52]} castShadow><boxGeometry args={[1.15, 0.09, 0.12]} /><meshStandardMaterial map={hazardTex} roughness={0.45} /></mesh>
          {/* Estación cargadora rápida clearcoat + contactos + OLED */}
          <mesh position={[0, 0.06, -1.95]} castShadow><boxGeometry args={[0.62, 0.12, 0.42]} /><meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.32} /></mesh>
          <mesh position={[0, 0.62, -1.95]} castShadow><boxGeometry args={[0.56, 1.04, 0.34]} /><meshPhysicalMaterial color="#edf2f7" metalness={0.28} roughness={0.26} clearcoat={0.72} bumpMap={powderBump} bumpScale={0.002} /></mesh>
          <mesh position={[0, 1.16, -1.95]}><boxGeometry args={[0.56, 0.045, 0.34]} /><meshStandardMaterial color="#0ea5e9" emissive="#38bdf8" emissiveIntensity={1.6} toneMapped={false} /></mesh>
          <mesh position={[0, 0.88, -1.77]}><boxGeometry args={[0.34, 0.16, 0.02]} /><meshStandardMaterial color="#071524" emissive="#38bdf8" emissiveIntensity={1.2} toneMapped={false} /></mesh>
          {[-0.12, 0.12].map((cx) => (
            <mesh key={cx} position={[cx, 0.28, -1.75]}><boxGeometry args={[0.08, 0.14, 0.08]} /><meshStandardMaterial color="#d4ab48" metalness={0.95} roughness={0.2} bumpMap={metalPbr.bumpMap} /></mesh>
          ))}
          <FloorLabel text={`C${i + 1}`} position={[0, 0.012, 1.0]} height={0.35} color="#2f8cff" />
        </group>
      ))}
    </group>
  );
}

function VideoWall() {
  const { canvas, texture } = useMemo(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 640;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 16;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    return { canvas, texture };
  }, []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  useEffect(() => () => texture.dispose(), [texture]);
  const last = useRef(0);
  useFrame(({ clock }) => {
    if (clock.elapsedTime - last.current < 0.5) return;
    last.current = clock.elapsedTime;
    const tk = live.tick; if (!tk) return;
    const h = tk.hud || {};
    const ctx = canvas.getContext('2d');
    const W = 1280, H = 640;
    ctx.fillStyle = '#0b1118'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(40, 118, W - 80, 1.5);

    ctx.fillStyle = '#f8fafc'; ctx.font = '700 40px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('GEMELO DIGITAL · PLANTA DE MADERA', 40, 62);
    ctx.fillStyle = '#8b9bb0'; ctx.font = '500 24px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`${fmtClock(tk.t)} · turno de ${SHIFTS[h.shift]?.name.toLowerCase() || ''} · ×${tk.speed}`, 40, 102);

    const produced = Object.values(h.produced || {}).reduce((a, b) => a + b, 0);
    const tiles = [
      ['CAJA', fmtEur(h.cash || 0), (h.cash || 0) >= 0 ? '#22c55e' : '#ef4444'],
      ['UDS. TURNO', `${h.shiftUnits || 0}`, '#f8fafc'],
      ['PEDIDOS ABIERTOS', `${h.openOrders || 0}`, '#38bdf8'],
      ['PARADAS NO PROG.', `${h.unplanned || 0}`, h.unplanned ? '#ef4444' : '#22c55e'],
    ];
    tiles.forEach(([t, v, c], i) => {
      const x = 40 + i * 304;
      ctx.fillStyle = '#131c26';
      ctx.beginPath(); ctx.roundRect(x, 142, 286, 128, 14); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#8b9bb0'; ctx.font = '600 19px "Segoe UI", system-ui, sans-serif'; ctx.fillText(t, x + 20, 176);
      ctx.fillStyle = c; ctx.font = '700 44px "Segoe UI", system-ui, sans-serif'; ctx.fillText(v, x + 20, 240);
    });
    Object.values(tk.robots).forEach((r, i) => {
      const x = 40 + (i % 5) * 244, y = 298 + Math.floor(i / 5) * 114;
      const c = r.status === 'FAULT' ? '#ef4444' : r.status === 'MAINT' ? '#38bdf8' : r.status === 'STOP' ? '#f59e0b' : r.temp > 85 ? '#f59e0b' : '#22c55e';
      ctx.fillStyle = '#131c26';
      ctx.beginPath(); ctx.roundRect(x, y, 228, 96, 12); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(x, y, 6, 96, 3); ctx.fill();
      ctx.fillStyle = '#f8fafc'; ctx.font = '700 24px "Segoe UI", system-ui, sans-serif'; ctx.fillText(r.id, x + 20, y + 38);
      ctx.fillStyle = '#94a3b8'; ctx.font = '500 20px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`${r.temp.toFixed(0)} °C · ${Math.round(r.wear * 100)}% desg.`, x + 20, y + 74);
    });
    ctx.fillStyle = '#94a3b8'; ctx.font = '500 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`Producido total: ${produced} uds · ${tk.line.blocked ? `Línea: ${tk.line.blocked}` : 'Línea operativa en marcha'}`, 40, 588);
    texture.needsUpdate = true;
  });
  return (
    <group>
      <mesh castShadow>
        <boxGeometry args={[6.72, 3.52, 0.09]} />
        <meshStandardMaterial color="#a6b0bc" metalness={0.84} roughness={0.24} bumpMap={metalPbr.bumpMap} />
      </mesh>
      <mesh>
        <boxGeometry args={[6.62, 3.42, 0.096]} />
        <meshStandardMaterial color="#0f151e" metalness={0.55} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0, 0.052]}>
        <planeGeometry args={[6.4, 3.2]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, -0.052]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[6.4, 3.2]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

function ControlRoom() {
  const h = ZONES.CTRL.elevated;
  const conc = useMemo(() => getConcreteFloorPBR(), []);
  const dp = useMemo(() => getDiamondPlatePBR([2, 1]), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const scadaTex = useMemo(() => getScadaMonitorTexture(), []);
  const glass = { color: '#d4ecfb', transparent: true, opacity: 0.2, metalness: 0.18, roughness: 0.06, clearcoat: 0.95, clearcoatRoughness: 0.05, depthWrite: false, side: THREE.DoubleSide };
  const mullion = { color: '#242e3b', metalness: 0.78, roughness: 0.28, bumpMap: metalPbr.bumpMap };
  return (
    <group>
      {/* Planta baja de hormigón arquitectónico grafito texturizado */}
      <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[9, h, 7]} />
        <meshStandardMaterial color="#465260" roughnessMap={conc.roughnessMap} bumpMap={conc.bumpMap} bumpScale={0.015} metalness={0.18} roughness={0.78} />
      </mesh>
      {/* Moldura arquitectónica perimetral de acero cepillado */}
      <mesh position={[0, h + 0.04, 0]} receiveShadow><boxGeometry args={[8.85, 0.08, 6.85]} /><meshStandardMaterial color="#cbd5e1" roughness={0.68} /></mesh>
      <mesh position={[0, h + 0.12, 0]}><boxGeometry args={[9.18, 0.24, 7.18]} /><meshStandardMaterial color="#252f3c" metalness={0.76} roughness={0.3} bumpMap={metalPbr.bumpMap} /></mesh>
      <mesh position={[0, h + 1.5, -3.5]}><planeGeometry args={[8.9, 2.76]} /><meshPhysicalMaterial {...glass} /></mesh>
      <mesh position={[0, h + 1.5, 3.5]} rotation={[0, Math.PI, 0]}><planeGeometry args={[8.9, 2.76]} /><meshPhysicalMaterial {...glass} /></mesh>
      <mesh position={[-4.5, h + 1.5, 0]} rotation={[0, -Math.PI / 2, 0]}><planeGeometry args={[6.9, 2.76]} /><meshPhysicalMaterial {...glass} /></mesh>
      <mesh position={[4.5, h + 1.5, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[6.9, 2.76]} /><meshPhysicalMaterial {...glass} /></mesh>
      {/* Cubierta con visera arquitectónica e iluminación LED interior */}
      <mesh position={[0, h + 3.05, 0]} castShadow><boxGeometry args={[9.44, 0.18, 7.44]} /><meshPhysicalMaterial color="#e8edf2" metalness={0.28} roughness={0.36} clearcoat={0.4} /></mesh>
      {[-2.2, 2.2].map((lx) => (
        <mesh key={`cled-${lx}`} position={[lx, h + 2.94, 0]}>
          <boxGeometry args={[2.8, 0.03, 0.35]} />
          <meshStandardMaterial color="#ffffff" emissive="#e0f2fe" emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
      ))}
      {/* Montantes de aluminio anodizado en esquinas y paños */}
      {[-4.5, -1.5, 1.5, 4.5].map((x) => [-3.5, 3.5].map((z) => (
        <mesh key={`m${x}${z}`} position={[x, h + 1.5, z]}><boxGeometry args={[0.08, 2.95, 0.08]} /><meshStandardMaterial {...mullion} /></mesh>
      )))}
      {[-1.2, 1.2].map((z) => [-4.5, 4.5].map((x) => (
        <mesh key={`s${x}${z}`} position={[x, h + 1.5, z]}><boxGeometry args={[0.08, 2.95, 0.08]} /><meshStandardMaterial {...mullion} /></mesh>
      )))}
      {/* Consola ergonómica de operadores con 3 monitores SCADA de alta nitidez */}
      <mesh position={[0, h + 0.43, -1.6]} castShadow><boxGeometry args={[5.4, 0.82, 0.96]} /><meshStandardMaterial color="#1f2937" metalness={0.35} roughness={0.46} /></mesh>
      <mesh position={[0, h + 0.86, -1.6]}><boxGeometry args={[5.52, 0.05, 1.06]} /><meshPhysicalMaterial color="#334155" metalness={0.28} roughness={0.32} clearcoat={0.5} /></mesh>
      {[-1.65, 0, 1.65].map((dx) => (
        <group key={dx} position={[dx, h + 1.26, -1.85]} rotation={[0.14, 0, 0]}>
          <mesh><boxGeometry args={[1.32, 0.78, 0.045]} /><meshStandardMaterial color="#10161e" metalness={0.62} roughness={0.3} /></mesh>
          <mesh position={[0, 0, 0.026]}><planeGeometry args={[1.24, 0.72]} /><meshBasicMaterial map={scadaTex} toneMapped={false} /></mesh>
          <mesh position={[0, -0.42, -0.02]}><boxGeometry args={[0.08, 0.24, 0.06]} /><meshStandardMaterial color="#64748b" metalness={0.85} roughness={0.25} /></mesh>
        </group>
      ))}
      {/* Sillas ergonómicas de operadores */}
      {[-1.5, 0, 1.5].map((dx) => (
        <group key={`ch-${dx}`} position={[dx, h, -0.65]}>
          <mesh position={[0, 0.44, 0]}><boxGeometry args={[0.46, 0.08, 0.46]} /><meshStandardMaterial color="#1e293b" roughness={0.75} /></mesh>
          <mesh position={[0, 0.78, 0.2]}><boxGeometry args={[0.44, 0.62, 0.08]} /><meshStandardMaterial color="#1e293b" roughness={0.75} /></mesh>
          <mesh position={[0, 0.22, 0]}><cylinderGeometry args={[0.04, 0.04, 0.42, 12]} /><meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.2} /></mesh>
          <mesh position={[0, 0.04, 0]}><cylinderGeometry args={[0.26, 0.28, 0.04, 10]} /><meshStandardMaterial color="#334155" metalness={0.7} roughness={0.35} /></mesh>
        </group>
      ))}
      {/* Escalera metálica con peldaños de chapa lagrimada y barandilla clearcoat amarilla */}
      {Array.from({ length: 10 }, (_, i) => (
        <mesh key={i} position={[5.2, 0.16 + i * 0.32, -3.2 + i * 0.32]} castShadow receiveShadow>
          <boxGeometry args={[1.2, 0.07, 0.34]} />
          <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.32} bumpMap={dp.bumpMap} bumpScale={0.015} />
        </mesh>
      ))}
      {[4.56, 5.84].map((sx) => (
        <group key={`str-${sx}`}>
          <mesh position={[sx, 1.65, -1.75]} rotation={[-Math.PI / 4, 0, 0]} castShadow>
            <boxGeometry args={[0.08, 0.18, 4.6]} />
            <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.3} bumpMap={metalPbr.bumpMap} />
          </mesh>
          <mesh position={[sx, 2.55, -1.75]} rotation={[-Math.PI / 4, 0, 0]}>
            <boxGeometry args={[0.05, 0.05, 4.6]} />
            <meshPhysicalMaterial color="#eab308" metalness={0.35} roughness={0.28} clearcoat={0.7} />
          </mesh>
          {[0, 4, 9].map((pi) => (
            <mesh key={pi} position={[sx, 0.62 + pi * 0.32, -3.2 + pi * 0.32]}>
              <boxGeometry args={[0.045, 0.92, 0.045]} />
              <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.32} />
            </mesh>
          ))}
        </group>
      ))}
      {/* VideoWall panorámico doble cara (textura única compartida) */}
      <group position={[0, h + 4.82, -3.55]} rotation={[0, Math.PI, 0]}>
        <VideoWall />
      </group>
    </group>
  );
}

function Workshop() {
  const wood = useMemo(() => getWoodGrainPBR(), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  return (
    <group>
      {/* Banco de trabajo pesado con cajonera, encimera de haya y tornillo de banco */}
      <mesh position={[0, 0.45, -1.9]} castShadow receiveShadow>
        <boxGeometry args={[6.4, 0.9, 1.0]} />
        <meshStandardMaterial color="#334155" metalness={0.58} roughness={0.38} bumpMap={powderBump} bumpScale={0.002} />
      </mesh>
      {[-2.2, 0, 2.2].map((dx) => (
        <group key={`dr-${dx}`} position={[dx, 0.45, -1.39]}>
          {[0.24, 0, -0.24].map((dy) => (
            <mesh key={dy} position={[0, dy, 0]}><boxGeometry args={[1.6, 0.03, 0.03]} /><meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.2} /></mesh>
          ))}
        </group>
      ))}
      <mesh position={[0, 0.93, -1.9]} castShadow receiveShadow>
        <boxGeometry args={[6.48, 0.06, 1.06]} />
        <meshStandardMaterial color="#b08454" map={wood.map} bumpMap={wood.bumpMap} bumpScale={0.015} roughness={0.58} />
      </mesh>
      {/* Osciloscopio de diagnóstico sobre el banco */}
      <group position={[-1.6, 1.14, -1.85]}>
        <mesh castShadow><boxGeometry args={[0.56, 0.36, 0.32]} /><meshStandardMaterial color="#dce2e8" metalness={0.35} roughness={0.38} /></mesh>
        <mesh position={[-0.08, 0.02, 0.165]}><planeGeometry args={[0.3, 0.22]} /><meshStandardMaterial color="#052e16" emissive="#22c55e" emissiveIntensity={1.2} toneMapped={false} /></mesh>
      </group>
      {/* Tornillo de banco */}
      <mesh position={[1.9, 1.04, -1.55]} castShadow><boxGeometry args={[0.26, 0.18, 0.34]} /><meshPhysicalMaterial color="#1d4ed8" metalness={0.55} roughness={0.32} clearcoat={0.55} /></mesh>
      {/* Panel portaherramientas azul con llaves cromadas */}
      <mesh position={[0, 1.82, -2.4]} castShadow><boxGeometry args={[6.4, 1.6, 0.06]} /><meshPhysicalMaterial color="#1d5b9c" metalness={0.42} roughness={0.34} clearcoat={0.45} bumpMap={powderBump} bumpScale={0.002} /></mesh>
      {[-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((x, idx) => (
        <mesh key={x} position={[x, 1.82, -2.34]} rotation={[0, 0, idx % 2 ? 0.08 : -0.08]}>
          <boxGeometry args={[0.07, 0.38 + (idx % 3) * 0.08, 0.04]} />
          <meshStandardMaterial color="#d4dce5" metalness={0.95} roughness={0.18} bumpMap={metalPbr.bumpMap} />
        </mesh>
      ))}
      {/* Reductora industrial de repuesto (clearcoat naranja + eje cepillado) */}
      <group position={[2.4, 0, 1.0]}>
        <mesh position={[0, 0.4, 0]} castShadow><boxGeometry args={[0.82, 0.8, 0.82]} /><meshStandardMaterial color="#2b333d" metalness={0.68} roughness={0.36} bumpMap={powderBump} /></mesh>
        <mesh position={[0, 1.04, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.28, 0.28, 0.44, 24]} /><meshPhysicalMaterial color="#f97316" metalness={0.42} roughness={0.26} clearcoat={0.78} /></mesh>
        <mesh position={[0, 1.04, 0.32]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.08, 0.08, 0.24, 16]} /><meshStandardMaterial color="#e2e8f0" metalness={0.95} roughness={0.18} bumpMap={metalPbr.bumpMap} /></mesh>
      </group>
      {/* Bidones de lubricante hidráulico */}
      {[[1.3, 1.35, '#2563eb'], [1.9, 1.65, '#eab308']].map(([dx, dz, col], i) => (
        <mesh key={`drm-${i}`} position={[dx, 0.46, dz]} castShadow>
          <cylinderGeometry args={[0.28, 0.28, 0.92, 20]} />
          <meshPhysicalMaterial color={col} metalness={0.45} roughness={0.3} clearcoat={0.65} />
        </mesh>
      ))}
      {/* Estantería de repuestos y gavetas rojas */}
      <group position={[-2.6, 0, 1.2]}>
        {[[-0.58, -0.28], [0.58, -0.28], [-0.58, 0.28], [0.58, 0.28]].map(([px, pz], idx) => (
          <mesh key={`sh-${idx}`} position={[px, 0.9, pz]}><boxGeometry args={[0.05, 1.8, 0.05]} /><meshStandardMaterial color="#475569" metalness={0.78} roughness={0.3} /></mesh>
        ))}
        {[0.3, 0.9, 1.5].map((y) => <mesh key={y} position={[0, y, 0]} castShadow><boxGeometry args={[1.2, 0.05, 0.6]} /><meshStandardMaterial color="#94a3b8" metalness={0.78} roughness={0.28} bumpMap={metalPbr.bumpMap} /></mesh>)}
        {[0.3, 0.9].map((y) => [-0.28, 0.28].map((bx) => (
          <mesh key={`b${y}${bx}`} position={[bx, y + 0.17, 0]} castShadow><boxGeometry args={[0.46, 0.28, 0.42]} /><meshPhysicalMaterial color="#dc2626" metalness={0.2} roughness={0.34} clearcoat={0.55} /></mesh>
        )))}
      </group>
    </group>
  );
}

// ── Carcasa de cada zona ─────────────────────────────────────────────────────
const CONTENT = {
  ASE: SawZoneWood, KILN: KilnZoneWood, CEP: PlanerZone, PAL: PalletizerZone, ALM: WarehouseZone, DOCK: DockZone,
  AGVB: AgvBase, CTRL: ControlRoom, MANT: Workshop, SEC: DryStoreZone,
};
const FENCE = {
  CNC: { gaps: [['w', -1.3, 1.3], ['e', -1.3, 1.3], ['n', -6.8, -4.6]], tint: '#d0743a' },
  LIJ: { gaps: [['w', -1.3, 1.3], ['e', -1.3, 1.3], ['n', -6.8, -4.6]] },
  ENS: { gaps: [['w', -1.3, 1.3], ['e', -1.3, 1.3], ['n', -6.8, -4.6]] },
  PAL: { gaps: [['w', -1.3, 1.3], ['s', -1.1, 1.1], ['e', -1.1, 1.1], ['s', -5.6, -3.6]], curtains: [[0, 5.75]] },
};

const Zone = memo(function Zone({ z, invalid, selected }) {
  const { def, pl } = z;
  const Content = CONTENT[z.id];
  const [lx, lz] = def.size;
  const fence = FENCE[z.id];
  const editing = useUI((s) => s.edit);
  return (
    <group position={[pl.x, 0, pl.z]} rotation={[0, pl.rot * Math.PI / 2, 0]}>
      <ZoneFloor lx={lx} lz={lz} color={def.color} label={def.name.toUpperCase()} opacity={editing ? 0.32 : 0.16} />
      {fence && <Fence cx={0} cz={0} lx={lx} lz={lz} gaps={fence.gaps} tint={fence.tint} curtains={fence.curtains} />}
      {def.cell && <RobotCell id={z.id} />}
      {Content && <Content />}
      <ZoneProcessScreen zoneId={z.id} />
      {(def.station || z.id === 'KILN' || z.id === 'ASE') && <HangingSign text={`${z.id} · ${def.short}`} position={[0, z.id === 'KILN' ? 9.2 : 7.4, lz / 2]} />}
      {editing && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
          <planeGeometry args={[lx, lz]} />
          <meshBasicMaterial color={invalid ? '#ff3b30' : selected ? '#2f8cff' : def.movable ? '#ffffff' : '#888'} transparent opacity={invalid ? 0.35 : selected ? 0.3 : 0.08} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}, (a, b) => a.invalid === b.invalid && a.selected === b.selected && a.z.pl.x === b.z.pl.x && a.z.pl.z === b.z.pl.z && a.z.pl.rot === b.z.pl.rot);

export function Zones({ plant }) {
  const editZone = useUI((s) => s.editZone);
  const bad = useMemo(() => new Set(plant.errors.flatMap((e) => [e.zone, e.other].filter(Boolean))), [plant]);
  return Object.values(plant.zones).map((z) => <Zone key={z.id} z={z} invalid={bad.has(z.id)} selected={editZone === z.id} />);
}
