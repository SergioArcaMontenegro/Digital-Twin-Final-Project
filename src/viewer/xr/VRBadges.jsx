// ─────────────────────────────────────────────────────────────────────────────
// Tarjetas flotantes 3D de telemetría para WebXR (Meta Quest 3).
// Sustituyen a los <Html> de drei (que no se ven en gafas VR) con planos 3D
// nítidos orientados automáticamente hacia el usuario.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { T_ALARM } from '../../../shared/sim/twin.js';
import { live } from '../../net/client.js';
import { useUI } from '../ui.js';

const TMP_CAM = new THREE.Vector3();
const TMP_POS = new THREE.Vector3();

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function drawBar(ctx, x, y, w, h, pct, color) {
  const p = Math.max(0, Math.min(1, pct));
  ctx.fillStyle = '#09111b';
  rr(ctx, x, y, w, h, h / 2);
  ctx.fill();
  if (p > 0.01) {
    ctx.fillStyle = color;
    rr(ctx, x, y, Math.max(h, w * p), h, h / 2);
    ctx.fill();
  }
}

/** Tarjeta flotante 3D de telemetría sobre cada robot en VR. */
export function VRRobotBadge({ robotId, position = [0, 3.15, 0] }) {
  const xrPresenting = useUI((s) => s.xrPresenting);
  const selected = useUI((s) => s.selected === robotId);
  const { camera } = useThree();
  const groupRef = useRef(null);
  const lastDraw = useRef(-10);
  const drawInterval = useMemo(() => 0.42 + Math.random() * 0.14, []);

  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 576;
    c.height = 304;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    return { canvas: c, texture: tex };
  }, []);

  useEffect(() => () => texture.dispose(), [texture]);

  useFrame(({ clock }) => {
    if (!xrPresenting || !groupRef.current) return;
    camera.getWorldPosition(TMP_CAM);
    groupRef.current.getWorldPosition(TMP_POS);
    // Orientar suavemente hacia el usuario en horizontal (sin inclinación molesta)
    groupRef.current.lookAt(TMP_CAM.x, TMP_POS.y, TMP_CAM.z);

    if (clock.elapsedTime - lastDraw.current < drawInterval) return;
    lastDraw.current = clock.elapsedTime;

    const r = live.tick?.robots?.[robotId];
    const ctx = canvas.getContext('2d');
    const W = 576, H = 304;
    ctx.clearRect(0, 0, W, H);

    const isFault = r?.status === 'FAULT';
    const isMaint = r?.status === 'MAINT';
    const isStop = r?.status === 'STOP';
    const isWarn = r && !isFault && !isMaint && !isStop && (r.temp >= T_ALARM - 10 || r.rul < 24);
    const col = isFault ? '#ef4444' : isMaint ? '#38bdf8' : isStop ? '#f59e0b' : isWarn ? '#f59e0b' : '#22c55e';
    const stText = isFault ? 'AVERÍA' : isMaint ? 'MANT.' : isStop ? 'PARADO' : isWarn ? 'AVISO' : 'ACTIVO';

    // Tarjeta base oscura de alto contraste
    ctx.fillStyle = '#0c1522';
    rr(ctx, 8, 8, W - 16, H - 16, 22);
    ctx.fill();
    ctx.strokeStyle = selected ? '#38bdf8' : `${col}cc`;
    ctx.lineWidth = selected ? 7 : 4;
    ctx.stroke();

    // Franja superior de color
    ctx.fillStyle = col;
    rr(ctx, 8, 8, W - 16, 14, 10);
    ctx.fill();

    // Cabecera: ID y píldora de estado
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 42px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(robotId, 32, 62);

    ctx.textAlign = 'right';
    ctx.fillStyle = col;
    ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`● ${stText}`, W - 32, 62);

    if (!r) {
      texture.needsUpdate = true;
      return;
    }

    // Temperatura con barra térmica
    const tCol = r.temp >= T_ALARM ? '#ef4444' : r.temp >= T_ALARM - 10 ? '#f59e0b' : '#22c55e';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a8be';
    ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('TEMP.', 32, 118);
    ctx.fillStyle = tCol;
    ctx.font = '800 32px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`${r.temp.toFixed(1)} °C`, 122, 118);
    drawBar(ctx, 275, 109, 268, 18, (r.temp - 20) / (T_ALARM - 10), tCol);

    // Desgaste con barra
    const wCol = r.wear >= 0.85 ? '#ef4444' : r.wear >= 0.65 ? '#f59e0b' : '#38bdf8';
    ctx.fillStyle = '#94a8be';
    ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('DESG.', 32, 170);
    ctx.fillStyle = wCol;
    ctx.font = '800 32px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`${Math.round(r.wear * 100)} %`, 122, 170);
    drawBar(ctx, 275, 161, 268, 18, r.wear, wCol);

    // Fila inferior: Velocidad, Corriente y Vida útil (RUL)
    ctx.fillStyle = '#142234';
    rr(ctx, 28, 212, W - 56, 62, 12);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 26px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Vel ${Math.round(r.speed * 100)}%`, 48, 244);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${r.current.toFixed(1)} A`, W / 2, 244);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`RUL ${r.rul > 9999 ? '>9999h' : `${r.rul}h`}`, W - 48, 244);

    texture.needsUpdate = true;
  });

  if (!xrPresenting) return null;

  return (
    <group ref={groupRef} position={position}>
      <mesh frustumCulled={false}>
        <planeGeometry args={[1.38, 0.73]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} />
      </mesh>
    </group>
  );
}

/** Tarjeta flotante 3D de telemetría sobre cada AGV y la carretilla en VR. */
export function VRAgvBadge({ agvIndex, id, position = [0, 2.15, 0] }) {
  const xrPresenting = useUI((s) => s.xrPresenting);
  const selected = useUI((s) => s.selected === id);
  const { camera } = useThree();
  const groupRef = useRef(null);
  const lastDraw = useRef(-10);
  const drawInterval = useMemo(() => 0.36 + Math.random() * 0.14, []);

  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 304;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    return { canvas: c, texture: tex };
  }, []);

  useEffect(() => () => texture.dispose(), [texture]);

  useFrame(({ clock }) => {
    if (!xrPresenting || !groupRef.current) return;
    camera.getWorldPosition(TMP_CAM);
    groupRef.current.getWorldPosition(TMP_POS);
    groupRef.current.lookAt(TMP_CAM.x, TMP_POS.y, TMP_CAM.z);

    if (clock.elapsedTime - lastDraw.current < drawInterval) return;
    lastDraw.current = clock.elapsedTime;

    const a = live.tick?.logistics?.agvs?.[agvIndex];
    const ctx = canvas.getContext('2d');
    const W = 640, H = 304;
    ctx.clearRect(0, 0, W, H);

    const stCol = a?.state === 'MOVING' ? '#22c55e' : a?.state === 'WAIT' ? '#f59e0b' : a?.state === 'ACTION' ? '#38bdf8' : '#60a5fa';
    const stLabel = a?.state === 'MOVING' ? 'EN RUTA' : a?.state === 'WAIT' ? 'ESPERA' : a?.state === 'ACTION' ? 'CARGA/DESC.' : 'BASE';

    ctx.fillStyle = '#0c1522';
    rr(ctx, 8, 8, W - 16, H - 16, 22);
    ctx.fill();
    ctx.strokeStyle = selected ? '#38bdf8' : `${stCol}cc`;
    ctx.lineWidth = selected ? 7 : 4;
    ctx.stroke();

    ctx.fillStyle = stCol;
    rr(ctx, 8, 8, W - 16, 14, 10);
    ctx.fill();

    // Cabecera
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 42px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(id, 32, 62);

    ctx.textAlign = 'right';
    ctx.fillStyle = stCol;
    ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`● ${stLabel}`, W - 32, 62);

    if (!a) {
      texture.needsUpdate = true;
      return;
    }

    // Misión actual
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(String(a.wait || a.mission || 'En espera').slice(0, 32), 32, 120);

    // Carga actual
    const loadTxt = a.load
      ? (a.load.kind === 'stack' ? `Carga: Pila ${a.load.species} (${a.load.boards} tab.)` : `Carga: Palé ${a.load.pallet?.product || ''}`)
      : 'Carga: Vacío';
    ctx.fillStyle = '#94a8be';
    ctx.font = '600 24px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(loadTxt, 32, 166);

    // Batería + km
    const batCol = a.battery < 25 ? '#ef4444' : a.battery < 50 ? '#f59e0b' : '#22c55e';
    ctx.fillStyle = '#142234';
    rr(ctx, 28, 206, W - 56, 68, 12);
    ctx.fill();

    ctx.fillStyle = batCol;
    ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`BAT ${Math.round(a.battery)}%`, 48, 240);
    drawBar(ctx, 196, 231, 240, 18, a.battery / 100, batCol);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`${(a.travel / 1000).toFixed(2)} km`, W - 48, 240);

    texture.needsUpdate = true;
  });

  if (!xrPresenting) return null;

  return (
    <group ref={groupRef} position={position}>
      <mesh frustumCulled={false}>
        <planeGeometry args={[1.56, 0.74]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} />
      </mesh>
    </group>
  );
}

const HUD_OFFSET = new THREE.Vector3(0.24, -0.10, -0.82);
const HUD_TILT = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.03, -0.22, 0));
const HUD_POS = new THREE.Vector3();
const HUD_CAM_POS = new THREE.Vector3();
const HUD_CAM_QUAT = new THREE.Quaternion();
const HUD_TARGET_QUAT = new THREE.Quaternion();

/**
 * Ventanita HUD fija a la derecha de la visión de la cámara en VR con los controles de movimiento.
 * Usa `camera` (hija de `rig`) para seguir fielmente tanto la cabeza como el giro del rig.
 */
export function VRControlsHud({ visible = false }) {
  const xrPresenting = useUI((s) => s.xrPresenting);
  const { camera } = useThree();
  const groupRef = useRef(null);
  const initialized = useRef(false);
  const active = xrPresenting && visible;

  const texture = useMemo(() => {
    const W = 896;
    const H = 640;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    ctx.clearRect(0, 0, W, H);

    // Panel oscuro de muy alto contraste (opaco 94% para lectura perfecta sobre cualquier fondo)
    ctx.fillStyle = 'rgba(8, 15, 25, 0.94)';
    rr(ctx, 8, 8, W - 16, H - 16, 28);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Cabecera azul oscura
    ctx.fillStyle = '#0f2238';
    rr(ctx, 12, 12, W - 24, 92, 22);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(12, 98, W - 24, 4);

    // Título grande y nítido
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 38px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('CONTROLES VR', 40, 58);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('MOVIMIENTO', W - 40, 58);

    const rows = [
      ['STICK DER.', 'Caminar / Lateral', '#38bdf8'],
      ['STICK IZQ.', 'Subir / bajar cámara', '#38bdf8'],
      ['GATILLO DER.', 'Saltar · Pulsar', '#4ade80'],
      ['GATILLO IZQ.', 'Seleccionar 3D', '#4ade80'],
      ['GRIP LATERAL', 'Mover Tablet VR', '#fbbf24'],
      ['BOTÓN X (IZQ.)', 'Teletransporte', '#a78bfa'],
      ['BOTÓN Y (IZQ.)', 'Mostrar / Ocultar Tablet', '#f472b6'],
      ['BOTÓN B (DER.)', 'Cerrar este menú', '#94a3b8'],
    ];

    rows.forEach(([key, desc, col], i) => {
      const y = 136 + i * 62;
      ctx.fillStyle = `${col}2a`;
      rr(ctx, 34, y - 22, 300, 46, 12);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 24px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(key, 184, y + 2);

      ctx.fillStyle = '#f1f5f9';
      ctx.font = '700 28px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(desc, 356, y + 2);
    });

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    return tex;
  }, []);

  useEffect(() => () => texture.dispose(), [texture]);

  useEffect(() => {
    if (!active) initialized.current = false;
  }, [active]);

  useFrame((_, rawDt) => {
    if (!active || !groupRef.current) return;
    if (camera.parent) camera.parent.updateMatrixWorld(true);
    else camera.updateMatrixWorld(true);
    camera.getWorldPosition(HUD_CAM_POS);
    camera.getWorldQuaternion(HUD_CAM_QUAT);

    HUD_POS.copy(HUD_OFFSET).applyQuaternion(HUD_CAM_QUAT).add(HUD_CAM_POS);
    HUD_TARGET_QUAT.copy(HUD_CAM_QUAT).multiply(HUD_TILT);

    if (!initialized.current) {
      groupRef.current.position.copy(HUD_POS);
      groupRef.current.quaternion.copy(HUD_TARGET_QUAT);
      initialized.current = true;
    } else {
      const k = 1 - Math.exp(-Math.min(rawDt, 0.08) * 18);
      groupRef.current.position.lerp(HUD_POS, k);
      groupRef.current.quaternion.slerp(HUD_TARGET_QUAT, k);
    }
  });

  if (!active) return null;

  return (
    <group ref={groupRef} renderOrder={999}>
      <mesh frustumCulled={false} renderOrder={999}>
        <planeGeometry args={[0.25, 0.178]} />
        <meshBasicMaterial
          map={texture}
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
