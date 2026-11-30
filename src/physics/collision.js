// 碰撞：碼頭／河岸（直線牆）與浮球（固定圓）。以衝量法處理，並回報碰撞速度。

import { fv, sv } from '../util/math.js';
import { hullPoints } from './vessel.js';

// 碰墊接觸很柔軟：反彈係數低；0.12 m/s 以下的輕靠不回報（評分門檻 0.3 m/s，紅框提示門檻 0.2 m/s）
const RESTITUTION = 0.12, FRICTION = 0.3, MIN_REPORT = 0.12;

function worldPoint(s, p) {
  const f = fv(s.h), st = sv(s.h);
  return [s.x + f[0] * p[0] + st[0] * p[1], s.y + f[1] * p[0] + st[1] * p[1]];
}

/** 對一個接觸點施加衝量。n 為把船推開的單位法向量。回傳碰撞前的法向接近速度（m/s）。 */
function applyContact(boat, s, cp, n, pen, currentWorld) {
  const h = boat.hydro;
  const m = boat.mass;
  const f = fv(s.h), st = sv(s.h);
  const R = [cp[0] - s.x, cp[1] - s.y];
  // 對地速度（含旋轉）。順時針 r：接觸點速度 = V + r × (Ry, −Rx)
  const vg = [s.u * f[0] + s.v * st[0] + currentWorld[0], s.u * f[1] + s.v * st[1] + currentWorld[1]];
  const vp = [vg[0] + s.r * R[1], vg[1] - s.r * R[0]];
  const vn = vp[0] * n[0] + vp[1] * n[1];
  // 位置修正
  s.x += n[0] * pen; s.y += n[1] * pen;
  if (vn >= 0) return 0;
  const c = R[1] * n[0] - R[0] * n[1];
  const j = -(1 + RESTITUTION) * vn / (1 / m + c * c / h.iz);
  let dvx = j * n[0] / m, dvy = j * n[1] / m, dr = j * c / h.iz;
  // 切向摩擦
  const t = [-n[1], n[0]];
  const vt = vp[0] * t[0] + vp[1] * t[1];
  const ct = R[1] * t[0] - R[0] * t[1];
  const jtMax = Math.abs(vt) / (1 / m + ct * ct / h.iz);
  const jt = -Math.sign(vt) * Math.min(FRICTION * j, jtMax);
  dvx += jt * t[0] / m; dvy += jt * t[1] / m; dr += jt * ct / h.iz;
  // 換回本體座標
  s.u += dvx * f[0] + dvy * f[1];
  s.v += dvx * st[0] + dvy * st[1];
  s.r += dr;
  return -vn;
}

/**
 * @param {object} boat prepareBoat 後的船
 * @param {object} s    船的狀態
 * @param {object} obj  route.obj（碼頭範圍、浮球、搜救球）
 * @param {Array}  events
 */
export function resolveCollisions(boat, s, obj, currentWorld, events) {
  const pts = hullPoints(boat).map((p) => worldPoint(s, p));
  let maxDock = 0, maxBuoy = 0, buoyHit = null;

  // 近岸：碼頭範圍內是碼頭邊 y=0，範圍外是河岸 y=bankNearY；對岸 y=bankFarY
  for (const p of pts) {
    const inDock = p[0] >= obj.dock.x0 && p[0] <= obj.dock.x1;
    const wall = inDock ? 0 : obj.bankNearY;
    if (p[1] < wall) maxDock = Math.max(maxDock, applyContact(boat, s, p, [0, 1], wall - p[1], currentWorld));
    if (p[1] > obj.bankFarY) maxDock = Math.max(maxDock, applyContact(boat, s, p, [0, -1], p[1] - obj.bankFarY, currentWorld));
  }

  // 停在碼頭的其他船（矩形障礙物）
  let maxBoat = 0;
  for (const ob of obj.obstacles || []) {
    for (const p of pts) {
      if (p[0] <= ob.x0 || p[0] >= ob.x1 || p[1] <= ob.y0 || p[1] >= ob.y1) continue;
      const pen = [[p[0] - ob.x0, [-1, 0]], [ob.x1 - p[0], [1, 0]], [ob.y1 - p[1], [0, 1]], [p[1] - ob.y0, [0, -1]]].sort((a, b) => a[0] - b[0])[0];
      maxBoat = Math.max(maxBoat, applyContact(boat, s, p, pen[1], pen[0], currentWorld));
    }
  }
  if (maxBoat > MIN_REPORT) events.push({ type: 'collision', target: 'boat', speed: maxBoat });

  // 浮球：船體多邊形各邊與圓
  const balls = [...obj.buoys.map((b, i) => ({ c: b.p, r: b.r, id: 's' + (i + 1) })), { c: obj.M, r: obj.mobR, id: 'mob' }];
  for (const b of balls) {
    let best = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], e = pts[(i + 1) % pts.length];
      const ab = [e[0] - a[0], e[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((b.c[0] - a[0]) * ab[0] + (b.c[1] - a[1]) * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1])));
      const q = [a[0] + ab[0] * t, a[1] + ab[1] * t];
      const d = Math.hypot(q[0] - b.c[0], q[1] - b.c[1]);
      if (!best || d < best.d) best = { d, q };
    }
    if (best && best.d < b.r) {
      let n = [best.q[0] - b.c[0], best.q[1] - b.c[1]];
      const l = Math.hypot(n[0], n[1]) || 1;
      n = [n[0] / l, n[1] / l];
      const sp = applyContact(boat, s, best.q, n, b.r - best.d, currentWorld);
      if (sp > maxBuoy) { maxBuoy = sp; buoyHit = b.id; }
    }
  }

  if (maxDock > MIN_REPORT) events.push({ type: 'collision', target: 'dock', speed: maxDock });
  if (maxBuoy > MIN_REPORT) events.push({ type: 'collision', target: buoyHit === 'mob' ? 'mob' : 'buoy', id: buoyHit, speed: maxBuoy });
}
