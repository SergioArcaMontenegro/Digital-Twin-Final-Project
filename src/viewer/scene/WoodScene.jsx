// 3D pieces of the wood twin: autonomous counterbalance forklift, conditioned dry store,
// yard sprinklers and quarantine tape, plus a kiln alarm beacon.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { LAYERS_PER_STACK, BOARDS_PER_LAYER, SPECIES_IDS } from '../../../shared/config.js';
import { ZONES } from '../../../shared/zones.js';
import { live } from '../../net/client.js';
import { tickAlpha, lerp, lerpAngle } from '../clock.js';
import { useUI } from '../ui.js';
import { useStack, sMat } from './Machines.jsx';
import { HangingSign } from './common.jsx';
import { VRAgvBadge } from '../xr/VRBadges.jsx';
import {
  getBrushedMetalPBR,
  getCladdingPBR,
  getHazardStripeTexture,
  getPowderCoatBump,
} from './pbrTextures.js';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const qColor = (q) => (q === null || q === undefined ? '#3ddc84' : q < 0.7 ? '#ff5a4a' : q < 0.85 ? '#ffb020' : '#3ddc84');
const L = () => live.tick?.logistics;

function Wheel({ wheelRef, x, z, r = 0.22, w = 0.18 }) {
  return (
    <group ref={wheelRef} position={[x, r, z]}>
      <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[r, r, w, 22]} />
        <meshStandardMaterial color="#15191f" roughness={0.86} metalness={0.1} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[r * 0.54, r * 0.54, w + 0.015, 16]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
      </mesh>
      <mesh>
        <boxGeometry args={[r * 0.9, r * 0.16, w + 0.02]} />
        <meshStandardMaterial color="#334155" metalness={0.7} roughness={0.34} />
      </mesh>
    </group>
  );
}

/** Counterbalance forklift (unmanned autonomous unit, index in logistics.agvs). */
export function Forklift({ index, id }) {
  const g = useRef(null), body = useRef(null), carriage = useRef(null), beacon = useRef(null), spot = useRef(null), stackG = useRef(null), tag = useRef(null);
  const wheels = useRef([]);
  const prevPos = useRef(null);
  const stack = useStack(LAYERS_PER_STACK);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  const showLabels = useUI((s) => s.showLabels && !s.xrPresenting);
  const select = useUI((s) => s.select);
  const selected = useUI((s) => s.selected === id);
  useFrame(({ clock }) => {
    const a = L()?.agvs?.[index]; if (!a || !g.current) return;
    const p = live.prev?.logistics?.agvs?.find((x) => x.id === id), k = tickAlpha();
    const x = p ? lerp(p.x, a.x, k) : a.x;
    const z = p ? lerp(p.z, a.z, k) : a.z;
    const h = p ? lerpAngle(p.h, a.h, k) : a.h;
    g.current.position.set(x, 0, z);
    body.current.rotation.y = h;
    if (prevPos.current) {
      const dx = x - prevPos.current[0], dz = z - prevPos.current[1];
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-4) {
        const fwd = dx * Math.cos(h) - dz * Math.sin(h);
        const dir = fwd >= 0 ? -1 : 1;
        wheels.current.forEach((w, wi) => { if (w) w.rotation.z += (dist / (wi < 2 ? 0.22 : 0.28)) * dir; });
      }
    }
    prevPos.current = [x, z];
    const lift = p ? lerp(p.liftH, a.liftH, k) : a.liftH;
    carriage.current.position.y = 0.12 + Math.max(0, lift - 0.1) * 1.2 + (a.load ? 0.1 : 0);
    const moving = a.state === 'MOVING';
    beacon.current.material.emissiveIntensity = moving ? (Math.sin(clock.elapsedTime * 10) > 0 ? 3.2 : 0.3) : 0.5;
    spot.current.visible = moving || a.state === 'WAIT';
    stackG.current.visible = a.load?.kind === 'stack';
    if (a.load?.kind === 'stack') stack.set(Math.min(LAYERS_PER_STACK, Math.max(1, Math.ceil(a.load.boards / BOARDS_PER_LAYER))), a.load.species, true);
    if (tag.current) tag.current.querySelector('span').textContent = a.wait || a.mission;
  });
  return (
    <group ref={g} userData={{ xrSelectId: id }} onClick={(e) => { e.stopPropagation(); select(id); }}>
      <group ref={body}>
        {/* Carrocería naranja industrial con laca clearcoat automotriz */}
        <mesh position={[-0.45, 0.56, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.92, 0.7, 1.16]} />
          <meshPhysicalMaterial color="#e8590c" metalness={0.32} roughness={0.26} clearcoat={0.82} clearcoatRoughness={0.14} bumpMap={powderBump} bumpScale={0.002} />
        </mesh>
        {/* Contrapeso trasero de fundición + paragolpes de seguridad */}
        <mesh position={[-1.32, 0.66, 0]} castShadow>
          <boxGeometry args={[0.48, 0.9, 1.14]} />
          <meshStandardMaterial color="#252e3a" metalness={0.62} roughness={0.38} bumpMap={powderBump} bumpScale={0.003} />
        </mesh>
        <mesh position={[-1.57, 0.3, 0]}>
          <boxGeometry args={[0.04, 0.18, 1.12]} />
          <meshStandardMaterial map={hazardTex} roughness={0.45} />
        </mesh>
        {/* Puesto de mando (sin conductor) con volante y asiento ergonómico */}
        <mesh position={[-0.55, 1.04, 0]}><boxGeometry args={[0.5, 0.12, 0.5]} /><meshStandardMaterial color="#181c22" roughness={0.85} /></mesh>
        <mesh position={[-0.76, 1.32, 0]}><boxGeometry args={[0.1, 0.52, 0.45]} /><meshStandardMaterial color="#181c22" roughness={0.85} /></mesh>
        <mesh position={[0.06, 1.16, 0]} rotation={[0, 0, 0.35]}><cylinderGeometry args={[0.04, 0.05, 0.55, 12]} /><meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.35} /></mesh>
        <mesh position={[-0.04, 1.42, 0]} rotation={[Math.PI / 2, 0.35, 0]}><torusGeometry args={[0.15, 0.022, 8, 20]} /><meshStandardMaterial color="#111827" roughness={0.7} /></mesh>
        {/* Jaula de seguridad ROPS con faros LED de trabajo delanteros y pilotos traseros */}
        {[[-1.05, 0.52], [-1.05, -0.52], [0.2, 0.52], [0.2, -0.52]].map(([x, z]) => (
          <mesh key={`${x}${z}`} position={[x, 1.56, z]} castShadow><boxGeometry args={[0.065, 1.24, 0.065]} /><meshStandardMaterial color="#1f2937" metalness={0.74} roughness={0.32} /></mesh>
        ))}
        <mesh position={[-0.42, 2.18, 0]} castShadow><boxGeometry args={[1.38, 0.07, 1.14]} /><meshStandardMaterial color="#1f2937" metalness={0.72} roughness={0.32} /></mesh>
        {[-0.42, 0.42].map((z) => (
          <group key={`fl-${z}`}>
            <mesh position={[0.25, 2.14, z]}><boxGeometry args={[0.08, 0.09, 0.14]} /><meshStandardMaterial color="#ffffff" emissive="#fef08a" emissiveIntensity={2.2} toneMapped={false} /></mesh>
            <mesh position={[-1.57, 0.88, z]}><boxGeometry args={[0.04, 0.1, 0.2]} /><meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={1.9} toneMapped={false} /></mesh>
          </group>
        ))}
        {/* Ruedas giratorias con llanta metálica */}
        <Wheel wheelRef={(r) => { wheels.current[0] = r; }} x={-1.05} z={0.52} r={0.22} />
        <Wheel wheelRef={(r) => { wheels.current[1] = r; }} x={-1.05} z={-0.52} r={0.22} />
        <Wheel wheelRef={(r) => { wheels.current[2] = r; }} x={0.25} z={0.52} r={0.28} />
        <Wheel wheelRef={(r) => { wheels.current[3] = r; }} x={0.25} z={-0.52} r={0.28} />
        {/* Mástil dúplex de acero cepillado + pistón hidráulico cromado */}
        {[-0.36, 0.36].map((z) => (
          <mesh key={z} position={[0.62, 1.48, z]} castShadow>
            <boxGeometry args={[0.1, 2.86, 0.1]} />
            <meshStandardMaterial color="#2b3544" metalness={0.78} roughness={0.28} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
          </mesh>
        ))}
        <mesh position={[0.62, 1.38, 0]} castShadow>
          <cylinderGeometry args={[0.045, 0.05, 2.45, 16]} />
          <meshStandardMaterial color="#dce4ee" metalness={0.95} roughness={0.16} bumpMap={metalPbr.bumpMap} />
        </mesh>
        <group ref={carriage} position={[0.7, 0.12, 0]}>
          <mesh position={[0, 0.45, 0]} castShadow><boxGeometry args={[0.075, 0.92, 1.04]} /><meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.32} /></mesh>
          {[-0.32, 0.32].map((z) => (
            <mesh key={z} position={[0.62, 0.025, z]} castShadow>
              <boxGeometry args={[1.26, 0.055, 0.13]} />
              <meshStandardMaterial color="#374151" metalness={0.82} roughness={0.26} bumpMap={metalPbr.bumpMap} />
            </mesh>
          ))}
          <group ref={stackG} userData={{ woodProbe: { kind: 'agv', id } }} position={[0.65, 0.055, 0]} rotation={[0, Math.PI / 2, 0]} scale={[0.55, 1, 0.55]}><primitive object={stack.group} /></group>
        </group>
        <mesh ref={beacon} position={[-0.9, 2.28, 0]}>
          <cylinderGeometry args={[0.07, 0.08, 0.15, 16]} />
          <meshPhysicalMaterial color="#ff8a00" emissive="#ff8a00" roughness={0.14} clearcoat={0.9} toneMapped={false} />
        </mesh>
        <mesh ref={spot} position={[3.4, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.48, 28]} /><meshBasicMaterial color="#38bdf8" transparent opacity={0.85} depthWrite={false} toneMapped={false} /></mesh>
        {selected && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.022, 0]}><ringGeometry args={[1.7, 1.85, 48]} /><meshBasicMaterial color="#38bdf8" toneMapped={false} /></mesh>}
      </group>
      {showLabels && (
        <Html position={[0, 3.1, 0]} center distanceFactor={10} zIndexRange={[5, 0]}>
          <div ref={tag} className="agv-tag" onClick={() => select(id)}><b>{id} · carretilla</b><span /></div>
        </Html>
      )}
      <VRAgvBadge agvIndex={index} id={id} position={[0, 3.1, 0]} />
    </group>
  );
}

/** Conditioned dry store: corrugated insulated roof, HVAC unit, slots and stacks. */
export function DryStoreZone() {
  const G = ZONES.SEC.geo;
  const clad = useMemo(() => getCladdingPBR(4, 2), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(1), []);
  const stacks = useMemo(() => G.slots.map((_, i) => {
    const grp = new THREE.Group();
    const b = new THREE.Mesh(BOX, sMat('pino', 'dry'));
    b.scale.set(3.2, 0.78, 1.25); b.position.y = 0.45 + 0.39; b.castShadow = true;
    const tag = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: '#3ddc84' }));
    tag.scale.set(0.45, 0.22, 0.02); tag.position.set(0, 1.4, 0.64);
    grp.add(b, tag);
    grp.userData = { b, tag, woodProbe: { kind: 'sec', i } };
    return grp;
  }), [G.slots]);
  useFrame(() => {
    const sec = L()?.sec; if (!sec) return;
    stacks.forEach((grp, i) => {
      const s = sec[i];
      grp.visible = !!s;
      if (!s) return;
      grp.userData.b.material = sMat(s.species, 'dry');
      grp.userData.b.scale.y = 0.13 * Math.min(LAYERS_PER_STACK, Math.max(1, Math.round(s.boards / BOARDS_PER_LAYER)));
      grp.userData.b.position.y = 0.45 + grp.userData.b.scale.y / 2;
      grp.userData.tag.material.color.set(qColor(s.q));
    });
  });
  return (
    <group>
      {G.slots.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          {[-0.45, 0.45].map((dz) => (
            <mesh key={dz} position={[0, 0.22, dz]} castShadow>
              <boxGeometry args={[3.3, 0.14, 0.16]} />
              <meshStandardMaterial color="#475569" metalness={0.72} roughness={0.34} bumpMap={metalPbr.bumpMap} />
            </mesh>
          ))}
          <primitive object={stacks[i]} />
        </group>
      ))}
      {/* Pilares metálicos con protectores de seguridad */}
      {[[-5.4, -3.4], [5.4, -3.4], [-5.4, 0.3], [5.4, 0.3]].map(([x, z]) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          <mesh position={[0, G.roofY / 2, 0]} castShadow><boxGeometry args={[0.2, G.roofY, 0.2]} /><meshStandardMaterial color="#475569" metalness={0.76} roughness={0.3} bumpMap={metalPbr.bumpMap} /></mesh>
          <mesh position={[0, 0.32, 0]}><boxGeometry args={[0.26, 0.64, 0.26]} /><meshStandardMaterial map={hazardTex} roughness={0.45} /></mesh>
        </group>
      ))}
      {/* Cubierta acanalada aislada + LEDs interiores */}
      <mesh position={[0, G.roofY, -1.55]} castShadow receiveShadow>
        <boxGeometry args={[11.4, 0.18, 4.4]} />
        <meshStandardMaterial color="#cbd5c8" map={clad.map} bumpMap={clad.bumpMap} bumpScale={0.03} metalness={0.42} roughness={0.44} />
      </mesh>
      {[-2.8, 2.8].map((lx) => (
        <mesh key={`sled-${lx}`} position={[lx, G.roofY - 0.11, -1.55]}>
          <boxGeometry args={[3.4, 0.04, 0.18]} />
          <meshStandardMaterial color="#ffffff" emissive="#f0fdf4" emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
      ))}
      {/* Unidad climatizadora HVAC y deshumidificador en cubierta */}
      <group position={[3.2, G.roofY + 0.55, -2.1]}>
        <mesh castShadow><boxGeometry args={[2.1, 0.92, 1.35]} /><meshStandardMaterial color="#cbd5e1" metalness={0.72} roughness={0.32} bumpMap={metalPbr.bumpMap} /></mesh>
        {[-0.5, 0.5].map((fx) => (
          <mesh key={fx} position={[fx, 0.48, 0]}><cylinderGeometry args={[0.38, 0.38, 0.06, 18]} /><meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.38} /></mesh>
        ))}
      </group>
      {/* Cerramiento trasero de policarbonato translúcido con montantes */}
      <mesh position={[0, G.roofY / 2, -3.5]}>
        <boxGeometry args={[11, G.roofY, 0.08]} />
        <meshPhysicalMaterial color="#dce6da" transparent opacity={0.42} roughness={0.18} clearcoat={0.7} />
      </mesh>
      {[-2.7, 0, 2.7].map((mx) => (
        <mesh key={`sm-${mx}`} position={[mx, G.roofY / 2, -3.5]}><boxGeometry args={[0.08, G.roofY, 0.12]} /><meshStandardMaterial color="#334155" metalness={0.75} roughness={0.32} /></mesh>
      ))}
      <HangingSign text="SEC · Secos 18 °C · 52 %" position={[0, G.roofY + 1.6, 0.7]} />
      <mesh position={[4.4, 0.01, 2.6]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[2.8, 1.6]} /><meshBasicMaterial color="#e8590c" transparent opacity={0.25} /></mesh>
    </group>
  );
}

/** Water jets over the log piles with the sprinklers on, and tape around quarantined lots. */
export function YardWater() {
  const G = ZONES.ASE.geo;
  const jets = useRef({});
  const tape = useRef({});
  const marks = useRef({});
  useFrame(({ clock }) => {
    const lg = L(); if (!lg) return;
    for (const sp of SPECIES_IDS) {
      const on = !!lg.sprinklers?.[sp] && (lg.yard?.[sp] || 0) > 0;
      const j = jets.current[sp];
      if (j) { j.visible = on; if (on) j.children.forEach((c, i) => { c.scale.set(1 + 0.12 * Math.sin(clock.elapsedTime * 7 + i), 0.85 + 0.25 * Math.sin(clock.elapsedTime * 6 + i), 1); c.material.opacity = 0.45 + 0.2 * Math.sin(clock.elapsedTime * 9 + i); }); }
      if (tape.current[sp]) tape.current[sp].visible = !!lg.quarantine?.[sp];
      const m = marks.current[sp];
      if (m) { const q = lg.yardQ?.[sp]; m.visible = q !== null && q !== undefined; if (m.visible) m.material.color.set(qColor(q)); }
    }
  });
  return (
    <group>
      {SPECIES_IDS.map((sp) => {
        const z = G.pileZ[sp];
        return (
          <group key={sp}>
            <group ref={(r) => { jets.current[sp] = r; }} visible={false}>
              {[-1.8, -0.6, 0.6, 1.8].map((dx, i) => (
                <mesh key={i} position={[G.pileX + dx, 2.6, z]}><coneGeometry args={[1.1, 2.2, 18, 1, true]} /><meshBasicMaterial color="#38bdf8" transparent opacity={0.48} depthWrite={false} side={THREE.DoubleSide} /></mesh>
              ))}
              {[-1.8, -0.6, 0.6, 1.8].map((dx, i) => <mesh key={`p${i}`} position={[G.pileX + dx, 3.75, z]}><cylinderGeometry args={[0.04, 0.04, 0.5, 10]} /><meshStandardMaterial color="#d4ab48" metalness={0.92} roughness={0.24} /></mesh>)}
            </group>
            <mesh ref={(r) => { tape.current[sp] = r; }} visible={false} position={[G.pileX, 0.6, z]} rotation={[-Math.PI / 2, 0, 0]}><torusGeometry args={[2.4, 0.05, 6, 40]} /><meshBasicMaterial color="#ff3b30" /></mesh>
            <mesh ref={(r) => { marks.current[sp] = r; }} visible={false} position={[G.pileX + 2.6, 2.2, z]}><sphereGeometry args={[0.22, 16, 12]} /><meshBasicMaterial color="#3ddc84" /></mesh>
          </group>
        );
      })}
    </group>
  );
}

/** Red rotating beacon on the kiln while it is out of order. */
export function KilnAlarm() {
  const G = ZONES.KILN.geo;
  const m = useRef(null);
  useFrame(({ clock }) => {
    const down = !!L()?.kiln?.down;
    if (!m.current) return;
    m.current.visible = down;
    if (down) { m.current.rotation.y = clock.elapsedTime * 6; m.current.material.emissiveIntensity = 2.2 + Math.sin(clock.elapsedTime * 12); }
  });
  return (
    <mesh ref={m} visible={false} position={[0, G.height + 0.6, (G.chamber[1] + G.chamber[3]) / 2]}>
      <cylinderGeometry args={[0.35, 0.35, 0.5, 12]} />
      <meshPhysicalMaterial color="#ff2a1a" emissive="#ff2a1a" emissiveIntensity={2.2} roughness={0.14} clearcoat={0.9} toneMapped={false} />
    </mesh>
  );
}
