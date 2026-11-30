import { rpmForSpeed } from '../physics/speed.js';
// 十個科目的步驟條件、科目完成條件與扣分規則（規格書第 11 章，非官方簡化規則）。
// c：判定用的情境，見 exam.js 的 makeCtx()。c.pen(點數, 原因, key) 扣分；同一個 key 一個科目只扣一次。

import { angleDiff, norm } from '../util/math.js';
import { bearing, distP, toLocal } from './geo.js';

/** 強風（設定風速 16 節以上）：靠岸 10 m 內放寬加油限制。只用怠速時舵壓不過風，船頭會被吹偏 */
export const STRONG_WIND_KN = 16;
export const throttleRelaxed = (w) => (w.env?.windKn ?? 0) >= STRONG_WIND_KN;

const absErr = (h, target) => Math.abs(angleDiff(target, h));

/** 船尾指向與最高大樓方位的偏差（度） */
export const sternTowerErr = (c) => Math.abs(angleDiff(norm(c.s.h + 180), bearing(c.M.stern, c.o.tower)));
/** 船頭指向與最高大樓方位的偏差（度） */
export const bowTowerErr = (c) => Math.abs(angleDiff(c.s.h, bearing(c.M.bow, c.o.tower)));

/** 竿子可及：搜救球在右舷船尾 1/3、距船殼 2 m 內（竿長 1.5 m＋手臂） */
export function poleReach(c) {
  const b = c.boat, l = toLocal(c.s, c.o.M);
  // 右舷後段：離船尾至少 1.3 m（不在引擎旁）、離船殼至少 0.5 m（不在船底），竿子 1.5 m 伸得到
  const fwdOk = l.fwd >= -b.L / 2 + 1.3 && l.fwd <= -b.L / 2 + b.L / 3 + 0.6;
  const side = l.stbd - b.B / 2;
  return { ok: fwdOk && side >= 0.5 && side <= 2.0 + c.o.mobR, fwd: l.fwd, side, fwdOk };
}

/** 船身與球列（碼頭）平行：航向和 S 型前進方向相差 tol 度以內 */
const parallel = (c, tol) => absErr(c.s.h, c.m === 1 ? 270 : 90) <= tol;

function passed(c, x0, dir) {
  const px = c.it.v.prevX ?? c.s.x;
  return (px - x0) * dir < 0 && (c.s.x - x0) * dir >= 0;
}

/** R 檔「加油到 18 節的位置」：前進 18 節的轉速，倒車轉速上限內 */
export const revRpm18 = (boat) => Math.min(rpmForSpeed(boat, 18), boat.revMaxRpm ?? boat.maxRpm);

/** 直線倒車：船（重心）倒退過了後退點（橫向 15 m 內）→ 考官喊「科目完成」；偏離直線另外扣分 */
function reachedBack(c) {
  const o = c.o, dir = Math.sign(o.revEnd[0] - o.E1[0]);
  return (c.s.x - o.back[0]) * dir >= 0 && Math.abs(c.s.y - o.back[1]) <= 15;
}

export const ITEMS = [
  // 0 開始
  {
    steps: {
      vest: (c) => c.it.age > 1.2,
      engine: (c) => c.gear === 'N' && c.it.age > 2.2,
      report: () => true,
    },
    update(c) {
      if (c.e.gear !== 'N' && !c.it.v.early) { c.it.v.early = true; c.pen(2, '還沒報告開始就進檔', 'early'); }
    },
    done: (c) => c.it.stepIdx >= 3 || c.it.v.early,
  },

  // 1 離岸
  {
    start(c) { c.it.v.revDist = 0; c.it.v.tN = -1; c.it.v.everD = false; },
    // 考生說話聲：做到這個動作時自動念出來（不計分）
    voice: [
      { step: 'shoreWheel', text: '向岸舵', when: (c) => c.wheel * c.shore >= 1.5 },
      { step: 'horn', text: '進空檔', when: (c) => c.gear === 'N' },
      { step: 'horn', text: '離岸舵', when: (c) => c.gear === 'N' && Math.abs(c.wheel) < 0.3 },
      { step: 'shoreWheel2', text: '向岸舵', when: (c) => c.it.v.revDist >= 9 && c.wheel * c.shore >= 1.0 },
      { step: 'parallel', text: '離岸舵', when: (c) => c.M.dockAngle <= 20 && Math.abs(c.wheel) < 1.5 }, // 快平行、開始回舵
    ],
    steps: {
      sternLine: () => true,
      shoreWheel: (c) => c.wheel * c.shore >= 1.5 && c.gear === 'D',
      stern45: (c) => c.M.dockAngle >= 45,
      horn: (c) => c.gear === 'N' && Math.abs(c.wheel) < 0.3 && c.hornsSince(c.it.v.tN) >= 3,
      rev18: (c) => c.gear === 'R' && c.rpm >= revRpm18(c.boat) - 250, // R 檔加油到 18 節的位置（倒車轉速上限內）
      shoreWheel2: (c) => c.it.v.revDist >= 9 && c.wheel * c.shore >= 1.0,
      parallel: (c) => c.M.dockAngle <= 12 && Math.abs(c.wheel) < 0.5,
      tower: (c) => c.M.dockAngle <= 8,
    },
    update(c) {
      const v = c.it.v;
      if (c.gear === 'D') v.everD = true;
      // 纜繩：後纜沒收就進檔、前纜沒收就倒車、尾開不到 45 度就收前纜
      const line = (k) => c.w.lines.find((l) => l.which === k);
      if (c.gear === 'D' && line('stern')?.attached) c.pen(3, '後纜還沒收就進檔', 'sternline');
      if (c.gear === 'R' && line('bow')?.attached) c.pen(5, '前纜還沒收就倒車', 'bowline');
      if (line('bow') && !line('bow').attached && v.bowRelAngle == null) {
        v.bowRelAngle = c.M.dockAngle;
        if (v.bowRelAngle < 40) c.pen(2, `尾開只有 ${Math.round(v.bowRelAngle)} 度就收前纜`, 'bowearly');
      }
      if (c.gear === 'N' && c.prevGear !== 'N') v.tN = c.t;
      if (c.gear === 'R' && c.prevGear !== 'R') {
        if (c.hornsSince(v.tN) < 3) c.pen(3, '倒車前沒有喊「叭、叭、叭」', 'horn');
        if (Math.abs(c.wheel) > 0.6) c.pen(2, '舵沒回正就倒車', 'center');
      }
      if (c.gear === 'R') v.revDist += c.stepDist;
    },
    done: (c) => c.it.v.revDist >= 5 && c.M.dockAngle <= 8 && c.M.dockDist >= 4,
  },

  // 2 直線倒車
  {
    start(c) { c.it.v.off = false; c.it.v.y0 = null; },
    steps: {
      keep: (c) => c.gear === 'R' && c.rpm >= revRpm18(c.boat) - 250, // 速度不動：油門保持 18 節的位置
      align: (c) => c.it.age > 0.8 && sternTowerErr(c) <= 4,
      back: (c) => reachedBack(c), // 倒退到後退點，考官喊「科目完成」（不用停住）
    },
    update(c) {
      const o = c.o, v = c.it.v, dir = Math.sign(o.revEnd[0] - o.E1[0]);
      const aligned = c.it.stepIdx > c.it.steps.findIndex((s) => s.id === 'align'); // 已經喊過「目標對準」
      const onStraight = (c.s.x - o.E1[0]) * dir >= 0 && (c.s.x - o.revEnd[0]) * dir <= 0;
      // 直線：以「目標對準」（船尾對齊最高大樓）那時的橫向位置為準，倒退過程側移超過 2.5 m 才算偏離
      if (v.y0 == null && aligned) v.y0 = c.s.y;
      if (onStraight && v.y0 != null) {
        const dev = Math.abs(c.s.y - v.y0);
        if (dev > 2.5 && !v.off) { v.off = true; c.pen(3, `直線倒車偏離航道 ${dev.toFixed(1)} m`, 'dev' + Math.floor(c.it.age / 10)); }
        if (dev < 1.5) v.off = false;
      }
      // 中途改 D 扣分
      if (c.gear === 'D' && distP(c.M.pos, o.back) > 12) c.pen(3, '直線倒車中途改前進檔', 'gearD');
      // 船尾要一直對著最高大樓（對齊之後偏超過 8° 扣分）
      v.devT = aligned && c.gear === 'R' && sternTowerErr(c) > 10 ? (v.devT || 0) + c.dt : 0;
      if (v.devT > 1.5) c.pen(2, `倒車時船尾偏離目標 ${Math.round(sternTowerErr(c))}°`, 'towerdev');
    },
    done: (c) => reachedBack(c),
  },

  // 3 S 型
  {
    start(c) { c.it.v.n = 0; c.it.v.prevX = c.s.x; },
    steps: {
      prep: (c) => c.s.y >= c.o.revY + 4,                 // 往外側（離開碼頭）出去
      shift: (c) => c.it.v.n >= 1 || (c.it.dist >= 25 && parallel(c, 8)), // 與球列平行

      b1: (c) => c.it.v.n >= 1,
      b2: (c) => c.it.v.n >= 2,
      b3: (c) => c.it.v.n >= 3,
      exit: (c) => c.it.v.n >= 3 && parallel(c, 6),        // 出 S 恢復平行直線
    },
    update(c) {
      const v = c.it.v, dir = -c.m; // 左靠版面 S 型往 −x
      const b = c.o.buoys[v.n];
      if (b && passed(c, b.p[0], dir)) {
        const dockSide = c.s.y < b.p[1];
        const want = v.n === 1 ? false : true; // 第 1、3 顆從碼頭側，第 2 顆從外側
        if (dockSide !== want) c.pen(10, `第 ${v.n + 1} 顆浮球繞錯邊`, 'wrong' + v.n);
        v.n++;
      }
      v.prevX = c.s.x;
    },
    done: (c) => c.it.v.n >= 3 && (c.s.x - c.o.buoys[2].p[0]) * -c.m >= 25 && (parallel(c, 10) || (c.s.x - c.o.buoys[2].p[0]) * -c.m >= 35), // 過第 3 顆後恢復平行才算完成
  },

  // 4 90 度轉向（一）
  turnItem('turn1H', false),
  // 5 90 度轉向（二）
  turnItem('turn2H', true),

  // 6 直線加速
  {
    start(c) { c.it.v.maxKn = 0; c.it.v.reached = false; c.it.v.prevX = c.s.x; },
    steps: {
      aim: (c) => bowTowerErr(c) <= 5,
      call: () => true,
      speed: (c) => c.M.sogKn >= c.boat.vAccelKn - 1.5,
      pass: (c) => c.it.v.passed,
    },
    update(c) {
      const v = c.it.v, target = c.boat.vAccelKn;
      v.maxKn = Math.max(v.maxKn, c.M.sogKn);
      // 要先對準目標、喊「目標對齊，直線加速」才加速：考試平常 18 節，還沒喊就超過 20 節＝提早加速
      const callIdx = c.it.steps.findIndex((s) => s.id === 'call');
      if (c.it.stepIdx <= callIdx && c.M.sogKn > 20) c.pen(2, '還沒對準目標就加速', 'aimfirst');
      if (c.M.sogKn >= target - 1.5) v.reached = true;
      if (v.reached && !v.passed && c.M.sogKn < target - 5) c.pen(3, '還沒到搜救球就提早減速', 'early');
      if (v.reached && absErr(c.s.h, c.o.accelH) > 10) c.pen(2, '加速時航向偏差超過 10°', 'heading');
      // 接近搜救球：船頭離球約 1 個船身，考官就說「科目完成」
      if (passed(c, c.o.M[0] - c.m * 1.5 * c.boat.L, c.m)) v.passed = true;
      v.prevX = c.s.x;
    },
    finish(c) { if (c.it.v.maxKn < c.boat.vAccelKn - 2) c.pen(3, `最高只到 ${c.it.v.maxKn.toFixed(1)} 節（目標約 ${c.boat.vAccelKn} 節）`, 'slow'); },
    done: (c) => c.it.v.passed,
  },

  // 7 人員收救
  {
    start(c) { c.it.v.slowed = false; c.it.v.attempts = 0; c.it.v.rpm0 = c.rpm; },
    steps: {
      slow: (c) => c.it.v.slowed,
      call: () => true,
      uturn: (c) => absErr(c.s.h, c.o.accelH) >= 150,
      approach: (c) => distP(c.M.pos, c.o.M) <= 16 && toLocal(c.s, c.o.M).stbd > 0,
      idle: (c) => c.gear !== 'D' || c.rpm <= c.boat.idleRpm + 200, // 收油到怠速（或已經空檔）
      stop: (c) => c.it.v.revUsed && c.M.sog < 0.3 && c.gear === 'N' && distP(c.M.pos, c.o.M) <= 9,
      pole: (c) => c.it.v.poleOk,
    },
    update(c) {
      const v = c.it.v;
      // 自己減速：收油（轉速明顯下降）、退空檔，或速度已降到 20 節以下
      if (c.gear !== 'D' || c.rpm <= v.rpm0 - 500 || c.M.sogKn <= 20) v.slowed = true;
      if (c.gear === 'R' && distP(c.M.pos, c.o.M) <= 25) v.revUsed = true; // 倒車抵消慣性
      if (c.it.age >= 2.5 && !v.slowed && !v.slowPen) { v.slowPen = true; c.pen(3, '科目完成後 2 秒內沒有自己減速', 'slow'); }
      const ob = c.M.stern, dProp = distP(ob, c.o.M);
      if (dProp < 2 && c.gear !== 'N') c.pen(10, '搜救球在舷外機 2 m 內仍在檔（危險）', 'prop', true);
    },
    done: (c) => c.it.v.poleOk,
  },

  // 8 靠岸（含搜救球後方待命）
  {
    start(c) { c.it.v.phase = 'backoff'; c.it.v.cmd = false; c.it.v.revUsed = false; },
    voice: [
      { step: 'd10', text: '減速靠岸', when: (c) => ITEMS[8].steps.d10(c) },
      { step: 'off', text: '離岸舵', when: (c) => ITEMS[8].steps.off(c) },
      { step: 'parallel', text: '進空檔', when: (c) => ITEMS[8].steps.parallel(c) },
      { step: 'brake', text: '向岸舵，進R檔', when: (c) => c.gear === 'R' },
      { step: 'brake', text: '空檔，靠岸完成', when: (c) => ITEMS[8].steps.brake(c) },
    ],
    steps: {
      backoff: (c) => toLocal(c.s, c.o.M).fwd >= 5,
      wait: (c) => c.it.v.cmd,
      approach45: (c) => c.M.lineDist <= 22 && c.M.dockAngle >= 25 && c.M.dockAngle <= 65,
      d10: (c) => c.M.bowLine <= 10.5 && (c.gear === 'N' || c.rpm <= c.boat.idleRpm + 150 || throttleRelaxed(c.w)),
      off: (c) => c.M.bowLine <= 10.5 && c.wheel * c.off >= 0.5,
      parallel: (c) => c.M.dockAngle <= 20 && c.gear !== 'D', // 快平行了先空檔
      brake: (c) => c.it.v.revUsed && c.M.sog < 0.2 && c.gear === 'N',
    },
    update(c) {
      const v = c.it.v, o = c.o;
      if (v.phase === 'backoff' && toLocal(c.s, o.M).fwd >= 5) {
        v.phase = 'wait';
        v.cmdAt = c.it.age + c.ex.waitSeconds();
      }
      if (v.phase === 'wait') {
        if (distP(c.M.pos, o.waitP) > 25 || c.M.dockDist < 40) c.pen(3, '考官說「科目靠岸」前就離開待命區', 'leave');
        if (c.it.age >= v.cmdAt) { v.cmd = true; v.phase = 'dock'; c.examiner('dock'); }
      }
      if (v.phase === 'dock') {
        // 進到「向岸舵 → R 檔」這一步之後的倒車才算（進岸途中提早用的倒車不算煞停）
        if (c.gear === 'R' && c.it.steps[c.it.stepIdx]?.id === 'brake') v.revUsed = true;
        if (c.M.bowDock <= 10 && c.gear === 'D' && c.rpm > c.boat.idleRpm + 250 && !throttleRelaxed(c.w)) c.pen(3, '距碼頭 10 m 內還在加油', 'throttle');
      }
    },
    // 強風放寬時：靠到碼頭邊、大致平行、空檔且幾乎停住就算靠妥（風一直把船吹開，完全停住做不到）
    // 口訣最後是「R 檔把船尾帶入 → 空檔，科目完成」：舵停在向岸舵也算
    done: (c) => c.it.v.phase === 'dock' && c.M.dockDist <= 1.5 && c.M.dockAngle <= (throttleRelaxed(c.w) ? 15 : 12) && c.M.sog < (throttleRelaxed(c.w) ? 0.4 : 0.25) && c.gear === 'N'
      && Math.abs(c.s.x - c.o.berth.x) < 20,
  },

  // 9 結束
  {
    steps: {
      neutral: (c) => c.gear === 'N',
      moor: () => true,
      end: () => true,
    },
    // 靠妥後空檔就開始繫纜（船固定在碼頭邊，不再被風吹撞）
    update(c) { if (c.it.stepIdx >= 1 && c.M.dockDist < 2) c.w.moored = true; },
    done: (c) => c.it.stepIdx >= 3,
  },
];

function turnItem(key, straightFirst) {
  return {
    start(c) { c.it.v.full = false; c.it.v.over = 0; c.it.v.hold = 0; },
    steps: {
      ...(straightFirst ? { straight: (c) => c.it.dist >= 5 } : {}),
      callTurn: () => true,
      fullLock: (c) => c.wheel * c.turnSign >= 2.9,
      ease: (c) => absErr(c.s.h, c.o[key]) <= 25,
      done: (c) => absErr(c.s.h, c.o[key]) <= 6,
    },
    update(c, dt) {
      const v = c.it.v, target = c.o[key];
      if (c.wheel * c.turnSign >= 2.9) v.full = true;
      // 轉過頭：往轉向方向超過目標航向
      const over = angleDiff(target, c.s.h) * c.turnSign;
      if (v.full) v.over = Math.max(v.over, over);
      v.hold = absErr(c.s.h, target) <= 5 && Math.abs(c.wheel) < 0.7 ? v.hold + dt : 0;
    },
    finish(c) {
      if (!c.it.v.full) c.pen(2, '沒有轉到滿舵', 'full');
      if (c.it.v.over > 15) c.pen(3, `轉過頭 ${Math.round(c.it.v.over)}°`, 'over');
    },
    done: (c) => c.it.v.full && c.it.v.hold >= 0.8,
  };
}
