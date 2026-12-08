// Mano o mando junto a la madera en las gafas: tarjeta flotante con su humedad y aviso háptico.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { SPECIES, PRODUCTS, MC_TARGET, WOOD } from '../../../shared/config.js';
import { live, useNet } from '../../net/client.js';

const NEAR = 0.15;
const FAR = 0.3;
const LINGER = 1.2;
const PIN_DURATION = 6.0;
const RAY_MAX_DIST = 28;
const JOINTS = ['index-finger-tip', 'middle-finger-metacarpal'];
const W = 768;
const H = 360;
const TMP_HIT = new THREE.Vector3();
const TMP_CAM = new THREE.Vector3();
const TMP_DIR = new THREE.Vector3();

const n1 = (v) => Number(v).toLocaleString('es-ES', { maximumFractionDigits: 1 });
const n0 = (v) => Math.round(Number(v)).toLocaleString('es-ES');
const hours = (h) => (h >= 48 ? 'más de 48 h' : `${n1(h < 10 ? h : Math.round(h))} h`);
const pct = (q) => `${Math.round((q ?? 1) * 100)} %`;
const spName = (sp) => SPECIES[sp]?.name || 'Madera';
const hasLife = (h) => h !== null && h !== undefined && Number.isFinite(h);
const mcText = (mc, f = n1) => (mc === null || mc === undefined ? 'Humedad —' : `Humedad ${f(mc)} %`);

function riskColor(life, q) {
  if (hasLife(life)) return life < 8 ? '#ef4444' : life < 24 ? '#f59e0b' : '#22c55e';
  const v = q ?? 1;
  return v < 0.7 ? '#ef4444' : v < 0.85 ? '#f59e0b' : '#22c55e';
}

/** Datos de la pieza marcada con userData.woodProbe, o null si ahora no hay madera. */
export function woodInfo(ref) {
  const lg = live.tick?.logistics;
  const wood = useNet.getState().state?.wood;
  if (!lg || !ref) return null;
  if (ref.kind === 'yard') {
    const logs = lg.yard?.[ref.sp] || 0;
    if (!logs) return null;
    const lots = (wood?.lots || []).filter((l) => l.species === ref.sp && l.status === 'PATIO');
    const life = lots.length ? Math.min(...lots.map((l) => (hasLife(l.life) ? l.life : 1e9))) : null;
    const lifeOk = hasLife(life) && life < 1e9 ? life : null;
    return {
      title: `${spName(ref.sp)} · patio de troncos`,
      value: mcText(lg.yardMc?.[ref.sp], n0),
      lines: [
        `${lots.length || '—'} lotes · ${logs} troncos${lg.sprinklers?.[ref.sp] ? ' · riego encendido' : ''}`,
        lifeOk !== null ? `Aguanta ${hours(lifeOk)} antes de perder calidad` : `Calidad ${pct(lg.yardQ?.[ref.sp])}`,
      ],
      color: riskColor(lifeOk, lg.yardQ?.[ref.sp]),
    };
  }
  if (ref.kind === 'green') {
    const g = lg.greenPad;
    if (!g?.layers) return null;
    return {
      title: `Pila verde · ${spName(g.species).toLowerCase()}`,
      value: mcText(g.mc, n0),
      lines: ['Recién aserrada, espera al secadero', `Calidad ${pct(g.q)} · el secadero la baja al ${MC_TARGET} %`],
      color: riskColor(null, g.q),
    };
  }
  if (ref.kind === 'kiln') {
    const s = lg.kiln?.stacks?.[ref.i];
    if (!s) return null;
    const drying = s.left > 0;
    const ws = wood?.kilnStacks?.find((x) => x.id === s.id);
    return {
      title: `${s.id} · ${spName(s.species).toLowerCase()} · ${drying ? 'secando' : 'seca'}`,
      value: mcText(s.mc),
      lines: drying
        ? [`Faltan ${Math.max(1, Math.round(s.left / 60))} min de secado`, `Objetivo de secado: ${MC_TARGET} %`]
        : [`${s.boards} tablas · calidad ${pct(s.q)}`, hasLife(ws?.life) ? `Bajo cubierta aguanta ${hours(ws.life)}` : 'Esperando a la carretilla'],
      color: drying ? '#38bdf8' : riskColor(ws?.life, s.q),
    };
  }
  if (ref.kind === 'sec') {
    const s = lg.sec?.[ref.i];
    if (!s) return null;
    const ws = wood?.sec?.find((x) => x?.id === s.id);
    return {
      title: `${s.id} · ${spName(s.species).toLowerCase()} · almacén de secos`,
      value: mcText(s.mc ?? ws?.mc),
      lines: [`${s.boards} tablas · calidad ${pct(s.q)}`, hasLife(ws?.life) ? `A 18 °C y 52 % aguanta ${hours(ws.life)}` : 'Clima controlado: 18 °C y 52 %'],
      color: riskColor(ws?.life, s.q),
    };
  }
  if (ref.kind === 'dryPad') {
    const p = lg.dryPad;
    if (!p?.boards) return null;
    return {
      title: `Entrada de la cepilladora · ${spName(p.species).toLowerCase()}`,
      value: mcText(p.mc),
      lines: [`${p.boards} tablas secas · calidad ${pct(p.q)}`, `Objetivo de secado: ${MC_TARGET} %`],
      color: riskColor(null, p.q),
    };
  }
  if (ref.kind === 'logTruck') {
    const sp = lg.logTruck?.logs?.[0];
    if (!sp || !lg.logTruck?.logs?.length) return null;
    const mc = WOOD[sp]?.mc0 ?? 85;
    return {
      title: `Camión de troncos · ${spName(sp).toLowerCase()}`,
      value: mcText(mc, n0),
      lines: [`${lg.logTruck.logs.length} troncos recién llegados`, 'Madera verde en descarga hacia el patio'],
      color: '#38bdf8',
    };
  }
  if (ref.kind === 'logGantry') {
    const sp = lg.logGantry?.carrying;
    if (!sp) return null;
    const mc = lg.yardMc?.[sp] ?? WOOD[sp]?.mc0 ?? 85;
    return {
      title: `Tronco en grúa · ${spName(sp).toLowerCase()}`,
      value: mcText(mc, n0),
      lines: [lg.logGantry?.state || 'En traslado hacia la sierra', `Calidad ${pct(lg.yardQ?.[sp])}`],
      color: riskColor(null, lg.yardQ?.[sp]),
    };
  }
  if (ref.kind === 'saw') {
    const sp = lg.saw?.species || lg.deck;
    if (!sp) return null;
    const mc = lg.yardMc?.[sp] ?? WOOD[sp]?.mc0 ?? 85;
    return {
      title: `Sierra principal · ${spName(sp).toLowerCase()}`,
      value: mcText(mc, n0),
      lines: [lg.saw?.state === 'CUT' ? 'Cortando tronco en 5 capas apiladas' : 'Tronco preparado en carro de corte', `Calidad ${pct(lg.yardQ?.[sp])}`],
      color: riskColor(null, lg.yardQ?.[sp]),
    };
  }
  if (ref.kind === 'outfeed' || ref.kind === 'stacker') {
    const sp = ref.kind === 'outfeed' ? (lg.outfeed || (lg.saw?.state === 'CUT' ? lg.saw.species : null)) : lg.stacker?.carrying;
    if (!sp) return null;
    const mc = lg.yardMc?.[sp] ?? WOOD[sp]?.mc0 ?? 85;
    return {
      title: `${ref.kind === 'outfeed' ? 'Salida aserradero' : 'Pórtico apilador'} · ${spName(sp).toLowerCase()}`,
      value: mcText(mc, n0),
      lines: ['5 capas de madera verde recién aserradas', `El secadero la bajará al ${MC_TARGET} %`],
      color: riskColor(null, lg.yardQ?.[sp]),
    };
  }
  if (ref.kind === 'agv') {
    const a = lg.agvs?.find((x) => x.id === ref.id);
    const ld = a?.load;
    if (!ld) return null;
    if (ld.kind === 'stack') {
      return {
        title: `${a.id} · lleva una pila ${ld.dry ? 'seca' : 'verde'}`,
        value: mcText(ld.mc, ld.dry ? n1 : n0),
        lines: [`${spName(ld.species)} · ${ld.boards} tablas · calidad ${pct(ld.q)}`, ld.dry ? `Objetivo de secado: ${MC_TARGET} %` : 'Camino del secadero'],
        color: riskColor(null, ld.q),
      };
    }
    if (ld.kind === 'pallet' && ld.pallet) {
      const p = ld.pallet;
      return {
        title: `${a.id} · palé ${p.id || ''} (${spName(p.species).toLowerCase()})`,
        value: mcText(MC_TARGET),
        lines: [`${p.units || ''} ${PRODUCTS[p.product]?.unit || 'uds'} · madera seca estabilizada`, 'Producto terminado listo para expedición'],
        color: '#22c55e',
      };
    }
    return null;
  }
  if (ref.kind === 'tray') {
    const tray = (live.tick?.line?.trays || []).find((t) => t && t.uid === ref.uid);
    if (!tray) return null;
    const mc = lg.dryPad?.species === tray.species && lg.dryPad?.mc != null ? lg.dryPad.mc : MC_TARGET;
    return {
      title: `${PRODUCTS[tray.product]?.short || tray.product} · ${spName(tray.species).toLowerCase()}`,
      value: mcText(mc),
      lines: ['Pieza seca en línea de fabricación', `Estabilizada en objetivo (${MC_TARGET} %)`],
      color: '#22c55e',
    };
  }
  if (ref.kind === 'palStation') {
    const p = lg.pal?.pallets?.[ref.index];
    if (!p?.present || !p.items?.length) return null;
    const first = p.items[0];
    return {
      title: `Paletizado · ${spName(first.species).toLowerCase()}`,
      value: mcText(MC_TARGET),
      lines: [`${p.items.length} uds de ${PRODUCTS[first.product]?.short?.toLowerCase() || first.product}`, `Madera seca estabilizada (${MC_TARGET} %)`],
      color: '#22c55e',
    };
  }
  if (ref.kind === 'warehouse') {
    const p = live.scene?.slots?.[ref.slotKey];
    if (!p) return null;
    return {
      title: `Almacén · ${p.id || ''} (${spName(p.species).toLowerCase()})`,
      value: mcText(MC_TARGET),
      lines: [`${p.units || ''} ${PRODUCTS[p.product]?.unit || 'uds'} · producto terminado`, `Madera seca controlada (${MC_TARGET} %)`],
      color: '#22c55e',
    };
  }
  return null;
}

function drop(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.6);
  ctx.bezierCurveTo(x + r * 0.2, y - r, x + r, y - r * 0.2, x + r, y + r * 0.25);
  ctx.arc(x, y + r * 0.25, r, 0, Math.PI);
  ctx.bezierCurveTo(x - r, y - r * 0.2, x - r * 0.2, y - r, x, y - r * 1.6);
  ctx.fill();
}

function draw(ctx, info) {
  const font = '"Segoe UI", Roboto, Arial, sans-serif';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(9,15,25,0.94)';
  ctx.beginPath();
  ctx.roundRect(4, 4, W - 8, H - 8, 34);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = info.color;
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 34px ${font}`;
  ctx.fillText(info.title, 36, 52, W - 72);
  drop(ctx, 66, 142, 24, info.color);
  ctx.fillStyle = info.color;
  ctx.font = `800 76px ${font}`;
  ctx.fillText(info.value, 110, 140, W - 146);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `500 32px ${font}`;
  info.lines.forEach((l, i) => ctx.fillText(l, 36, 222 + i * 44, W - 72));
  ctx.fillStyle = '#94a3b8';
  ctx.font = `400 22px ${font}`;
  ctx.fillText('Humedad de la madera en base seca', 36, H - 30);
}

const isShown = (o) => {
  for (let c = o; c; c = c.parent) if (!c.visible) return false;
  return true;
};

const tmpBox = new THREE.Box3();
function visibleBox(obj, out) {
  out.makeEmpty();
  obj.updateWorldMatrix(true, true);
  obj.traverseVisible((c) => {
    if (!c.isMesh || !c.geometry) return;
    if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
    out.union(tmpBox.copy(c.geometry.boundingBox).applyMatrix4(c.matrixWorld));
  });
  return out;
}

function pulse(src) {
  try {
    src?.gamepad?.hapticActuators?.[0]?.pulse?.(0.6, 80);
  } catch {
    return;
  }
}

/** Detecta madera por puntero+gatillo desde cualquier mando o por cercanía de la mano (<15 cm). */
export function WoodProbe({ rigRef, probeApiRef }) {
  const { gl, scene, camera } = useThree();
  const card = useRef(null);
  const hands = useRef([]);
  const S = useRef({ targets: [], scanT: 9, boxT: 9, probeT: 9, drawT: 0, cur: null, lost: 0, pinUntil: 0, pinned: false, anchor: new THREE.Vector3(), scale: 1 });
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 16;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    return { canvas: c, texture: t };
  }, []);
  const outline = useMemo(() => {
    const h = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color('#22c55e'));
    h.material.depthTest = false;
    h.material.transparent = true;
    h.renderOrder = 998;
    h.visible = false;
    return h;
  }, []);

  useEffect(() => () => texture.dispose(), [texture]);

  useEffect(() => {
    const rig = rigRef.current;
    if (!rig) return undefined;
    const list = [0, 1].map((i) => {
      const e = { hand: gl.xr.getHand(i), grip: gl.xr.getControllerGrip(i), src: null };
      e.on = (ev) => { e.src = ev.data; };
      e.off = () => { e.src = null; };
      e.hand.addEventListener('connected', e.on);
      e.hand.addEventListener('disconnected', e.off);
      rig.add(e.hand);
      return e;
    });
    hands.current = list;
    window.__gdWoodProbe = {
      current: () => {
        const c = S.current.cur;
        return c ? { kind: c.ref.kind, key: c.key, ...c.info } : null;
      },
      targets: () => S.current.targets.filter((t) => !t.box.isEmpty()).map((t) => ({ key: t.key, min: t.box.min.toArray(), max: t.box.max.toArray() })),
    };
    const refreshTargets = () => {
      const list = [];
      scene.traverse((o) => {
        if (o.userData?.woodProbe) {
          const box = new THREE.Box3();
          if (isShown(o)) visibleBox(o, box);
          list.push({ obj: o, ref: o.userData.woodProbe, box, key: JSON.stringify(o.userData.woodProbe) });
        }
      });
      S.current.targets = list;
    };

    if (probeApiRef) {
      probeApiRef.current = {
        raycastWood(raycaster) {
          if (!S.current.targets.length) refreshTargets();
          let best = null;
          for (const t of S.current.targets) {
            if (!isShown(t.obj)) continue;
            if (t.box.isEmpty()) visibleBox(t.obj, t.box);
            if (t.box.isEmpty()) continue;
            const hit = raycaster.ray.intersectBox(t.box, TMP_HIT);
            if (!hit) continue;
            const dist = raycaster.ray.origin.distanceTo(hit);
            if (dist > RAY_MAX_DIST) continue;
            const info = woodInfo(t.ref);
            if (!info) continue;
            if (!best || dist < best.distance) {
              best = { t, point: hit.clone(), distance: dist, info };
            }
          }
          return best;
        },
        pinTarget(hit, src) {
          if (!hit) return;
          const st = S.current;
          pulse(src);
          st.cur = { key: hit.t.key, ref: hit.t.ref, t: hit.t, info: hit.info };
          st.pinned = true;
          st.pinUntil = performance.now() * 0.001 + PIN_DURATION;
          st.lost = 0;
          st.drawT = -1;
          camera.getWorldPosition(TMP_CAM);
          TMP_DIR.copy(hit.point).sub(TMP_CAM);
          const dist = TMP_DIR.length() || 1;
          TMP_DIR.divideScalar(dist);
          const placeDist = Math.min(1.15, Math.max(0.55, dist * 0.65));
          st.anchor.copy(TMP_CAM).addScaledVector(TMP_DIR, placeDist);
          st.anchor.y = Math.max(st.anchor.y + 0.14, 0.9);
          st.scale = placeDist >= 0.9 ? 1.25 : 1.0;
        },
        clearPin() {
          S.current.pinned = false;
          S.current.pinUntil = 0;
          S.current.cur = null;
        },
      };
    }
    return () => {
      if (probeApiRef) probeApiRef.current = null;
      list.forEach((e) => {
        e.hand.removeEventListener('connected', e.on);
        e.hand.removeEventListener('disconnected', e.off);
        rig.remove(e.hand);
      });
      delete window.__gdWoodProbe;
    };
  }, [camera, gl, probeApiRef, rigRef, scene]);

  useFrame(({ clock }) => {
    const st = S.current;
    const m = card.current;
    if (!m) return;
    if (!gl.xr.isPresenting) {
      if (st.cur) { st.cur = null; m.visible = false; outline.visible = false; }
      return;
    }
    const now = clock.elapsedTime;

    if (now - st.scanT > 1) {
      st.scanT = now;
      const list = [];
      scene.traverse((o) => { if (o.userData?.woodProbe) list.push({ obj: o, ref: o.userData.woodProbe, box: new THREE.Box3(), key: JSON.stringify(o.userData.woodProbe) }); });
      st.targets = list;
      st.boxT = 0;
    }
    if (now - st.boxT > 0.25) {
      st.boxT = now;
      for (const t of st.targets) {
        if (isShown(t.obj)) visibleBox(t.obj, t.box);
        else t.box.makeEmpty();
      }
    }

    if (st.pinned) {
      if (performance.now() * 0.001 > st.pinUntil) {
        st.pinned = false;
        st.cur = null;
      }
    } else if (now - st.probeT > 0.05) {
      st.probeT = now;
      const pts = [];
      for (const e of hands.current) {
        if (e.hand.visible && e.src?.hand) {
          for (const j of JOINTS) {
            const jt = e.hand.joints[j];
            if (jt && jt.visible) pts.push({ p: jt.getWorldPosition(new THREE.Vector3()), src: e.src });
          }
        } else if (e.grip.visible) {
          pts.push({ p: e.grip.getWorldPosition(new THREE.Vector3()), src: e.src });
        }
      }
      let best = null;
      for (const t of st.targets) {
        if (t.box.isEmpty()) continue;
        for (const q of pts) {
          const d = t.box.distanceToPoint(q.p);
          if (!best || d < best.d) best = { t, d, q };
        }
      }
      const keep = st.cur && best && best.t.key === st.cur.key && best.d < FAR;
      if (best && (best.d < NEAR || keep)) {
        const info = woodInfo(best.t.ref);
        if (info) {
          if (!st.cur || st.cur.key !== best.t.key) {
            pulse(best.q.src);
            st.drawT = -1;
          }
          st.cur = { key: best.t.key, ref: best.t.ref, t: best.t, info };
          st.lost = 0;
          st.scale = 1.0;
          best.t.box.clampPoint(best.q.p, st.anchor);
          st.anchor.lerp(best.q.p, 0.5);
          st.anchor.y = Math.max(st.anchor.y, best.q.p.y) + 0.17;
        }
      } else if (st.cur) {
        if (!st.lost) st.lost = now;
        if (now - st.lost > LINGER) st.cur = null;
      }
    }

    if (!st.cur) {
      m.visible = false;
      outline.visible = false;
      return;
    }
    if (now - st.drawT > 0.5) {
      st.drawT = now;
      st.cur.info = woodInfo(st.cur.ref) || st.cur.info;
      draw(canvas.getContext('2d'), st.cur.info);
      texture.needsUpdate = true;
      outline.material.color.set(st.cur.info.color);
    }
    m.visible = true;
    m.scale.setScalar(st.scale || 1);
    m.position.copy(st.anchor);
    m.lookAt(camera.getWorldPosition(TMP_CAM));
    if (isShown(st.cur.t.obj)) visibleBox(st.cur.t.obj, st.cur.t.box);
    outline.box.copy(st.cur.t.box).expandByScalar(0.03);
    outline.visible = !outline.box.isEmpty();
  });

  return (
    <>
      <mesh ref={card} visible={false} renderOrder={999} frustumCulled={false}>
        <planeGeometry args={[0.32, 0.32 * (H / W)]} />
        <meshBasicMaterial map={texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
      </mesh>
      <primitive object={outline} />
    </>
  );
}
