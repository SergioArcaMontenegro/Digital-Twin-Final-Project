// Piezas visuales comunes del visor 3D (estética industrial minimalista y nítida en VR).
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { HALL } from '../../../shared/config.js';
import { labelTexture } from '../../utils/labelTexture';
import {
  getBrushedMetalPBR,
  getCladdingPBR,
  getConcreteFloorPBR,
  getFenceMeshTexture,
  getHazardStripeTexture,
  getPowderCoatBump,
} from './pbrTextures.js';

export const steel = { color: '#5b6470', metalness: 0.84, roughness: 0.28 };

export function FloorLabel({ text, position, height = 1.1, color = '#ffffff', rotation = [-Math.PI / 2, 0, 0] }) {
  const { texture, aspect } = useMemo(() => labelTexture(text, { color, font: '800 96px "Segoe UI", Roboto, Arial, sans-serif' }), [text, color]);
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[height * aspect, height]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

const TMP_CAM = new THREE.Vector3();

/** Textura procedural para el carril principal de AGVs: epoxi oscuro, bordes amarillos, línea discontinua, flechas y rótulo. */
function useAgvLaneTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const ctx = c.getContext('2d');

    // Pavimento epoxi técnico oscuro para diferenciar claramente la calzada AGV
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, 1024, 512);

    // Textura sutil antideslizante
    for (let i = 0; i < 1200; i++) {
      const x = (i * 137) % 1024;
      const y = (i * 89) % 512;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.05)';
      ctx.fillRect(x, y, 5, 5);
    }

    // Bordes laterales de seguridad (amarillo industrial + filete negro de contraste)
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 1024, 34);
    ctx.fillRect(0, 478, 1024, 34);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 8, 1024, 20);
    ctx.fillRect(0, 484, 1024, 20);

    // Línea central discontinua blanca/amarilla separando ambos sentidos
    ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
    for (let x = 24; x < 1024; x += 128) {
      ctx.fillRect(x, 250, 72, 12);
    }

    // Chevrons direccionales: carril superior hacia la izquierda (oeste), inferior hacia la derecha (este)
    const drawChevron = (cx, cy, dir) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(dir, 1);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const ox of [-26, 12]) {
        ctx.beginPath();
        ctx.moveTo(ox - 24, -44);
        ctx.lineTo(ox + 18, 0);
        ctx.lineTo(ox - 24, 44);
        ctx.stroke();
      }
      ctx.restore();
    };
    drawChevron(240, 140, -1);
    drawChevron(760, 140, -1);
    drawChevron(260, 372, 1);
    drawChevron(780, 372, 1);

    // Rótulo "CARRIL AGV" pintado en el suelo
    ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.font = '800 44px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ZONA AGV', 512, 140);
    ctx.fillText('PASO AUTÓNOMO', 512, 372);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(8, 1);
    tex.anisotropy = 8;
    return tex;
  }, []);
}

/** Textura procedural para ramales de acceso AGV hacia puertos y estaciones. */
function useAgvBranchTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, 256, 512);
    // Bordes amarillos laterales
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 22, 512);
    ctx.fillRect(234, 0, 22, 512);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(4, 0, 14, 512);
    ctx.fillRect(238, 0, 14, 512);
    // Línea guía central punteada
    ctx.fillStyle = 'rgba(250, 204, 21, 0.7)';
    for (let y = 20; y < 512; y += 72) {
      ctx.fillRect(122, y, 12, 38);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 2);
    tex.anisotropy = 8;
    return tex;
  }, []);
}

/** Paso de cebra peatonal de alta visibilidad cruzando la vía AGV. */
function AgvCrosswalk({ x, z = 1.5, width = 2.4, length = 7.2 }) {
  const stripes = 6;
  const step = length / stripes;
  return (
    <group position={[x, 0.009, z]}>
      {Array.from({ length: stripes }, (_, i) => {
        const dz = -length / 2 + step * (i + 0.5);
        return (
          <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, dz]}>
            <planeGeometry args={[width, step * 0.52]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.62} />
          </mesh>
        );
      })}
    </group>
  );
}

/** Textura procedural de acristalamiento con cielo degradado suave para ventanales en VR. */
function useWindowGlassTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#9bc5e8');
    g.addColorStop(0.55, '#cfe4f5');
    g.addColorStop(1, '#e8eff5');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
    // Reflejo diagonal sutil de vidrio
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.moveTo(40, 0); ctx.lineTo(105, 0); ctx.lineTo(65, 128); ctx.lineTo(0, 128);
    ctx.closePath();
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(8, 1);
    return tex;
  }, []);
}

// ═════════════════════════════════════════════════════════════════════════════
// Edificio arquitectónico minimalista
// ═════════════════════════════════════════════════════════════════════════════
export function Building() {
  const W = HALL.x1 - HALL.x0, D = HALL.z1 - HALL.z0, cx = (HALL.x0 + HALL.x1) / 2;
  const cols = useRef(null), colFlangeA = useRef(null), colFlangeB = useRef(null), colGuards = useRef(null), roof = useRef(null);
  const mullionsN = useRef(null), mullionsS = useRef(null), mullionsW = useRef(null), mullionsE = useRef(null);
  const wallN = useRef(null), wallS = useRef(null), wallW = useRef(null), wallE = useRef(null);
  const floorPbr = useMemo(() => getConcreteFloorPBR(), []);
  const cladLong = useMemo(() => getCladdingPBR(28, 1), []);
  const cladShort = useMemo(() => getCladdingPBR(13, 1), []);
  const metalPbr = useMemo(() => getBrushedMetalPBR(), []);
  const powderBump = useMemo(() => getPowderCoatBump(), []);
  const hazardTex = useMemo(() => getHazardStripeTexture(2), []);
  const winTex = useWindowGlassTexture();
  const agvLaneTex = useAgvLaneTexture();
  const agvBranchTex = useAgvBranchTexture();
  useEffect(() => () => { winTex.dispose(); agvLaneTex.dispose(); agvBranchTex.dispose(); }, [winTex, agvLaneTex, agvBranchTex]);

  useFrame(({ camera }) => {
    camera.getWorldPosition(TMP_CAM);
    if (roof.current) roof.current.visible = TMP_CAM.y < HALL.h - 0.5;
    // Ocultar cada muro completo (incluyendo carpintería y montantes 3D) cuando la cámara está por fuera
    if (wallN.current) wallN.current.visible = TMP_CAM.z > HALL.z0 + 0.1;
    if (wallS.current) wallS.current.visible = TMP_CAM.z < HALL.z1 - 0.1;
    if (wallW.current) wallW.current.visible = TMP_CAM.x > HALL.x0 + 0.1;
    if (wallE.current) wallE.current.visible = TMP_CAM.x < HALL.x1 - 0.1;
  });

  const colXs = useMemo(() => Array.from({ length: Math.floor(W / 12) + 1 }, (_, i) => HALL.x0 + i * 12), [W]);
  const winXs = useMemo(() => Array.from({ length: Math.floor(W / 4) + 1 }, (_, i) => HALL.x0 + i * 4), [W]);
  const winZs = useMemo(() => Array.from({ length: Math.floor(D / 4) + 1 }, (_, i) => HALL.z0 + i * 4), [D]);

  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    let k = 0;
    for (const x of colXs) {
      for (const z of [HALL.z0 + 0.3, HALL.z1 - 0.3]) {
        m.makeTranslation(x, HALL.h / 2, z);
        cols.current.setMatrixAt(k, m);
        m.makeTranslation(x - 0.19, HALL.h / 2, z);
        colFlangeA.current.setMatrixAt(k, m);
        m.makeTranslation(x + 0.19, HALL.h / 2, z);
        colFlangeB.current.setMatrixAt(k, m);
        m.makeTranslation(x, 0.55, z);
        colGuards.current.setMatrixAt(k, m);
        k++;
      }
    }
    cols.current.instanceMatrix.needsUpdate = true;
    colFlangeA.current.instanceMatrix.needsUpdate = true;
    colFlangeB.current.instanceMatrix.needsUpdate = true;
    colGuards.current.instanceMatrix.needsUpdate = true;

    winXs.forEach((x, i) => {
      m.makeTranslation(x, 8.8, HALL.z0 + 0.08);
      mullionsN.current.setMatrixAt(i, m);
      m.makeTranslation(x, 8.8, HALL.z1 - 0.08);
      mullionsS.current.setMatrixAt(i, m);
    });
    mullionsN.current.instanceMatrix.needsUpdate = true;
    mullionsS.current.instanceMatrix.needsUpdate = true;

    winZs.forEach((z, i) => {
      m.makeTranslation(HALL.x0 + 0.08, 8.8, z);
      mullionsW.current.setMatrixAt(i, m);
      m.makeTranslation(HALL.x1 - 0.08, 8.8, z);
      mullionsE.current.setMatrixAt(i, m);
    });
    mullionsW.current.instanceMatrix.needsUpdate = true;
    mullionsE.current.instanceMatrix.needsUpdate = true;
  }, [colXs, winXs, winZs]);

  const wallLong = { map: cladLong.map, bumpMap: cladLong.bumpMap, bumpScale: 0.035, roughness: 0.68, metalness: 0.18, side: THREE.FrontSide };
  const wallShort = { map: cladShort.map, bumpMap: cladShort.bumpMap, bumpScale: 0.035, roughness: 0.68, metalness: 0.18, side: THREE.FrontSide };
  const windowGlass = {
    map: winTex,
    emissive: '#cce4f7',
    emissiveIntensity: 0.42,
    metalness: 0.22,
    roughness: 0.06,
    side: THREE.FrontSide,
  };
  const frameMat = { color: '#313b47', metalness: 0.74, roughness: 0.3, bumpMap: powderBump, bumpScale: 0.002 };

  return (
    <group>
      {/* Suelo de hormigón pulido industrial con epoxi PBR (albedo + roughness + bump) */}
      <mesh receiveShadow position={[cx, -0.05, 0]}>
        <boxGeometry args={[W, 0.1, D]} />
        <meshStandardMaterial
          map={floorPbr.map}
          roughnessMap={floorPbr.roughnessMap}
          bumpMap={floorPbr.bumpMap}
          bumpScale={0.012}
          roughness={0.86}
          metalness={0.14}
          envMapIntensity={1.15}
        />
      </mesh>

      {/* Red de carriles AGV marcada en el suelo + pasos peatonales de seguridad */}
      <group position={[0, 0.005, 0]}>
        {/* Bulevar central AGV de doble sentido (bordes amarillos, chevrons y rótulo) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[4, 0, 1.5]} receiveShadow>
          <planeGeometry args={[108, 7.6]} />
          <meshStandardMaterial map={agvLaneTex} roughness={0.72} metalness={0.04} />
        </mesh>

        {/* Ramales AGV señalizados hacia secadero/cepilladora, aserradero, base AGV, paletizado y almacén */}
        {[
          { pos: [-45, -0.001, -6.4], size: [4.2, 8.6], rotY: 0 },     // Acceso Secadero / Cepilladora
          { pos: [-21, -0.001, 9.6], size: [4.0, 9.2], rotY: 0 },      // Acceso Pila Verde Aserradero
          { pos: [17, -0.001, 13.0], size: [5.4, 15.6], rotY: 0 },     // Acceso Base y Cargadores AGV
          { pos: [42, -0.001, -5.6], size: [4.2, 6.8], rotY: 0 },      // Acceso Paletizado puesto A
          { pos: [54, -0.001, -5.6], size: [4.0, 13.5], rotY: 0 },     // Acceso Paletizado puesto B
          { pos: [30.5, -0.001, 10.6], size: [4.0, 11.2], rotY: 0 },   // Acceso Pasillo Almacén (oeste)
          { pos: [59.5, -0.001, 10.6], size: [4.0, 11.2], rotY: 0 },   // Acceso Almacén / Muelle (este)
          { pos: [44, -0.001, 16.0], size: [4.2, 24.0], rotY: Math.PI / 2 }, // Pasillo interior Almacén → Muelle
        ].map((b, i) => (
          <mesh key={`br-${i}`} rotation={[-Math.PI / 2, 0, b.rotY]} position={b.pos} receiveShadow>
            <planeGeometry args={b.size} />
            <meshStandardMaterial map={agvBranchTex} roughness={0.74} metalness={0.04} />
          </mesh>
        ))}

        {/* Pasos peatonales señalizados sobre el carril AGV */}
        <AgvCrosswalk x={-28} />
        <AgvCrosswalk x={0} />
        <AgvCrosswalk x={26} />

        {/* Pasillo peatonal seguro paralelo a la línea de producción (verde técnico con bordes blancos) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[2, 0.001, -7.2]} receiveShadow>
          <planeGeometry args={[94, 1.85]} />
          <meshStandardMaterial color="#1e463a" transparent opacity={0.34} roughness={0.82} depthWrite={false} />
        </mesh>
        {[-8.1, -6.3].map((z) => (
          <mesh key={`ped-${z}`} rotation={[-Math.PI / 2, 0, 0]} position={[2, 0.003, z]}>
            <planeGeometry args={[94, 0.09]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.6} />
          </mesh>
        ))}
      </group>

      {/* Muros norte y sur con zócalo grafito, perfil aluminio y ventanal arquitectónico */}
      {[
        { ref: wallN, mRef: mullionsN, zWall: HALL.z0, zIn: HALL.z0 + 0.02, rotY: 0, inset: 0.06 },
        { ref: wallS, mRef: mullionsS, zWall: HALL.z1, zIn: HALL.z1 - 0.02, rotY: Math.PI, inset: -0.06 },
      ].map(({ ref, mRef, zWall, zIn, rotY, inset }) => (
        <group key={zWall} ref={ref}>
          <mesh position={[cx, HALL.h / 2, zWall]} rotation={[0, rotY, 0]} receiveShadow>
            <planeGeometry args={[W, HALL.h]} />
            <meshStandardMaterial {...wallLong} />
          </mesh>
          <mesh position={[cx, 1.1, zIn]} rotation={[0, rotY, 0]} receiveShadow>
            <planeGeometry args={[W, 2.2]} />
            <meshStandardMaterial color="#343f4c" roughness={0.78} metalness={0.12} bumpMap={powderBump} bumpScale={0.008} />
          </mesh>
          <mesh position={[cx, 2.22, zIn + inset]} rotation={[0, rotY, 0]}>
            <boxGeometry args={[W, 0.08, 0.06]} />
            <meshStandardMaterial color="#a6b1be" metalness={0.84} roughness={0.24} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
          </mesh>
          <mesh position={[cx, 8.8, zIn + inset * 0.5]} rotation={[0, rotY, 0]}>
            <planeGeometry args={[W - 1.2, 2.4]} />
            <meshStandardMaterial {...windowGlass} />
          </mesh>
          {[7.58, 8.8, 10.02].map((wy) => (
            <mesh key={wy} position={[cx, wy, zIn + inset]}>
              <boxGeometry args={[W - 1.0, 0.075, 0.1]} />
              <meshStandardMaterial {...frameMat} />
            </mesh>
          ))}
          <instancedMesh ref={mRef} args={[null, null, winXs.length]}>
            <boxGeometry args={[0.065, 2.48, 0.11]} />
            <meshStandardMaterial {...frameMat} />
          </instancedMesh>
        </group>
      ))}

      {/* Muros oeste y este */}
      {[
        { ref: wallW, mRef: mullionsW, xWall: HALL.x0, xIn: HALL.x0 + 0.02, rotY: Math.PI / 2, inset: 0.06 },
        { ref: wallE, mRef: mullionsE, xWall: HALL.x1, xIn: HALL.x1 - 0.02, rotY: -Math.PI / 2, inset: -0.06 },
      ].map(({ ref, mRef, xWall, xIn, rotY, inset }) => (
        <group key={xWall} ref={ref}>
          <mesh position={[xWall, HALL.h / 2, 0]} rotation={[0, rotY, 0]} receiveShadow>
            <planeGeometry args={[D, HALL.h]} />
            <meshStandardMaterial {...wallShort} />
          </mesh>
          <mesh position={[xIn, 1.1, 0]} rotation={[0, rotY, 0]} receiveShadow>
            <planeGeometry args={[D, 2.2]} />
            <meshStandardMaterial color="#343f4c" roughness={0.78} metalness={0.12} bumpMap={powderBump} bumpScale={0.008} />
          </mesh>
          <mesh position={[xIn + inset, 2.22, 0]}>
            <boxGeometry args={[0.06, 0.08, D]} />
            <meshStandardMaterial color="#a6b1be" metalness={0.84} roughness={0.24} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
          </mesh>
          <mesh position={[xIn + inset * 0.5, 8.8, 0]} rotation={[0, rotY, 0]}>
            <planeGeometry args={[D - 1.2, 2.4]} />
            <meshStandardMaterial {...windowGlass} />
          </mesh>
          {[7.58, 8.8, 10.02].map((wy) => (
            <mesh key={wy} position={[xIn + inset, wy, 0]}>
              <boxGeometry args={[0.1, 0.075, D - 1.0]} />
              <meshStandardMaterial {...frameMat} />
            </mesh>
          ))}
          <instancedMesh ref={mRef} args={[null, null, winZs.length]}>
            <boxGeometry args={[0.11, 2.48, 0.065]} />
            <meshStandardMaterial {...frameMat} />
          </instancedMesh>
        </group>
      ))}

      {/* Pilares estructurales en perfil H de acero + protecciones de seguridad en base */}
      <instancedMesh ref={cols} args={[null, null, colXs.length * 2]} castShadow receiveShadow>
        <boxGeometry args={[0.38, HALL.h, 0.12]} />
        <meshStandardMaterial color="#37414e" metalness={0.68} roughness={0.36} />
      </instancedMesh>
      <instancedMesh ref={colFlangeA} args={[null, null, colXs.length * 2]} castShadow>
        <boxGeometry args={[0.08, HALL.h, 0.46]} />
        <meshStandardMaterial color="#2c3540" metalness={0.74} roughness={0.32} />
      </instancedMesh>
      <instancedMesh ref={colFlangeB} args={[null, null, colXs.length * 2]} castShadow>
        <boxGeometry args={[0.08, HALL.h, 0.46]} />
        <meshStandardMaterial color="#2c3540" metalness={0.74} roughness={0.32} />
      </instancedMesh>
      <instancedMesh ref={colGuards} args={[null, null, colXs.length * 2]} receiveShadow>
        <boxGeometry args={[0.54, 1.15, 0.56]} />
        <meshStandardMaterial map={hazardTex} metalness={0.22} roughness={0.44} />
      </instancedMesh>

      {/* Estructura de cubierta en cercha de acero, chapa superior, conductos aéreos y lucernarios (visible en VR) */}
      <group ref={roof}>
        {/* Cubierta arquitectónica metálica interior (cierra visualmente el cielo de la nave en VR) */}
        <mesh position={[cx, HALL.h + 1.24, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <planeGeometry args={[W, D]} />
          <meshStandardMaterial map={cladLong.map} bumpMap={cladLong.bumpMap} bumpScale={0.03} color="#cad3de" metalness={0.32} roughness={0.62} />
        </mesh>
        {/* Colector principal aéreo de aspiración de serrín sobre la línea de producción */}
        <mesh position={[-4, HALL.h - 1.55, -14.5]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.38, 0.38, 92, 18]} />
          <meshStandardMaterial color="#b4bec8" metalness={0.82} roughness={0.26} bumpMap={metalPbr.bumpMap} roughnessMap={metalPbr.roughnessMap} />
        </mesh>
        {/* Bandeja portacables industrial aérea a lo largo de la nave */}
        <mesh position={[0, HALL.h - 1.9, -6.2]}>
          <boxGeometry args={[108, 0.08, 0.65]} />
          <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.34} />
        </mesh>
        {colXs.map((x) => (
          <group key={x} position={[x, HALL.h, 0]}>
            <mesh castShadow>
              <boxGeometry args={[0.28, 0.34, D]} />
              <meshStandardMaterial color="#37414e" metalness={0.74} roughness={0.34} />
            </mesh>
            <mesh position={[0, 1.08, 0]}>
              <boxGeometry args={[0.22, 0.22, D]} />
              <meshStandardMaterial color="#37414e" metalness={0.74} roughness={0.34} />
            </mesh>
            {[-24, -18, -12, -6, 0, 6, 12, 18, 24].map((tz) => (
              <mesh key={tz} position={[0, 0.54, tz]}>
                <boxGeometry args={[0.12, 0.96, 0.12]} />
                <meshStandardMaterial color="#475569" metalness={0.72} roughness={0.36} />
              </mesh>
            ))}
          </group>
        ))}
        {[-18, -6, 6, 18].map((z) => (
          <mesh key={z} position={[cx, HALL.h + 0.28, z]}>
            <boxGeometry args={[W, 0.22, 0.18]} />
            <meshStandardMaterial color="#37414e" metalness={0.72} roughness={0.36} />
          </mesh>
        ))}
        {/* Lucernarios corridos en cubierta para luz cenital natural en VR */}
        {[-12, 12].map((z) => (
          <mesh key={`sky-${z}`} position={[cx, HALL.h + 1.15, z]} rotation={[Math.PI / 2, 0, 0]}>
            <planeGeometry args={[W - 8, 4.4]} />
            <meshStandardMaterial color="#eef7ff" emissive="#d8eeff" emissiveIntensity={0.85} roughness={0.15} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

export function Luminaires() {
  const grp = useRef(null), housing = useRef(null), diffuser = useRef(null), rods = useRef(null);
  useFrame(({ camera }) => {
    if (grp.current) grp.current.visible = camera.getWorldPosition(TMP_CAM).y < 9.5;
  });
  const pos = useMemo(() => {
    const out = [];
    for (let x = HALL.x0 + 6; x < HALL.x1 - 4; x += 6) {
      for (const z of [-21, -11, -2.5, 5.5, 14, 23]) out.push([x, 9.4, z]);
    }
    return out;
  }, []);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    pos.forEach(([x, y, z], i) => {
      m.makeTranslation(x, y, z); housing.current.setMatrixAt(i, m);
      m.makeTranslation(x, y - 0.045, z); diffuser.current.setMatrixAt(i, m);
      m.makeTranslation(x, y + 0.52, z); rods.current.setMatrixAt(i, m);
    });
    housing.current.instanceMatrix.needsUpdate = true;
    diffuser.current.instanceMatrix.needsUpdate = true;
    rods.current.instanceMatrix.needsUpdate = true;
  }, [pos]);
  return (
    <group ref={grp}>
      <instancedMesh ref={rods} args={[null, null, pos.length]}>
        <boxGeometry args={[0.04, 1.0, 0.04]} />
        <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.3} />
      </instancedMesh>
      <instancedMesh ref={housing} args={[null, null, pos.length]}>
        <boxGeometry args={[1.85, 0.08, 0.18]} />
        <meshStandardMaterial color="#252e3a" metalness={0.78} roughness={0.3} />
      </instancedMesh>
      <instancedMesh ref={diffuser} args={[null, null, pos.length]}>
        <boxGeometry args={[1.76, 0.014, 0.12]} />
        <meshStandardMaterial color="#ffffff" emissive="#fff9f0" emissiveIntensity={1.95} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

/**
 * Vallado perimetral modular industrial con postes, placas base, travesaños y policarbonato.
 */
export function Fence({ cx, cz, lx, lz, gaps = [], tint = '#8ea4b8', curtains = [] }) {
  const posts = useRef(null), bases = useRef(null), panels = useRef(null), topRails = useRef(null), botRails = useRef(null);
  const { postM, baseM, panelM, topM, botM } = useMemo(() => {
    const postM = [], baseM = [], panelM = [], topM = [], botM = [];
    const q = new THREE.Quaternion(), s = new THREE.Vector3();
    const hx = lx / 2, hz = lz / 2, step = 1.8;
    const side = (name, ax, az, bx, bz) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / step));
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(bz - az, bx - ax));
      const my = gaps.filter((g) => g[0] === name);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const u = name === 'n' || name === 's' ? x : z;
        if (!my.some(([, a, b]) => u > a + 0.05 && u < b - 0.05)) {
          postM.push(new THREE.Matrix4().makeTranslation(cx + x, 1.1, cz + z));
          baseM.push(new THREE.Matrix4().makeTranslation(cx + x, 0.02, cz + z));
        }
        if (i < n) {
          const mx = ax + (bx - ax) * (t + 0.5 / n), mz = az + (bz - az) * (t + 0.5 / n);
          const mu = name === 'n' || name === 's' ? mx : mz;
          if (my.some(([, a, b]) => mu > a && mu < b)) continue;
          const span = len / n - 0.07;
          panelM.push(new THREE.Matrix4().compose(new THREE.Vector3(cx + mx, 1.14, cz + mz), q, s.set(span, 1, 1)));
          topM.push(new THREE.Matrix4().compose(new THREE.Vector3(cx + mx, 2.13, cz + mz), q, s.set(span, 1, 1)));
          botM.push(new THREE.Matrix4().compose(new THREE.Vector3(cx + mx, 0.18, cz + mz), q, s.set(span, 1, 1)));
        }
      }
    };
    side('n', -hx, -hz, hx, -hz);
    side('s', -hx, hz, hx, hz);
    side('w', -hx, -hz, -hx, hz);
    side('e', hx, -hz, hx, hz);
    return { postM, baseM, panelM, topM, botM };
  }, [cx, cz, lx, lz, gaps]);
  useLayoutEffect(() => {
    postM.forEach((m, i) => posts.current.setMatrixAt(i, m));
    baseM.forEach((m, i) => bases.current.setMatrixAt(i, m));
    panelM.forEach((m, i) => panels.current.setMatrixAt(i, m));
    topM.forEach((m, i) => topRails.current.setMatrixAt(i, m));
    botM.forEach((m, i) => botRails.current.setMatrixAt(i, m));
    posts.current.instanceMatrix.needsUpdate = true;
    bases.current.instanceMatrix.needsUpdate = true;
    panels.current.instanceMatrix.needsUpdate = true;
    topRails.current.instanceMatrix.needsUpdate = true;
    botRails.current.instanceMatrix.needsUpdate = true;
  }, [postM, baseM, panelM, topM, botM]);
  const fenceTex = useMemo(() => getFenceMeshTexture(tint), [tint]);
  return (
    <group>
      <instancedMesh ref={posts} args={[null, null, postM.length]} castShadow>
        <boxGeometry args={[0.075, 2.2, 0.075]} />
        <meshStandardMaterial color="#232c37" metalness={0.72} roughness={0.32} />
      </instancedMesh>
      <instancedMesh ref={bases} args={[null, null, baseM.length]}>
        <boxGeometry args={[0.17, 0.045, 0.17]} />
        <meshStandardMaterial color="#eab308" metalness={0.32} roughness={0.4} />
      </instancedMesh>
      <instancedMesh ref={topRails} args={[null, null, topM.length]}>
        <boxGeometry args={[1, 0.055, 0.055]} />
        <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.3} />
      </instancedMesh>
      <instancedMesh ref={botRails} args={[null, null, botM.length]}>
        <boxGeometry args={[1, 0.085, 0.055]} />
        <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.3} />
      </instancedMesh>
      <instancedMesh ref={panels} args={[null, null, panelM.length]}>
        <boxGeometry args={[1, 1.9, 0.016]} />
        <meshStandardMaterial map={fenceTex} transparent opacity={0.86} metalness={0.45} roughness={0.28} side={THREE.DoubleSide} depthWrite={false} />
      </instancedMesh>
      {curtains.map(([x, z], i) => (
        <group key={i}>
          {[-1, 1].map((k) => (
            <mesh key={k} position={[cx + x + k * 0.95, 1.0, cz + z]}>
              <boxGeometry args={[0.075, 2.0, 0.075]} />
              <meshStandardMaterial color="#eab308" metalness={0.3} roughness={0.4} />
            </mesh>
          ))}
          <mesh position={[cx + x, 1.0, cz + z]}>
            <boxGeometry args={[1.82, 1.9, 0.005]} />
            <meshBasicMaterial color="#ef4444" transparent opacity={0.07} depthWrite={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Suelo delimitado minimalista de una zona (coordenadas locales). */
export function ZoneFloor({ lx, lz, color, label, labelZ, opacity = 0.11 }) {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]} receiveShadow>
        <planeGeometry args={[lx, lz]} />
        <meshStandardMaterial color={color} transparent opacity={opacity} roughness={0.82} depthWrite={false} />
      </mesh>
      {[[0, lz / 2 - 0.05, lx, 0.08], [0, -lz / 2 + 0.05, lx, 0.08], [lx / 2 - 0.05, 0, 0.08, lz], [-lx / 2 + 0.05, 0, 0.08, lz]].map(([dx, dz, w, d], i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[dx, 0.007, dz]}>
          <planeGeometry args={[w, d]} />
          <meshStandardMaterial color={color} transparent opacity={0.55} roughness={0.6} depthWrite={false} />
        </mesh>
      ))}
      {label && <FloorLabel text={label} position={[0, 0.012, labelZ ?? lz / 2 - 0.85]} height={0.54} color="#334155" />}
    </group>
  );
}

export function HangingSign({ text, position, rotation = [0, 0, 0] }) {
  return (
    <group position={position} rotation={rotation}>
      <mesh>
        <boxGeometry args={[6.0, 0.96, 0.06]} />
        <meshStandardMaterial color="#141b24" metalness={0.45} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.49, 0]}>
        <boxGeometry args={[6.0, 0.035, 0.065]} />
        <meshStandardMaterial color="#38bdf8" emissive="#38bdf8" emissiveIntensity={0.6} />
      </mesh>
      <FloorLabel text={text} position={[0, 0, 0.036]} height={0.52} rotation={[0, 0, 0]} />
      <FloorLabel text={text} position={[0, 0, -0.036]} height={0.52} rotation={[0, Math.PI, 0]} />
      {[-2.5, 2.5].map((x) => (
        <mesh key={x} position={[x, 2.4, 0]}>
          <cylinderGeometry args={[0.012, 0.012, 3.8, 6]} />
          <meshStandardMaterial color="#374151" metalness={0.8} roughness={0.3} />
        </mesh>
      ))}
    </group>
  );
}

export function Duct({ a, b, r = 0.32 }) {
  const v = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = v.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize());
  return (
    <mesh position={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]} quaternion={q} castShadow>
      <cylinderGeometry args={[r, r, len, 16]} />
      <meshStandardMaterial color="#b8bec5" metalness={0.78} roughness={0.28} />
    </mesh>
  );
}
