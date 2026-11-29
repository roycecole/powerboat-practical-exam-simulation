// 陀螺儀方向盤（規格書 6.1）：手機橫拿、像方向盤一樣左右旋轉。
// 用 devicemotion 的重力方向換算「繞螢幕法線的旋轉角」，比 deviceorientation 的 alpha 穩定。
// 速率模式（預設）：傾斜角＝方向盤轉動速度，回到水平就停在目前圈數；比例模式：±90° 對應左右 3 圈。

import { clamp } from '../util/math.js';

export function createGyro() {
  const st = {
    supported: typeof window !== 'undefined' && 'DeviceMotionEvent' in window,
    enabled: false,
    mode: 'rate',        // 'rate' | 'ratio'
    sensitivity: 1,
    invert: /iPhone|iPad|iPod/.test(navigator.userAgent), // iOS 的重力方向與 Android 相反
    zero: 0,
    angle: 0,            // 目前相對校正點的角度（度）
    raw: 0,
    seen: false,
    paused: false,       // 手指正在拖方向盤時暫停
  };

  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null) return;
    const so = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
    const a = so * Math.PI / 180;
    // 把裝置座標的重力轉到目前螢幕座標
    const gx = g.x * Math.cos(a) + g.y * Math.sin(a);
    const gy = -g.x * Math.sin(a) + g.y * Math.cos(a);
    let deg = Math.atan2(gx, -gy) * 180 / Math.PI;
    if (st.invert) deg = -deg;
    st.raw = deg;
    if (!st.seen) { st.seen = true; st.zero = deg; }
    let d = deg - st.zero;
    if (d > 180) d -= 360; if (d < -180) d += 360;
    st.angle = d;
  }

  async function enable() {
    if (!st.supported) throw new Error('此裝置沒有陀螺儀或瀏覽器不支援');
    const DM = window.DeviceMotionEvent;
    if (typeof DM.requestPermission === 'function') {
      const r = await DM.requestPermission();
      if (r !== 'granted') throw new Error('未取得動作感測權限');
    }
    if (!window.isSecureContext) throw new Error('陀螺儀需要 HTTPS 才能使用');
    window.addEventListener('devicemotion', onMotion);
    st.enabled = true; st.seen = false;
  }
  function disable() { window.removeEventListener('devicemotion', onMotion); st.enabled = false; }
  function calibrate() { st.zero = st.raw; st.angle = 0; }

  /** 每一步呼叫：把傾斜角寫進方向盤 */
  function apply(w, dt) {
    if (!st.enabled || !st.seen || st.paused) return;
    const max = w.boat.wheelTurns, c = w.controls, dead = 3;
    const a = Math.abs(st.angle) < dead ? 0 : st.angle - Math.sign(st.angle) * dead;
    const before = c.wheel;
    if (st.mode === 'ratio') {
      c.wheel = clamp(a / 90 * max * st.sensitivity, -max, max);
    } else {
      const rate = clamp(a / 40, -1, 1) * 1.0 * st.sensitivity; // 最快約 1 圈/秒
      c.wheel = clamp(c.wheel + rate * dt, -max, max);
    }
    if (c.wheel !== before) c.centering = false;
    if (Math.abs(c.wheel) >= max && Math.abs(before) < max) w.events.push({ type: 'fullLock', side: c.wheel > 0 ? 'R' : 'L' });
  }

  return { state: st, enable, disable, calibrate, apply };
}
