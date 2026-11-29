// M2 進入點：第一人稱 3D、2D 空拍子畫面、觸控方向盤與單桿、陀螺儀、聲音。

import { createWorld, resetWorld, step, drainEvents, DT } from './physics/world.js';
import { itemStartPose, ITEM_NAMES } from './course/route.js';
import { createMap } from './render/map2d.js';
import { createHud } from './ui/hud.js';
import { createFeedback } from './ui/feedback.js';
import { attachKeyboard } from './input/keyboard.js';
import { attachWheel, attachLever, attachLook } from './input/touch.js';
import { createGyro } from './input/gyro.js';
import { createAudio } from './audio/audio.js';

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
    boat: 'strategy', tide: course.defaultTide, currentKn: 0.8, windFromDeg: 45, windKn: 8, gustPct: 20,
    orient: 'north', showRoute: true, showMap: false, vibrate: true, start: 0, aim: false,
    gyroMode: 'rate', gyroSens: 1, gyroInvert: null, volume: 70, sndEngine: true, sndAmb: true, sndSfx: true, sound: false,
    ...saved,
  };
  const save = () => store.set('settings', settings);

  const world = createWorld({ boats, course, boatKey: settings.boat, env: { tide: settings.tide, currentKn: settings.currentKn, windFromDeg: settings.windFromDeg, windKn: settings.windKn, gustPct: settings.gustPct } });
  const map = createMap($('map'));
  map.view.orient = settings.orient;
  map.view.showRoute = settings.showRoute;
  map.view.scale = matchMedia('(min-width: 1100px) and (orientation: landscape)').matches ? 4 : 2.6;
  const hud = createHud();
  const fb = createFeedback({ toasts: $('toasts'), hitFrame: $('hitFrame') });
  fb.state.vibrate = settings.vibrate;
  const audio = createAudio();
  const gyro = createGyro();
  gyro.state.mode = settings.gyroMode; gyro.state.sensitivity = settings.gyroSens;
  if (settings.gyroInvert != null) gyro.state.invert = settings.gyroInvert;

  // 3D（Three.js 由 CDN 載入；失敗時仍可用 2D 空拍圖練習）
  let scene = null;
  try {
    const { createScene3D } = await import('./render/scene3d.js');
    scene = createScene3D($('view3d'));
    attachLook($('view3d'), scene);
  } catch (err) {
    console.error(err);
    $('view3dBox').insertAdjacentHTML('beforeend', '<p class="toast danger" style="position:absolute;top:40%;left:50%;transform:translateX(-50%)">3D 畫面載入失敗（需要網路載入 Three.js），2D 空拍圖仍可使用</p>');
  }

  let paused = false, trail = [], trailT = 0;

  // ---------- 面板 ----------
  const selStart = $('selStart');
  selStart.innerHTML = ITEM_NAMES.map((n, i) => `<option value="${i}">${i} ${n}</option>`).join('');
  const statusPills = () => {
    $('stBoat').textContent = boats[settings.boat].name;
    $('stTide').textContent = settings.tide === 'flood' ? '右靠・漲潮' : '左靠・退潮';
  };
  const reset = () => {
    resetWorld(world, { boatKey: settings.boat, tide: settings.tide });
    const p = itemStartPose(world.route, settings.start);
    Object.assign(world.vessel, { x: p.x, y: p.y, h: p.h, u: 0, v: 0, r: 0 });
    world.moored = settings.start <= 1;
    trail = []; map.view.follow = true; $('chkFollow').checked = true;
    drainEvents(world);
    scene?.buildCourse(world.route);
    statusPills();
  };
  const bindSelect = (id, key, apply) => { const el = $(id); el.value = String(settings[key]); el.addEventListener('change', () => { settings[key] = el.value; save(); apply?.(el.value); }); };
  const bindCheck = (id, key, apply) => { const el = $(id); el.checked = !!settings[key]; el.addEventListener('change', () => { settings[key] = el.checked; save(); apply?.(el.checked); }); };
  const bindRange = (id, out, key, fmt, apply) => {
    const inp = $(id); inp.value = settings[key]; out.textContent = fmt(Number(settings[key]));
    inp.addEventListener('input', () => { settings[key] = Number(inp.value); out.textContent = fmt(settings[key]); apply(settings[key]); save(); });
  };
  bindSelect('selBoat', 'boat', reset);
  bindSelect('selTide', 'tide', reset);
  selStart.value = String(settings.start);
  selStart.addEventListener('change', () => { settings.start = Number(selStart.value); save(); reset(); });
  $('btnReset').addEventListener('click', reset);
  bindSelect('selOrient', 'orient', (v) => { map.view.orient = v; });
  bindCheck('chkRoute', 'showRoute', (v) => { map.view.showRoute = v; });
  $('chkFollow').addEventListener('change', (e) => { map.view.follow = e.target.checked; });
  map.view.onFollowChange = (v) => { $('chkFollow').checked = v; };
  bindCheck('chkVibe', 'vibrate', (v) => { fb.state.vibrate = v; });
  bindCheck('chkAim', 'aim');
  bindRange('inCur', $('vCur'), 'currentKn', (v) => v.toFixed(1), (v) => { world.env.currentKn = v; });
  bindRange('inWd', $('vWd'), 'windFromDeg', (v) => `${v}°`, (v) => { world.env.windFromDeg = v; });
  bindRange('inWs', $('vWs'), 'windKn', (v) => String(v), (v) => { world.env.windKn = v; });
  bindRange('inWg', $('vWg'), 'gustPct', (v) => String(v), (v) => { world.env.gustPct = v; });
  const PRESETS = { calm: { currentKn: 0, windKn: 0, gustPct: 0 }, normal: { currentKn: 0.8, windKn: 8, gustPct: 20, windFromDeg: 45 }, ne: { currentKn: 0.8, windKn: 18, gustPct: 35, windFromDeg: 45 } };
  document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    Object.assign(settings, PRESETS[b.dataset.preset]);
    for (const [id, key] of [['inCur', 'currentKn'], ['inWd', 'windFromDeg'], ['inWs', 'windKn'], ['inWg', 'gustPct']]) { $(id).value = settings[key]; $(id).dispatchEvent(new Event('input')); }
  }));
  // 陀螺儀設定
  bindSelect('selGyroMode', 'gyroMode', (v) => { gyro.state.mode = v; });
  bindRange('inGyroSens', $('vGyroSens'), 'gyroSens', (v) => v.toFixed(1), (v) => { gyro.state.sensitivity = v; });
  $('chkGyroInvert').checked = gyro.state.invert;
  $('chkGyroInvert').addEventListener('change', (e) => { gyro.state.invert = e.target.checked; settings.gyroInvert = e.target.checked; save(); });
  $('btnGyroCal').addEventListener('click', () => { gyro.calibrate(); fb.toast('已校正水平'); });
  if (!gyro.state.supported) $('gyroNote').textContent = '這個裝置或瀏覽器沒有陀螺儀，請用觸控方向盤或鍵盤。';
  // 聲音設定
  const applySound = () => { audio.state.volume = settings.volume / 100; audio.state.engine = settings.sndEngine; audio.state.ambience = settings.sndAmb; audio.state.sfx = settings.sndSfx; };
  applySound();
  bindRange('inVol', $('vVol'), 'volume', (v) => String(v), applySound);
  bindCheck('chkSndEngine', 'sndEngine', applySound);
  bindCheck('chkSndAmb', 'sndAmb', applySound);
  bindCheck('chkSndSfx', 'sndSfx', applySound);

  // ---------- 頂部按鈕 ----------
  const setPause = (p) => { paused = p; $('btnPause').textContent = p ? '繼續' : '暫停'; };
  $('btnPause').addEventListener('click', () => setPause(!paused));
  const panel = $('panel');
  const openPanel = (open) => { panel.classList.toggle('open', open); $('btnPanel').setAttribute('aria-expanded', String(open)); };
  $('btnPanel').addEventListener('click', () => openPanel(!panel.classList.contains('open')));
  $('btnPanelClose').addEventListener('click', () => openPanel(false));
  const setSound = (on) => {
    settings.sound = on; save();
    if (on) audio.start(); else audio.stop();
    $('btnSound').setAttribute('aria-pressed', String(on));
    $('btnSound').textContent = on ? '聲音開' : '開啟聲音';
  };
  $('btnSound').addEventListener('click', () => setSound(!audio.state.enabled));
  // 上次開過聲音的話，第一次觸碰畫面時自動開（瀏覽器規定要有使用者互動）
  if (settings.sound) window.addEventListener('pointerdown', () => { if (!audio.state.enabled) setSound(true); }, { once: true });
  $('btnFull').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) { await document.documentElement.requestFullscreen(); await screen.orientation?.lock?.('landscape'); } else await document.exitFullscreen();
    } catch { fb.toast('這個瀏覽器不支援全螢幕或鎖定橫向'); }
  });
  // 2D 空拍子畫面：預設隱藏，模擬實際考試只看第一人稱
  const applyMap = () => {
    $('stage').classList.toggle('nomap', !settings.showMap);
    $('btnMap').setAttribute('aria-pressed', String(settings.showMap));
    $('chkShowMap').checked = settings.showMap;
  };
  const toggleMap = (on = !settings.showMap) => { settings.showMap = on; save(); applyMap(); };
  applyMap();
  $('btnMap').addEventListener('click', () => toggleMap());
  $('chkShowMap').addEventListener('change', (e) => toggleMap(e.target.checked));
  $('btnMapBig').addEventListener('click', () => { const big = $('minimapBox').classList.toggle('big'); $('btnMapBig').textContent = big ? '縮小' : '放大'; $('btnMapBig').setAttribute('aria-pressed', String(big)); });

  // 螢幕常亮（駕駛時）
  let wakeLock = null;
  const keepAwake = async () => { try { if (!wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock?.request('screen'); wakeLock?.addEventListener('release', () => { wakeLock = null; }); } } catch { /* 不支援時忽略 */ } };
  window.addEventListener('pointerdown', keepAwake, { once: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); last = performance.now(); });

  // ---------- 視角、觸控、陀螺儀 ----------
  const VIEW_KEYS = ['front', 'left', 'right', 'back', 'chase'];
  const setView = (v) => { scene?.setView(v); document.querySelectorAll('.views button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v))); };
  document.querySelectorAll('.views button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  attachWheel($('wheelSvg'), () => world, (grab) => { gyro.state.paused = grab; });
  attachLever($('leverTrack'), () => world, (ms) => { if (fb.state.vibrate) try { navigator.vibrate?.(ms); } catch { /* 忽略 */ } });
  $('btnCenter').addEventListener('click', () => { world.controls.centering = true; });
  $('btnHorn').addEventListener('click', () => { world.events.push({ type: 'horn' }); });
  $('btnGyro').addEventListener('click', async () => {
    if (gyro.state.enabled) { gyro.disable(); $('btnGyro').setAttribute('aria-pressed', 'false'); fb.toast('陀螺儀已關閉'); return; }
    try { await gyro.enable(); $('btnGyro').setAttribute('aria-pressed', 'true'); fb.toast('陀螺儀已啟用，目前姿勢為水平'); } catch (err) { fb.toast(err.message, 'warn'); }
  });

  const ORIENTS = ['north', 'heading', 'diagram'];
  attachKeyboard(() => world, {
    togglePause: () => setPause(!paused),
    cycleOrient: () => { settings.orient = ORIENTS[(ORIENTS.indexOf(settings.orient) + 1) % 3]; map.view.orient = settings.orient; $('selOrient').value = settings.orient; save(); fb.toast({ north: '空拍圖：北朝上', heading: '空拍圖：船頭朝上', diagram: '空拍圖：動線示意圖方向' }[settings.orient]); },
    toggleFollow: () => { map.view.follow = !map.view.follow; $('chkFollow').checked = map.view.follow; },
    zoom: (f) => { map.view.scale = Math.min(40, Math.max(0.6, map.view.scale * f)); },
    reset,
    horn: () => world.events.push({ type: 'horn' }),
    toggleMap: () => toggleMap(),
    cycleView: () => { const cur = scene?.view ?? 'front'; setView(VIEW_KEYS[(VIEW_KEYS.indexOf(cur) + 1) % VIEW_KEYS.length]); },
  });

  reset();

  // ---------- 主迴圈：固定步長 1/120 秒 ----------
  const aimLine = $('aimLine');
  let last = performance.now(), acc = 0, hudT = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused && !document.hidden) {
      gyro.apply(world, dt);
      acc += dt;
      while (acc >= DT) { step(world); acc -= DT; }
      trailT += dt;
      if (trailT > 0.25) { trailT = 0; trail.push([world.vessel.x, world.vessel.y]); if (trail.length > 1500) trail.shift(); }
    }
    for (const ev of drainEvents(world)) { fb.handle(ev); audio.handle(ev); }
    audio.update(world);
    scene?.update(world, paused ? 0 : dt);
    if (settings.showMap) map.render(world, trail);
    hud.updateControls(world);
    if (settings.aim && scene) { const x = scene.aimScreenX(world); aimLine.hidden = x == null; if (x != null) aimLine.style.left = x + 'px'; } else aimLine.hidden = true;
    hudT += dt;
    if (hudT > 0.08) { hudT = 0; hud.update(world); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch((err) => {
  document.body.insertAdjacentHTML('afterbegin', `<p style="padding:12px;background:#fde8e6;color:#8a1c12">無法啟動模擬器：${err.message}。請用本機伺服器開啟（例如 <code>npm run serve</code>）。</p>`);
  console.error(err);
});
