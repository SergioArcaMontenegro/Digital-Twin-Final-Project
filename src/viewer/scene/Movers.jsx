// AGVs y personas (coordenadas de mundo, interpoladas entre instantáneas).
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { ROLES, LAYERS_PER_STACK, BOARDS_PER_LAYER } from '../../../shared/config.js';
import { live } from '../../net/client.js';
import { tickAlpha, lerp, lerpAngle } from '../clock.js';
import { useUI } from '../ui.js';
import { useStack, PalletBlock } from './Machines.jsx';
import { Forklift } from './WoodScene.jsx';
import { VRAgvBadge } from '../xr/VRBadges.jsx';
import {
  getBrushedMetalPBR,
  getDiamondPlatePBR,
  getHazardStripeTexture,
  getPowderCoatBump,
} from './pbrTextures.js';

const BEACON = { MOVING: '#22c55e', WAIT: '#f59e0b', ACTION: '#38bdf8', IDLE: '#60a5fa' };
const agvNow = (i) => live.tick?.logistics?.agvs?.[i];
const agvPrev = (i, id) => live.prev?.logistics?.agvs?.find((a) => a.id === id);

/** Textura de proyección de seguridad "Blue-Spot" en el suelo delante del AGV. */
let _blueSpotTex = null;
function getBlueSpotTexture() {
  if (_blueSpotTex) return _blueSpotTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  // Halo suave
  const g = ctx.createRadialGradient(128, 128, 14, 128, 128, 118);
  g.addColorStop(0, 'rgba(56, 189, 248, 0.78)');
  g.addColorStop(0.55, 'rgba(14, 165, 233, 0.34)');
  g.addColorStop(1, 'rgba(14, 165, 233, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  // Flecha direccional luminosa apuntando hacia +X (en plano rotado)
  ctx.fillStyle = 'rgba(224, 242, 254, 0.95)';
  ctx.beginPath();
  ctx.moveTo(212, 128);
  ctx.lineTo(132, 66);
  ctx.lineTo(132, 98);
  ctx.lineTo(66, 98);
  ctx.lineTo(66, 158);
  ctx.lineTo(132, 158);
  ctx.lineTo(132, 190);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _blueSpotTex = tex;
  return tex;
}

/** Placa lateral de identificación impresa en el chasis del AGV. */
function makeAgvDecalTexture(id, accent) {
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 96;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#141c26';
  ctx.fillRect(0, 0, 384, 96);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 18, 96);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 50px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(id, 34, 48);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('AMR · AUTÓNOMO', 366, 48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Rueda industrial con neumático de poliuretano y llanta metálica cepillada. */
function AgvWheel({ wheelRef, x, z, r = 0.16, w = 0.11 }) {
  return (
    <group ref={wheelRef} position={[x, r, z]}>
      <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[r, r, w, 22]} />
        <meshStandardMaterial color="#181c22" roughness={0.84} metalness={0.12} />
      </mesh>
      {/* Llanta central metálica */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[r * 0.56, r * 0.56, w + 0.012, 18]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.2} />
      </mesh>
      {/* Barra de radio visible para apreciar claramente el giro de la rueda */}
      <mesh position={[0, 0, 0]}>
        <boxGeometry args={[r * 0.96, r * 0.18, w + 0.018]} />
        <meshStandardMaterial color="#334155" metalness={0.72} roughness={0.32} />
      </mesh>
      {/* Tapacubos central */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[r * 0.18, r * 0.18, w + 0.024, 12]} />
        <meshStandardMaterial color="#0f172a" metalness={0.75} roughness={0.28} />
      </mesh>
    </group>
  );
}

function Agv({ index, id, type }) {
  const g = useRef(null);
  const body = useRef(null);
  const plate = useRef(null);
  const pistonA = useRef(null);
  const pistonB = useRef(null);
  const beacon = useRef(null);
  const ledMats = useRef([]);
  const field = useRef(null);
  const blueSpot = useRef(null);
  const carriage = useRef(null);
  const stackG = useRef(null);
  const tag = useRef(null);
  const lidar = useRef(null);
  const lidar2 = useRef(null);
  const batt = useRef(null);
  const wheels = useRef([]);
  const prevPos = useRef(null);

  const showLabels = useUI((s) => s.showLabels && !s.xrPresenting);
  const xrPresenting = useUI((s) => s.xrPresenting);
  const select = useUI((s) => s.select);
  const selected = useUI((s) => s.selected === id);
  const isFork = type === 'fork';
  const stack = useStack(LAYERS_PER_STACK);
  const lineRef = useRef(null);

  const color = { 'AGV-A': '#f59e0b', 'AGV-B': '#10b981', 'AGV-C': '#f97316', 'AGV-D': '#3b82f6', 'AGV-E': '#06b6d4' }[id] || '#38bdf8';
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const dp = useMemo(() => getDiamondPlatePBR([3, 2]), []);
  const spotTex = useMemo(() => getBlueSpotTexture(), []);
  const decalTex = useMemo(() => makeAgvDecalTexture(id, color), [id, color]);
  useEffect(() => () => decalTex.dispose(), [decalTex]);

  useFrame(({ clock }, dt) => {
    const a = agvNow(index);
    if (!a || !g.current) return;
    const p = agvPrev(index, id);
    const k = tickAlpha();
    const x = p ? lerp(p.x, a.x, k) : a.x;
    const z = p ? lerp(p.z, a.z, k) : a.z;
    const h = p ? lerpAngle(p.h, a.h, k) : a.h;

    g.current.position.set(x, 0, z);
    body.current.rotation.y = h;

    // Girar ruedas según la distancia recorrida real
    if (prevPos.current) {
      const dx = x - prevPos.current[0];
      const dz = z - prevPos.current[1];
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-4) {
        const fwd = dx * Math.cos(h) - dz * Math.sin(h);
        const dir = fwd >= 0 ? -1 : 1;
        const spin = (dist / (isFork ? 0.16 : 0.14)) * dir;
        for (const w of wheels.current) if (w) w.rotation.z += spin;
      }
    }
    prevPos.current = [x, z];

    const col = BEACON[a.state] ?? '#38bdf8';
    const isMoving = a.state === 'MOVING';
    const isWait = a.state === 'WAIT';
    const pulse = isWait
      ? (Math.sin(clock.elapsedTime * 9) > 0 ? 2.6 : 0.25)
      : isMoving
        ? 1.55 + 0.45 * Math.sin(clock.elapsedTime * 5)
        : 0.9;

    if (beacon.current) {
      beacon.current.material.color.set(col);
      beacon.current.material.emissive.set(col);
      beacon.current.material.emissiveIntensity = pulse;
    }
    for (const m of ledMats.current) {
      if (!m) continue;
      m.color.set(col);
      m.emissive.set(col);
      m.emissiveIntensity = pulse * 0.85;
    }

    if (field.current) {
      field.current.visible = isMoving || isWait;
      field.current.material.color.set(isWait ? '#f59e0b' : '#22c55e');
      field.current.material.opacity = isWait ? 0.26 : 0.18 + 0.05 * Math.sin(clock.elapsedTime * 6);
    }
    if (blueSpot.current) {
      blueSpot.current.visible = isMoving;
      if (isMoving) {
        const sc = 1 + 0.08 * Math.sin(clock.elapsedTime * 6);
        blueSpot.current.scale.set(sc, sc, 1);
      }
    }

    if (lidar.current) lidar.current.rotation.y += dt * 14;
    if (lidar2.current) lidar2.current.rotation.y -= dt * 14;

    if (batt.current) {
      batt.current.scale.x = Math.max(0.03, a.battery / 100);
      batt.current.material.color.set(a.battery < 25 ? '#ef4444' : a.battery < 50 ? '#f59e0b' : '#22c55e');
    }

    if (!isFork) {
      const lift = p ? lerp(p.lift, a.lift, k) : a.lift;
      if (plate.current) plate.current.position.y = 0.42 + lift * 0.16;
      if (pistonA.current) pistonA.current.scale.y = 1 + lift * 0.9;
      if (pistonB.current) pistonB.current.scale.y = 1 + lift * 0.9;
      if (stackG.current) {
        stackG.current.visible = a.load?.kind === 'stack';
        if (a.load?.kind === 'stack') stack.set(Math.min(LAYERS_PER_STACK, Math.max(1, Math.ceil(a.load.boards / BOARDS_PER_LAYER))), a.load.species, a.load.dry);
        stackG.current.position.y = 0.48 + lift * 0.16;
      }
    } else if (carriage.current) {
      carriage.current.position.y = 0.12 + (p ? lerp(p.liftH, a.liftH, k) : a.liftH);
      carriage.current.position.x = 0.98 + (p ? lerp(p.reach, a.reach, k) : a.reach) * (a.reachTo || 1.2);
    }

    if (tag.current) {
      tag.current.dataset.state = a.state;
      tag.current.querySelector('span').textContent = a.state === 'WAIT' ? a.wait : a.mission;
    }

    // Ruta planificada (A*): visible si está seleccionado, con etiquetas, o en VR mientras se mueve
    if (lineRef.current) {
      const show = (selected || showLabels || (xrPresenting && isMoving)) && a.path && a.path.length > 1;
      lineRef.current.visible = !!show;
      if (show) {
        const pts = a.path.map(([px, pz]) => new THREE.Vector3(px, 0.04, pz));
        lineRef.current.geometry.setPositions(pts.flatMap((v) => [v.x, v.y, v.z]));
      }
    }
  });

  return (
    <>
      <Line ref={lineRef} points={[[0, 0, 0], [0.01, 0, 0]]} color={color} lineWidth={2.5} dashed dashSize={0.7} gapSize={0.35} transparent opacity={0.85} />
      <group ref={g} userData={{ xrSelectId: id }} onClick={(e) => { e.stopPropagation(); select(id); }}>
        <group ref={body}>
          {isFork ? (
            /* ── CARRETILLA AUTÓNOMA INDUSTRIAL (AGV-C / AGV-D) ── */
            <group>
              {/* Chasis inferior blindado */}
              <mesh position={[-0.38, 0.28, 0]} castShadow receiveShadow>
                <boxGeometry args={[1.48, 0.34, 1.18]} />
                <meshStandardMaterial color="#1f2937" metalness={0.64} roughness={0.34} bumpMap={powderBump} bumpScale={0.002} />
              </mesh>
              {/* Carrocería superior industrial en blanco perla automotriz clearcoat */}
              <mesh position={[-0.42, 0.66, 0]} castShadow receiveShadow>
                <boxGeometry args={[1.32, 0.44, 1.12]} />
                <meshPhysicalMaterial color="#f1f5f9" metalness={0.28} roughness={0.24} clearcoat={0.82} clearcoatRoughness={0.14} />
              </mesh>
              {/* Contrapeso trasero curvo/biselado grafito */}
              <mesh position={[-1.08, 0.56, 0]} castShadow>
                <boxGeometry args={[0.26, 0.68, 1.14]} />
                <meshStandardMaterial color="#253040" metalness={0.62} roughness={0.38} bumpMap={powderBump} bumpScale={0.003} />
              </mesh>
              {/* Paragolpes trasero de seguridad con franjas amarillo/negro */}
              <mesh position={[-1.22, 0.22, 0]}>
                <boxGeometry args={[0.04, 0.16, 1.16]} />
                <meshStandardMaterial map={hazardTex} roughness={0.45} />
              </mesh>
              {/* Capó superior de color corporativo clearcoat */}
              <mesh position={[-0.42, 0.91, 0]} castShadow>
                <boxGeometry args={[1.26, 0.08, 1.06]} />
                <meshPhysicalMaterial color={color} metalness={0.35} roughness={0.24} clearcoat={0.85} clearcoatRoughness={0.12} />
              </mesh>
              {/* Bandas LED laterales de estado */}
              {[-0.575, 0.575].map((sz, i) => (
                <mesh key={`fled-${sz}`} position={[-0.42, 0.46, sz]}>
                  <boxGeometry args={[1.18, 0.045, 0.02]} />
                  <meshStandardMaterial
                    ref={(r) => { ledMats.current[i] = r; }}
                    color="#22c55e" emissive="#22c55e" emissiveIntensity={1.4} toneMapped={false}
                  />
                </mesh>
              ))}
              {/* Placas identificativas laterales */}
              {[-0.565, 0.565].map((sz) => (
                <mesh key={`fdec-${sz}`} position={[-0.42, 0.69, sz]} rotation={[0, sz > 0 ? 0 : Math.PI, 0]}>
                  <planeGeometry args={[0.78, 0.19]} />
                  <meshBasicMaterial map={decalTex} toneMapped={false} />
                </mesh>
              ))}
              {/* Faros LED delanteros y pilotos traseros rojos */}
              {[-0.42, 0.42].map((sz) => (
                <group key={`fl-${sz}`}>
                  <mesh position={[0.37, 0.36, sz]}>
                    <boxGeometry args={[0.04, 0.08, 0.16]} />
                    <meshStandardMaterial color="#ffffff" emissive="#e0f2fe" emissiveIntensity={2.2} toneMapped={false} />
                  </mesh>
                  <mesh position={[-1.22, 0.72, sz]}>
                    <boxGeometry args={[0.03, 0.09, 0.18]} />
                    <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={1.8} toneMapped={false} />
                  </mesh>
                </group>
              ))}

              {/* Patas estabilizadoras delanteras (straddle legs) */}
              {[-0.46, 0.46].map((z) => (
                <mesh key={`l${z}`} position={[0.58, 0.11, z]} castShadow>
                  <boxGeometry args={[1.08, 0.14, 0.16]} />
                  <meshStandardMaterial color="#2b3544" metalness={0.68} roughness={0.34} />
                </mesh>
              ))}

              {/* Mástil dúplex con cilindro hidráulico cromado cepillado y travesaños */}
              {[-0.44, 0.44].map((z) => (
                <mesh key={`m${z}`} position={[0.62, 1.48, z]} castShadow>
                  <boxGeometry args={[0.12, 2.84, 0.11]} />
                  <meshStandardMaterial color="#2b3544" metalness={0.78} roughness={0.28} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
                </mesh>
              ))}
              <mesh position={[0.62, 1.38, 0]} castShadow>
                <cylinderGeometry args={[0.045, 0.05, 2.45, 16]} />
                <meshStandardMaterial color="#dce4ee" metalness={0.95} roughness={0.16} bumpMap={metalPbr.bumpMap} />
              </mesh>
              {[0.75, 1.75, 2.86].map((my) => (
                <mesh key={my} position={[0.62, my, 0]}>
                  <boxGeometry args={[0.13, 0.09, 0.96]} />
                  <meshStandardMaterial color="#334155" metalness={0.65} roughness={0.34} />
                </mesh>
              ))}

              {/* Arco superior de protección y sensores */}
              {[-0.48, 0.48].map((z) => (
                <mesh key={`ap${z}`} position={[-0.78, 1.56, z]} castShadow>
                  <boxGeometry args={[0.07, 1.32, 0.07]} />
                  <meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} />
                </mesh>
              ))}
              <mesh position={[-0.1, 2.22, 0]} castShadow>
                <boxGeometry args={[1.45, 0.08, 1.04]} />
                <meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.35} />
              </mesh>

              {/* Ruedas giratorias */}
              <AgvWheel wheelRef={(r) => { wheels.current[0] = r; }} x={-0.84} z={0.5} r={0.17} w={0.12} />
              <AgvWheel wheelRef={(r) => { wheels.current[1] = r; }} x={-0.84} z={-0.5} r={0.17} w={0.12} />
              <AgvWheel wheelRef={(r) => { wheels.current[2] = r; }} x={0.95} z={0.46} r={0.09} w={0.1} />
              <AgvWheel wheelRef={(r) => { wheels.current[3] = r; }} x={0.95} z={-0.46} r={0.09} w={0.1} />

              {/* Carro porta-horquillas y carga */}
              <group ref={carriage} position={[0.98, 0.12, 0]}>
                <mesh position={[-0.25, 0.38, 0]} castShadow>
                  <boxGeometry args={[0.08, 0.78, 0.96]} />
                  <meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.35} />
                </mesh>
                {[-0.31, 0.31].map((z) => (
                  <mesh key={z} position={[0.35, 0.025, z]} castShadow>
                    <boxGeometry args={[1.18, 0.05, 0.13]} />
                    <meshStandardMaterial color="#374151" metalness={0.75} roughness={0.28} />
                  </mesh>
                ))}
                <group position={[0.35, 0.05, 0]} rotation={[0, Math.PI / 2, 0]} userData={{ woodProbe: { kind: 'agv', id } }}>
                  <PalletBlock pallet={() => { const a = agvNow(index); return a?.load?.kind === 'pallet' ? a.load.pallet : null; }} />
                </group>
              </group>

              {/* Torreta LiDAR 360° superior + baliza luminosa */}
              <group position={[-0.55, 2.31, 0]}>
                <mesh><cylinderGeometry args={[0.11, 0.13, 0.1, 18]} /><meshStandardMaterial color="#111827" metalness={0.6} roughness={0.3} /></mesh>
                <mesh ref={lidar} position={[0, 0.075, 0]}>
                  <boxGeometry args={[0.15, 0.04, 0.04]} />
                  <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.6} toneMapped={false} />
                </mesh>
              </group>
              <mesh ref={beacon} position={[-0.78, 2.38, -0.44]}>
                <cylinderGeometry args={[0.065, 0.075, 0.16, 16]} />
                <meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={1.6} toneMapped={false} />
              </mesh>
              {/* Barra de batería trasera */}
              <mesh position={[-1.225, 0.56, 0]} rotation={[0, -Math.PI / 2, 0]}>
                <planeGeometry args={[0.68, 0.1]} />
                <meshBasicMaterial color="#0f172a" />
              </mesh>
              <mesh ref={batt} position={[-1.23, 0.56, 0]} rotation={[0, -Math.PI / 2, 0]}>
                <planeGeometry args={[0.64, 0.065]} />
                <meshBasicMaterial color="#22c55e" toneMapped={false} />
              </mesh>
            </group>
          ) : (
            /* ── AMR INDUSTRIAL DE PLATAFORMA ELEVADORA (AGV-A / AGV-B / AGV-E) ── */
            <group>
              {/* Falda inferior grafito powder-coat con pasos de rueda */}
              <mesh position={[0, 0.15, 0]} castShadow receiveShadow>
                <boxGeometry args={[2.16, 0.18, 1.24]} />
                <meshStandardMaterial color="#1a222d" metalness={0.65} roughness={0.35} bumpMap={powderBump} bumpScale={0.002} />
              </mesh>
              {/* Carrocería principal esculpida en blanco perla clearcoat */}
              <mesh position={[0, 0.30, 0]} castShadow receiveShadow>
                <boxGeometry args={[2.06, 0.17, 1.18]} />
                <meshPhysicalMaterial color="#f1f5f9" metalness={0.3} roughness={0.24} clearcoat={0.82} clearcoatRoughness={0.14} />
              </mesh>
              {/* Carena lateral de color de flota clearcoat */}
              {[-0.605, 0.605].map((sz) => (
                <mesh key={`side-${sz}`} position={[0, 0.25, sz]} castShadow>
                  <boxGeometry args={[1.66, 0.12, 0.035]} />
                  <meshPhysicalMaterial color={color} metalness={0.36} roughness={0.24} clearcoat={0.86} clearcoatRoughness={0.12} />
                </mesh>
              ))}
              {/* Paragolpes delantero y trasero con franjas de seguridad amarillo/negro */}
              {[-1.11, 1.11].map((sx) => (
                <group key={`bump-${sx}`} position={[sx, 0.14, 0]}>
                  <mesh castShadow>
                    <boxGeometry args={[0.08, 0.14, 1.26]} />
                    <meshStandardMaterial map={hazardTex} roughness={0.5} />
                  </mesh>
                </group>
              ))}
              {/* Bandas LED perimetrales de estado (frente, trasera y laterales) */}
              {[
                { pos: [1.06, 0.30, 0], args: [0.03, 0.045, 0.96] },
                { pos: [-1.06, 0.30, 0], args: [0.03, 0.045, 0.96] },
                { pos: [0, 0.34, 0.605], args: [1.74, 0.036, 0.025] },
                { pos: [0, 0.34, -0.605], args: [1.74, 0.036, 0.025] },
              ].map((cfg, i) => (
                <mesh key={`aled-${i}`} position={cfg.pos}>
                  <boxGeometry args={cfg.args} />
                  <meshStandardMaterial
                    ref={(r) => { ledMats.current[i] = r; }}
                    color="#22c55e" emissive="#22c55e" emissiveIntensity={1.5} toneMapped={false}
                  />
                </mesh>
              ))}
              {/* Faros LED frontales blancos y pilotos traseros rojos */}
              {[-0.44, 0.44].map((sz) => (
                <group key={`al-${sz}`}>
                  <mesh position={[1.07, 0.24, sz]}>
                    <boxGeometry args={[0.03, 0.055, 0.16]} />
                    <meshStandardMaterial color="#ffffff" emissive="#e0f2fe" emissiveIntensity={2.4} toneMapped={false} />
                  </mesh>
                  <mesh position={[-1.07, 0.24, sz]}>
                    <boxGeometry args={[0.03, 0.055, 0.16]} />
                    <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={1.9} toneMapped={false} />
                  </mesh>
                </group>
              ))}
              {/* Placas identificativas laterales */}
              {[-0.625, 0.625].map((sz) => (
                <mesh key={`adec-${sz}`} position={[0, 0.25, sz]} rotation={[0, sz > 0 ? 0 : Math.PI, 0]}>
                  <planeGeometry args={[0.72, 0.16]} />
                  <meshBasicMaterial map={decalTex} toneMapped={false} />
                </mesh>
              ))}

              {/* 4 Ruedas motrices/direccionales visibles que giran al avanzar */}
              <AgvWheel wheelRef={(r) => { wheels.current[0] = r; }} x={0.68} z={0.60} r={0.14} w={0.1} />
              <AgvWheel wheelRef={(r) => { wheels.current[1] = r; }} x={0.68} z={-0.60} r={0.14} w={0.1} />
              <AgvWheel wheelRef={(r) => { wheels.current[2] = r; }} x={-0.68} z={0.60} r={0.14} w={0.1} />
              <AgvWheel wheelRef={(r) => { wheels.current[3] = r; }} x={-0.68} z={-0.60} r={0.14} w={0.1} />

              {/* Pistones hidráulicos cromados de elevación */}
              <mesh ref={pistonA} position={[-0.42, 0.36, 0]}>
                <cylinderGeometry args={[0.055, 0.065, 0.18, 16]} />
                <meshStandardMaterial color="#dce4ee" metalness={0.95} roughness={0.15} bumpMap={metalPbr.bumpMap} />
              </mesh>
              <mesh ref={pistonB} position={[0.42, 0.36, 0]}>
                <cylinderGeometry args={[0.055, 0.065, 0.18, 16]} />
                <meshStandardMaterial color="#dce4ee" metalness={0.95} roughness={0.15} bumpMap={metalPbr.bumpMap} />
              </mesh>

              {/* Mesa elevadora superior de chapa lagrimada antideslizante con topes de centrado */}
              <group ref={plate} position={[0, 0.42, 0]}>
                <mesh castShadow receiveShadow>
                  <boxGeometry args={[1.64, 0.065, 1.02]} />
                  <meshStandardMaterial color="#2b3544" metalness={0.75} roughness={0.34} bumpMap={dp.bumpMap} bumpScale={0.015} />
                </mesh>
                <mesh position={[0, 0.036, 0]}>
                  <boxGeometry args={[1.52, 0.012, 0.90]} />
                  <meshStandardMaterial color="#18202c" metalness={0.55} roughness={0.48} bumpMap={dp.bumpMap} bumpScale={0.018} />
                </mesh>
                {[[-0.72, -0.42], [0.72, -0.42], [-0.72, 0.42], [0.72, 0.42]].map(([cx, cz]) => (
                  <mesh key={`c${cx}${cz}`} position={[cx, 0.055, cz]}>
                    <boxGeometry args={[0.1, 0.05, 0.1]} />
                    <meshPhysicalMaterial color={color} metalness={0.36} roughness={0.26} clearcoat={0.8} />
                  </mesh>
                ))}
              </group>

              {/* Doble escáner LiDAR de seguridad 360° en esquinas opuestas */}
              <group position={[0.98, 0.41, 0.48]}>
                <mesh><cylinderGeometry args={[0.08, 0.095, 0.08, 16]} /><meshStandardMaterial color="#111827" metalness={0.5} /></mesh>
                <mesh ref={lidar} position={[0, 0.055, 0]}>
                  <boxGeometry args={[0.12, 0.032, 0.032]} />
                  <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.6} toneMapped={false} />
                </mesh>
              </group>
              <group position={[-0.98, 0.41, -0.48]}>
                <mesh><cylinderGeometry args={[0.08, 0.095, 0.08, 16]} /><meshStandardMaterial color="#111827" metalness={0.5} /></mesh>
                <mesh ref={lidar2} position={[0, 0.055, 0]}>
                  <boxGeometry args={[0.12, 0.032, 0.032]} />
                  <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.6} toneMapped={false} />
                </mesh>
              </group>

              {/* Baliza principal + indicador de batería */}
              <mesh ref={beacon} position={[-0.98, 0.46, 0.48]}>
                <cylinderGeometry args={[0.055, 0.065, 0.15, 14]} />
                <meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={1.5} toneMapped={false} />
              </mesh>
              <mesh position={[-1.08, 0.35, 0]} rotation={[0, -Math.PI / 2, 0]}>
                <planeGeometry args={[0.72, 0.075]} />
                <meshBasicMaterial color="#0f172a" />
              </mesh>
              <mesh ref={batt} position={[-1.085, 0.35, 0]} rotation={[0, -Math.PI / 2, 0]}>
                <planeGeometry args={[0.68, 0.05]} />
                <meshBasicMaterial color="#22c55e" toneMapped={false} />
              </mesh>
            </group>
          )}

          {/* Campo de seguridad láser proyectado en el suelo */}
          <mesh ref={field} position={[isFork ? 1.7 : 2.0, 0.014, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.8, isFork ? 1.45 : 1.65]} />
            <meshBasicMaterial color="#22c55e" transparent opacity={0.2} depthWrite={false} />
          </mesh>
          {/* Proyector de suelo Blue-Spot (flecha luminosa delante del AGV al moverse) */}
          <mesh ref={blueSpot} visible={false} position={[isFork ? 2.85 : 3.1, 0.018, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.35, 1.35]} />
            <meshBasicMaterial map={spotTex} transparent opacity={0.9} depthWrite={false} toneMapped={false} />
          </mesh>

          {!isFork && <group ref={stackG} userData={{ woodProbe: { kind: 'agv', id } }}><primitive object={stack.group} /></group>}
          {selected && (
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.024, 0]}>
              <ringGeometry args={[1.55, 1.72, 48]} />
              <meshBasicMaterial color="#38bdf8" toneMapped={false} />
            </mesh>
          )}
        </group>

        {showLabels && (
          <Html position={[0, isFork ? 3.25 : 1.95, 0]} center distanceFactor={10} zIndexRange={[5, 0]}>
            <div ref={tag} className="agv-tag" onClick={() => select(id)}><b>{id}</b><span /></div>
          </Html>
        )}
        <VRAgvBadge agvIndex={index} id={id} position={[0, isFork ? 3.25 : 1.95, 0]} />
      </group>
    </>
  );
}

export function Agvs() {
  const list = useMemo(() => [['AGV-A', 'lift'], ['AGV-B', 'lift'], ['AGV-C', 'fork'], ['AGV-D', 'fork'], ['AGV-E', 'lift']], []);
  return [...list.map(([id, type], i) => <Agv key={id} index={i} id={id} type={type} />), <Forklift key="CAR-1" index={5} id="CAR-1" />];
}

// ═════════════════════════════════════════════════════════════════════════════
// Personas: un avatar por trabajador en turno, con chaleco del color de su función
// ═════════════════════════════════════════════════════════════════════════════
const BODY = new THREE.CapsuleGeometry(0.2, 0.55, 4, 10);
const HEAD = new THREE.SphereGeometry(0.14, 14, 12);
const HELMET = new THREE.SphereGeometry(0.155, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
const LEG = new THREE.CapsuleGeometry(0.08, 0.5, 4, 8);
const SKIN = new THREE.MeshStandardMaterial({ color: '#e2b48a', roughness: 0.8 });
const PANTS = new THREE.MeshStandardMaterial({ color: '#2a3442', roughness: 0.8 });
const roleMat = {};
const vest = (role) => (roleMat[role] ||= new THREE.MeshStandardMaterial({ color: ROLES[role]?.color || '#888', roughness: 0.6 }));
const HELMET_MAT = new THREE.MeshStandardMaterial({ color: '#f5f5f5', roughness: 0.4 });

export function Workers() {
  const root = useRef(null);
  const pool = useRef(new Map());
  const showLabels = useUI((s) => s.showLabels && !s.xrPresenting);
  useFrame(({ clock }) => {
    const tk = live.tick; if (!tk || !root.current) return;
    const prev = new Map((live.prev?.avatars || []).map((a) => [a.id, a]));
    const k = tickAlpha();
    const seen = new Set();
    for (const a of tk.avatars || []) {
      seen.add(a.id);
      let e = pool.current.get(a.id);
      if (!e) {
        const g = new THREE.Group();
        const body = new THREE.Mesh(BODY, vest(a.role)); body.position.y = 1.0; body.castShadow = true;
        const head = new THREE.Mesh(HEAD, SKIN); head.position.y = 1.55; head.castShadow = true;
        const helmet = new THREE.Mesh(HELMET, a.role === 'gerente' || a.role === 'comercial' ? SKIN : HELMET_MAT); helmet.position.y = 1.58;
        if (a.role === 'gerente' || a.role === 'comercial') helmet.visible = false;
        const l1 = new THREE.Mesh(LEG, PANTS), l2 = new THREE.Mesh(LEG, PANTS);
        l1.position.set(0, 0.35, 0.1); l2.position.set(0, 0.35, -0.1);
        g.add(body, head, helmet, l1, l2);
        root.current.add(g);
        e = { g, l1, l2, ph: Math.random() * 6 };
        pool.current.set(a.id, e);
      }
      const p = prev.get(a.id);
      const x = p ? lerp(p.x, a.x, k) : a.x, z = p ? lerp(p.z, a.z, k) : a.z;
      e.g.position.set(x, a.y || 0, z);
      e.g.rotation.y = p ? lerpAngle(p.h, a.h, k) : a.h;
      const sw = a.moving ? Math.sin(clock.elapsedTime * 8 + e.ph) * 0.45 : 0;
      e.l1.rotation.z = sw; e.l2.rotation.z = -sw;
    }
    for (const [id, e] of pool.current) if (!seen.has(id)) { root.current.remove(e.g); pool.current.delete(id); }
  });
  return (
    <group>
      <group ref={root} />
      {showLabels && <WorkerTags />}
    </group>
  );
}

/** Etiquetas con el nombre (solo de los que están parados en su puesto, para no saturar). */
function WorkerTags() {
  const ref = useRef(null);
  const tags = useRef([]);
  useFrame(() => {
    const tk = live.tick; if (!tk) return;
    const list = (tk.avatars || []).filter((a) => !a.moving).slice(0, 24);
    tags.current.forEach((el, i) => {
      if (!el) return;
      const a = list[i];
      el.style.display = a ? '' : 'none';
      if (a) {
        el.textContent = `${a.name?.split(' ')[0] || ''} · ${ROLES[a.role]?.short || ''}`;
      }
    });
    if (ref.current) ref.current.children.forEach((c, i) => { const a = list[i]; c.visible = !!a; if (a) c.position.set(a.x, (a.y || 0) + 2.05, a.z); });
  });
  return (
    <group ref={ref}>
      {Array.from({ length: 24 }, (_, i) => (
        <group key={i}>
          <Html center distanceFactor={12} zIndexRange={[4, 0]}>
            <div className="person-tag" ref={(r) => { tags.current[i] = r; }} />
          </Html>
        </group>
      ))}
    </group>
  );
}
