// 船體 3 自由度（縱移 u、橫移 v、平擺 r）操船模型。
// 本體座標：u 向前、v 向右舷、r 順時針（右轉）為正。速度為「對水」速度，位置積分時再加上水流。
// 舷外機以推力向量轉向：方向盤右轉 → 推力把船尾推向左舷 → 船頭右轉；倒車時船尾跟著舵走。

import { KN, D2R, R2D, fv, sv, norm, clamp } from '../util/math.js';

const RHO = 1025, RHO_AIR = 1.225;

/** 可調參數（數值由 tests/tune 校正，見 tests/physics.test.js 的目標值） */
export const TUNING = {
  propEff: 0.55,      // 馬力轉推力效率
  linDragK: 4.0,      // 線性縱向阻力 = linDragK × 二次阻力係數（m/s）
  thrustLin: 0.12,    // 推力曲線（怠速以上）的線性成分
  idleKn: 7.5,        // 怠速進檔（D／R、不加油）的穩定船速（節）；boats.json 可用 idleKn 個別設定
  offPlaneK: 2.2,     // 收油「坐水」：推力撐不住目前船速時多出的減速度 = K ×（船速 − 怠速船速），1/s
  neutralDragK: 0.25, // 數位控制、空檔時螺旋槳不轉、船尾頂水的額外阻力（減速度 = K × 船速，1/s）：7–8 節空檔約 1.5 個船身就停
  offPlaneMax: 4.5,
  spoolK: 1.2,        // 數位控制進檔／加油：船速很快追上這個油門的穩定船速（多出的加速度 = K ×（差距 − spoolGap），1/s）
  spoolMax: 2.5,      // 上限（m/s²）：推到 18 節約 5 秒
  spoolIdleMax: 1.0,  // 進檔怠速（不加油）的上限（m/s²）
  spoolFrom: 1.5,     // 船速超過這個（m/s，往推力方向）才開始作用
  spoolGap: 0.3,      // 最後這段（m/s）交給一般阻力，風流照樣影響穩定船速   // 坐水減速度上限（m/s²）：18 節收到怠速，約 1.5 個船身內掉到 7–8 節
  revDragK: 3.0,      // 倒車時縱向阻力倍數（船尾頂水）
  revThrustEff: 0.6,  // 倒車推力效率
  xp: -0.45,          // 舷外機位置（船長比例，負＝船尾）
  luArea: 0.05, luCLa: 2.5, // 機腳（下齒輪箱）舵力：18 節滿舵半徑約戰略 17 m、168 10 m
  swayLinK: 1.5, swayQuadK: 1.0,
  yawA: 0.012, yawB: 0.015, yawU0: 0.3, yawRRK: 0.5,
  addedMassU: 1.08, addedMassV: 1.6, addedIz: 1.4,
  windCx: 0.6, windCy: 0.9,
  munkK: 0.45,
  clrX: -0.015,       // 船體側向阻力中心在重心後方（×L）：直進較穩，抵銷部分 Munk 力矩        // Munk 力矩比例（船身斜著前進時有轉向橫向的傾向；頂流離岸時幫忙尾開）
};

/** 由 boats.json 的參數推出水動力係數 */
export function prepareBoat(boat, T = TUNING) {
  const vMax = boat.vMaxKn * KN;
  const power = boat.hp * 745.7 * T.propEff;
  const b = power / vMax / (vMax * vMax);
  const a = T.linDragK * b;
  const airX = 0.5 * RHO_AIR * T.windCx * boat.windFrontArea; // 迎面空氣阻力係數
  const tMax = (b + airX) * vMax * vMax + a * vMax;
  // 怠速進檔的推力（tMax 的比例）：讓 D、R 怠速都穩定在 idleKn 左右
  const Vi = (boat.idleKn ?? T.idleKn) * KN;
  const tiD = Math.min(0.5, ((b + airX) * Vi * Vi + a * Vi) / tMax);
  const tiR = Math.min(0.8, ((b * T.revDragK + airX) * Vi * Vi + 2 * a * Vi) / (tMax * T.revThrustEff));
  const m = boat.mass, L = boat.L;
  return {
    ...boat,
    hydro: {
      a, b, tMax, airX, tiD, tiR, Vi,
      mx: m * T.addedMassU,
      my: m * T.addedMassV,
      iz: m * (0.25 * L) ** 2 * T.addedIz,
      xp: T.xp * L,
      lu: 0.5 * RHO * T.luArea * T.luCLa,
      yvLin: 0.5 * RHO * L * boat.draft * T.swayLinK,
      yvQuad: 0.5 * RHO * L * boat.draft * T.swayQuadK,
      nA: T.yawA * m * L, nB: T.yawB * m * L, nU0: T.yawU0,
      nRR: 0.5 * RHO * boat.draft * T.yawRRK * L ** 4 / 32,
      munk: T.munkK * m * (T.addedMassV - T.addedMassU),
      deltaMax: boat.deltaMaxDeg * D2R,
    },
  };
}

export function createVessel(pose) {
  return { x: pose.x, y: pose.y, h: pose.h, u: 0, v: 0, r: 0 };
}

/** 怠速以上的推力曲線：怠速 0、最高轉速 1 */
export function thrustCurve(boat, rpm) {
  const s = clamp((rpm - boat.idleRpm) / (boat.maxRpm - boat.idleRpm), 0, 1), k = TUNING.thrustLin;
  return (1 - k) * s * s + k * s;
}

/** 推力（N）：前進為正、倒車為負、空檔為 0。進檔怠速就有推力（約 idleKn 節），加油再往上加 */
export function thrustOf(boat, engine) {
  if (engine.gear === 'N') return 0;
  const h = boat.hydro, F = thrustCurve(boat, engine.rpm);
  return engine.gear === 'D' ? h.tMax * (h.tiD + (1 - h.tiD) * F) : -h.tMax * TUNING.revThrustEff * (h.tiR + (1 - h.tiR) * F);
}

/** 這個推力在無風無流時的穩定對水船速（m/s，倒車為負） */
export function steadySpeed(boat, thrust) {
  const h = boat.hydro, T = TUNING;
  if (thrust >= 0) { const c = h.b + h.airX; return (-h.a + Math.sqrt(h.a * h.a + 4 * c * thrust)) / (2 * c); }
  const c = h.b * T.revDragK + h.airX, a2 = 2 * h.a;
  return -(-a2 + Math.sqrt(a2 * a2 + 4 * c * -thrust)) / (2 * c);
}

/**
 * 計算本體座標的力與力矩。
 * @returns {{X:number,Y:number,N:number,thrust:number}}
 */
export function forces(boat, s, engine, rudderRad, windWorld, currentWorld) {
  const h = boat.hydro, T = TUNING;
  const u = s.u, v = s.v, r = s.r;
  let X = 0, Y = 0, N = 0;

  // 推力向量
  const thrust = thrustOf(boat, engine);
  X += thrust * Math.cos(rudderRad);
  const yT = -thrust * Math.sin(rudderRad);
  Y += yT; N += h.xp * yT;

  // 機腳舵力（空檔滑行時仍有少量舵效）
  const yLU = -h.lu * rudderRad * u * Math.abs(u);
  Y += yLU; N += h.xp * yLU;

  // 倒車偏尾（右旋槳倒車時船尾偏左舷）
  if (thrust < 0) { const yPW = -boat.propWalk * Math.abs(thrust); Y += yPW; N += h.xp * yPW; }

  // 船體阻力
  X -= u >= 0 ? (h.a * u + h.b * u * u) : (h.a * 2 * u - h.b * T.revDragK * u * u);
  // 空檔：額外阻力，滑不遠
  if (engine.gear === 'N') X -= h.mx * T.neutralDragK * u;
  // 收油坐水：高速時推力撐不住目前船速（收到怠速、空檔、倒車），船尾坐下去、船頭壓水，阻力暴增，
  // 很快掉回怠速船速；推力夠（定速、加速、轉彎掉速）時不作用
  if (u > h.Vi) {
    const need = (h.b + h.airX) * u * u + h.a * u, tIdle = h.tMax * h.tiD;
    const lack = thrust < 0 ? 1 : clamp((need - thrust) / Math.max(1, need - tIdle), 0, 1);
    X -= h.mx * Math.min(T.offPlaneK * (u - h.Vi), T.offPlaneMax) * lack;
  }
  // 數位控制：進檔、加油時船速直接衝到這個推力的穩定船速（不是慢慢爬上去）
  if (thrust !== 0) {
    const Vss = steadySpeed(boat, thrust), gap = Math.abs(Vss) - Math.sign(thrust) * u - T.spoolGap;
    const aMax = T.spoolIdleMax + (T.spoolMax - T.spoolIdleMax) * Math.min(1, 4 * thrustCurve(boat, engine.rpm));
    // 靠岸、離岸那種低速（< 1.2 m/s）不作用，維持細膩的低速操船；約 2.2 m/s（4 節多）起全額
    const fade = clamp((Math.sign(thrust) * u - T.spoolFrom) / 1.0, 0, 1) * clamp(1 - Math.abs(r) / 0.12, 0, 1); // 轉彎掉速照舊（不補回來，迴轉半徑不變）
    if (gap > 0) X += Math.sign(thrust) * h.mx * Math.min(T.spoolK * gap, aMax) * fade;
  }
  const yH = -(h.yvLin * (Math.abs(u) + 0.5) * v + h.yvQuad * v * Math.abs(v));
  Y += yH; N += T.clrX * boat.L * yH;
  N -= (h.nA * (Math.abs(u) + h.nU0) + h.nB * u * u) * r + h.nRR * r * Math.abs(r);
  N -= h.munk * u * v;

  // 風：相對於船的視風（對地）
  const f = fv(s.h), st = sv(s.h);
  const vgx = u * f[0] + v * st[0] + currentWorld[0];
  const vgy = u * f[1] + v * st[1] + currentWorld[1];
  const ax = windWorld[0] - vgx, ay = windWorld[1] - vgy;
  const aF = ax * f[0] + ay * f[1], aS = ax * st[0] + ay * st[1];
  const aMag = Math.hypot(ax, ay);
  const wX = 0.5 * RHO_AIR * T.windCx * boat.windFrontArea * aF * aMag;
  const wY = 0.5 * RHO_AIR * T.windCy * boat.windLatArea * aS * aMag;
  X += wX; Y += wY; N += boat.windCE * boat.L * wY;

  return { X, Y, N, thrust };
}

/** 積分一步（半隱式 Euler） */
export function integrate(boat, s, F, dt, currentWorld) {
  const h = boat.hydro;
  const du = F.X / h.mx + s.v * s.r;
  const dv = F.Y / h.my - s.u * s.r;
  const dr = F.N / h.iz;
  s.u += du * dt;
  s.v += dv * dt;
  s.r += dr * dt;
  s.h = norm(s.h + s.r * R2D * dt);
  const f = fv(s.h), st = sv(s.h);
  s.x += (s.u * f[0] + s.v * st[0] + currentWorld[0]) * dt;
  s.y += (s.u * f[1] + s.v * st[1] + currentWorld[1]) * dt;
}

/** 對地速度向量 */
export function groundVelocity(s, currentWorld) {
  const f = fv(s.h), st = sv(s.h);
  return [s.u * f[0] + s.v * st[0] + currentWorld[0], s.u * f[1] + s.v * st[1] + currentWorld[1]];
}

/** 船體外形點（本體座標：前、右舷），供碰撞與繪圖 */
export function hullPoints(boat) {
  // 船頭用圓弧外形（半寬 ∝ √t），貼著碼頭轉時接觸點會順著船頭滑動，不會整面卡住
  if (boat._hull) return boat._hull;
  const L2 = boat.L / 2, B2 = boat.B / 2, Lt = boat.B * 1.0, ts = [0.1, 0.3, 0.55, 0.8, 1];
  const stb = ts.map((t) => [L2 - Lt * t, B2 * Math.sqrt(t)]);
  const pts = [[L2, 0], ...stb, [0, B2], [-L2, B2], [-L2, -B2], [0, -B2], ...stb.slice().reverse().map(([x, y]) => [x, -y])];
  Object.defineProperty(boat, '_hull', { value: pts, enumerable: false });
  return pts;
}

export const rudderFromWheel = (boat, wheelTurns) => clamp(wheelTurns / boat.wheelTurns, -1, 1) * boat.hydro.deltaMax;
