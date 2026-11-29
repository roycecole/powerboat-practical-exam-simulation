// 場地座標：x 右、y 上；航向（heading）以度表示，0＝+y，順時針為正。

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
export const KN = 0.514444; // 1 節 = 0.514444 m/s

export const norm = (h) => ((h % 360) + 360) % 360;
/** 兩個航向的差（b − a），結果在 −180..180 */
export const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;

/** 船頭方向單位向量 */
export const fv = (h) => [Math.sin(h * D2R), Math.cos(h * D2R)];
/** 右舷方向單位向量 */
export const sv = (h) => [Math.cos(h * D2R), -Math.sin(h * D2R)];

export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const len = (a) => Math.hypot(a[0], a[1]);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const hdg = (dx, dy) => norm(Math.atan2(dx, dy) * R2D);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** 可重現的亂數（mulberry32） */
export function rng(seed = 1) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** 常態分布亂數 */
export function gauss(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}
