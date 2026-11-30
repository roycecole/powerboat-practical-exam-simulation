// 考試流程：依序進行十個科目、推進口訣步驟、記錄喊話與鳴笛、考官口令、扣分與成績。
// 模式：'exam' 全程、'demo' 自動示範（與 exam 相同流程，由自動駕駛操作）、'free' 自由航行（不評分）。

import { ITEMS, poleReach, throttleRelaxed, STRONG_WIND_KN } from './items.js';
import { metrics, distP, toLocal } from './geo.js';
import { releaseLine } from '../physics/world.js';
import { ITEM_NAMES, FIRST_ITEM, LAST_ITEM } from '../course/route.js';

export const PASS_SCORE = 70;

function fill(text, vars) {
  return text ? text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')) : text;
}

/** 依潮汐、船型代入口訣文字 */
export function textVars(route, boat) {
  const m = route.m;
  return {
    R: route.turnR, U: route.awayDir, shore: route.shoreDir, off: route.offDir,
    sideIn: m === 1 ? '左' : '右', b1: m === 1 ? '右' : '左', b2: m === 1 ? '左' : '右',
    left: m === 1 ? '' : '（左進）', v: String(boat.vAccelKn), out: m === 1 ? '右' : '左',
  };
}

/**
 * 口訣全文（考試 8 科）：依目前船型、靠岸邊代入左右，給「複製」與「下載文字檔」用
 * @param {object} mnemonics data/mnemonics.json
 * @param {string} condition 例如「168・右靠・漲潮」
 */
export function mnemonicText(mnemonics, route, boat, condition) {
  const vars = textVars(route, boat), out = [];
  out.push(`動力小船術科口訣（${condition}）`);
  out.push('口訣：動力小船駕訓班學習者提供。非官方，僅供練習參考。');
  for (const it of mnemonics.items) {
    if (it.id < FIRST_ITEM || it.id > LAST_ITEM) continue;
    out.push('', `【${it.id} ${ITEM_NAMES[it.id]}】${it.src === '草稿' ? '（草稿）' : ''}`);
    it.steps.forEach((s, i) => {
      out.push(`${i + 1}. ${fill(s.text, vars)}`);
      if (s.why) out.push(`   目的：${fill(s.why, vars)}`);
      if (s.warn) out.push(`   注意：${fill(s.warn, vars)}`);
    });
    if (it.note) out.push(`※ ${fill(it.note, vars)}`);
  }
  return out.join('\n') + '\n';
}

/**
 * @param {{mnemonics:object, mode?:string, startItem?:number, rand?:()=>number, waitRange?:[number,number]}} opts
 */
export function createExam({ mnemonics, mode = 'exam', startItem = FIRST_ITEM, rand = Math.random, waitRange = [10, 30] }) {
  const ex = {
    mode, mnemonics, rand, waitRange,
    t: 0, cur: null, serial: 0, results: [], penalties: [], callouts: [], horns: [],
    phase: 'run', nextAt: null, prevGear: 'N', prevPos: null, ended: false, harshCount: 0,
  };
  ex.waitSeconds = () => ex.waitRange[0] + ex.rand() * (ex.waitRange[1] - ex.waitRange[0]);
  ex.startItem = startItem;
  return ex;
}

function beginItem(ex, w, id) {
  const def = ITEMS[id], mn = ex.mnemonics.items[id];
  ex.serial++;
  ex.cur = { id, serial: ex.serial, name: ITEM_NAMES[id], age: 0, dist: 0, stepIdx: 0, v: {}, steps: mn.steps.map((s) => ({ ...s, state: 'pending', saidAt: null })), penalties: [], keys: new Set() };
  ex.phase = 'run';
  const c = makeCtx(ex, w, 0);
  def.start?.(c);
  w.events.push({ type: 'itemStart', item: id, name: ITEM_NAMES[id] });
  // 考官報科目名稱（例：「科目離岸」）；靠岸要等「科目靠岸」口令，不另外報
  const say = ex.mnemonics.examiner.start?.[id];
  if (say) w.events.push({ type: 'examiner', kind: 'start', item: id, text: say });
}

export function startExam(ex, w) {
  ex.t = 0; ex.results = []; ex.penalties = []; ex.callouts = []; ex.horns = [];
  ex.ended = false; ex.harshCount = 0; ex.prevGear = w.engine.gear; ex.prevPos = [w.vessel.x, w.vessel.y];
  if (ex.mode === 'free') { ex.cur = null; ex.phase = 'free'; return; }
  beginItem(ex, w, Math.min(LAST_ITEM, Math.max(FIRST_ITEM, ex.startItem ?? FIRST_ITEM)));
}

function makeCtx(ex, w, dt) {
  const route = w.route, s = w.vessel, it = ex.cur;
  const M = metrics(w);
  const stepDist = ex.prevPos ? distP(ex.prevPos, [s.x, s.y]) : 0;
  const c = {
    w, ex, it, dt, M, stepDist, t: ex.t, route, o: route.obj, m: route.m, boat: w.boat, s,
    e: w.engine, gear: w.engine.gear, prevGear: ex.prevGear, rpm: w.engine.rpm, wheel: w.controls.wheel,
    shore: -route.m, off: route.m, turnSign: route.m,
    hornsSince: (t0) => ex.horns.filter((h) => h >= (t0 ?? -1)).length,
    pen: (points, reason, key, serious = false) => {
      if (!it || ex.mode === 'free') return;
      if (key && it.keys.has(key)) return;
      if (key) it.keys.add(key);
      const p = { item: it.id, points, reason, serious, t: ex.t };
      it.penalties.push(p); ex.penalties.push(p);
      w.events.push({ type: 'penalty', ...p });
    },
    examiner: (kind) => {
      const text = kind === 'dock' ? ex.mnemonics.examiner.dock : ex.mnemonics.examiner.done;
      w.events.push({ type: 'examiner', kind, text });
    },
  };
  return c;
}

/** 目前這一步要喊的話（沒有就是 null） */
export function expectedSay(ex, w) {
  const it = ex.cur;
  if (!it || ex.phase !== 'run') return null;
  const st = it.steps[it.stepIdx];
  if (!st || !st.say) return null;
  // 條件達成後才算的喊話（例：90 度到）：太早喊的不算，可以再喊
  const again = st.sayAfter && (st.condAt == null || st.saidAt == null || st.saidAt < st.condAt);
  if (st.saidAt != null && !again) return null;
  return fill(st.say, textVars(w.route, w.boat));
}

/** 喊話：自動示範或使用者按「喊話」。「叭、叭、叭」＝考生喊出三聲，等同鳴笛三短聲 */
export function callout(ex, w) {
  const text = expectedSay(ex, w);
  if (!text) { w.events.push({ type: 'callout', text: '（現在不用喊）', extra: true }); return false; }
  const st = ex.cur.steps[ex.cur.stepIdx];
  st.saidAt = ex.t;
  if (st.release) releaseLine(w, st.release); // 喊「後纜收」「前纜收」→ 解開那條纜
  ex.callouts.push({ item: ex.cur.id, step: st.id, text, t: ex.t });
  // 考生喊出「叭、叭、叭」三聲：顯示並念出來，同時記成三短聲（倒車前要有）
  if (/^叭、?叭、?叭$/.test(st.say || '')) { for (let i = 0; i < 3; i++) ex.horns.push(ex.t); } // 實際考試沒有喇叭：喊出三聲就算
  w.events.push({ type: 'callout', text });
  return true;
}

/** 人員收救：右舷船尾人員伸竿碰球 */
export function poleAttempt(ex, w) {
  if (!ex.cur || ex.cur.id !== 7) return { ok: false, reason: '只有人員收救時才用竿子' };
  const c = makeCtx(ex, w, 0), v = ex.cur.v;
  const r = poleReach(c);
  let reason = null;
  if (c.gear !== 'N') reason = '要先空檔';
  else if (c.M.sog > 0.3) reason = '船還在動，先停住';
  else if (!r.fwdOk) reason = r.fwd > -c.boat.L / 2 + c.boat.L / 3 ? '球還在前面，船再往前一點' : '球已經在船尾後面';
  else if (r.side > 2.0 + c.o.mobR) reason = `搆不到（離船殼 ${r.side.toFixed(1)} m）`;
  else if (r.side < -0.3) reason = '球在左舷，竿子人員在右舷';
  v.attempts = (v.attempts || 0) + 1;
  w.events.push({ type: 'pole', ok: !reason, reason });
  if (reason) { if (v.attempts > 3) c.pen(2, '竿子超過三次沒碰到', 'pole' + v.attempts); return { ok: false, reason }; }
  v.poleOk = true;
  return { ok: true };
}

/** 外部事件（碰撞、換檔過快） */
export function examEvent(ex, w, ev) {
  if (!ex.cur || ex.mode === 'free' || ex.phase !== 'run') return;
  const c = makeCtx(ex, w, 0);
  // 離岸：前纜還綁著、船頭靠著碰墊轉是正常動作，輕碰（0.5 m/s 以下）不算碰撞
  const bowOn = w.lines?.find((l) => l.which === 'bow')?.attached;
  const fenderPivot = ex.cur.id === 1 && ev.target === 'dock' && ev.speed < 0.5 && (bowOn || ex.cur.stepIdx <= 2);
  if (ev.type === 'collision' && ev.speed >= 0.3 && !fenderPivot) {
    const what = ev.target === 'dock' ? '碼頭' : ev.target === 'mob' ? '搜救球' : ev.target === 'boat' ? '停泊的船' : '浮球';
    c.pen(5, `碰撞${what} ${ev.speed.toFixed(1)} m/s`, `hit${ev.target}${Math.floor(ex.t / 3)}`);
  }
  if (ev.type === 'harshShift' && ex.harshCount < 3) { ex.harshCount++; c.pen(2, '換檔過快', `harsh${ex.harshCount}`); }
}

/**
 * 搜救球不可以跑到船底或船尾引擎附近（會捲進螺旋槳）：一碰到就算失敗（危險操作，整場不及格）。
 * 直線加速、人員收救、靠岸（待命時球就在旁邊）都檢查。
 */
export const ENGINE_ZONE_M = 1.5;
export function ballDanger(c, it) {
  if (![6, 7, 8].includes(it.id) || !c.o.M) return;
  const b = c.boat, lb = toLocal(c.s, c.o.M), r = c.o.mobR ?? 0.25;
  // 船底：球心在船殼外形裡面（只是擦到船邊算碰撞，另外扣分）
  const under = Math.abs(lb.stbd) < b.B / 2 && lb.fwd > -b.L / 2 && lb.fwd < b.L / 2;
  const engine = distP(c.M.stern, c.o.M) < ENGINE_ZONE_M + r;
  if (under) c.pen(10, '搜救球跑到船底（失敗）', 'ballUnder', true);
  else if (engine) c.pen(10, '搜救球在船尾引擎旁（失敗：會捲進螺旋槳）', 'ballEngine', true);
}

/** 每個模擬步驟呼叫 */
export function updateExam(ex, w, dt) {
  ex.t += dt;
  if (!ex.cur || ex.ended || ex.phase === 'free') { ex.prevGear = w.engine.gear; ex.prevPos = [w.vessel.x, w.vessel.y]; return; }
  const it = ex.cur, def = ITEMS[it.id];
  const c = makeCtx(ex, w, dt);
  if (ex.phase === 'run') {
    it.age += dt;
    it.dist += c.stepDist;
    def.update?.(c, dt);
    ballDanger(c, it);
    speakVoice(c, it, def, w);
    // 推進口訣步驟
    for (let guard = 0; guard < 3 && it.stepIdx < it.steps.length; guard++) {
      if (guard) speakVoice(c, it, def, w); // 同一格連過好幾步時，每一步的說話聲都要念到
      const st = it.steps[it.stepIdx];
      const cond = def.steps[st.id];
      const ok = cond ? cond(c) : true;
      const saidOk = !st.say || (st.saidAt != null && (!st.sayAfter || st.condAt != null && st.saidAt >= st.condAt - 0.05));
      if (ok && st.condAt == null) st.condAt = ex.t;
      if (!ok && st.sayAfter) st.condAt = null;
      if (ok && saidOk) {
        st.state = 'done';
        it.stepIdx++;
        w.events.push({ type: 'step', item: it.id, step: it.stepIdx });
      } else break;
    }
    if (def.done(c)) finishItem(ex, w, c);
  } else if (ex.phase === 'between' && ex.t >= ex.nextAt) {
    beginItem(ex, w, it.id + 1);
  }
  ex.prevGear = w.engine.gear;
  ex.prevPos = [w.vessel.x, w.vessel.y];
}

/** 考生說話聲：目前這一步的動作做到了就念出來（依序、每句一次、不計分；步驟已經過去就跳過） */
function speakVoice(c, it, def, w) {
  const list = def.voice;
  if (!list) return;
  it.v.voiceIdx ??= 0;
  while (it.v.voiceIdx < list.length) {
    const vo = list[it.v.voiceIdx], idx = it.steps.findIndex((s) => s.id === vo.step);
    if (idx < 0 || it.stepIdx > idx) { it.v.voiceIdx++; continue; }
    if (it.stepIdx < idx || !vo.when(c)) return;
    it.v.voiceIdx++;
    w.events.push({ type: 'callout', text: vo.text, voice: true });
  }
}

function finishItem(ex, w, c) {
  const it = ex.cur, def = ITEMS[it.id];
  def.finish?.(c);
  // 該喊沒喊
  for (const st of it.steps) {
    if (st.state === 'done') continue;
    st.state = 'missed';
    if (st.say && st.saidAt == null) c.pen(2, `沒有喊「${fill(st.say, textVars(w.route, w.boat))}」`, 'say' + st.id);
  }
  const lost = it.penalties.reduce((a, p) => a + p.points, 0);
  const res = { id: it.id, name: it.name, time: it.age, penalties: it.penalties.slice(), lost };
  ex.results.push(res);
  c.examiner('done');
  w.events.push({ type: 'itemDone', item: it.id, result: res });
  if (it.id >= LAST_ITEM) {
    ex.phase = 'done';
    // 靠岸完成：繫纜，考試結束
    if (it.id === LAST_ITEM && c.M.dockDist < 2) w.moored = true;
    endExam(ex, w);
  } else {
    ex.phase = 'between';
    // 直線加速完成後要立刻自己減速；兩次 90 度轉向之間船還在 18 節前進，緊接著下一科
    ex.nextAt = ex.t + (it.id === 6 ? 0 : it.id === 4 ? 0.3 : 1.2);
    if (it.id === 6) beginItem(ex, w, 7);
  }
}

export function endExam(ex, w) {
  if (ex.ended) return;
  ex.ended = true;
  const lost = ex.penalties.reduce((a, p) => a + p.points, 0);
  const score = Math.max(0, 100 - lost);
  const serious = ex.penalties.some((p) => p.serious);
  w.events.push({ type: 'examEnd', score, passed: score >= PASS_SCORE && !serious, results: ex.results.slice(), mode: ex.mode });
}

/** 給畫面用的目前狀態 */
export function examView(ex, w) {
  if (!ex.cur) return null;
  const it = ex.cur, vars = textVars(w.route, w.boat), mn = ex.mnemonics.items[it.id];
  return {
    id: it.id, name: it.name, src: mn.src, note: it.id === 8 && throttleRelaxed(w) ? `強風（${STRONG_WIND_KN} 節以上）：10 m 內可以加一點油維持舵效` : mn.note, age: it.age, phase: ex.phase,
    steps: it.steps.map((s, i) => ({ text: fill(s.text, vars), why: fill(s.why, vars), warn: fill(s.warn, vars), state: s.state === 'done' ? 'done' : s.state === 'missed' ? 'missed' : i === it.stepIdx ? 'current' : 'pending' })),
    say: expectedSay(ex, w),
    lost: ex.penalties.reduce((a, p) => a + p.points, 0),
    waiting: it.id === 8 && it.v.phase === 'wait',
  };
}
