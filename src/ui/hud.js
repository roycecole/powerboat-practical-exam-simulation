// HUD：速度、航向、檔位轉速、方向盤圈數、離碼頭距離與夾角、單桿位置。

import { KN, fv, sv } from '../util/math.js';
import { groundVelocity, hullPoints } from '../physics/vessel.js';
import { courseToReal } from '../physics/environment.js';
import { leverCommand } from '../input/controls.js';
import { compassName } from '../render/map2d.js';
import { createGauge } from './gauges.js';
import { rpmForSpeed } from '../physics/speed.js';

const $ = (id) => document.getElementById(id);

export function createHud() {
  const el = {
    sog: $('hSog'), stw: $('hStw'), hdg: $('hHdg'), hdgName: $('hHdgName'), gear: $('hGear'), rpm: $('hRpm'),
    wheel: $('hWheel'), wheelG: $('wheelG'), wheelCtl: $('wheelCtl'),
    dockCell: $('hDockCell'), dock: $('hDock'), dockAng: $('hDockAng'), lever: $('leverHandle'), leverRpm: $('leverRpm'),
  };

  // 指針式時速表、轉速表：考生看轉速表保持 18 節
  const spd = createGauge($('gSpd'), { label: '時速', unit: '節（對地）', max: 30, major: 5, minor: 1, fmt: (v) => v.toFixed(1) });
  spd.setMarks([{ v: 18, band: 0.6, cls: 'm18', title: '考試船速 18 節' }, { v: 24, cls: 'm24', title: '直線加速 24 節' }]);
  let rpm = null, rpmBoat = null;
  function tachFor(boat) {
    if (rpmBoat === boat) return;
    rpmBoat = boat;
    $('gRpm').replaceChildren();
    rpm = createGauge($('gRpm'), { label: '轉速', unit: 'rpm', max: boat.maxRpm, major: 1000, minor: 250, scale: 1000, fmt: (v) => String(Math.round(v / 10) * 10) });
    const r18 = Math.round(rpmForSpeed(boat, 18) / 50) * 50, r24 = Math.round(rpmForSpeed(boat, boat.vAccelKn ?? 24) / 50) * 50;
    rpm.setMarks([
      { v: r18, band: 120, cls: 'm18', title: `18 節約 ${r18} rpm` },
      { v: r24, cls: 'm24', title: `直線加速約 ${r24} rpm` },
      { v: 1800, cls: 'm1800', title: '倒車加油 1800 rpm' },
    ]);
    $('gHint').innerHTML = `<i class="m18"></i>18 節≈${r18}<i class="m24"></i>加速≈${r24}<i class="m1800"></i>倒車 1800`;
  }

  /** 方向盤與單桿每幀更新（跟手），其他數字約 12 Hz */
  function updateControls(w) {
    tachFor(w.boat);
    const vg = w.moored ? [0, 0] : groundVelocity(w.vessel, w.last.current);
    spd.set(Math.hypot(vg[0], vg[1]) / KN);
    rpm.set(w.engine.rpm);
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
    const cmd = leverCommand(w.controls.lever, boat);
    el.leverRpm.textContent = cmd.gear === 'N' ? 'N' : `${cmd.gear} ${Math.round(cmd.rpmTarget / 50) * 50}`;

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
