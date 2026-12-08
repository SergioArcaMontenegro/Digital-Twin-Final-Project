// ─────────────────────────────────────────────────────────────────────────────
// Tablet 3D interactiva agarrable para WebXR (Meta Quest 3).
// Pantalla 2K con mipmaps, alto contraste, pestaña de Flota AGV en directo,
// estado visual de la línea y botones físicos 3D opacos sin z-fighting.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { fmtClock, fmtEur, LINE_STATIONS, SHIFTS, SIM_SPEEDS } from '../../../shared/config.js';
import { T_ALARM } from '../../../shared/sim/twin.js';
import { DEFAULT_PLACEMENTS, ZONES } from '../../../shared/zones.js';
import { live, useNet } from '../../net/client.js';
import { useUI } from '../ui.js';

export const MOVABLE_ZONES = ['CNC', 'LIJ', 'ENS', 'BAR', 'CEP', 'PAL', 'ASE', 'KILN', 'SEC', 'ALM', 'AGVB', 'CTRL', 'MANT'];

// Dimensiones físicas ergonómicas en metros (amplia y nítida en Meta Quest 3)
export const TABLET_W = 0.56;
export const TABLET_H = 0.375;
const SCREEN_W = 0.522;
const SCREEN_H = 0.338;
const CANVAS_W = 2048;
const CANVAS_H = 1326;

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function drawPill(ctx, x, y, text, color, alignRight = false) {
  ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
  const tw = ctx.measureText(text).width;
  const pw = tw + 46;
  const px = alignRight ? x - pw : x;
  ctx.fillStyle = `${color}28`;
  rr(ctx, px, y, pw, 42, 21);
  ctx.fill();
  ctx.strokeStyle = `${color}cc`;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(px + 20, y + 21, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, px + 34, y + 22);
}

function drawMeter(ctx, x, y, w, h, pct, color) {
  const p = Math.max(0, Math.min(1, pct));
  ctx.fillStyle = '#09101a';
  rr(ctx, x, y, w, h, h / 2);
  ctx.fill();
  if (p > 0.01) {
    ctx.fillStyle = color;
    rr(ctx, x, y, Math.max(h, w * p), h, h / 2);
    ctx.fill();
  }
}

function drawCard(ctx, x, y, w, h, label, value, valColor = '#f8fafc', accent = null, sub = null, bar = null) {
  ctx.fillStyle = '#132030';
  rr(ctx, x, y, w, h, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (accent) {
    ctx.fillStyle = accent;
    rr(ctx, x, y + 12, 9, h - 24, 5);
    ctx.fill();
  }

  const lx = x + (accent ? 28 : 24);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#94a8be';
  ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(label.toUpperCase(), lx, y + 16);

  ctx.fillStyle = valColor;
  ctx.font = '800 46px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(String(value), lx, y + 50, w - (accent ? 44 : 40));

  if (sub) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(sub, lx, y + h - 36, w - 44);
  }
  if (bar) {
    drawMeter(ctx, lx, y + h - 24, w - (accent ? 48 : 44), 12, bar.pct, bar.color || valColor);
  }
}

/** Genera una textura 2K nítida con mipmaps y aspecto exacto para un botón físico 3D. */
function makeButtonTexture(label, { bg = '#1e293b', fg = '#f8fafc', border = '#475569', active = false, aspect = 3 } = {}) {
  const c = document.createElement('canvas');
  const ch = 192;
  const cw = Math.max(216, Math.min(896, Math.round(ch * aspect)));
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');

  // Fondo opaco con degradado vertical sutil
  const g = ctx.createLinearGradient(0, 0, 0, ch);
  if (active) {
    g.addColorStop(0, '#0ea5e9');
    g.addColorStop(1, '#0369a1');
  } else {
    g.addColorStop(0, bg);
    g.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cw, ch);

  // Marco interior luminoso
  ctx.strokeStyle = active ? '#bae6fd' : border;
  ctx.lineWidth = 10;
  rr(ctx, 8, 8, cw - 16, ch - 16, 26);
  ctx.stroke();

  // Reflejo superior sutil
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  rr(ctx, 16, 16, cw - 32, 42, 16);
  ctx.fill();

  // Texto centrado de alto contraste
  ctx.fillStyle = fg;
  const fontSize = cw < 290 ? 48 : 54;
  ctx.font = `800 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cw / 2, ch / 2 + 2, cw - 40);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}

/** Botón físico 3D real: opaco, con relieve, borde brillante en hover y sin z-fighting. */
function TabletButton3D({
  x, y, w, h,
  label,
  action,
  payload,
  bg = '#1e293b',
  fg = '#f8fafc',
  border = '#475569',
  active = false,
  hoveredAction,
  pressedAction,
}) {
  const groupRef = useRef(null);
  const rimMatRef = useRef(null);
  const actionKey = payload ? `${action}:${payload}` : action;

  const px = (x + w / 2 - 0.5) * SCREEN_W;
  const py = (0.5 - (y + h / 2)) * SCREEN_H;
  const bw = w * SCREEN_W;
  const bh = h * SCREEN_H;
  const aspect = bw / Math.max(0.001, bh);

  const tex = useMemo(
    () => makeButtonTexture(label, { bg, fg, border, active, aspect }),
    [label, bg, fg, border, active, aspect],
  );
  useEffect(() => () => tex.dispose(), [tex]);

  useFrame(() => {
    if (!groupRef.current) return;
    const isHover = hoveredAction.current === actionKey;
    const isPressed = pressedAction.current === actionKey;
    const targetZ = isPressed ? 0.013 : isHover ? 0.021 : 0.016;
    groupRef.current.position.z += (targetZ - groupRef.current.position.z) * 0.35;
    if (rimMatRef.current) {
      rimMatRef.current.color.set(isPressed ? '#3ddc84' : isHover ? '#38bdf8' : active ? '#38bdf8' : '#2b384a');
      rimMatRef.current.emissive.set(isPressed ? '#3ddc84' : isHover ? '#38bdf8' : active ? '#0284c7' : '#000000');
      rimMatRef.current.emissiveIntensity = isPressed ? 1.6 : isHover ? 1.2 : active ? 0.65 : 0;
    }
  });

  return (
    <group ref={groupRef} position={[px, py, 0.016]}>
      <mesh
        frustumCulled={false}
        userData={{ xrAction: action, xrPayload: payload, xrActionKey: actionKey }}
      >
        <boxGeometry args={[bw, bh, 0.007]} />
        <meshStandardMaterial
          ref={rimMatRef}
          color={active ? '#38bdf8' : '#2b384a'}
          metalness={0.35}
          roughness={0.38}
        />
      </mesh>
      <mesh
        position={[0, 0, 0.0042]}
        frustumCulled={false}
        userData={{ xrAction: action, xrPayload: payload, xrActionKey: actionKey }}
      >
        <planeGeometry args={[bw - 0.004, bh - 0.004]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
    </group>
  );
}

/**
 * Tablet 3D completa: carcasa industrial + pantalla 2K de telemetría + botones 3D.
 */
export function VRTablet({
  tabletRef,
  visible,
  tab,
  heldHand,
  hoveredAction,
  pressedAction,
  tickSnap,
  editStep = 2,
  statusMsg = null,
  plant = null,
}) {
  const selected = useUI((s) => s.selected);
  const edit = useUI((s) => s.edit);
  const draft = useUI((s) => s.draft);
  const editZone = useUI((s) => s.editZone) || 'CNC';
  const autoMode = useNet((s) => s.state?.settings?.autoMode ?? false);
  const placements = useNet((s) => s.scene?.placements);
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = CANVAS_W;
    c.height = CANVAS_H;
    return c;
  }, []);

  const texture = useMemo(() => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    return tex;
  }, [canvas]);

  const lastDraw = useRef(-1);
  useEffect(() => () => texture.dispose(), [texture]);

  useEffect(() => {
    lastDraw.current = -1;
  }, [tab, selected, heldHand, autoMode, visible, edit, draft, editZone, editStep, statusMsg, plant]);

  useFrame(({ clock }) => {
    if (!visible) return;
    const now = clock.elapsedTime;
    if (lastDraw.current >= 0 && now - lastDraw.current < 0.25) return;
    lastDraw.current = now;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#09111b';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Cabecera con degradado elegante y acento cian
    const hdr = ctx.createLinearGradient(0, 0, 0, 114);
    hdr.addColorStop(0, '#122133');
    hdr.addColorStop(1, '#0c1624');
    ctx.fillStyle = hdr;
    ctx.fillRect(0, 0, CANVAS_W, 114);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 0, CANVAS_W, 8);

    const tk = live.tick;
    const st = useNet.getState().state;
    const user = useNet.getState().user;
    const hud = tk?.hud || {};

    // Indicador LIVE
    ctx.fillStyle = tk?.running === false ? '#f59e0b' : '#22c55e';
    ctx.beginPath();
    ctx.arc(50, 60, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 42px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('PANEL VR · GEMELO DIGITAL', 78, 60);

    const shiftName = SHIFTS[hud.shift]?.name || '';
    const gripBadge = heldHand ? `EN MANO (${heldHand === 'right' ? 'DER' : 'IZQ'})` : 'FLOTANTE · GRIP PARA MOVER';
    ctx.textAlign = 'right';
    ctx.fillStyle = heldHand ? '#4ade80' : '#94a3b8';
    ctx.font = '700 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(
      `${tk ? fmtClock(tk.t) : '—'}${shiftName ? ` · ${shiftName}` : ''}  |  ${gripBadge}`,
      CANVAS_W - 42,
      60,
    );

    // Separador bajo la barra de pestañas (Y=130..254 alberga botones 3D)
    ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.fillRect(36, 272, CANVAS_W - 72, 2.5);

    if (tab === 'planta') {
      const running = tk?.running ?? true;
      const isAuto = st?.settings?.autoMode ?? false;
      const speed = tk?.speed ?? 1;
      const unplanned = hud.unplanned ?? st?.kpi?.unplanned ?? 0;
      const blocked = tk?.line?.blocked;
      const agvs = tk?.logistics?.agvs || [];
      const movingAgvs = agvs.filter((a) => a.state === 'MOVING' || a.state === 'ACTION').length;
      const robots = Object.values(tk?.robots || {});
      const faults = robots.filter((r) => r.status === 'FAULT').length;
      const stoppedN = robots.filter((r) => r.status === 'STOP').length;

      drawCard(ctx, 40, 296, 472, 152, 'Fábrica / Sim', running ? 'EN MARCHA' : 'PAUSADA', running ? '#22c55e' : '#f59e0b', running ? '#22c55e' : '#f59e0b', `Velocidad ×${speed} · ${isAuto ? 'Auto ON' : 'Manual'}`);
      drawCard(ctx, 538, 296, 472, 152, 'Caja / Ventas', fmtEur(hud.cash || 0), (hud.cash || 0) >= 0 ? '#22c55e' : '#ef4444', '#22c55e', `Turno: ${hud.shiftUnits ?? 0} uds · ${hud.openOrders ?? 0} ped.`);
      drawCard(ctx, 1036, 296, 472, 152, 'Salud Robots', faults > 0 ? `${faults} AVERÍA(S)` : stoppedN > 0 ? `${stoppedN} PARADO(S)` : `${robots.length} NOMINAL`, faults > 0 ? '#ef4444' : stoppedN > 0 ? '#f59e0b' : '#22c55e', faults > 0 ? '#ef4444' : stoppedN > 0 ? '#f59e0b' : '#38bdf8', `Paradas no prog.: ${unplanned}`);
      drawCard(ctx, 1534, 296, 474, 152, 'Flota AGV', `${movingAgvs} / ${agvs.length} ACTIVOS`, '#38bdf8', '#f59e0b', blocked ? `Línea: ${String(blocked).slice(0, 24)}` : 'Línea operativa sin bloqueos');

      // Barra visual de estado de las 6 estaciones de la línea
      ctx.fillStyle = '#101b29';
      rr(ctx, 40, 472, CANVAS_W - 80, 184, 18);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#94a8be';
      ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('FLUJO DE LÍNEA EN DIRECTO', 68, 492);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 22px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`Ciclo medio: ${tk?.line?.avgCycle ? `${Math.round(tk.line.avgCycle)} s` : '—'} · Fase: ${tk?.line?.phase || '—'}`, CANVAS_W - 68, 492);

      const stW = 294;
      const stGap = 24;
      LINE_STATIONS.forEach((sid, i) => {
        const sx = 68 + i * (stW + stGap);
        const sy = 538;
        const w = tk?.line?.work?.[sid];
        const cellR = robots.filter((r) => r.cellId === sid);
        const isFault = cellR.some((r) => r.status === 'FAULT');
        const isMaint = cellR.some((r) => r.status === 'MAINT');
        const allStop = cellR.length > 0 && cellR.every((r) => r.status === 'STOP');
        const active = w && w.kind && !w.done;
        const col = isFault ? '#ef4444' : allStop ? '#f59e0b' : isMaint ? '#38bdf8' : active ? '#22c55e' : '#f59e0b';
        const pct = active && w.cycle > 0 ? Math.min(1, Math.max(0, (tk.t - w.start) / w.cycle)) : 0;

        ctx.fillStyle = '#162436';
        rr(ctx, sx, sy, stW, 96, 14);
        ctx.fill();
        ctx.fillStyle = col;
        rr(ctx, sx, sy, 8, 96, 4);
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(sid, sx + 22, sy + 14);
        ctx.textAlign = 'right';
        ctx.fillStyle = col;
        ctx.font = '700 21px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(isFault ? 'AVERÍA' : allStop ? 'PARADA' : isMaint ? 'MANT' : active ? `${Math.round(pct * 100)}%` : 'ESPERA', sx + stW - 16, sy + 18);
        drawMeter(ctx, sx + 22, sy + 64, stW - 38, 12, active ? pct : 0, col);
      });

      // Banner de permisos / estado de última acción
      ctx.fillStyle = statusMsg?.tone === 'err' ? '#2c1519' : statusMsg?.tone === 'ok' ? '#10281e' : '#101b29';
      rr(ctx, 40, 680, CANVAS_W - 80, 74, 16);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = statusMsg?.tone === 'err' ? '#f87171' : statusMsg?.tone === 'ok' ? '#4ade80' : (user?.role === 'gerente' ? '#4ade80' : '#fbbf24');
      ctx.font = '700 25px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        statusMsg?.text || (user?.role === 'gerente'
          ? 'Modo Gerencia activo: para la fábrica o los robots, ajusta velocidad o edita zonas en la pestaña Editar.'
          : 'Inicia sesión como gerencia en el navegador para parar robots/fábrica o mover zonas.'),
        68,
        718,
        CANVAS_W - 136,
      );
    } else if (tab === 'robots') {
      const robotIds = Object.keys(tk?.robots || {});
      const curId = (selected && tk?.robots?.[selected]) ? selected : robotIds[0];
      const robot = curId ? tk?.robots?.[curId] : null;

      // Franja rápida de estado de los 9 robots
      if (robotIds.length) {
        const bw = Math.floor((CANVAS_W - 80 - (robotIds.length - 1) * 14) / robotIds.length);
        robotIds.forEach((rid, idx) => {
          const r = tk.robots[rid];
          const rx = 40 + idx * (bw + 14);
          const isCur = rid === curId;
          const rc = r.status === 'FAULT' ? '#ef4444' : r.status === 'MAINT' ? '#38bdf8' : r.status === 'STOP' ? '#f59e0b' : r.temp >= T_ALARM - 10 ? '#f59e0b' : '#22c55e';
          ctx.fillStyle = isCur ? '#1e3a5f' : '#111c2b';
          rr(ctx, rx, 294, bw, 76, 12);
          ctx.fill();
          ctx.strokeStyle = isCur ? '#38bdf8' : 'rgba(148,163,184,0.18)';
          ctx.lineWidth = isCur ? 3 : 1.5;
          ctx.stroke();
          ctx.fillStyle = rc;
          ctx.beginPath();
          ctx.arc(rx + 22, 332, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#f8fafc';
          ctx.font = '800 24px "Segoe UI", system-ui, sans-serif';
          ctx.fillText(rid, rx + 40, 324);
          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 18px "Segoe UI", system-ui, sans-serif';
          ctx.fillText(r.status === 'STOP' ? 'PARADO' : `${Math.round(r.temp)}°C`, rx + 40, 350);
        });
      }

      if (robot) {
        const stCol = robot.status === 'FAULT' ? '#ef4444' : robot.status === 'MAINT' ? '#38bdf8' : robot.status === 'STOP' ? '#f59e0b' : '#22c55e';
        const stLabel = robot.status === 'FAULT' ? 'AVERÍA' : robot.status === 'MAINT' ? 'MANTENIMIENTO' : robot.status === 'STOP' ? 'PARADO' : 'EN MARCHA';
        drawCard(ctx, 40, 392, 640, 152, `Robot ${curId} · ${ZONES[robot.cellId]?.short || robot.cellId}`, stLabel, stCol, stCol, statusMsg?.text || robot.reason || `Ciclos acumulados: ${robot.cycles}`);
        drawCard(ctx, 704, 392, 640, 152, 'Velocidad / Corriente', `${Math.round(robot.speed * 100)} %  ·  ${robot.current.toFixed(1)} A`, '#38bdf8', '#38bdf8', null, { pct: robot.speed / 1.3, color: '#38bdf8' });
        drawCard(ctx, 1368, 392, 640, 152, 'Vida útil restante (RUL)', robot.rul > 9999 ? '>9999 h' : `${robot.rul} h`, robot.rul < 24 ? '#f59e0b' : '#22c55e', '#22c55e', `Celda: ${ZONES[robot.cellId]?.name || robot.cellId}`);

        const tCol = robot.temp >= T_ALARM ? '#ef4444' : robot.temp >= T_ALARM - 10 ? '#f59e0b' : '#22c55e';
        const wCol = robot.wear >= 0.85 ? '#ef4444' : robot.wear >= 0.65 ? '#f59e0b' : '#38bdf8';
        drawCard(ctx, 40, 566, 972, 166, 'Temperatura Servos', `${robot.temp.toFixed(1)} °C  (Alarma ${T_ALARM} °C)`, tCol, tCol, null, { pct: (robot.temp - 20) / (T_ALARM - 10), color: tCol });
        drawCard(ctx, 1036, 566, 972, 166, 'Desgaste Mecánico', `${Math.round(robot.wear * 100)} %`, wCol, wCol, null, { pct: robot.wear, color: wCol });
      } else {
        drawCard(ctx, 40, 392, CANVAS_W - 80, 180, 'Sin datos', 'Esperando telemetría de robots…', '#94a3b8');
      }
    } else if (tab === 'editar') {
      const uiState = useUI.getState();
      const curZone = uiState.editZone && ZONES[uiState.editZone]?.movable ? uiState.editZone : 'CNC';
      const basePl = useNet.getState().scene?.placements || DEFAULT_PLACEMENTS;
      const activePl = uiState.edit && uiState.draft ? uiState.draft : basePl;
      const pos = activePl[curZone] || DEFAULT_PLACEMENTS[curZone];
      const def = ZONES[curZone];
      const isValid = plant ? plant.valid : true;
      const errTxt = plant?.errors?.[0]?.msg || '';

      // Franja con todas las zonas movibles (celdas de robots destacadas primero)
      const bw = Math.floor((CANVAS_W - 80 - (MOVABLE_ZONES.length - 1) * 10) / MOVABLE_ZONES.length);
      MOVABLE_ZONES.forEach((zid, idx) => {
        const zx = 40 + idx * (bw + 10);
        const isSel = zid === curZone;
        const isRobotCell = !!ZONES[zid]?.cell;
        const changed = uiState.edit && uiState.draft && (
          uiState.draft[zid]?.x !== basePl[zid]?.x ||
          uiState.draft[zid]?.z !== basePl[zid]?.z ||
          uiState.draft[zid]?.rot !== basePl[zid]?.rot
        );
        ctx.fillStyle = isSel ? '#1e3a5f' : '#111c2b';
        rr(ctx, zx, 290, bw, 68, 12);
        ctx.fill();
        ctx.strokeStyle = isSel ? '#38bdf8' : changed ? '#f59e0b' : isRobotCell ? 'rgba(56,189,248,0.35)' : 'rgba(148,163,184,0.18)';
        ctx.lineWidth = isSel ? 3.5 : 1.8;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isSel ? '#f8fafc' : isRobotCell ? '#bae6fd' : '#cbd5e1';
        ctx.font = '800 22px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(zid, zx + bw / 2, 316);
        ctx.fillStyle = changed ? '#fbbf24' : '#64748b';
        ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(isRobotCell ? 'ROBOT' : 'ZONA', zx + bw / 2, 342);
      });

      drawCard(
        ctx, 40, 380, 976, 174,
        `Sección seleccionada · ${def?.cell ? 'Celda robótica' : 'Zona de planta'}`,
        `${curZone} · ${def?.short || ''}`,
        '#38bdf8',
        def?.color || '#38bdf8',
        `Posición X: ${pos?.x ?? 0} m  ·  Z: ${pos?.z ?? 0} m  ·  Giro: ${((pos?.rot ?? 0) % 4) * 90}°  ·  Paso: ${editStep} m`,
      );
      drawCard(
        ctx, 1040, 380, 968, 174,
        uiState.edit ? 'Vista previa en vivo (sin guardar)' : 'Distribución actual',
        isValid ? 'DISTRIBUCIÓN VÁLIDA' : 'POSICIÓN NO VÁLIDA',
        isValid ? '#22c55e' : '#ef4444',
        isValid ? '#22c55e' : '#ef4444',
        isValid
          ? `Cinta: ${plant?.conveyor?.length?.toFixed(1) || '—'} m · Pulsa Aplicar para reorganizar la planta`
          : (errTxt || 'Revisa solapamientos o límites de la nave'),
      );

      // Banner de estado / instrucciones
      ctx.fillStyle = statusMsg?.tone === 'err' ? '#2c1519' : statusMsg?.tone === 'ok' ? '#10281e' : '#101b29';
      rr(ctx, 40, 574, CANVAS_W - 80, 68, 14);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = statusMsg?.tone === 'err' ? '#f87171' : statusMsg?.tone === 'ok' ? '#4ade80' : '#cbd5e1';
      ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(
        statusMsg?.text || 'Mueve cualquier celda de robots o zona con X/Z, gírala 90° y pulsa «✓ Aplicar» para guardar en el servidor.',
        66,
        608,
        CANVAS_W - 132,
      );
    } else if (tab === 'flota') {
      const agvs = tk?.logistics?.agvs || [];
      const curAgv = agvs.find((a) => a.id === selected) || agvs[0];

      agvs.slice(0, 6).forEach((a, i) => {
        const isSel = curAgv && a.id === curAgv.id;
        const y = 290 + i * 86;
        const stCol = a.state === 'MOVING' ? '#22c55e' : a.state === 'WAIT' ? '#f59e0b' : a.state === 'ACTION' ? '#38bdf8' : '#94a3b8';
        const batCol = a.battery < 25 ? '#ef4444' : a.battery < 50 ? '#f59e0b' : '#22c55e';
        const loadTxt = a.load
          ? (a.load.kind === 'stack' ? `Pila ${a.load.species} (${a.load.boards} tab.)` : `Palé ${a.load.pallet?.product || ''}`)
          : 'Sin carga';

        ctx.fillStyle = isSel ? '#1b314b' : '#111c2b';
        rr(ctx, 40, y, CANVAS_W - 80, 76, 14);
        ctx.fill();
        ctx.strokeStyle = isSel ? '#38bdf8' : 'rgba(148,163,184,0.2)';
        ctx.lineWidth = isSel ? 3 : 1.5;
        ctx.stroke();

        ctx.fillStyle = stCol;
        rr(ctx, 40, y + 8, 9, 60, 5);
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 30px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(a.id, 70, y + 27);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(a.type === 'forklift' ? 'Carretilla' : a.type === 'fork' ? 'AGV Horquilla' : 'AMR Elevación', 70, y + 55);

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(String(a.wait || a.mission || 'En espera').slice(0, 38), 310, y + 27);
        ctx.fillStyle = '#94a8be';
        ctx.font = '600 20px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(`Carga: ${loadTxt}  ·  Recorrido: ${(a.travel / 1000).toFixed(2)} km`, 310, y + 55);

        ctx.textAlign = 'right';
        ctx.fillStyle = batCol;
        ctx.font = '800 26px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(`${Math.round(a.battery)} %`, 1670, y + 27);
        drawMeter(ctx, 1460, y + 48, 210, 12, a.battery / 100, batCol);

        drawPill(ctx, CANVAS_W - 64, y + 17, a.state || 'IDLE', stCol, true);
      });
    } else if (tab === 'zonas') {
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = '700 32px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('Zonas ordenadas por flujo de producción (01 → 10) y zonas de apoyo:', 44, 294);
    } else if (tab === 'ayuda') {
      const guides = [
        ['MANDO DERECHO · JOYSTICK', 'Caminar adelante, atrás y desplazarte lateralmente (izq. / der.)'],
        ['MANDO DERECHO · GATILLO', 'Saltar · (si apuntas a madera muestra su % humedad; en tablet pulsa botones)'],
        ['BOTÓN AGARRAR (GRIP)', 'Agarrar y mover la Tablet VR con cualquier mano; al soltar queda flotando'],
        ['MANDO IZQUIERDO · JOYSTICK', 'Solo subir o bajar la altura de la cámara (clic en stick vuelve al suelo)'],
        ['MANDO IZQUIERDO · GATILLO', 'Apuntar a cualquier madera → ver % humedad · Robots/AGVs → ver telemetría'],
        ['BOTÓN B (DER) / Y (IZQ)', 'Botón B: Menú de instrucciones · Botón Y: Mostrar u ocultar Tablet VR · Botón X: Teletransporte'],
      ];
      guides.forEach(([title, desc], i) => {
        const y = 296 + i * 124;
        ctx.fillStyle = '#132030';
        rr(ctx, 40, y, CANVAS_W - 80, 106, 16);
        ctx.fill();
        ctx.fillStyle = '#38bdf8';
        rr(ctx, 40, y + 14, 10, 78, 5);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#38bdf8';
        ctx.font = '800 26px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(title, 72, y + 16);
        ctx.fillStyle = '#f1f5f9';
        ctx.font = '600 28px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(desc, 72, y + 54);
      });
    }

    texture.needsUpdate = true;
  });

  const running = tickSnap?.running ?? live.tick?.running ?? true;
  const curSpeed = tickSnap?.speed ?? live.tick?.speed ?? 1;
  const speedIdx = Math.max(0, SIM_SPEEDS.indexOf(curSpeed));
  const allRobots = Object.values(live.tick?.robots || {});
  const nonFaultRobots = allRobots.filter((r) => r.status !== 'FAULT');
  const allRobotsStopped = nonFaultRobots.length > 0 && nonFaultRobots.every((r) => r.status === 'STOP');
  const curRobotId = (selected && live.tick?.robots?.[selected]) ? selected : Object.keys(live.tick?.robots || {})[0];
  const curRobot = curRobotId ? live.tick?.robots?.[curRobotId] : null;
  const curRobotStopped = curRobot?.status === 'STOP';
  const basePl = placements || DEFAULT_PLACEMENTS;
  const hasDraftChanges = !!(edit && draft && MOVABLE_ZONES.some((id) =>
    draft[id]?.x !== basePl[id]?.x || draft[id]?.z !== basePl[id]?.z || draft[id]?.rot !== basePl[id]?.rot
  ));
  const draftValid = plant ? plant.valid : true;

  const tabButtons = [
    { x: 0.02, y: 0.102, w: 0.153, h: 0.088, label: 'Planta', action: 'tab', payload: 'planta', active: tab === 'planta' },
    { x: 0.181, y: 0.102, w: 0.153, h: 0.088, label: 'Robots', action: 'tab', payload: 'robots', active: tab === 'robots' },
    { x: 0.342, y: 0.102, w: 0.153, h: 0.088, label: 'Editar', action: 'tab', payload: 'editar', active: tab === 'editar' },
    { x: 0.503, y: 0.102, w: 0.153, h: 0.088, label: 'Flota', action: 'tab', payload: 'flota', active: tab === 'flota' },
    { x: 0.664, y: 0.102, w: 0.153, h: 0.088, label: 'Zonas', action: 'tab', payload: 'zonas', active: tab === 'zonas' },
    { x: 0.825, y: 0.102, w: 0.155, h: 0.088, label: 'Ayuda', action: 'tab', payload: 'ayuda', active: tab === 'ayuda' },
  ];

  let bodyButtons = [];
  if (tab === 'planta') {
    bodyButtons = [
      { x: 0.02, y: 0.605, w: 0.245, h: 0.155, label: running ? 'Parar Fábrica' : 'Arrancar Fáb.', action: 'togglePause', bg: running ? '#9a3412' : '#15803d', border: running ? '#fb923c' : '#4ade80' },
      { x: 0.277, y: 0.605, w: 0.245, h: 0.155, label: allRobotsStopped ? 'Arrancar Robots' : 'Parar Robots', action: 'toggleAllRobots', bg: allRobotsStopped ? '#15803d' : '#b45309', border: allRobotsStopped ? '#4ade80' : '#fbbf24' },
      { x: 0.534, y: 0.605, w: 0.195, h: 0.155, label: autoMode ? 'Auto: ON' : 'Auto: OFF', action: 'toggleAuto', bg: autoMode ? '#15803d' : '#1e293b', border: autoMode ? '#4ade80' : '#475569' },
      { x: 0.741, y: 0.605, w: 0.114, h: 0.155, label: 'Vel −', action: 'simSpeedDown', bg: speedIdx > 0 ? '#1e3a5f' : '#1e293b' },
      { x: 0.866, y: 0.605, w: 0.114, h: 0.155, label: 'Vel +', action: 'simSpeedUp', bg: speedIdx < SIM_SPEEDS.length - 1 ? '#1e3a5f' : '#1e293b' },
      { x: 0.02, y: 0.795, w: 0.47, h: 0.16, label: 'Guardar Tablet', action: 'hidePanel', bg: '#263241', border: '#64748b' },
      { x: 0.51, y: 0.795, w: 0.47, h: 0.16, label: 'Salir de VR', action: 'exitVR', bg: '#7f1d1d', border: '#f87171' },
    ];
  } else if (tab === 'robots') {
    bodyButtons = [
      { x: 0.02, y: 0.59, w: 0.175, h: 0.155, label: '◀ Ant.', action: 'prevRobot', bg: '#1e293b', border: '#64748b' },
      { x: 0.207, y: 0.59, w: 0.175, h: 0.155, label: 'Sig. ▶', action: 'nextRobot', bg: '#1e293b', border: '#64748b' },
      { x: 0.394, y: 0.59, w: 0.242, h: 0.155, label: curRobotStopped ? 'Arrancar Robot' : 'Parar Robot', action: 'toggleRobotStop', bg: curRobotStopped ? '#15803d' : '#b45309', border: curRobotStopped ? '#4ade80' : '#fbbf24' },
      { x: 0.648, y: 0.59, w: 0.16, h: 0.155, label: '−10% Vel', action: 'speedDown', bg: '#1d4ed8', border: '#60a5fa' },
      { x: 0.82, y: 0.59, w: 0.16, h: 0.155, label: '+10% Vel', action: 'speedUp', bg: '#1d4ed8', border: '#60a5fa' },
      { x: 0.02, y: 0.785, w: 0.275, h: 0.165, label: 'Ir al Robot', action: 'gotoRobot', bg: '#0f766e', border: '#2dd4bf' },
      { x: 0.308, y: 0.785, w: 0.275, h: 0.165, label: allRobotsStopped ? 'Arrancar Todos' : 'Parar Todos', action: 'toggleAllRobots', bg: allRobotsStopped ? '#15803d' : '#9a3412', border: allRobotsStopped ? '#4ade80' : '#fb923c' },
      { x: 0.596, y: 0.785, w: 0.185, h: 0.165, label: 'Guardar', action: 'hidePanel', bg: '#263241' },
      { x: 0.793, y: 0.785, w: 0.187, h: 0.165, label: 'Salir VR', action: 'exitVR', bg: '#7f1d1d', border: '#f87171' },
    ];
  } else if (tab === 'editar') {
    bodyButtons = [
      // Fila 1: seleccionar sección / celdas de robots
      { x: 0.02, y: 0.51, w: 0.175, h: 0.125, label: '◀ Zona', action: 'editPrevZone', bg: '#1e293b', border: '#64748b' },
      { x: 0.207, y: 0.51, w: 0.175, h: 0.125, label: 'Zona ▶', action: 'editNextZone', bg: '#1e293b', border: '#64748b' },
      { x: 0.398, y: 0.51, w: 0.136, h: 0.125, label: 'CNC', action: 'editSelectZone', payload: 'CNC', active: editZone === 'CNC', bg: '#16263b', border: '#38bdf8' },
      { x: 0.546, y: 0.51, w: 0.136, h: 0.125, label: 'LIJ', action: 'editSelectZone', payload: 'LIJ', active: editZone === 'LIJ', bg: '#16263b', border: '#38bdf8' },
      { x: 0.694, y: 0.51, w: 0.136, h: 0.125, label: 'ENS', action: 'editSelectZone', payload: 'ENS', active: editZone === 'ENS', bg: '#16263b', border: '#38bdf8' },
      { x: 0.842, y: 0.51, w: 0.138, h: 0.125, label: 'BAR', action: 'editSelectZone', payload: 'BAR', active: editZone === 'BAR', bg: '#16263b', border: '#38bdf8' },
      // Fila 2: mover en X / Z, girar 90° y cambiar paso
      { x: 0.02, y: 0.66, w: 0.15, h: 0.135, label: '← X−', action: 'editMove', payload: '-1,0', bg: '#0369a1', border: '#38bdf8' },
      { x: 0.182, y: 0.66, w: 0.15, h: 0.135, label: 'X+ →', action: 'editMove', payload: '1,0', bg: '#0369a1', border: '#38bdf8' },
      { x: 0.344, y: 0.66, w: 0.15, h: 0.135, label: '↑ Z−', action: 'editMove', payload: '0,-1', bg: '#0369a1', border: '#38bdf8' },
      { x: 0.506, y: 0.66, w: 0.15, h: 0.135, label: '↓ Z+', action: 'editMove', payload: '0,1', bg: '#0369a1', border: '#38bdf8' },
      { x: 0.668, y: 0.66, w: 0.15, h: 0.135, label: '↻ 90°', action: 'editRotate', bg: '#1d4ed8', border: '#60a5fa' },
      { x: 0.83, y: 0.66, w: 0.15, h: 0.135, label: `Paso ${editStep}m`, action: 'editToggleStep', bg: '#334155', border: '#94a3b8' },
      // Fila 3: aplicar, cancelar, restaurar e ir a la zona
      { x: 0.02, y: 0.82, w: 0.28, h: 0.14, label: '✓ Aplicar', action: 'editApply', bg: (hasDraftChanges && draftValid) ? '#15803d' : '#1e293b', border: (hasDraftChanges && draftValid) ? '#4ade80' : '#475569' },
      { x: 0.314, y: 0.82, w: 0.21, h: 0.14, label: 'Cancelar', action: 'editCancel', bg: '#334155', border: '#64748b' },
      { x: 0.538, y: 0.82, w: 0.215, h: 0.14, label: 'Restaurar', action: 'editReset', bg: '#7c2d12', border: '#fb923c' },
      { x: 0.767, y: 0.82, w: 0.213, h: 0.14, label: 'Ir a Zona', action: 'editGotoZone', bg: '#0f766e', border: '#2dd4bf' },
    ];
  } else if (tab === 'flota') {
    bodyButtons = [
      { x: 0.02, y: 0.625, w: 0.228, h: 0.15, label: '◀ AGV Ant.', action: 'prevAgv', bg: '#1e293b', border: '#64748b' },
      { x: 0.264, y: 0.625, w: 0.228, h: 0.15, label: 'AGV Sig. ▶', action: 'nextAgv', bg: '#1e293b', border: '#64748b' },
      { x: 0.508, y: 0.625, w: 0.472, h: 0.15, label: 'Ir junto a este AGV', action: 'gotoAgv', bg: '#0f766e', border: '#2dd4bf' },
      { x: 0.02, y: 0.805, w: 0.47, h: 0.15, label: 'Guardar Tablet', action: 'hidePanel', bg: '#263241', border: '#64748b' },
      { x: 0.51, y: 0.805, w: 0.47, h: 0.15, label: 'Salir de VR', action: 'exitVR', bg: '#7f1d1d', border: '#f87171' },
    ];
  } else if (tab === 'zonas') {
    const zoneList = [
      ['ASE', '01 · Aserradero', 'flow'],
      ['KILN', '02 · Secadero', 'flow'],
      ['CEP', '03 · Cepillado', 'flow'],
      ['CNC', '04 · Fresado CNC', 'flow'],
      ['LIJ', '05 · Lijado', 'flow'],
      ['ENS', '06 · Ensamblaje', 'flow'],
      ['BAR', '07 · Barnizado', 'flow'],
      ['PAL', '08 · Paletizado', 'flow'],
      ['ALM', '09 · Almacén', 'flow'],
      ['DOCK', '10 · Muelle', 'flow'],
      ['CTRL', 'Sala Control', 'support'],
      ['CENTER', 'Carril AGV', 'center'],
    ];
    bodyButtons = zoneList.map(([id, label, kind], i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      return {
        x: 0.02 + col * 0.244,
        y: 0.28 + row * 0.225,
        w: 0.228,
        h: 0.19,
        label,
        action: 'tpZone',
        payload: id,
        bg: kind === 'center' ? '#0f766e' : kind === 'support' ? '#243447' : '#16263b',
        border: kind === 'center' ? '#2dd4bf' : kind === 'support' ? '#64748b' : '#38bdf8',
      };
    });
  } else if (tab === 'ayuda') {
    bodyButtons = [
      { x: 0.02, y: 0.815, w: 0.47, h: 0.145, label: 'Guardar Tablet', action: 'hidePanel', bg: '#263241', border: '#64748b' },
      { x: 0.51, y: 0.815, w: 0.47, h: 0.145, label: 'Salir de VR', action: 'exitVR', bg: '#7f1d1d', border: '#f87171' },
    ];
  }

  return (
    <group ref={tabletRef} visible={visible} frustumCulled={false}>
      {/* Carcasa industrial de aluminio anodizado grafito */}
      <mesh frustumCulled={false}>
        <boxGeometry args={[TABLET_W, TABLET_H, 0.018]} />
        <meshStandardMaterial color="#141c26" metalness={0.68} roughness={0.28} />
      </mesh>
      {/* Marco biselado metálico perimetral */}
      <mesh position={[0, 0, 0.002]} frustumCulled={false}>
        <boxGeometry args={[TABLET_W + 0.01, TABLET_H + 0.01, 0.012]} />
        <meshStandardMaterial color="#3b4a5e" metalness={0.82} roughness={0.24} />
      </mesh>
      {/* Topes engomados de protección en las 4 esquinas */}
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => (
        <mesh key={`${sx}${sy}`} position={[sx * (TABLET_W / 2 - 0.006), sy * (TABLET_H / 2 - 0.006), -0.002]} frustumCulled={false}>
          <boxGeometry args={[0.042, 0.042, 0.019]} />
          <meshStandardMaterial color="#0b121c" roughness={0.88} metalness={0.1} />
        </mesh>
      ))}
      {/* Tira LED superior de estado */}
      <mesh position={[0, TABLET_H / 2 + 0.005, 0.004]} frustumCulled={false}>
        <boxGeometry args={[0.18, 0.006, 0.009]} />
        <meshStandardMaterial
          color={heldHand ? '#3ddc84' : '#38bdf8'}
          emissive={heldHand ? '#3ddc84' : '#38bdf8'}
          emissiveIntensity={1.6}
          toneMapped={false}
        />
      </mesh>
      {/* Empuñadura trasera antideslizante */}
      <mesh position={[0, 0, -0.012]} frustumCulled={false}>
        <boxGeometry args={[TABLET_W * 0.72, TABLET_H * 0.62, 0.007]} />
        <meshStandardMaterial color="#0f172a" roughness={0.92} metalness={0.12} />
      </mesh>

      {/* Pantalla principal 2K 100% OPACA */}
      <mesh position={[0, 0, 0.011]} frustumCulled={false}>
        <planeGeometry args={[SCREEN_W, SCREEN_H]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>

      {/* Botones físicos 3D */}
      {tabButtons.map((b) => (
        <TabletButton3D
          key={`tab-${b.payload}`}
          {...b}
          hoveredAction={hoveredAction}
          pressedAction={pressedAction}
        />
      ))}
      {bodyButtons.map((b) => (
        <TabletButton3D
          key={`${tab}-${b.action}-${b.payload || ''}`}
          {...b}
          hoveredAction={hoveredAction}
          pressedAction={pressedAction}
        />
      ))}
    </group>
  );
}
