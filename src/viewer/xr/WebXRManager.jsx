// ─────────────────────────────────────────────────────────────────────────────
// Soporte WebXR (Meta Quest 3): movimiento por la planta, teletransporte,
// rayos de controladores, selección de robots/AGV y panel flotante 3D en VR.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js';
import { HALL } from '../../../shared/config.js';
import { T_ALARM } from '../../../shared/sim/twin.js';
import { ZONES } from '../../../shared/zones.js';
import { live, useNet } from '../../net/client.js';
import { useUI } from '../ui.js';

const FLOOR_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const TMP_V1 = new THREE.Vector3();
const TMP_V2 = new THREE.Vector3();
const TMP_FWD = new THREE.Vector3();
const TMP_RIGHT = new THREE.Vector3();
const TMP_QUAT = new THREE.Quaternion();
const TMP_MAT = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

function findXrSelectId(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.xrSelectId) return cur.userData.xrSelectId;
    cur = cur.parent;
  }
  return null;
}

function findXrAction(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.xrAction) return cur.userData.xrAction;
    cur = cur.parent;
  }
  return null;
}

function clampToHall(pos) {
  pos.x = Math.max(HALL.x0 + 1.2, Math.min(HALL.x1 - 1.2, pos.x));
  pos.z = Math.max(HALL.z0 + 1.2, Math.min(HALL.z1 - 1.2, pos.z));
  pos.y = Math.max(0, Math.min(14, pos.y));
}

function createLaserLine() {
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
  ]);
  const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 });
  const line = new THREE.Line(geo, mat);
  line.name = 'xr-laser';
  line.scale.z = 8;
  return line;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function drawButton(ctx, x, y, w, h, label, bg, fg = '#f8fafc') {
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2);
}

/** Panel flotante interactivo dentro de la sesión VR. */
function VRHudPanel({ api, panelRef }) {
  const xrPresenting = useUI((s) => s.xrPresenting);
  const selected = useUI((s) => s.selected);
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 720;
    return c;
  }, []);
  const texture = useMemo(() => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [canvas]);
  const lastDraw = useRef(0);

  useEffect(() => () => texture.dispose(), [texture]);

  useFrame(({ clock }) => {
    if (!xrPresenting) return;
    const now = clock.elapsedTime;
    if (now - lastDraw.current < 0.2) return;
    lastDraw.current = now;

    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Fondo
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    roundRect(ctx, 8, 8, W - 16, H - 16, 28);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 4;
    ctx.stroke();

    const tk = live.tick;
    const st = useNet.getState().state;
    const user = useNet.getState().user;
    const sel = useUI.getState().selected;
    const robot = sel && tk?.robots?.[sel];
    const agv = sel?.startsWith('AGV') && tk?.logistics?.agvs?.find((a) => a.id === sel);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    if (robot) {
      const statusMap = { RUN: ['#22c55e', 'EN MARCHA'], MAINT: ['#38bdf8', 'MANTENIMIENTO'], FAULT: ['#ef4444', 'AVERÍA'] };
      const [col, stTxt] = statusMap[robot.status] || ['#94a3b8', robot.status];

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 46px system-ui, sans-serif';
      ctx.fillText(sel, 44, 38);

      ctx.fillStyle = col;
      roundRect(ctx, 44, 98, 250, 42, 12);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(stTxt, 169, 119);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#94a3b8';
      ctx.font = '26px system-ui, sans-serif';
      ctx.fillText(`${ZONES[robot.cellId]?.name || robot.cellId}${robot.reason ? ` · ${robot.reason}` : ''}`, 316, 104);

      const metrics = [
        ['Temperatura', `${robot.temp.toFixed(1)} °C`, robot.temp >= T_ALARM ? '#ef4444' : robot.temp >= T_ALARM - 10 ? '#f59e0b' : '#f8fafc'],
        ['Desgaste', `${Math.round(robot.wear * 100)} %`, robot.wear >= 0.85 ? '#ef4444' : '#f8fafc'],
        ['Vida útil (RUL)', robot.rul > 9999 ? '> 9999 h' : `${robot.rul} h`, '#f8fafc'],
        ['Velocidad', `${Math.round(robot.speed * 100)} %`, '#38bdf8'],
        ['Corriente', `${robot.current.toFixed(1)} A`, '#f8fafc'],
        ['Ciclos', `${robot.cycles}`, '#f8fafc'],
      ];
      metrics.forEach(([k, v, vc], i) => {
        const colX = 44 + (i % 2) * 476;
        const rowY = 175 + Math.floor(i / 2) * 112;
        ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
        roundRect(ctx, colX, rowY, 456, 94, 16);
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '22px system-ui, sans-serif';
        ctx.fillText(k, colX + 22, rowY + 16);
        ctx.fillStyle = vc;
        ctx.font = 'bold 34px system-ui, sans-serif';
        ctx.fillText(v, colX + 22, rowY + 46);
      });

      if (user?.role !== 'gerente') {
        ctx.fillStyle = '#fbbf24';
        ctx.font = '22px system-ui, sans-serif';
        ctx.fillText('Inicia sesión como gerencia para cambiar velocidad.', 44, 526);
      }

      drawButton(ctx, 44, 575, 220, 92, '-10% Vel', user?.role === 'gerente' ? '#1e40af' : '#334155');
      drawButton(ctx, 284, 575, 220, 92, '+10% Vel', user?.role === 'gerente' ? '#1e40af' : '#334155');
      drawButton(ctx, 524, 575, 220, 92, 'Cerrar', '#475569');
      drawButton(ctx, 764, 575, 216, 92, 'Salir VR', '#991b1b');
    } else if (agv) {
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 46px system-ui, sans-serif';
      ctx.fillText(`${agv.id} (${agv.type === 'fork' ? 'Carretilla' : 'Elevación'})`, 44, 38);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '26px system-ui, sans-serif';
      ctx.fillText(agv.label || '', 44, 98);

      const metrics = [
        ['Estado', agv.state || '—'],
        ['Misión', agv.mission || '—'],
        ['Batería', `${Math.round(agv.battery)} %`],
        ['Recorrido', `${(agv.travel / 1000).toFixed(1)} km`],
      ];
      metrics.forEach(([k, v], i) => {
        const colX = 44 + (i % 2) * 476;
        const rowY = 165 + Math.floor(i / 2) * 124;
        ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
        roundRect(ctx, colX, rowY, 456, 104, 16);
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '22px system-ui, sans-serif';
        ctx.fillText(k, colX + 22, rowY + 18);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 30px system-ui, sans-serif';
        ctx.fillText(String(v).slice(0, 26), colX + 22, rowY + 52);
      });

      drawButton(ctx, 44, 575, 456, 92, 'Cerrar', '#475569');
      drawButton(ctx, 524, 575, 456, 92, 'Salir VR', '#991b1b');
    } else {
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 36px system-ui, sans-serif';
      ctx.fillText('GEMELO DIGITAL · META QUEST 3', 44, 38);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '24px system-ui, sans-serif';
      ctx.fillText('Gatillo: seleccionar robot/AGV · Grip: teletransporte', 44, 94);
      ctx.fillText('Stick izq.: caminar · Stick der.: girar / altura', 44, 130);

      const running = tk?.running ?? true;
      const autoMode = st?.settings?.autoMode ?? false;
      const speed = tk?.speed ?? 1;
      const unplanned = st?.kpi?.unplanned ?? 0;

      const cards = [
        ['Simulación', running ? 'EN MARCHA' : 'PAUSADA', running ? '#22c55e' : '#f59e0b'],
        ['Velocidad', `x${speed}`, '#f8fafc'],
        ['Modo automático', autoMode ? 'ACTIVO' : 'MANUAL', autoMode ? '#22c55e' : '#94a3b8'],
        ['Paradas imprev.', `${unplanned}`, unplanned > 0 ? '#f59e0b' : '#22c55e'],
      ];
      cards.forEach(([k, v, vc], i) => {
        const colX = 44 + (i % 2) * 476;
        const rowY = 195 + Math.floor(i / 2) * 130;
        ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
        roundRect(ctx, colX, rowY, 456, 108, 16);
        ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '22px system-ui, sans-serif';
        ctx.fillText(k, colX + 22, rowY + 18);
        ctx.fillStyle = vc;
        ctx.font = 'bold 36px system-ui, sans-serif';
        ctx.fillText(v, colX + 22, rowY + 52);
      });

      drawButton(ctx, 44, 575, 300, 92, running ? 'Pausar' : 'Reanudar', '#0284c7');
      drawButton(ctx, 362, 575, 300, 92, autoMode ? 'Auto: ON' : 'Auto: OFF', autoMode ? '#15803d' : '#475569');
      drawButton(ctx, 680, 575, 300, 92, 'Salir VR', '#991b1b');
    }

    texture.needsUpdate = true;
  });

  if (!xrPresenting) return null;

  // Ancho 1.28 m x Alto 0.90 m (misma proporción 1024x720)
  const PW = 1.28;
  const PH = 0.90;
  const toPlaneX = (cx, cw) => ((cx + cw / 2) / 1024 - 0.5) * PW;
  const toPlaneY = (cy, ch) => (0.5 - (cy + ch / 2) / 720) * PH;
  const toPlaneW = (cw) => (cw / 1024) * PW;
  const toPlaneH = (ch) => (ch / 720) * PH;

  const isRobot = selected && live.tick?.robots?.[selected];
  const isAgv = selected?.startsWith('AGV');

  const buttons = isRobot
    ? [
        { x: 44, y: 575, w: 220, h: 92, action: 'speedDown' },
        { x: 284, y: 575, w: 220, h: 92, action: 'speedUp' },
        { x: 524, y: 575, w: 220, h: 92, action: 'close' },
        { x: 764, y: 575, w: 216, h: 92, action: 'exitVR' },
      ]
    : isAgv
      ? [
          { x: 44, y: 575, w: 456, h: 92, action: 'close' },
          { x: 524, y: 575, w: 456, h: 92, action: 'exitVR' },
        ]
      : [
          { x: 44, y: 575, w: 300, h: 92, action: 'togglePause' },
          { x: 362, y: 575, w: 300, h: 92, action: 'toggleAuto' },
          { x: 680, y: 575, w: 300, h: 92, action: 'exitVR' },
        ];

  return (
    <group ref={panelRef} position={[-0.95, 1.32, -1.65]} rotation={[0, 0.36, 0]}>
      <mesh>
        <planeGeometry args={[PW, PH]} />
        <meshBasicMaterial map={texture} transparent />
      </mesh>
      {buttons.map((b) => (
        <mesh
          key={b.action}
          position={[toPlaneX(b.x, b.w), toPlaneY(b.y, b.h), 0.015]}
          userData={{ xrAction: b.action, api }}
        >
          <planeGeometry args={[toPlaneW(b.w), toPlaneH(b.h)]} />
          <meshBasicMaterial transparent opacity={0} />
        </mesh>
      ))}
    </group>
  );
}

/** Puente WebXR dentro del <Canvas> de React Three Fiber. */
export function XRSessionBridge({ api, controls }) {
  const { gl, scene, camera } = useThree();
  const rigRef = useRef(null);
  const panelRef = useRef(null);
  const reticleRef = useRef(null);
  const savedPose = useRef(null);
  const snapLock = useRef(false);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);

  useEffect(() => {
    gl.xr.enabled = true;
    gl.xr.setReferenceSpaceType('local-floor');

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
    const controllers = [0, 1].map((idx) => {
      const ctrl = gl.xr.getController(idx);
      ctrl.add(createLaserLine());
      rig.add(ctrl);

      const grip = gl.xr.getControllerGrip(idx);
      try {
        grip.add(factory.createControllerModel(grip));
      } catch {
        // Sin modelo remoto: se muestra solo el rayo
      }
      rig.add(grip);
      return ctrl;
    });

    const castFromController = (ctrl) => {
      TMP_MAT.identity().extractRotation(ctrl.matrixWorld);
      raycaster.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
      raycaster.ray.direction.set(0, 0, -1).applyMatrix4(TMP_MAT).normalize();
    };

    const runAction = async (action) => {
      if (action === 'close') { useUI.getState().select(null); return; }
      if (action === 'exitVR') { await gl.xr.getSession()?.end(); return; }
      if (action === 'togglePause') {
        const running = live.tick?.running ?? true;
        await api.action('setRunning', { running: !running });
        return;
      }
      if (action === 'toggleAuto') {
        const autoMode = useNet.getState().state?.settings?.autoMode ?? false;
        await api.action('setSetting', { key: 'autoMode', value: !autoMode });
        return;
      }
      if (action === 'speedDown' || action === 'speedUp') {
        const sel = useUI.getState().selected;
        const r = sel && live.tick?.robots?.[sel];
        if (!r) return;
        const delta = action === 'speedUp' ? 0.1 : -0.1;
        const next = Math.max(0.5, Math.min(1.3, Math.round((r.speed + delta) * 100) / 100));
        await api.action('setRobot', { robotId: sel, speed: next });
      }
    };

    const onSelect = (e) => {
      const ctrl = e.target;
      castFromController(ctrl);

      // 1. Botones del panel flotante 3D en VR
      if (panelRef.current) {
        const panelHits = raycaster.intersectObjects(panelRef.current.children, true);
        const btnHit = panelHits.find((h) => findXrAction(h.object));
        if (btnHit) {
          runAction(findXrAction(btnHit.object));
          return;
        }
      }

      // 2. Robots o AGVs de la planta
      const hits = raycaster.intersectObjects(scene.children, true);
      const targetHit = hits.find((h) => findXrSelectId(h.object));
      if (targetHit) {
        useUI.getState().select(findXrSelectId(targetHit.object));
        return;
      }

      // 3. Espacio vacío: deseleccionar
      useUI.getState().select(null);
    };

    const onSqueeze = (e) => {
      const ctrl = e.target;
      castFromController(ctrl);
      const hit = raycaster.ray.intersectPlane(FLOOR_PLANE, TMP_V1);
      if (!hit) return;
      const dist = hit.distanceTo(rig.position);
      if (dist > 55) return;
      rig.position.x = hit.x;
      rig.position.z = hit.z;
      clampToHall(rig.position);
    };

    controllers.forEach((ctrl) => {
      ctrl.addEventListener('selectstart', onSelect);
      ctrl.addEventListener('squeezestart', onSqueeze);
    });

    const onSessionStart = () => {
      savedPose.current = {
        pos: camera.position.clone(),
        target: controls.current ? controls.current.target.clone() : new THREE.Vector3(),
      };
      if (controls.current) controls.current.enabled = false;
      rig.position.set(0, 0, 14);
      rig.rotation.set(0, 0, 0);
      rig.add(camera);
      useUI.getState().setFocus(null);
      useUI.getState().setXrPresenting(true);
    };

    const onSessionEnd = () => {
      scene.add(camera);
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      if (savedPose.current) {
        camera.position.copy(savedPose.current.pos);
        if (controls.current) {
          controls.current.target.copy(savedPose.current.target);
          controls.current.enabled = true;
          controls.current.update();
        }
      }
      if (reticleRef.current) reticleRef.current.visible = false;
      useUI.getState().setXrPresenting(false);
    };

    gl.xr.addEventListener('sessionstart', onSessionStart);
    gl.xr.addEventListener('sessionend', onSessionEnd);

    return () => {
      gl.xr.removeEventListener('sessionstart', onSessionStart);
      gl.xr.removeEventListener('sessionend', onSessionEnd);
      controllers.forEach((ctrl) => {
        ctrl.removeEventListener('selectstart', onSelect);
        ctrl.removeEventListener('squeezestart', onSqueeze);
        rig.remove(ctrl);
      });
      useUI.getState().setEnterVR(null);
    };
  }, [api, camera, controls, gl, raycaster, scene]);

  useFrame((_, dt) => {
    const session = gl.xr.getSession();
    const rig = rigRef.current;
    if (!session || !rig) return;

    // Locomoción con los joysticks de Meta Quest 3
    const xrCam = gl.xr.getCamera();
    xrCam.getWorldQuaternion(TMP_QUAT);
    TMP_FWD.set(0, 0, -1).applyQuaternion(TMP_QUAT);
    TMP_FWD.y = 0;
    if (TMP_FWD.lengthSq() > 1e-5) TMP_FWD.normalize();
    TMP_RIGHT.crossVectors(TMP_FWD, UP).normalize();

    for (const src of session.inputSources) {
      const gp = src.gamepad;
      if (!gp || gp.axes.length < 4) continue;
      const axX = gp.axes[2] || 0;
      const axY = gp.axes[3] || 0;

      if (src.handedness === 'left') {
        if (Math.abs(axX) > 0.15 || Math.abs(axY) > 0.15) {
          const speed = 6.5 * dt;
          rig.position.addScaledVector(TMP_RIGHT, axX * speed);
          rig.position.addScaledVector(TMP_FWD, -axY * speed);
          clampToHall(rig.position);
        }
      } else if (src.handedness === 'right') {
        // Giro discreto (snap turn 30°) para mayor comodidad en VR
        if (Math.abs(axX) > 0.65 && !snapLock.current) {
          rig.rotation.y -= Math.sign(axX) * (Math.PI / 6);
          snapLock.current = true;
        } else if (Math.abs(axX) < 0.25) {
          snapLock.current = false;
        }
        // Elevación suave con el eje Y del stick derecho
        if (Math.abs(axY) > 0.2) {
          rig.position.y -= axY * 4.0 * dt;
          clampToHall(rig.position);
        }
      }
    }

    // Retícula de teletransporte y feedback visual del rayo
    let showReticle = false;
    for (const idx of [0, 1]) {
      const ctrl = gl.xr.getController(idx);
      const laser = ctrl.getObjectByName('xr-laser');
      if (!laser) continue;

      TMP_MAT.identity().extractRotation(ctrl.matrixWorld);
      raycaster.ray.origin.setFromMatrixPosition(ctrl.matrixWorld);
      raycaster.ray.direction.set(0, 0, -1).applyMatrix4(TMP_MAT).normalize();

      let hitRobotOrBtn = false;
      if (panelRef.current) {
        const pHits = raycaster.intersectObjects(panelRef.current.children, true);
        const btn = pHits.find((h) => findXrAction(h.object));
        if (btn) {
          laser.scale.z = Math.max(0.2, btn.distance);
          laser.material.color.setHex(0x3ddc84);
          hitRobotOrBtn = true;
        }
      }
      if (!hitRobotOrBtn) {
        const hits = raycaster.intersectObjects(scene.children, true);
        const target = hits.find((h) => findXrSelectId(h.object));
        if (target) {
          laser.scale.z = Math.max(0.3, target.distance);
          laser.material.color.setHex(0x3ddc84);
          hitRobotOrBtn = true;
        }
      }
      if (!hitRobotOrBtn) {
        laser.scale.z = 8;
        laser.material.color.setHex(0x38bdf8);
        const floorHit = raycaster.ray.intersectPlane(FLOOR_PLANE, TMP_V2);
        if (
          idx === 1 &&
          floorHit &&
          floorHit.distanceTo(rig.position) <= 55 &&
          floorHit.x >= HALL.x0 + 1 &&
          floorHit.x <= HALL.x1 - 1 &&
          floorHit.z >= HALL.z0 + 1 &&
          floorHit.z <= HALL.z1 - 1 &&
          reticleRef.current
        ) {
          reticleRef.current.position.set(floorHit.x, 0.04, floorHit.z);
          showReticle = true;
        }
      }
    }
    if (reticleRef.current) reticleRef.current.visible = showReticle;
  });

  return (
    <>
      <group ref={rigRef}>
        <VRHudPanel api={api} panelRef={panelRef} />
      </group>
      <mesh ref={reticleRef} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.32, 0.45, 32]} />
        <meshBasicMaterial color="#3ddc84" transparent opacity={0.85} />
      </mesh>
    </>
  );
}
