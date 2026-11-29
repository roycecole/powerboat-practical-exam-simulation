// VR 模式：
//   1. WebXR（Quest 等頭戴裝置、支援的手機）：renderer.xr，頭部位置固定在駕駛座眼睛高度。
//      手把：搖桿左右＝轉舵、搖桿前後＝單桿一格、扳機＝喇叭、A／X＝喊話、B／Y＝竿子。
//   2. 手機 VR 眼鏡（Cardboard 類）：左右分割的立體畫面，轉頭用手機方向感測器（deviceorientation）。
//      這時陀螺儀不拿來轉舵；操作用藍牙方向盤／手把，或看自動示範。輕點畫面＝重新對正前方。

import * as THREE from 'three';

const zee = new THREE.Vector3(0, 0, 1), q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const euler = new THREE.Euler(), q0 = new THREE.Quaternion();

/** deviceorientation（度）→ 相機四元數（同 three.js 舊版 DeviceOrientationControls） */
export function orientationQuaternion(q, alpha, beta, gamma, screenDeg) {
  const D = Math.PI / 180;
  euler.set(beta * D, alpha * D, -gamma * D, 'YXZ');
  q.setFromEuler(euler);
  q.multiply(q1);
  q.multiply(q0.setFromAxisAngle(zee, -screenDeg * D));
  return q;
}

export function createVr(renderer) {
  const st = { mode: 'off', xrSupported: false, session: null, ori: null, yaw0: 0, needRecenter: true };
  const stereo = new THREE.StereoCamera();
  stereo.eyeSep = 0.064;
  const head = new THREE.Quaternion(), recenter = new THREE.Quaternion();
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');

  if (navigator.xr?.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then((ok) => { st.xrSupported = ok; }).catch(() => {});

  const onOri = (e) => { if (e.alpha != null) st.ori = { a: e.alpha, b: e.beta, g: e.gamma }; };

  async function enterXR(onEnd) {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    await renderer.xr.setSession(session);
    st.session = session; st.mode = 'xr';
    session.addEventListener('end', () => { st.session = null; st.mode = 'off'; onEnd?.(); });
  }
  async function enterStereo() {
    // iOS 需要使用者同意才能讀方向感測器
    // 沒有權限時仍進入左右分割畫面，只是固定看前方（回傳 false 讓畫面提示）
    let ok = true;
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      try { ok = (await DOE.requestPermission()) === 'granted'; } catch { ok = false; }
    }
    if (ok) window.addEventListener('deviceorientation', onOri);
    st.mode = 'stereo'; st.needRecenter = true;
    return ok;
  }
  function exit() {
    if (st.session) st.session.end();
    window.removeEventListener('deviceorientation', onOri);
    st.mode = 'off'; st.ori = null;
    renderer.setScissorTest(false);
  }

  /** 手機 VR：依方向感測器設定頭部方向（相對開始或重新對正時的朝向） */
  function headQuaternion() {
    if (!st.ori) return null;
    const ang = screen.orientation?.angle ?? window.orientation ?? 0;
    orientationQuaternion(head, st.ori.a, st.ori.b, st.ori.g, ang);
    if (st.needRecenter) {
      const e = new THREE.Euler().setFromQuaternion(head, 'YXZ');
      recenter.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -e.y);
      st.needRecenter = false;
    }
    return head.clone().premultiply(recenter);
  }

  /** 左右分割畫面 */
  function renderStereo(scene, camera, w, h) {
    const aspect = camera.aspect;
    camera.aspect = (w / 2) / h; camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    stereo.update(camera);
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, w / 2, h); renderer.setViewport(0, 0, w / 2, h); renderer.render(scene, stereo.cameraL);
    renderer.setScissor(w / 2, 0, w / 2, h); renderer.setViewport(w / 2, 0, w / 2, h); renderer.render(scene, stereo.cameraR);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    camera.aspect = aspect; camera.updateProjectionMatrix();
  }

  /** WebXR 手把 → 操控（回傳是否有動作，用來接手自動示範） */
  const prev = new Map();
  function pollXR(w, dt, on) {
    if (!st.session) return false;
    let active = false;
    for (const src of st.session.inputSources) {
      const gp = src.gamepad; if (!gp) continue;
      const ax = gp.axes.length >= 4 ? [gp.axes[2], gp.axes[3]] : [gp.axes[0] ?? 0, gp.axes[1] ?? 0];
      const p = prev.get(src) || { y: 0, b: [] };
      if (Math.abs(ax[0]) > 0.2) { on.steer(ax[0] * 1.2 * dt); active = true; }
      const yDir = ax[1] < -0.6 ? 1 : ax[1] > 0.6 ? -1 : 0;
      if (yDir && yDir !== p.y) { on.lever(yDir); active = true; }
      p.y = yDir;
      gp.buttons.forEach((b, i) => {
        if (b.pressed && !p.b[i]) {
          if (i === 0) on.action('horn');
          else if (i === 4) on.action('say');
          else if (i === 5) on.action('pole');
          else if (i === 3) on.action('center');
        }
        p.b[i] = b.pressed;
      });
      prev.set(src, p);
    }
    return active;
  }

  return { state: st, enterXR, enterStereo, exit, headQuaternion, renderStereo, pollXR, recenter: () => { st.needRecenter = true; } };
}
