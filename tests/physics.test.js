// 船性校正目標（規格書第 4 章）。數值為推估，目的是讓兩艘船的差異與口訣情境合理。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openWater } from './helpers.js';
import { run, step, drainEvents } from '../src/physics/world.js';
import { leverFor } from '../src/input/controls.js';
import { KN, angleDiff } from '../src/util/math.js';

const kn = (w) => w.vessel.u / KN;
function cruise(key, rpm, seconds = 60) {
  const w = openWater(key);
  w.controls.lever = leverFor('D', rpm, w.boat);
  run(w, seconds);
  return w;
}
function turnRadius(key, rpm) {
  const w = cruise(key, rpm, 40);
  w.controls.wheel = 3;
  run(w, 25);
  return Math.hypot(w.vessel.u, w.vessel.v) / Math.abs(w.vessel.r);
}

test('直線加速：戰略約 4600–4900 rpm 達 26 節，168 約 5200–5500 rpm 達 24 節', () => {
  assert.ok(Math.abs(kn(cruise('strategy', 4750)) - 26) < 1.0);
  assert.ok(Math.abs(kn(cruise('s168', 5350)) - 24) < 1.0);
});

test('最高速：戰略約 33 節、168 約 27 節', () => {
  assert.ok(Math.abs(kn(cruise('strategy', 6000)) - 33) < 1.0);
  assert.ok(Math.abs(kn(cruise('s168', 6000)) - 27) < 1.0);
});

test('進檔怠速（不加油）約 7–8 節：D 前進、R 倒退', () => {
  for (const key of ['strategy', 's168']) {
    const w = openWater(key);
    w.controls.lever = leverFor('D', w.boat.idleRpm, w.boat);
    run(w, 200);
    const v = kn(w);
    assert.ok(v > 7 && v < 8, `${key} idle ${v}`);
    const r = openWater(key);
    r.controls.lever = leverFor('R', r.boat.idleRpm, r.boat);
    run(r, 200);
    assert.ok(-kn(r) > 7 && -kn(r) < 8, `${key} R idle ${kn(r)}`);
  }
});

test('迴轉半徑：168 比戰略小；高速比低速大', () => {
  const sLow = turnRadius('strategy', 1200), sHigh = turnRadius('strategy', 3350);
  const cLow = turnRadius('s168', 1200), cHigh = turnRadius('s168', 4090);
  assert.ok(cLow < sLow, `168 ${cLow} < 戰略 ${sLow}`);
  assert.ok(sLow > 9 && sLow < 20, `戰略低速 ${sLow}`);
  assert.ok(cLow > 5 && cLow < 13, `168 低速 ${cLow}`);
  // 18 節滿舵：約 1.5–2 個船身（考試 S 型、90 度轉向都用 18 節）
  assert.ok(sHigh > sLow * 1.2 && sHigh > 12 && sHigh < 24, `戰略 18 節 ${sHigh}`);
  assert.ok(cHigh > cLow * 1.2 && cHigh < sHigh, `168 18 節 ${cHigh}`);
});

test('方向盤右轉、前進 → 船頭右轉（順時針）', () => {
  const w = cruise('strategy', 1200, 20);
  const h0 = w.vessel.h;
  w.controls.wheel = 2;
  run(w, 5);
  assert.ok(angleDiff(h0, w.vessel.h) > 5);
});

test('倒車時打舵方向＝船尾轉向：右舵倒車，船尾往右、船頭往左', () => {
  const w = openWater('s168');
  w.controls.lever = leverFor('R', 1800, w.boat);
  run(w, 8);
  const h0 = w.vessel.h;
  w.controls.wheel = 3;
  run(w, 6);
  assert.ok(angleDiff(h0, w.vessel.h) < -5, `heading change ${angleDiff(h0, w.vessel.h)}`);
});

test('空檔從靜止轉舵：幾乎不會轉向', () => {
  const w = openWater('strategy');
  w.controls.wheel = 3;
  run(w, 10);
  assert.ok(Math.abs(angleDiff(90, w.vessel.h)) < 0.5);
});

test('倒車 1800 rpm 約 7–10 節，且有偏尾', () => {
  for (const key of ['strategy', 's168']) {
    const w = openWater(key);
    w.controls.lever = leverFor('R', 1800, w.boat);
    run(w, 30);
    assert.ok(-kn(w) > 7 && -kn(w) < 10, `${key} ${kn(w)}`);
    assert.ok(Math.abs(w.vessel.r) > 0.01, 'prop walk yaw');
  }
});

test('無動力時船隨水流漂（對地速度約等於流速）', () => {
  const w = openWater('strategy', { currentKn: 1.0, tide: 'flood' });
  run(w, 60);
  const vx = w.vessel.u * Math.sin(w.vessel.h * Math.PI / 180) + w.last.current[0];
  assert.ok(Math.abs(vx / KN + 1.0) < 0.15, `drift ${vx / KN}`);
});

test('側風把空檔的船往下風吹', () => {
  // 場地 +y 指向真實 196°；真實來向 196° 的風把船往 −y 吹
  const w = openWater('strategy', { windKn: 15, windFromDeg: 196 });
  const y0 = w.vessel.y;
  run(w, 30);
  assert.ok(w.vessel.y < y0 - 3, `moved ${w.vessel.y - y0}`);
});

test('長時間模擬數值穩定（滿舵高速 120 秒不發散）', () => {
  const w = cruise('s168', 5500, 30);
  w.controls.wheel = 3;
  for (let i = 0; i < 120 * 120; i++) step(w);
  const v = w.vessel;
  assert.ok([v.u, v.v, v.r, v.x, v.y].every(Number.isFinite));
  assert.ok(Math.abs(v.r) < 2);
  drainEvents(w);
});
