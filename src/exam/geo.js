// 判定用的幾何量：離碼頭距離、與碼頭夾角、對地速度、本體座標換算等。

import { fv, sv, hdg, KN } from '../util/math.js';
import { hullPoints, groundVelocity } from '../physics/vessel.js';

export const bearing = (from, to) => hdg(to[0] - from[0], to[1] - from[1]);
export const distP = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** 世界座標點 → 本體座標（fwd 向前、stbd 向右舷） */
export function toLocal(s, p) {
  const f = fv(s.h), st = sv(s.h), d = [p[0] - s.x, p[1] - s.y];
  return { fwd: d[0] * f[0] + d[1] * f[1], stbd: d[0] * st[0] + d[1] * st[1] };
}

export function metrics(w) {
  const s = w.vessel, b = w.boat, o = w.route.obj;
  const f = fv(s.h), st = sv(s.h);
  const pts = hullPoints(b).map((p) => [s.x + f[0] * p[0] + st[0] * p[1], s.y + f[1] * p[0] + st[1] * p[1]]);
  let dockDist = Infinity;
  for (const p of pts) if (p[0] >= o.dock.x0 && p[0] <= o.dock.x1) dockDist = Math.min(dockDist, p[1]);
  const vg = w.moored ? [0, 0] : groundVelocity(s, w.last.current);
  const sog = Math.hypot(vg[0], vg[1]);
  const bow = [s.x + f[0] * b.L / 2, s.y + f[1] * b.L / 2];
  const stern = [s.x - f[0] * b.L / 2, s.y - f[1] * b.L / 2];
  // 船頭到碼頭邊的距離（船頭在碼頭範圍內才算）
  const bowDock = bow[0] >= o.dock.x0 && bow[0] <= o.dock.x1 ? bow[1] : Infinity;
  // 進岸用：到碼頭邊線的距離（碼頭前後各延伸 30 m，從碼頭端外側斜切進來也算得到）
  const near = (p) => p[0] >= o.dock.x0 - 30 && p[0] <= o.dock.x1 + 30;
  let lineDist = Infinity;
  for (const p of pts) if (near(p)) lineDist = Math.min(lineDist, p[1]);
  const bowLine = near(bow) ? bow[1] : Infinity;
  return {
    f, st, pts, vg, sog, sogKn: sog / KN, bow, stern, bowDock, dockDist, lineDist, bowLine,
    dockAngle: Math.abs((((s.h % 180) + 180) % 180) - 90), // 0＝與碼頭平行
    pos: [s.x, s.y],
  };
}
