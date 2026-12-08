import { useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { ROBOT_MODELS } from '../../shared/robotSpecs.js';
import { getBrushedMetalPBR, getPowderCoatBump } from '../viewer/scene/pbrTextures.js';

export const modelUrl = (key) => `${import.meta.env.BASE_URL}models/${ROBOT_MODELS[key].file}`;
Object.keys(ROBOT_MODELS).forEach((k) => useGLTF.preload(modelUrl(k)));

/** Mejora los materiales del GLB a PBR físico realista (laca automotriz, acero cepillado y fundición). */
function enhanceRobotMaterial(mat) {
  if (!mat || !mat.isMaterial) return mat;
  const n = mat.name || '';
  if (n === 'StatusRing') {
    const m = mat.clone();
    m.toneMapped = false;
    return m;
  }
  const { bumpMap: metalBump, roughnessMap: metalRough } = getBrushedMetalPBR();
  const powderBump = getPowderCoatBump();

  if (n === 'Body' || n === 'Accent' || n === 'Safety' || n === 'Blue') {
    return new THREE.MeshPhysicalMaterial({
      name: n,
      color: mat.color.clone(),
      metalness: n === 'Accent' ? 0.52 : 0.34,
      roughness: n === 'Body' ? 0.24 : 0.3,
      clearcoat: n === 'Body' ? 0.82 : 0.55,
      clearcoatRoughness: n === 'Body' ? 0.15 : 0.24,
      bumpMap: powderBump,
      bumpScale: 0.0018,
      envMapIntensity: 1.35,
    });
  }
  if (n === 'Steel' || n === 'Brass') {
    return new THREE.MeshPhysicalMaterial({
      name: n,
      color: mat.color.clone(),
      metalness: 0.96,
      roughness: n === 'Brass' ? 0.22 : 0.24,
      roughnessMap: metalRough,
      bumpMap: metalBump,
      bumpScale: 0.0025,
      clearcoat: 0.22,
      envMapIntensity: 1.5,
    });
  }
  if (n === 'Joint' || n === 'Base' || n === 'Dark' || n === 'Tool') {
    return new THREE.MeshStandardMaterial({
      name: n,
      color: mat.color.clone(),
      metalness: mat.metalness ?? 0.68,
      roughness: Math.max(0.28, mat.roughness ?? 0.36),
      bumpMap: powderBump,
      bumpScale: 0.0032,
      envMapIntensity: 1.2,
    });
  }
  return mat;
}

/**
 * Pieza telescópica entre dos anclajes de eslabones distintos (equilibrador de muelle,
 * biela del paralelogramo). Se recoloca en cada frame tras mover las articulaciones.
 */
function makeStrut(root, a, b, { tube = 0.06, rod = 0.03, tubeLen = 0.5, color = '#2b2d31' }) {
  const { bumpMap: metalBump, roughnessMap: metalRough } = getBrushedMetalPBR();
  const powderBump = getPowderCoatBump();
  const g = new THREE.Group();
  const tubeMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(tube, tube, 1, 24).translate(0, 0.5, 0),
    new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.55,
      roughness: 0.34,
      clearcoat: 0.35,
      bumpMap: powderBump,
      bumpScale: 0.002,
      envMapIntensity: 1.2,
    }),
  );
  const rodMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rod, rod, 1, 18).translate(0, 0.5, 0),
    new THREE.MeshPhysicalMaterial({
      color: '#d8dee6',
      metalness: 0.98,
      roughness: 0.14,
      roughnessMap: metalRough,
      bumpMap: metalBump,
      bumpScale: 0.0015,
      envMapIntensity: 1.55,
    }),
  );
  tubeMesh.castShadow = rodMesh.castShadow = true;
  g.add(tubeMesh, rodMesh);
  root.add(g);
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  return () => {
    a.getWorldPosition(pa); b.getWorldPosition(pb);
    root.worldToLocal(pa); root.worldToLocal(pb);
    dir.subVectors(pb, pa);
    const len = dir.length();
    dir.normalize();
    tubeMesh.position.copy(pa);
    tubeMesh.quaternion.setFromUnitVectors(up, dir);
    tubeMesh.scale.set(1, Math.min(tubeLen, len * 0.8), 1);
    rodMesh.position.copy(pb);
    rodMesh.quaternion.setFromUnitVectors(up, dir.clone().negate());
    rodMesh.scale.set(1, Math.max(0.05, len - Math.min(tubeLen, len * 0.8) + 0.08), 1);
  };
}

/** Clona el GLB, aplica materiales PBR físicos y localiza articulaciones, herramienta y piezas dinámicas. */
export function useRobotModel(modelKey) {
  const { scene } = useGLTF(modelUrl(modelKey));
  return useMemo(() => {
    const root = scene.clone(true);
    const matMap = new Map();
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.material && !Array.isArray(o.material)) {
        const key = o.material.name || o.material.uuid;
        if (!matMap.has(key)) matMap.set(key, enhanceRobotMaterial(o.material));
        o.material = matMap.get(key);
      }
    });
    const get = (n) => root.getObjectByName(n);
    const ring = get('StatusRing');
    ring.material = ring.material.clone();
    ring.material.toneMapped = false;
    ring.castShadow = false;
    const struts = [];
    if (get('CB_A') && get('CB_B')) struts.push(makeStrut(root, get('CB_A'), get('CB_B'), { tube: 0.075, rod: 0.035, tubeLen: 0.55 }));
    if (get('PR_A') && get('PR_B')) struts.push(makeStrut(root, get('PR_A'), get('PR_B'), { tube: 0.05, rod: 0.035, tubeLen: 0.9, color: '#ffc21a' }));
    return {
      root, ring, struts,
      joints: ['J1', 'J2', 'J3', 'J4', 'J5', 'J6'].map(get),
      tcp: get('TCP'),
      bit: get('Bit'), pad: get('Pad'), driver: get('Driver'),
      clamps: [get('Clamp_L'), get('Clamp_R')].filter(Boolean),
    };
  }, [scene]);
}

/** Aplica los ángulos articulares y recoloca las piezas dinámicas. */
export function applyJoints(model, q) {
  const [j1, j2, j3, j4, j5, j6] = model.joints;
  j1.rotation.y = q[0];
  j2.rotation.z = q[1];
  j3.rotation.z = q[2];
  j4.rotation.x = q[3];
  j5.rotation.z = q[4];
  j6.rotation.x = q[5];
  if (model.struts.length) {
    model.root.updateMatrixWorld(true);
    for (const s of model.struts) s();
  }
}

export const STATUS_COLOR = { RUN: '#29d36a', WARN: '#ffb020', FAULT: '#ff3030', MAINT: '#2f8cff', IDLE: '#9aa3ad' };
