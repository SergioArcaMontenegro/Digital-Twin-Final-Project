// ─────────────────────────────────────────────────────────────────────────────
// Maquinaria y logística de cada zona, en coordenadas LOCALES de la zona.
// Lo dinámico se lee en cada fotograma de la última instantánea (live.tick) y se
// interpola con la anterior para que el movimiento sea suave.
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ZONES, PIECE_Y } from '../../../shared/zones.js';
import { SPECIES, PRODUCTS, BOARDS_PER_LAYER, SAW_LAYERS, LAYERS_PER_STACK } from '../../../shared/config.js';
const PLANKS_PER_LAYER = 6;
import { PALLET_PATTERN, PALLET_TOP, DIMS, woodColor } from '../../../shared/products.js';
import { pileSlot, truckSlot, PILE_CAP, TRUCK_LOGS } from '../../../shared/sim/logistics.js';
import { live } from '../../net/client.js';
import { tickAlpha, lerp } from '../clock.js';
import { useRobotModel, applyJoints } from '../../components/robotCommon';
import { buildProduct, poseFinished } from './products3d.js';
import { steel, FloorLabel } from './common.jsx';
import {
  getBarkPBR,
  getBrushedMetalPBR,
  getCladdingPBR,
  getDiamondPlatePBR,
  getHazardStripeTexture,
  getLogEndPBR,
  getPalletWoodPBR,
  getPowderCoatBump,
  getWoodGrainPBR,
} from './pbrTextures.js';

const LOG_LEN = 4.2, LOG_R = 0.28;
const yellow = { color: '#f2b705', metalness: 0.36, roughness: 0.42 };
const MAT = {
  sticker: new THREE.MeshStandardMaterial({ color: '#785a3a', roughness: 0.92 }),
  pallet: new THREE.MeshStandardMaterial({ color: '#e4cca8', map: getPalletWoodPBR().map, roughness: 0.86, metalness: 0.02 }),
  film: new THREE.MeshPhysicalMaterial({ color: '#e4f0f8', transparent: true, opacity: 0.34, roughness: 0.1, metalness: 0.06, clearcoat: 0.95, clearcoatRoughness: 0.08, depthWrite: false }),
};
const speciesMat = {};
const sMat = (species, kind) => {
  const k = `${species}|${kind}`;
  if (!speciesMat[k]) {
    const S = SPECIES[species] || SPECIES.pino;
    const color = kind === 'bark' ? S.bark : kind === 'end' ? S.end : kind === 'green' ? woodColor(species, 'rough') : woodColor(species, 'planed');
    if (kind === 'bark') {
      const { map, bumpMap } = getBarkPBR();
      speciesMat[k] = new THREE.MeshStandardMaterial({ color, map, bumpMap, bumpScale: 0.048, roughness: 0.96, metalness: 0.0 });
    } else if (kind === 'end') {
      const { map } = getLogEndPBR();
      speciesMat[k] = new THREE.MeshStandardMaterial({ color, map, roughness: 0.88, metalness: 0.0 });
    } else {
      const { map, bumpMap } = getWoodGrainPBR();
      speciesMat[k] = new THREE.MeshStandardMaterial({
        color,
        map,
        bumpMap,
        bumpScale: kind === 'green' ? 0.014 : 0.006,
        roughness: kind === 'green' ? 0.84 : 0.62,
        metalness: 0.02,
      });
    }
  }
  return speciesMat[k];
};
const LOG_GEO = new THREE.CylinderGeometry(LOG_R, LOG_R * 1.05, LOG_LEN, 16).rotateZ(Math.PI / 2);
const BOARD_GEO = new THREE.BoxGeometry(LOG_LEN, 0.05, 0.17);
const BOX = new THREE.BoxGeometry(1, 1, 1);

const L = () => live.tick?.logistics;
const LP = () => live.prev?.logistics;
/** Interpola un número de la logística entre la instantánea anterior y la actual. */
function ip(get, def = 0) {
  const a = LP(), b = L();
  if (!b) return def;
  const vb = get(b);
  if (!a) return vb;
  const va = get(a);
  return typeof va === 'number' && typeof vb === 'number' ? lerp(va, vb, tickAlpha()) : vb;
}

// ═════════════════════════════════════════════════════════════════════════════
// Troncos, tablas y pilas
// ═════════════════════════════════════════════════════════════════════════════
function setLogMat(mesh, species) { mesh.material = [sMat(species, 'bark'), sMat(species, 'end'), sMat(species, 'end')]; }
function Log({ species = 'pino', ...props }) {
  return <mesh geometry={LOG_GEO} material={[sMat(species, 'bark'), sMat(species, 'end'), sMat(species, 'end')]} castShadow receiveShadow {...props} />;
}
function BoardLayer({ species = 'pino', dry = false, ...props }) {
  const m = sMat(species, dry ? 'dry' : 'green');
  return (
    <group {...props}>
      {Array.from({ length: PLANKS_PER_LAYER }, (_, i) => (
        <mesh key={i} geometry={BOARD_GEO} material={m} position={[0, 0.025, (i - 2.5) * 0.2]} castShadow receiveShadow />
      ))}
    </group>
  );
}

/** Pila de tablas imperativa (capas visibles y especie cambiantes). */
function useStack(layers = LAYERS_PER_STACK) {
  return useMemo(() => {
    const g = new THREE.Group();
    const boards = [];
    for (let l = 0; l < layers; l++) {
      for (const x of [-1.7, 0, 1.7]) { const s = new THREE.Mesh(BOX, MAT.sticker); s.scale.set(0.05, 0.025, 1.25); s.position.set(x, l * 0.13 + 0.0125, 0); g.add(s); s.userData.layer = l; }
      for (let i = 0; i < PLANKS_PER_LAYER; i++) {
        const b = new THREE.Mesh(BOARD_GEO, sMat('pino', 'green'));
        b.position.set(0, l * 0.13 + 0.05, (i - 2.5) * 0.2); b.castShadow = true; b.receiveShadow = true;
        b.userData.layer = l; g.add(b); boards.push(b);
      }
    }
    const set = (n, species, dry) => {
      const m = sMat(species || 'pino', dry ? 'dry' : 'green');
      for (const c of g.children) c.visible = c.userData.layer < n;
      for (const b of boards) b.material = m;
    };
    return { group: g, set };
  }, [layers]);
}
function StackStand({ x, z, rot = 0 }) {
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]}>
      {[-0.7, 0.7].map((dz) => (
        <group key={dz}>
          <mesh position={[0, 0.41, dz]} castShadow><boxGeometry args={[4.0, 0.08, 0.12]} /><meshStandardMaterial {...steel} /></mesh>
          {[-1.8, 1.8].map((dx) => <mesh key={dx} position={[dx, 0.2, dz]}><boxGeometry args={[0.1, 0.4, 0.1]} /><meshStandardMaterial {...steel} /></mesh>)}
        </group>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}><planeGeometry args={[4.4, 1.9]} /><meshBasicMaterial color="#f2c230" transparent opacity={0.35} /></mesh>
    </group>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// ASE · patio de troncos, pórtico de troncos, sierra de cinta y pórtico apilador
// ═════════════════════════════════════════════════════════════════════════════
function LogPiles() {
  const G = ZONES.ASE.geo;
  const root = useRef(null);
  const meshes = useMemo(() => {
    const out = {};
    for (const sp of Object.keys(G.pileZ)) out[sp] = Array.from({ length: PILE_CAP }, (_, i) => pileSlot(sp, i));
    return out;
  }, [G]);
  useFrame(() => {
    const lg = L(); if (!lg || !root.current) return;
    root.current.children.forEach((grp) => {
      const n = Math.min(PILE_CAP, lg.yard[grp.userData.sp] || 0);
      grp.children.forEach((m, i) => { m.visible = i < n; });
    });
  });
  return (
    <group>
      <group ref={root} userData={{ woodProbe: { kind: 'palStation', index } }}>
        {Object.entries(meshes).map(([sp, slots]) => (
          <group key={sp} userData={{ sp, woodProbe: { kind: 'yard', sp } }}>{slots.map((p, i) => <Log key={i} species={sp} position={p} />)}</group>
        ))}
      </group>
      {Object.entries(G.pileZ).map(([sp, z]) => (
        <group key={sp}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[G.pileX, 0.006, z]} receiveShadow>
            <planeGeometry args={[LOG_LEN + 0.8, 3.0]} />
            <meshStandardMaterial color="#6e6559" roughness={0.95} />
          </mesh>
          {/* Cunas de acero y puntales laterales de contención de troncos */}
          {[-1.55, 1.55].map((dx) => (
            <group key={`bunk-${dx}`} position={[G.pileX + dx, 0, z]}>
              <mesh position={[0, 0.06, 0]} receiveShadow><boxGeometry args={[0.16, 0.12, 3.05]} /><meshStandardMaterial {...steel} /></mesh>
              {[-1.48, 1.48].map((dz) => (
                <group key={`st-${dz}`} position={[0, 0, dz]}>
                  <mesh position={[0, 0.9, 0]} castShadow><boxGeometry args={[0.12, 1.8, 0.12]} /><meshStandardMaterial color="#334155" metalness={0.72} roughness={0.34} /></mesh>
                  <mesh position={[0, 1.82, 0]}><boxGeometry args={[0.14, 0.14, 0.14]} /><meshStandardMaterial color="#eab308" roughness={0.4} /></mesh>
                </group>
              ))}
            </group>
          ))}
          <FloorLabel text={SPECIES[sp].name.toUpperCase()} position={[G.pileX - LOG_LEN / 2 - 1.1, 0.012, z]} height={0.42} color="#334155" rotation={[-Math.PI / 2, 0, Math.PI / 2]} />
        </group>
      ))}
    </group>
  );
}

function LogTruck() {
  const G = ZONES.ASE.geo.truck;
  const g = useRef(null), logs = useRef(null), door = useRef(null), lightMat = useRef(null);
  const doorOpen = useRef(0);
  useFrame((_, dt) => {
    const lg = L(); if (!lg || !g.current) return;
    const T = lg.logTruck;
    const tx = ip((s) => s.logTruck.x, -60);
    // Ocultar el camión cuando está lejos fuera de la nave y abrir el portón al entrar/salir
    g.current.visible = T.state !== 'NONE' && tx > -32;
    if (g.current.visible) {
      g.current.position.x = tx;
      logs.current.children.forEach((m, i) => { m.visible = i < T.logs.length; if (m.visible) setLogMat(m, T.logs[i]); });
    }
    const wantOpen = T.state === 'ARRIVING' || T.state === 'LEAVING' || (T.state !== 'NONE' && tx < -16);
    doorOpen.current += ((wantOpen ? 1 : 0) - doorOpen.current) * Math.min(1, dt * 4.5);
    if (door.current) {
      const hFrac = Math.max(0.06, 1 - doorOpen.current * 0.92);
      door.current.scale.y = hFrac;
      door.current.position.y = 4.6 - (4.6 * hFrac) / 2;
    }
    if (lightMat.current) {
      const col = doorOpen.current > 0.6 ? '#22c55e' : '#ef4444';
      lightMat.current.color.set(col);
      lightMat.current.emissive.set(col);
    }
  });
  const bay = (G.x0 + G.x1) / 2;
  return (
    <group>
      {/* Portón seccional motorizado en la pared oeste para el acceso del camión de troncos */}
      <group position={[-22.92, 0, G.z]}>
        {/* Hueco oscuro de paso (evita ver pared sólida cuando el portón se abre) */}
        <mesh position={[-0.04, 2.3, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[4.4, 4.6]} />
          <meshBasicMaterial color="#0b1016" />
        </mesh>
        {/* Marco amarillo industrial del portón */}
        {[-2.35, 2.35].map((dz) => (
          <mesh key={`gf-${dz}`} position={[0.08, 2.35, dz]} castShadow>
            <boxGeometry args={[0.26, 4.7, 0.28]} />
            <meshStandardMaterial color="#eab308" metalness={0.35} roughness={0.45} />
          </mesh>
        ))}
        <mesh position={[0.08, 4.78, 0]} castShadow>
          <boxGeometry args={[0.3, 0.32, 4.98]} />
          <meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.38} />
        </mesh>
        {/* Persiana enrollable seccional motorizada */}
        <mesh ref={door} position={[0.05, 2.3, 0]} castShadow>
          <boxGeometry args={[0.1, 4.6, 4.42]} />
          <meshStandardMaterial color="#475569" metalness={0.55} roughness={0.45} />
        </mesh>
        {/* Semáforo de acceso del portón */}
        <mesh position={[0.24, 4.3, -2.35]}>
          <boxGeometry args={[0.14, 0.34, 0.14]} />
          <meshStandardMaterial color="#111827" />
        </mesh>
        <mesh position={[0.32, 4.3, -2.35]}>
          <sphereGeometry args={[0.06, 12, 12]} />
          <meshStandardMaterial ref={lightMat} color="#ef4444" emissive="#ef4444" emissiveIntensity={1.8} toneMapped={false} />
        </mesh>
      </group>

      {/* Camión de troncos */}
      <group ref={g} position={[bay, 0, G.z]} visible={false}>
        <group position={[-bay, 0, -G.z]}>
          <group ref={logs} userData={{ woodProbe: { kind: 'logTruck' } }}>{Array.from({ length: TRUCK_LOGS }, (_, i) => <Log key={i} position={truckSlot(i)} />)}</group>
        </group>
        <mesh position={[0, 1.15, 0]} castShadow receiveShadow><boxGeometry args={[10.5, 0.2, 2.4]} /><meshStandardMaterial color="#555" /></mesh>
        {[-4, -1.5, 1, 3.5].map((x) => <mesh key={x} position={[x, 1.6, 0]}><boxGeometry args={[0.1, 1.0, 2.5]} /><meshStandardMaterial color="#3b3f45" /></mesh>)}
        {[-3.6, -2.4, 3.2].map((x) => [-1.05, 1.05].map((z) => (
          <mesh key={`${x}${z}`} position={[x, 0.5, z]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.5, 0.5, 0.3, 20]} /><meshStandardMaterial color="#151515" /></mesh>
        )))}
        <group position={[6.6, 0, 0]}>
          <mesh position={[0, 1.7, 0]} castShadow><boxGeometry args={[2.4, 2.6, 2.5]} /><meshStandardMaterial color="#2f6b4f" metalness={0.38} roughness={0.32} /></mesh>
          <mesh position={[1.22, 2.3, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[2.15, 0.92]} /><meshStandardMaterial color="#9cc7e0" metalness={0.35} roughness={0.12} /></mesh>
          <mesh position={[1.22, 1.25, 0]}><boxGeometry args={[0.06, 0.65, 1.75]} /><meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} /></mesh>
          <mesh position={[1.26, 0.72, 0]}><boxGeometry args={[0.14, 0.28, 2.52]} /><meshStandardMaterial color="#374151" metalness={0.65} roughness={0.4} /></mesh>
          {[-0.9, 0.9].map((z) => <mesh key={`hl-${z}`} position={[1.24, 0.92, z]}><boxGeometry args={[0.06, 0.18, 0.34]} /><meshStandardMaterial color="#fffbeb" emissive="#fde68a" emissiveIntensity={1.2} /></mesh>)}
          {[-1.05, 1.05].map((z) => (
            <group key={z} position={[0.3, 0.5, z]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.5, 0.5, 0.3, 20]} /><meshStandardMaterial color="#151515" roughness={0.9} /></mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.28, 0.28, 0.32, 16]} /><meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} /></mesh>
            </group>
          ))}
        </group>
      </group>
    </group>
  );
}

/** Garra hidráulica articulada del robot araña portatroncos (4 patas articuladas con pistones). */
function SpiderClaw({ side, refCb }) {
  return (
    <group ref={refCb} position={[0, -0.18, side * 0.26]}>
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.06, 0.06, 2.75, 14]} />
        <meshStandardMaterial color="#334155" metalness={0.8} roughness={0.28} />
      </mesh>
      {[-1.15, 1.15].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          {/* Brazo superior */}
          <mesh position={[0, -0.18, side * 0.16]} rotation={[side * 0.45, 0, 0]} castShadow>
            <boxGeometry args={[0.14, 0.44, 0.12]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.38} roughness={0.36} />
          </mesh>
          {/* Pistón hidráulico cromado */}
          <mesh position={[0, -0.06, side * 0.28]} rotation={[side * 0.65, 0, 0]}>
            <cylinderGeometry args={[0.032, 0.032, 0.34, 10]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
          </mesh>
          {/* Pinza curva inferior de acero endurecido */}
          <mesh position={[0, -0.52, side * 0.24]} rotation={[side * -0.35, 0, 0]} castShadow>
            <boxGeometry args={[0.11, 0.46, 0.10]} />
            <meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.3} />
          </mesh>
          {/* Punta roja de agarre */}
          <mesh position={[0, -0.72, side * 0.08]} rotation={[side * -1.05, 0, 0]} castShadow>
            <boxGeometry args={[0.10, 0.24, 0.08]} />
            <meshStandardMaterial color="#dc2626" metalness={0.45} roughness={0.35} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function LogGantry() {
  const G = ZONES.ASE.geo.logGantry, z0 = -G.z, z1 = G.z;
  const bridge = useRef(null), trolley = useRef(null), head = useRef(null), cableA = useRef(null), cableB = useRef(null), log = useRef(null), beacon = useRef(null);
  const claws = useRef([]);
  const cols = useMemo(() => { const out = []; for (let x = G.x0; x <= G.x1 + 0.01; x += 5) out.push(x); return out; }, [G]);
  useFrame(({ clock }) => {
    const lg = L(); if (!lg || !bridge.current) return;
    bridge.current.position.x = ip((s) => s.logGantry.x);
    trolley.current.position.z = ip((s) => s.logGantry.z);
    const y = ip((s) => s.logGantry.y, 6);
    head.current.position.set(0, y - G.railY, 0);
    const len = Math.max(0.05, G.railY - 0.3 - y);
    for (const c of [cableA.current, cableB.current]) {
      if (c) { c.scale.y = len; c.position.y = -0.3 - len / 2; }
    }
    const open = (1 - ip((s) => s.logGantry.claw)) * 0.72;
    if (claws.current[0]) claws.current[0].rotation.x = -open;
    if (claws.current[1]) claws.current[1].rotation.x = open;
    log.current.visible = !!lg.logGantry.carrying;
    if (lg.logGantry.carrying) setLogMat(log.current, lg.logGantry.carrying);
    if (beacon.current) {
      const busy = lg.logGantry.state !== 'Parado' && !String(lg.logGantry.state).startsWith('Sin');
      beacon.current.emissiveIntensity = busy ? 1.5 + 0.8 * Math.sin(clock.elapsedTime * 8) : 0.3;
    }
  });
  return (
    <group>
      {[z0, z1].map((z) => (
        <group key={z}>
          <mesh position={[(G.x0 + G.x1) / 2, G.railY, z]} castShadow><boxGeometry args={[G.x1 - G.x0 + 1, 0.48, 0.38]} /><meshStandardMaterial color="#f59e0b" metalness={0.35} roughness={0.42} /></mesh>
          {cols.map((x) => <mesh key={x} position={[x, G.railY / 2, z]} castShadow><boxGeometry args={[0.38, G.railY, 0.38]} /><meshStandardMaterial {...steel} /></mesh>)}
        </group>
      ))}
      <group ref={bridge} position={[-10, G.railY + 0.45, 0]}>
        {[-0.42, 0.42].map((dx) => (
          <mesh key={dx} position={[dx, 0, 0]} castShadow>
            <boxGeometry args={[0.32, 0.72, z1 - z0 + 0.6]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.38} roughness={0.4} />
          </mesh>
        ))}
        {[z0, z1].map((z) => (
          <mesh key={z} position={[0, -0.22, z]} castShadow>
            <boxGeometry args={[2.3, 0.38, 0.64]} />
            <meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.38} />
          </mesh>
        ))}
        <group ref={trolley} position={[0, -0.45, 0]}>
          <mesh position={[0, 0.56, 0]} castShadow><boxGeometry args={[1.55, 0.56, 1.3]} /><meshStandardMaterial color="#252e3a" metalness={0.62} roughness={0.35} /></mesh>
          <mesh position={[0, 0.88, 0.45]}>
            <cylinderGeometry args={[0.07, 0.08, 0.18, 14]} />
            <meshStandardMaterial ref={beacon} color="#f59e0b" emissive="#f59e0b" emissiveIntensity={1.5} toneMapped={false} />
          </mesh>
          <mesh ref={cableA} position={[-0.75, 0, 0]}><cylinderGeometry args={[0.025, 0.025, 1, 8]} /><meshStandardMaterial color="#1e293b" metalness={0.8} /></mesh>
          <mesh ref={cableB} position={[0.75, 0, 0]}><cylinderGeometry args={[0.025, 0.025, 1, 8]} /><meshStandardMaterial color="#1e293b" metalness={0.8} /></mesh>
          <group ref={head}>
            <mesh castShadow><boxGeometry args={[2.95, 0.34, 0.62]} /><meshStandardMaterial color="#1f2937" metalness={0.68} roughness={0.34} /></mesh>
            <mesh position={[0, 0.22, 0]} castShadow><cylinderGeometry args={[0.28, 0.34, 0.26, 18]} /><meshStandardMaterial color="#f59e0b" metalness={0.4} roughness={0.38} /></mesh>
            <mesh position={[0, 0.02, 0.32]}><boxGeometry args={[2.6, 0.07, 0.03]} /><meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.2} toneMapped={false} /></mesh>
            <mesh position={[0, 0.02, -0.32]}><boxGeometry args={[2.6, 0.07, 0.03]} /><meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.2} toneMapped={false} /></mesh>
            <SpiderClaw side={-1} refCb={(r) => { claws.current[0] = r; }} />
            <SpiderClaw side={1} refCb={(r) => { claws.current[1] = r; }} />
            <mesh ref={log} geometry={LOG_GEO} position={[0, -0.58, 0]} userData={{ woodProbe: { kind: 'logGantry' } }} castShadow />
          </group>
        </group>
      </group>
    </group>
  );
}

/** Textura procedural metálica de disco de sierra circular dentada (para apreciar el giro real). */
let _sawBladeTex = null;
function getSawBladeTexture() {
  if (_sawBladeTex) return _sawBladeTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  const cx = 128, cy = 128;

  // Dientes exteriores de carburo
  const teeth = 28;
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2;
    const a1 = ((i + 0.45) / teeth) * Math.PI * 2;
    const a2 = ((i + 0.72) / teeth) * Math.PI * 2;
    const rOut = 124, rIn = 104;
    if (i === 0) ctx.moveTo(cx + Math.cos(a0) * rIn, cy + Math.sin(a0) * rIn);
    else ctx.lineTo(cx + Math.cos(a0) * rIn, cy + Math.sin(a0) * rIn);
    ctx.lineTo(cx + Math.cos(a1) * rOut, cy + Math.sin(a1) * rOut);
    ctx.lineTo(cx + Math.cos(a2) * rIn, cy + Math.sin(a2) * rIn);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Cuerpo metálico con ranuras de dilatación (se ve clarísimo el giro a alta velocidad)
  const g = ctx.createRadialGradient(cx, cy, 18, cx, cy, 106);
  g.addColorStop(0, '#94a3b8');
  g.addColorStop(0.55, '#e2e8f0');
  g.addColorStop(0.85, '#94a3b8');
  g.addColorStop(1, '#64748b');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, 104, 0, Math.PI * 2);
  ctx.fill();

  // 4 ranuras de refrigeración + marcas radiales oscuras para que el giro se aprecie al instante
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 6;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 38, cy + Math.sin(a) * 38);
    ctx.lineTo(cx + Math.cos(a) * 94, cy + Math.sin(a) * 94);
    ctx.stroke();
  }

  // Brida central roja industrial
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.arc(cx, cy, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  _sawBladeTex = tex;
  return tex;
}

/** Textura animada de cinta transportadora industrial con nervios de arrastre y flechas de avance. */
function makeConveyorBeltTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  // Goma industrial oscura
  ctx.fillStyle = '#1f2630';
  ctx.fillRect(0, 0, 512, 256);
  // Bordes amarillos de guía
  ctx.fillStyle = '#ca8a04';
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillRect(0, 242, 512, 14);
  // Nervios transversales de arrastre + chevrons sutiles
  for (let x = 0; x < 512; x += 64) {
    ctx.fillStyle = '#334155';
    ctx.fillRect(x, 16, 12, 224);
    ctx.fillStyle = '#111827';
    ctx.fillRect(x + 12, 16, 4, 224);
    // Flecha de dirección de avance (+X)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x + 26, 98);
    ctx.lineTo(x + 44, 128);
    ctx.lineTo(x + 26, 158);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.anisotropy = 8;
  return tex;
}

function Sawmill() {
  const S = ZONES.ASE.geo.saw;
  const log = useRef(null), carriage = useRef(null), blades = useRef([]), boards = useRef(null);
  const laserRef = useRef(null), dustRef = useRef(null), beaconRef = useRef(null);
  const bladeTex = useMemo(() => getSawBladeTexture(), []);
  const beltTex = useMemo(() => makeConveyorBeltTexture(), []);
  const bladeZs = [-0.48, -0.24, 0, 0.24, 0.48];
  const dustData = useMemo(() => Array.from({ length: 18 }, (_, i) => ({
    dx: 0.15 + ((i * 37) % 10) * 0.09,
    dy: 0.45 + ((i * 53) % 10) * 0.08,
    dz: ((i * 71) % 10 - 5) * 0.12,
    ph: (i * 0.17) % 1,
  })), []);

  useFrame(({ clock }, dt) => {
    const lg = L(); if (!lg || !log.current) return;
    const cut = lg.saw.state === 'CUT';
    const sp = cut ? lg.saw.species : lg.deck;
    const x = cut ? ip((s) => s.saw.logX) : S.deckX;

    // División progresiva en tiempo real justo al pasar por las 5 sierras (S.headX):
    // el tronco sin cortar se acorta al entrar en los discos mientras las 6 tablas emergen por detrás.
    const front = x + LOG_LEN / 2;
    const back = x - LOG_LEN / 2;
    const cutFrac = cut ? Math.max(0, Math.min(1, (front - S.headX) / LOG_LEN)) : 0;

    log.current.visible = !!sp && cutFrac < 0.98;
    if (log.current.visible && sp) {
      setLogMat(log.current, sp);
      const rem = Math.max(0.02, 1 - cutFrac);
      log.current.scale.set(rem, 1, 1);
      log.current.position.x = back + (LOG_LEN * rem) / 2;
    }
    carriage.current.position.x = x;

    // Giro rápido de las 5 sierras circulares dentadas y avance real de la cinta transportadora
    blades.current.forEach((b) => { if (b) b.rotation.z -= dt * (cut ? 28 : 4); });
    beltTex.offset.x -= dt * (cut ? 1.6 : 0.28);

    const showBoards = !!lg.outfeed || (cut && cutFrac > 0.02);
    boards.current.visible = showBoards;
    const bSpecies = lg.outfeed || sp;
    if (showBoards && bSpecies) {
      const bFrac = lg.outfeed ? 1 : Math.max(0.02, cutFrac);
      boards.current.scale.set(bFrac, 1, 1);
      boards.current.position.x = lg.outfeed ? S.outX : Math.min(S.outX, front - (LOG_LEN * bFrac) / 2);
      boards.current.children.forEach((m) => { if (!m.userData?.isSticker) m.material = sMat(bSpecies, 'green'); });
    }

    // Láser guía y lluvia intensa de serrín cuando las sierras muerden la madera
    const cuttingNow = cut && cutFrac > 0.01 && cutFrac < 0.99;
    if (laserRef.current) laserRef.current.visible = cut;
    if (dustRef.current) {
      dustRef.current.visible = cuttingNow;
      if (cuttingNow) {
        const t = clock.elapsedTime;
        dustRef.current.children.forEach((m, i) => {
          const d = dustData[i];
          const p = (t * 2.8 + d.ph) % 1;
          m.position.set(d.dx * (0.4 + p * 2.4), p * d.dy - p * p * 0.95, d.dz * (1 + p * 2.0));
          m.scale.setScalar(0.8 + p * 1.1);
        });
      }
    }
    if (beaconRef.current) {
      const col = cut ? '#22c55e' : '#f59e0b';
      beaconRef.current.color.set(col);
      beaconRef.current.emissive.set(col);
      beaconRef.current.emissiveIntensity = cut ? 1.8 + 0.6 * Math.sin(clock.elapsedTime * 8) : 0.7;
    }
  });

  const y = S.y, z = S.z;

  return (
    <group>
      {/* Foso / bancada metálica principal con bandas amarillas de seguridad */}
      <mesh position={[(S.deckX + S.outX) / 2, 0.04, z]} receiveShadow>
        <boxGeometry args={[S.outX - S.deckX + 6.8, 0.08, 3.1]} />
        <meshStandardMaterial color="#1f2937" metalness={0.45} roughness={0.65} />
      </mesh>
      {[-1.5, 1.5].map((dz) => (
        <mesh key={`sb-${dz}`} position={[(S.deckX + S.outX) / 2, 0.085, z + dz]}>
          <boxGeometry args={[S.outX - S.deckX + 6.8, 0.02, 0.1]} />
          <meshStandardMaterial color="#eab308" roughness={0.45} />
        </mesh>
      ))}

      {/* Cinta transportadora de entrada en movimiento (lleva el tronco hacia las sierras) */}
      <group position={[S.deckX, 0, z]}>
        {/* Chasis y patas de la cinta */}
        {[-1.02, 1.02].map((dz) => (
          <mesh key={`df-${dz}`} position={[0, y - 0.16, dz]} castShadow receiveShadow>
            <boxGeometry args={[6.1, 0.24, 0.14]} />
            <meshStandardMaterial color="#2b3544" metalness={0.62} roughness={0.38} />
          </mesh>
        ))}
        {[-2.6, 0, 2.6].map((lx) => [-0.96, 0.96].map((lz) => (
          <mesh key={`dl-${lx}${lz}`} position={[lx, (y - 0.24) / 2, lz]} castShadow>
            <boxGeometry args={[0.12, y - 0.24, 0.12]} />
            <meshStandardMaterial color="#334155" metalness={0.65} roughness={0.38} />
          </mesh>
        )))}
        {/* Banda de goma animada avanzando hacia las sierras */}
        <mesh position={[0, y - 0.04, 0]} receiveShadow>
          <boxGeometry args={[6.0, 0.08, 1.92]} />
          <meshStandardMaterial map={beltTex} roughness={0.78} metalness={0.08} />
        </mesh>
      </group>

      {/* Carro portatroncos hidráulico con mordazas de sujeción */}
      <group ref={carriage} position={[S.deckX, 0, z]}>
        <mesh position={[0, y - 0.22, 0]} castShadow>
          <boxGeometry args={[4.6, 0.24, 1.48]} />
          <meshStandardMaterial color="#0284c7" metalness={0.45} roughness={0.4} />
        </mesh>
        {[-1.7, 0, 1.7].map((dx) => (
          <group key={dx} position={[dx, y + 0.18, -0.52]}>
            <mesh castShadow><boxGeometry args={[0.18, 0.64, 0.16]} /><meshStandardMaterial color="#dc2626" metalness={0.35} roughness={0.4} /></mesh>
            <mesh position={[0, 0.2, 0.16]}><boxGeometry args={[0.12, 0.12, 0.26]} /><meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.2} /></mesh>
          </group>
        ))}
      </group>

      {/* Tronco en proceso */}
      <mesh ref={log} geometry={LOG_GEO} position={[S.deckX, y + LOG_R, z]} userData={{ woodProbe: { kind: 'saw' } }} castShadow />

      {/* Pórtico industrial con tren de 5 sierras circulares dentadas visibles cortando el tronco */}
      <group position={[S.headX, 0, z]}>
        {/* Columnas laterales robustas (despejando totalmente la visión de las sierras) */}
        {[-1.58, 1.65].map((cz) => (
          <mesh key={`sc-${cz}`} position={[0, 2.3, cz]} castShadow receiveShadow>
            <boxGeometry args={[0.88, 4.6, 0.62]} />
            <meshStandardMaterial color="#1f4d3f" metalness={0.42} roughness={0.42} />
          </mesh>
        ))}
        {/* Puente superior + motor eléctrico lateral */}
        <mesh position={[0, 4.45, 0.04]} castShadow>
          <boxGeometry args={[0.96, 0.52, 3.85]} />
          <meshStandardMaterial color="#1f4d3f" metalness={0.45} roughness={0.4} />
        </mesh>
        <mesh position={[0, y + 0.42, -1.98]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.36, 0.36, 0.68, 20]} />
          <meshStandardMaterial color="#2563eb" metalness={0.55} roughness={0.35} />
        </mesh>

        {/* Eje motriz horizontal + 5 DISCOS DE SIERRA CIRCULAR DENTADA girando a través del tronco */}
        <group position={[0, y + 0.36, 0]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.075, 0.075, 3.3, 16]} />
            <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.22} />
          </mesh>
          {bladeZs.map((bz, idx) => (
            <group key={`bl-${bz}`} ref={(r) => { blades.current[idx] = r; }} position={[0, 0, bz]}>
              {/* Disco metálico dentado visible por ambas caras */}
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.56, 0.56, 0.022, 28]} />
                <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.22} />
              </mesh>
              <mesh position={[0, 0, 0.015]}>
                <planeGeometry args={[1.32, 1.32]} />
                <meshBasicMaterial map={bladeTex} transparent alphaTest={0.25} side={THREE.DoubleSide} />
              </mesh>
              <mesh position={[0, 0, -0.015]}>
                <planeGeometry args={[1.32, 1.32]} />
                <meshBasicMaterial map={bladeTex} transparent alphaTest={0.25} side={THREE.DoubleSide} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Capota superior amarilla abatible sobre la parte alta de los discos (deja ver toda la zona de corte) */}
        <mesh position={[0, y + 1.08, 0]} castShadow>
          <boxGeometry args={[1.45, 0.14, 1.35]} />
          <meshStandardMaterial color="#eab308" metalness={0.3} roughness={0.42} />
        </mesh>

        {/* Láser rojo guía de corte sobre el tronco */}
        <mesh ref={laserRef} visible={false} position={[-0.35, y + 0.62, 0]}>
          <boxGeometry args={[0.025, 0.025, 2.2]} />
          <meshBasicMaterial color="#ef4444" toneMapped={false} />
        </mesh>

        {/* Lluvia intensa de serrín y virutas saliendo de las sierras al cortar */}
        <group ref={dustRef} visible={false} position={[0.2, y + 0.35, 0]}>
          {dustData.map((_, i) => (
            <mesh key={`d-${i}`}>
              <boxGeometry args={[0.1, 0.07, 0.1]} />
              <meshBasicMaterial color={i % 3 === 0 ? '#f5d08a' : '#d9a760'} />
            </mesh>
          ))}
        </group>

        {/* Campana y conducto de aspiración de serrín */}
        <mesh position={[0, 4.95, 0]} castShadow>
          <cylinderGeometry args={[0.26, 0.52, 0.55, 16]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.78} roughness={0.28} />
        </mesh>
        <mesh position={[0, 7.0, 0]}>
          <cylinderGeometry args={[0.24, 0.24, 3.7, 16]} />
          <meshStandardMaterial color="#b8c0c8" metalness={0.8} roughness={0.26} />
        </mesh>

        {/* Pupitre de control del aserradero con baliza de estado */}
        <group position={[-1.4, 0, 2.45]}>
          <mesh position={[0, 0.65, 0]} castShadow><boxGeometry args={[0.85, 1.3, 0.58]} /><meshStandardMaterial color="#252e3a" metalness={0.55} roughness={0.38} /></mesh>
          <mesh position={[0, 1.36, 0.04]} rotation={[-0.45, 0, 0]}><boxGeometry args={[0.72, 0.38, 0.06]} /><meshStandardMaterial color="#0b1522" emissive="#0ea5e9" emissiveIntensity={0.85} /></mesh>
          <mesh position={[0.32, 1.62, -0.18]}>
            <cylinderGeometry args={[0.06, 0.07, 0.16, 14]} />
            <meshStandardMaterial ref={beaconRef} color="#22c55e" emissive="#22c55e" emissiveIntensity={1.5} toneMapped={false} />
          </mesh>
        </group>
      </group>

      {/* Cinta transportadora de salida en movimiento (evacúa las 6 tablas recién cortadas) */}
      <group position={[S.outX, 0, z]}>
        {[-1.02, 1.02].map((dz) => (
          <mesh key={`of-${dz}`} position={[0, y - 0.16, dz]} castShadow receiveShadow>
            <boxGeometry args={[6.1, 0.24, 0.14]} />
            <meshStandardMaterial color="#2b3544" metalness={0.62} roughness={0.38} />
          </mesh>
        ))}
        {[-2.6, 0, 2.6].map((lx) => [-0.96, 0.96].map((lz) => (
          <mesh key={`ol-${lx}${lz}`} position={[lx, (y - 0.24) / 2, lz]} castShadow>
            <boxGeometry args={[0.12, y - 0.24, 0.12]} />
            <meshStandardMaterial color="#334155" metalness={0.65} roughness={0.38} />
          </mesh>
        )))}
        <mesh position={[0, y - 0.04, 0]} receiveShadow>
          <boxGeometry args={[6.0, 0.08, 1.92]} />
          <meshStandardMaterial map={beltTex} roughness={0.78} metalness={0.08} />
        </mesh>
      </group>

      {/* 5 capas de tablas apiladas una encima de otra recién aserradas */}
      <group ref={boards} position={[S.outX, y, z]} userData={{ woodProbe: { kind: 'outfeed' } }}>
        {Array.from({ length: SAW_LAYERS }, (_, l) => (
          Array.from({ length: PLANKS_PER_LAYER }, (__, i) => (
            <mesh key={`b-${l}-${i}`} geometry={BOARD_GEO} position={[0, l * 0.13 + 0.05, (i - 2.5) * 0.2]} castShadow receiveShadow />
          ))
        )).flat()}
        {Array.from({ length: SAW_LAYERS }, (_, l) => (
          [-1.7, 0, 1.7].map((sx) => (
            <mesh key={`st-${l}-${sx}`} geometry={BOX} material={MAT.sticker} position={[sx, l * 0.13 + 0.0125, 0]} scale={[0.05, 0.025, 1.25]} userData={{ isSticker: true }} />
          ))
        )).flat()}
      </group>
    </group>
  );
}

function StackerGantry() {
  const S = ZONES.ASE.geo.stacker;
  const bridge = useRef(null), trolley = useRef(null), mast = useRef(null), beam = useRef(null), layer = useRef(null), vacLed = useRef(null);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  useFrame(() => {
    const lg = L(); if (!lg || !bridge.current) return;
    bridge.current.position.x = ip((s) => s.stacker.x);
    trolley.current.position.z = ip((s) => s.stacker.z);
    const y = ip((s) => s.stacker.y, 3.6);
    beam.current.position.y = y - S.railY;
    const len = S.railY - 0.2 - y;
    mast.current.scale.y = Math.max(0.1, len);
    mast.current.position.y = -0.2 - len / 2;
    const hasLoad = !!lg.stacker.carrying;
    layer.current.visible = hasLoad;
    if (hasLoad) layer.current.children.forEach((m) => { if (!m.userData?.isSticker) m.material = sMat(lg.stacker.carrying, 'green'); });
    if (vacLed.current) {
      const col = hasLoad ? '#22c55e' : '#38bdf8';
      vacLed.current.color.set(col);
      vacLed.current.emissive.set(col);
    }
  });
  return (
    <group>
      {[S.z0, S.z1].map((z) => (
        <group key={z}>
          <mesh position={[(S.x0 + S.x1) / 2, S.railY, z]} castShadow><boxGeometry args={[S.x1 - S.x0, 0.36, 0.32]} /><meshPhysicalMaterial color="#1d5b9c" metalness={0.5} roughness={0.34} clearcoat={0.4} bumpMap={powderBump} bumpScale={0.002} /></mesh>
          {[S.x0, (S.x0 + S.x1) / 2, S.x1].map((x) => <mesh key={x} position={[x, S.railY / 2, z]} castShadow><boxGeometry args={[0.3, S.railY, 0.3]} /><meshStandardMaterial {...steel} bumpMap={powderBump} /></mesh>)}
        </group>
      ))}
      <group ref={bridge} position={[12, S.railY + 0.3, 0]}>
        {[-0.28, 0.28].map((dx) => (
          <mesh key={dx} position={[dx, 0, (S.z0 + S.z1) / 2]} castShadow>
            <boxGeometry args={[0.24, 0.44, S.z1 - S.z0 + 0.45]} />
            <meshPhysicalMaterial color="#1d5b9c" metalness={0.5} roughness={0.34} clearcoat={0.4} />
          </mesh>
        ))}
        <group ref={trolley} position={[0, -0.3, 0]}>
          <mesh position={[0, 0.3, 0]} castShadow><boxGeometry args={[1.05, 0.42, 0.88]} /><meshStandardMaterial color="#252e3a" metalness={0.62} roughness={0.34} /></mesh>
          <mesh ref={mast} castShadow><boxGeometry args={[0.24, 1, 0.24]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.22} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
          <group ref={beam}>
            <mesh castShadow><boxGeometry args={[4.45, 0.16, 0.28]} /><meshPhysicalMaterial color="#eab308" metalness={0.35} roughness={0.34} clearcoat={0.45} /></mesh>
            {/* Tira LED de estado de vacío */}
            <mesh position={[0, 0.02, 0.15]}><boxGeometry args={[3.8, 0.04, 0.02]} /><meshStandardMaterial ref={vacLed} color="#38bdf8" emissive="#38bdf8" emissiveIntensity={1.5} toneMapped={false} /></mesh>
            {/* 10 ventosas neumáticas articuladas con fuelles de goma */}
            {[-1.8, -0.9, 0, 0.9, 1.8].map((x) => [-0.42, 0.42].map((dz) => (
              <group key={`${x}${dz}`} position={[x, -0.08, dz]}>
                <mesh position={[0, 0.04, -dz * 0.5]}><boxGeometry args={[0.05, 0.05, Math.abs(dz)]} /><meshStandardMaterial color="#334155" metalness={0.75} /></mesh>
                <mesh position={[0, -0.02, 0]}><cylinderGeometry args={[0.025, 0.025, 0.08, 10]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} /></mesh>
                <mesh position={[0, -0.08, 0]}><cylinderGeometry args={[0.04, 0.075, 0.06, 16]} /><meshStandardMaterial color="#14181f" roughness={0.88} /></mesh>
              </group>
            )))}
            <group ref={layer} position={[0, -0.19 - SAW_LAYERS * 0.13, 0]} userData={{ woodProbe: { kind: 'stacker' } }}>
              {Array.from({ length: SAW_LAYERS }, (_, l) => (
                Array.from({ length: PLANKS_PER_LAYER }, (__, i) => (
                  <mesh key={`sb-${l}-${i}`} geometry={BOARD_GEO} position={[0, l * 0.13 + 0.05, (i - 2.5) * 0.2]} castShadow />
                ))
              )).flat()}
              {Array.from({ length: SAW_LAYERS }, (_, l) => (
                [-1.7, 0, 1.7].map((sx) => (
                  <mesh key={`ss-${l}-${sx}`} geometry={BOX} material={MAT.sticker} position={[sx, l * 0.13 + 0.0125, 0]} scale={[0.05, 0.025, 1.25]} userData={{ isSticker: true }} />
                ))
              )).flat()}
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

function GreenPad() {
  const [px, pz] = ZONES.ASE.geo.pad;
  const st = useStack();
  useFrame(() => { const lg = L(); if (lg) st.set(lg.greenPad.layers, lg.greenPad.species, false); });
  return (
    <group>
      <StackStand x={px} z={pz} />
      <group userData={{ woodProbe: { kind: 'green' } }}><primitive object={st.group} position={[px, 0.45, pz]} /></group>
    </group>
  );
}

export function SawZone() {
  return (
    <group>
      <LogPiles />
      <LogTruck />
      <LogGantry />
      <Sawmill />
      <StackerGantry />
      <GreenPad />
    </group>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// KILN · secadero con puertas enrollables y pilas dentro (cámara en corte)
// ═════════════════════════════════════════════════════════════════════════════
export function KilnZone() {
  const G = ZONES.KILN.geo;
  const [x0, z0, x1, z1] = G.chamber;
  const H = G.height, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const dIn = useRef(null), dOut = useRef(null), fans = useRef([]), heatGlow = useRef(null);
  const clad = useMemo(() => getCladdingPBR(6, 1), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  // 12 huecos: 6 columnas × 2 filas, pilas orientadas en Z (como entran los AGV)
  const slots = useMemo(() => { const out = []; for (let r = 0; r < 2; r++) for (let c = 0; c < 6; c++) out.push([x0 + 1.5 + c * 2.6, z0 + 2.6 + r * 5]); return out; }, [x0, z0]);
  const stacks = useMemo(() => slots.map((_, i) => {
    const g = new THREE.Group();
    const b = new THREE.Mesh(BOX, sMat('pino', 'green'));
    b.scale.set(LOG_LEN, 0.78, 1.25); b.position.y = 0.45 + 0.39; b.castShadow = true;
    const tag = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: '#3ddc84' }));
    tag.scale.set(0.5, 0.25, 0.02); tag.position.set(0, 1.45, 0.64);
    g.add(b, tag);
    g.userData = { b, tag, woodProbe: { kind: 'kiln', i } };
    return g;
  }), [slots]);
  const panel = useMemo(() => {
    const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 256;
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true;
    return { canvas, texture, last: 0 };
  }, []);
  useFrame(({ clock }, dt) => {
    const lg = L(); if (!lg) return;
    const k = lg.kiln;
    const dryingCount = k.stacks.filter((s) => s.left > 0).length;
    const active = !k.down && dryingCount > 0;
    fans.current.forEach((f) => { if (f) f.rotation.y += dt * (active ? 10 : 0.8); });
    if (heatGlow.current) {
      heatGlow.current.emissiveIntensity = active ? 0.85 + 0.25 * Math.sin(clock.elapsedTime * 3) : 0.08;
    }
    const set = (r, v) => { if (r.current) { const h = 3.2 * Math.max(0.03, 1 - v); r.current.scale.y = h / 3.2; r.current.position.y = 3.2 - h / 2; } };
    set(dIn, ip((s) => s.kiln.doorIn)); set(dOut, ip((s) => s.kiln.doorOut));
    stacks.forEach((g, i) => {
      const s = k.stacks[i];
      g.visible = !!s;
      if (!s) return;
      g.userData.b.material = sMat(s.species, s.left > 0 ? 'green' : 'dry');
      g.userData.b.scale.y = 0.13 * Math.min(LAYERS_PER_STACK, Math.max(1, Math.round(s.boards / BOARDS_PER_LAYER)));
      g.userData.b.position.y = 0.45 + g.userData.b.scale.y / 2;
      g.userData.tag.material.color.set(s.left > 0 ? '#2f8cff' : (s.q ?? 1) < 0.7 ? '#ff5a4a' : (s.q ?? 1) < 0.85 ? '#ffb020' : '#3ddc84');
    });
    if (clock.elapsedTime - panel.last > 1) {
      panel.last = clock.elapsedTime;
      const c = panel.canvas.getContext('2d');
      c.fillStyle = '#06121b'; c.fillRect(0, 0, 512, 256);
      c.fillStyle = '#39c0ff'; c.font = '700 34px Segoe UI, Arial'; c.fillText('SECADERO', 20, 46);
      c.fillStyle = '#e8eef3'; c.font = '600 26px Segoe UI, Arial';
      const drying = k.stacks.filter((s) => s.left > 0);
      const mcAvg = drying.length ? drying.reduce((a, s) => a + (s.mc ?? 40), 0) / drying.length : null;
      if (k.down) { c.fillStyle = '#ff5a4a'; c.fillText('AVERIADO · NO SECA', 20, 96); c.fillStyle = '#e8eef3'; }
      else c.fillText(`T 72 °C · madera ${mcAvg !== null ? `${mcAvg.toFixed(0)} %` : '—'} de humedad`, 20, 96);
      c.fillText(`Secando: ${drying.length} pilas`, 20, 140);
      c.fillStyle = '#3ddc84'; c.fillText(`Secas: ${k.stacks.length - drying.length}`, 20, 184);
      if (drying.length) { c.fillStyle = '#9fb6c8'; c.fillText(`Próxima en ${Math.ceil(Math.min(...drying.map((s) => s.left)) / 60)} min`, 20, 228); }
      panel.texture.needsUpdate = true;
    }
  });
  const glass = { color: '#cde0ec', transparent: true, opacity: 0.22, metalness: 0.28, roughness: 0.12, depthWrite: false, side: THREE.DoubleSide };
  const chamberMat = { map: clad.map, bumpMap: clad.bumpMap, bumpScale: 0.04, color: '#d8e0e8', metalness: 0.56, roughness: 0.42 };
  return (
    <group>
      {/* Cámara térmica aislada con chapa acanalada de aluminio y costillas estructurales */}
      <mesh position={[cx, H, cz]} castShadow><boxGeometry args={[x1 - x0 + 0.3, 0.26, z1 - z0 + 0.3]} /><meshStandardMaterial {...chamberMat} /></mesh>
      <mesh position={[cx, H / 2, z0]} receiveShadow><boxGeometry args={[x1 - x0, H, 0.24]} /><meshStandardMaterial {...chamberMat} /></mesh>
      {[x0, x1].map((x) => <mesh key={x} position={[x, H / 2, cz]} castShadow><boxGeometry args={[0.24, H, z1 - z0]} /><meshStandardMaterial {...chamberMat} /></mesh>)}
      {/* Costillas estructurales exteriores de acero */}
      {[-6, -2, 2, 6].map((rx) => (
        <mesh key={`kr-${rx}`} position={[rx, H / 2, z0 - 0.14]} castShadow><boxGeometry args={[0.16, H, 0.16]} /><meshStandardMaterial color="#334155" metalness={0.75} roughness={0.32} /></mesh>
      ))}
      {/* Tira térmica interior luminosa cálida */}
      <mesh position={[cx, H - 0.28, cz]}>
        <boxGeometry args={[x1 - x0 - 1.2, 0.12, 0.35]} />
        <meshStandardMaterial ref={heatGlow} color="#ff922b" emissive="#ff6b00" emissiveIntensity={0.8} toneMapped={false} />
      </mesh>
      <mesh position={[cx, H / 2 + 1.75, z1]}><boxGeometry args={[x1 - x0, H - 3.5, 0.1]} /><meshStandardMaterial {...glass} /></mesh>
      {stacks.map((g, i) => <primitive key={i} object={g} position={[slots[i][0], 0, slots[i][1]]} rotation={[0, Math.PI / 2, 0]} />)}
      {slots.map(([x, z], i) => <StackStand key={i} x={x} z={z} rot={Math.PI / 2} />)}
      {G.doors.map((dx, i) => (
        <group key={dx} position={[dx, 0, z1 + 0.05]}>
          <mesh position={[0, 3.48, 0]}><boxGeometry args={[3.3, 0.34, 0.32]} /><meshStandardMaterial color="#252e3a" metalness={0.68} roughness={0.35} /></mesh>
          {[-1.55, 1.55].map((k) => <mesh key={k} position={[k, 1.72, 0]}><boxGeometry args={[0.18, 3.45, 0.24]} /><meshStandardMaterial map={hazardTex} roughness={0.45} /></mesh>)}
          <mesh ref={i ? dOut : dIn} position={[0, 1.6, 0.02]} castShadow><boxGeometry args={[2.86, 3.2, 0.09]} /><meshStandardMaterial color="#9aa6b4" metalness={0.72} roughness={0.34} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} /></mesh>
          <mesh position={[0, 0.005, 1.5]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[3, 2.5]} /><meshBasicMaterial color={i ? '#22c55e' : '#f59e0b'} transparent opacity={0.22} depthWrite={false} /></mesh>
          <FloorLabel text={i ? 'SALIDA' : 'ENTRADA'} position={[0, 3.92, 0.12]} height={0.4} rotation={[0, 0, 0]} />
        </group>
      ))}
      {/* Unidades de ventilación e intercambio térmico en cubierta con aspas giratorias */}
      {[-4, 4].map((x, idx) => (
        <group key={x} position={[x, H + 0.13, cz]}>
          <mesh position={[0, 0.45, 0]} castShadow><cylinderGeometry args={[1.05, 1.15, 0.9, 24]} /><meshStandardMaterial color="#8c99a6" metalness={0.76} roughness={0.3} bumpMap={metalPbr.bumpMap} /></mesh>
          <group ref={(r) => { fans.current[idx] = r; }} position={[0, 0.92, 0]}>
            {[0, Math.PI / 3, (2 * Math.PI) / 3].map((a) => (
              <mesh key={a} rotation={[0, a, 0]}><boxGeometry args={[1.7, 0.04, 0.22]} /><meshStandardMaterial color="#1f2937" metalness={0.6} roughness={0.35} /></mesh>
            ))}
          </group>
          <mesh position={[1.4, 0.85, -1.2]} castShadow><cylinderGeometry args={[0.24, 0.24, 1.7, 14]} /><meshStandardMaterial color="#b0bac5" metalness={0.85} roughness={0.25} /></mesh>
        </group>
      ))}
      <mesh position={[0, 5.2, z1 + 0.14]}><boxGeometry args={[1.74, 0.94, 0.06]} /><meshStandardMaterial color="#141c26" metalness={0.65} roughness={0.35} /></mesh>
      <mesh position={[0, 5.2, z1 + 0.18]}><planeGeometry args={[1.6, 0.8]} /><meshBasicMaterial map={panel.texture} toneMapped={false} /></mesh>
    </group>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// CEP · cepilladora-moldurera y pila seca de entrada
// ═════════════════════════════════════════════════════════════════════════════
export function PlanerZone() {
  const [px, pz] = ZONES.CEP.geo.pad;
  const st = useStack();
  const rollers = useRef([]);
  const beaconMat = useRef(null);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(3), []);
  useFrame(({ clock }, dt) => {
    const lg = L(); if (!lg) return;
    st.set(Math.min(LAYERS_PER_STACK, Math.ceil(lg.dryPad.boards / BOARDS_PER_LAYER)), lg.dryPad.species, true);
    const w = live.tick?.line?.work?.CEP;
    const on = w && w.kind && !w.done;
    rollers.current.forEach((r) => { if (r) r.rotation.z += dt * (on ? 18 : 1.5); });
    if (beaconMat.current) {
      const col = on ? '#22c55e' : '#f59e0b';
      beaconMat.current.color.set(col);
      beaconMat.current.emissive.set(col);
      beaconMat.current.emissiveIntensity = on ? 1.8 + 0.5 * Math.sin(clock.elapsedTime * 7) : 0.7;
    }
  });
  return (
    <group>
      <group>
        {/* Bancada inferior de fundición pesada con franja de seguridad */}
        <mesh position={[0, 0.46, 0]} castShadow receiveShadow>
          <boxGeometry args={[4.45, 0.92, 2.3]} />
          <meshStandardMaterial color="#1f2937" metalness={0.65} roughness={0.38} bumpMap={powderBump} bumpScale={0.003} />
        </mesh>
        <mesh position={[0, 0.08, 1.16]}>
          <boxGeometry args={[4.42, 0.14, 0.02]} />
          <meshStandardMaterial map={hazardTex} roughness={0.45} />
        </mesh>
        {/* Cabina acústica superior en verde industrial clearcoat */}
        <mesh position={[0, 1.56, 0]} castShadow receiveShadow>
          <boxGeometry args={[4.2, 1.28, 2.16]} />
          <meshPhysicalMaterial color="#1e5641" metalness={0.36} roughness={0.28} clearcoat={0.72} clearcoatRoughness={0.18} bumpMap={powderBump} bumpScale={0.002} />
        </mesh>
        {/* Ventana panorámica frontal tintada con luz interior mostrando los cabezales rotativos */}
        <mesh position={[0, 1.55, 1.09]}>
          <boxGeometry args={[2.9, 0.62, 0.04]} />
          <meshPhysicalMaterial color="#102432" metalness={0.3} roughness={0.08} transparent opacity={0.72} clearcoat={0.95} />
        </mesh>
        <mesh position={[0, 1.84, 0.98]}>
          <boxGeometry args={[2.7, 0.04, 0.08]} />
          <meshStandardMaterial color="#ffffff" emissive="#fef3c7" emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
        {/* Bastidor de cabezales superiores + 4 rodillos fresadores de acero cepillado */}
        <mesh position={[0, 2.28, 0]} castShadow>
          <boxGeometry args={[3.75, 0.2, 1.84]} />
          <meshStandardMaterial color="#475569" metalness={0.78} roughness={0.28} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
        </mesh>
        {[-1.4, -0.5, 0.5, 1.4].map((x, i) => (
          <mesh key={x} ref={(r) => { rollers.current[i] = r; }} position={[x, 2.44, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.10, 0.10, 1.65, 18]} />
            <meshPhysicalMaterial color="#dce3eb" metalness={0.95} roughness={0.18} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} clearcoat={0.3} />
          </mesh>
        ))}
        {/* Consola de mando integrada + baliza superior */}
        <mesh position={[1.65, 1.45, 1.15]}><boxGeometry args={[0.72, 0.52, 0.14]} /><meshStandardMaterial color="#141c26" metalness={0.55} roughness={0.35} /></mesh>
        <mesh position={[1.65, 1.47, 1.23]}><planeGeometry args={[0.58, 0.36]} /><meshStandardMaterial color="#0b1522" emissive="#0ea5e9" emissiveIntensity={1.1} toneMapped={false} /></mesh>
        <mesh position={[1.9, 2.55, 0.85]}>
          <cylinderGeometry args={[0.06, 0.07, 0.22, 16]} />
          <meshStandardMaterial ref={beaconMat} color="#22c55e" emissive="#22c55e" emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
        {/* Colector de aspiración galvanizado con bridas */}
        <mesh position={[0, 4.15, 0]} castShadow>
          <cylinderGeometry args={[0.28, 0.32, 3.6, 18]} />
          <meshStandardMaterial color="#b8c2cc" metalness={0.85} roughness={0.24} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
        </mesh>
        {[2.9, 4.4, 5.7].map((fy) => (
          <mesh key={fy} position={[0, fy, 0]}><cylinderGeometry args={[0.34, 0.34, 0.06, 18]} /><meshStandardMaterial color="#334155" metalness={0.8} roughness={0.3} /></mesh>
        ))}
        {/* Encoladora térmica de tableros en acero inoxidable a la salida */}
        <group position={[3.6, 0, -0.9]}>
          <mesh position={[0, 0.72, 0]} castShadow><boxGeometry args={[1.42, 1.44, 0.66]} /><meshPhysicalMaterial color="#d8dee5" metalness={0.52} roughness={0.3} clearcoat={0.4} bumpMap={metalPbr.bumpMap} /></mesh>
          <mesh position={[0, 1.66, 0]} castShadow><cylinderGeometry args={[0.25, 0.25, 0.52, 20]} /><meshPhysicalMaterial color="#eab308" metalness={0.35} roughness={0.28} clearcoat={0.65} /></mesh>
          <mesh position={[0, 1.96, 0]}><cylinderGeometry args={[0.06, 0.06, 0.2, 12]} /><meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.2} /></mesh>
        </group>
      </group>
      <StackStand x={px} z={pz} />
      <group userData={{ woodProbe: { kind: 'dryPad' } }}><primitive object={st.group} position={[px, 0.45, pz]} /></group>
    </group>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// PAL · paletizador de 4 ejes, dos puestos de palé, enfardadora y palés vacíos
// ═════════════════════════════════════════════════════════════════════════════
function PalletOnStation({ index }) {
  const root = useRef(null);
  const itemsRef = useRef(null);
  const pool = useRef([]);
  const film = useRef(null);
  useFrame(() => {
    const lg = L(); if (!lg || !root.current || !itemsRef.current) return;
    const p = lg.pal.pallets?.[index];
    root.current.visible = !!p?.present;
    if (!p?.present) return;
    const items = p.items || [];
    const holder = itemsRef.current;
    while (pool.current.length > items.length) holder.remove(pool.current.pop().g);
    items.forEach((it, i) => {
      let e = pool.current[i];
      if (!e || e.key !== `${it.product}|${it.species}|${it.tone}`) {
        if (e) holder.remove(e.g);
        const g = buildProduct(it.product);
        poseFinished(g, it.species, it.tone);
        e = { g, key: `${it.product}|${it.species}|${it.tone}` };
        pool.current[i] = e;
        holder.add(g);
      }
      const s = PALLET_PATTERN[it.product][i] || [0, 0, 0];
      e.g.position.set(s[0], PALLET_TOP + s[1], s[2]);
    });
    const prod = items[0]?.product;
    const h = prod ? Math.max(...items.map((_, i) => (PALLET_PATTERN[prod][i]?.[1] || 0))) + DIMS[prod][1] : 0.6;
    film.current.visible = p.wrap > 0.02;
    film.current.scale.set(1.34, Math.max(0.01, p.wrap * h), 1.12);
    film.current.position.y = PALLET_TOP + (p.wrap * h) / 2;
  });
  const [x, z, rot] = ZONES.PAL.geo.pallets[index];
  return (
    <group position={[x, 0, z]} rotation={[0, rot ? -Math.PI / 2 : 0, 0]}>
      <group ref={root} userData={{ woodProbe: { kind: 'palStation', index } }}>
        <mesh position={[0, 0.07, 0]} material={MAT.pallet} castShadow receiveShadow><boxGeometry args={[1.2, 0.14, 1.0]} /></mesh>
        <group ref={itemsRef} />
        <mesh ref={film} geometry={BOX} material={MAT.film} />
      </group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}><planeGeometry args={[1.6, 1.4]} /><meshBasicMaterial color="#f2c230" transparent opacity={0.35} /></mesh>
      <FloorLabel text={index ? 'PUESTO B' : 'PUESTO A'} position={[0, 0.012, 0.95]} height={0.3} color="#5a4330" />
    </group>
  );
}

function Wrapper({ index }) {
  const arm = useRef(null), roll = useRef(null);
  const dp = useMemo(() => getDiamondPlatePBR([2, 2]), []);
  useFrame(({ clock }, dt) => {
    const p = L()?.pal.pallets?.[index];
    const active = p && p.wrap > 0 && p.wrap < 1;
    if (arm.current && active) arm.current.rotation.y += dt * 2.8;
    if (roll.current) roll.current.position.y = active ? -1.45 + 0.75 * Math.sin(clock.elapsedTime * 3.5) : -1.1;
  });
  const [x, z, rot] = ZONES.PAL.geo.pallets[index];
  return (
    <group position={[x, 0, z]} rotation={[0, rot ? -Math.PI / 2 : 0, 0]}>
      <mesh position={[-1.1, 0.04, -0.85]} receiveShadow><boxGeometry args={[0.52, 0.08, 0.52]} /><meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} bumpMap={dp.bumpMap} /></mesh>
      <mesh position={[-1.1, 1.54, -0.85]} castShadow><boxGeometry args={[0.24, 3.05, 0.24]} /><meshPhysicalMaterial color="#1d5b9c" metalness={0.5} roughness={0.3} clearcoat={0.45} /></mesh>
      <mesh position={[-0.55, 2.98, -0.85]} castShadow><boxGeometry args={[1.35, 0.18, 0.24]} /><meshPhysicalMaterial color="#1d5b9c" metalness={0.5} roughness={0.3} clearcoat={0.45} /></mesh>
      <group ref={arm} position={[0, 2.88, 0]}>
        <mesh position={[0, 0, -0.85]}><boxGeometry args={[0.11, 0.11, 1.72]} /><meshStandardMaterial color="#252e3a" metalness={0.75} roughness={0.3} /></mesh>
        <mesh position={[0, -0.9, -0.85]}><boxGeometry args={[0.06, 1.8, 0.06]} /><meshStandardMaterial color="#475569" metalness={0.78} roughness={0.28} /></mesh>
        <group ref={roll} position={[0, -1.1, -0.85]}>
          <mesh castShadow><cylinderGeometry args={[0.085, 0.085, 0.58, 18]} /><meshPhysicalMaterial color="#e0eff8" roughness={0.14} clearcoat={0.9} /></mesh>
          <mesh position={[0, 0.32, 0]}><cylinderGeometry args={[0.11, 0.11, 0.05, 16]} /><meshStandardMaterial color="#eab308" /></mesh>
          <mesh position={[0, -0.32, 0]}><cylinderGeometry args={[0.11, 0.11, 0.05, 16]} /><meshStandardMaterial color="#eab308" /></mesh>
        </group>
      </group>
    </group>
  );
}

export function PalletizerZone() {
  const model = useRobotModel('palletizer');
  const G = ZONES.PAL.geo;
  const carried = useMemo(() => {
    const holder = new THREE.Group();
    model.tcp.add(holder);
    return { holder, g: null, key: '' };
  }, [model]);
  const qBuf = useMemo(() => new Array(6).fill(0), []);
  useFrame(() => {
    const lg = L(); if (!lg) return;
    const P = lg.pal, P0 = LP()?.pal;
    const k = tickAlpha();
    for (let i = 0; i < 6; i++) qBuf[i] = P0 ? lerp(P0.q[i], P.q[i], k) : P.q[i];
    applyJoints(model, qBuf);
    const gap = 0.36 - P.clamp * 0.055;
    if (model.clamps[0]) model.clamps[0].position.z = -gap;
    if (model.clamps[1]) model.clamps[1].position.z = gap;
    const c = P.carrying;
    const key = c ? `${c.product}|${c.species}|${c.tone}` : '';
    if (key !== carried.key) {
      if (carried.g) carried.holder.remove(carried.g);
      carried.g = null; carried.key = key;
      if (c) {
        const g = buildProduct(c.product);
        poseFinished(g, c.species, c.tone);
        // el eje de la herramienta (+X) apunta hacia abajo: el «arriba» del producto es −X
        g.rotation.z = Math.PI / 2;
        g.position.x = 0.04 + DIMS[c.product][1];
        carried.holder.add(g);
        carried.g = g;
      }
    }
  });
  return (
    <group>
      <primitive object={model.root} position={[G.robot[0], 0, G.robot[1]]} />
      <PalletOnStation index={0} />
      <PalletOnStation index={1} />
      <Wrapper index={0} />
      <Wrapper index={1} />
      <group position={[G.empties[0], 0, G.empties[1]]}>
        {Array.from({ length: 8 }, (_, i) => <mesh key={i} position={[0, 0.07 + i * 0.145, 0]} material={MAT.pallet} castShadow><boxGeometry args={[1.2, 0.14, 1.0]} /></mesh>)}
      </group>
      {/* tope final de la línea */}
      <mesh position={[ZONES.PAL.line.out[0] + 0.1, PIECE_Y + 0.05, 0]}><boxGeometry args={[0.12, 0.2, 1.1]} /><meshStandardMaterial color="#d23b2a" /></mesh>
    </group>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// ALM · estanterías de palés (huecos del almacén) y DOCK · camión de expedición
// ═════════════════════════════════════════════════════════════════════════════
const productColor = (p) => woodColor(p.species, p.product === 'tablon' ? 'sanded' : 'finished', p.tone);

/** Palé enfardado simplificado (bloque con film) para almacén, AGV y camión. */
export function PalletBlock({ pallet }) {
  const ref = useRef(null);
  const mats = useMemo(() => {
    const wood = getWoodGrainPBR();
    return {
      load: new THREE.MeshStandardMaterial({
        color: '#c08a5a',
        map: wood.map,
        bumpMap: wood.bumpMap,
        bumpScale: 0.014,
        roughness: 0.46,
        metalness: 0.04,
      }),
    };
  }, []);
  useFrame(() => {
    const p = typeof pallet === 'function' ? pallet() : pallet;
    if (!ref.current) return;
    ref.current.visible = !!p;
    if (!p) return;
    mats.load.color.set(productColor(p));
    const h = p.product === 'mesa' ? 1.45 : p.product === 'estanteria' ? 0.92 : p.product === 'tablon' ? 0.22 : 0.9;
    const load = ref.current.children[1], film = ref.current.children[2];
    load.scale.set(1.12, h, 0.92); load.position.y = 0.14 + h / 2;
    film.scale.set(1.18, h + 0.04, 0.98); film.position.y = 0.14 + h / 2;
  });
  return (
    <group ref={ref}>
      <mesh position={[0, 0.07, 0]} material={MAT.pallet} castShadow receiveShadow><boxGeometry args={[1.2, 0.14, 1.0]} /></mesh>
      <mesh geometry={BOX} material={mats.load} castShadow />
      <mesh geometry={BOX} material={MAT.film} />
    </group>
  );
}

export function WarehouseZone() {
  const G = ZONES.ALM.geo;
  const len = G.bays[G.bays.length - 1] - G.bays[0] + 3.2;
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(1), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const uprightXs = useMemo(() => [...G.bays.map((x) => x - 1.5), G.bays[G.bays.length - 1] + 1.5], [G.bays]);
  return (
    <group>
      {G.rowZ.map((z, row) => (
        <group key={z}>
          {uprightXs.map((x) => (
            <group key={`frame-${x}`} position={[x, 0, z]}>
              {[-0.6, 0.6].map((dz) => (
                <group key={dz} position={[0, 0, dz]}>
                  <mesh position={[0, 2.42, 0]} castShadow>
                    <boxGeometry args={[0.11, 4.84, 0.11]} />
                    <meshPhysicalMaterial color="#1d4ed8" metalness={0.58} roughness={0.32} clearcoat={0.45} bumpMap={powderBump} bumpScale={0.002} />
                  </mesh>
                  {/* Protector de pie con franjas de seguridad amarillo/negro */}
                  <mesh position={[0, 0.24, 0]}>
                    <boxGeometry args={[0.18, 0.48, 0.18]} />
                    <meshStandardMaterial map={hazardTex} roughness={0.45} metalness={0.2} />
                  </mesh>
                </group>
              ))}
              {/* Arriostramiento lateral en celosía del bastidor */}
              {[1.65, 3.28, 4.72].map((ty) => (
                <mesh key={`tie-${ty}`} position={[0, ty, 0]}>
                  <boxGeometry args={[0.05, 0.05, 1.18]} />
                  <meshStandardMaterial color="#64748b" metalness={0.78} roughness={0.28} bumpMap={metalPbr.bumpMap} />
                </mesh>
              ))}
              {[1.05, 2.46, 3.98].map((dy, di) => (
                <mesh key={`diag-${dy}`} position={[0, dy, 0]} rotation={[di % 2 ? 0.72 : -0.72, 0, 0]}>
                  <boxGeometry args={[0.04, 0.045, 1.58]} />
                  <meshStandardMaterial color="#94a3b8" metalness={0.8} roughness={0.28} />
                </mesh>
              ))}
            </group>
          ))}
          {/* Largueros de carga naranja clearcoat + travesaños soporte de palés */}
          {[1.65, 3.28].map((y) => (
            <group key={`lvl-${y}`}>
              {[-0.6, 0.6].map((dz) => (
                <mesh key={dz} position={[0, y, z + dz]} castShadow>
                  <boxGeometry args={[len, 0.13, 0.085]} />
                  <meshPhysicalMaterial color="#ea580c" metalness={0.38} roughness={0.28} clearcoat={0.58} bumpMap={powderBump} bumpScale={0.002} />
                </mesh>
              ))}
              {G.bays.map((bx) => [-0.36, 0.36].map((dx) => (
                <mesh key={`sb-${bx}-${dx}`} position={[bx + dx, y + 0.02, z]}>
                  <boxGeometry args={[0.07, 0.045, 1.18]} />
                  <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.3} bumpMap={metalPbr.bumpMap} />
                </mesh>
              )))}
            </group>
          ))}
          {G.bays.map((x, bay) => G.levels.map((ly, lvl) => (
            <group key={`${bay}${lvl}`} position={[x, ly - 0.12 + (lvl ? 0.05 : 0.12), z]} userData={{ woodProbe: { kind: 'warehouse', slotKey: `${row}_${bay}_${lvl}` } }}>
              <PalletBlock pallet={() => live.scene?.slots?.[`${row}_${bay}_${lvl}`]} />
            </group>
          )))}
          {G.bays.map((x, bay) => (
            <FloorLabel key={bay} text={`${row ? 'B' : 'A'}${bay + 1}`} position={[x, 0.012, z + (row ? 1.0 : -1.0)]} height={0.32} color="#2f6db0" />
          ))}
        </group>
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}><planeGeometry args={[len, 4.6]} /><meshStandardMaterial color="#5b6670" transparent opacity={0.2} /></mesh>
      <FloorLabel text="PASILLO EXCLUSIVO · 1 AGV" position={[0, 0.012, 0]} height={0.42} color="#2f6db0" />
    </group>
  );
}

export function DockZone() {
  const G = ZONES.DOCK.geo;
  const g = useRef(null), loads = useRef(null);
  const dp = useMemo(() => getDiamondPlatePBR([4, 4]), []);
  const clad = useMemo(() => getCladdingPBR(4, 1), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  useFrame(() => {
    const lg = L(); if (!lg || !g.current) return;
    g.current.position.x = G.truckX + ip((s) => s.truck.x);
    g.current.visible = lg.truck.state !== 'AWAY';
  });
  return (
    <group>
      {/* Abrigo de muelle acolchado, topes de goma y rampa niveladora lagrimada */}
      <mesh position={[3.05, 1.85, 0]}><boxGeometry args={[0.22, 3.7, 3.5]} /><meshStandardMaterial color="#0f151d" roughness={0.9} /></mesh>
      {[-1.85, 1.85].map((z) => <mesh key={z} position={[3.0, 2.05, z]}><boxGeometry args={[0.34, 4.1, 0.28]} /><meshStandardMaterial map={hazardTex} roughness={0.45} /></mesh>)}
      {[-1.35, 1.35].map((z) => <mesh key={`bmp-${z}`} position={[2.86, 0.95, z]}><boxGeometry args={[0.24, 0.45, 0.24]} /><meshStandardMaterial color="#111827" roughness={0.92} /></mesh>)}
      <mesh position={[1.8, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[2.5, 3.3]} />
        <meshStandardMaterial color="#4b5563" metalness={0.78} roughness={0.34} bumpMap={dp.bumpMap} bumpScale={0.015} />
      </mesh>
      <FloorLabel text="MUELLE 1" position={[2.8, 4.45, 0]} height={0.45} rotation={[0, -Math.PI / 2, 0]} />
      <group ref={g} position={[G.truckX, 0, 0]}>
        <mesh position={[1.2, 2.48, 0]} castShadow><boxGeometry args={[12, 0.1, 2.52]} /><meshStandardMaterial color="#e6e8ea" metalness={0.35} roughness={0.4} /></mesh>
        {[-1.25, 1.25].map((z) => <mesh key={z} position={[1.2, 1.75, z]} castShadow><boxGeometry args={[12, 1.44, 0.06]} /><meshPhysicalMaterial color="#c92a2a" map={clad.map} bumpMap={clad.bumpMap} bumpScale={0.025} metalness={0.3} roughness={0.36} clearcoat={0.45} /></mesh>)}
        <mesh position={[1.2, 1.0, 0]} castShadow receiveShadow><boxGeometry args={[12, 0.14, 2.5]} /><meshStandardMaterial color="#374151" metalness={0.6} roughness={0.45} /></mesh>
        <group ref={loads}>
          {Array.from({ length: 10 }, (_, i) => (
            <group key={i} position={[-3.6 + Math.floor(i / 2) * 1.35 + 0.5, 1.06, i % 2 ? 0.6 : -0.6]} rotation={[0, Math.PI / 2, 0]} scale={0.95}>
              <PalletBlock pallet={() => live.tick?.logistics?.truck?.pallets?.[i]} />
            </group>
          ))}
        </group>
        {[-2.5, -1.2, 5.5].map((x) => [-1.1, 1.1].map((z) => (
          <group key={`${x}${z}`} position={[x, 0.5, z]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.5, 0.5, 0.3, 20]} /><meshStandardMaterial color="#151515" roughness={0.88} /></mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.26, 0.26, 0.32, 16]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} /></mesh>
          </group>
        )))}
        <group position={[8.6, 0, 0]}>
          <mesh position={[0, 1.7, 0]} castShadow><boxGeometry args={[2.4, 2.6, 2.5]} /><meshPhysicalMaterial color="#1b4d8e" metalness={0.38} roughness={0.26} clearcoat={0.82} clearcoatRoughness={0.14} /></mesh>
          <mesh position={[1.22, 2.3, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[2.15, 0.92]} /><meshPhysicalMaterial color="#1e293b" metalness={0.45} roughness={0.08} clearcoat={0.95} /></mesh>
          <mesh position={[1.22, 1.25, 0]}><boxGeometry args={[0.06, 0.65, 1.75]} /><meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.32} /></mesh>
          <mesh position={[1.26, 0.72, 0]}><boxGeometry args={[0.14, 0.28, 2.52]} /><meshStandardMaterial color="#374151" metalness={0.68} roughness={0.36} /></mesh>
          {[-0.9, 0.9].map((z) => <mesh key={`dl-${z}`} position={[1.24, 0.92, z]}><boxGeometry args={[0.06, 0.18, 0.34]} /><meshStandardMaterial color="#fffbeb" emissive="#fef08a" emissiveIntensity={1.8} toneMapped={false} /></mesh>)}
          {[-1.1, 1.1].map((z) => (
            <group key={z} position={[0.3, 0.5, z]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.5, 0.5, 0.3, 20]} /><meshStandardMaterial color="#151515" roughness={0.9} /></mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.28, 0.28, 0.32, 16]} /><meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.18} /></mesh>
            </group>
          ))}
        </group>
      </group>
    </group>
  );
}

export { StackStand, BoardLayer, useStack, sMat, MAT, PRODUCTS };
