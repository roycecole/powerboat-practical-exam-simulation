// 自動駕駛：照口訣一步一步開完十個科目（規格書第 10 章）。
// 只透過操控量（方向盤目標、單桿）開船，和使用者用同一套物理；換檔時會在空檔停頓，避免「換檔過快」。

import { leverCommand, leverFor } from '../input/controls.js';
import { angleDiff, clamp, fv, sv, norm, R2D } from '../util/math.js';
import { metrics, toLocal, bearing, distP } from '../exam/geo.js';
import { expectedSay, callout, poleAttempt } from '../exam/exam.js';
import { revRpm18 } from '../exam/items.js';
import { poleReach, throttleRelaxed } from '../exam/items.js';
import { rpmForSpeed } from '../physics/speed.js';
import { TUNING } from '../physics/vessel.js';
import { turnLead, holdWheel } from '../course/turnShape.js';

export function createAutopilot() {
  return { active: false, serial: -1, ph: '', t: 0, tPh: 0, v: {}, idx: 0, want: { gear: 'N', rpm: 0 }, sayKey: '', saySince: 0 };
}

// ---------- 路線工具 ----------
const segPts = (route, id, from = 0, to = 99) => {
  const out = [];
  route.items[id].segs.slice(from, to).forEach((s) => s.poses.forEach((p) => { if (s.mode !== 'hold') out.push([p.x, p.y]); }));
  return out;
};
function nearest(pts, p, from, win = 90) {
  let best = from, bd = Infinity;
  const end = Math.min(pts.length, from + win);
  for (let i = Math.max(0, from - 5); i < end; i++) { const d = distP(pts[i], p); if (d < bd) { bd = d; best = i; } }
  return best;
}
function ahead(pts, i, dist) {
  let d = 0;
  for (let k = i; k < pts.length - 1; k++) {
    const l = distP(pts[k], pts[k + 1]);
    if (d + l >= dist) { const t = (dist - d) / l; return [pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t]; }
    d += l;
  }
  // 超過終點：沿最後一段延伸
  const a = pts[pts.length - 2] || pts[0], b = pts[pts.length - 1], l = distP(a, b) || 1;
  const extra = dist - d;
  return [b[0] + (b[0] - a[0]) / l * extra, b[1] + (b[1] - a[1]) / l * extra];
}
/**
 * 循跡（前進）：看前方一小段路線的方向（補償轉舵延遲）＋橫向偏差修正（Stanley），加角速度阻尼。
 * 比純追蹤（pure pursuit）在彎道少落後，無風無流時能貼著理想路線走。
 */
function track(ap, w, pts, M, { preview = 1.3, k = 0.7, gain = 6, damp = 0.22, maxCorr = 35 } = {}) {
  const s = w.vessel;
  ap.idx = nearest(pts, M.pos, ap.idx);
  const i = ap.idx, a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  const tH = bearing(a, b), n = sv(tH);
  const e = (M.pos[0] - pts[i][0]) * n[0] + (M.pos[1] - pts[i][1]) * n[1];      // 偏右舷為正
  const pv = Math.max(2, M.sog * preview);
  const p1 = ahead(pts, i, pv), p2 = ahead(pts, i, pv + 3);
  const hPath = bearing(p1, p2);
  // 低速時橫向修正放緩（分母至少用 4 m/s），舵量也限制，起步不會左右甩
  const hT = norm(hPath - clamp(Math.atan2(k * e, Math.max(4, M.sog)) * R2D, -maxCorr, maxCorr));
  const lim = M.sogKn < 8 ? 1.5 : 3;
  steer(w, clamp(angleDiff(s.h, hT) / gain - damp * s.r * R2D, -lim, lim));
  return { remain: remaining(pts, i), e };
}
function remaining(pts, i) { let d = 0; for (let k = i; k < pts.length - 1; k++) d += distP(pts[k], pts[k + 1]); return d; }

// ---------- 操控工具 ----------
/**
 * 打舵：像考生一樣「定點」——舵打到一個位置就停住，偏差夠大才再修正。
 * 以 1/4 圈為一格；跟目前位置差不到一格、或上次修正不到 STEER_HOLD 秒就不動（滿舵、回正不受限）。
 */
const STEER_STEP = 0.25, STEER_HOLD = 1.0;
const steer = (w, turns) => {
  const c = w.controls, lim = w.boat.wheelTurns, now = w.engine.time;
  const want = Math.round(clamp(turns, -lim, lim) / STEER_STEP) * STEER_STEP;
  const cur = c.wheelTarget ?? 0;
  if (want === cur) return;
  const full = Math.abs(want) >= lim, center = want === 0 && Math.abs(cur) <= 2 * STEER_STEP;
  const big = Math.abs(want - cur) >= 4 * STEER_STEP;
  if (full || big || center || now - (c.steerT ?? -9) >= STEER_HOLD) { c.wheelTarget = want; c.steerT = now; }
};
const fwdWheel = (w, targetH) => clamp(angleDiff(w.vessel.h, targetH) / 9 - 0.14 * w.vessel.r * R2D, -3, 3);
const revWheel = (w, targetMotionH, damp = 0.12) => clamp(-angleDiff(norm(w.vessel.h + 180), targetMotionH) / 11 + damp * w.vessel.r * R2D, -3, 3);

function follow(ap, w, pts, { reverse = false, look = 8 } = {}) {
  const s = w.vessel, f = fv(s.h), L = w.boat.L;
  const ref = reverse ? [s.x - f[0] * L / 2, s.y - f[1] * L / 2] : [s.x, s.y];
  ap.idx = nearest(pts, ref, ap.idx);
  const tgt = ahead(pts, ap.idx, look);
  steer(w, reverse ? revWheel(w, bearing(ref, tgt)) : fwdWheel(w, bearing(ref, tgt)));
  return remaining(pts, ap.idx);
}

/** 單桿：自動處理「先回空檔、停頓、低轉速再進檔」 */
function applyGear(ap, w, dt) {
  const c = w.controls, e = w.engine, b = w.boat, want = ap.want.slow && ap.want.gear !== 'N' ? slowCommand(ap, w.boat, ap.want) : ap.want;
  const cur = leverCommand(c.lever, b).gear;
  if (want.gear === 'N') { c.lever = 0; return; }
  if (cur === want.gear) { c.lever = leverFor(want.gear, e.gear === want.gear ? Math.max(b.idleRpm, want.rpm || b.idleRpm) : b.idleRpm, b); return; }
  if (cur !== 'N') { c.lever = 0; return; }
  const needDwell = e.lastGear && e.lastGear !== want.gear;
  if ((!needDwell || e.time - e.neutralSince >= 0.7) && e.rpm < b.idleRpm + 220) c.lever = leverFor(want.gear, b.idleRpm, b);
}
const go = (ap, gear, rpm = 0) => { ap.want = { gear, rpm }; };
/**
 * 低速操船（離岸、人員收救、靠岸）：rpm 用「舊的低速推力」來想（怠速進檔約 3 節）。
 * 實船怠速進檔就有 7–8 節：比怠速小的推力一律用怠速進檔，比怠速大的才換算成實際轉速。
 */
const goSlow = (ap, gear, rpm = 0) => { ap.want = { gear, rpm, slow: true }; };
const SLOW_K = 0.12;
const slowFrac = (b, rpm) => { const q = Math.max(b.idleRpm, rpm || 0) / b.maxRpm; return (1 - SLOW_K) * q * q + SLOW_K * q; };
/** 舊推力模型下 kn 節要幾轉（給 goSlow 用） */
function rpmSlow(b, kn) {
  const V = Math.max(0, kn) * 0.5144, h = b.hydro;
  const x = ((h.b + h.airX) * V * V + h.a * V) / h.tMax;
  return Math.max(b.idleRpm, (-SLOW_K + Math.sqrt(SLOW_K * SLOW_K + 4 * (1 - SLOW_K) * x)) / (2 * (1 - SLOW_K)) * b.maxRpm);
}
/** goSlow 的指令換成實際的檔位與轉速：推力比怠速進檔小就用離合（週期 1.6 秒，進檔占 duty） */
function slowCommand(ap, b, want) {
  const base = want.gear === 'D' ? b.hydro.tiD : b.hydro.tiR, fo = slowFrac(b, want.rpm);
  if (fo >= base) {
    const F = (fo - base) / (1 - base), k = 0.12;
    const s = (-k + Math.sqrt(k * k + 4 * (1 - k) * F)) / (2 * (1 - k));
    return { gear: want.gear, rpm: b.idleRpm + s * (b.maxRpm - b.idleRpm) };
  }
  // 比怠速進檔還小的推力：就是怠速進檔（不做進檔／空檔交替），慢下來靠呼叫端換空檔滑行
  return { gear: want.gear, rpm: 0 };
}
const GLIDE_ARRIVE = 1.0, OFF_K = 1.5; // 滑到碼頭時約 1 m/s（還有舵效）；越快越早打離岸舵
/** 倒退中空檔滑行距離（m）：倒退時船尾頂水，阻力大 */
function glideDistRev(b, u0, u1 = 0.15) {
  const h = b.hydro; let u = u0, d = 0;
  for (let i = 0; i < 2000 && u > u1; i++) { d += u * 0.1; u -= ((2 * h.a * u + (h.b * TUNING.revDragK + h.airX) * u * u) / h.mx + TUNING.neutralDragK * u) * 0.1; }
  return d;
}
/**
 * 對地空檔滑行距離（m）：沿方向 dir 的對地速度 vg 滑到 u1；有水流時船對水減速、對地還要加上流速
 * （頂流時對地停得早，順流時滑得遠）
 */
function glideGround(w, vg, dir, u1 = 0.2) {
  const h = w.boat.hydro, cur = w.last?.current ?? [0, 0], c = cur[0] * dir[0] + cur[1] * dir[1];
  let uw = vg - c, d = 0;
  for (let i = 0; i < 3000 && uw + c > u1 && uw > 0; i++) { d += (uw + c) * 0.1; uw -= ((h.a * uw + (h.b + h.airX) * uw * uw) / h.mx + TUNING.neutralDragK * uw) * 0.1; }
  return d;
}
/** 空檔滑行距離（m）：前進速度 u0 滑到 u1（m/s），無風無流 */
function glideDist(b, u0, u1 = 0.5) {
  const h = b.hydro; let u = u0, d = 0;
  for (let i = 0; i < 2000 && u > u1; i++) { d += u * 0.1; u -= ((h.a * u + (h.b + h.airX) * u * u) / h.mx + TUNING.neutralDragK * u) * 0.1; }
  return d;
}
/** 定速：依對地速度修正油門（考試一律 18 節，直線加速 24 節） */
function holdSpeed(ap, w, kn, M) {
  const err = kn - M.sogKn;
  // 防積分飽和：差很多時（加速、減速中）不累積
  if (Math.abs(err) < 2.5) ap.spdI = clamp((ap.spdI || 0) + err * 60 / 120, -1500, 1500);
  // 數位油門：直接推到這個船速的轉速（不先加滿再收），只用積分補風流與轉彎掉速
  go(ap, 'D', clamp(rpmForSpeed(w.boat, kn) + ap.spdI, w.boat.idleRpm, w.boat.maxRpm));
}
/**
 * 低速定速（靠岸用）：D 檔從怠速起跳，對地前進速度不夠就慢慢加油（風大時才會加上去），太快就收回；
 * 收到怠速還太快就回傳 false（呼叫端放空檔）。maxAdd＝最多比怠速多幾轉（10 m 內考試規定不能加油）。
 */
function creepThrottle(ap, w, v, vT, M, dt, maxAdd) {
  const f = fv(w.vessel.h), fwd = M.vg[0] * f[0] + M.vg[1] * f[1];
  const err = vT - fwd;
  v.sI = clamp((v.sI || 0) + (err > 0.15 ? 180 : err < -0.2 ? -260 : 0) * dt, 0, maxAdd);
  return { rpm: w.boat.idleRpm + Math.min(v.sI, maxAdd), tooFast: v.sI <= 0 && err < -0.25 };
}
/** 平均風（不含陣風）吹離碼頭的分量（m/s；碼頭在 y＝0、外側 +y） */
function offDockWind(w) {
  const e = w.env, kn = e.windKn ?? 0;
  const to = (e.windFromDeg ?? 0) + 180 - (e.site?.plusYBearing ?? 0);
  return kn * 0.5144 * fv(to)[1];
}
/** 平均風在某個方向（場地座標單位向量 dir）的分量（m/s） */
function crossWind(w, dir) {
  const e = w.env, kn = e.windKn ?? 0, d = fv((e.windFromDeg ?? 0) + 180 - (e.site?.plusYBearing ?? 0));
  return kn * 0.5144 * (d[0] * dir[0] + d[1] * dir[1]);
}
/** 平均風沿著靠妥航向（hB）的分量（m/s；正＝順風） */
function alongDockWind(w) {
  const e = w.env, kn = e.windKn ?? 0;
  const d = fv((e.windFromDeg ?? 0) + 180 - (e.site?.plusYBearing ?? 0)), f = fv(w.route.obj.hB);
  return kn * 0.5144 * (d[0] * f[0] + d[1] * f[1]);
}
export const EXAM_KN = 18;
const USE_BALL_PURSUIT = false; // 人員收救：U 型迴轉出彎就在接近線上，沿線導引即可
const REV1_DIST = 10; // 離岸：退後約 10 m 再打向岸舵
const TRANSIT_WHEEL = 1.0; // 靠岸回碼頭時的最大舵量（圈）：邊開邊修，不打滿舵
const phase = (ap, ph) => { ap.ph = ph; ap.tPh = ap.t; };
const stepIdxOf = (ex, id) => ex.cur.steps.findIndex((s) => s.id === id);

// ---------- 主程式 ----------
export function updateAutopilot(ap, w, ex, dt) {
  if (!ap.active || !ex.cur || ex.ended) { if (!ap.active) w.controls.wheelTarget = null; return; }
  const it = ex.cur;
  if (it.serial !== ap.serial) { ap.serial = it.serial; ap.v = {}; ap.idx = 0; ap.spdI = 0; phase(ap, 'start'); }
  ap.t += dt;
  autoSay(ap, w, ex);
  const M = metrics(w);
  const fn = HANDLERS[it.id];
  if (fn && ex.phase === 'run') fn(ap, w, ex, M, dt);
  // 直線倒車：考官一說「科目完成」就空檔（不用等下一科口令）
  if (it.id === 2 && ex.phase === 'between') { go(ap, 'N'); steer(w, 0); }
  // 人員收救：球靠近舷外機（3 m 內）一律空檔
  if (it.id === 7 && ex.phase === 'run' && distP(M.stern, w.route.obj.M) < 2.05) go(ap, 'N'); // 考試規則：2 m 內不能在檔；2–2.5 m 可以倒車把球推離引擎
  applyGear(ap, w, dt);
}

/** 一般喊話：這一步需要喊、且不是由科目流程自己控制的，停 0.5 秒後喊出 */
function autoSay(ap, w, ex) {
  const it = ex.cur, st = it.steps[it.stepIdx];
  const text = expectedSay(ex, w);
  if (!text || !st) return;
  if (it.id === 1 && st.id === 'horn') return; // 「叭、叭、叭」由離岸流程控制
  const key = `${it.serial}:${it.stepIdx}`;
  if (ap.sayKey !== key) { ap.sayKey = key; ap.saySince = ap.t; }
  if (st.sayAfter && st.condAt == null) return;
  if (ap.t - ap.saySince >= (st.sayAfter ? 0.3 : 0.5)) callout(ex, w);
}

const HANDLERS = {
  // 0 開始：空檔待命，喊「報告，準備開始」
  0(ap, w) { go(ap, 'N'); steer(w, 0); },

  // 1 離岸
  1(ap, w, ex, M) {
    const shore = -w.route.m, v = ap.v;
    const bowLine = w.lines.find((l) => l.which === 'bow');
    const stepId = ex.cur.steps[ex.cur.stepIdx]?.id;
    if (ap.ph === 'start') phase(ap, 'lines');
    if (ap.ph === 'lines') {
      // 先喊「後纜收」（自動喊話），後纜解開才進檔
      goSlow(ap, 'N'); steer(w, 0);
      if (ex.cur.stepIdx >= 1) phase(ap, 'pivot');
      return;
    }
    if (ap.ph === 'pivot') {
      // 向岸舵、進檔不加油（水流大時加一點油）
      // 尾開太慢（水流、風壓住）就慢慢加一點油
      const k = Math.max(0, Math.floor((ap.t - ap.tPh - 3) / 1.5)); // 前纜拉住船頭，可以早一點補油
      // 船往前衝太快（前纜一拉緊船頭會甩向碼頭）就先空檔滑一下
      // 強風把船吹離碼頭時：船往前衝太快（前纜一拉緊船頭會甩向碼頭）就空檔滑 2 秒
      if (offDockWind(w) > 5 && w.vessel.u > 0.35 && !(v.surgeT > ap.t)) v.surgeT = ap.t + 4;
      // 向岸舵打滿時船尾甩出去太快（> 6°/s），船頭會撞碰墊：先空檔讓它慢下來
      if (Math.abs(w.vessel.r * R2D) > 6 && !(v.surgeT > ap.t)) v.surgeT = ap.t + 1.2;
      if (v.surgeT > ap.t) go(ap, 'N'); else go(ap, 'D');
      // 向岸舵打滿
      steer(w, shore * 3);
      // 尾開超過 45 度會自動喊「前纜收」；前纜解開了才空檔準備倒車
      if (!bowLine?.attached && M.dockAngle >= 45) phase(ap, 'neutral');
      else if (!bowLine && M.dockAngle >= 46) phase(ap, 'neutral');
    } else if (ap.ph === 'neutral') {
      goSlow(ap, 'N'); steer(w, 0);
      if (stepId === 'horn' && Math.abs(w.controls.wheel) < 0.1 && w.engine.gear === 'N' && ap.t - ap.tPh > 0.8) { callout(ex, w); phase(ap, 'horn'); }
    } else if (ap.ph === 'horn') {
      goSlow(ap, 'N'); steer(w, 0);
      if (ap.t - ap.tPh > 1.6) { v.revStart = M.pos; v.revH = w.vessel.h; phase(ap, 'rev'); }
    } else if (ap.ph === 'rev') {
      // R 檔加油到 18 節位置：船尾斜斜退離碼頭約 10 m，維持尾開的角度
      go(ap, 'R', revRpm18(w.boat)); steer(w, revWheel(w, norm(v.revH + 180)));
      if (distP(M.pos, v.revStart) >= REV1_DIST) phase(ap, 'turn');
    } else if (ap.ph === 'turn') {
      go(ap, 'R', revRpm18(w.boat)); steer(w, shore * 3);
      // 船頭還在轉：提早回舵（轉得越快越早回），避免擺過頭
      if (ap.t - ap.tPh > 0.5 && M.dockAngle <= Math.min(2 + 1.6 * Math.abs(w.vessel.r * R2D), 55)) { phase(ap, 'straight'); ap.idx = 0; } // 倒車 8 節滿舵轉很快：回舵要時間，提早回
    } else if (ap.ph === 'straight') {
      // 回正後船頭與碼頭平行，繼續直線倒車
      go(ap, 'R', revRpm18(w.boat));
      // 離岸舵（回正）：還在快速轉動時先直接回正（回正不受 1/4 圈一格的限制），慢下來再微調
      // 快平行了還在轉（倒車 3000 轉偏尾也會一直帶著轉）：反向打滿把轉動擋下來
      if (Math.abs(w.vessel.r * R2D) > 6 && !v.fine) steer(w, M.dockAngle < 25 ? -shore * 3 : 0);
      else { v.fine = true; steer(w, revWheel(w, norm(w.route.obj.hB + 180), 0.32)); }
    }
  },

  // 2 直線倒車：回頭對準最高大樓，倒退到後退點
  2(ap, w, ex, M) {
    // 船頭保持與碼頭平行（船尾對準最高大樓），以開始倒車時的橫向位置當直線，偏了就小修
    const o = w.route.obj, v = ap.v;
    if (!v.p0) v.p0 = M.pos.slice();
    const sB = sv(o.hB), fB = fv(o.hB);
    const e = (M.pos[0] - v.p0[0]) * sB[0] + (M.pos[1] - v.p0[1]) * sB[1];
    const eDot = M.vg[0] * sB[0] + M.vg[1] * sB[1];
    // 倒退方向＝船尾看出去的最高大樓方向，再加上橫向偏差的小修正
    const toTower = bearing(M.stern, o.tower);
    const want = norm(toTower + clamp(1.2 * e + 4 * eDot, -6, 6));
    // 倒檔怠速（約 7 節）一路退到後退點，不用停；考官說「科目完成」後由 S 型接手：空檔 → D、油門直接 18 節
    const hErr = angleDiff(norm(w.vessel.h + 180), want);
    go(ap, 'R', revRpm18(w.boat)); // 速度不動：油門保持離岸時的 18 節位置
    v.hI = clamp((v.hI || 0) + hErr / 120, -30, 30);
    steer(w, clamp(-hErr / 11 - 0.03 * v.hI + 0.32 * w.vessel.r * R2D, -3, 3));
  },

  // 3 S 型
  3(ap, w, ex, M) {
    const pts = (ap.v.pts ||= segPts(w.route, 3));
    // 直線倒車「科目完成」：先空檔（倒退的船速降下來），再進 D、數位油門直接推到 18 節轉速，定速沿理想路線
    if (ap.ph === 'start') phase(ap, 'neutral');
    if (ap.ph === 'neutral') {
      go(ap, 'N'); steer(w, 0);
      if (ap.t - ap.tPh > 0.8 && w.vessel.u > -1.5) phase(ap, 'go');
      return;
    }
    holdSpeed(ap, w, EXAM_KN, M);
    track(ap, w, pts, M);
  },

  // 4、5 90 度轉向
  4(ap, w, ex, M) { turnHandler(ap, w, ex, M, 'turn1H', false); },
  5(ap, w, ex, M) { turnHandler(ap, w, ex, M, 'turn2H', true); },

  // 6 直線加速
  6(ap, w, ex, M) {
    // 直線加速：先回到加速航道（與搜救球保持 30 m）、船頭對準最高大樓，穩住才加油；加速中一路保持直線
    const o = w.route.obj, v = ap.v, hL = o.accelH, sL = sv(hL);
    const e = (M.pos[0] - o.M[0]) * sL[0] + (M.pos[1] - o.accelY) * sL[1];   // 偏離加速航道（右舷為正）
    const eDot = M.vg[0] * sL[0] + M.vg[1] * sL[1];
    const lineH = (look) => norm(hL - clamp(Math.atan2(e + 3 * eDot, look) * R2D, -35, 35));
    const hold = (hT, k = 9, d = 0.14) => steer(w, clamp(angleDiff(w.vessel.h, hT) / k - d * w.vessel.r * R2D, -3, 3));
    if (ap.ph === 'start') phase(ap, 'line');
    if (ap.ph === 'line') {
      holdSpeed(ap, w, EXAM_KN, M);
      hold(lineH(15));
      if (Math.abs(e) < 3 && Math.abs(angleDiff(w.vessel.h, hL)) < 8) phase(ap, 'align');
      return;
    }
    if (ap.ph === 'align') {
      // 慢速把船頭對準最高大樓，穩住 1 秒才加速
      const err = angleDiff(w.vessel.h, bearing(M.bow, o.tower));
      holdSpeed(ap, w, EXAM_KN, M);
      hold(norm(w.vessel.h + err), 6, 0.3);
      const steady = Math.abs(err) <= 2.5 && Math.abs(w.vessel.r * R2D) < 1.5 && ex.cur.stepIdx > ex.cur.steps.findIndex((st) => st.id === 'call'); // 對準、喊完「目標對齊，直線加速」才加油
      v.steadyT = steady ? (v.steadyT || 0) + 1 / 120 : 0;
      if (v.steadyT >= 1.0) phase(ap, 'go');
      return;
    }
    // 加速中：看遠一點、舵打小一點，保持直線
    holdSpeed(ap, w, w.boat.vAccelKn + 0.8, M);
    hold(lineH(Math.max(40, M.sog * 5)), 12, 0.3);
  },

  // 7 人員收救
  7(ap, w, ex, M, dt) {
    const r = w.route, o = r.obj, v = ap.v, b = w.boat;
    if (ap.ph === 'start') { phase(ap, 'decel'); v.decel = segPts(r, 7, 0, 1); v.arc = segPts(r, 7, 1, 2); v.app = segPts(r, 7, 2, 3); v.tries = 0; }
    const rpm18 = rpmSlow(b, 18);
    if (ap.ph === 'decel') {
      // 考官說科目完成：立刻收油到空檔，降到約 18 節再掛回 18 節轉速
      if (M.sogKn <= 18.5) v.at18 = true;
      // 考官在搜救球前約 1 個船身說科目完成：收油到空檔滑過搜救球正橫，再回 18 節（迴轉弧依這個速度設計）
      const abeam = (M.pos[0] - o.M[0]) * r.m >= 0;
      if (!abeam && !v.at18) holdSpeed(ap, w, b.vAccelKn + 0.8, M); // 跟直線加速一樣的油門
      else if (v.at18) holdSpeed(ap, w, EXAM_KN, M); else goSlow(ap, 'N');
      if (track(ap, w, v.decel, M).remain < 6) { phase(ap, 'uturn'); ap.idx = 0; }
    } else if (ap.ph === 'uturn') {
      // 迴轉也保持 18 節
      holdSpeed(ap, w, EXAM_KN, M);
      if (track(ap, w, v.arc, M).remain < 10) { phase(ap, 'approach'); ap.idx = 0; } // 迴轉弧剩約 10 m 就開始回舵（18 節回舵要約 1 秒），出彎時船頭對著接近線
    } else if (ap.ph === 'approach' || ap.ph === 'creep') {
      // 沿著「頂流、球放右舷」的接近線：視線導引（看前方 10 m＋）＋積分修正。
      // 遠處 D 約 4 節，最後 30 m 一直掛 D 怠速（保持舵效、速度可預期），到煞車距離就倒車停。
      const fA = fv(o.hA), sA = sv(o.hA);
      const rel = [M.pos[0] - o.stopC[0], M.pos[1] - o.stopC[1]];
      const d = -(rel[0] * fA[0] + rel[1] * fA[1]);   // 沿接近線還剩多遠
      // 偏右舷為正；目標線往球靠 0.8 m（倒車煞停時船會往外偏），橫風把船吹向球（右舷）時改成離球遠一點
      // 遠處沿接近線；離停點 50 m 內慢慢改成直接看球：讓球在右舷船邊外約 1 m（竿子碰得到、又不會碰到船）
      // 橫風：往球那一側吹 → 船會被吹向球、停下來更會被吹上去，接近線往外移（每 1 m/s 約 0.35 m，最多 2 m）；
      // 往外吹 → 停下來會被吹開、竿子碰不到，接近線往球靠一點（最多 1.1 m：最後減速時還會被吹開約 1 m）
      const wMargin = clamp(0.35 * crossWind(w, sA), -1.6, 2);
      // 重來時：照上一次停下來離球太遠／太近的量修正接近線（v.adj：正＝往球靠）
      const eLine = rel[0] * sA[0] + rel[1] * sA[1] + wMargin - (v.adj || 0);
      const ballLat = (o.M[0] - M.pos[0]) * sA[0] + (o.M[1] - M.pos[1]) * sA[1];
      // 橫流：接近線斜著切水流時，停下來會被流往旁邊推 → 往流推開的反方向多靠一點（約 3 秒的漂移）
      const cur = w.last?.current ?? [0, 0], cX = cur[0] * sA[0] + cur[1] * sA[1];
      const eBall = (b.B / 2 + 1.0 + clamp(5 * cX, -0.3, 0.5)) - ballLat; // 正：船太靠右（球太近）
      const mix = 0; // 頂流接近：出彎就在接近線上（停船點離船殼約 1 m），只沿線修正，不追球（追球會左右過頭）
      const e = eLine * (1 - mix) + eBall * mix;
      if (d < 45 && Math.abs(e) < 4) v.ei = clamp((v.ei || 0) * (1 - 0.05 * dt) + e * dt, -20, 20);
      const look = 10 + 2 * M.sog;
      const eDot = M.vg[0] * sA[0] + M.vg[1] * sA[1];  // 橫向速度：提前收舵，避免來回過頭
      const lim = 15;
      let hT = norm(o.hA - clamp(Math.atan2(e + 5 * eDot + 0.1 * (v.ei || 0), look) * R2D, -lim, lim));
      // 50 m 內：直接開向「球左邊、船邊外約 0.6 m」那一點的前方（純追蹤，高速也穩），船停下時球剛好在右舷
      if (USE_BALL_PURSUIT && d < 50 && d > 3) {
        // 船邊外 0.6 m（停下時會被流推開一點）；風大（10 節以上）留 1 m，免得之後被吹上球
        const side = b.B / 2 + ((w.env?.windKn ?? 0) >= 10 ? 1.0 : 0.6), ahead = b.L / 6 + 0.6 + 6;
        const aimP = [o.M[0] - sA[0] * side + fA[0] * ahead, o.M[1] - sA[1] * side + fA[1] * ahead];
        hT = bearing(M.pos, aimP);
      }      // 球在船頭前方（2.5 m 以上）、而且太靠船中線：船頭往左偏開；球已經在旁邊就不偏（船尾會甩上球）
      const lb = toLocal(w.vessel, o.M), minSide = b.B / 2 + 1.0;
      // 球已經偏到左邊（中線左側）：往右偏開、讓球從左邊過（之後重來），絕對不要往左切到球上
      if (lb.fwd > 2.5 && lb.fwd < 20 && lb.stbd >= 0 && lb.stbd < minSide) hT = norm(hT - clamp((minSide - lb.stbd) * 10, 0, 25));
      else if (lb.fwd > 0 && lb.fwd < 20 && lb.stbd < 0 && lb.stbd > -minSide) hT = norm(hT + clamp((minSide + lb.stbd) * 12, 0, 35));
      // 硬規則：球在船頭前方 35 m 內、船殼離球不到 0.7 m 的航線（18 節時就修，舵效好） → 船頭至少往左偏到讓船殼外留 0.7 m（優先於沿線修正，否則船頭會擦到球）
      const sMin = b.B / 2 + 0.7;
      if (lb.fwd > 1 && lb.fwd < 35 && lb.stbd > -0.5 && lb.stbd < sMin) {
        const hAv = norm(w.vessel.h - Math.atan2(sMin - lb.stbd, Math.max(lb.fwd, 3)) * R2D);
        if (angleDiff(hAv, hT) > 0) hT = hAv;
      }
      const slow = M.sog < 2;
      // 重來時剛從倒車換 D：船還在往後退，前進的打舵方向是反的 → 先回正，等船往前走了再修
      if (w.vessel.u < -0.3) steer(w, revWheel(w, norm(o.hA + 180), 0.3)); // 還在後退：用倒車打舵保持船頭方向（不讓風把船頭吹偏）
      else steer(w, clamp(angleDiff(w.vessel.h, hT) / (slow ? 7 : 9) - (slow ? 0.4 : 0.3) * w.vessel.r * R2D, -3, 3));
      const vAlong = M.vg[0] * fA[0] + M.vg[1] * fA[1];
      const hErr = Math.abs(angleDiff(w.vessel.h, hT));
      const grip = b.idleRpm + clamp((hErr - 6) * 25, 0, d < 30 ? 250 : 500);
      const reach = poleReach({ s: w.vessel, boat: b, o }), zoneMid = -(b.L / 6 + 0.6);
      if (ap.ph === 'creep') {
        // 往前挪一點：進檔 1 秒就空檔滑過去（怠速進檔就 7–8 節，一直掛著會撞到球）
        // 風大（10 節以上）空檔會被吹走：一直掛 D 慢慢挪
        // 進檔到夠滑過去的速度（沿接近線）就空檔，只換一次檔
        const need = Math.max(0, reach.fwd - (zoneMid + 0.6));
        if (!v.cpOff && vAlong >= clamp(0.35 + 0.12 * need, 0.4, 1.2)) v.cpOff = true;
        goSlow(ap, !v.cpOff ? 'D' : 'N', 0);
        if (reach.fwd < zoneMid + 0.6 || ap.t - ap.tPh > 12 || (v.cpOff && M.sog < 0.15)) { v.cpOff = false; phase(ap, 'brake'); }
        return;
      }
      // 一路 18 節；離停船點約「1.5 個船身＋倒車煞停距離」收到 D 檔怠速（坐水很快掉到 7–8 節），
      // 再空檔，到煞停距離就倒車，讓球停在駕駛右手邊
      const vb = Math.max(vAlong, 0); // 沿接近線往前的速度（重來時可能還在往後退）
      // 怠速倒車煞停距離（m）：減速度依這艘船的倒車推力與質量（168 約 0.6 m/s²，戰略較重約 0.4）
      const aR = 1.2 * TUNING.revThrustEff * b.hydro.tMax * b.hydro.tiR / b.hydro.mx;
      const rStop = (v2) => (v2 * v2) / (2 * aR) + 1.0;
      // 數位控制空檔滑不遠：空檔滑到停點後面一點點，再倒車往後退，讓球停在駕駛右手邊
      // 滑過停點的距離（m）：太多球會跑到船尾引擎旁。橫風往外吹時提早 1 m 停：球停在右舷中段，
      // 不用再倒車往回挪（倒車那幾秒會被吹離、竿子碰不到）
      const over = crossWind(w, sA) < -2.5 ? -1.0 : 0.5;
      if (!v.st) v.st = M.sogKn > 12 ? 'fast' : 'D'; // 重來（慢速）就直接怠速進檔接近
      if (v.st === 'fast' && d < 1.5 * b.L + glideGround(w, 4.4, fA) + 1) v.st = 'D';
      // 球不在右舷該在的位置（高速出彎偏掉）：早一點收到 D 檔，慢下來才修得回來
      if (v.st === 'fast' && lb.fwd > 0 && lb.fwd < 35 && lb.stbd < 1.0) v.st = 'D';
      if (v.st === 'D' && M.sogKn <= 8.5 && vb > 0.5 && d < glideGround(w, vb, fA) - over) { v.st = 'N'; v.stT = ap.t; }
      if (v.st === 'N' && vb < 0.3 && d > 4) v.st = 'D'; // 滑不到（頂風頂流）：再進檔一次
      if (v.st === 'fast') holdSpeed(ap, w, EXAM_KN, M); else goSlow(ap, v.st, 0);
      if (v.st === 'N' && ap.t - v.stT > 0.8 && (vb < 0.35 || d < -over)) { v.st = null; phase(ap, 'brake'); }
      if ((v.st === 'fast' || v.st === 'D') && d < -over) { v.st = null; phase(ap, 'brake'); }
      if (d < -3) { v.tries++; v.retryFrom = M.pos; phase(ap, 'retry'); }
    } else if (ap.ph === 'brake') {
      const fA = fv(o.hA), along = M.vg[0] * fA[0] + M.vg[1] * fA[1];
      // 頂風頂流時船自己停得快：照這個速度倒車會停在球前面太遠，就先空檔滑（只放一次）
      const rel = [M.pos[0] - o.stopC[0], M.pos[1] - o.stopC[1]], d = -(rel[0] * fA[0] + rel[1] * fA[1]);
      const aR = 1.2 * TUNING.revThrustEff * b.hydro.tMax * b.hydro.tiR / b.hydro.mx;
      if (!v.bkN && ap.t - ap.tPh > 0.8 && along > 0.3 && d > (along * along) / (2 * aR) + 2.5) v.bkN = true;
      if (v.bkN && d < (along * along) / (2 * aR) + 0.8) v.bkN = 2;
      // 倒車煞停時偏尾（加上風）會把船頭甩向球：用舵把船身保持在接近線方向
      goSlow(ap, v.bkN === true ? 'N' : 'R', 2500);
      steer(w, w.engine.gear === 'R' ? revWheel(w, norm(o.hA + 180), 0.3) : 0);
      if ((along < 0.08 && ap.t - ap.tPh > 0.8) || ap.t - ap.tPh > 12) { v.bkN = false; phase(ap, 'settle'); }
    } else if (ap.ph === 'settle') {
      goSlow(ap, 'N'); steer(w, 0);
      // 球往船尾引擎靠近（2.6 m 內）：馬上倒車一點，讓球往船中移（不能等）
      if (distP(M.stern, o.M) < 2.6 && toLocal(w.vessel, o.M).fwd < 0) { phase(ap, 'nudgeB'); return; } // 2 m 內就不能掛檔了，要早一點退
      if (ap.t - ap.tPh < 1.0) return;
      const reach = poleReach({ s: w.vessel, boat: b, o }), zoneMid = -(b.L / 6 + 0.6);
      if (reach.ok && M.sog < 0.3) { const res = poleAttempt(ex, w); if (res.ok) { phase(ap, 'done'); return; } }
      const sideMax = 2.0 + o.mobR; // 跟考試的竿子可及範圍一樣（船殼外 2 m＋球半徑）
      if (reach.side > sideMax || reach.side < -0.2 || reach.fwd < zoneMid - 4) {
        if (reach.side > sideMax) v.adj = clamp((v.adj || 0) + (reach.side - 1.2), -2, 3);       // 離球太遠：下一次靠近一點
        else if (reach.side < -0.2) v.adj = clamp((v.adj || 0) - (1.0 - reach.side), -2, 3); // 太近：下一次離遠一點
        v.tries++; v.retryFrom = M.pos; phase(ap, 'retry'); return;
      }
      if (!reach.fwdOk) phase(ap, reach.fwd > zoneMid ? 'creep' : 'nudgeB');
      else if (ap.t - ap.tPh > 4) phase(ap, 'settle');
    } else if (ap.ph === 'nudgeB') {
      // 球稍微在前面：R 怠速往後一點點，球進到右舷後段就空檔
      const reach = poleReach({ s: w.vessel, boat: b, o }), zoneMid = -(b.L / 6 + 0.6);
      // 倒車時偏尾會把船尾甩向右舷的球：倒車方向往左舷偏一點（船尾離開球）
      // 船還在往前滑（球會被帶往船尾引擎）：倒車加點油先把船停住
      // 頂流、風把船往前推：怠速倒車可能只是原地不動 → 球沒往船中移就慢慢加油（最多 2500 轉）
      const lbN = toLocal(w.vessel, o.M);
      if (v.nbFwd == null || ap.t - ap.tPh < dt * 1.5) { v.nbFwd = lbN.fwd; v.nbT = ap.t; v.nbRpm = 1500; } // 一開始就給 1500 轉：球被流、風往引擎帶時怠速退不動
      if (ap.t - v.nbT > 1) { if (lbN.fwd - v.nbFwd < 0.2) v.nbRpm = Math.min(2500, Math.max(b.idleRpm, v.nbRpm) + 400); v.nbFwd = lbN.fwd; v.nbT = ap.t; }
      go(ap, 'R', v.nbRpm); steer(w, revWheel(w, norm(w.vessel.h + 180 + 8), 0.3));
      const engClear = distP(M.stern, o.M) >= 3.0; // 球離引擎夠遠了才停（不要跟 settle 來回切、一直沒掛上倒檔）
      if ((reach.fwdOk && reach.fwd > zoneMid - 0.8 && engClear) || (ap.t - ap.tPh > 10 && engClear) || w.vessel.u < -0.8) { v.nbFwd = null; phase(ap, 'settle'); } // 用對水倒退速度判斷（對地速度會被水流風帶高）
    } else if (ap.ph === 'retry') {
      // 沒停好：倒退約 20 m 再沿接近線來一次
      // 倒退路線偏在球的左側（離球 3 m 以上），船尾不會掃到球
      const fA = fv(o.hA), sA = sv(o.hA);
      const rel = [M.pos[0] - o.stopC[0], M.pos[1] - o.stopC[1]];
      const e = rel[0] * sA[0] + rel[1] * sA[1], e0 = -2.5;
      const sternBall = distP(M.stern, o.M);
      // 退夠了：先進 D 把後退的速度煞掉（倒車打舵保持船頭），船快停了才開始接近
      if (!v.rbrake && (distP(M.pos, v.retryFrom) > 14 || -(rel[0] * fA[0] + rel[1] * fA[1]) > 18)) v.rbrake = true;
      if (v.rbrake) goSlow(ap, 'D', 0);
      else goSlow(ap, sternBall < 4 && toLocal(w.vessel, o.M).fwd < 0 ? 'N' : 'R', 1500);
      steer(w, revWheel(w, norm(o.hA + 180 + clamp(3 * (e - e0), -30, 30))));
      if (v.rbrake && w.vessel.u > -0.4) { v.rbrake = false; v.ei = 0; phase(ap, 'approach'); }
    } else if (ap.ph === 'done') { goSlow(ap, 'N'); steer(w, 0); }
  },

  // 8 靠岸：搜救球後方待命 → 考官「科目靠岸」→ 45° 進岸對準桿子 → 10 m 空檔 → 離岸舵 → 空檔、向岸舵、R 檔煞停 → 空檔、回正
  8(ap, w, ex, M, dt) {
    const r = w.route, o = r.obj, v = ap.v, b = w.boat, shore = -r.m, off = r.m;
    const fA = fv(o.hA), sA = sv(o.hA);
    if (ap.ph === 'start') { phase(ap, 'backoff'); v.lane = segPts(r, 8, 2, 3); }
    if (ap.ph === 'backoff') {
      // 倒退到球後方，倒退路線偏在球左側，船尾不掃到球
      const rel = [M.pos[0] - o.M[0], M.pos[1] - o.M[1]];
      // 風大時：離球多留一點、倒車多給一點油，快點退開，不要被風壓到球上
      const wl = w.last?.wind ?? [0, 0], windy = Math.hypot(wl[0], wl[1]) > 5;
      const e = rel[0] * sA[0] + rel[1] * sA[1], e0 = -(b.B / 2 + (windy ? 4 : 2.5));
      // 球在船尾正後方附近（收救後船被風流轉了）：一倒車船尾就撞球 → 先 D 怠速、右舵往前讓開（船尾往左），再倒車
      const lbB = toLocal(w.vessel, o.M);
      if (v.boFwd == null) v.boFwd = windy && lbB.fwd < -b.L / 2 + 1 && Math.abs(lbB.stbd) < b.B / 2 + 1.5;
      if (v.boFwd && (Math.abs(lbB.stbd) > b.B / 2 + 2.5 || lbB.fwd < -b.L / 2 - 4 || ap.t - ap.tPh > 6)) v.boFwd = false;
      if (v.boFwd) { goSlow(ap, 'D', 0); steer(w, 3); return; } // 右舵：船尾往左甩、離開右後方的球
      if (windy) go(ap, 'R', 0); else goSlow(ap, 'R', 0); // 風大時一直掛倒檔（空檔時舵沒效，會被風吹走）
      // 球還在右舷旁邊：船頭方向固定（不讓船身轉向球）、倒車加一點油快點退過球（被橫風吹上球的時間越短越好）
      const close = lbB.stbd > 0 && lbB.stbd < b.B / 2 + 2 && lbB.fwd > -b.L / 2 - 1 && lbB.fwd < b.L / 2 + 1;
      v.boH ??= w.vessel.h;
      if (close) { go(ap, 'R', crossWind(w, sv(w.vessel.h)) > 2 ? b.revMaxRpm : 2200); const rw = revWheel(w, norm(v.boH + 180), 0.3);
        // 倒車時方向盤往哪打船尾就往哪轉：球在船中後方 → 保持船頭方向（右舵會把船尾甩上球）；球過了船中到前方 → 右舵（船頭往左、離開球）
        steer(w, lbB.fwd > 0.5 ? Math.max(1.5, rw) : rw); } // 風把船往球吹：倒車加滿退出
      else steer(w, revWheel(w, norm(o.hA + 180 + clamp(3 * (e - e0), windy ? -45 : -30, windy ? 45 : 30))));
      if (toLocal(w.vessel, o.M).fwd >= 9 || distP(M.pos, o.waitP) < 2) phase(ap, 'hold');
    } else if (ap.ph === 'hold') {
      // 被風吹離待命點超過 6 m：開回待命點（風大時依對地速度補油），回到 2.5 m 內再漂著等
      const dW = distP(M.pos, o.waitP);
      if (dW > 6) v.ret = true; else if (dW < 2.5) v.ret = false;
      if (v.ret) {
        const ct = creepThrottle(ap, w, v, clamp(0.12 * dW, 0.35, 1.0), M, dt, 1500);
        goSlow(ap, 'D', ct.rpm);
        steer(w, fwdWheel(w, bearing(M.pos, o.waitP)));
        if (ex.cur.v.cmd) { v.ret = false; phase(ap, 'transit'); ap.idx = 0; }
        return;
      }
      const e = (M.pos[0] - o.waitP[0]) * fA[0] + (M.pos[1] - o.waitP[1]) * fA[1];
      const vAlong = M.vg[0] * fA[0] + M.vg[1] * fA[1];
      // 待命：位置差 4 m 內就空檔漂著，少動檔位
      if (e > 4 || vAlong > 0.5) goSlow(ap, 'R', 0);
      else if (e < -5 || vAlong < -0.5) goSlow(ap, 'D', 0);
      else if (Math.abs(vAlong) < 0.15) goSlow(ap, 'N');
      const g = w.engine.gear;
      steer(w, g === 'D' ? fwdWheel(w, o.hA) : g === 'R' ? revWheel(w, norm(o.hA + 180)) : 0);
      if (ex.cur.v.cmd) { phase(ap, 'transit'); ap.idx = 0; }
    } else if (ap.ph === 'transit') {
      // 回碼頭：直接開向 45° 進岸線的起點（線長 40 m），遠處約 6 節，接近時降到約 2 節
      const fD = fv(o.hD), P1 = [o.cA[0] - fD[0] * 40, o.cA[1] - fD[1] * 40];
      const dl = distP(M.pos, P1);
      // 搜救球在船頭前方：先從球的左側繞過去
      const lb = toLocal(w.vessel, o.M);
      const wide = (w.env?.windKn ?? 0) >= 10 ? 10 : 7; // 風大時離球遠一點
      // 開始繞球就一直繞到球在船後方，不要繞到一半又轉回去（會撞球）
      if (!v.avoid && lb.fwd > -3 && lb.fwd < 30 && Math.abs(lb.stbd) < wide) v.avoid = true;
      // 風大時從下風側繞（風把船吹離球，不會吹上去）
      // 繞哪一邊：球已經在哪一舷就讓它留在那一舷（不要切過球前面）；球正前方時風大從下風側繞
      if (v.avoid && v.avoidSide == null) {
        v.avoidSide = Math.abs(lb.stbd) > 1.5 ? Math.sign(lb.stbd) : ((w.env?.windKn ?? 0) >= 10 && crossWind(w, sv(w.vessel.h)) > 0 ? -1 : 1);
        v.avoidH = w.vessel.h;
        // 繞球的那一側太靠近對岸（12 m 內）：改從另一側繞（球離航道遠，待命點靠近對岸）
        const sT = sv(v.avoidH), tryY = o.M[1] - v.avoidSide * sT[1] * (wide + 3);
        if (tryY > (o.bankFarY ?? 175) - 12) v.avoidSide = -v.avoidSide;
      }
      // 繞球的目標點：球的另一側（離球 wide+3 m），再往前 6 m
      // 往前的偏移沿著開始繞球時的船頭方向（不能往 45° 線起點方向：球離碼頭近時那方向會把點拉回球上）
      const sAv = sv(v.avoidH ?? w.vessel.h), fAv = fv(v.avoidH ?? w.vessel.h);
      const avP = [o.M[0] - (v.avoidSide ?? 1) * sAv[0] * (wide + 3) + fAv[0] * 6, o.M[1] - (v.avoidSide ?? 1) * sAv[1] * (wide + 3) + fAv[1] * 6];
      if (v.avoid && (lb.fwd < -4 || distP(M.pos, avP) < 8)) { v.avoid = false; v.avoidSide = null; v.avoidH = null; }
      // 接近 45° 線（60 m 內）：瞄「船投影到線上的點再往前 20 m」，順著線併進去，到線上時船頭已經對齊
      const tL = (M.pos[0] - o.cA[0]) * fD[0] + (M.pos[1] - o.cA[1]) * fD[1];
      // 併線看的距離跟著速度變長，不會斜切過線；船越長越重轉得越慢，看得越遠（168 約 3.5 秒、戰略約 6.5 秒）
      const lookC = Math.max(20, clamp(3.5 + (b.L - 7.5) * 1.5, 3, 7) * M.sog);
      const capP = [o.cA[0] + fD[0] * Math.min(tL + lookC, -10), o.cA[1] + fD[1] * Math.min(tL + lookC, -10)];
      const aim = v.avoid ? avP : (dl < 120 && !v.redone) ? capP : P1;
      // 第一次進岸：不先原地打滿舵對角度，接到口令就 18 節前進，邊開邊小舵量修正航向
      // 搜救球還在船頭前方附近（待命時船頭對著球）：先怠速、正常打舵繞開，過了球才 18 節、小舵量
      const nearBank = (o.bankFarY ?? 175) - M.pos[1] < 35 && fv(w.vessel.h)[1] > 0.2; // 船頭朝對岸、離對岸 35 m 內：先怠速轉開
      const danger = (lb.fwd > -2 && lb.fwd < 18 && Math.abs(lb.stbd) < wide) || nearBank;
      const wMax = v.redone || danger ? 3 : TRANSIT_WHEEL;
      steer(w, clamp(fwdWheel(w, bearing(M.pos, aim)), -wMax, wMax));
      const vT = clamp(0.9 + 0.025 * dl, 0.9, 3.2);
      // 風大時怠速走不動：依對地速度補油（離碼頭還遠，可以加油）
      const ct = creepThrottle(ap, w, v, vT, M, dt, 1500);
      // 怠速進檔一路開到 45° 線起點，中途不換檔、不加油（風大走不動才照 creepThrottle 補油）
      // 接近起點就空檔滑，進 45° 線時約 1.4 m/s，船頭才轉得過來
      if (!v.tGlide && dl < glideDist(b, M.sog, 1.4)) v.tGlide = true;
      if (v.tGlide && M.sog < 0.8 && dl > 6) v.tGlide = false; // 頂風滑不到：再進檔
      v.g = v.tGlide ? 'N' : 'D';
      // 第一次進岸：接到口令就固定 18 節開到 45° 線（重來時才用怠速慢慢開）
      if (!v.redone && !danger) { v.g = 'D'; holdSpeed(ap, w, EXAM_KN, M); } else goSlow(ap, v.redone ? v.g : 'D', ct.rpm);
      // 到了起點附近，或已經在 45° 線上（橫向偏差小）且過了起點，才開始 45° 進岸
      const sD = sv(o.hD), eL = Math.abs((M.pos[0] - o.cA[0]) * sD[0] + (M.pos[1] - o.cA[1]) * sD[1]);
      if (dl < 8 || ((M.pos[0] - P1[0]) * fD[0] + (M.pos[1] - P1[1]) * fD[1] > 0 && eL < 6)) phase(ap, 'line45');
    } else if (ap.ph === 'line45') {
      // 45° 進岸：沿著對準桿子的直線（視線導引＋橫向速度阻尼）；船頭 10 m 內空檔滑進
      const fD = fv(o.hD), sD = sv(o.hD);
      const rel = [M.pos[0] - o.cA[0], M.pos[1] - o.cA[1]];
      const e = rel[0] * sD[0] + rel[1] * sD[1], eDot = M.vg[0] * sD[0] + M.vg[1] * sD[1];
      const hT = norm(o.hD - clamp(Math.atan2(e + 4 * eDot, 8 + 2 * M.sog) * R2D, -25, 25));
      steer(w, clamp(angleDiff(w.vessel.h, hT) / 7 - 0.6 * w.vessel.r * R2D, -3, 3));
      // 船頭 18 m 起空檔滑行；10 m 內還太快就短暫倒車減速
      // 船頭偏太多（風吹偏）就掛 D 怠速找回舵效；10 m 內速度太快就短暫倒車
      const hErr = Math.abs(angleDiff(w.vessel.h, hT));
      // 10 m 外：風大時依對地速度補油；10 m 內只能怠速附近（考試規定不能加油）
      // 船頭離碼頭邊（y＝0）的距離；船頭還沒進碼頭範圍時 bowDock 是無限大，用 y 先估
      if (v.strongOff == null) {
        v.strongOff = offDockWind(w) > 5;
        // 頂風（靠妥航向逆風）：船頭頂住碼頭當支點轉進來；順風：船會一直順著碼頭滑，改用倒車拉船尾
        v.pivot = v.strongOff && alongDockWind(w) < 1 && throttleRelaxed(w); // 16 節以上才用（怠速進檔推力大，15 節用一般的離岸舵＋倒車就靠得上）
      }
      const bd = Math.min(M.bowDock, M.bow[1]);
      const near = bd <= 10.5;
      // 14 m 起就收到怠速附近，轉速降下來時剛好進 10 m
      const relaxed = throttleRelaxed(w); // 強風放寬：10 m 內可以加一點油維持舵效
      const cap = bd <= 14 && !relaxed ? 200 : bd <= 14 ? 900 : 1500;
      if (v.sI > cap) v.sI = cap;
      const ct = creepThrottle(ap, w, v, near ? 0.55 : bd <= 18 ? 0.8 : 1.2, M, dt, cap);
      let g = v.g || 'D';
      // 強風：空檔會被風吹偏船頭，一直掛 D 保持舵效；快到碼頭時衝向碼頭的速度太快才短暫倒車（要輕輕頂上碰墊）
      const vIn = -M.vg[1];
      {
        // 一般風：怠速進檔（約 7–8 節）開過去，算好滑行距離就空檔滑進碼頭；10 m 內還太快才倒車一次
        if (!v.glide && bd < glideDist(b, M.sog, GLIDE_ARRIVE) + 1.5) v.glide = true;
        // 滑不到（風把船壓住、吹偏）：再進檔一次
        if (v.glide && (M.sog < (v.strongOff ? 0.5 : 0.3) || (v.strongOff && hErr > 20)) && bd > 3) v.glide = false;
        // 重新進檔後：怠速進檔會一直加速（約 7 節），離碼頭 12 m 內超過 1.3 m/s 就再空檔滑
        if (!v.glide && bd < 12 && M.sog > 1.3) v.glide = true;
        // 倒車煞車點：照目前船速算，讓船到「打離岸舵的位置」時約 1 m/s
        const aR = 1.2 * TUNING.revThrustEff * b.hydro.tMax * b.hydro.tiR / b.hydro.mx;
        const offEst = w.boatKey === 's168' ? 3.5 : 4.0;
        const needR = M.sog > 1.1 && Math.min(M.dockDist, bd) - offEst < (M.sog * M.sog - 1) / (2 * aR) + 1.5;
        // 倒車一開始煞就煞到約 1 m/s 才放（不要煞一下放一下）
        if (v.glide && !v.rLatch && (needR || (near && M.sog > 1.1 && !v.strongOff && bd < offEst + 1))) v.rLatch = true;
        if (v.rLatch === true && M.sog <= 1.05) v.rLatch = 2;
        g = !v.glide ? 'D' : v.rLatch === true ? 'R' : 'N';
        if (g === 'R' && v.g !== 'R') v.gUntil = 0; // 要煞車就馬上換檔
        // 頂風靠（船頭頂碼頭）：船頭快碰到時衝向碼頭還太快，倒車煞一次（只一次）
        // 頂風靠（船頭頂碼頭）：最後 6 m 只用很慢的速度（約 0.25 m/s）讓船頭輕輕碰上碰墊
        // 太快倒車一下、慢下來空檔、停了才進檔（每次至少維持 2.5 秒，不頻繁換檔）
        if (v.pivot && bd < 6) {
          const cur = v.g || 'N';
          const vR = 0.22 + 0.05 * bd, vN = 0.14 + 0.03 * bd; // 越近碼頭容許的速度越小
          g = vIn > vR ? 'R' : vIn > vN ? (cur === 'R' ? 'R' : 'N') : vIn < 0.06 ? 'D' : cur === 'R' ? 'N' : cur;
        }
      }
      if (g !== v.g && ap.t >= (v.gUntil || 0)) { v.g = g; v.gUntil = ap.t + (v.strongOff ? 1.2 : 2.5); }
      // 強風放寬時：船頭偏掉就多給油，讓推力把船頭拉回來
      const rpmD = relaxed && M.sog < 0.8 ? Math.max(ct.rpm, b.idleRpm + clamp(30 * hErr, 0, 700)) : ct.rpm;
      // 第一次進岸保持 18 節；船頭離碼頭約「1.5 個船身＋倒車煞停距離」收到 D 檔怠速（坐水很快掉到 7–8 節），
      // 之後空檔、倒車煞停（照上面的滑行／倒車邏輯）
      // 順序固定：18 節 → D 檔怠速（坐水，約 1.5 個船身掉到 7–8 節）→ 空檔 → 倒車加油煞到約 1 m/s → 空檔，再打離岸舵
      // 倒車加油（10 m 外可以；考試只限制 10 m 內 D 檔加油）比怠速倒車煞得快，戰略較重要早一點開始
      const offEst = (w.boatKey === 's168' ? 3.5 : 4.0) - 1.5;
      const aRb = 1.35 * TUNING.revThrustEff * b.hydro.tMax * b.hydro.tiR / b.hydro.mx;
      const rDist = (u) => Math.max(0, (u * u - 1) / (2 * aRb));
      const dNow = Math.min(M.dockDist, bd);
      if (v.fast == null) v.fast = !v.redone && M.sogKn > 12 ? 'H' : false;
      if (v.fast === 'H' && bd < offEst + 2 + 1.5 * b.L + glideGround(w, 4.3, fD, 1.0) + 2) v.fast = 'D';
      // 空檔滑不遠：算好滑行距離，空檔滑到打離岸舵的位置時約 1 m/s；還太快才倒車
      if (v.fast === 'D' && M.sog <= 4.4 && dNow <= offEst + 2 + glideGround(w, M.sog, fD, 1.0)) v.fast = 'N';
      if (v.fast === 'N' && M.sog <= 1.05) { v.fast = false; v.glide = true; v.rLatch = 2; v.g = 'N'; v.gUntil = ap.t + 1.0; }
      if (v.fast === 'N' && dNow <= offEst + rDist(M.sog) + 1) v.fast = 'R'; // 煞到 1 m/s 時還留約 4 m 滑進去
      if (v.fast === 'R' && M.sog <= 1.05) { v.fast = false; v.glide = true; v.rLatch = 2; v.g = 'N'; v.gUntil = ap.t + 1.0; }
      if (v.fast === 'H') { holdSpeed(ap, w, EXAM_KN, M); v.g = 'D'; }
      else if (v.fast === 'D' || v.fast === 'N') { goSlow(ap, v.fast, 0); v.g = v.fast; }
      else if (v.fast === 'R') {
        // 倒車煞時舵效相反：改用倒車舵把船身保持在 45° 線方向（不然船頭會被偏尾甩掉）
        go(ap, 'R', bd > 10.5 ? b.revMaxRpm : 0); v.g = 'R';
        steer(w, revWheel(w, norm(o.hD + 180), 0.3));
      }
      else goSlow(ap, v.g, v.g === 'R' ? 1300 : v.g === 'D' ? rpmD : 0);
      // 強風往外吹（碼頭外側 +y）：怠速推力壓不住船頭，45° 一路靠到船頭貼近碼頭，再用倒車把船尾拉進來
      if (v.pivot) { if (M.dockDist <= 0.5) { v.g = null; v.pvD = false; phase(ap, 'pivot'); } return; }
      const offAt = v.strongOff ? (relaxed ? 1.6 : 1.2) : (w.boatKey === 's168' ? 3.5 : 4.0) - 1.5 + OFF_K * clamp(M.sog - 0.5, 0, 0.9); // 太快時交給倒車先煞
      if (M.dockDist <= offAt) { phase(ap, 'off'); v.h0 = w.vessel.h; }
    } else if (ap.ph === 'pivot') {
      // 強風把船吹離碼頭時的靠法：船頭輕輕頂住碼頭碰墊當支點，D 檔＋離岸舵，
      // 推力把船尾推向碼頭（船頭被推力壓在碼頭上，不會被風吹開）；越接近平行舵越回正，擺平就空檔
      const bowIn = angleDiff(o.hB, w.vessel.h) * shore > 0;
      const ang = M.dockAngle, rD = w.vessel.r * R2D * shore; // rD＜0：船頭往外轉（船尾往碼頭）
      steer(w, bowIn ? off * clamp(ang / 6 + 0.25 * rD, 0.3, 3) : 0);
      // 船頭還沒碰到碰墊、還在往碼頭衝：先空檔等船頭輕輕靠上，再進檔推船尾（只換一次檔）
      if (!v.pvD && (M.bow[1] < 0.3 || -M.vg[1] < 0.15)) v.pvD = true;
      goSlow(ap, v.pvD ? 'D' : 'N', 0); // 怠速進檔推力就夠把船尾推進來
      // 船尾轉進來的角速度越快越早放空檔（讓它自己擺平），避免船尾撞上碼頭
      if (ang <= 5 + 3.5 * Math.abs(rD) || !bowIn) { if (M.dockDist <= 1.5) { phase(ap, 'final'); return; } }
      if (M.dockDist > 3 || ap.t - ap.tPh > 25) { v.g = null; v.settling = false; phase(ap, 'redo'); }
    } else if (ap.ph === 'off') {
      // 離岸舵：D 怠速推一下，船頭轉向與碼頭平行
      if (v.strongOff) {
        // 強風：空檔會被風吹開，離岸舵時保持 D 檔推（船尾被推向碼頭），擺到一定角度再倒車
        steer(w, off * 3);
        const pushT = 0.8;
        goSlow(ap, ap.t - ap.tPh < pushT && M.dockAngle > 15 ? 'D' : 'N', 0);
        if ((w.controls.wheel * off >= 0.6 && (ap.t - ap.tPh >= pushT || M.dockAngle <= 15)) || ap.t - ap.tPh > Math.max(2, pushT + 0.5)) phase(ap, 'brake');
        return;
      }
      // 不太快（1.6 m/s 以下）才進檔推一下幫船頭轉；還快就空檔，交給倒車煞
      if (v.offPush == null) v.offPush = M.sog < 1.6;
      goSlow(ap, v.offPush && ap.t - ap.tPh > 0.8 && ap.t - ap.tPh < 2.8 ? 'D' : 'N', 0); steer(w, off * 3);
      const aRo = 1.2 * TUNING.revThrustEff * b.hydro.tMax * b.hydro.tiR / b.hydro.mx;
      if (M.sog > 1.0 && M.dockDist < (M.sog * M.sog) / (2 * aRo) + 0.8) { v.offPush = null; phase(ap, 'brake'); return; }
      if (M.dockAngle <= 14 || M.dockDist <= 0.8 || ap.t - ap.tPh > 6) { v.offPush = null; phase(ap, 'brake'); }
    } else if (ap.ph === 'brake') {
      // 空檔 → 向岸舵 → R 檔煞停：倒車時船尾被拉向碼頭
      // 船尾在外（船頭朝碼頭）：向岸舵把船尾拉進；船頭已經朝外：改離岸舵，避免越拉越歪
      const bowOut = angleDiff(o.hB, w.vessel.h) * shore < 0;
      goSlow(ap, 'R', v.settling ? 1000 : 1500);
      // 船頭往外甩的角速度（度/秒，負＝往外）：提早回舵，甩太快就反打一點止住
      const outRate = w.vessel.r * R2D * shore;
      if (!bowOut && M.dockAngle > (v.strongOff ? 10 + 2.5 * Math.max(0, -outRate) : 6 + 1.5 * Math.max(0, -outRate))) steer(w, shore * 3); // 強風：早點回舵，停住時舵剛好回正
      else if (outRate < -1.5) steer(w, off * 2);
      else steer(w, 0);
      // 往前的速度沒了就放空檔（不要一直倒車，頂流會把船往後帶走）
      const fB = fv(o.hB), fwdV = M.vg[0] * fB[0] + M.vg[1] * fB[1];
      if (ap.t - ap.tPh > 1.5 && (M.sog < 0.1 || fwdV < -0.15)) { v.settling = true; phase(ap, 'final'); }
      // 已經貼在碼頭邊、擺平、幾乎停住：馬上空檔回正舵（風大時多等一下就又被吹開）
      if (ap.t - ap.tPh > 1 && M.dockDist <= 1.2 && M.dockAngle <= (throttleRelaxed(w) ? 12 : 8) && M.sog < (throttleRelaxed(w) ? 0.45 : 0.3)) { v.settling = true; phase(ap, 'final'); }
      if (ap.t - ap.tPh > 10) phase(ap, 'final');
    } else if (ap.ph === 'final') {
      // 已經貼近碼頭但還順著碼頭滑：怠速反向檔把船停住（舵回正），停了再空檔
      const fB = fv(o.hB), along = M.vg[0] * fB[0] + M.vg[1] * fB[1];
      // 順風滑得快時倒車要多給一點油才停得住（倒車不算「加油靠岸」）
      // 強風放寬：已經貼在碼頭邊、大致平行、速度夠慢 → 直接空檔（靠妥），不要再倒車
      const okRelaxed = throttleRelaxed(w) && M.dockDist <= 1.4 && M.dockAngle <= 13 && M.sog < 0.38;
      // 反向檔煞一次，慢下來就空檔；滑到 0.45 m/s 以上才再煞（怠速推力大，不要一直切換）
      // 頂風靠時船會被吹著往後滑：D 檔煞車會讓船頭衝向碼頭，滑得很快（0.7 m/s）才用
      if (!v.fb && !okRelaxed && M.dockDist <= 1.8 && (along > 0.45 || along < (v.pivot ? -0.7 : -0.45))) v.fb = along > 0 ? 'R' : 'D';
      if (v.fb && (v.fb === 'R' ? along < 0.2 : along > -0.2)) v.fb = null; // 早一點放空檔，剩下的讓船自己停
      if (okRelaxed) v.fb = null;
      goSlow(ap, v.fb || 'N', v.fb === 'R' && along > 0.35 ? 1300 : 0);
      steer(w, 0);
      // 被風吹離碼頭太遠：繞回去重新 45° 進岸
      if (M.dockDist > 6 || !Number.isFinite(M.dockDist)) { v.g = null; v.settling = false; phase(ap, 'redo'); return; }
      const braking = !!v.fb && ap.t - ap.tPh < 8;
      if (ap.t - ap.tPh > 0.8 && !braking) {
        // 強風：怠速斜切壓不過風，直接退出去重新 45° 進岸
        if (v.strongOff && M.dockDist > 1.5) { v.g = null; v.settling = false; phase(ap, 'redo'); return; }
        if (M.dockDist > 1.5 && M.dockDist < 8) phase(ap, 'creep');
        else if (M.dockAngle > 12) phase(ap, 'square');
      }
    } else if (ap.ph === 'redo') {
      // 先倒退離開碼頭一點，再走一般的進岸流程
      v.redone = true; v.fast = false; v.rLatch = false;
      // 沿 45° 線往外倒退（船尾不會掃到碼頭）
      goSlow(ap, 'R', 0); steer(w, revWheel(w, norm(o.hD + 180)));
      if (ap.t - ap.tPh > 4) phase(ap, 'transit');
    } else if (ap.ph === 'creep') {
      // 平行但離碼頭太遠：D 怠速＋向岸舵讓船頭斜向碼頭，再倒車＋向岸舵把船尾拉進來
      // 怠速舵效抵不過風時補一點油（仍在「10 m 內加油」上限以下）
      // 船頭穩定保持朝碼頭約 20°（用舵控制航向、角速度阻尼，避免上一個動作的迴轉把船頭甩出去），
      // 慢慢開近；船頭快碰到碼頭再倒車把船尾拉進來
      const hT = norm(o.hB + shore * clamp(8 + 6 * M.dockDist, 15, 35)), rD = w.vessel.r * R2D; // 離碼頭越遠切越深
      // 不要越走越快；但船頭偏掉時要有推力舵才有效（順風時空檔也會被吹著走）
      const hE = Math.abs(angleDiff(w.vessel.h, hT));
      // 進檔推到約 0.45 m/s 就空檔滑，滑到快停了才再推（不要一直切換）
      if (v.cpIn == null) v.cpIn = true;
      if (v.cpIn && (M.sog >= 0.45 || ap.t - (v.cpT ?? ap.t) > 2.5)) { v.cpIn = false; v.cpT = ap.t; }
      else if (!v.cpIn && (M.sog < 0.15 || ap.t - (v.cpT ?? ap.t) > 4)) { v.cpIn = true; v.cpT = ap.t; }
      goSlow(ap, v.cpIn ? 'D' : 'N', 0);
      steer(w, clamp(angleDiff(w.vessel.h, hT) / 4 - 0.6 * rD, -3, 3));
      if (M.dockDist <= 0.7 || ap.t - ap.tPh > 25) phase(ap, 'pull');
    } else if (ap.ph === 'pull') {
      // 倒車＋向岸舵：船尾被拉向碼頭，船身擺平就空檔
      const fB = fv(o.hB), fwdV = M.vg[0] * fB[0] + M.vg[1] * fB[1];
      goSlow(ap, 'R', 0); steer(w, shore * 3);
      // 船尾轉進來的角速度越快越早回空檔，避免擺過頭變成船頭朝外
      if (M.dockAngle <= 5 + 2 * Math.abs(w.vessel.r * R2D) || fwdV < -0.45 || ap.t - ap.tPh > 7) phase(ap, 'final');
    } else if (ap.ph === 'square') {
      // 船身沒擺平：船尾在外 → 倒車＋向岸舵把船尾拉進來；船頭在外 → D 怠速＋向岸舵把船頭帶進來
      const bowOut = angleDiff(o.hB, w.vessel.h) * shore < 0;
      goSlow(ap, bowOut ? 'D' : 'R', 0); steer(w, shore * 3);
      // 強風：怠速進檔轉得快，轉速越快越早放（讓船自己擺平），免得船尾甩上碼頭
      if (M.dockAngle <= (v.strongOff ? 6 + 0.8 * Math.abs(w.vessel.r * R2D) : 8 + 0.3 * Math.abs(w.vessel.r * R2D)) || ap.t - ap.tPh > (bowOut ? 2 : 3)) phase(ap, bowOut ? 'brake' : 'final');
    }
  },

  // 9 結束
  9(ap, w) { go(ap, 'N'); steer(w, 0); },
};

function turnHandler(ap, w, ex, M, key, straightFirst) {
  // 90 度轉向（18 節）：沿理想路線的直線前進，到轉彎起點開始打舵、打到滿舵，
  // 接近新航向依角速度提早回舵、保持新航向（油門固定）。理想航跡就是用同樣的方式算出來的。
  const r = w.route, o = r.obj, target = o[key], sign = r.m, v = ap.v, id = ex.cur.id;
  const lockIdx = stepIdxOf(ex, 'fullLock');
  if (ap.ph === 'start') {
    phase(ap, 'approach');
    v.line = segPts(r, id, 0, 1);
    const arc = r.items[id].segs[1].poses;
    v.arc0 = [arc[0].x, arc[0].y];
  }
  if (ap.ph === 'approach') {
    holdSpeed(ap, w, EXAM_KN, M);
    track(ap, w, v.line, M);
    const fL = fv(bearing(v.line[0], v.line[v.line.length - 1]));
    const toArc = (v.arc0[0] - M.pos[0]) * fL[0] + (v.arc0[1] - M.pos[1]) * fL[1];
    const ready = ex.cur.stepIdx >= lockIdx;
    if ((ready && toArc <= 0) || toArc < -8 || w.vessel.y > o.bankFarY - 40) { phase(ap, 'turn'); v.rpmT = w.engine.rpm; }
    return;
  }
  go(ap, 'D', v.rpmT);
  const rDeg = w.vessel.r * R2D;
  if (ap.ph === 'turn') {
    steer(w, sign * 3);
    if (Math.abs(w.controls.wheel) >= 2.95) v.full = true; // 一定要先轉到滿舵
    if (v.full && Math.abs(angleDiff(w.vessel.h, target)) <= turnLead(rDeg)) phase(ap, 'ease');
  } else {
    steer(w, holdWheel(w.vessel.h, target, rDeg));
    // 理想航跡在航向差 4° 內結束：之後就恢復定速 18 節
    if (Math.abs(angleDiff(w.vessel.h, target)) < 5) holdSpeed(ap, w, EXAM_KN, M);
  }
}
