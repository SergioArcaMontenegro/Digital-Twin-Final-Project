// 3D pieces of the wood twin: forklift with its driver, dry store, yard sprinklers and
// quarantine tape, plus a kiln alarm beacon.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { ROLES, LAYERS_PER_STACK, SPECIES_IDS } from '../../../shared/config.js';
import { ZONES } from '../../../shared/zones.js';
import { live } from '../../net/client.js';
import { tickAlpha, lerp, lerpAngle } from '../clock.js';
import { useUI } from '../ui.js';
import { useStack, sMat } from './Machines.jsx';
import { HangingSign } from './common.jsx';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const qColor = (q) => (q === null || q === undefined ? '#3ddc84' : q < 0.7 ? '#ff5a4a' : q < 0.85 ? '#ffb020' : '#3ddc84');
const L = () => live.tick?.logistics;

function Wheel({ x, z, r = 0.22, w = 0.18 }) {
  return <mesh position={[x, r, z]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[r, r, w, 18]} /><meshStandardMaterial color="#151515" /></mesh>;
}

/** Counterbalance forklift driven by a person (index in logistics.agvs). */
export function Forklift({ index, id }) {
  const g = useRef(null), body = useRef(null), carriage = useRef(null), beacon = useRef(null), spot = useRef(null), stackG = useRef(null), tag = useRef(null);
  const stack = useStack(LAYERS_PER_STACK);
  const showLabels = useUI((s) => s.showLabels);
  const select = useUI((s) => s.select);
  const selected = useUI((s) => s.selected === id);
  const vest = ROLES.carretillero.color;
  useFrame(({ clock }) => {
    const a = L()?.agvs?.[index]; if (!a || !g.current) return;
    const p = live.prev?.logistics?.agvs?.find((x) => x.id === id), k = tickAlpha();
    g.current.position.set(p ? lerp(p.x, a.x, k) : a.x, 0, p ? lerp(p.z, a.z, k) : a.z);
    body.current.rotation.y = p ? lerpAngle(p.h, a.h, k) : a.h;
    const lift = p ? lerp(p.liftH, a.liftH, k) : a.liftH;
    carriage.current.position.y = 0.12 + Math.max(0, lift - 0.1) * 1.2 + (a.load ? 0.1 : 0);
    const moving = a.state === 'MOVING';
    beacon.current.material.emissiveIntensity = moving ? (Math.sin(clock.elapsedTime * 10) > 0 ? 3 : 0.3) : 0.4;
    spot.current.visible = moving || a.state === 'WAIT';
    stackG.current.visible = a.load?.kind === 'stack';
    if (a.load?.kind === 'stack') stack.set(Math.ceil(a.load.boards / 6), a.load.species, true);
    if (tag.current) tag.current.querySelector('span').textContent = a.wait || a.mission;
  });
  return (
    <group ref={g} onClick={(e) => { e.stopPropagation(); select(id); }}>
      <group ref={body}>
        <mesh position={[-0.45, 0.55, 0]} castShadow><boxGeometry args={[1.9, 0.7, 1.15]} /><meshStandardMaterial color="#d9480f" metalness={0.25} roughness={0.5} /></mesh>
        <mesh position={[-1.3, 0.65, 0]} castShadow><boxGeometry args={[0.45, 0.9, 1.1]} /><meshStandardMaterial color="#3b3f45" metalness={0.4} /></mesh>
        <mesh position={[-0.55, 1.05, 0]}><boxGeometry args={[0.5, 0.12, 0.5]} /><meshStandardMaterial color="#222" /></mesh>
        <mesh position={[-0.75, 1.3, 0]}><boxGeometry args={[0.1, 0.5, 0.45]} /><meshStandardMaterial color="#222" /></mesh>
        <group position={[-0.5, 1.12, 0]}>
          <mesh position={[0, 0.38, 0]} castShadow><capsuleGeometry args={[0.18, 0.4, 4, 10]} /><meshStandardMaterial color={vest} /></mesh>
          <mesh position={[0.02, 0.86, 0]} castShadow><sphereGeometry args={[0.13, 14, 12]} /><meshStandardMaterial color="#e2b48a" /></mesh>
          <mesh position={[0.02, 0.92, 0]}><sphereGeometry args={[0.145, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color="#f2b705" /></mesh>
        </group>
        {[[-1.05, 0.5], [-1.05, -0.5], [0.2, 0.5], [0.2, -0.5]].map(([x, z]) => <mesh key={`${x}${z}`} position={[x, 1.55, z]}><boxGeometry args={[0.06, 1.2, 0.06]} /><meshStandardMaterial color="#2b2d31" /></mesh>)}
        <mesh position={[-0.42, 2.15, 0]}><boxGeometry args={[1.35, 0.06, 1.1]} /><meshStandardMaterial color="#2b2d31" /></mesh>
        <Wheel x={-1.05} z={0.5} /><Wheel x={-1.05} z={-0.5} /><Wheel x={0.25} z={0.5} r={0.28} /><Wheel x={0.25} z={-0.5} r={0.28} />
        {[-0.35, 0.35].map((z) => <mesh key={z} position={[0.62, 1.45, z]} castShadow><boxGeometry args={[0.09, 2.8, 0.09]} /><meshStandardMaterial color="#3b3f45" metalness={0.6} /></mesh>)}
        <group ref={carriage} position={[0.7, 0.12, 0]}>
          <mesh position={[0, 0.45, 0]}><boxGeometry args={[0.07, 0.9, 1.0]} /><meshStandardMaterial color="#2b2d31" /></mesh>
          {[-0.32, 0.32].map((z) => <mesh key={z} position={[0.62, 0.02, z]} castShadow><boxGeometry args={[1.25, 0.05, 0.12]} /><meshStandardMaterial color="#2b2d31" metalness={0.6} /></mesh>)}
          <group ref={stackG} position={[0.65, 0.05, 0]} rotation={[0, Math.PI / 2, 0]} scale={[0.55, 1, 0.55]}><primitive object={stack.group} /></group>
        </group>
        <mesh ref={beacon} position={[-0.9, 2.25, 0]}><cylinderGeometry args={[0.07, 0.07, 0.14, 14]} /><meshStandardMaterial color="#ff8a00" emissive="#ff8a00" /></mesh>
        <mesh ref={spot} position={[3.4, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.45, 24]} /><meshBasicMaterial color="#3d7bff" transparent opacity={0.8} depthWrite={false} /></mesh>
        {selected && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}><ringGeometry args={[1.7, 1.85, 48]} /><meshBasicMaterial color="#2f8cff" /></mesh>}
      </group>
      {showLabels && (
        <Html position={[0, 3.1, 0]} center distanceFactor={10} zIndexRange={[5, 0]}>
          <div ref={tag} className="agv-tag" onClick={() => select(id)}><b>{id} · carretillero</b><span /></div>
        </Html>
      )}
    </group>
  );
}

/** Conditioned dry store: roof, slots and the stacks kept there. */
export function DryStoreZone() {
  const G = ZONES.SEC.geo;
  const stacks = useMemo(() => G.slots.map(() => {
    const grp = new THREE.Group();
    const b = new THREE.Mesh(BOX, sMat('pino', 'dry'));
    b.scale.set(3.2, 0.78, 1.25); b.position.y = 0.45 + 0.39; b.castShadow = true;
    const tag = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: '#3ddc84' }));
    tag.scale.set(0.45, 0.22, 0.02); tag.position.set(0, 1.4, 0.64);
    grp.add(b, tag);
    grp.userData = { b, tag };
    return grp;
  }), [G.slots]);
  useFrame(() => {
    const sec = L()?.sec; if (!sec) return;
    stacks.forEach((grp, i) => {
      const s = sec[i];
      grp.visible = !!s;
      if (!s) return;
      grp.userData.b.material = sMat(s.species, 'dry');
      grp.userData.b.scale.y = 0.13 * Math.max(1, Math.round(s.boards / 6));
      grp.userData.b.position.y = 0.45 + grp.userData.b.scale.y / 2;
      grp.userData.tag.material.color.set(qColor(s.q));
    });
  });
  return (
    <group>
      {G.slots.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          {[-0.45, 0.45].map((dz) => <mesh key={dz} position={[0, 0.22, dz]}><boxGeometry args={[3.3, 0.12, 0.14]} /><meshStandardMaterial color="#6b6f75" /></mesh>)}
          <primitive object={stacks[i]} />
        </group>
      ))}
      {[[-5.4, -3.4], [5.4, -3.4], [-5.4, 0.3], [5.4, 0.3]].map(([x, z]) => <mesh key={`${x}${z}`} position={[x, G.roofY / 2, z]}><boxGeometry args={[0.18, G.roofY, 0.18]} /><meshStandardMaterial color="#8a9096" metalness={0.5} /></mesh>)}
      <mesh position={[0, G.roofY, -1.55]} castShadow><boxGeometry args={[11.2, 0.12, 4.3]} /><meshStandardMaterial color="#c9d3c0" metalness={0.2} roughness={0.6} /></mesh>
      <mesh position={[0, G.roofY / 2, -3.5]}><boxGeometry args={[11, G.roofY, 0.1]} /><meshStandardMaterial color="#d8dfd2" transparent opacity={0.55} /></mesh>
      <HangingSign text="SEC · Secos 18 °C · 52 %" position={[0, G.roofY + 1.6, 0.7]} />
      <mesh position={[4.4, 0.01, 2.6]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[2.8, 1.6]} /><meshBasicMaterial color="#d9480f" transparent opacity={0.25} /></mesh>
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
                <mesh key={i} position={[G.pileX + dx, 2.6, z]}><coneGeometry args={[1.1, 2.2, 18, 1, true]} /><meshBasicMaterial color="#3fa9ff" transparent opacity={0.5} depthWrite={false} side={THREE.DoubleSide} /></mesh>
              ))}
              {[-1.8, -0.6, 0.6, 1.8].map((dx, i) => <mesh key={`p${i}`} position={[G.pileX + dx, 3.75, z]}><cylinderGeometry args={[0.04, 0.04, 0.5, 8]} /><meshStandardMaterial color="#5b6670" /></mesh>)}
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
    if (down) { m.current.rotation.y = clock.elapsedTime * 6; m.current.material.emissiveIntensity = 2 + Math.sin(clock.elapsedTime * 12); }
  });
  return <mesh ref={m} visible={false} position={[0, G.height + 0.6, (G.chamber[1] + G.chamber[3]) / 2]}><cylinderGeometry args={[0.35, 0.35, 0.5, 6]} /><meshStandardMaterial color="#ff2a1a" emissive="#ff2a1a" emissiveIntensity={2} /></mesh>;
}
