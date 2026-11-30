// 考試流程與自動示範：預設（右靠・漲潮）兩種船都要能全程跑完、不靠「卡住跳科」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim, simStep, DT, jumpToItem } from '../src/sim/runner.js';
import { callout, expectedSay, textVars, mnemonicText } from '../src/exam/exam.js';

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
    assert.equal(end.results.length, 8, '考試從離岸到靠岸共 8 科');
    assert.equal(end.results[0].name, '離岸');
    assert.equal(end.results.at(-1).name, '靠岸');
    // 每一科結束考官都說「科目完成」，靠岸前有「科目靠岸」
    assert.equal(ev.filter((e) => e.type === 'examiner' && e.kind === 'done').length, 8);
    assert.equal(ev.filter((e) => e.type === 'examiner' && e.kind === 'dock').length, 1);
    // 每科開始考官報科目名稱（靠岸除外，由「科目靠岸」開始）
    const starts = ev.filter((e) => e.type === 'examiner' && e.kind === 'start');
    assert.equal(starts.length, 7);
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
  simStep(sim); // 離岸第一步：喊「後纜收」
  const say = expectedSay(sim.exam, sim.world);
  assert.equal(say, '後纜收');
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

test('離岸：喊「後纜收」解開後纜；前纜沒收就倒車會被纜繩拉住並扣分', () => {
  const sim = createSim({ boats, course, mnemonics, boatKey: 'strategy', env: { tide: 'flood', windKn: 0, currentKn: 0 }, mode: 'exam' });
  sim.ap.active = false;
  const w = sim.world;
  assert.deepEqual(w.lines.map((l) => [l.which, l.attached]), [['bow', true], ['stern', true]]);
  simStep(sim);
  callout(sim.exam, w);
  assert.equal(w.lines.find((l) => l.which === 'stern').attached, false);
  assert.equal(w.lines.find((l) => l.which === 'bow').attached, true);
  // 前纜還綁著就倒車：船尾只退得了一點點
  const x0 = w.vessel.x;
  w.controls.lever = -0.6;
  for (let i = 0; i < 120 * 8; i++) simStep(sim);
  assert.ok(Math.abs(w.vessel.x - x0) < 4.5, `被前纜拉住，只移動 ${Math.abs(w.vessel.x - x0).toFixed(1)} m`);
  assert.ok(sim.exam.penalties.some((p) => p.reason === '前纜還沒收就倒車'));
});

test('強風（16 節以上）靠岸 10 m 內放寬加油限制，口訣卡顯示說明', async () => {
  const { throttleRelaxed, STRONG_WIND_KN } = await import('../src/exam/items.js');
  const { examView } = await import('../src/exam/exam.js');
  assert.equal(STRONG_WIND_KN, 16);
  assert.equal(throttleRelaxed({ env: { windKn: 15 } }), false);
  assert.equal(throttleRelaxed({ env: { windKn: 18 } }), true);
  const sim = createSim({ boats, course, mnemonics, boatKey: 's168', env: { tide: 'flood', windKn: 18, currentKn: 0.8, gustPct: 35, windFromDeg: 45 }, mode: 'demo', startItem: 8, seed: 1 });
  simStep(sim, DT);
  assert.match(examView(sim.exam, sim.world).note, /強風/);
});

test('操作失誤重來：回到這一科起點、由使用者操作，前面科目成績保留', async () => {
  const { retryItem } = await import('../src/sim/runner.js');
  const sim = createSim({ boats, course, mnemonics, boatKey: 's168', env: { tide: 'flood', windKn: 0, currentKn: 0, gustPct: 0 }, mode: 'demo', seed: 1 });
  let t = 0;
  while (t < 600 && !(sim.exam.cur?.id === 3 && sim.exam.phase === 'run')) { simStep(sim, DT); t += DT; }
  const before = sim.exam.results.map((r) => r.id);
  assert.ok(before.includes(1) && before.includes(2));
  for (let i = 0; i < 240; i++) simStep(sim, DT);
  sim.exam.penalties.push({ item: 3, points: 5, reason: '測試' });
  const id = retryItem(sim);
  assert.equal(id, 3);
  assert.equal(sim.ap.active, false);
  assert.equal(sim.exam.cur.id, 3);
  assert.deepEqual(sim.exam.results.map((r) => r.id), before);
  assert.ok(sim.exam.penalties.every((p) => p.item < 3));
  // 離岸重來：纜繩重新綁上
  const sim1 = createSim({ boats, course, mnemonics, boatKey: 's168', env: { tide: 'flood' }, mode: 'exam', seed: 1 });
  for (let i = 0; i < 600; i++) simStep(sim1, DT);
  assert.equal(retryItem(sim1), 1);
  assert.ok(sim1.world.lines.length >= 2 && sim1.world.lines.every((l) => l.attached));
});

test('口訣全文：8 科、代入左右、含目的與注意', () => {
  for (const tide of ['flood', 'ebb']) {
    const sim = createSim({ boats, course, mnemonics, boatKey: 's168', env: { tide }, mode: 'exam' });
    const txt = mnemonicText(mnemonics, sim.world.route, sim.world.boat, '168');
    assert.equal((txt.match(/^【/gm) || []).length, 8, '考試 8 科');
    assert.match(txt, /^【1 離岸】/m);
    assert.match(txt, /^【8 靠岸】/m);
    assert.doesNotMatch(txt, /\{\w+\}/, '變數都要代入');
    assert.match(txt, new RegExp(`向岸舵（${sim.world.route.shoreDir}）打滿`));
    assert.match(txt, /^   目的：/m);
    assert.match(txt, /^   注意：/m);
  }
});
