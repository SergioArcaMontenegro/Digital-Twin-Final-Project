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

const SawZoneWood = () => <><SawZone /><YardWater /></>;
const KilnZoneWood = () => <><KilnZone /><KilnAlarm /></>;

// ── Equipos de las celdas ────────────────────────────────────────────────────
function CncEquipment() {
  return (
    <group>
      {/* Pórtico de sujeción neumática con cartelas */}
      {[-1.05, 1.05].map((dx) => (
        <group key={dx} position={[dx, 0, -0.75]}>
          <mesh position={[0, 1.25, 0]} castShadow><boxGeometry args={[0.16, 1.02, 0.16]} /><meshStandardMaterial color="#334155" metalness={0.68} roughness={0.34} /></mesh>
          <mesh position={[0, 0.76, 0]}><boxGeometry args={[0.24, 0.06, 0.24]} /><meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.3} /></mesh>
        </group>
      ))}
      <mesh position={[0, 1.78, -0.75]} castShadow><boxGeometry args={[2.35, 0.16, 0.2]} /><meshStandardMaterial color="#334155" metalness={0.68} roughness={0.34} /></mesh>
      {[-0.6, 0.6].map((dx) => (
        <group key={dx} position={[dx, PIECE_Y + 0.12, -0.32]}>
          <mesh castShadow><boxGeometry args={[0.14, 0.09, 0.22]} /><meshStandardMaterial color="#dc2626" metalness={0.35} roughness={0.4} /></mesh>
          <mesh position={[0, 0.08, -0.05]}><cylinderGeometry args={[0.025, 0.025, 0.1, 10]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} /></mesh>
        </group>
      ))}
      {/* Campana de aspiración tronco-piramidal y conducto con bridas */}
      <mesh position={[0, 3.55, 0]} castShadow><boxGeometry args={[2.5, 0.36, 1.65]} /><meshStandardMaterial color="#b8c0c8" metalness={0.74} roughness={0.3} /></mesh>
      <mesh position={[0, 3.92, 0]} rotation={[0, Math.PI / 4, 0]} castShadow><cylinderGeometry args={[0.32, 0.95, 0.42, 4]} /><meshStandardMaterial color="#9aa4b0" metalness={0.76} roughness={0.3} /></mesh>
      <mesh position={[0, 6.05, 0]}><cylinderGeometry args={[0.24, 0.24, 4.2, 16]} /><meshStandardMaterial color="#b8c0c8" metalness={0.78} roughness={0.28} /></mesh>
      {[4.3, 6.0, 7.6].map((fy) => (
        <mesh key={fy} position={[0, fy, 0]}><cylinderGeometry args={[0.28, 0.28, 0.05, 16]} /><meshStandardMaterial color="#475569" metalness={0.8} roughness={0.3} /></mesh>
      ))}
      {/* Almacén cambiador de herramientas HSK */}
      <group position={[-5.4, 0, 3.4]}>
        <mesh position={[0, 0.6, 0]} castShadow><boxGeometry args={[1.15, 1.2, 0.54]} /><meshStandardMaterial color="#2b333d" metalness={0.62} roughness={0.38} /></mesh>
        <mesh position={[0, 1.22, 0]}><boxGeometry args={[1.2, 0.06, 0.58]} /><meshStandardMaterial color="#64748b" metalness={0.75} roughness={0.3} /></mesh>
        {[-0.36, -0.12, 0.12, 0.36].map((x) => (
          <group key={x} position={[x, 1.32, 0]}>
            <mesh><cylinderGeometry args={[0.042, 0.036, 0.16, 12]} /><meshStandardMaterial color="#d4ab48" metalness={0.95} roughness={0.22} /></mesh>
            <mesh position={[0, 0.12, 0]}><cylinderGeometry args={[0.015, 0.015, 0.1, 10]} /><meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.2} /></mesh>
          </group>
        ))}
      </group>
    </group>
  );
}
function LijEquipment() {
  return (
    <group>
      <mesh position={[0, 3.35, 0]} castShadow><boxGeometry args={[3.3, 0.42, 2.25]} /><meshStandardMaterial color="#b8c0c8" metalness={0.72} roughness={0.3} /></mesh>
      <mesh position={[0, 3.76, 0]} rotation={[0, Math.PI / 4, 0]} castShadow><cylinderGeometry args={[0.36, 1.25, 0.44, 4]} /><meshStandardMaterial color="#9aa4b0" metalness={0.76} roughness={0.3} /></mesh>
      <mesh position={[0, 5.95, 0]}><cylinderGeometry args={[0.26, 0.26, 4.2, 16]} /><meshStandardMaterial color="#b8c0c8" metalness={0.78} roughness={0.28} /></mesh>
      {[4.2, 5.9, 7.5].map((fy) => (
        <mesh key={fy} position={[0, fy, 0]}><cylinderGeometry args={[0.3, 0.3, 0.05, 16]} /><meshStandardMaterial color="#475569" metalness={0.8} roughness={0.3} /></mesh>
      ))}
      <group position={[5.2, 0, -3.6]}>
        <mesh position={[0, 0.55, 0]} castShadow><boxGeometry args={[0.84, 1.1, 0.84]} /><meshStandardMaterial color="#2b333d" metalness={0.6} roughness={0.38} /></mesh>
        <mesh position={[0, 1.12, 0]}><boxGeometry args={[0.88, 0.04, 0.88]} /><meshStandardMaterial color="#64748b" metalness={0.75} roughness={0.3} /></mesh>
        {[0, 1, 2, 3].map((i) => <mesh key={i} position={[0, 1.16 + i * 0.032, 0]}><cylinderGeometry args={[0.13, 0.13, 0.022, 20]} /><meshStandardMaterial color="#8a5a32" roughness={0.9} /></mesh>)}
      </group>
    </group>
  );
}
function EnsEquipment() {
  return (
    <group>
      {robotsOfCell('ENS').map((r) => {
        const rx = r.local[0] + (r.index === 2 ? 0.8 : 0), rz = r.local[2] + r.side * SIDE_RACK.dz;
        return (
          <group key={r.id} position={[rx, 0, rz]}>
            <mesh position={[0, SIDE_RACK.y / 2, 0]} castShadow><boxGeometry args={[0.9, SIDE_RACK.y, 0.8]} /><meshStandardMaterial color="#2f6db0" metalness={0.4} roughness={0.5} /></mesh>
            {[0, 1, 2, 3, 4].map((i) => <mesh key={i} position={[0, SIDE_RACK.y + 0.012 + i * 0.022, 0]} castShadow><boxGeometry args={[0.52, 0.018, 0.74]} /><meshStandardMaterial color="#e2c497" roughness={0.7} /></mesh>)}
          </group>
        );
      })}
      <group position={[5.2, 0, 3.6]}>
        <mesh position={[0, 0.7, 0]} castShadow><boxGeometry args={[0.7, 1.4, 0.7]} /><meshStandardMaterial color="#d9d6cf" /></mesh>
        <mesh position={[0, 1.55, 0]}><cylinderGeometry args={[0.28, 0.12, 0.35, 16]} /><meshStandardMaterial color="#9aa3ab" metalness={0.7} /></mesh>
      </group>
    </group>
  );
}
function VarnishBooth() {
  const [L, W, H] = ZONES.BAR.geo.booth;
  const glass = { color: '#cde6f6', transparent: true, opacity: 0.16, metalness: 0.22, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide };
  const frame = { color: '#262f3a', metalness: 0.68, roughness: 0.32 };
  const edges = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) edges.push([sx * L / 2, H / 2, sz * W / 2, 0.11, H, 0.11]);
  for (const sz of [-1, 1]) edges.push([0, H, sz * W / 2, L, 0.13, 0.13]);
  for (const sz of [-1, 1]) edges.push([0, 0.08, sz * W / 2, L, 0.16, 0.12]);
  for (const sx of [-1, 1]) edges.push([sx * L / 2, H, 0, 0.13, 0.13, W]);
  for (let i = -2; i <= 2; i++) for (const sz of [-1, 1]) edges.push([i * L / 6, H / 2, sz * W / 2, 0.065, H, 0.065]);
  return (
    <group>
      <mesh position={[0, H / 2, W / 2]}><planeGeometry args={[L, H]} /><meshStandardMaterial {...glass} /></mesh>
      <mesh position={[0, H / 2, -W / 2]}><planeGeometry args={[L, H]} /><meshStandardMaterial {...glass} /></mesh>
      {[-1, 1].map((sx) => (
        <group key={sx}>
          {[-1, 1].map((sz) => <mesh key={sz} position={[sx * L / 2, H / 2, sz * (W / 4 + 0.8)]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[W / 2 - 1.6, H]} /><meshStandardMaterial {...glass} /></mesh>)}
          <mesh position={[sx * L / 2, H - 0.75, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[3.2, 1.5]} /><meshStandardMaterial {...glass} /></mesh>
        </group>
      ))}
      {edges.map(([ex, ey, ez, w, h, d], i) => <mesh key={i} position={[ex, ey, ez]} castShadow><boxGeometry args={[w, h, d]} /><meshStandardMaterial {...frame} /></mesh>)}
      {/* plénum de impulsión de aire filtrado: translúcido para ver los robots desde arriba */}
      <mesh position={[0, H + 0.42, 0]}><boxGeometry args={[L, 0.72, W]} /><meshStandardMaterial color="#f1f5f9" transparent opacity={0.2} roughness={0.35} depthWrite={false} /></mesh>
      {[-1, 1].map((s) => <mesh key={s} position={[0, H + 0.42, s * (W / 2 - 0.28)]} castShadow><boxGeometry args={[L, 0.72, 0.56]} /><meshStandardMaterial color="#e8edf2" roughness={0.55} metalness={0.15} /></mesh>)}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.009, 0]}><planeGeometry args={[L - 0.4, W - 0.4]} /><meshStandardMaterial color="#8f9aa6" metalness={0.55} roughness={0.42} /></mesh>
      {/* Luminarias LED estancas ATEX en el interior de la cabina */}
      {[-1, 1].map((sz) => (
        <mesh key={`led-${sz}`} position={[0, H - 0.06, sz * (W / 2 - 0.35)]}>
          <boxGeometry args={[L - 1.4, 0.04, 0.14]} />
          <meshStandardMaterial color="#ffffff" emissive="#e0f2fe" emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
      ))}
      {robotsOfCell('BAR').map((r) => (
        <group key={r.id}>
          <mesh position={[0, BAR_BEAM_Y + 0.18, r.local[2]]} castShadow><boxGeometry args={[L - 0.4, 0.3, 0.42]} /><meshStandardMaterial color="#6e7782" metalness={0.68} roughness={0.35} /></mesh>
          <mesh position={[r.local[0], BAR_BEAM_Y + 0.02, r.local[2]]}><boxGeometry args={[0.9, 0.06, 0.9]} /><meshStandardMaterial color="#4b535e" metalness={0.75} /></mesh>
          {[-1, 1].map((sx) => <mesh key={sx} position={[sx * (L / 2 - 0.4), (BAR_BEAM_Y + H) / 2 + 0.1, r.local[2]]}><boxGeometry args={[0.2, H - BAR_BEAM_Y + 0.2, 0.2]} /><meshStandardMaterial color="#6e7782" /></mesh>)}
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
    const fault = rs.some((r) => r.status === 'FAULT'), maint = rs.some((r) => r.status === 'MAINT');
    const w = tk.line.work?.[cellId];
    const run = w && w.kind && !w.done;
    const blink = Math.sin(clock.elapsedTime * 7) > 0;
    const on = [fault && blink, !fault && !run, run && !fault, maint];
    lamps.current.forEach((m, i) => { if (m) m.emissiveIntensity = on[i] ? 2.2 : 0.05; });
  });
  const colors = ['#ff3030', '#ffb020', '#29d36a', '#2f8cff'];
  return (
    <group position={[at[0], 0, at[1]]}>
      <mesh position={[0, 1.2, 0]}><cylinderGeometry args={[0.03, 0.03, 2.4, 8]} /><meshStandardMaterial {...steel} /></mesh>
      {colors.map((c, i) => (
        <mesh key={c} position={[0, 2.95 - i * 0.16, 0]}>
          <cylinderGeometry args={[0.07, 0.07, 0.15, 16]} />
          <meshStandardMaterial ref={(r) => { lamps.current[i] = r; }} color={c} emissive={c} emissiveIntensity={0.05} toneMapped={false} />
        </mesh>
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
  return (
    <group>
      {G.chargers.map((x, i) => (
        <group key={x} position={[x, 0, 0.15]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}><planeGeometry args={[1.6, 2.6]} /><meshStandardMaterial color="#2f8cff" transparent opacity={0.22} /></mesh>
          <mesh position={[0, 0.5, -1.95]} castShadow><boxGeometry args={[0.5, 1.0, 0.3]} /><meshStandardMaterial color="#e6e8ea" /></mesh>
          <mesh position={[0, 0.85, -1.79]}><boxGeometry args={[0.3, 0.12, 0.02]} /><meshStandardMaterial color="#0b3550" emissive="#2f8cff" emissiveIntensity={0.8} /></mesh>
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
    texture.anisotropy = 8;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return { canvas, texture };
  }, []);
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
      const c = r.status === 'FAULT' ? '#ef4444' : r.status === 'MAINT' ? '#38bdf8' : r.temp > 85 ? '#f59e0b' : '#22c55e';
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
      <mesh>
        <boxGeometry args={[6.64, 3.44, 0.08]} />
        <meshStandardMaterial color="#10161e" metalness={0.55} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0, 0.045]}>
        <planeGeometry args={[6.4, 3.2]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, -0.045]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[6.4, 3.2]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

function ControlRoom() {
  const h = ZONES.CTRL.elevated;
  const glass = { color: '#cde6f6', transparent: true, opacity: 0.2, metalness: 0.28, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide };
  const mullion = { color: '#2b3542', metalness: 0.68, roughness: 0.34 };
  return (
    <group>
      {/* Planta baja de hormigón arquitectónico grafito */}
      <mesh position={[0, h / 2, 0]} castShadow receiveShadow><boxGeometry args={[9, h, 7]} /><meshStandardMaterial color="#3f4a58" metalness={0.22} roughness={0.72} /></mesh>
      {/* Forjado interior claro y antepecho perimetral */}
      <mesh position={[0, h + 0.04, 0]} receiveShadow><boxGeometry args={[8.85, 0.08, 6.85]} /><meshStandardMaterial color="#cbd5e1" roughness={0.75} /></mesh>
      <mesh position={[0, h + 0.12, 0]}><boxGeometry args={[9.15, 0.24, 7.15]} /><meshStandardMaterial color="#2b3542" metalness={0.62} roughness={0.36} /></mesh>
      <mesh position={[0, h + 1.5, -3.5]}><planeGeometry args={[8.9, 2.76]} /><meshStandardMaterial {...glass} /></mesh>
      <mesh position={[0, h + 1.5, 3.5]} rotation={[0, Math.PI, 0]}><planeGeometry args={[8.9, 2.76]} /><meshStandardMaterial {...glass} /></mesh>
      <mesh position={[-4.5, h + 1.5, 0]} rotation={[0, -Math.PI / 2, 0]}><planeGeometry args={[6.9, 2.76]} /><meshStandardMaterial {...glass} /></mesh>
      <mesh position={[4.5, h + 1.5, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[6.9, 2.76]} /><meshStandardMaterial {...glass} /></mesh>
      {/* Cubierta con visera minimalista */}
      <mesh position={[0, h + 3.05, 0]} castShadow><boxGeometry args={[9.4, 0.16, 7.4]} /><meshStandardMaterial color="#e8edf2" metalness={0.2} roughness={0.5} /></mesh>
      {/* Montantes de aluminio en esquinas y paños */}
      {[-4.5, -1.5, 1.5, 4.5].map((x) => [-3.5, 3.5].map((z) => (
        <mesh key={`m${x}${z}`} position={[x, h + 1.5, z]}><boxGeometry args={[0.08, 2.95, 0.08]} /><meshStandardMaterial {...mullion} /></mesh>
      )))}
      {[-1.2, 1.2].map((z) => [-4.5, 4.5].map((x) => (
        <mesh key={`s${x}${z}`} position={[x, h + 1.5, z]}><boxGeometry args={[0.08, 2.95, 0.08]} /><meshStandardMaterial {...mullion} /></mesh>
      )))}
      {/* Consola de operadores */}
      <mesh position={[0, h + 0.45, -1.6]} castShadow><boxGeometry args={[5.2, 0.86, 0.95]} /><meshStandardMaterial color="#1f2937" roughness={0.5} /></mesh>
      {[-1.6, 0, 1.6].map((dx) => (
        <mesh key={dx} position={[dx, h + 1.24, -1.85]} rotation={[0.18, 0, 0]}>
          <boxGeometry args={[1.25, 0.72, 0.04]} />
          <meshStandardMaterial color="#0b1118" emissive="#2563eb" emissiveIntensity={0.7} roughness={0.2} />
        </mesh>
      ))}
      {/* Sillas ergonómicas de operadores */}
      {[-1.5, 0, 1.5].map((dx) => (
        <group key={`ch-${dx}`} position={[dx, h, -0.65]}>
          <mesh position={[0, 0.44, 0]}><boxGeometry args={[0.46, 0.08, 0.46]} /><meshStandardMaterial color="#1e293b" roughness={0.7} /></mesh>
          <mesh position={[0, 0.78, 0.2]}><boxGeometry args={[0.44, 0.62, 0.08]} /><meshStandardMaterial color="#1e293b" roughness={0.7} /></mesh>
          <mesh position={[0, 0.22, 0]}><cylinderGeometry args={[0.04, 0.04, 0.42, 10]} /><meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.3} /></mesh>
        </group>
      ))}
      {/* Escalera metálica con zancas laterales y barandilla de seguridad */}
      {Array.from({ length: 10 }, (_, i) => (
        <mesh key={i} position={[5.2, 0.16 + i * 0.32, -3.2 + i * 0.32]} castShadow>
          <boxGeometry args={[1.2, 0.07, 0.34]} />
          <meshStandardMaterial color="#6e7782" metalness={0.68} roughness={0.35} />
        </mesh>
      ))}
      {[4.56, 5.84].map((sx) => (
        <group key={`str-${sx}`}>
          <mesh position={[sx, 1.65, -1.75]} rotation={[-Math.PI / 4, 0, 0]} castShadow>
            <boxGeometry args={[0.08, 0.18, 4.6]} />
            <meshStandardMaterial color="#334155" metalness={0.72} roughness={0.34} />
          </mesh>
          <mesh position={[sx, 2.55, -1.75]} rotation={[-Math.PI / 4, 0, 0]}>
            <boxGeometry args={[0.045, 0.045, 4.6]} />
            <meshStandardMaterial color="#eab308" metalness={0.32} roughness={0.4} />
          </mesh>
          {[0, 4, 9].map((pi) => (
            <mesh key={pi} position={[sx, 0.62 + pi * 0.32, -3.2 + pi * 0.32]}>
              <boxGeometry args={[0.045, 0.92, 0.045]} />
              <meshStandardMaterial color="#334155" metalness={0.7} roughness={0.35} />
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
  return (
    <group>
      <mesh position={[0, 0.45, -1.9]} castShadow receiveShadow><boxGeometry args={[6.4, 0.9, 1.0]} /><meshStandardMaterial color="#5d6670" metalness={0.5} roughness={0.5} /></mesh>
      <mesh position={[0, 0.92, -1.9]}><boxGeometry args={[6.4, 0.04, 1.0]} /><meshStandardMaterial color="#8a6a46" roughness={0.8} /></mesh>
      <mesh position={[0, 1.8, -2.4]}><boxGeometry args={[6.4, 1.6, 0.05]} /><meshStandardMaterial color="#2f6db0" /></mesh>
      {[-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((x) => <mesh key={x} position={[x, 1.8, -2.35]}><boxGeometry args={[0.08, 0.4, 0.06]} /><meshStandardMaterial color="#c8cdd2" metalness={0.9} /></mesh>)}
      {/* reductora de repuesto sobre su soporte */}
      <group position={[2.4, 0, 1.0]}>
        <mesh position={[0, 0.4, 0]} castShadow><boxGeometry args={[0.8, 0.8, 0.8]} /><meshStandardMaterial color="#3a3d42" /></mesh>
        <mesh position={[0, 1.0, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.28, 0.28, 0.4, 24]} /><meshStandardMaterial color="#f28c28" /></mesh>
      </group>
      <group position={[-2.6, 0, 1.2]}>
        {[0.3, 0.9, 1.5].map((y) => <mesh key={y} position={[0, y, 0]} castShadow><boxGeometry args={[1.2, 0.05, 0.6]} /><meshStandardMaterial color="#9aa3ab" /></mesh>)}
        {[0.3, 0.9].map((y) => <mesh key={`b${y}`} position={[0.1, y + 0.18, 0]}><boxGeometry args={[0.5, 0.3, 0.4]} /><meshStandardMaterial color="#d23b2a" /></mesh>)}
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
