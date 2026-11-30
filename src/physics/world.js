// 模擬世界：把船、引擎、操控、環境、碰撞串在一起，以固定步長推進。

import { createEngine, updateEngine } from './engine.js';
import { createVessel, forces, integrate, rudderFromWheel, prepareBoat } from './vessel.js';
import { resolveCollisions } from './collision.js';
import { createEnvironment, updateEnvironment, windVector, currentAt } from './environment.js';
import { createControls, leverCommand, updateControls } from '../input/controls.js';
import { buildRoute } from '../course/route.js';
import { fv, sv } from '../util/math.js';

export const DT = 1 / 120;

/**
 * @param {{boats:object, course:object, boatKey?:string, env?:object, startItem?:number}} opts
 */
export function createWorld({ boats, course, boatKey = 'strategy', env = {}, startPose = null }) {
  const boat = prepareBoat(boats[boatKey]);
  const environment = createEnvironment({ tide: course.defaultTide, ...env }, course.site);
  const route = buildRoute(environment.tide, boats[boatKey], course);
  const pose = startPose ?? route.obj.berth;
  return {
    boats, course, boatKey, boat, env: environment, route,
    vessel: createVessel(pose),
    engine: createEngine(boat),
    controls: createControls(),
    time: 0,
    moored: !startPose,   // 在泊位開始時先繫纜，掛檔後才解纜
    events: [],
    last: { thrust: 0, wind: [0, 0], current: [0, 0], rudder: 0 },
    lines: [],            // 繫纜（前纜、後纜），見 attachLines
  };
}

/** 換船或換潮汐後重建路線並回到指定姿態 */
export function resetWorld(w, { boatKey = w.boatKey, tide = w.env.tide, pose = null } = {}) {
  w.boatKey = boatKey;
  w.boat = prepareBoat(w.boats[boatKey]);
  w.env.tide = tide;
  w.route = buildRoute(tide, w.boats[boatKey], w.course);
  w.vessel = createVessel(pose ?? w.route.obj.berth);
  w.engine = createEngine(w.boat);
  w.moored = !pose || (Math.hypot(w.vessel.x - w.route.obj.berth.x, w.vessel.y - w.route.obj.berth.y) < 0.5);
  const keep = w.controls;
  w.controls = createControls();
  w.controls.wheelInput = keep.wheelInput;
  w.lines = [];
  w.events.push({ type: 'reset' });
}

// ---------- 繫纜 ----------
// 在泊位時綁前纜、後纜：纜樁在船頭／船尾靠碼頭那一側的舷緣；前纜的碼頭繫纜樁在船頭纜樁後方 1.5 m，後纜在船尾後方 2 m。
// 纜繩只會拉不會推：超過長度才有張力（彈簧＋阻尼）。喊「後纜收」「前纜收」就解開。
const ROPE_K = 9000, ROPE_C = 4500; // N/m、N·s/m（每噸船重）

export function attachLines(w) {
  const s = w.vessel, b = w.boat, f = fv(s.h), st = sv(s.h);
  const side = Math.sign(st[1] * -1 || 1);   // 碼頭在 y<0：右舷朝碼頭時 sv 的 y 為負
  const yb = side * (b.B / 2 - 0.12);
  const mk = (which, xb, lead) => {
    const P = [s.x + f[0] * xb + st[0] * yb, s.y + f[1] * xb + st[1] * yb];
    const d = w.route.obj.dock;
    const A = [Math.min(d.x1 - 0.4, Math.max(d.x0 + 0.4, P[0] + f[0] * lead)), -0.4]; // 浮動碼頭上的繫纜樁（不超出碼頭）
    return { which, xb, yb, A, len: Math.hypot(P[0] - A[0], P[1] - A[1]) + 0.2, attached: true, tension: 0 };
  };
  // 前纜往後帶到碼頭（進檔往前頂時纜繩拉緊、船頭被留住），後纜往後帶
  w.lines = [mk('bow', b.L / 2 - 0.6, -1.5), mk('stern', -b.L / 2 + 0.4, -2.0)];
}

export function releaseLine(w, which) {
  const l = w.lines.find((x) => x.which === which && x.attached);
  if (!l) return false;
  l.attached = false;
  w.events.push({ type: 'line', which, released: true });
  return true;
}

/** 纜繩對船的力（本體座標 X、Y、N） */
function lineForces(w, current) {
  const s = w.vessel, f = fv(s.h), st = sv(s.h), m = w.boat.mass / 1000;
  let X = 0, Y = 0, N = 0;
  for (const l of w.lines) {
    l.tension = 0;
    if (!l.attached) continue;
    const P = [s.x + f[0] * l.xb + st[0] * l.yb, s.y + f[1] * l.xb + st[1] * l.yb];
    const d = [P[0] - l.A[0], P[1] - l.A[1]], dist = Math.hypot(d[0], d[1]);
    if (dist <= l.len) continue;
    const n = [d[0] / dist, d[1] / dist];
    // 纜樁點的對地速度
    const vb = [s.u - s.r * l.yb, s.v + s.r * l.xb];
    const vg = [f[0] * vb[0] + st[0] * vb[1] + current[0], f[1] * vb[0] + st[1] * vb[1] + current[1]];
    const vr = vg[0] * n[0] + vg[1] * n[1];
    const T = Math.max(0, m * (ROPE_K * (dist - l.len) + ROPE_C * vr));
    l.tension = T;
    const Fw = [-n[0] * T, -n[1] * T];
    const Xb = Fw[0] * f[0] + Fw[1] * f[1], Yb = Fw[0] * st[0] + Fw[1] * st[1];
    X += Xb; Y += Yb; N += l.xb * Yb - l.yb * Xb;
  }
  return { X, Y, N };
}


export function step(w, dt = DT) {
  const { boat, vessel: s } = w;
  updateEnvironment(w.env, dt);
  updateControls(w.controls, dt, boat, w.events);
  updateEngine(w.engine, leverCommand(w.controls.lever, boat), dt, boat, w.events);
  const wind = windVector(w.env);
  const current = currentAt(w.env, s.x, s.y);
  const rudder = rudderFromWheel(boat, w.controls.wheel);
  if (w.moored && w.engine.gear !== 'N') { w.moored = false; w.events.push({ type: 'unmoor' }); }
  const F = forces(boat, s, w.engine, rudder, wind, current);
  if (w.lines.length && !w.moored) { const Lf = lineForces(w, current); F.X += Lf.X; F.Y += Lf.Y; F.N += Lf.N; }
  if (w.moored) {
    s.u = 0; s.v = 0; s.r = 0;
  } else {
    integrate(boat, s, F, dt, current);
    resolveCollisions(boat, s, w.route.obj, current, w.events);
  }
  w.time += dt;
  w.last = { thrust: F.thrust, wind, current, rudder };
}

/** 推進 seconds 秒（測試與加速播放用） */
export function run(w, seconds, dt = DT) {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) step(w, dt);
}

/** 取出並清空事件 */
export function drainEvents(w) {
  const e = w.events;
  w.events = [];
  return e;
}
