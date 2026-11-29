// 風（含陣風）與水流。
// 場地座標的 +y 指向真實方位 plusYBearing（美堤碼頭為 196°）。
// 風向用真實羅經「來向」，水流用「頂流方向」決定：'flood'（右靠・漲潮）水往上游 −x，'ebb'（左靠・退潮）水往下游 +x。

import { KN, fv, gauss, rng, clamp } from '../util/math.js';

export function createEnvironment(opts = {}, site = { plusYBearing: 196 }) {
  return {
    site,
    tide: opts.tide ?? 'flood',
    currentKn: opts.currentKn ?? 0.8,
    windFromDeg: opts.windFromDeg ?? 45,   // 真實羅經來向
    windKn: opts.windKn ?? 8,
    gustPct: opts.gustPct ?? 20,
    nearDockSlow: opts.nearDockSlow ?? true,
    // 陣風狀態（OU 過程）
    gSpeed: 0,
    gDir: 0,
    rand: rng(opts.seed ?? 7),
  };
}

/** 真實羅經方位 → 場地座標航向 */
export const realToCourse = (env, bearing) => bearing - env.site.plusYBearing;
/** 場地座標航向 → 真實羅經方位 */
export const courseToReal = (env, h) => ((h + env.site.plusYBearing) % 360 + 360) % 360;

export function updateEnvironment(env, dt) {
  const tau = 6; // 陣風變化時間尺度（秒）
  const k = Math.sqrt(2 * dt / tau);
  env.gSpeed += -env.gSpeed * dt / tau + k * gauss(env.rand);
  env.gDir += -env.gDir * dt / tau + k * gauss(env.rand);
  env.gSpeed = clamp(env.gSpeed, -2.5, 2.5);
  env.gDir = clamp(env.gDir, -2.5, 2.5);
}

/** 目前的風速向量（m/s，場地座標，指向風吹去的方向） */
export function windVector(env) {
  const speed = Math.max(0, env.windKn * KN * (1 + (env.gustPct / 100) * env.gSpeed * 0.6));
  const toCourse = realToCourse(env, env.windFromDeg + 180 + env.gDir * 4);
  const d = fv(toCourse);
  return [d[0] * speed, d[1] * speed];
}

/** 某位置的水流向量（m/s） */
export function currentAt(env, x, y) {
  const dir = env.tide === 'flood' ? -1 : 1;
  let s = env.currentKn * KN;
  // 浮動碼頭旁水流被擋住：8 m 內流速遞減到兩成
  if (env.nearDockSlow && y < 8) s *= 0.2 + 0.8 * Math.max(0, y) / 8;
  return [dir * s, 0];
}
