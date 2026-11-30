// 考試畫面：口訣卡（目前科目、步驟、目前這一步的動作目的與注意事項、計時、扣分）、考官與考生字幕、喊話鈕與竿子鈕的狀態。

import { examView } from '../exam/exam.js';
import { ITEM_NAMES, EXAM_ITEMS } from '../course/route.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export function createExamUi({ speech, toast }) {
  const el = {
    card: $('examCard'), title: $('exTitle'), timer: $('exTimer'), lost: $('exLost'), steps: $('exSteps'), note: $('exNote'),
    src: $('exSrc'), dots: $('exDots'), wait: $('exWait'),
    capEx: $('capExaminer'), capSelf: $('capSelf'),
    btnSay: $('btnSay'), sayText: $('sayText'), btnPole: $('btnPole'),
  };
  el.dots.innerHTML = EXAM_ITEMS.map((i) => `<i data-i="${i}" title="${i} ${esc(ITEM_NAMES[i])}"></i>`).join('');
  let lastKey = '', capExT = 0, capSelfT = 0;

  function showCaption(which, text) {
    const box = which === 'examiner' ? el.capEx : el.capSelf;
    box.querySelector('b').textContent = text;
    box.hidden = false;
    box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
    if (which === 'examiner') capExT = 3.2; else capSelfT = 2.6;
  }

  /** 考試事件 → 字幕、語音、提示 */
  function handle(ev) {
    switch (ev.type) {
      case 'examiner': showCaption('examiner', ev.text); speech.say(ev.text, 'examiner'); break;
      case 'callout':
        if (ev.extra) { toast(ev.text); break; }
        showCaption('self', ev.text); speech.say(ev.text, 'self'); break;
      case 'penalty': toast(`扣 ${ev.points} 分：${ev.reason}`, ev.serious ? 'danger' : 'warn'); break;
      case 'pole': toast(ev.ok ? '竿子碰到球了' : ev.reason, ev.ok ? 'ok' : 'warn'); break;
      case 'demoFix': toast('示範卡住，跳到下一科', 'warn'); break;
      default: break;
    }
  }

  /** 每約 0.1 秒更新 */
  function update(sim, dt, { showCard }) {
    const w = sim.world, ex = sim.exam;
    capExT -= dt; capSelfT -= dt;
    if (capExT <= 0) el.capEx.hidden = true;
    if (capSelfT <= 0) el.capSelf.hidden = true;
    const v = ex.cur ? examView(ex, w) : null;
    el.card.hidden = !v || !showCard;
    // 喊話鈕：顯示該喊的內容（自動示範時由示範喊）
    const say = v?.say;
    el.btnSay.disabled = !v || ex.ended;
    el.btnSay.classList.toggle('want', !!say && !sim.ap.active);
    el.sayText.textContent = say ? say : '';
    el.btnPole.disabled = !v || v.id !== 7 || v.phase !== 'run' || sim.ap.active;
    for (const d of el.dots.children) {
      const i = Number(d.dataset.i), res = ex.results.find((r) => r.id === i);
      d.className = res ? (res.lost ? 'lost' : 'done') : v && i === v.id ? 'cur' : '';
    }
    if (!v) return;
    el.title.textContent = `${v.id} ${v.name}`;
    el.src.textContent = v.src === '口訣' ? '口訣：動力小船駕訓班學習者提供' : v.src ? '口訣草稿' : '';
    el.timer.textContent = mmss(v.age);
    el.lost.textContent = v.lost ? `−${v.lost}` : '0';
    el.lost.className = v.lost ? 'neg' : '';
    el.wait.hidden = !v.waiting;
    const key = v.id + '|' + v.steps.map((s) => s.state).join(',');
    if (key !== lastKey) {
      lastKey = key;
      const tips = (s) => s.state !== 'current' ? ''
        : (s.why ? `<span class="exwhy"><b>目的</b>${esc(s.why)}</span>` : '') + (s.warn ? `<span class="exwarn"><b>注意</b>${esc(s.warn)}</span>` : '');
      el.steps.innerHTML = v.steps.map((s) => `<li class="${s.state}">${esc(s.text)}${tips(s)}</li>`).join('');
      el.note.textContent = v.note || '';
      el.note.hidden = !v.note;
      el.steps.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
    }
  }
  return { handle, update, showCaption };
}
