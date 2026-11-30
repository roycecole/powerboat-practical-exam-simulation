import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openWater, boats } from './helpers.js';
import { run, drainEvents } from '../src/physics/world.js';
import { createControls, stepLever, leverCommand, leverFor, updateControls } from '../src/input/controls.js';

const b = boats.strategy;

test('單桿段落：N → D 怠速 → 加油 100 rpm；往回拉逐格到 N、R', () => {
  const c = createControls();
  stepLever(c, 1, b); assert.deepEqual(leverCommand(c.lever, b), { gear: 'D', rpmTarget: b.idleRpm });
  stepLever(c, 1, b); assert.equal(leverCommand(c.lever, b).rpmTarget, 800);
  stepLever(c, 1, b); assert.equal(Math.round(leverCommand(c.lever, b).rpmTarget), 900);
  stepLever(c, -1, b); stepLever(c, -1, b);
  assert.equal(leverCommand(c.lever, b).rpmTarget, b.idleRpm);
  stepLever(c, -1, b); assert.equal(leverCommand(c.lever, b).gear, 'N');
  stepLever(c, -1, b); assert.equal(leverCommand(c.lever, b).gear, 'R');
});

test('倒車加油上限 3000 rpm', () => {
  const c = createControls();
  for (let i = 0; i < 60; i++) stepLever(c, -1, b);
  assert.equal(Math.round(leverCommand(c.lever, b).rpmTarget), b.revMaxRpm);
  assert.equal(Math.round(leverCommand(leverFor('R', 1800, b), b).rpmTarget), 1800);
});

test('方向盤左右各 3 圈、放開不回正、滿舵有事件', () => {
  const c = createControls(), ev = [];
  c.wheelInput = 1;
  for (let i = 0; i < 400; i++) updateControls(c, 1 / 100, b, ev);
  assert.equal(c.wheel, 3);
  assert.ok(ev.some((e) => e.type === 'fullLock' && e.side === 'R'));
  c.wheelInput = 0;
  for (let i = 0; i < 100; i++) updateControls(c, 1 / 100, b, ev);
  assert.equal(c.wheel, 3, '不自動回正');
  c.centering = true;
  for (let i = 0; i < 300; i++) updateControls(c, 1 / 100, b, ev);
  assert.equal(c.wheel, 0);
});

test('正常進檔：空檔停留足夠 → 只有一次 gear 事件，沒有換檔過快', () => {
  const w = openWater('strategy');
  w.controls.lever = leverFor('D', w.boat.idleRpm, w.boat);
  run(w, 1);
  w.controls.lever = 0; run(w, 1);
  w.controls.lever = leverFor('R', w.boat.idleRpm, w.boat); run(w, 1);
  const ev = drainEvents(w);
  assert.equal(ev.filter((e) => e.type === 'harshShift').length, 0);
  assert.deepEqual(ev.filter((e) => e.type === 'gear').map((e) => e.gear), ['D', 'N', 'R']);
});

test('換檔過快：D 直接拉到 R（空檔沒停頓）→ harshShift', () => {
  const w = openWater('strategy');
  w.controls.lever = leverFor('D', w.boat.idleRpm, w.boat); run(w, 1);
  w.controls.lever = leverFor('R', w.boat.idleRpm, w.boat); run(w, 1);
  assert.ok(drainEvents(w).some((e) => e.type === 'harshShift' && e.reason === 'dwell'));
});

test('換檔過快：高轉速時進檔 → harshShift，引擎被頓一下', () => {
  const w = openWater('strategy');
  w.controls.lever = leverFor('D', 3000, w.boat); run(w, 6);
  w.controls.lever = 0; run(w, 0.1); // 數位油門轉速掉得快：空檔一下馬上換倒檔
  const rpmBefore = w.engine.rpm;
  w.controls.lever = leverFor('R', 1800, w.boat); run(w, 0.05);
  const ev = drainEvents(w);
  assert.ok(ev.some((e) => e.type === 'harshShift'));
  assert.ok(w.engine.rpm < rpmBefore);
});

test('離合延遲：進檔後 0.3 秒才咬合', () => {
  const w = openWater('strategy');
  w.controls.lever = leverFor('D', w.boat.idleRpm, w.boat);
  run(w, 0.2); assert.equal(w.engine.gear, 'N');
  run(w, 0.2); assert.equal(w.engine.gear, 'D');
});
