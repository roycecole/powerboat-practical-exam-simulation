// 90 度轉向的理想航跡：用同一套物理（無風無流、18 節）實際「開」一次，得到這艘船真正會走出來的弧線。
// 自動示範在同一個起點用同樣的方式轉（同樣的轉舵速度、同樣的提早回舵），所以無風無流時會貼著理想路線。

import { prepareBoat, createVessel, forces, integrate, rudderFromWheel } from '../physics/vessel.js';
import { AP_WHEEL_RATE } from '../input/controls.js';
import { angleDiff, clamp, fv, sv, R2D } from '../util/math.js';
import { rpmForSpeed } from '../physics/speed.js';

/** 轉彎時的提早回舵角度（度）：自動示範與理想航跡共用 */
export const turnLead = (rDegPerSec) => 4 + 0.8 * Math.abs(rDegPerSec);
/** 出彎後的航向保持舵量 */
export const holdWheel = (h, target, rDeg) => clamp(angleDiff(h, target) / 6 - 0.32 * rDeg, -3, 3);

const cache = new Map();

/**
 * 右轉 90 度的航跡（本體座標：fwd 往原航向、stbd 往右舷），從開始轉舵的那一點算起。
 * @param {object} rawBoat boats.json 的一艘
 * @param {number} kn 轉彎前的對水速度
 * @returns {{pts:Array<[number,number,number]>, rpm:number}} [fwd, stbd, 航向變化]
 */
export function turnShape(rawBoat, kn = 18) {
  const key = `${rawBoat.name}|${rawBoat.L}|${rawBoat.hp}|${kn}`;
  if (cache.has(key)) return cache.get(key);
  const b = prepareBoat(rawBoat), dt = 1 / 120;
  const s = createVessel({ x: 0, y: 0, h: 0 });
  const zero = [0, 0];
  // 先直線定速：用同樣的油門修正方式跑到 18 節
  let rpm = rpmForSpeed(b, kn), I = 0;
  s.u = kn * 0.5144;
  for (let i = 0; i < 120 * 25; i++) {
    const err = kn - s.u / 0.5144;
    I = clamp(I + err * 60 * dt, -1500, 1500);
    rpm = clamp(rpmForSpeed(b, kn) + 120 * err + I, b.idleRpm, b.maxRpm);
    integrate(b, s, forces(b, s, { gear: 'D', rpm }, 0, zero, zero), dt, zero);
  }
  // 歸零後開始轉：轉舵速度同自動示範，轉到滿舵，接近 90 度依角速度提早回舵，之後保持新航向
  Object.assign(s, { x: 0, y: 0, h: 0, v: 0, r: 0 });
  const target = 90, pts = [[0, 0, 0]];
  let wheel = 0, released = false, tRel = 0, t = 0, dist = 0;
  while (t < 30) {
    const rDeg = s.r * R2D;
    if (!released && Math.abs(angleDiff(s.h, target)) <= turnLead(rDeg) && Math.abs(wheel) >= 2.95) { released = true; tRel = t; }
    const want = released ? holdWheel(s.h, target, rDeg) : 3;
    const d = want - wheel, stepW = AP_WHEEL_RATE * dt;
    wheel = Math.abs(d) <= stepW ? want : wheel + Math.sign(d) * stepW;
    const x0 = s.x, y0 = s.y;
    integrate(b, s, forces(b, s, { gear: 'D', rpm }, rudderFromWheel(b, wheel), zero, zero), dt, zero);
    dist += Math.hypot(s.x - x0, s.y - y0);
    t += dt;
    if (dist >= 0.5) { dist = 0; pts.push([s.y, s.x, angleDiff(0, s.h)]); } // y＝往前、x＝往右
    // 航向接近 90 度（差 4 度內）就結束；之後的直線由下一段路線接手
    if (released && Math.abs(angleDiff(s.h, target)) < 4) { pts.push([s.y, s.x, angleDiff(0, s.h)]); break; }
  }
  const res = { pts, rpm };
  cache.set(key, res);
  return res;
}

/** 把航跡放到場地上：start 起點、h0 原航向、sign＝+1 右轉／−1 左轉 */
export function placeTurn(shape, start, h0, sign) {
  const f = fv(h0), st = sv(h0);
  return shape.pts.map(([a, b, dh]) => ({ x: start[0] + f[0] * a + st[0] * b * sign, y: start[1] + f[1] * a + st[1] * b * sign, h: ((h0 + sign * dh) % 360 + 360) % 360 }));
}
