// 由穩定航速反推所需轉速（與 vessel.js 的推力、阻力公式一致，無風無流時成立）。

import { KN, clamp } from '../util/math.js';
import { TUNING } from './vessel.js';

/** @param {object} boat prepareBoat 後的船；@param {number} kn 目標對水速度（節） */
export function rpmForSpeed(boat, kn) {
  const V = Math.max(0, kn) * KN, h = boat.hydro, k = TUNING.thrustLin;
  const need = (h.b + h.airX) * V * V + h.a * V;
  const x = need / h.tMax;
  const q = (-k + Math.sqrt(k * k + 4 * (1 - k) * x)) / (2 * (1 - k));
  return clamp(q * boat.maxRpm, boat.idleRpm, boat.maxRpm);
}
