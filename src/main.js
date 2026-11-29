// M1 進入點：載入資料、建立世界、固定步長主迴圈、2D 空拍圖與 HUD。

import { createWorld, resetWorld, step, drainEvents, DT } from './physics/world.js';
import { itemStartPose, ITEM_NAMES } from './course/route.js';
import { createMap } from './render/map2d.js';
import { createHud } from './ui/hud.js';
import { createFeedback } from './ui/feedback.js';
import { attachKeyboard } from './input/keyboard.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('sim.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sim.' + k, JSON.stringify(v)); } catch { /* 無法儲存時忽略 */ } },
};

async function loadJSON(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`讀不到 ${path}（${r.status}）`);
  return r.json();
}

async function main() {
  const [boats, course] = await Promise.all([loadJSON('data/boats.json'), loadJSON('data/course.json')]);
  const saved = store.get('settings', {});
  const settings = {
    boat: saved.boat ?? 'strategy',
    tide: saved.tide ?? course.defaultTide,
    currentKn: saved.currentKn ?? 0.8,
    windFromDeg: saved.windFromDeg ?? 45,
    windKn: saved.windKn ?? 8,
    gustPct: saved.gustPct ?? 20,
    orient: saved.orient ?? 'north',
    showRoute: saved.showRoute ?? true,
    vibrate: saved.vibrate ?? true,
    start: saved.start ?? 0,
  };

  const world = createWorld({ boats, course, boatKey: settings.boat, env: { tide: settings.tide, currentKn: settings.currentKn, windFromDeg: settings.windFromDeg, windKn: settings.windKn, gustPct: settings.gustPct } });
  const map = createMap($('map'));
  map.view.orient = settings.orient;
  map.view.showRoute = settings.showRoute;
  map.view.scale = 6;
  const hud = createHud();
  const fb = createFeedback({ toasts: $('toasts'), hitFrame: $('hitFrame') });
  fb.state.vibrate = settings.vibrate;

  let paused = false, trail = [], trailT = 0;
  const save = () => store.set('settings', settings);

  // 面板
  const selStart = $('selStart');
  const fillStarts = () => {
    selStart.innerHTML = ITEM_NAMES.map((n, i) => `<option value="${i}">${i} ${n}</option>`).join('');
    selStart.value = String(settings.start);
  };
  const statusPills = () => {
    $('stBoat').textContent = boats[settings.boat].name;
    $('stTide').textContent = settings.tide === 'flood' ? '右靠・漲潮' : '左靠・退潮';
  };
  const reset = () => {
    // 先用新的船型、潮汐重建路線，再放到該科起點
    resetWorld(world, { boatKey: settings.boat, tide: settings.tide });
    const p = itemStartPose(world.route, settings.start);
    Object.assign(world.vessel, { x: p.x, y: p.y, h: p.h, u: 0, v: 0, r: 0 });
    world.moored = settings.start <= 1; // 開始、離岸都從泊位繫纜狀態出發
    trail = []; map.view.follow = true; $('chkFollow').checked = true;
    drainEvents(world);
    statusPills();
  };
  const bindRange = (id, out, key, fmt, apply) => {
    const inp = $(id); inp.value = settings[key]; out.textContent = fmt(settings[key]);
    inp.addEventListener('input', () => { settings[key] = Number(inp.value); out.textContent = fmt(settings[key]); apply(settings[key]); save(); });
  };
  $('selBoat').value = settings.boat;
  $('selTide').value = settings.tide;
  $('selOrient').value = settings.orient;
  $('chkRoute').checked = settings.showRoute;
  $('chkVibe').checked = settings.vibrate;
  fillStarts(); statusPills();
  $('selBoat').addEventListener('change', (e) => { settings.boat = e.target.value; save(); reset(); });
  $('selTide').addEventListener('change', (e) => { settings.tide = e.target.value; save(); reset(); });
  selStart.addEventListener('change', (e) => { settings.start = Number(e.target.value); save(); reset(); });
  $('btnReset').addEventListener('click', reset);
  $('selOrient').addEventListener('change', (e) => { settings.orient = e.target.value; map.view.orient = settings.orient; save(); });
  $('chkRoute').addEventListener('change', (e) => { settings.showRoute = e.target.checked; map.view.showRoute = settings.showRoute; save(); });
  $('chkFollow').addEventListener('change', (e) => { map.view.follow = e.target.checked; });
  $('chkVibe').addEventListener('change', (e) => { settings.vibrate = e.target.checked; fb.state.vibrate = settings.vibrate; save(); });
  map.view.onFollowChange = (v) => { $('chkFollow').checked = v; };
  bindRange('inCur', $('vCur'), 'currentKn', (v) => v.toFixed(1), (v) => { world.env.currentKn = v; });
  bindRange('inWd', $('vWd'), 'windFromDeg', (v) => `${v}°`, (v) => { world.env.windFromDeg = v; });
  bindRange('inWs', $('vWs'), 'windKn', (v) => String(v), (v) => { world.env.windKn = v; });
  bindRange('inWg', $('vWg'), 'gustPct', (v) => String(v), (v) => { world.env.gustPct = v; });
  const PRESETS = { calm: { currentKn: 0, windKn: 0, gustPct: 0 }, normal: { currentKn: 0.8, windKn: 8, gustPct: 20, windFromDeg: 45 }, ne: { currentKn: 0.8, windKn: 18, gustPct: 35, windFromDeg: 45 } };
  document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    Object.assign(settings, PRESETS[b.dataset.preset]);
    for (const [id, key] of [['inCur', 'currentKn'], ['inWd', 'windFromDeg'], ['inWs', 'windKn'], ['inWg', 'gustPct']]) { $(id).value = settings[key]; $(id).dispatchEvent(new Event('input')); }
  }));
  const setPause = (p) => { paused = p; $('btnPause').textContent = p ? '繼續' : '暫停'; };
  $('btnPause').addEventListener('click', () => setPause(!paused));
  $('btnPanel').addEventListener('click', () => { const open = $('panel').classList.toggle('open'); $('btnPanel').setAttribute('aria-expanded', String(open)); });

  const ORIENTS = ['north', 'heading', 'diagram'];
  attachKeyboard(() => world, {
    togglePause: () => setPause(!paused),
    cycleOrient: () => { settings.orient = ORIENTS[(ORIENTS.indexOf(settings.orient) + 1) % 3]; map.view.orient = settings.orient; $('selOrient').value = settings.orient; save(); fb.toast({ north: '北朝上', heading: '船頭朝上', diagram: '動線示意圖方向' }[settings.orient]); },
    toggleFollow: () => { map.view.follow = !map.view.follow; $('chkFollow').checked = map.view.follow; },
    zoom: (f) => { map.view.scale = Math.min(40, Math.max(0.6, map.view.scale * f)); },
    reset,
    horn: () => fb.handle({ type: 'horn' }),
  });

  reset();
  $('map').focus();

  // 主迴圈：固定步長 1/120 秒
  let last = performance.now(), acc = 0, hudT = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused && !document.hidden) {
      acc += dt;
      while (acc >= DT) { step(world); acc -= DT; }
      trailT += dt;
      if (trailT > 0.25) { trailT = 0; trail.push([world.vessel.x, world.vessel.y]); if (trail.length > 1500) trail.shift(); }
    }
    for (const ev of drainEvents(world)) fb.handle(ev);
    map.render(world, trail);
    hudT += dt;
    if (hudT > 0.08) { hudT = 0; hud.update(world); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => { last = performance.now(); });
}

main().catch((err) => {
  document.body.insertAdjacentHTML('afterbegin', `<p style="padding:12px;background:#fde8e6;color:#8a1c12">無法啟動模擬器：${err.message}。請用本機伺服器開啟（例如 <code>npm run serve</code>）。</p>`);
  console.error(err);
});
