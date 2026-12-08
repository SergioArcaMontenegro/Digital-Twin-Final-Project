// ─────────────────────────────────────────────────────────────────────────────
// Terminales HMI 3D minimalistas a pie de cada máquina y celda (optimizadas para
// lectura nítida en Meta Quest 3 y visor 3D).
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ZONES } from '../../../shared/zones.js';
import { T_ALARM } from '../../../shared/sim/twin.js';
import { live, useNet } from '../../net/client.js';

// Posición [x, z, rotY] local en cada zona (fuera de vallados y a pie de pasillo, sin invadir puertos AGV)
const SCREEN_POS = {
  ASE: [-1.5, -8.8, Math.PI],
  KILN: [0, 3.0, 0],
  SEC: [-2.2, 3.1, 0],
  CEP: [2.8, 4.3, 0],
  CNC: [-4.6, 6.15, 0],
  LIJ: [-4.6, 6.15, 0],
  ENS: [-4.6, 6.15, 0],
  BAR: [-4.6, 6.15, 0],
  PAL: [-4.2, 6.15, 0],
  ALM: [-12.2, -2.0, -Math.PI / 2],
  DOCK: [-2.6, 2.4, -Math.PI / 4],
  AGVB: [-6.1, 1.8, Math.PI / 4],
  MANT: [3.1, -2.6, Math.PI],
};

const W = 1024;
const H = 640;

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function statusPill(ctx, rightX, y, text, color) {
  ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
  const tw = ctx.measureText(text).width;
  const pw = tw + 46;
  const x = rightX - pw;
  ctx.fillStyle = `${color}22`;
  rr(ctx, x, y, pw, 40, 20);
  ctx.fill();
  ctx.strokeStyle = `${color}aa`;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Punto luminoso
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + 20, y + 20, 5.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f1f5f9';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 34, y + 21);
  ctx.textBaseline = 'top';
}

function kvCard(ctx, x, y, w, h, label, val, valColor = '#f1f5f9') {
  ctx.fillStyle = '#15202e';
  rr(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.11)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#94a8be';
  ctx.font = '600 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(label, x + 18, y + 14);

  ctx.fillStyle = valColor;
  ctx.font = '700 36px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(String(val), x + 18, y + 46);
}

function progressBar(ctx, x, y, w, h, pct, color = '#38bdf8', label = '') {
  const p = Math.max(0, Math.min(1, pct));
  ctx.fillStyle = '#0b1118';
  rr(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (p > 0.01) {
    ctx.fillStyle = color;
    rr(ctx, x, y, Math.max(16, w * p), h, 10);
    ctx.fill();
  }
  if (label) {
    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 20px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 16, y + h / 2 + 1);
    ctx.textBaseline = 'top';
  }
}

function fmtSec(s) {
  if (!Number.isFinite(s) || s <= 0) return '0 s';
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}m ${r.toString().padStart(2, '0')}s`;
}

/** Construye contenido minimalista de alta legibilidad para cada zona y devuelve el color LED. */
function drawZoneScreen(ctx, zoneId, tk, sceneState) {
  const def = ZONES[zoneId];

  // Fondo dark slate limpio
  ctx.fillStyle = '#0b1118';
  ctx.fillRect(0, 0, W, H);

  // Línea superior de acento de sección
  ctx.fillStyle = def.color || '#38bdf8';
  ctx.fillRect(0, 0, W, 6);

  // Separador cabecera
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(32, 110, W - 64, 1.5);

  // Cabecera tipográfica
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 36px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`${zoneId} · ${def.short}`, 32, 26);

  ctx.fillStyle = '#8b9bb0';
  ctx.font = '500 20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(def.name, 32, 72);

  if (!tk) {
    statusPill(ctx, W - 32, 34, 'SIN SEÑAL', '#64748b');
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Conectando con telemetría en directo…', 32, 160);
    return '#64748b';
  }

  let statusText = 'EN MARCHA';
  let statusColor = '#22c55e';

  // ── Estaciones de línea (CEP, CNC, LIJ, ENS, BAR, PAL) ─────────────────────
  if (def.station) {
    const work = tk.line?.work?.[zoneId];
    const robots = Object.values(tk.robots || {}).filter((r) => r.cellId === zoneId);
    const hasFault = robots.some((r) => r.status === 'FAULT');
    const hasMaint = robots.some((r) => r.status === 'MAINT');
    const allStopped = robots.length > 0 && robots.every((r) => r.status === 'STOP');
    const active = work && work.kind && !work.done;

    if (hasFault) {
      statusText = 'AVERÍA';
      statusColor = '#ef4444';
    } else if (allStopped) {
      statusText = 'PARADA';
      statusColor = '#f59e0b';
    } else if (hasMaint) {
      statusText = 'MANTENIMIENTO';
      statusColor = '#38bdf8';
    } else if (tk.line?.blocked && work?.wait) {
      statusText = 'BLOQUEADA';
      statusColor = '#f59e0b';
    } else if (!tk.running) {
      statusText = 'PAUSADA';
      statusColor = '#94a3b8';
    } else if (active) {
      statusText = 'PROCESANDO';
      statusColor = '#22c55e';
    } else {
      statusText = 'ESPERANDO';
      statusColor = '#f59e0b';
    }

    statusPill(ctx, W - 32, 34, statusText, statusColor);

    const elapsed = active && work.start != null ? Math.max(0, tk.t - work.start) : 0;
    const pct = active && work.cycle > 0 ? elapsed / work.cycle : 0;
    const procLabel = active
      ? `${work.product || work.kind} · ${Math.round(Math.min(100, pct * 100))}% · ${fmtSec(Math.max(0, (work.cycle || 0) - elapsed))} rest.`
      : work?.wait ? `Espera: ${work.wait}` : 'Sin pieza en estación';

    // Tarjeta de proceso actual
    ctx.fillStyle = '#131c26';
    rr(ctx, 32, 130, W - 64, 108, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#8b9bb0';
    ctx.font = '600 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('PROCESO EN CURSO', 50, 146);
    progressBar(ctx, 50, 180, W - 100, 42, pct, statusColor, procLabel);

    const avgC = tk.line?.avgCycle ? `${Math.round(tk.line.avgCycle)} s` : '—';
    const lastC = tk.line?.lastCycle ? `${Math.round(tk.line.lastCycle)} s` : '—';

    if (robots.length > 0) {
      const gap = 16;
      const cw = Math.floor((W - 64 - (robots.length - 1) * gap) / robots.length);
      robots.forEach((r, idx) => {
        const rx = 32 + idx * (cw + gap);
        const rc = r.status === 'FAULT' ? '#ef4444' : r.status === 'MAINT' ? '#38bdf8' : r.status === 'STOP' ? '#f59e0b' : r.temp >= T_ALARM - 10 ? '#f59e0b' : '#22c55e';
        ctx.fillStyle = '#15202e';
        rr(ctx, rx, 256, cw, 240, 14);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.11)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Barra lateral de estado
        ctx.fillStyle = rc;
        rr(ctx, rx, 256, 7, 240, 3);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 30px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(r.id, rx + 22, 272);

        ctx.fillStyle = rc;
        ctx.font = '700 21px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(r.status === 'FAULT' ? 'AVERÍA' : r.status === 'MAINT' ? 'MANT.' : r.status === 'STOP' ? 'PARADO' : 'OK', rx + cw - 20, 277);
        ctx.textAlign = 'left';

        const rows = [
          ['Temp.', `${r.temp.toFixed(1)} °C`, r.temp >= T_ALARM ? '#ef4444' : '#f8fafc'],
          ['Desgaste', `${Math.round(r.wear * 100)} %`, r.wear >= 0.85 ? '#ef4444' : '#f8fafc'],
          ['Vida útil', r.rul > 9999 ? '>9999 h' : `${r.rul} h`, '#cbd5e1'],
          ['Vel / Int', `${Math.round(r.speed * 100)}% · ${r.current.toFixed(1)} A`, '#38bdf8'],
        ];
        rows.forEach(([k, v, vc], ri) => {
          const ry = 324 + ri * 41;
          ctx.fillStyle = '#94a8be';
          ctx.font = '600 21px "Segoe UI", system-ui, sans-serif';
          ctx.fillText(k, rx + 22, ry);
          ctx.fillStyle = vc;
          ctx.font = '700 23px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(v, rx + cw - 20, ry);
          ctx.textAlign = 'left';
        });
      });

      kvCard(ctx, 32, 514, 308, 96, 'CICLO MEDIO', avgC, '#38bdf8');
      kvCard(ctx, 358, 514, 308, 96, 'ÚLTIMO CICLO', lastC, '#f1f5f9');
      kvCard(ctx, 684, 514, 308, 96, 'UDS. TURNO', tk.hud?.shiftUnits ?? 0, '#22c55e');
    } else if (zoneId === 'PAL') {
      const pal = tk.logistics?.pal || {};
      const p0 = pal.pallets?.[0];
      const p1 = pal.pallets?.[1];
      kvCard(ctx, 32, 260, 470, 126, 'PALÉ A', p0?.present ? `${p0.items} uds · ${Math.round((p0.wrap || 0) * 100)}% film` : 'Vacío', p0?.ready ? '#22c55e' : '#f1f5f9');
      kvCard(ctx, 522, 260, 470, 126, 'PALÉ B', p1?.present ? `${p1.items} uds · ${Math.round((p1.wrap || 0) * 100)}% film` : 'Vacío', p1?.ready ? '#22c55e' : '#f1f5f9');
      kvCard(ctx, 32, 408, 308, 118, 'ESTADO ROBOT', pal.state || 'LISTO', '#38bdf8');
      kvCard(ctx, 358, 408, 308, 118, 'CICLO MEDIO', avgC, '#f1f5f9');
      kvCard(ctx, 684, 408, 308, 118, 'UDS. TURNO', tk.hud?.shiftUnits ?? 0, '#22c55e');
    } else {
      const dryPad = tk.logistics?.dryPad || {};
      kvCard(ctx, 32, 260, 470, 126, 'MESA ENTRADA (SECOS)', `${dryPad.boards || 0} tablas${dryPad.species ? ` (${dryPad.species})` : ''}`, '#f1f5f9');
      kvCard(ctx, 522, 260, 470, 126, 'FASE LÍNEA', tk.line?.phase || '—', '#38bdf8');
      kvCard(ctx, 32, 408, 308, 118, 'CICLO MEDIO', avgC, '#38bdf8');
      kvCard(ctx, 358, 408, 308, 118, 'ÚLTIMO CICLO', lastC, '#f1f5f9');
      kvCard(ctx, 684, 408, 308, 118, 'BANDEJAS', `${tk.line?.trays?.filter(Boolean).length || 0}`, '#22c55e');
    }
    return statusColor;
  }

  // ── Aserradero (ASE) ───────────────────────────────────────────────────────
  if (zoneId === 'ASE') {
    const L = tk.logistics || {};
    const saw = L.saw || {};
    const qAlert = Object.values(L.quarantine || {}).some(Boolean);
    if (qAlert) { statusText = 'CUARENTENA'; statusColor = '#ef4444'; }
    else if (saw.state && saw.state !== 'IDLE') { statusText = 'ASERRANDO'; statusColor = '#22c55e'; }
    else { statusText = 'EN ESPERA'; statusColor = '#f59e0b'; }
    statusPill(ctx, W - 32, 34, statusText, statusColor);

    kvCard(ctx, 32, 136, 470, 132, 'SIERRA PRINCIPAL', `${saw.state || 'IDLE'}${saw.species ? ` · ${saw.species}` : ''}`, statusColor);
    kvCard(ctx, 522, 136, 470, 132, 'CAMIÓN TRONCOS', `${L.logTruck?.state || '—'} (${L.logTruck?.logs ?? 0} troncos)`, '#38bdf8');
    kvCard(ctx, 32, 290, 308, 132, 'MESA ENTRADA', `${L.deck?.length || 0} troncos`, '#f1f5f9');
    kvCard(ctx, 358, 290, 308, 132, 'SALIDA TABLAS', `${L.outfeed?.length || 0} tablas`, '#f1f5f9');
    kvCard(ctx, 684, 290, 308, 132, 'PILA VERDE', `${L.greenPad?.layers || 0} capas`, '#22c55e');
    kvCard(ctx, 32, 444, 470, 132, 'ASPERSORES PATIO', Object.values(L.sprinklers || {}).some(Boolean) ? 'ACTIVOS' : 'APAGADOS', '#38bdf8');
    kvCard(ctx, 522, 444, 470, 132, 'APILADOR', L.stacker?.state || 'IDLE', '#f1f5f9');
    return statusColor;
  }

  // ── Secadero (KILN) ────────────────────────────────────────────────────────
  if (zoneId === 'KILN') {
    const kiln = tk.logistics?.kiln || {};
    const stacks = kiln.stacks || [];
    if (kiln.down) { statusText = 'ALARMA'; statusColor = '#ef4444'; }
    else if (stacks.length > 0) { statusText = 'SECANDO'; statusColor = '#22c55e'; }
    else { statusText = 'VACÍO'; statusColor = '#f59e0b'; }
    statusPill(ctx, W - 32, 34, statusText, statusColor);

    if (stacks.length === 0) {
      kvCard(ctx, 32, 140, W - 64, 150, 'CÁMARA DE SECADO', 'Sin lotes cargados en cámara', '#94a3b8');
    } else {
      stacks.slice(0, 2).forEach((s, idx) => {
        const y = 136 + idx * 160;
        kvCard(
          ctx, 32, y, W - 64, 142,
          `LOTE ${idx + 1} · ${s.species?.toUpperCase() || 'MADERA'} (${s.boards} tablas)`,
          `Humedad ${s.mc}% · Restante ${fmtSec(s.left)} · Cal. ${Math.round((s.q ?? 1) * 100)}%`,
          s.mc <= 12.5 ? '#22c55e' : '#38bdf8',
        );
      });
    }
    kvCard(ctx, 32, 468, 470, 126, 'PUERTA ENTRADA / SALIDA', `${Math.round((kiln.doorIn || 0) * 100)}% / ${Math.round((kiln.doorOut || 0) * 100)}%`, '#f1f5f9');
    kvCard(ctx, 522, 468, 470, 126, 'ESTADO CÁMARA', kiln.down ? 'FALLO TÉRMICO' : 'NOMINAL', kiln.down ? '#ef4444' : '#22c55e');
    return statusColor;
  }

  // ── Secos climatizado (SEC) ────────────────────────────────────────────────
  if (zoneId === 'SEC') {
    const sec = tk.logistics?.sec || [];
    const used = sec.filter(Boolean).length;
    const boards = sec.reduce((a, s) => a + (s?.boards || 0), 0);
    statusText = used > 0 ? 'CON STOCK' : 'VACÍO';
    statusColor = used > 0 ? '#22c55e' : '#f59e0b';
    statusPill(ctx, W - 32, 34, statusText, statusColor);

    const air = tk.hud?.air || {};
    kvCard(ctx, 32, 146, 470, 142, 'HUECOS OCUPADOS', `${used} / ${sec.length || 6}`, '#38bdf8');
    kvCard(ctx, 522, 146, 470, 142, 'TABLAS SECAS TOTAL', `${boards} uds`, '#22c55e');
    kvCard(ctx, 32, 316, 308, 142, 'TEMP. EXT.', air.tExt != null ? `${air.tExt.toFixed(1)} °C` : '—', '#f1f5f9');
    kvCard(ctx, 358, 316, 308, 142, 'HUMEDAD EXT.', air.hrExt != null ? `${Math.round(air.hrExt)} %` : '—', '#f1f5f9');
    kvCard(ctx, 684, 316, 308, 142, 'EMC CUBIERTO', air.emcCov != null ? `${air.emcCov.toFixed(1)} %` : '—', '#38bdf8');
    return statusColor;
  }

  // ── Almacén (ALM) ──────────────────────────────────────────────────────────
  if (zoneId === 'ALM') {
    const slots = Object.values(sceneState?.slots || {});
    const filled = slots.filter(Boolean);
    const units = filled.reduce((a, s) => a + (s?.units || 0), 0);
    statusPill(ctx, W - 32, 34, 'OPERATIVO', '#22c55e');

    kvCard(ctx, 32, 146, 470, 152, 'PALÉS EN ESTANTERÍA', `${filled.length} / ${slots.length || 14}`, '#38bdf8');
    kvCard(ctx, 522, 146, 470, 152, 'UNIDADES ALMACENADAS', `${units} uds`, '#22c55e');
    kvCard(ctx, 32, 326, 470, 152, 'PEDIDOS ABIERTOS', `${tk.hud?.openOrders ?? 0}`, '#f1f5f9');
    kvCard(ctx, 522, 326, 470, 152, 'OFERTAS PENDIENTES', `${tk.hud?.offers ?? 0}`, '#f59e0b');
    return '#22c55e';
  }

  // ── Muelle de expedición (DOCK) ────────────────────────────────────────────
  if (zoneId === 'DOCK') {
    const tr = tk.logistics?.truck || {};
    statusText = tr.state === 'LOADING' ? 'CARGANDO' : tr.state === 'GONE' ? 'EN RUTA' : 'EN MUELLE';
    statusColor = tr.state === 'LOADING' ? '#38bdf8' : '#22c55e';
    statusPill(ctx, W - 32, 34, statusText, statusColor);

    kvCard(ctx, 32, 146, 470, 152, 'ESTADO CAMIÓN', tr.state || '—', statusColor);
    kvCard(ctx, 522, 146, 470, 152, 'PALÉS CARGADOS', `${tr.pallets?.length ?? 0}`, '#38bdf8');
    kvCard(ctx, 32, 326, 470, 152, 'VENTAS HOY', `${tk.hud?.sales ?? 0} €`, '#22c55e');
    kvCard(ctx, 522, 326, 470, 152, 'PEDIDOS ABIERTOS', `${tk.hud?.openOrders ?? 0}`, '#f1f5f9');
    return statusColor;
  }

  // ── Base AGV (AGVB) ────────────────────────────────────────────────────────
  if (zoneId === 'AGVB') {
    const agvs = tk.logistics?.agvs || [];
    statusPill(ctx, W - 32, 34, `${agvs.length} VEHÍCULOS`, '#38bdf8');
    agvs.slice(0, 4).forEach((a, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 32 + col * 490;
      const y = 140 + row * 214;
      const bc = a.battery < 25 ? '#ef4444' : a.battery < 50 ? '#f59e0b' : '#22c55e';
      kvCard(ctx, x, y, 470, 192, `${a.label || a.id} · ${a.state}`, `Bat. ${Math.round(a.battery)}% · ${String(a.mission || 'En espera').slice(0, 20)}`, bc);
    });
    return '#38bdf8';
  }

  // ── Taller de mantenimiento (MANT) ─────────────────────────────────────────
  if (zoneId === 'MANT') {
    const robots = Object.values(tk.robots || {});
    const faults = robots.filter((r) => r.status === 'FAULT').length;
    const maints = robots.filter((r) => r.status === 'MAINT').length;
    statusText = faults > 0 ? `${faults} AVERÍA(S)` : maints > 0 ? `${maints} EN MANT.` : 'NOMINAL';
    statusColor = faults > 0 ? '#ef4444' : maints > 0 ? '#38bdf8' : '#22c55e';
    statusPill(ctx, W - 32, 34, statusText, statusColor);

    kvCard(ctx, 32, 146, 470, 152, 'ROBOTS EN AVERÍA', `${faults}`, faults > 0 ? '#ef4444' : '#22c55e');
    kvCard(ctx, 522, 146, 470, 152, 'EN MANTENIMIENTO', `${maints}`, '#38bdf8');
    kvCard(ctx, 32, 326, 470, 152, 'TAREAS PENDIENTES', `${tk.hud?.tasks ?? 0}`, '#f59e0b');
    kvCard(ctx, 522, 326, 470, 152, 'PARADAS NO PROG.', `${tk.hud?.unplanned ?? 0}`, tk.hud?.unplanned ? '#ef4444' : '#22c55e');
    return statusColor;
  }

  return statusColor;
}

/** Terminal HMI 3D minimalista (pedestal aluminio + tablet panorámica de alta nitidez). */
export function ZoneProcessScreen({ zoneId }) {
  const pose = SCREEN_POS[zoneId];
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    return { canvas: c, texture: tex };
  }, []);

  const ledRef = useRef(null);
  const lastDraw = useRef(-Math.random() * 0.5);

  useEffect(() => () => texture.dispose(), [texture]);

  useFrame(({ clock }) => {
    if (!pose) return;
    if (clock.elapsedTime - lastDraw.current < 0.5) return;
    lastDraw.current = clock.elapsedTime;
    const ctx = canvas.getContext('2d');
    const ledColor = drawZoneScreen(ctx, zoneId, live.tick, useNet.getState().scene);
    texture.needsUpdate = true;
    if (ledRef.current) {
      ledRef.current.color.set(ledColor);
      ledRef.current.emissive.set(ledColor);
    }
  });

  if (!pose) return null;
  const [x, z, rotY] = pose;

  return (
    <group position={[x, 0, z]} rotation={[0, rotY, 0]}>
      {/* Base lastrada industrial con pernos de anclaje */}
      <mesh position={[0, 0.018, 0]} receiveShadow castShadow>
        <boxGeometry args={[0.52, 0.036, 0.42]} />
        <meshStandardMaterial color="#1f2630" metalness={0.72} roughness={0.32} />
      </mesh>
      <mesh position={[0, 0.055, -0.05]} castShadow>
        <cylinderGeometry args={[0.075, 0.095, 0.05, 16]} />
        <meshStandardMaterial color="#334155" metalness={0.8} roughness={0.28} />
      </mesh>
      {/* Mástil esbelto de aluminio anodizado */}
      <mesh position={[0, 0.72, -0.05]} castShadow>
        <cylinderGeometry args={[0.036, 0.042, 1.38, 18]} />
        <meshStandardMaterial color="#a6b0bc" metalness={0.85} roughness={0.22} />
      </mesh>
      {/* Soporte articulado trasero */}
      <mesh position={[0, 1.44, -0.02]} castShadow>
        <boxGeometry args={[0.28, 0.16, 0.07]} />
        <meshStandardMaterial color="#252d38" metalness={0.74} roughness={0.32} />
      </mesh>

      {/* Tablet / Pantalla HMI extrafina (tamaño panorámico legible en Quest 3) */}
      <group position={[0, 1.56, 0.02]} rotation={[-0.14, 0, 0]}>
        {/* Marco exterior de aluminio cepillado */}
        <mesh castShadow>
          <boxGeometry args={[1.68, 1.07, 0.034]} />
          <meshStandardMaterial color="#cfd5dc" metalness={0.86} roughness={0.22} />
        </mesh>
        {/* Bisel frontal negro mate */}
        <mesh position={[0, 0, 0.008]}>
          <boxGeometry args={[1.62, 1.01, 0.024]} />
          <meshStandardMaterial color="#10161e" metalness={0.38} roughness={0.36} />
        </mesh>
        {/* Filamento LED superior de estado */}
        <mesh position={[0, 0.546, 0.004]}>
          <boxGeometry args={[0.66, 0.02, 0.026]} />
          <meshStandardMaterial ref={ledRef} color="#22c55e" emissive="#22c55e" emissiveIntensity={1.5} toneMapped={false} />
        </mesh>
        {/* Panel activo sin z-fighting ni recorte al acercarse en VR */}
        <mesh position={[0, 0, 0.028]} frustumCulled={false}>
          <planeGeometry args={[1.56, 0.975]} />
          <meshBasicMaterial map={texture} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}
