// 進入點：第一人稱 3D、2D 空拍子畫面、觸控方向盤與單桿、陀螺儀、聲音、考試流程與自動示範。

import { drainEvents, DT } from './physics/world.js';
import { ITEM_NAMES, EXAM_ITEMS, FIRST_ITEM, LAST_ITEM } from './course/route.js';
import { createSim, restart, simStep, retryItem, replayItem } from './sim/runner.js';
import { callout, poleAttempt, mnemonicText } from './exam/exam.js';
import { createExamUi } from './ui/examUi.js';
import { createScoreCard } from './ui/scoreCard.js';
import { createSpeech } from './audio/speech.js';
import { createGamepad, GP_DEFAULT, GP_ACTIONS } from './input/gamepad.js';
import { stepLever } from './input/controls.js';
import { fetchLiveWind, WIND_SOURCE } from './net/liveWind.js';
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
  const [boats, course, mnemonics] = await Promise.all([loadJSON('data/boats.json'), loadJSON('data/course.json'), loadJSON('data/mnemonics.json')]);
  const saved = store.get('settings', {});
  const settings = {
    boat: 's168', tide: course.defaultTide, currentKn: 0.8, windFromDeg: 45, windKn: 8, gustPct: 20,
    orient: 'north', showRoute: true, showMap: false, vibrate: true, start: 0, aim: false,
    gyroMode: 'rate', gyroSens: 1, gyroInvert: null, volume: 70, sndEngine: true, sndAmb: true, sndSfx: true, sound: false,
    mode: 'demo', loop: true, speed: 1, showCard: true, speech: true, envPreset: 'normal', autoLook: true, showSide: true, sideW: 380, showHud: false, buoyGlow: true, opToasts: false,
    ...saved,
  };
  settings.gp = { ...GP_DEFAULT, ...(saved.gp || {}), buttons: { ...GP_DEFAULT.buttons, ...(saved.gp?.buttons || {}) } };
  settings.speed = 1;
  const save = () => store.set('settings', settings);

  if (settings.mode === 'single') settings.mode = 'exam'; // 已移除「單科練習」
  const sim = createSim({ boats, course, mnemonics, boatKey: settings.boat, mode: 'demo', startItem: FIRST_ITEM, seed: Date.now() % 100000,
    env: { tide: settings.tide, currentKn: settings.currentKn, windFromDeg: settings.windFromDeg, windKn: settings.windKn, gustPct: settings.gustPct } });
  const world = sim.world;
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
    scene = createScene3D($('view3d'), course);
    attachLook($('view3d'), scene);
    $('loading')?.classList.add('done'); setTimeout(() => $('loading')?.remove(), 500);
  } catch (err) {
    console.error(err);
    $('loading')?.remove();
    $('view3dBox').insertAdjacentHTML('beforeend', '<p class="toast danger" style="position:absolute;top:40%;left:50%;transform:translateX(-50%)">3D 畫面載入失敗（需要網路載入 Three.js），2D 空拍圖仍可使用</p>');
  }

  let paused = false, trail = [], trailT = 0;
  const retryBtn = document.getElementById('btnRetry');

  // ---------- 面板 ----------
  const selStart = $('selStart');
  settings.start = Math.min(LAST_ITEM, Math.max(FIRST_ITEM, Number(settings.start) || FIRST_ITEM));
  selStart.innerHTML = EXAM_ITEMS.map((i) => `<option value="${i}">${i} ${ITEM_NAMES[i]}</option>`).join('');
  const statusPills = () => {
    $('stBoat').textContent = boats[settings.boat].name;
    $('stTide').textContent = settings.tide === 'flood' ? '右靠・漲潮' : '左靠・退潮';
  };
  // ---------- 考試流程：模式、重新開始、接手 ----------
  const speech = createSpeech();
  speech.state.enabled = settings.speech;
  const examUi = createExamUi({ speech, toast: (t, c) => fb.toast(t, c) });
  const scoreCard = createScoreCard();
  let track = [], trackT = -1, loopTimer = 0;
  const MODE_NAMES = { demo: '自動示範', exam: '全程考試', free: '自由航行' };
  const startSession = (mode = settings.mode, startItem = mode === 'free' ? settings.start : FIRST_ITEM) => {
    settings.mode = mode; save();
    clearTimeout(loopTimer);
    restart(sim, { mode, startItem, boatKey: settings.boat, tide: settings.tide });
    Object.assign(world.env, { currentKn: settings.currentKn, windFromDeg: settings.windFromDeg, windKn: settings.windKn, gustPct: settings.gustPct });
    if (mode !== 'demo') settings.speed = 1;
    trail = []; track = []; trackT = -1; map.view.follow = true; $('chkFollow').checked = true;
    speech.stop();
    scoreCard.hide();
    scene?.buildCourse(world.route);
    statusPills(); updateModeUi(); paintModes();
  };
  const reset = () => startSession(settings.mode, settings.start);
  const takeOver = () => {
    if (!sim.ap.active) return;
    sim.ap.active = false; sim.mode = 'exam'; sim.exam.isDemo = false; sim.exam.mode = 'exam';
    world.controls.wheelTarget = null; settings.speed = 1;
    fb.toast('已接手，換你開（繼續計分）', 'ok');
    updateModeUi();
  };
  // 操作失誤重來：回到目前這一科的起點（這一科的扣分清掉，前面的成績保留）
  // 目前有沒有可以重來的科目（考完、成績單出來就沒有 → 按鈕變「重新播放」）
  const retryable = () => !!sim.exam.cur && !sim.exam.ended && !scoreCard.open;
  const retry = () => {
    if (!retryable()) { reset(); return; } // 重新播放：同一個模式從頭開始
    clearTimeout(loopTimer);
    if (sim.ap.active) { // 自動示範：回到這一科起點，示範重新開這一科
      const id = sim.exam.cur.id;
      replayItem(sim, id);
      trail = []; track = track.filter((p) => (p.item ?? 0) < id); trackT = -1;
      speech.stop(); scoreCard.hide(); setPause(false);
      fb.toast(`重來：${id} ${ITEM_NAMES[id]}`, 'ok');
      return;
    }
    const id = retryItem(sim);
    trail = []; track = track.filter((p) => (p.item ?? 0) < id); trackT = -1;
    speech.stop(); scoreCard.hide(); setPause(false);
    fb.toast(sim.mode === 'free' ? '回到起點' : `重來：${id} ${ITEM_NAMES[id]}`, 'ok');
    updateModeUi();
  };
  function updateModeUi() {
    const demo = sim.ap.active;
    $('demoBar').hidden = !demo;
    $('stMode').textContent = demo ? '自動示範' : MODE_NAMES[sim.mode] ?? '';
    document.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === settings.speed)));
    $('chkLoop').checked = settings.loop;
  }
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
  scene?.setBuoyGlow(settings.buoyGlow);
  bindCheck('chkGlow', 'buoyGlow', (on) => scene?.setBuoyGlow(on));
  fb.state.opToasts = settings.opToasts;
  bindCheck('chkOpToasts', 'opToasts', (on) => { fb.state.opToasts = on; });
  bindRange('inCur', $('vCur'), 'currentKn', (v) => v.toFixed(1), (v) => { world.env.currentKn = v; });
  bindRange('inWd', $('vWd'), 'windFromDeg', (v) => `${v}°`, (v) => { world.env.windFromDeg = v; });
  bindRange('inWs', $('vWs'), 'windKn', (v) => String(v), (v) => { world.env.windKn = v; });
  bindRange('inWg', $('vWg'), 'gustPct', (v) => String(v), (v) => { world.env.gustPct = v; });
  const PRESETS = { normal: { currentKn: 0.8, windKn: 8, gustPct: 20, windFromDeg: 45 }, ne: { currentKn: 0.8, windKn: 18, gustPct: 35, windFromDeg: 45 } };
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
  const setPause = (p) => {
    paused = p;
    $('pauseMenu').hidden = !p || !$('home').hidden || scoreCard.open;
    if (p) speech.stop();
  };
  $('btnResume').addEventListener('click', () => setPause(false));
  $('btnRestart').addEventListener('click', () => { setPause(false); reset(); });
  $('btnRetry').addEventListener('click', retry);
  $('btnRetryPause').addEventListener('click', retry);
  $('btnHome').addEventListener('click', () => { setPause(false); openHome(true); });
  const panel = $('panel');
  const openPanel = (open) => { panel.classList.toggle('open', open); $('btnPanel').setAttribute('aria-expanded', String(open)); };
  $('btnPanel').addEventListener('click', () => openPanel(!panel.classList.contains('open')));
  $('btnPanelClose').addEventListener('click', () => openPanel(false));
  const setSound = (on) => {
    settings.sound = on; save();
    if (on) audio.start(); else audio.stop();
    $('btnSound').setAttribute('aria-pressed', String(on));
  };
  // 人聲：考官口令、考生喊話的語音（預設開）；跟設定裡的勾選同步
  const setVoice = (on) => {
    settings.speech = on; save();
    if ($('home').hidden) speech.state.enabled = on;
    if (!on) speech.stop();
    $('btnVoice').setAttribute('aria-pressed', String(on)); $('chkSpeech').checked = on;
  };
  $('btnVoice').addEventListener('click', () => setVoice(!settings.speech));
  $('btnVoice').setAttribute('aria-pressed', String(!!settings.speech));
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

  // 儀表數據（對地速度、轉速、檔位…）：預設隱藏，實際考試只看得到駕駛台的船速錶
  const toggleHud = (on = !settings.showHud) => {
    settings.showHud = on; save();
    $('stage').classList.toggle('nohud', !on);
    $('chkHud').checked = on;
  };
  toggleHud(settings.showHud);
  $('chkHud').addEventListener('change', (e) => toggleHud(e.target.checked));

  // 電腦版右側欄：拖拉寬度、顯示／隱藏
  const stage = $('stage'), grip = $('sideGrip');
  const applySide = () => {
    stage.classList.toggle('noside', !settings.showSide);
    stage.style.setProperty('--side', `${settings.sideW}px`);
    $('btnSide').setAttribute('aria-pressed', String(settings.showSide));
  };
  const toggleSide = (on = !settings.showSide) => { settings.showSide = on; save(); applySide(); };
  const setSideW = (px) => { settings.sideW = Math.round(Math.max(260, Math.min(px, stage.clientWidth * 0.6))); applySide(); };
  applySide();
  $('btnSide').addEventListener('click', () => toggleSide());
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('drag'); document.body.classList.add('resizing');
    const move = (ev) => setSideW(stage.getBoundingClientRect().right - ev.clientX);
    const up = () => { grip.removeEventListener('pointermove', move); grip.classList.remove('drag'); document.body.classList.remove('resizing'); save(); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
    grip.addEventListener('pointercancel', up, { once: true });
  });
  grip.addEventListener('dblclick', () => { setSideW(380); save(); });
  grip.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); setSideW(settings.sideW + (e.key === 'ArrowLeft' ? 20 : -20)); save(); }
  });

  // 螢幕常亮（駕駛時）
  let wakeLock = null;
  const keepAwake = async () => { try { if (!wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock?.request('screen'); wakeLock?.addEventListener('release', () => { wakeLock = null; }); } } catch { /* 不支援時忽略 */ } };
  window.addEventListener('pointerdown', keepAwake, { once: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); last = performance.now(); });

  // ---------- 視角、觸控、陀螺儀 ----------
  const VIEW_KEYS = ['front', 'left', 'right', 'back', 'chase'];
  const setView = (v) => { scene?.setView(v); document.querySelectorAll('.views button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v))); };
  document.querySelectorAll('.views button').forEach((b) => b.addEventListener('click', () => { lookBack = false; setView(b.dataset.view); }));
  // 倒車時自動回頭看：離岸的倒車不回頭（看前方、側邊離碼頭），倒退約 10 m 接直線倒車才回頭；結束回到前方
  let lookBack = false;
  function autoLookBack() {
    if (!scene) return;
    const ex = sim.exam, cur = ex.cur;
    const want = settings.autoLook && scene.vr.state.mode === 'off' && cur && ex.phase === 'run' && !ex.ended
      && cur.id === 2;
    if (want && !lookBack && scene.view === 'front') { lookBack = true; setView('back'); }
    else if (!want && lookBack) { lookBack = false; if (scene.view === 'back') setView('front'); }
  }
  attachWheel($('wheelSvg'), () => world, (grab) => { gyro.state.paused = grab; }, () => { world.controls.centering = true; });
  attachLever($('leverTrack'), () => world, (ms) => { if (fb.state.vibrate) try { navigator.vibrate?.(ms); } catch { /* 忽略 */ } });
  const doSay = () => { if (sim.ap.active) return; callout(sim.exam, world); };
  const doPole = () => { if (sim.ap.active) return; poleAttempt(sim.exam, world); };
  $('btnSay').addEventListener('click', doSay);
  $('btnPole').addEventListener('click', doPole);
  // 自動示範時碰方向盤、單桿就接手
  for (const id of ['wheelSvg', 'leverTrack']) $(id).addEventListener('pointerdown', takeOver, { capture: true });
  $('btnTakeOver').addEventListener('click', takeOver);
  document.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => { settings.speed = Number(b.dataset.speed); updateModeUi(); }));
  $('chkLoop').addEventListener('change', (e) => { settings.loop = e.target.checked; save(); });
  const toggleCard = (on = !settings.showCard) => { settings.showCard = on; save(); $('btnCard').setAttribute('aria-pressed', String(on)); $('chkCard').checked = on; };
  toggleCard(settings.showCard);
  $('btnCard').addEventListener('click', () => toggleCard());
  $('chkCard').addEventListener('change', (e) => toggleCard(e.target.checked));
  // 口訣全文：複製、下載文字檔（依目前船型、靠岸邊代入左右）
  const mnCondition = () => `${boats[settings.boat].name}・${settings.tide === 'flood' ? '右靠・漲潮' : '左靠・退潮'}`;
  const mnText = () => mnemonicText(mnemonics, sim.world.route, sim.world.boat, mnCondition());
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* 沒有剪貼簿權限：改用舊方法 */ }
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  function downloadText(text, name) {
    // 加 BOM：Windows 記事本、舊版 Excel 也能正確讀中文
    const url = URL.createObjectURL(new Blob(['\ufeff' + text.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  document.querySelectorAll('[data-mn]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.mn === 'copy') {
      fb.toast(await copyText(mnText()) ? `已複製口訣（${mnCondition()}）` : '這個瀏覽器不能複製，請改用下載文字檔', 'ok');
    } else {
      downloadText(mnText(), `動力小船口訣_${mnCondition().replace(/・/g, '_')}.txt`);
      fb.toast('已下載口訣文字檔', 'ok');
    }
  }));
  bindCheck('chkSpeech', 'speech', (v) => { speech.state.enabled = v; if (!v) speech.stop(); $('btnVoice').setAttribute('aria-pressed', String(v)); });
  bindCheck('chkAutoLook', 'autoLook');
  if (!speech.state.supported) $('speechNote').textContent = '這個瀏覽器沒有語音合成，只顯示字幕。';

  // ---------- 主選單 ----------
  const home = $('home');
  // 開頭選單：只有自動示範；船型兩個按鈕（手機上下排、寬螢幕左右排）；全程考試、自由航行放在「設定」
  const boatBtns = document.querySelectorAll('[data-boat]');
  boatBtns.forEach((b) => { b.querySelector('[data-spec]').textContent = `${boats[b.dataset.boat].L} m・${boats[b.dataset.boat].hp} hp`; });
  const homeSel = { boat: settings.boat, env: settings.envPreset === 'calm' ? 'normal' : settings.envPreset }; // 已移除「無風無流」
  const paintHome = () => {
    document.querySelectorAll('[data-env]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.env === homeSel.env)));
    boatBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.boat === homeSel.boat)));
  };
  boatBtns.forEach((b) => b.addEventListener('click', () => { homeSel.boat = b.dataset.boat; paintHome(); }));
  document.querySelectorAll('[data-env]').forEach((b) => b.addEventListener('click', () => { homeSel.env = b.dataset.env; paintHome(); }));
  $('homeTide').value = settings.tide;
  // 選單打開時：後面的示範照跑，但不播報（語音、考官聲都關掉）
  function openHome(open) {
    home.hidden = !open;
    speech.state.enabled = open ? false : settings.speech;
    if (open) { speech.stop(); homeSel.boat = settings.boat; paintHome(); $('btnStart').focus(); }
  }
  const applyEnvPreset = (env) => {
    settings.envPreset = env;
    if (PRESETS[env]) Object.assign(settings, PRESETS[env]);
    else if (env === 'live') applyLiveWind();
    for (const [id, key] of [['inCur', 'currentKn'], ['inWd', 'windFromDeg'], ['inWs', 'windKn'], ['inWg', 'gustPct']]) { $(id).value = settings[key]; $(id).dispatchEvent(new Event('input')); }
  };
  $('btnStart').addEventListener('click', () => {
    settings.boat = homeSel.boat; settings.tide = $('homeTide').value;
    applyEnvPreset(homeSel.env);
    $('selBoat').value = settings.boat; $('selTide').value = settings.tide;
    save();
    openHome(false);
    startSession('demo');
    if (settings.sound && !audio.state.enabled) setSound(true);
  });
  // 設定面板：模式（全程考試、自由航行從這裡開始）
  function paintModes() { document.querySelectorAll('[data-start-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.startMode === sim.mode))); }
  document.querySelectorAll('[data-start-mode]').forEach((b) => b.addEventListener('click', () => {
    openHome(false); startSession(b.dataset.startMode); paintModes();
    $('panel').classList.remove('open');
    if (settings.sound && !audio.state.enabled) setSound(true);
  }));
  $('btnMenu').addEventListener('click', () => openHome(true));
  $('btnScAgain').addEventListener('click', () => reset());
  $('btnScHome').addEventListener('click', () => { scoreCard.hide(); openHome(true); });
  $('btnScDemo').addEventListener('click', () => startSession('demo'));
  // ---------- 即時風況（Open-Meteo） ----------
  const liveInfo = (w) => `${w.windKn} 節・來向 ${w.windFromDeg}°・陣風 ${w.gustKn} 節（${(w.time || '').slice(11, 16)}${w.stale ? '，離線用上次資料' : ''}）`;
  async function applyLiveWind() {
    try {
      $('homeLive').textContent = '讀取中…';
      const w = await fetchLiveWind(course.site.lat, course.site.lon);
      Object.assign(settings, { windKn: Math.round(w.windKn), windFromDeg: Math.round(w.windFromDeg / 5) * 5, gustPct: Math.round(w.gustPct / 5) * 5 });
      for (const [id, key] of [['inWd', 'windFromDeg'], ['inWs', 'windKn'], ['inWg', 'gustPct']]) { $(id).value = settings[key]; $(id).dispatchEvent(new Event('input')); }
      save();
      $('homeLive').textContent = liveInfo(w);
      $('liveSrc').innerHTML = `<a href="${w.url}" target="_blank" rel="noopener">${WIND_SOURCE.name}</a>：${liveInfo(w)}`;
      fb.toast(`已套用即時風況：${w.windKn} 節`, 'ok');
    } catch (err) {
      $('homeLive').textContent = '讀不到即時風況，改用一般';
      fb.toast('讀不到即時風況：' + err.message, 'warn');
    }
  }
  $('btnLiveWind').addEventListener('click', applyLiveWind);
  // 陀螺儀轉舵：在設定裡開關（預設關閉）
  $('chkGyro').addEventListener('change', async (e) => {
    if (!e.target.checked) { gyro.disable(); fb.toast('陀螺儀已關閉'); return; }
    try { await gyro.enable(); fb.toast('陀螺儀已啟用，目前姿勢為水平'); } catch (err) { e.target.checked = false; fb.toast(err.message, 'warn'); }
  });

  const ORIENTS = ['north', 'heading', 'diagram'];
  attachKeyboard(() => world, {
    togglePause: () => setPause(!paused),
    cycleOrient: () => { settings.orient = ORIENTS[(ORIENTS.indexOf(settings.orient) + 1) % 3]; map.view.orient = settings.orient; $('selOrient').value = settings.orient; save(); fb.toast({ north: '空拍圖：北朝上', heading: '空拍圖：船頭朝上', diagram: '空拍圖：動線示意圖方向' }[settings.orient]); },
    toggleFollow: () => { map.view.follow = !map.view.follow; $('chkFollow').checked = map.view.follow; },
    zoom: (f) => { map.view.scale = Math.min(40, Math.max(0.6, map.view.scale * f)); },
    reset,
    toggleMap: () => toggleMap(),
    cycleView: () => { const cur = scene?.view ?? 'front'; setView(VIEW_KEYS[(VIEW_KEYS.indexOf(cur) + 1) % VIEW_KEYS.length]); },
    say: doSay, pole: doPole, toggleCard: () => toggleCard(), takeOver, retry, toggleSide: () => toggleSide(), toggleHud: () => toggleHud(),
    onDrive: () => { if (sim.ap.active) takeOver(); },
  });

  // ---------- 實體方向盤、手把 ----------
  const gp = createGamepad({
    onActivity: () => { if (sim.ap.active) takeOver(); },
    onAction: (act) => gpAction(act),
  });
  function gpAction(act) {
    {
      if (act === 'say') doSay();
      else if (act === 'pole') doPole();
      else if (act === 'center') world.controls.centering = true;
      else if (act === 'view') { const cur = scene?.view ?? 'front'; setView(VIEW_KEYS[(VIEW_KEYS.indexOf(cur) + 1) % VIEW_KEYS.length]); }
      else if (act === 'pause') setPause(!paused);
    }
  }
  Object.assign(gp.state, settings.gp, { buttons: { ...settings.gp.buttons } });
  const saveGp = () => { settings.gp = { ...settings.gp, ...Object.fromEntries(Object.keys(GP_DEFAULT).map((k) => [k, gp.state[k]])), buttons: { ...gp.state.buttons } }; save(); };
  {
    const axisOpts = Array.from({ length: 8 }, (_, i) => `<option value="${i}">軸 ${i}</option>`).join('');
    for (const id of ['gpSteerAxis', 'gpLeverAxis', 'gpGasAxis', 'gpBrakeAxis']) $(id).innerHTML = axisOpts;
    const bind = (id, key, conv = (v) => v, prop = 'value') => { const el = $(id); el[prop] = gp.state[key]; el.addEventListener(prop === 'checked' ? 'change' : 'input', () => { gp.state[key] = conv(el[prop]); saveGp(); paintGp(); }); };
    bind('gpEnabled', 'enabled', Boolean, 'checked');
    bind('gpSteerMode', 'steerMode');
    bind('gpSteerAxis', 'steerAxis', Number);
    bind('gpSteerInvert', 'steerInvert', Boolean, 'checked');
    bind('gpRange', 'steerRange', Number);
    bind('gpLeverMode', 'leverMode');
    bind('gpLeverAxis', 'leverAxis', Number);
    bind('gpLeverInvert', 'leverInvert', Boolean, 'checked');
    bind('gpGasAxis', 'gasAxis', Number);
    bind('gpBrakeAxis', 'brakeAxis', Number);
    const btnOpts = '<option value="-1">（不用）</option>' + Array.from({ length: 20 }, (_, i) => `<option value="${i}">按鍵 ${i}</option>`).join('');
    $('gpButtons').innerHTML = Object.entries(GP_ACTIONS).map(([k, n]) => `<label class="field small"><span>${n}</span><select data-gpbtn="${k}">${btnOpts}</select></label>`).join('');
    document.querySelectorAll('[data-gpbtn]').forEach((el) => { el.value = String(gp.state.buttons[el.dataset.gpbtn] ?? -1); el.addEventListener('change', () => { gp.state.buttons[el.dataset.gpbtn] = Number(el.value); saveGp(); }); });
    $('btnGpReset').addEventListener('click', () => { Object.assign(gp.state, GP_DEFAULT, { buttons: { ...GP_DEFAULT.buttons } }); saveGp(); location.reload(); });
  }
  function paintGp() {
    const s = gp.state;
    $('gpStatus').textContent = s.connected ? `已連接：${s.id}` : '沒有偵測到方向盤或手把（接上後按任一個鍵）';
    $('gpRangeRow').hidden = s.steerMode !== 'one';
    $('gpLeverRow').hidden = s.leverMode !== 'axis';
    $('gpPedalRow').hidden = s.leverMode !== 'pedals';
  }
  paintGp();
  let gpPaintT = 0;
  const gpLive = () => {
    const s = gp.state;
    $('gpAxes').innerHTML = s.axes.slice(0, 8).map((v, i) => `<span title="軸 ${i}"><i style="--v:${((v + 1) / 2).toFixed(3)}"></i>${i}</span>`).join('');
    const pr = s.pressed.map((p, i) => (p ? i : null)).filter((i) => i != null);
    $('gpPressed').textContent = pr.length ? `按下：${pr.join('、')}` : '';
  };

  // ---------- VR ----------
  const xrInput = {
    steer: (d) => { const c = world.controls, max = world.boat.wheelTurns; c.wheel = Math.max(-max, Math.min(max, c.wheel + d)); c.centering = false; },
    lever: (dir) => stepLever(world.controls, dir, world.boat),
    action: (act) => gpAction(act),
  };
  const setVrUi = (on) => { document.body.classList.toggle('vr', on); $('btnVr').setAttribute('aria-pressed', String(on)); $('btnVr').textContent = on ? '離開 VR' : '進入 VR'; };
  async function enterVr() {
    if (!scene) { fb.toast('3D 畫面沒有載入，無法進入 VR', 'warn'); return; }
    const vr = scene.vr;
    if (vr.state.mode !== 'off') { exitVr(); return; }
    try {
      if (vr.state.xrSupported) {
        await vr.enterXR(() => setVrUi(false));
        fb.toast('VR：搖桿左右轉舵、前後換檔，A／X 喊話，B／Y 竿子', 'ok');
      } else {
        const headOk = await vr.enterStereo();
        setVrUi(true);
        if (!headOk) fb.toast('沒有方向感測器權限，VR 畫面固定看前方', 'warn');
        try { await document.documentElement.requestFullscreen?.(); await screen.orientation?.lock?.('landscape'); } catch { /* 不支援時忽略 */ }
        fb.toast('手機 VR：放進 VR 眼鏡，輕點畫面重新對正前方', 'ok');
      }
    } catch (err) { fb.toast('無法進入 VR：' + err.message, 'warn'); }
  }
  function exitVr() {
    scene?.vr.exit(); setVrUi(false);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  $('btnVr').addEventListener('click', () => { $('panel').classList.remove('open'); enterVr(); });
  $('btnVrExit').addEventListener('click', exitVr);
  $('view3d').addEventListener('click', () => { if (scene?.vr.state.mode === 'stereo') scene.vr.recenter(); });

  // 開啟：隨機一艘船第一人稱自動示範（循環），上面蓋一層半透明灰布＋開頭選單；選單打開時不播報
  settings.boat = Math.random() < 0.5 ? 's168' : 'strategy';
  $('selBoat').value = settings.boat;
  startSession('demo');
  openHome(true);
  paintModes();

  // ---------- 主迴圈：固定步長 1/120 秒 ----------
  const aimLine = $('aimLine');
  let last = performance.now(), acc = 0, hudT = 0;
  function tick(now) {
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    const running = !paused && !document.hidden && !scoreCard.open;
    if (running) {
      const vrMode = scene?.vr.state.mode ?? 'off';
      if (!sim.ap.active && vrMode === 'off') gyro.apply(world, dt); // 手機 VR 時陀螺儀拿來轉頭，不轉舵
      gp.apply(world, dt);
      if (vrMode === 'xr' && scene.vr.pollXR(world, dt, xrInput)) { if (sim.ap.active) takeOver(); }
      // 自動示範可以 2×、4× 快轉
      acc += dt * (sim.ap.active ? settings.speed : 1);
      let n = 0;
      while (acc >= DT && n < 2000) { simStep(sim); acc -= DT; n++; }
      trailT += dt;
      if (trailT > 0.25) { trailT = 0; trail.push([world.vessel.x, world.vessel.y]); if (trail.length > 1500) trail.shift(); }
      if (sim.exam.t - trackT >= 0.25) { trackT = sim.exam.t; track.push({ x: world.vessel.x, y: world.vessel.y, h: world.vessel.h, t: sim.exam.t, item: sim.exam.cur?.id }); }
    }
    fb.state.quiet = sim.ap.active;
    for (const ev of drainEvents(world)) {
      fb.handle(ev); audio.handle(ev); examUi.handle(ev); if (!sim.ap.active) gp.handle(ev);
      if (ev.type === 'examEnd') onExamEnd(ev);
    }
    audio.update(world);
    scene?.update(world, paused ? 0 : dt * (sim.ap.active ? settings.speed : 1));
    if (settings.showMap) map.render(world, trail);
    hud.updateControls(world);
    if (settings.aim && scene) { const x = scene.aimScreenX(world); aimLine.hidden = x == null; if (x != null) aimLine.style.left = x + 'px'; } else aimLine.hidden = true;
    hudT += dt;
    if (hudT > 0.08) {
      examUi.update(sim, hudT, { showCard: settings.showCard }); hudT = 0; hud.update(world); autoLookBack();
      const lbl = retryable() ? '重來這一科' : '重新播放';
      if (retryBtn.textContent !== lbl) retryBtn.textContent = lbl;
    }
    gpPaintT += dt;
    if (gpPaintT > 0.25 && panel.classList.contains('open')) { gpPaintT = 0; paintGp(); gpLive(); }
  }
  function frame(now) { tick(now); requestAnimationFrame(frame); }
  // WebXR 時只有 renderer 的動畫迴圈會跑，所以有 3D 時一律用它
  function onExamEnd(ev) {
    const demo = sim.ap.active;
    // 開頭選單蓋著時：後面的示範結束就直接重播（換一艘隨機的船），不跳成績單
    if (demo && !$('home').hidden) { loopTimer = setTimeout(() => { if (!$('home').hidden) { settings.boat = Math.random() < 0.5 ? 's168' : 'strategy'; startSession('demo'); } }, 1500); return; }
    const t0 = setTimeout(() => {
      scoreCard.show(ev, { world, track: track.slice(), names: ITEM_NAMES, boatName: boats[settings.boat].name, tideName: settings.tide === 'flood' ? '右靠・漲潮' : '左靠・退潮', demo });
      // 示範循環：成績單停 8 秒後重新開始
      if (demo && settings.loop) loopTimer = setTimeout(() => { if (scoreCard.open) startSession('demo'); }, 8000);
    }, 1500);
    loopTimer = t0;
  }
  if (scene) scene.setLoop((now) => tick(now)); else requestAnimationFrame(frame);
  // 除錯：網址加 ?debug 可以從主控台逐格推進（背景分頁 requestAnimationFrame 會停）
  if (new URLSearchParams(location.search).has('debug')) {
    window.__app = { sim, settings, scene, setView, run(sec, fps = 30) { for (let i = 0; i < sec * fps; i++) tick(last + 1000 / fps); } };
  }
}

// PWA：註冊 Service Worker（HTTPS 或本機才有；?debug 時不註冊，方便開發）
// 換版：新版 Service Worker 裝好後先等著；剛開頁面（30 秒內）或開頭選單還開著時才換版並重新整理一次，
// 讓 index.html 與程式一定是同一版（不會舊頁面配新程式）。練習到一半就等下次開啟再換。
const BOOT_T = performance.now();
if ('serviceWorker' in navigator && !new URLSearchParams(location.search).has('debug')) {
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller; // 第一次安裝（原本沒有）不用重新整理
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
  const safeToSwap = () => performance.now() - BOOT_T < 30000 || !document.getElementById('home')?.hidden;
  const offer = (sw) => { if (sw && navigator.serviceWorker.controller && safeToSwap()) sw.postMessage('skipWaiting'); };
  const registerSw = () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        sw?.addEventListener('statechange', () => { if (sw.state === 'installed') offer(sw); });
      });
    }).catch((err) => console.warn('離線功能無法啟用', err));
  };
  if (document.readyState === 'complete') registerSw(); else window.addEventListener('load', registerSw);
}

main().then(() => {
  window.__appStarted = true;
  try { sessionStorage.removeItem('bootHeal'); } catch { /* 忽略 */ }
}).catch((err) => {
  console.error(err);
  // 線上版啟動失敗多半是新舊版檔案混用：交給 index.html 的啟動保護（清快取、重新下載、重新整理一次）
  if (window.__bootFail) window.__bootFail(err.message);
  else document.body.insertAdjacentHTML('afterbegin', `<p style="padding:12px;background:#fde8e6;color:#8a1c12">無法啟動模擬器：${err.message}。請重新整理頁面。</p>`);
});
