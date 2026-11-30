import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boats, course, openWater } from './helpers.js';
import { buildRoute } from '../src/course/route.js';
import { createWorld, run, drainEvents } from '../src/physics/world.js';
import { leverFor } from '../src/input/controls.js';
import { sv } from '../src/util/math.js';

const side = (p, b) => { const s = sv(p.h); return (b[0] - p.x) * s[0] + (b[1] - p.y) * s[1]; };

for (const tide of ['flood', 'ebb']) {
  test(`${tide}：S 型第 1 顆從碼頭側通過（漲潮右靠時球在左舷）`, () => {
    const r = buildRoute(tide, boats.strategy, course);
    const poses = r.items[3].segs[0].poses;
    const sides = r.obj.buoys.map((b) => {
      let best = poses[0], bd = Infinity;
      for (const p of poses) { const d = Math.hypot(p.x - b.p[0], p.y - b.p[1]); if (d < bd) { bd = d; best = p; } }
      return side(best, b.p) > 0 ? '右' : '左';
    });
    assert.deepEqual(sides, tide === 'flood' ? ['左', '右', '左'] : ['右', '左', '右']);
  });

  test(`${tide}：人員收救停船時搜救球在右舷船尾`, () => {
    const r = buildRoute(tide, boats.s168, course);
    assert.ok(side(r.items[7].done, r.obj.M) > 2);
  });

  test(`${tide}：十個科目路線首尾相接`, () => {
    const r = buildRoute(tide, boats.strategy, course);
    for (let i = 1; i < r.items.length; i++) {
      const a = r.items[i - 1].segs.at(-1).poses.at(-1), b = r.items[i].segs[0].poses[0];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.5, `gap ${i - 1}→${i}`);
    }
  });
}

test('預設為右靠・漲潮：泊位船頭朝 +x（下游），碼頭在右舷', () => {
  assert.equal(course.defaultTide, 'flood');
  const r = buildRoute('flood', boats.strategy, course);
  assert.equal(Math.round(r.obj.berth.h), 90);
  assert.ok(side(r.obj.berth, [r.obj.berth.x, 0]) > 0, '碼頭在右舷');
});

test('碰撞：以 2 m/s 正面撞碼頭會回報碰撞並停在碼頭外', () => {
  const w = createWorld({ boats, course, env: { windKn: 0, currentKn: 0 }, startPose: { x: -20, y: 7, h: 180 } }); // 沒有停泊船的那一段碼頭（空檔減速快，起點靠近一點）
  w.vessel.u = 2;
  run(w, 8);
  const ev = drainEvents(w).filter((e) => e.type === 'collision');
  assert.ok(ev.length > 0 && ev[0].target === 'dock' && ev[0].speed > 1.2, JSON.stringify(ev[0]));
  assert.ok(w.vessel.y > w.boat.L / 2 - 0.3, `y ${w.vessel.y}`);
});

test('碰撞：撞到 S 型浮球會回報', () => {
  const w = openWater('strategy');
  const b = w.route.obj.buoys[1].p;
  w.vessel.x = b[0] - 12; w.vessel.y = b[1]; w.vessel.h = 90;
  w.controls.lever = leverFor('D', 1500, w.boat);
  run(w, 20);
  assert.ok(drainEvents(w).some((e) => e.type === 'collision' && e.target === 'buoy'));
});

for (const tide of ['flood', 'ebb']) {
  test(`${tide}：泊位在 S 型第 1 顆球後方，直線倒車往遠離 S 型的方向退`, () => {
    const r = buildRoute(tide, boats.strategy, course), o = r.obj;
    const S = r.items[3].segs[0].poses;
    const dir = Math.sign(S.at(-1).x - S[0].x);         // S 型前進方向（x 的正負）
    const b1 = o.buoys[0].p[0];
    const behind = (o.berth.x - b1) * dir;                // 負值＝在第 1 顆球後方
    assert.ok(behind < 0 && behind > -15, `泊位相對第 1 顆球 ${behind.toFixed(1)} m`);
    assert.ok((o.back[0] - o.E1[0]) * dir < -15, '直線倒車往 S 型的反方向退');
    assert.ok(Math.abs(o.back[1] - o.E1[1]) < 0.01, '直線倒車是一直線（後退點和起點同一條線）');
    assert.ok(Math.hypot(S[0].x - o.back[0], S[0].y - o.back[1]) < 0.01, 'S 型從後退點出發');
    assert.ok(S[12].y > o.back[1] + 2, 'S 型一開始先往外側（離開碼頭）出去');
  });
}
