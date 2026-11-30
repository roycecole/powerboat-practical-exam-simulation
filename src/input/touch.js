// 觸控：方向盤（拖著轉，可連續轉多圈）、單桿（上下拖，R／N／D 段落點吸附）、3D 畫面拖曳環視。

import { clamp } from '../util/math.js';
import { LEVER } from './controls.js';

const DETENT = (LEVER.N + LEVER.IDLE) / 2; // 怠速段落點位置

export function attachWheel(el, getWorld, onGrab, onDoubleTap) {
  let last = null, turned = 0, lastTap = 0;
  const angle = (e) => { const r = el.getBoundingClientRect(); return Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))); };
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); last = angle(e); turned = 0; onGrab?.(true); });
  el.addEventListener('pointermove', (e) => {
    if (last == null) return;
    const w = getWorld(); if (!w) return;
    const a = angle(e);
    let d = a - last;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    last = a; turned += Math.abs(d);
    const before = w.controls.wheel, max = w.boat.wheelTurns;
    w.controls.centering = false;
    w.controls.wheel = clamp(w.controls.wheel + d / (Math.PI * 2), -max, max);
    if (Math.abs(w.controls.wheel) >= max && Math.abs(before) < max) w.events.push({ type: 'fullLock', side: w.controls.wheel > 0 ? 'R' : 'L' });
  });
  // 雙擊（兩下輕點、幾乎沒轉動）＝回正
  const end = () => {
    if (last != null && turned < 0.15) { const now = performance.now(); if (now - lastTap < 350) { onDoubleTap?.(); lastTap = 0; } else lastTap = now; } else lastTap = 0;
    last = null; onGrab?.(false);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

export function attachLever(track, getWorld, vibrate) {
  let active = false, lastZone = null;
  const zoneOf = (p) => (Math.abs(p) < LEVER.N ? 'N' : Math.abs(p) <= LEVER.IDLE ? (p > 0 ? 'Di' : 'Ri') : p > 0 ? 'D' : 'R');
  const setFrom = (e) => {
    const w = getWorld(); if (!w) return;
    const r = track.getBoundingClientRect();
    let p = clamp(1 - 2 * (e.clientY - r.top) / r.height, -1, 1);
    // 段落點吸附
    if (Math.abs(p) < LEVER.N) p = 0;
    else if (Math.abs(p) <= LEVER.IDLE) p = Math.sign(p) * DETENT;
    w.controls.lever = p;
    const z = zoneOf(p);
    if (lastZone && z !== lastZone && (z === 'N' || z === 'Di' || z === 'Ri')) vibrate?.(15);
    lastZone = z;
  };
  track.addEventListener('pointerdown', (e) => { e.preventDefault(); track.setPointerCapture(e.pointerId); active = true; setFrom(e); });
  track.addEventListener('pointermove', (e) => { if (active) setFrom(e); });
  const end = () => { active = false; };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
}

/** 在 3D 畫面拖曳環視；雙擊回正視角 */
export function attachLook(el, scene) {
  let last = null;
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0 && e.pointerType === 'mouse') return; last = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (!last) return; scene.lookDrag(e.clientX - last[0], e.clientY - last[1]); last = [e.clientX, e.clientY]; });
  const end = () => { last = null; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => scene.lookReset());
}
