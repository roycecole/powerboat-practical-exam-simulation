// HUD：速度、航向、檔位轉速、方向盤圈數、離碼頭距離與夾角、單桿位置。

import { KN, fv, sv } from '../util/math.js';
import { groundVelocity, hullPoints } from '../physics/vessel.js';
import { courseToReal } from '../physics/environment.js';
import { leverCommand } from '../input/controls.js';
import { compassName } from '../render/map2d.js';
import { rpmForSpeed } from '../physics/speed.js';

const $ = (id) => document.getElementById(id);

export function createHud() {
  const el = {
    sog: $('hSog'), stw: $('hStw'), hdg: $('hHdg'), hdgName: $('hHdgName'), gear: $('hGear'), rpm: $('hRpm'),
    wheel: $('hWheel'), wheelG: $('wheelG'), wheelCtl: $('wheelCtl'),
    dockCell: $('hDockCell'), rpmCell: $('hRpmCell'), rpmHint: $('hRpmHint'), leverTxt: $('hLever'), dock: $('hDock'), dockAng: $('hDockAng'), lever: $('leverHandle'), leverRpm: $('leverRpm'),
  };

  // 轉速（數字為主）：考生看轉速保持 18 節；接近這艘船 18 節的轉速時數字變綠
  let r18 = 0, r18Boat = null;
  const target18 = (boat) => {
    if (r18Boat !== boat) { r18Boat = boat; r18 = Math.round(rpmForSpeed(boat, 18) / 50) * 50; el.rpmHint.textContent = `18 節≈${r18}`; }
    return r18;
  };

  /** 方向盤與單桿每幀更新（跟手），其他數字約 12 Hz */
  function updateControls(w) {
    const c = w.controls, max = w.boat.wheelTurns, t = c.wheel;
    el.wheelG.setAttribute('transform', `rotate(${(t * 360) % 360} 50 50)`);
    el.lever.style.top = (50 - c.lever * 50) + '%';
    const full = Math.abs(t) >= max - 1e-6;
    el.wheelCtl.classList.toggle('full', full);
    el.wheel.textContent = Math.abs(t) < 0.05 ? '正舵' : `${t > 0 ? '右' : '左'} ${Math.abs(t).toFixed(1)} 圈${full ? '・滿舵' : ''}`;
  }

  function update(w) {
    const s = w.vessel, e = w.engine, boat = w.boat;
    const vg = w.moored ? [0, 0] : groundVelocity(s, w.last.current);
    el.sog.textContent = (Math.hypot(vg[0], vg[1]) / KN).toFixed(1);
    el.stw.textContent = (Math.hypot(s.u, s.v) / KN * Math.sign(s.u || 1)).toFixed(1);
    const real = courseToReal(w.env, s.h);
    el.hdg.textContent = String(Math.round(real) % 360).padStart(3, '0') + '°';
    el.hdgName.textContent = compassName(real);
    el.gear.textContent = w.moored ? '繫纜' : e.pending ? '→' + e.pending : e.gear;
    el.gear.className = e.pending ? 'gear-pending' : 'gear-' + e.gear;
    el.rpm.textContent = String(Math.round(e.rpm / 10) * 10);
    const t18 = target18(boat);
    el.rpmCell.classList.toggle('on18', e.gear === 'D' && Math.abs(e.rpm - t18) <= 150);
    const cmd = leverCommand(w.controls.lever, boat);
    el.leverRpm.textContent = cmd.gear === 'N' ? 'N' : `${cmd.gear} ${Math.round(cmd.rpmTarget / 50) * 50}`;
    el.leverTxt.textContent = `單桿 ${el.leverRpm.textContent}`;

    const obj = w.route.obj, f = fv(s.h), st = sv(s.h);
    let minY = Infinity;
    for (const p of hullPoints(boat)) {
      const x = s.x + f[0] * p[0] + st[0] * p[1], y = s.y + f[1] * p[0] + st[1] * p[1];
      if (x >= obj.dock.x0 && x <= obj.dock.x1) minY = Math.min(minY, y);
    }
    if (minY < 30) {
      el.dockCell.hidden = false;
      el.dock.textContent = Math.max(0, minY).toFixed(1) + ' m';
      const ang = Math.abs(((s.h % 180) + 180) % 180 - 90); // 碼頭沿 x 軸
      el.dockAng.textContent = `夾角 ${Math.round(ang)}°`;
    } else el.dockCell.hidden = true;
  }
  return { update, updateControls };
}
