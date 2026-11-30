// 十個科目的理想路線（與設計稿 docs/design/course-and-ui.html 的 buildRoute 相同）。
// 'ebb'＝左靠・退潮版面（船頭朝 −x 上游）；'flood'＝右靠・漲潮版面（對 x=0 鏡像）。
// 人員收救的搜救球永遠放在右舷（不隨鏡像），因為收救人員固定在右舷船尾。

import { turnShape, placeTurn } from './turnShape.js';
import { norm, fv, sv, add, sub, mul, hdg, dist, clamp } from '../util/math.js';

function catmull(pts, n) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      const c = (k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      out.push([c(0), c(1)]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const line = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
function posesFromPath(pts, mode) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let h = hdg(b[0] - a[0], b[1] - a[1]);
    if (mode === 'rev') h = norm(h + 180);
    return { x: p[0], y: p[1], h };
  });
}
/** dh>0 右轉（順時針），dh<0 左轉 */
function arcTurn(c, r, h0, dh) {
  const n = Math.max(8, Math.round(Math.abs(dh) / 5)), out = [], k = dh > 0 ? -r : r;
  for (let i = 0; i <= n; i++) {
    const h = h0 + dh * i / n, s = sv(h);
    out.push({ x: c[0] + k * s[0], y: c[1] + k * s[1], h: norm(h) });
  }
  return out;
}

export const ITEM_NAMES = ['開始', '離岸', '直線倒車', 'S 型', '90 度轉向（一）', '90 度轉向（二）', '直線加速', '人員收救', '靠岸', '結束'];
// 實際考試從離岸開始、靠岸結束（開始、結束兩項只留在資料裡，不列入考試）
export const FIRST_ITEM = 1, LAST_ITEM = 8;
export const EXAM_ITEMS = ITEM_NAMES.map((_, i) => i).filter((i) => i >= FIRST_ITEM && i <= LAST_ITEM);

/**
 * @param {'ebb'|'flood'} tide
 * @param {object} boat  data/boats.json 中的一艘
 * @param {object} C     data/course.json
 */
export function buildRoute(tide, boat, C) {
  const m = tide === 'ebb' ? 1 : -1;
  const P = (x, y) => [m * x, y];
  const H = (h) => norm(m === 1 ? h : 360 - h);
  const { L, B } = boat, L2 = L / 2;
  const turnR = m === 1 ? '右' : '左', awayDir = m === 1 ? '左' : '右', shoreDir = m === 1 ? '左' : '右', offDir = m === 1 ? '右' : '左';
  const items = [];
  const pose = (p, h) => ({ x: p[0], y: p[1], h: norm(h) });
  const item = (id, src) => { const it = { id, name: ITEM_NAMES[id], src, segs: [], cps: [], done: null, doneText: '' }; items.push(it); return it; };
  const seg = (it, mode, poses, v) => it.segs.push({ mode, poses, v });
  const cp = (it, p, text) => it.cps.push({ x: p[0], y: p[1], text });

  const pole = P(C.poleX, 0);
  const berthC = P(C.berthX, C.berthClear + B / 2), hB = H(270), berth = pose(berthC, hB);

  const i0 = item(0, '草稿');
  seg(i0, 'hold', [berth, berth]);
  cp(i0, berthC, '穿救生衣、開船前檢查'); cp(i0, berthC, '空檔發動'); cp(i0, berthC, '報告開始');
  i0.done = berth; i0.doneText = '報告完成、解纜後';

  // 1 離岸
  const i1 = item(1, '口訣');
  const bowP = add(berthC, mul(fv(hB), L2));
  const pv = [];
  for (let k = 0; k <= 12; k++) { const h = hB - m * 45 * k / 12; pv.push(pose(sub(bowP, mul(fv(h), L2)), h)); }
  seg(i1, 'pivot', pv);
  const h45 = H(225), c1 = [pv[12].x, pv[12].y], c2 = add(c1, mul(fv(h45), -10));
  seg(i1, 'rev', posesFromPath(line(c1, c2, 10), 'rev'), 7);
  // 退後約 10 m 後向岸舵打滿：倒車（R 檔 18 節位置、約 8–9 節）迴轉到跟碼頭平行，半徑約 0.9 個船長
  const rr1 = 0.9 * L, md0 = norm(h45 + 180), dhm = m * 45, kk = dhm > 0 ? -rr1 : rr1;
  const rc = sub(c2, mul(sv(md0), kk));
  const rt = arcTurn(rc, rr1, md0, dhm).map((p) => ({ x: p.x, y: p.y, h: norm(p.h + 180) }));
  seg(i1, 'rev', rt, 8);
  const E1 = rt.at(-1), revY = E1.y;
  cp(i1, bowP, `向岸舵（${shoreDir}）打滿、進檔不加油`);
  cp(i1, c1, '船尾開大於 45 度，喊「前纜收」'); cp(i1, c1, '空檔 → 離岸舵（回正），喊「叭、叭、叭」三聲');
  cp(i1, add(c1, mul(fv(h45), -3)), 'R 檔加油到 18 節的位置');
  cp(i1, c2, `退後離岸約 10 公尺 → 向岸舵（${shoreDir}）打滿`);
  cp(i1, [E1.x, E1.y], '快跟碼頭平行 → 離岸舵（回正）'); cp(i1, [E1.x, E1.y], '科目完成，接續直線倒車');
  i1.done = E1; i1.doneText = '船身與碼頭平行、船尾對準最高大樓';

  // 2 直線倒車：船尾對準最高大樓，一路直線倒退到後退點（科目完成後才往外出去準備 S 型）
  const i2 = item(2, '口訣');
  const bx = C.backX, back = P(bx, revY), revEnd = back;
  seg(i2, 'rev', posesFromPath(line([E1.x, E1.y], back, 22), 'rev'), 6);
  cp(i2, [E1.x + m * 4, revY], '速度不動（18 節位置），船尾對準最高大樓，喊「目標對準」');
  cp(i2, [(E1.x + back[0]) / 2, revY], '保持直線：偏了就修，打舵方向＝船尾轉向');
  cp(i2, back, '倒退到後退點，考官說「科目完成」：空檔 → D 檔、油門直接 18 節，接續 S 型');
  i2.done = pose(back, hB); i2.doneText = '直線倒退到後退點';

  // 3 S 型：先往外側（離開碼頭）出去，再往碼頭側靠，第 1 顆從碼頭側通過
  const i3 = item(3, '草稿');
  const sideIn = m === 1 ? '左' : '右', b1 = m === 1 ? '右' : '左', b2 = m === 1 ? '左' : '右', outDir = m === 1 ? '右' : '左';
  // S 型（18 節）：浮球相距約 60 m。
  // 進 S 前先與第 1 顆球平行（相距一個船身）直線前進；球與球之間小角度切入，通過每顆球時船身都與球列平行；
  // 出 S 後一樣保持平行（相距一個船身）直線前進，接 90 度轉向。
  const bY = C.buoysS[0].y, bx1 = C.buoysS[0].x, bD = C.buoysS[0].x - C.buoysS[1].x, bx3 = C.buoysS[2].x;
  const yS = bY - L;                                   // 碼頭側，離球一個船身
  const sRaw = [[bx, revY], [bx - 10, revY + 2.5], [bx - 22, yS - 0.6], [bx - 34, yS]];
  for (let x = bx - 40; x > bx1; x -= 5) sRaw.push([x, yS]);                       // 與第 1 顆平行
  for (let x = bx1; x >= bx3; x -= 4) sRaw.push([x, bY - L * Math.cos(Math.PI * (bx1 - x) / bD)]); // 小角度切入
  for (let x = bx3 - 5; x >= -130; x -= 5) sRaw.push([x, yS]);                      // 出 S 保持平行
  const sPts = sRaw.map((p) => P(p[0], p[1]));
  seg(i3, 'fwd', posesFromPath(catmull(sPts, 2), 'fwd'), 10);
  cp(i3, P(bx - 16, revY + 4), `科目完成後，往${outDir}（外側）出去，與第 1 顆球平行、相距一個船身`);
  cp(i3, P(bx1 + 25, yS), '保持平行直線前進（18 節）');
  cp(i3, P(bx1, yS), `第 1 顆：球在${b1}舷${m === 1 ? '' : '（左進）'}，過球後小角度切入`);
  cp(i3, P(bx1 - bD, bY + L), `第 2 顆：球在${b2}舷（船走外側），過球就回舵`);
  cp(i3, P(bx3, yS), `第 3 顆：球在${b1}舷，出 S 保持平行`);
  cp(i3, P(-115, yS), '出 S 型：與球列平行、直線前進，接 90 度轉向');
  i3.done = pose(P(-130, yS), hB); i3.doneText = '通過第 3 顆浮球、恢復平行直線';

  // 4、5 兩次 90 度轉向（18 節，轉彎半徑約 C.turnRadius）
  // 90 度轉向的理想航跡：用物理引擎在無風無流、18 節實際轉一次得到（自動示範用同樣的方式轉）
  const shape = turnShape(boat, 18);
  const toWorld = (p) => ({ x: m * p.x, y: p.y, h: H(p.h) });          // 退潮基準座標 → 目前潮汐
  const tx = -160; // 出 S 後直線約 30 m 再轉（先喊「90 度」「滿舵」）
  const i4 = item(4, '口訣');
  seg(i4, 'fwd', posesFromPath(line(P(-130, yS), P(tx, yS), 8), 'fwd'), 9);
  const a4b = placeTurn(shape, [tx, yS], 270, 1), a4 = a4b.map(toWorld); seg(i4, 'fwd', a4, 6);
  const e4 = a4b[a4b.length - 1];
  cp(i4, P(tx + 14, yS), `喊「${turnR} 90 度」`); cp(i4, P(tx, yS), `喊「${turnR}滿舵」，轉滿 3 圈`);
  cp(i4, [a4[Math.floor(a4.length * 0.55)].x, a4[Math.floor(a4.length * 0.55)].y], '接近新航向，提前回舵');
  cp(i4, [a4[a4.length - 1].x, a4[a4.length - 1].y], '喊「90 度到」');
  i4.done = a4[a4.length - 1]; i4.doneText = '航向轉到位（±5°）、舵回正';

  const i5 = item(5, '口訣');
  const s5 = [e4.x, e4.y + 36];   // 兩次轉向之間直線約 36 m：第一次轉完穩住、考官宣布、直線 5 m、喊完「90 度」「滿舵」再轉
  seg(i5, 'fwd', posesFromPath(line(P(e4.x, e4.y), P(s5[0], s5[1]), 8), 'fwd'), 9);
  const a5b = placeTurn(shape, s5, 0, 1), a5 = a5b.map(toWorld); seg(i5, 'fwd', a5, 6);
  const e5 = a5b[a5b.length - 1];
  cp(i5, P(e4.x, e4.y + 26), `喊「${turnR} 90 度」`); cp(i5, P(s5[0], s5[1]), `喊「${turnR}滿舵」，轉滿 3 圈`);
  cp(i5, [a5[Math.floor(a5.length * 0.55)].x, a5[Math.floor(a5.length * 0.55)].y], '接近新航向，提前回舵');
  cp(i5, [a5[a5.length - 1].x, a5[a5.length - 1].y], '喊「90 度到」');
  i5.done = a5[a5.length - 1]; i5.doneText = '航向轉到位（±5°）、舵回正';

  // 6 直線加速：航道就在第二次 90 度轉完的那條線上
  const i6 = item(6, '口訣');
  // 搜救球：跟直線倒車的後退點對齊，再往後退方向 2 個船身（不要太遠）
  const mobX = C.backX + (C.mobLengthsPastBack ?? 2) * L;
  const AY = e5.y, a6e = P(mobX, AY);
  seg(i6, 'fwd', posesFromPath(line(P(e5.x, AY), a6e, 40), 'fwd'), 34);
  cp(i6, P(e5.x + 12, AY), '喊「直線加速」'); cp(i6, P(e5.x + 40, AY), '船頭對準最高大樓，對準了才加速');
  cp(i6, P(40, AY), `加速並維持約 ${boat.vAccelKn} 節`); cp(i6, a6e, '經過搜救球：考官說「科目完成」');
  i6.done = pose(a6e, H(90)); i6.doneText = '船身經過搜救球正橫';

  // 7 人員收救
  const i7 = item(7, '口訣');
  // 過了搜救球約 3 個船身就開始迴轉（不要開太遠）
  const uturnX = mobX + (C.uturnLengths ?? 3) * L;
  seg(i7, 'fwd', posesFromPath(line(a6e, P(uturnX, AY), 5), 'fwd'), 20);
  // U 型迴轉（半徑依船長，18 節轉得過來）轉 180°＋alpha，出彎時船頭已經對著搜救球右舷的接近線；
  // alpha 算到出彎點剛好落在接近線上 → 一條順的 U 弧接直線，不會折回來
  const M = P(mobX, AY + C.mobOffset), uR = clamp(L * 1.6, 10, C.uturnR); // 約 18 節的迴轉半徑：168 約 12 m、戰略約 15 m
  const geomFor = (al) => {
    const hA = H(270 - al), stopC = sub(add(M, mul(fv(hA), L / 6 + 0.6)), mul(sv(hA), B / 2 + 1.0)); // 停船點：球在右舷後段，離船殼約 1 m（竿子碰得到、不會碰到船）
    const ut = arcTurn(P(uturnX, AY + uR), uR, H(90), -m * (180 + al)), e = ut.at(-1), sA = sv(hA);
    return { hA, stopC, ut, off: (e.x - stopC[0]) * sA[0] + (e.y - stopC[1]) * sA[1] };
  };
  let lo = 0, hi = 80;
  const sgnLo = Math.sign(geomFor(lo).off);
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (Math.sign(geomFor(mid).off) === sgnLo) lo = mid; else hi = mid; }
  const { hA, stopC } = geomFor((lo + hi) / 2);
  const uC = P(uturnX, AY + uR);
  const ut = geomFor((lo + hi) / 2).ut; seg(i7, 'fwd', ut, 18);
  const Uend = [ut[ut.length - 1].x, ut[ut.length - 1].y];
  // 出彎後一條對準搜救球右舷的直線，頂流慢速接近
  const Q = sub(stopC, mul(fv(hA), 15));
  seg(i7, 'fwd', posesFromPath(line(Uend, stopC, 5), 'fwd'), 7);
  cp(i7, P(mobX + 12, AY), '自己記得減速，回 18 節'); cp(i7, P(uturnX + uR, AY + uR), `18 節${awayDir}迴轉`);
  cp(i7, Uend, '喊「人員收救」'); cp(i7, Q, '頂流慢速接近，球放右舷');
  cp(i7, sub(stopC, mul(fv(hA), 4)), '球到右舷中段：倒車煞停、空檔'); cp(i7, M, '右舷船尾人員用 1.5 m 竿子碰球');
  i7.done = pose(stopC, hA); i7.doneText = '竿子碰到球（船停、空檔）';

  // 8 靠岸（先在搜救球後方待命，等考官「科目靠岸」）
  const i8 = item(8, '口訣');
  const hD = H(225), bowA = sub(pole, mul(fv(hD), 5.66)), cA = sub(bowA, mul(fv(hD), L2)), lS = sub(cA, mul(fv(hD), 18));
  // 碼頭上一排 6 根黃色高柱：45° 進岸線延伸碰到的那一根＝「第二根」（右靠數右邊、左靠數左邊）
  const RP = C.refPosts || { y: -3.4, spacing: 18, count: 6 };
  const aimXb = C.poleX + (RP.y - 0) * 1;               // 退潮基準座標：225° 線每往岸 1 m，x 也減 1 m
  const refPosts = [];
  for (let k = 0; k < (RP.count ?? 6); k++) refPosts.push(P(aimXb + RP.spacing * (1 - k), RP.y));
  const aimPost = P(aimXb, RP.y);
  const dhD = -m * 45, rr = 10, sgn = dhD > 0 ? -1 : 1, h0 = H(270);
  const cc = sub(lS, mul(sv(hD), sgn * rr)), aStart = add(cc, mul(sv(h0), sgn * rr)), laneY = aStart[1];
  const Wt = sub(sub(M, mul(fv(hA), 10)), mul(sv(hA), B / 2 + 2.5));
  seg(i8, 'rev', posesFromPath(line(stopC, Wt, 8), 'rev'), 3);
  seg(i8, 'hold', [pose(Wt, hA), pose(Wt, hA)], 3.2);
  const ax = m * aStart[0]; // 退潮基準座標下的進彎點
  // 回航：從待命點斜斜開到 45° 進岸線起點前的回航線（點位跟著搜救球位置走）
  const wb = m * Wt[0], mid = P((wb + ax + 45) / 2, (Wt[1] + laneY) / 2);
  seg(i8, 'fwd', posesFromPath(catmull([Wt, mid, P(ax + 45, laneY), P(ax + 20, laneY), aStart], 10), 'fwd'), 16);
  seg(i8, 'fwd', arcTurn(cc, rr, h0, dhD), 6);
  seg(i8, 'fwd', posesFromPath(line(lS, cA, 10), 'fwd'), 4);
  const bl = [];
  for (let k = 0; k <= 16; k++) { const t = k / 16, e = t * t * (3 - 2 * t); bl.push({ x: cA[0] + (berthC[0] - cA[0]) * e, y: cA[1] + (berthC[1] - cA[1]) * e, h: norm(hD + (hB - hD) * e) }); }
  seg(i8, 'blend', bl);
  const bow10 = sub(pole, mul(fv(hD), 14.14)), c10 = sub(bow10, mul(fv(hD), L2));
  cp(i8, add(stopC, mul(fv(hA), -6)), '科目完成後，倒退到搜救球後方待命');
  cp(i8, Wt, '自己控船、頂流保持位置；考官說「科目靠岸」才開始靠岸');
  cp(i8, lS, `45 度進岸，對準碼頭黃色柱子（${m === 1 ? '左' : '右'}邊第二根）`); cp(i8, c10, '船頭距碼頭 10 公尺：D 檔（減速）');
  cp(i8, cA, `3–5 公尺：離岸舵（${offDir}）`);
  cp(i8, [bl[8].x, bl[8].y], `船頭轉動時：空檔 → 向岸舵（${shoreDir}）→ R 檔煞停 → 空檔`);
  cp(i8, berthC, '停好後回正舵');
  i8.done = berth; i8.doneText = '靠妥、空檔、舵回正';

  const i9 = item(9, '草稿');
  seg(i9, 'hold', [berth, berth]);
  cp(i9, berthC, '空檔'); cp(i9, berthC, '繫纜'); cp(i9, berthC, '熄火、報告結束');
  i9.done = berth; i9.doneText = '報告結束';

  for (const it of items) {
    let total = 0, rev = 0;
    for (const s of it.segs) for (let i = 1; i < s.poses.length; i++) { const d = dist(s.poses[i], s.poses[i - 1]); total += d; if (s.mode === 'rev') rev += d; }
    it.len = total; it.rev = rev;
  }

  return {
    tide, m, items, turnR, awayDir, shoreDir, offDir,
    obj: {
      pole, refPosts, aimPost, berth, berthC, revY, laneY, back, revEnd, M, uC, waitP: Wt,
      buoys: C.buoysS.map((b) => ({ p: P(b.x, b.y), red: b.red, r: C.buoyRadius })),
      mobR: C.mobRadius,
      dock: { x0: Math.min(m * C.dock.x0, m * C.dock.x1), x1: Math.max(m * C.dock.x0, m * C.dock.x1), width: C.dock.width },
      bankNearY: C.bankNearY, bankFarY: C.bankFarY, E1: [E1.x, E1.y], accelY: AY,
      hA, stopC, uR, hD, lS, cA, hB,
      turn1H: H(0), turn2H: H(90), accelH: H(90),
      // 最高大樓：直線倒車回頭對準、直線加速向前對準，取航道延長方向上的那一棟
      tower: (() => { const L = C.landmarks || {}; const t = m === 1 ? L.towerDown : L.towerUp; return t ? [t.x, t.y] : [m * 2400, 20]; })(),
      frames: (C.yellowFrames || []).map((f) => ({ x: m * f.x, kind: f.kind })), gangwayX: m * (C.gangwayX ?? 0),
      // 停泊的船：外側（河那一面）或內側（靠岸那一面）
      obstacles: (C.mooredBoats || []).map((b) => {
        const inner = b.side === 'inner', W = C.dock.width;
        return { x0: Math.min(m * (b.x - b.len / 2), m * (b.x + b.len / 2)), x1: Math.max(m * (b.x - b.len / 2), m * (b.x + b.len / 2)), y0: inner ? -W - 0.3 - b.beam : 0, y1: inner ? -W - 0.3 : 0.3 + b.beam, beam: b.beam, len: b.len, cx: m * b.x, inner };
      }),
    },
  };
}

/** 各科目的起點姿態（給「從某科開始」使用） */
export function itemStartPose(route, id) {
  const it = route.items[id];
  return { ...it.segs[0].poses[0] };
}
