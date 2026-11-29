// 模擬世界：把船、引擎、操控、環境、碰撞串在一起，以固定步長推進。

import { createEngine, updateEngine } from './engine.js';
import { createVessel, forces, integrate, rudderFromWheel, prepareBoat } from './vessel.js';
import { resolveCollisions } from './collision.js';
import { createEnvironment, updateEnvironment, windVector, currentAt } from './environment.js';
import { createControls, leverCommand, updateControls } from '../input/controls.js';
import { buildRoute } from '../course/route.js';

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
  w.events.push({ type: 'reset' });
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
