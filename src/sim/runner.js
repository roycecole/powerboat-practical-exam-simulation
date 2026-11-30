// 模擬執行器：把物理世界、考試流程、自動駕駛串成同一個步驟。瀏覽器與 Node 測試共用。

import { createWorld, resetWorld, step, attachLines, DT } from '../physics/world.js';
import { createExam, startExam, updateExam, examEvent } from '../exam/exam.js';
import { createAutopilot, updateAutopilot } from '../autopilot/autopilot.js';
import { itemStartPose, FIRST_ITEM, LAST_ITEM } from '../course/route.js';
import { rng } from '../util/math.js';

// 自動示範時每個科目的最長時間（秒），超過就修正到下一科起點，避免卡住
export const DEMO_LIMIT = [20, 90, 150, 180, 90, 90, 120, 300, 450, 30];

export function createSim({ boats, course, mnemonics, boatKey = 'strategy', env = {}, mode = 'exam', startItem = FIRST_ITEM, seed = 1 }) {
  const rand = rng(seed);
  const world = createWorld({ boats, course, boatKey, env: { seed, ...env } });
  const exam = createExam({ mnemonics, mode, startItem, rand, waitRange: mode === 'demo' ? [6, 10] : [10, 30] });
  const ap = createAutopilot();
  const sim = { world, exam, ap, boats, course, mnemonics, mode, startItem, rand, fixes: 0 };
  restart(sim, { mode, startItem });
  return sim;
}

/** 重新開始（換模式、換科目、換船、換潮汐後呼叫） */
export function restart(sim, { mode = sim.mode, startItem = sim.startItem, boatKey = sim.world.boatKey, tide = sim.world.env.tide } = {}) {
  const w = sim.world;
  sim.mode = mode; sim.startItem = startItem;
  resetWorld(w, { boatKey, tide });
  const p = itemStartPose(w.route, startItem);
  Object.assign(w.vessel, { x: p.x, y: p.y, h: p.h, u: 0, v: 0, r: 0 });
  w.moored = startItem <= 1;
  // 考試從泊位開始：前纜、後纜都綁著（自由航行不綁）
  if (startItem <= 1 && mode !== 'free') attachLines(w);
  w.controls.wheelTarget = null;
  sim.exam = createExam({ mnemonics: sim.mnemonics, mode: mode === 'demo' ? 'exam' : mode, startItem, rand: sim.rand, waitRange: mode === 'demo' ? [6, 10] : [10, 30] });
  sim.exam.isDemo = mode === 'demo';
  sim.ap = createAutopilot();
  sim.ap.active = mode === 'demo';
  w.events.length = 0; // 清掉重設前的事件；開始後的「科目開始」要保留給畫面
  startExam(sim.exam, w);
}

/**
 * 操作失誤重來：回到目前這一科的起點，由使用者重新開這一科。
 * 這一科（含之後）的成績與扣分清掉，前面科目的成績保留。回傳重來的科目編號。
 */
export function retryItem(sim) {
  const w = sim.world, ex = sim.exam;
  if (sim.mode === 'free') { restart(sim); return sim.startItem; }
  const id = ex.cur?.id ?? ex.results.at(-1)?.id ?? sim.startItem;
  const mode = sim.mode === 'demo' ? 'exam' : sim.mode;
  const keepResults = ex.results.filter((r) => r.id < id), keepPen = ex.penalties.filter((p) => p.item < id);
  if (id <= FIRST_ITEM) { restart(sim, { mode, startItem: id }); return id; }
  const p = itemStartPose(w.route, id);
  Object.assign(w.vessel, { x: p.x, y: p.y, h: p.h, u: 0, v: 0, r: 0 });
  Object.assign(w.controls, { lever: 0, wheel: 0, wheelTarget: null, centering: false });
  w.lines = []; w.moored = false;
  Object.assign(w.engine, { gear: 'N', pending: null, engageTimer: 0, rpm: w.boat.idleRpm, lastGear: null, neutralSince: -Infinity });
  sim.mode = mode; ex.mode = mode; ex.isDemo = false; ex.startItem = id;
  w.events.length = 0;
  startExam(ex, w);
  ex.results = keepResults; ex.penalties = keepPen;
  sim.ap = createAutopilot(); sim.ap.active = false;
  return id;
}

/** 自動示範重來這一科：回到這一科起點、示範重新開這一科（這一科之後的成績清掉） */
export function replayItem(sim, id) {
  const ex = sim.exam;
  jumpToItem(sim, id);
  sim.fixes--; sim.world.events.length = 0;
  ex.results = ex.results.filter((r) => r.id < id); ex.penalties = ex.penalties.filter((p) => p.item < id);
}

/** 把船放到某科起點並從那一科繼續（自動示範卡住時使用） */
export function jumpToItem(sim, id) {
  const w = sim.world, ex = sim.exam;
  const p = itemStartPose(w.route, id);
  Object.assign(w.vessel, { x: p.x, y: p.y, h: p.h, u: 0, v: 0, r: 0 });
  w.controls.lever = 0; w.controls.wheel = 0; w.controls.wheelTarget = null;
  w.lines = []; w.moored = false;
  // 引擎回到空檔怠速、清掉換檔紀錄，避免被判「換檔過快」
  Object.assign(w.engine, { gear: 'N', pending: null, engageTimer: 0, rpm: w.boat.idleRpm, lastGear: null, neutralSince: -Infinity });
  ex.startItem = id;
  const keepResults = ex.results.slice(), keepPen = ex.penalties.slice();
  startExam(ex, w);
  ex.results = keepResults; ex.penalties = keepPen;
  sim.ap = createAutopilot(); sim.ap.active = true;
  sim.fixes++;
  w.events.push({ type: 'demoFix', item: id });
}

export function simStep(sim, dt = DT) {
  const { world: w, ap } = sim, ex = sim.exam;
  const n0 = w.events.length;
  if (ap.active) updateAutopilot(ap, w, ex, dt);
  step(w, dt);
  updateExam(ex, w, dt);
  for (let i = n0; i < w.events.length; i++) examEvent(ex, w, w.events[i]);
  if (sim.mode === 'demo' && ex.cur && !ex.ended && ex.phase === 'run' && ex.cur.age > DEMO_LIMIT[ex.cur.id]) {
    const next = ex.cur.id + 1;
    if (next <= LAST_ITEM) jumpToItem(sim, next);
  }
}

export { DT };
