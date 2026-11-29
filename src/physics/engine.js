// 舷外機：單桿檔位、離合延遲、轉速一階延遲、換檔過快偵測。
// 檔位：'R' 倒車、'N' 空檔、'D' 前進。

export const ENGAGE_DELAY = 0.3;      // 離合咬合延遲（秒）
export const MIN_NEUTRAL_DWELL = 0.5; // 正常換檔需在空檔停留的最短時間（秒）

export function createEngine(boat) {
  return {
    rpm: boat.idleRpm,
    gear: 'N',            // 實際咬合的檔位
    pending: null,        // 等待咬合的檔位
    engageTimer: 0,
    lastGear: null,       // 上一個非空檔的檔位
    neutralSince: -Infinity,
    time: 0,
  };
}

/**
 * @param {object} e        createEngine 的狀態
 * @param {{gear:'R'|'N'|'D', rpmTarget:number}} cmd  單桿換算出的指令
 * @param {number} dt
 * @param {object} boat
 * @param {Array} events    事件輸出（gear、harshShift）
 */
export function updateEngine(e, cmd, dt, boat, events) {
  e.time += dt;
  const idle = boat.idleRpm;

  // 直接跨到相反檔位：視為經過空檔但停留時間為 0
  if (cmd.gear !== 'N' && e.gear !== 'N' && cmd.gear !== e.gear) {
    e.lastGear = e.gear;
    e.gear = 'N';
    e.neutralSince = e.time;
  }
  if (cmd.gear === 'N') {
    if (e.gear !== 'N') {
      e.lastGear = e.gear;
      e.gear = 'N';
      e.neutralSince = e.time;
      events.push({ type: 'gear', gear: 'N' });
    }
    e.pending = null;
  } else if (e.gear === 'N' && e.pending !== cmd.gear) {
    e.pending = cmd.gear;
    e.engageTimer = ENGAGE_DELAY;
    const dwell = e.time - e.neutralSince;
    const quickReverse = e.lastGear && e.lastGear !== cmd.gear && dwell < MIN_NEUTRAL_DWELL;
    const highRpm = e.rpm > idle + 300;
    if (quickReverse || highRpm) {
      const sev = Math.min(1, 0.35 + Math.max(0, e.rpm - idle) / (boat.maxRpm - idle));
      events.push({ type: 'harshShift', gear: cmd.gear, severity: sev, reason: highRpm ? 'rpm' : 'dwell' });
      e.rpm = Math.max(idle * 0.6, e.rpm * 0.7); // 引擎被頓一下
    }
  }
  if (e.pending) {
    e.engageTimer -= dt;
    if (e.engageTimer <= 0) {
      e.gear = e.pending;
      e.pending = null;
      events.push({ type: 'gear', gear: e.gear });
    }
  }

  const target = e.gear === 'N' ? idle : cmd.rpmTarget;
  const tau = target > e.rpm ? boat.rpmTauUp : boat.rpmTauDown;
  e.rpm += (target - e.rpm) * (1 - Math.exp(-dt / tau));
}
