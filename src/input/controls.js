// 操控量：方向盤（左右各 3 圈）與側裝單桿（R／N／D 段落點 + 加油區）。
// 鍵盤、觸控、陀螺儀、實體方向盤、自動駕駛最後都寫入這裡。

import { clamp } from '../util/math.js';

export const LEVER = { N: 0.1, IDLE: 0.25 }; // |p|<0.1 空檔；0.1–0.25 怠速段落點；0.25–1 加油
export const WHEEL_RATE = 1.0;   // 鍵盤轉舵速度（圈/秒），接近雙手交替轉舵
export const CENTER_RATE = 1.5;  // 回正速度（圈/秒）
export const RPM_STEP = 100;
export const AP_WHEEL_RATE = 1.6; // 自動駕駛轉舵速度（圈/秒），接近熟練駕駛

export function createControls() {
  return {
    wheel: 0,         // 圈數，正＝右
    wheelInput: 0,    // −1、0、1（按住左右鍵）
    centering: false,
    lever: 0,         // −1..1
    horn: false,
    wheelTarget: null, // 自動駕駛指定的方向盤目標（圈），以 AP_WHEEL_RATE 轉過去
  };
}

/** 單桿位置 → 檔位與目標轉速 */
export function leverCommand(p, boat) {
  const a = Math.abs(p);
  if (a < LEVER.N) return { gear: 'N', rpmTarget: boat.idleRpm };
  const gear = p > 0 ? 'D' : 'R';
  const top = gear === 'D' ? boat.maxRpm : boat.revMaxRpm;
  const k = a <= LEVER.IDLE ? 0 : (a - LEVER.IDLE) / (1 - LEVER.IDLE);
  return { gear, rpmTarget: boat.idleRpm + k * (top - boat.idleRpm) };
}

/** 檔位與轉速 → 單桿位置 */
export function leverFor(gear, rpm, boat) {
  if (gear === 'N') return 0;
  const top = gear === 'D' ? boat.maxRpm : boat.revMaxRpm;
  const k = clamp((rpm - boat.idleRpm) / (top - boat.idleRpm), 0, 1);
  const a = k <= 0 ? (LEVER.N + LEVER.IDLE) / 2 : LEVER.IDLE + k * (1 - LEVER.IDLE);
  return gear === 'D' ? a : -a;
}

/**
 * 鍵盤一格：在段落點之間跳（R 怠速 ↔ N ↔ D 怠速），加油區內每格 ±100 rpm。
 * @param {1|-1} dir  1＝往前推（W／↑），−1＝往後拉（S／↓）
 */
export function stepLever(c, dir, boat) {
  const cmd = leverCommand(c.lever, boat);
  const inIdle = Math.abs(c.lever) < LEVER.IDLE + 1e-6;
  if (cmd.gear === 'N') { c.lever = leverFor(dir > 0 ? 'D' : 'R', boat.idleRpm, boat); return; }
  const forwardish = (cmd.gear === 'D') === (dir > 0); // 往同檔加油
  if (forwardish) {
    const top = cmd.gear === 'D' ? boat.maxRpm : boat.revMaxRpm;
    const base = inIdle ? boat.idleRpm : cmd.rpmTarget;
    c.lever = leverFor(cmd.gear, Math.min(top, Math.round((base + RPM_STEP) / RPM_STEP) * RPM_STEP), boat);
  } else if (inIdle) {
    c.lever = 0;
  } else {
    const rpm = Math.round((cmd.rpmTarget - RPM_STEP) / RPM_STEP) * RPM_STEP;
    c.lever = rpm <= boat.idleRpm ? leverFor(cmd.gear, boat.idleRpm, boat) : leverFor(cmd.gear, rpm, boat);
  }
}

/** 每一步更新方向盤；回傳事件（滿舵、回正） */
export function updateControls(c, dt, boat, events) {
  const max = boat.wheelTurns;
  const before = c.wheel;
  if (c.wheelInput !== 0) {
    c.centering = false;
    c.wheel = clamp(c.wheel + c.wheelInput * WHEEL_RATE * dt, -max, max);
  } else if (c.wheelTarget != null) {
    const d = clamp(c.wheelTarget, -max, max) - c.wheel, stepW = AP_WHEEL_RATE * dt;
    c.wheel = Math.abs(d) <= stepW ? clamp(c.wheelTarget, -max, max) : c.wheel + Math.sign(d) * stepW;
  } else if (c.centering) {
    const step = CENTER_RATE * dt;
    if (Math.abs(c.wheel) <= step) { c.wheel = 0; c.centering = false; } else c.wheel -= Math.sign(c.wheel) * step;
  }
  if (Math.abs(c.wheel) >= max && Math.abs(before) < max) events.push({ type: 'fullLock', side: c.wheel > 0 ? 'R' : 'L' });
  if (c.wheel === 0 && before !== 0) events.push({ type: 'center' });
}
