// Calidad gráfica en las gafas: resolución, foveación adaptativa y sombras nítidas alrededor del usuario.
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

const PROFILES = {
  alta: { name: 'alta', scale: 1.6, fov: [0, 0.5], shadowSize: 4096, shadowHalf: 26 },
  media: { name: 'media', scale: 1.3, fov: [0, 1], shadowSize: 2048, shadowHalf: 16 },
  baja: { name: 'baja', scale: 1.0, fov: [0.5, 1], shadowSize: 1024, shadowHalf: 14 },
};
const STANDALONE = /OculusBrowser|Quest|Pico|Android|Mobile/i.test(navigator.userAgent);

/** Perfil elegido con ?xrq=alta|media|baja; si no, media en las gafas sueltas y alta con un PC (Quest Link). */
export const XR_PROFILE = PROFILES[new URLSearchParams(location.search).get('xrq')] || (STANDALONE ? PROFILES.media : PROFILES.alta);

function setMapSize(light, n) {
  light.shadow.mapSize.set(n, n);
  if (light.shadow.map) {
    light.shadow.map.dispose();
    light.shadow.map = null;
  }
}

/** Ajusta la calidad al entrar en las gafas y la restaura al salir. */
export function XRQuality() {
  const { gl, scene, camera } = useThree();
  const S = useRef({ light: null, saved: null, offset: new THREE.Vector3(), fov: XR_PROFILE.fov[0], ema: 0, slow: 0, fast: 0, cx: null, cz: null });

  useEffect(() => {
    const start = () => {
      const st = S.current;
      Object.assign(st, { fov: XR_PROFILE.fov[0], ema: 0, slow: 0, fast: 0, cx: null, cz: null, light: null, saved: null });
      gl.xr.setFoveation(st.fov);
      scene.traverse((o) => { if (!st.light && o.isDirectionalLight && o.castShadow) st.light = o; });
      const L = st.light;
      if (!L) return;
      const c = L.shadow.camera;
      st.saved = { pos: L.position.clone(), tgt: L.target.position.clone(), box: [c.left, c.right, c.top, c.bottom], size: L.shadow.mapSize.x };
      st.offset.copy(L.position).sub(L.target.position);
      const h = XR_PROFILE.shadowHalf;
      Object.assign(c, { left: -h, right: h, top: h, bottom: -h });
      c.updateProjectionMatrix();
      setMapSize(L, XR_PROFILE.shadowSize);
    };
    const end = () => {
      const st = S.current;
      const L = st.light;
      if (!L || !st.saved) return;
      const c = L.shadow.camera;
      L.position.copy(st.saved.pos);
      L.target.position.copy(st.saved.tgt);
      L.target.updateMatrixWorld();
      [c.left, c.right, c.top, c.bottom] = st.saved.box;
      c.updateProjectionMatrix();
      setMapSize(L, st.saved.size);
      st.light = null;
      st.saved = null;
    };
    gl.xr.addEventListener('sessionstart', start);
    gl.xr.addEventListener('sessionend', end);
    window.__gdXRQuality = () => ({ camera: camera.getWorldPosition(new THREE.Vector3()).toArray(), profile: XR_PROFILE.name, scale: XR_PROFILE.scale, foveation: S.current.fov, shadowSize: S.current.light?.shadow.mapSize.x ?? null, shadowHalf: S.current.light?.shadow.camera.right ?? null, shadowCenter: S.current.light ? [S.current.light.target.position.x, S.current.light.target.position.z] : null });
    return () => {
      gl.xr.removeEventListener('sessionstart', start);
      gl.xr.removeEventListener('sessionend', end);
      delete window.__gdXRQuality;
    };
  }, [gl, scene, camera]);

  useFrame((_, dt) => {
    if (!gl.xr.isPresenting) return;
    const st = S.current;
    const L = st.light;
    if (L) {
      const p = camera.getWorldPosition(new THREE.Vector3());
      const cx = Math.round(p.x / 2) * 2, cz = Math.round(p.z / 2) * 2;
      if (cx !== st.cx || cz !== st.cz) {
        st.cx = cx;
        st.cz = cz;
        L.target.position.set(cx, 0, cz);
        L.target.updateMatrixWorld();
        L.position.copy(L.target.position).add(st.offset);
      }
    }
    const budget = 1 / (gl.xr.getSession()?.frameRate || 72);
    st.ema = st.ema ? st.ema * 0.9 + dt * 0.1 : dt;
    st.slow = st.ema > budget * 1.15 ? st.slow + dt : 0;
    st.fast = st.ema < budget * 1.04 ? st.fast + dt : 0;
    const [lo, hi] = XR_PROFILE.fov;
    let next = st.fov;
    if (st.slow > 1.5 && st.fov < hi) next = Math.min(hi, st.fov + 0.25);
    else if (st.fast > 8 && st.fov > lo) next = Math.max(lo, st.fov - 0.25);
    if (next !== st.fov) {
      st.fov = next;
      st.slow = 0;
      st.fast = 0;
      gl.xr.setFoveation(next);
    }
  });

  return null;
}
