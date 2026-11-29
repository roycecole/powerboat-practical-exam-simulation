// 考試流程與自動示範：預設（右靠・漲潮）兩種船都要能全程跑完、不靠「卡住跳科」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim, simStep, DT, jumpToItem } from '../src/sim/runner.js';
import { callout, expectedSay, textVars } from '../src/exam/exam.js';

const J = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
const boats = J('boats.json'), course = J('course.json'), mnemonics = J('mnemonics.json');
const NORMAL = { windKn: 8, currentKn: 0.8, gustPct: 20, windFromDeg: 45 };

function runDemo(boatKey, env, tide = 'flood') {
  const sim = createSim({ boats, course, mnemonics, boatKey, env: { tide, ...env }, mode: 'demo', seed: 3 });
  const ev = [];
  let t = 0;
  while (t < 1200 && !sim.exam.ended) {
    simStep(sim, DT); t += DT;
    for (const e of sim.world.events) if (['examEnd', 'demoFix', 'penalty', 'examiner', 'itemDone'].includes(e.type)) ev.push(e);
    sim.world.events.length = 0;
  }
  return { sim, ev, t };
}

for (const boatKey of ['strategy', 's168']) {
  test(`自動示範全程（${boatKey}，右靠・漲潮、一般風流）：不跳科、滿分`, () => {
    const { ev } = runDemo(boatKey, NORMAL);
    const end = ev.find((e) => e.type === 'examEnd');
    assert.ok(end, '要跑到結束');
    assert.equal(ev.filter((e) => e.type === 'demoFix').length, 0, '不應卡住跳科');
    assert.ok(end.score >= 95, `分數 ${end.score}，扣分：${ev.filter((e) => e.type === 'penalty').map((p) => p.reason).join('、')}`);
    assert.equal(end.results.length, 10);
    // 每一科結束考官都說「科目完成」，靠岸前有「科目靠岸」
    assert.equal(ev.filter((e) => e.type === 'examiner' && e.kind === 'done').length, 10);
    assert.equal(ev.filter((e) => e.type === 'examiner' && e.kind === 'dock').length, 1);
    // 每科開始考官報科目名稱（靠岸除外，由「科目靠岸」開始）
    const starts = ev.filter((e) => e.type === 'examiner' && e.kind === 'start');
    assert.equal(starts.length, 9);
    assert.equal(starts.find((e) => e.item === 1).text, '科目離岸');
  });
}

test('口訣代入：右靠時 S 型第 1 顆球在左舷', () => {
  const { sim } = runDemo('strategy', { windKn: 0, currentKn: 0 }, 'flood');
  const v = textVars(sim.world.route, sim.world.boat);
  assert.equal(v.b1, '左');
  assert.equal(v.shore, sim.world.route.shoreDir);
});

test('喊話：不需要喊時按喊話只會提示，不會記錄', () => {
  const sim = createSim({ boats, course, mnemonics, boatKey: 'strategy', env: { tide: 'flood' }, mode: 'exam' });
  sim.ap.active = false;
  for (let i = 0; i < 120 * 3; i++) simStep(sim); // 開始科目的口訣走到「報告」
  const say = expectedSay(sim.exam, sim.world);
  assert.equal(say, '報告，準備開始');
  assert.equal(callout(sim.exam, sim.world), true);
  assert.equal(expectedSay(sim.exam, sim.world), null);
  assert.equal(callout(sim.exam, sim.world), false);
});

test('示範卡住跳科時引擎回到空檔，不被判換檔過快', () => {
  const sim = createSim({ boats, course, mnemonics, boatKey: 's168', env: { tide: 'flood' }, mode: 'demo' });
  for (let i = 0; i < 120 * 30; i++) simStep(sim);
  const before = sim.exam.penalties.length;
  jumpToItem(sim, 4);
  for (let i = 0; i < 120 * 5; i++) simStep(sim);
  assert.equal(sim.world.engine.lastGear === null || sim.world.engine.gear !== 'R', true);
  assert.equal(sim.exam.penalties.filter((p) => p.reason === '換檔過快').length, sim.exam.penalties.slice(0, before).filter((p) => p.reason === '換檔過快').length);
});
