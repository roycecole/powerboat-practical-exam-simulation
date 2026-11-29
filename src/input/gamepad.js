// 實體方向盤、遊戲手把（Gamepad API）。
// 方向盤模式：
//   'scaled' 比例：方向盤從左打到底到右打到底，對應船上左右各 3 圈（適合 270°～540° 的遊戲方向盤）
//   'one'    1：1：方向盤轉幾度，船上的舵輪就轉幾度（設定方向盤總角度，例如 900°），超過 3 圈就停在滿舵
//   'rate'   速率：偏離中間越多轉越快（適合手把搖桿）
// 單桿：一個軸（−1 倒車…0 空檔…+1 前進），或油門＋煞車兩個踏板（油門＝前進加油、煞車＝倒車）。
// 按鍵可對應：喇叭、喊話、竿子、回正、換視角、暫停、單桿上一格、下一格。

import { clamp } from '../util/math.js';
import { stepLever, LEVER } from './controls.js';

export const GP_ACTIONS = { horn: '喇叭', say: '喊話', pole: '竿子', center: '回正', view: '換視角', pause: '暫停', leverUp: '單桿往前一格', leverDown: '單桿往後一格' };

export const GP_DEFAULT = {
  enabled: true, steerAxis: 0, steerInvert: false, steerMode: 'scaled', steerRange: 900, deadzone: 0.03,
  leverMode: 'none', leverAxis: 1, leverInvert: true, gasAxis: 2, brakeAxis: 5, pedalsInvert: false,
  buttons: { horn: 0, say: 1, pole: 2, center: 3, view: 4, pause: 9, leverUp: 5, leverDown: 6 },
};

/** 一般手把 0..1 的扳機有時是 −1..1：一律轉成 0..1 */
const pedal = (v, inv) => { const x = (v + 1) / 2; return clamp(inv ? 1 - x : x, 0, 1); };

/**
 * 由按鍵／軸的原始值算出方向盤圈數與單桿位置（純函式，方便測試）
 * @returns {{wheel:number|null, wheelRate:number|null, lever:number|null}}
 */
export function mapGamepad(axes, cfg, maxTurns = 3) {
  const out = { wheel: null, wheelRate: null, lever: null };
  let a = axes[cfg.steerAxis] ?? 0;
  if (cfg.steerInvert) a = -a;
  if (Math.abs(a) < cfg.deadzone) a = 0; else a = Math.sign(a) * (Math.abs(a) - cfg.deadzone) / (1 - cfg.deadzone);
  if (cfg.steerMode === 'scaled') out.wheel = clamp(a * maxTurns, -maxTurns, maxTurns);
  else if (cfg.steerMode === 'one') out.wheel = clamp(a * (cfg.steerRange / 2) / 360, -maxTurns, maxTurns);
  else out.wheelRate = a * 1.2; // 圈/秒
  if (cfg.leverMode === 'axis') {
    let l = axes[cfg.leverAxis] ?? 0;
    if (cfg.leverInvert) l = -l;
    out.lever = Math.abs(l) < 0.06 ? 0 : clamp(l, -1, 1);
  } else if (cfg.leverMode === 'pedals') {
    const gas = pedal(axes[cfg.gasAxis] ?? -1, cfg.pedalsInvert), brk = pedal(axes[cfg.brakeAxis] ?? -1, cfg.pedalsInvert);
    // 踩一點點＝進檔怠速（段落點），踩越深加越多油
    const f = (p) => (p < 0.05 ? 0 : LEVER.N + 0.02 + p * (1 - LEVER.N - 0.02));
    out.lever = gas >= brk ? f(gas) : -f(brk);
  }
  return out;
}

export function createGamepad({ onAction, onActivity }) {
  const st = { ...GP_DEFAULT, buttons: { ...GP_DEFAULT.buttons }, connected: false, id: '', axes: [], pressed: [], lastWheel: null };
  let prevButtons = [];
  const pads = () => (navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : []);
  window.addEventListener('gamepadconnected', (e) => { st.connected = true; st.id = e.gamepad.id; });
  window.addEventListener('gamepaddisconnected', () => { st.connected = pads().length > 0; });

  /** 每一幀呼叫：讀取裝置並寫入操控量 */
  function apply(w, dt) {
    const gp = pads()[0];
    if (!gp) { st.connected = false; return; }
    st.connected = true; st.id = gp.id;
    st.axes = Array.from(gp.axes);
    st.pressed = gp.buttons.map((b) => b.pressed || b.value > 0.5);
    if (!st.enabled) { prevButtons = st.pressed; return; }
    const c = w.controls, max = w.boat.wheelTurns;
    const m = mapGamepad(st.axes, st, max);
    const before = c.wheel;
    // 實體方向盤只在有動作時接手，避免一直蓋掉觸控或鍵盤
    if (m.wheel != null) {
      if (st.lastWheel == null || Math.abs(m.wheel - st.lastWheel) > 0.01) { c.wheel = m.wheel; c.centering = false; if (st.lastWheel != null) onActivity?.(); }
      st.lastWheel = m.wheel;
    } else if (m.wheelRate) {
      c.wheel = clamp(c.wheel + m.wheelRate * dt, -max, max); c.centering = false; onActivity?.();
    }
    if (Math.abs(c.wheel) >= max && Math.abs(before) < max) w.events.push({ type: 'fullLock', side: c.wheel > 0 ? 'R' : 'L' });
    if (m.lever != null && (st.lastLever == null || Math.abs(m.lever - st.lastLever) > 0.01)) { c.lever = m.lever; if (st.lastLever != null) onActivity?.(); st.lastLever = m.lever; }
    // 按鍵（按下的瞬間）
    for (const [act, idx] of Object.entries(st.buttons)) {
      if (idx == null || idx < 0) continue;
      if (st.pressed[idx] && !prevButtons[idx]) {
        if (act === 'leverUp') { onActivity?.(); stepLever(c, 1, w.boat); }
        else if (act === 'leverDown') { onActivity?.(); stepLever(c, -1, w.boat); }
        else onAction?.(act);
      }
    }
    prevButtons = st.pressed;
  }

  /** 震動回饋（支援 dual-rumble 的手把、方向盤） */
  function rumble(strong, weak, ms) {
    const gp = pads()[0];
    try { gp?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }); } catch { /* 不支援時忽略 */ }
  }
  function handle(ev) {
    if (!st.enabled || !st.connected) return;
    if (ev.type === 'gear' && ev.gear !== 'N') rumble(0.5, 0.3, 90);
    else if (ev.type === 'harshShift') rumble(1, 1, 320);
    else if (ev.type === 'fullLock') rumble(0.8, 0.4, 160);
    else if (ev.type === 'collision') rumble(Math.min(1, 0.4 + ev.speed), 0.8, 260);
  }
  /** 目前方向盤中間位置當作正舵（校正） */
  function calibrateCenter() { st.lastWheel = null; }
  return { state: st, apply, handle, rumble, calibrateCenter, pads };
}
