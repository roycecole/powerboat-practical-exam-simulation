// HUD：速度、航向、檔位轉速、方向盤圈數、離碼頭距離與夾角、單桿位置。

import { KN, fv, sv } from '../util/math.js';
import { groundVelocity, hullPoints } from '../physics/vessel.js';
import { courseToReal } from '../physics/environment.js';
import { compassName } from '../render/map2d.js';

const $ = (id) => document.getElementById(id);

export function createHud() {
  const el = {
    sog: $('hSog'), stw: $('hStw'), hdg: $('hHdg'), hdgName: $('hHdgName'), gear: $('hGear'), rpm: $('hRpm'),
    wheel: $('hWheel'), wheelBar: $('hWheelBar'), wheelG: $('wheelG'), wheelCell: document.querySelector('.wheelcell'),
    dockCell: $('hDockCell'), dock: $('hDock'), dockAng: $('hDockAng'), lever: $('leverHandle'),
  };

  function update(w) {
    const s = w.vessel, e = w.engine, c = w.controls, boat = w.boat;
    const vg = groundVelocity(s, w.last.current);
    el.sog.textContent = (Math.hypot(vg[0], vg[1]) / KN).toFixed(1);
    el.stw.textContent = (Math.hypot(s.u, s.v) / KN * Math.sign(s.u || 1)).toFixed(1);
    const real = courseToReal(w.env, s.h);
    el.hdg.textContent = String(Math.round(real) % 360).padStart(3, '0') + '°';
    el.hdgName.textContent = compassName(real);

    const shown = e.pending ? '→' + e.pending : e.gear;
    el.gear.textContent = shown;
    el.gear.className = e.pending ? 'gear-pending' : 'gear-' + e.gear;
    el.rpm.textContent = String(Math.round(e.rpm / 10) * 10);

    const t = c.wheel, max = boat.wheelTurns;
    const full = Math.abs(t) >= max - 1e-6;
    el.wheel.textContent = Math.abs(t) < 0.05 ? '正舵' : `${t > 0 ? '右' : '左'} ${Math.abs(t).toFixed(1)} 圈${full ? '・滿舵' : ''}`;
    el.wheelCell.classList.toggle('fulllock', full);
    el.wheelG.setAttribute('transform', `rotate(${(t * 360) % 360} 20 20)`);
    const frac = t / max;
    el.wheelBar.style.left = (50 + Math.min(0, frac) * 50) + '%';
    el.wheelBar.style.width = (Math.abs(frac) * 50) + '%';

    // 單桿：位置 −1..1 → 由下到上
    el.lever.style.top = (50 - c.lever * 50) + '%';

    // 離碼頭距離與夾角（靠近碼頭時才顯示）
    const obj = w.route.obj;
    const f = fv(s.h), st = sv(s.h);
    let minY = Infinity;
    for (const p of hullPoints(boat)) {
      const x = s.x + f[0] * p[0] + st[0] * p[1], y = s.y + f[1] * p[0] + st[1] * p[1];
      if (x >= obj.dock.x0 && x <= obj.dock.x1) minY = Math.min(minY, y);
    }
    if (minY < 30) {
      el.dockCell.hidden = false;
      el.dock.textContent = Math.max(0, minY).toFixed(1) + ' m';
      // 碼頭沿 x 軸（航向 90°／270° 為平行）
      const ang = Math.abs(((s.h % 180) + 180) % 180 - 90);
      el.dockAng.textContent = `與碼頭夾角 ${Math.round(ang)}°`;
    } else el.dockCell.hidden = true;
  }
  return { update };
}
