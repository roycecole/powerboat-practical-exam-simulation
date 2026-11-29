// 成績單：總分、是否及格、各科時間與扣分，以及 2D 航跡回放（動線示意圖方向，碼頭在下）。

import { createMap } from '../render/map2d.js';
import { PASS_SCORE } from '../exam/exam.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export function createScoreCard() {
  const box = $('scoreCard'), map = createMap($('scoreMap'));
  map.view.follow = false; map.view.orient = 'diagram'; map.view.showRoute = true;
  let data = null, playing = false, idx = 0, raf = 0;
  const slider = $('replaySlider');
  // 畫布尺寸改變時（顯示、旋轉）會被清空，要重畫
  new ResizeObserver(() => { if (data && !box.hidden) { fit(); draw(); } }).observe($('scoreMap'));

  function draw() {
    if (!data || !data.track.length) return;
    const p = data.track[Math.min(idx, data.track.length - 1)];
    const w = { ...data.world, vessel: { ...data.world.vessel, x: p.x, y: p.y, h: p.h, u: 0, v: 0, r: 0 }, moored: true };
    map.render(w, data.track.slice(0, idx + 1).map((q) => [q.x, q.y]));
    $('replayItem').textContent = `${p.item ?? ''} ${data.names[p.item] ?? ''}`;
    $('replayTime').textContent = mmss(p.t);
  }
  function fit() {
    map.resize();
    const xs = data.track.map((p) => p.x), ys = data.track.map((p) => p.y);
    const x0 = Math.min(...xs, -60), x1 = Math.max(...xs, 60), y0 = Math.min(...ys, -5), y1 = Math.max(...ys, 40);
    const c = $('scoreMap');
    map.view.center = [(x0 + x1) / 2, (y0 + y1) / 2];
    map.view.scale = Math.max(0.6, Math.min(c.clientWidth / (x1 - x0 + 30), c.clientHeight / (y1 - y0 + 30)));
  }
  const tick = () => {
    if (!playing) return;
    idx = Math.min(data.track.length - 1, idx + 3);
    slider.value = String(idx);
    draw();
    if (idx >= data.track.length - 1) { playing = false; $('btnReplay').textContent = '回放航跡'; return; }
    raf = requestAnimationFrame(tick);
  };
  $('btnReplay').addEventListener('click', () => {
    if (!data) return;
    playing = !playing;
    $('btnReplay').textContent = playing ? '暫停回放' : '回放航跡';
    if (playing) { if (idx >= data.track.length - 1) idx = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); }
  });
  slider.addEventListener('input', () => { playing = false; $('btnReplay').textContent = '回放航跡'; idx = Number(slider.value); draw(); });

  /**
   * @param {{score:number, passed:boolean, results:object[], mode:string}} end
   * @param {{world:object, track:object[], names:string[], boatName:string, tideName:string, demo:boolean}} ctx
   */
  function show(end, ctx) {
    data = { ...ctx };
    const single = end.mode === 'single';
    const serious = end.results.some((r) => r.penalties.some((p) => p.serious));
    $('scTitle').textContent = ctx.demo ? '自動示範結束' : single ? '單科練習結果' : '考試結果';
    $('scScore').textContent = String(end.score);
    $('scVerdict').textContent = single ? '' : end.passed ? '及格' : serious ? '不及格（危險操作）' : `不及格（${PASS_SCORE} 分及格）`;
    $('scVerdict').className = end.passed ? 'pass' : 'fail';
    $('scMeta').textContent = `${ctx.boatName}・${ctx.tideName}・總時間 ${mmss(end.results.reduce((a, r) => a + r.time, 0))}`;
    $('scRows').innerHTML = end.results.map((r) => `
      <tr class="${r.lost ? 'lost' : ''}"><td>${r.id}</td><td>${esc(r.name)}</td><td>${mmss(r.time)}</td><td>${r.lost ? '−' + r.lost : '—'}</td>
      <td>${r.penalties.map((p) => `<span class="${p.serious ? 'serious' : ''}">${esc(p.reason)}（−${p.points}）</span>`).join('') || '<span class="muted">無</span>'}</td></tr>`).join('');
    box.hidden = false;
    slider.max = String(Math.max(0, data.track.length - 1));
    idx = data.track.length - 1; slider.value = String(idx);
    fit(); draw(); // 讀 clientWidth 會強制排版，顯示後可直接畫
  }
  function hide() { box.hidden = true; playing = false; cancelAnimationFrame(raf); }
  return { show, hide, get open() { return !box.hidden; } };
}
