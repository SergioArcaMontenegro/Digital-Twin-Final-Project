// ─────────────────────────────────────────────────────────────────────────────
// Soporte WebXR (Meta Quest 3):
//   · Mando derecho:
//       - Joystick X/Y: caminar adelante, atrás y desplazarse a los lados
//       - Gatillo (trigger): saltar (o pulsar botones si apuntas a la tablet)
//       - Agarrar (grip): agarrar / mover la Tablet VR 3D (al soltar queda flotando)
//       - Botón B: mostrar / guardar la Tablet VR
//   · Mando izquierdo:
//       - Joystick Y: subir / bajar altura de la cámara (sin desplazamiento ni giro)
//       - Gatillo (trigger): seleccionar robots/AGVs y pulsar botones de la tablet
//       - Agarrar (grip): agarrar la Tablet VR con la mano izquierda
//       - Botón X: teletransporte al suelo · Botón Y: mostrar / guardar Tablet VR
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js';
import { HALL, SIM_SPEEDS } from '../../../shared/config.js';
import { buildPlant } from '../../../shared/layout.js';
import { DEFAULT_PLACEMENTS, ZONES } from '../../../shared/zones.js';
import { live, useNet } from '../../net/client.js';
import { useUI } from '../ui.js';
import { MOVABLE_ZONES, VRTablet } from './VRTablet.jsx';
import { VRControlsHud } from './VRBadges.jsx';
import { WoodProbe } from './WoodProbe.jsx';
import { XRQuality, XR_PROFILE } from './XRQuality.jsx';

const FLOOR_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const TMP_V1 = new THREE.Vector3();
const TMP_V2 = new THREE.Vector3();
const TMP_V3 = new THREE.Vector3();
const TMP_FWD = new THREE.Vector3();
const TMP_RIGHT = new THREE.Vector3();
const TMP_QUAT = new THREE.Quaternion();
const TMP_QUAT2 = new THREE.Quaternion();
const TMP_MAT = new THREE.Matrix4();
const TMP_MAT2 = new THREE.Matrix4();
const TMP_INV = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

// Offset ergonómico de la tablet cuando se sujeta con la mano (grip)
const HAND_OFFSET_POS = new THREE.Vector3(0, 0.08, -0.16);
const HAND_OFFSET_QUAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.55, 0, 0));

const JUMP_VELOCITY = 5.6;
const GRAVITY = 15.0;
const PLAYER_RADIUS = 0.52;

/**
 * Construye la lista completa de hitboxes rectangulares del jugador VR:
 * todos los obstáculos de planta (máquinas, vallados de celdas de robots,
 * cinta transportadora, estanterías, horno, control, taller) + equipos adicionales
 * como el depósito de cola de cepillado y la escalera de control.
 */
function buildPlayerColliders(plant) {
  if (!plant) return [];
  const list = plant.obstacles ? plant.obstacles.map((o) => o.rect) : [];
  const cep = plant.zones?.CEP?.T;
  if (cep) {
    // Depósito de cola de la cepilladora + margen completo de la pila seca
    list.push(cep.rect([2.8, -1.4, 4.4, -0.4]));
    list.push(cep.rect([-3.9, 1.7, 0.7, 3.7]));
  }
  const ctrl = plant.zones?.CTRL?.T;
  if (ctrl) {
    // Escalera metálica de la sala de control
    list.push(ctrl.rect([4.4, -3.5, 6.0, 0.2]));
  }
  return list;
}

/** Comprueba si un punto (x, z) está dentro de algún obstáculo/hitbox de la planta. */
function isBlockedPoint(x, z, colliders, pad = PLAYER_RADIUS) {
  if (x < HALL.x0 + 0.7 || x > HALL.x1 - 0.7 || z < HALL.z0 + 0.7 || z > HALL.z1 - 0.7) return true;
  if (!colliders) return false;
  for (let i = 0; i < colliders.length; i++) {
    const [x0, z0, x1, z1] = colliders[i];
    if (x > x0 - pad && x < x1 + pad && z > z0 - pad && z < z1 + pad) return true;
  }
  return false;
}

/**
 * Resuelve colisiones del jugador VR contra paredes, vallados de celdas de robots,
 * máquina de cepillado, cinta transportadora, resto de máquinas, robots y AGVs
 * con deslizamiento suave (4 iteraciones de relajación).
 */
function resolvePlayerCollisions(x, z, colliders, robots, agvs) {
  let px = Math.max(HALL.x0 + 0.7, Math.min(HALL.x1 - 0.7, x));
  let pz = Math.max(HALL.z0 + 0.7, Math.min(HALL.z1 - 0.7, z));

  for (let pass = 0; pass < 4; pass++) {
    // 1. Obstáculos rectangulares: cepilladora, vallados de celdas de robots, cinta, máquinas, estanterías, control, taller
    if (colliders) {
      for (let i = 0; i < colliders.length; i++) {
        const [x0, z0, x1, z1] = colliders[i];
        const ex0 = x0 - PLAYER_RADIUS;
        const ex1 = x1 + PLAYER_RADIUS;
        const ez0 = z0 - PLAYER_RADIUS;
        const ez1 = z1 + PLAYER_RADIUS;
        if (px > ex0 && px < ex1 && pz > ez0 && pz < ez1) {
          const dLeft = px - ex0;
          const dRight = ex1 - px;
          const dTop = pz - ez0;
          const dBot = ez1 - pz;
          const minD = Math.min(dLeft, dRight, dTop, dBot);
          if (minD === dLeft) px = ex0;
          else if (minD === dRight) px = ex1;
          else if (minD === dTop) pz = ez0;
          else pz = ez1;
        }
      }
    }

    // 2. Hitbox circular de bases de robots
    if (robots) {
      const rMin = 0.9 + PLAYER_RADIUS;
      const rMinSq = rMin * rMin;
      for (let i = 0; i < robots.length; i++) {
        const r = robots[i];
        if (r.inverted) continue;
        const dx = px - r.pos[0];
        const dz = pz - r.pos[2];
        const dSq = dx * dx + dz * dz;
        if (dSq < rMinSq) {
          const d = Math.sqrt(dSq) || 0.001;
          px = r.pos[0] + (dx / d) * rMin;
          pz = r.pos[2] + (dz / d) * rMin;
        }
      }
    }

    // 3. Hitbox circular de AGVs y carretilla
    if (agvs) {
      const aMin = 1.15 + PLAYER_RADIUS;
      const aMinSq = aMin * aMin;
      for (let i = 0; i < agvs.length; i++) {
        const a = agvs[i];
        const dx = px - a.x;
        const dz = pz - a.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < aMinSq) {
          const d = Math.sqrt(dSq) || 0.001;
          px = a.x + (dx / d) * aMin;
          pz = a.z + (dz / d) * aMin;
        }
      }
    }

    // 4. Paredes perimetrales de la nave
    px = Math.max(HALL.x0 + 0.7, Math.min(HALL.x1 - 0.7, px));
    pz = Math.max(HALL.z0 + 0.7, Math.min(HALL.z1 - 0.7, pz));
  }

  return [px, pz];
}

function findXrSelectId(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.xrSelectId) return cur.userData.xrSelectId;
    cur = cur.parent;
  }
  return null;
}

function findXrActionInfo(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.xrAction) {
      return {
        action: cur.userData.xrAction,
        payload: cur.userData.xrPayload,
        key: cur.userData.xrActionKey || cur.userData.xrAction,
      };
    }
    cur = cur.parent;
  }
  return null;
}

/**
 * Devuelve la acción de botón solo si el rayo impacta en la cara frontal del botón
 * y NO a través de la parte trasera de la carcasa de la tablet.
 */
function findFrontTabletButton(hits) {
  if (!hits.length) return null;
  const minDist = hits[0].distance;
  for (const h of hits) {
    if (h.distance > minDist + 0.006) break;
    const info = findXrActionInfo(h.object);
    if (info) return info;
  }
  return null;
}

function clampToHall(pos) {
  pos.x = Math.max(HALL.x0 + 0.65, Math.min(HALL.x1 - 0.65, pos.x));
  pos.z = Math.max(HALL.z0 + 0.65, Math.min(HALL.z1 - 0.65, pos.z));
  pos.y = Math.max(0, Math.min(HALL.h - 1.8, pos.y));
}

function readStickAxes(gp) {
  if (!gp?.axes?.length) return [0, 0];
  if (gp.axes.length >= 4) {
    const x = Math.abs(gp.axes[2] || 0) > 0.01 ? gp.axes[2] : (gp.axes[0] || 0);
    const y = Math.abs(gp.axes[3] || 0) > 0.01 ? gp.axes[3] : (gp.axes[1] || 0);
    return [x, y];
  }
  return [gp.axes[0] || 0, gp.axes[1] || 0];
}

function createLaserLine() {
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
  ]);
  const mat = new THREE.LineBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.72 });
  const line = new THREE.Line(geo, mat);
  line.name = 'xr-laser';
  line.scale.z = 8;
  line.frustumCulled = false;
  return line;
}

/** Calcula una posición de teletransporte cómoda frente a una zona de la planta. */
function zoneTeleportPose(zoneId) {
  if (zoneId === 'CENTER') return { x: 0, z: 5.5, rotY: 0 };
  const ui = useUI.getState();
  const placements = (ui.edit && ui.draft) || useNet.getState().scene?.placements || DEFAULT_PLACEMENTS;
  const pl = placements[zoneId];
  const def = ZONES[zoneId];
  if (!pl || !def) return { x: 0, z: 5.5, rotY: 0 };
  const [, lz] = def.size;
  // Nos colocamos en el pasillo frente a la zona (hacia z = 1.5 que es el pasillo central)
  const dirZ = pl.z < 0 ? 1 : -1;
  const tx = pl.x;
  const tz = pl.z + dirZ * (lz / 2 + 2.4);
  const rotY = dirZ > 0 ? 0 : Math.PI;
  return { x: tx, z: tz, rotY };
}

/** Puente WebXR dentro del <Canvas> de React Three Fiber. */
export function XRSessionBridge({ api, controls, plant }) {
  const { gl, scene, camera } = useThree();
  const plantRef = useRef(plant);
  plantRef.current = plant;
  const colliders = useMemo(() => buildPlayerColliders(plant), [plant]);
  const collidersRef = useRef(colliders);
  collidersRef.current = colliders;
  const rigRef = useRef(null);
  const tabletRef = useRef(null);
  const reticleRef = useRef(null);
  const cursorRef = useRef(null);
  const selectTargets = useRef([]);
  const woodProbeRef = useRef(null);
  const savedPose = useRef(null);

  // Estado físico y de interacción VR
  const jumpVel = useRef(0);
  const baseHeightRef = useRef(0); // altura manual de cámara ajustada con el joystick izquierdo
  const heldHandRef = useRef(null); // 'left' | 'right' | null
  const heldCtrlRef = useRef(null); // THREE.Group del mando que sujeta la tablet
  const pendingPlaceInFront = useRef(false);
  const controllersRef = useRef([]);
  const gripsRef = useRef([]);
  const hoveredAction = useRef(null);
  const pressedAction = useRef(null);
  const pressTimer = useRef(null);
  const reticlePosRef = useRef(null);

  // Locks de botones discretos (evitan disparos repetidos en cada frame)
  const btnLock = useRef({ b: false, y: false, x: false, a: false });

  // Estado React para la Tablet VR y el menú de instrucciones (botón B)
  const [tabletVisible, setTabletVisible] = useState(true);
  const [controlsHudVisible, setControlsHudVisible] = useState(false);
  const [tabletTab, setTabletTab] = useState('planta');
  const [heldHand, setHeldHand] = useState(null);
  const [tickSnap, setTickSnap] = useState({ running: true, speed: 1, rev: 0 });
  const [editStep, setEditStep] = useState(2);
  const [statusMsg, setStatusMsg] = useState(null);
  const editStepRef = useRef(2);
  editStepRef.current = editStep;
  const statusTimer = useRef(null);
  const tabletVisibleRef = useRef(true);
  tabletVisibleRef.current = tabletVisible;
  const controlsHudVisibleRef = useRef(false);
  controlsHudVisibleRef.current = controlsHudVisible;

  const xrPresenting = useUI((s) => s.xrPresenting);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);

  useEffect(() => {
    if (xrPresenting && tabletVisible && tabletRef.current && !heldHandRef.current) {
      if (tabletRef.current.position.lengthSq() < 1e-4) {
        tabletRef.current.position.set(-0.38, 1.24, -0.78);
        tabletRef.current.rotation.set(-0.16, 0.34, 0);
      }
    }
  }, [xrPresenting, tabletVisible]);

  /** Coloca la tablet flotando cómodamente delante de la mirada del usuario (en espacio del rig). */
  const placeTabletInFront = () => {
    const rig = rigRef.current;
    const tab = tabletRef.current;
    if (!rig || !tab) return;
    rig.updateMatrixWorld(true);
    camera.getWorldPosition(TMP_V1);
    camera.getWorldQuaternion(TMP_QUAT);

    TMP_FWD.set(0, 0, -1).applyQuaternion(TMP_QUAT);
    TMP_FWD.y = 0;
    if (TMP_FWD.lengthSq() < 1e-5) TMP_FWD.set(0, 0, -1);
    TMP_FWD.normalize();

    // Punto objetivo en mundo: 0.74m delante, 0.16m debajo de los ojos (óptimo para tablet 2K)
    TMP_V2.copy(TMP_V1).addScaledVector(TMP_FWD, 0.74);
    TMP_V2.y = Math.max(0.92, TMP_V1.y - 0.16);

    // Convertir a coordenadas locales del rig
    rig.updateMatrixWorld(true);
    TMP_INV.copy(rig.matrixWorld).invert();
    tab.position.copy(TMP_V2).applyMatrix4(TMP_INV);

    // Orientar la tablet mirando hacia el usuario, ligeramente inclinada hacia arriba
    TMP_V3.copy(TMP_V1).applyMatrix4(TMP_INV);
    tab.lookAt(TMP_V3.x, TMP_V3.y - 0.04, TMP_V3.z);
  };

  useEffect(() => {
    gl.xr.enabled = true;
    gl.xr.setReferenceSpaceType('local-floor');
    if (typeof gl.xr.setFramebufferScaleFactor === 'function') {
      gl.xr.setFramebufferScaleFactor(XR_PROFILE.scale);
    }

    if (navigator.xr) {
      navigator.xr.isSessionSupported('immersive-vr')
        .then((ok) => useUI.getState().setXrSupported(Boolean(ok)))
        .catch(() => useUI.getState().setXrSupported(false));
    }

    const enterVR = async () => {
      if (!navigator.xr) {
        useUI.getState().setXrError('WebXR no disponible en este navegador.');
        return;
      }
      const cur = gl.xr.getSession();
      if (cur) { await cur.end(); return; }
      try {
        const ctx = gl.getContext();
        if (ctx?.makeXRCompatible) await ctx.makeXRCompatible();
        const session = await navigator.xr.requestSession('immersive-vr', {
          optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
        });
        await gl.xr.setSession(session);
        useUI.getState().setXrError(null);
      } catch (err) {
        useUI.getState().setXrError(err?.message || 'No se pudo iniciar la sesión VR.');
      }
    };
    useUI.getState().setEnterVR(enterVR);

    const rig = rigRef.current;
    const factory = new XRControllerModelFactory();
    const grips = [];
    const controllers = [0, 1].map((idx) => {
      const ctrl = gl.xr.getController(idx);
      ctrl.userData.handedness = 'unknown';
      ctrl.userData.idx = idx;
      ctrl.add(createLaserLine());
      ctrl.addEventListener('connected', (e) => {
        ctrl.userData.handedness = e.data?.handedness || 'unknown';
        ctrl.userData.inputSource = e.data || null;
      });
      ctrl.addEventListener('disconnected', () => {
        if (heldCtrlRef.current === ctrl) {
          heldCtrlRef.current = null;
          heldHandRef.current = null;
          setHeldHand(null);
        }
        ctrl.userData.handedness = 'unknown';
        ctrl.userData.inputSource = null;
      });
      rig.add(ctrl);

      const grip = gl.xr.getControllerGrip(idx);
      grip.userData.idx = idx;
      try {
        grip.add(factory.createControllerModel(grip));
      } catch {
        // Sin modelo remoto: se muestra solo el rayo
      }
      rig.add(grip);
      grips.push(grip);
      return ctrl;
    });
    controllersRef.current = controllers;
    gripsRef.current = grips;

    const refreshTargets = () => {
      const list = [];
      scene.traverse((obj) => {
        if (obj.userData?.xrSelectId) list.push(obj);
      });
      selectTargets.current = list;
    };

    const castFromController = (ctrl) => {
      raycaster.camera = gl.xr.getCamera() || camera;
      TMP_MAT.identity().extractRotation(ctrl.matrixWorld);
      raycaster.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
      raycaster.ray.direction.set(0, 0, -1).applyMatrix4(TMP_MAT).normalize();
    };

    const triggerJump = () => {
      if (!rigRef.current) return;
      if (rigRef.current.position.y <= baseHeightRef.current + 0.04 && jumpVel.current <= 0.1) {
        jumpVel.current = JUMP_VELOCITY;
      }
    };

    const flashPressed = (key) => {
      pressedAction.current = key;
      if (pressTimer.current) clearTimeout(pressTimer.current);
      pressTimer.current = setTimeout(() => { pressedAction.current = null; }, 160);
    };

    const showStatus = (text, tone = 'info') => {
      setStatusMsg({ text, tone });
      if (statusTimer.current) clearTimeout(statusTimer.current);
      statusTimer.current = setTimeout(() => setStatusMsg(null), 4000);
    };

    const ensureDraft = (preferredZone = null) => {
      const ui = useUI.getState();
      const base = useNet.getState().scene?.placements || DEFAULT_PLACEMENTS;
      let draft = ui.draft;
      if (!ui.edit || !draft) {
        ui.setEdit(true, base);
        draft = useUI.getState().draft;
      }
      const zone = preferredZone || (ui.editZone && ZONES[ui.editZone]?.movable ? ui.editZone : 'CNC');
      if (useUI.getState().editZone !== zone) useUI.getState().setEditZone(zone);
      return { draft, zone };
    };

    const runAction = async ({ action, payload, key }) => {
      flashPressed(key);
      if (action === 'tab') {
        setTabletTab(payload);
        if (payload === 'editar' && !useUI.getState().editZone) {
          useUI.getState().setEditZone('CNC');
        }
        return;
      }
      if (action === 'close') {
        useUI.getState().select(null);
        return;
      }
      if (action === 'hidePanel') {
        heldCtrlRef.current = null;
        heldHandRef.current = null;
        setHeldHand(null);
        setTabletVisible(false);
        return;
      }
      if (action === 'exitVR') {
        await gl.xr.getSession()?.end();
        return;
      }
      if (action === 'togglePause') {
        const running = live.tick?.running ?? true;
        const res = await api.action('setRunning', { running: !running });
        if (!res?.ok) { showStatus(res?.error || 'Inicia sesión como gerencia para parar la fábrica', 'err'); return; }
        setTickSnap((s) => ({ ...s, running: !running, rev: s.rev + 1 }));
        showStatus(!running ? '✓ Fábrica en marcha' : 'Fábrica en pausa', !running ? 'ok' : 'info');
        return;
      }
      if (action === 'toggleAuto') {
        const autoMode = useNet.getState().state?.settings?.autoMode ?? false;
        const res = await api.action('setSetting', { key: 'autoMode', value: !autoMode });
        if (!res?.ok) { showStatus(res?.error || 'Se requiere gerencia para cambiar el modo automático', 'err'); return; }
        showStatus(!autoMode ? '✓ Modo automático activado' : 'Modo manual activado', 'ok');
        return;
      }
      if (action === 'simSpeedDown' || action === 'simSpeedUp') {
        const cur = live.tick?.speed ?? 1;
        const idx = Math.max(0, SIM_SPEEDS.indexOf(cur));
        const nextIdx = Math.max(0, Math.min(SIM_SPEEDS.length - 1, idx + (action === 'simSpeedUp' ? 1 : -1)));
        const next = SIM_SPEEDS[nextIdx];
        const res = await api.action('setSimSpeed', { speed: next });
        if (!res?.ok) { showStatus(res?.error || 'Se requiere gerencia para cambiar la velocidad', 'err'); return; }
        setTickSnap((s) => ({ ...s, speed: next, rev: s.rev + 1 }));
        showStatus(`Velocidad de simulación ×${next}`, 'ok');
        return;
      }
      if (action === 'prevRobot' || action === 'nextRobot') {
        const ids = Object.keys(live.tick?.robots || {});
        if (!ids.length) return;
        const cur = useUI.getState().selected;
        const idx = Math.max(0, ids.indexOf(cur));
        const next = ids[(idx + (action === 'nextRobot' ? 1 : ids.length - 1)) % ids.length];
        useUI.getState().select(next);
        return;
      }
      if (action === 'toggleRobotStop') {
        const ids = Object.keys(live.tick?.robots || {});
        const sel = (useUI.getState().selected && live.tick?.robots?.[useUI.getState().selected]) ? useUI.getState().selected : ids[0];
        const r = sel && live.tick?.robots?.[sel];
        if (!r) return;
        const stopped = r.status !== 'STOP';
        const res = await api.action('setRobot', { robotId: sel, stopped });
        if (!res?.ok) { showStatus(res?.error || 'Inicia sesión como gerencia para parar robots', 'err'); return; }
        setTickSnap((s) => ({ ...s, rev: s.rev + 1 }));
        showStatus(stopped ? `${sel} parado manualmente` : `✓ ${sel} arrancado`, stopped ? 'info' : 'ok');
        return;
      }
      if (action === 'toggleAllRobots') {
        const rs = Object.values(live.tick?.robots || {}).filter((r) => r.status !== 'FAULT');
        if (!rs.length) return;
        const allStopped = rs.every((r) => r.status === 'STOP');
        const res = await api.action('stopAllRobots', { stopped: !allStopped });
        if (!res?.ok) { showStatus(res?.error || 'Inicia sesión como gerencia para parar los robots', 'err'); return; }
        setTickSnap((s) => ({ ...s, rev: s.rev + 1 }));
        showStatus(!allStopped ? 'Todos los robots parados' : '✓ Todos los robots arrancados', !allStopped ? 'info' : 'ok');
        return;
      }
      if (action === 'speedDown' || action === 'speedUp') {
        const ids = Object.keys(live.tick?.robots || {});
        const sel = (useUI.getState().selected && live.tick?.robots?.[useUI.getState().selected]) ? useUI.getState().selected : ids[0];
        const r = sel && live.tick?.robots?.[sel];
        if (!r) return;
        const delta = action === 'speedUp' ? 0.1 : -0.1;
        const next = Math.max(0.5, Math.min(1.3, Math.round((r.speed + delta) * 100) / 100));
        const res = await api.action('setRobot', { robotId: sel, speed: next });
        if (!res?.ok) { showStatus(res?.error || 'Se requiere gerencia para cambiar velocidad del robot', 'err'); return; }
        showStatus(`${sel} velocidad al ${Math.round(next * 100)} %`, 'ok');
        return;
      }
      if (action === 'editSelectZone' && payload && ZONES[payload]?.movable) {
        useUI.getState().setEditZone(payload);
        return;
      }
      if (action === 'editPrevZone' || action === 'editNextZone') {
        const cur = useUI.getState().editZone || 'CNC';
        const idx = Math.max(0, MOVABLE_ZONES.indexOf(cur));
        const next = MOVABLE_ZONES[(idx + (action === 'editNextZone' ? 1 : MOVABLE_ZONES.length - 1)) % MOVABLE_ZONES.length];
        useUI.getState().setEditZone(next);
        return;
      }
      if (action === 'editMove' && payload) {
        const [dx, dz] = payload.split(',').map(Number);
        const { draft, zone } = ensureDraft();
        const cur = draft[zone];
        if (!cur) return;
        const step = editStepRef.current;
        const nx = Math.max(HALL.x0 + 3, Math.min(HALL.x1 - 3, Math.round((cur.x + dx * step) * 2) / 2));
        const nz = Math.max(HALL.z0 + 3, Math.min(HALL.z1 - 3, Math.round((cur.z + dz * step) * 2) / 2));
        useUI.getState().setDraft({ ...draft, [zone]: { ...cur, x: nx, z: nz } });
        return;
      }
      if (action === 'editRotate') {
        const { draft, zone } = ensureDraft();
        const cur = draft[zone];
        if (!cur) return;
        useUI.getState().setDraft({ ...draft, [zone]: { ...cur, rot: ((cur.rot || 0) + 1) % 4 } });
        return;
      }
      if (action === 'editToggleStep') {
        const steps = [1, 2, 5];
        const next = steps[(steps.indexOf(editStepRef.current) + 1) % steps.length];
        setEditStep(next);
        return;
      }
      if (action === 'editApply') {
        const { edit, draft } = useUI.getState();
        if (!edit || !draft) { showStatus('Mueve primero una zona con X/Z o girar 90°', 'info'); return; }
        const check = buildPlant(draft);
        if (!check.valid) { showStatus(check.errors?.[0]?.msg || 'La distribución no es válida', 'err'); return; }
        const res = await api.action('applyLayout', { placements: draft });
        if (!res?.ok) { showStatus(res?.error || 'Inicia sesión como gerencia para guardar la distribución', 'err'); return; }
        useUI.getState().setEdit(false);
        setTimeout(refreshTargets, 250);
        showStatus('✓ Distribución aplicada · planta reorganizada', 'ok');
        return;
      }
      if (action === 'editCancel') {
        useUI.getState().setEdit(false);
        showStatus('Edición cancelada', 'info');
        return;
      }
      if (action === 'editReset') {
        const res = await api.action('resetLayout', {});
        if (!res?.ok) { showStatus(res?.error || 'Inicia sesión como gerencia para restaurar la distribución', 'err'); return; }
        useUI.getState().setEdit(false);
        setTimeout(refreshTargets, 250);
        showStatus('✓ Distribución por defecto restaurada', 'ok');
        return;
      }
      if (action === 'editGotoZone' && rigRef.current) {
        const zone = useUI.getState().editZone || 'CNC';
        const pose = zoneTeleportPose(zone);
        const [rx, rz] = resolvePlayerCollisions(pose.x, pose.z, collidersRef.current, plantRef.current?.robots, live.tick?.logistics?.agvs);
        rigRef.current.position.set(rx, 0, rz);
        rigRef.current.rotation.y = pose.rotY;
        baseHeightRef.current = 0;
        jumpVel.current = 0;
        clampToHall(rigRef.current.position);
        return;
      }
      if (action === 'gotoRobot') {
        const ids = Object.keys(live.tick?.robots || {});
        const sel = useUI.getState().selected || ids[0];
        const r = sel && live.tick?.robots?.[sel];
        if (!r || !rigRef.current) return;
        const pose = zoneTeleportPose(r.cellId);
        const [rx, rz] = resolvePlayerCollisions(pose.x, pose.z, collidersRef.current, plantRef.current?.robots, live.tick?.logistics?.agvs);
        rigRef.current.position.set(rx, 0, rz);
        rigRef.current.rotation.y = pose.rotY;
        baseHeightRef.current = 0;
        jumpVel.current = 0;
        clampToHall(rigRef.current.position);
        return;
      }
      if (action === 'prevAgv' || action === 'nextAgv') {
        const list = (live.tick?.logistics?.agvs || []).map((a) => a.id);
        if (!list.length) return;
        const cur = useUI.getState().selected;
        const idx = Math.max(0, list.indexOf(cur));
        const next = list[(idx + (action === 'nextAgv' ? 1 : list.length - 1)) % list.length];
        useUI.getState().select(next);
        return;
      }
      if (action === 'gotoAgv') {
        const list = live.tick?.logistics?.agvs || [];
        const sel = useUI.getState().selected;
        const agv = list.find((a) => a.id === sel) || list[0];
        if (!agv || !rigRef.current) return;
        const [rx, rz] = resolvePlayerCollisions(agv.x, agv.z + 3.2, collidersRef.current, plantRef.current?.robots, list);
        rigRef.current.position.set(rx, 0, rz);
        rigRef.current.rotation.y = 0;
        baseHeightRef.current = 0;
        jumpVel.current = 0;
        clampToHall(rigRef.current.position);
        return;
      }
      if (action === 'tpZone' && payload && rigRef.current) {
        const pose = zoneTeleportPose(payload);
        const [rx, rz] = resolvePlayerCollisions(pose.x, pose.z, collidersRef.current, plantRef.current?.robots, live.tick?.logistics?.agvs);
        rigRef.current.position.set(rx, 0, rz);
        rigRef.current.rotation.y = pose.rotY;
        baseHeightRef.current = 0;
        jumpVel.current = 0;
        clampToHall(rigRef.current.position);
      }
    };

    const onSelect = (e) => {
      const ctrl = e.target;
      const hand = ctrl.userData.handedness;
      castFromController(ctrl);

      // 1. Si apunta a la cara frontal de un botón de la Tablet VR (y no es la mano que la sujeta)
      if (tabletRef.current && tabletVisibleRef.current && heldCtrlRef.current !== ctrl) {
        const tabHits = raycaster.intersectObjects(tabletRef.current.children, true);
        const btnInfo = findFrontTabletButton(tabHits);
        if (btnInfo) {
          runAction(btnInfo);
          return;
        }
      }

      // 2. Si apunta a CUALQUIER madera de la planta con CUALQUIER controlador: mostrar % de humedad
      if (heldCtrlRef.current !== ctrl && woodProbeRef.current) {
        const woodHit = woodProbeRef.current.raycastWood(raycaster);
        if (woodHit) {
          woodProbeRef.current.pinTarget(woodHit, ctrl.userData.inputSource);
          return;
        }
      }

      // 3. Gatillo del mando DERECHO (sin apuntar a botón ni madera): SALTO
      if (hand === 'right') {
        triggerJump();
        return;
      }

      // 3. Gatillo del mando IZQUIERDO (o controlador único): seleccionar robots / AGVs
      if (!selectTargets.current.length) refreshTargets();
      const hits = raycaster.intersectObjects(selectTargets.current, true);
      const targetHit = hits.find((h) => findXrSelectId(h.object));
      if (targetHit) {
        const hitId = findXrSelectId(targetHit.object);
        useUI.getState().select(hitId);
        setTabletTab(hitId.startsWith('AGV') || hitId.startsWith('CAR') ? 'flota' : 'robots');
        if (!tabletVisibleRef.current) {
          setTabletVisible(true);
          pendingPlaceInFront.current = true;
        }
        return;
      }

      useUI.getState().select(null);
    };

    const onSqueezeStart = (e) => {
      const ctrl = e.target;
      const hand = ctrl.userData.handedness === 'left' ? 'left' : 'right';
      // Agarrar la tablet con esta mano (si estaba oculta, la saca inmediatamente)
      setTabletVisible(true);
      pendingPlaceInFront.current = false;
      heldCtrlRef.current = ctrl;
      heldHandRef.current = hand;
      setHeldHand(hand);
    };

    const onSqueezeEnd = (e) => {
      const ctrl = e.target;
      // Al soltar el grip, la tablet se queda flotando exactamente donde la dejaste
      if (heldCtrlRef.current === ctrl) {
        heldCtrlRef.current = null;
        heldHandRef.current = null;
        setHeldHand(null);
      }
    };

    controllers.forEach((ctrl) => {
      ctrl.addEventListener('selectstart', onSelect);
      ctrl.addEventListener('squeezestart', onSqueezeStart);
      ctrl.addEventListener('squeezeend', onSqueezeEnd);
    });

    const onSessionStart = () => {
      savedPose.current = {
        pos: camera.position.clone(),
        rot: camera.rotation.clone(),
        target: controls.current ? controls.current.target.clone() : new THREE.Vector3(),
        near: camera.near,
      };
      if (controls.current) controls.current.enabled = false;
      camera.near = 0.05;
      camera.updateProjectionMatrix();
      try {
        gl.xr.getSession()?.updateRenderState?.({ depthNear: 0.05, depthFar: camera.far });
      } catch {
        // Algunos visores gestionan depthNear desde camera.near automáticamente
      }
      camera.position.set(0, 0, 0);
      camera.rotation.set(0, 0, 0);

      // Posición inicial en el pasillo central mirando hacia la línea de producción
      rig.position.set(0, 0, 5.5);
      rig.rotation.set(0, 0, 0);
      jumpVel.current = 0;
      heldCtrlRef.current = null;
      heldHandRef.current = null;
      pendingPlaceInFront.current = false;
      setHeldHand(null);
      rig.add(camera);

      refreshTargets();
      setTabletVisible(true);
      setTabletTab('planta');
      useUI.getState().setFocus(null);
      useUI.getState().setXrPresenting(true);

      // Posición inicial de la tablet delante-izquierda del usuario
      if (tabletRef.current) {
        tabletRef.current.position.set(-0.38, 1.24, -0.78);
        tabletRef.current.rotation.set(-0.16, 0.34, 0);
      }
    };

    const onSessionEnd = () => {
      scene.add(camera);
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      jumpVel.current = 0;
      baseHeightRef.current = 0;
      heldCtrlRef.current = null;
      heldHandRef.current = null;
      pendingPlaceInFront.current = false;
      setHeldHand(null);
      if (savedPose.current) {
        camera.near = savedPose.current.near || 0.1;
        camera.updateProjectionMatrix();
        camera.position.copy(savedPose.current.pos);
        camera.rotation.copy(savedPose.current.rot);
        if (controls.current) {
          controls.current.target.copy(savedPose.current.target);
          controls.current.enabled = true;
          controls.current.update();
        }
      }
      if (reticleRef.current) reticleRef.current.visible = false;
      if (cursorRef.current) cursorRef.current.visible = false;
      useUI.getState().setXrPresenting(false);
    };

    gl.xr.addEventListener('sessionstart', onSessionStart);
    gl.xr.addEventListener('sessionend', onSessionEnd);

    return () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
      if (statusTimer.current) clearTimeout(statusTimer.current);
      gl.xr.removeEventListener('sessionstart', onSessionStart);
      gl.xr.removeEventListener('sessionend', onSessionEnd);
      controllers.forEach((ctrl) => {
        ctrl.removeEventListener('selectstart', onSelect);
        ctrl.removeEventListener('squeezestart', onSqueezeStart);
        ctrl.removeEventListener('squeezeend', onSqueezeEnd);
        const laser = ctrl.getObjectByName('xr-laser');
        if (laser) {
          laser.geometry?.dispose();
          laser.material?.dispose();
          ctrl.remove(laser);
        }
        rig.remove(ctrl);
      });
      grips.forEach((g) => rig.remove(g));
      useUI.getState().setEnterVR(null);
    };
  }, [api, camera, controls, gl, raycaster, scene]);

  useFrame((_, rawDt) => {
    const session = gl.xr.getSession();
    const rig = rigRef.current;
    if (!session || !rig) return;
    const dt = Math.min(rawDt, 0.08);

    const xrCam = gl.xr.getCamera();

    // Si se solicitó mostrar la tablet delante del usuario, posicionarla dentro del loop XR
    if (pendingPlaceInFront.current && tabletRef.current && tabletVisibleRef.current && !heldCtrlRef.current) {
      pendingPlaceInFront.current = false;
      placeTabletInFront();
    }

    // Sincronizar estado de running/speed para las etiquetas de botones de la tablet
    const tk = live.tick;
    if (tk && (tk.running !== tickSnap.running || tk.speed !== tickSnap.speed)) {
      setTickSnap({ running: tk.running, speed: tk.speed });
    }

    // Dirección horizontal de la mirada REAL del usuario en mundo (combina cabeza + giro del rig).
    // Usamos `camera` (hija de `rig`) y NO `xrCam` (que ignora `rig.rotation.y` al recomponer matrixWorld).
    rig.updateMatrixWorld(true);
    camera.getWorldQuaternion(TMP_QUAT);
    TMP_FWD.set(0, 0, -1).applyQuaternion(TMP_QUAT);
    TMP_FWD.y = 0;
    if (TMP_FWD.lengthSq() > 1e-5) TMP_FWD.normalize();
    else TMP_FWD.set(0, 0, -1).applyQuaternion(rig.quaternion);
    TMP_RIGHT.crossVectors(TMP_FWD, UP).normalize();

    const moveSpeed = 6.6 * dt;

    for (const src of session.inputSources) {
      const gp = src.gamepad;
      if (!gp) continue;
      const [axX, axY] = readStickAxes(gp);
      const btns = gp.buttons || [];
      const btnA = btns[4]?.pressed; // A (der) o X (izq)
      const btnB = btns[5]?.pressed; // B (der) o Y (izq)

      if (src.handedness === 'right') {
        // MANDO DERECHO · Joystick: caminar adelante/atrás Y desplazarse a los lados (deadzone por eje)
        const mx = Math.abs(axX) > 0.14 ? axX : 0;
        const my = Math.abs(axY) > 0.14 ? axY : 0;
        if (mx !== 0 || my !== 0) {
          const mag = Math.hypot(mx, my);
          const scale = mag > 1 ? 1 / mag : 1;
          rig.position.addScaledVector(TMP_RIGHT, mx * scale * moveSpeed);
          rig.position.addScaledVector(TMP_FWD, -my * scale * moveSpeed);
          clampToHall(rig.position);
        }
        // Botón A (derecho): salto alternativo
        if (btnA && !btnLock.current.a) {
          if (rig.position.y <= baseHeightRef.current + 0.04 && jumpVel.current <= 0.1) jumpVel.current = JUMP_VELOCITY;
          btnLock.current.a = true;
        } else if (!btnA) {
          btnLock.current.a = false;
        }
        // Botón B (derecho): mostrar / ocultar menú de instrucciones de movimiento
        if (btnB && !btnLock.current.b) {
          setControlsHudVisible(!controlsHudVisibleRef.current);
          btnLock.current.b = true;
        } else if (!btnB) {
          btnLock.current.b = false;
        }
      } else if (src.handedness === 'left') {
        // MANDO IZQUIERDO · Joystick Y: solo subir o bajar altura de la cámara (eje X sin función)
        if (Math.abs(axY) > 0.18) {
          const elevSpeed = 3.8 * dt;
          baseHeightRef.current = Math.max(0, Math.min(HALL.h - 1.8, baseHeightRef.current - axY * elevSpeed));
          rig.position.y = baseHeightRef.current;
          jumpVel.current = 0;
        }
        // Clic en el joystick izquierdo: volver al nivel del suelo
        if (btns[3]?.pressed) {
          baseHeightRef.current = 0;
          rig.position.y = 0;
          jumpVel.current = 0;
        }
        // Botón X (izquierdo): teletransporte a la retícula del suelo
        if (btnA && !btnLock.current.x) {
          const rp = reticlePosRef.current;
          if (rp) {
            rig.position.x = rp[0];
            rig.position.z = rp[2];
            baseHeightRef.current = 0;
            rig.position.y = 0;
            jumpVel.current = 0;
            clampToHall(rig.position);
          }
          btnLock.current.x = true;
        } else if (!btnA) {
          btnLock.current.x = false;
        }
        // Botón Y (izquierdo): mostrar / guardar Tablet VR
        if (btnB && !btnLock.current.y) {
          const next = !tabletVisibleRef.current;
          setTabletVisible(next);
          if (next) pendingPlaceInFront.current = true;
          else { heldCtrlRef.current = null; heldHandRef.current = null; setHeldHand(null); }
          btnLock.current.y = true;
        } else if (!btnB) {
          btnLock.current.y = false;
        }
      } else {
        // Controlador único sin lateralidad: movimiento 4 direcciones
        if (Math.abs(axX) > 0.14 || Math.abs(axY) > 0.14) {
          rig.position.addScaledVector(TMP_RIGHT, axX * moveSpeed);
          rig.position.addScaledVector(TMP_FWD, -axY * moveSpeed);
          clampToHall(rig.position);
        }
      }
    }

    // Física vertical de salto con gravedad respecto a la altura base y tope de techo
    const floorY = baseHeightRef.current;
    if (jumpVel.current !== 0 || rig.position.y > floorY) {
      rig.position.y += jumpVel.current * dt;
      jumpVel.current -= GRAVITY * dt;
      if (rig.position.y > HALL.h - 1.8) {
        rig.position.y = HALL.h - 1.8;
        if (jumpVel.current > 0) jumpVel.current = 0;
      }
      if (rig.position.y <= floorY) {
        rig.position.y = floorY;
        jumpVel.current = 0;
      }
    }

    // Colisiones (hitboxes) del jugador contra paredes, cepilladora, celdas de seguridad de robots,
    // cinta, resto de máquinas y AGVs. IMPORTANTE: usamos `camera` (hija de `rig`) y NO `xrCam`
    // (ArrayCamera que Three.js solo actualiza al renderizar) para que el bloqueo sea inmediato en el mismo frame.
    rig.updateMatrixWorld(true);
    camera.getWorldPosition(TMP_V1);
    const [resX, resZ] = resolvePlayerCollisions(
      TMP_V1.x,
      TMP_V1.z,
      collidersRef.current,
      plantRef.current?.robots,
      live.tick?.logistics?.agvs,
    );
    const corrX = resX - TMP_V1.x;
    const corrZ = resZ - TMP_V1.z;
    if (Math.abs(corrX) > 1e-4 || Math.abs(corrZ) > 1e-4) {
      rig.position.x += corrX;
      rig.position.z += corrZ;
      clampToHall(rig.position);
      rig.updateMatrixWorld(true);
    }

    // Si la Tablet VR está siendo agarrada con el grip, seguir la mano en coordenadas locales del rig
    if (heldCtrlRef.current && tabletRef.current && tabletVisibleRef.current) {
      const ctrl = heldCtrlRef.current;
      rig.updateMatrixWorld(true);
      ctrl.updateMatrixWorld(true);
      TMP_INV.copy(rig.matrixWorld).invert();
      TMP_MAT2.multiplyMatrices(TMP_INV, ctrl.matrixWorld);
      TMP_MAT2.decompose(TMP_V1, TMP_QUAT2, TMP_V3);

      // Aplicar offset ergonómico respecto a la mano
      TMP_V2.copy(HAND_OFFSET_POS).applyQuaternion(TMP_QUAT2).add(TMP_V1);
      TMP_QUAT2.multiply(HAND_OFFSET_QUAT);

      tabletRef.current.position.lerp(TMP_V2, 0.45);
      tabletRef.current.quaternion.slerp(TMP_QUAT2, 0.45);
    }

    // Rayos láser, hover sobre botones de la tablet y retícula de teletransporte
    raycaster.camera = xrCam;
    let nextHovered = null;
    let cursorHitWorld = null;
    let reticlePos = null;

    for (const idx of [0, 1]) {
      const ctrl = controllersRef.current[idx];
      if (!ctrl) continue;
      const laser = ctrl.getObjectByName('xr-laser');
      if (!laser) continue;

      const hand = ctrl.userData.handedness;
      // Ocultar el rayo de la mano que está sujetando la tablet para no estorbar
      if (heldCtrlRef.current === ctrl) {
        laser.visible = false;
        continue;
      }
      laser.visible = true;

      TMP_MAT.identity().extractRotation(ctrl.matrixWorld);
      raycaster.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
      raycaster.ray.direction.set(0, 0, -1).applyMatrix4(TMP_MAT).normalize();

      let hitSomething = false;
      if (tabletRef.current && tabletVisibleRef.current) {
        const tHits = raycaster.intersectObjects(tabletRef.current.children, true);
        if (tHits.length) {
          const hit = tHits[0];
          const btnInfo = findFrontTabletButton(tHits);
          laser.scale.z = Math.max(0.05, hit.distance);
          laser.material.color.setHex(btnInfo ? 0x3ddc84 : 0x38bdf8);
          cursorHitWorld = hit.point;
          if (btnInfo) nextHovered = btnInfo.key;
          hitSomething = true;
        }
      }

      if (!hitSomething && woodProbeRef.current) {
        const woodHit = woodProbeRef.current.raycastWood(raycaster);
        if (woodHit) {
          laser.scale.z = Math.max(0.25, woodHit.distance);
          laser.material.color.setHex(0x38bdf8);
          hitSomething = true;
        }
      }

      if (!hitSomething && selectTargets.current.length) {
        const hits = raycaster.intersectObjects(selectTargets.current, true);
        const target = hits.find((h) => findXrSelectId(h.object));
        if (target) {
          laser.scale.z = Math.max(0.25, target.distance);
          laser.material.color.setHex(0x3ddc84);
          hitSomething = true;
        }
      }

      if (!hitSomething) {
        laser.scale.z = 8;
        laser.material.color.setHex(0x60a5fa);
        if (hand === 'left' || !reticlePos) {
          const floorHit = raycaster.ray.intersectPlane(FLOOR_PLANE, TMP_V2);
          if (
            floorHit &&
            floorHit.distanceTo(rig.position) <= 55 &&
            !isBlockedPoint(floorHit.x, floorHit.z, collidersRef.current)
          ) {
            reticlePos = [floorHit.x, 0.04, floorHit.z];
          }
        }
      }
    }

    hoveredAction.current = nextHovered;
    reticlePosRef.current = reticlePos;

    if (cursorRef.current) {
      if (cursorHitWorld) {
        cursorRef.current.position.copy(cursorHitWorld);
        cursorRef.current.visible = true;
      } else {
        cursorRef.current.visible = false;
      }
    }

    if (reticleRef.current) {
      if (reticlePos) {
        reticleRef.current.position.set(reticlePos[0], reticlePos[1], reticlePos[2]);
        reticleRef.current.visible = true;
      } else {
        reticleRef.current.visible = false;
      }
    }
  });

  return (
    <>
      <group ref={rigRef}>
        <VRTablet
          tabletRef={tabletRef}
          visible={xrPresenting && tabletVisible}
          tab={tabletTab}
          heldHand={heldHand}
          hoveredAction={hoveredAction}
          pressedAction={pressedAction}
          tickSnap={tickSnap}
          editStep={editStep}
          statusMsg={statusMsg}
          plant={plant}
        />
      </group>
      {/* Ventanita de instrucciones de movimiento (se activa/oculta con el botón B del mando derecho) */}
      <VRControlsHud visible={controlsHudVisible} />
      <XRQuality />
      <WoodProbe rigRef={rigRef} probeApiRef={woodProbeRef} />
      {/* Punto luminoso de precisión sobre la tablet al apuntar */}
      <mesh ref={cursorRef} visible={false} frustumCulled={false}>
        <sphereGeometry args={[0.006, 12, 12]} />
        <meshBasicMaterial color="#3ddc84" toneMapped={false} />
      </mesh>
      {/* Retícula de teletransporte en el suelo (botón X mando izquierdo) */}
      <group ref={reticleRef} visible={false}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.34, 0.44, 36]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.9} toneMapped={false} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
          <circleGeometry args={[0.14, 24]} />
          <meshBasicMaterial color="#3ddc84" transparent opacity={0.55} toneMapped={false} />
        </mesh>
      </group>
    </>
  );
}
