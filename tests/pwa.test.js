// PWA、即時風況、方向盤對應。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { parseWind, windUrl } from '../src/net/liveWind.js';
import { mapGamepad, GP_DEFAULT } from '../src/input/gamepad.js';

const root = new URL('../', import.meta.url);
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((f) => { const p = dir + f; return statSync(new URL(p, root)).isDirectory() ? walk(p + '/') : [p]; });

test('Service Worker 的離線清單包含所有程式與資料，而且檔案都存在', () => {
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  const listed = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]);
  const need = [...walk('src/').filter((f) => /\.(js|css)$/.test(f)), ...walk('data/')];
  for (const f of need) assert.ok(listed.includes(f), `sw.js 少了 ${f}`);
  for (const f of listed) if (f !== './') assert.ok(existsSync(new URL(f, root)), `sw.js 列了不存在的 ${f}`);
});

test('manifest 圖示存在', () => {
  const m = JSON.parse(readFileSync(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(m.start_url, './');
  for (const ic of m.icons) assert.ok(existsSync(new URL(ic.src, root)), ic.src);
});

test('即時風況：解析 Open-Meteo 回應', () => {
  const w = parseWind({ current: { time: '2026-11-30T14:00', wind_speed_10m: 10.4, wind_direction_10m: 365, wind_gusts_10m: 15.6 } });
  assert.equal(w.windKn, 10.4);
  assert.equal(w.windFromDeg, 5);
  assert.equal(w.gustPct, 50);
  assert.throws(() => parseWind({}));
  assert.match(windUrl(25.075395, 121.556556), /latitude=25\.075395.*wind_unit=kn|wind_speed_unit=kn/);
});

test('方向盤：比例模式打到底＝滿舵 3 圈；1：1 模式 900° 方向盤轉 90° 是 0.25 圈', () => {
  const cfg = { ...GP_DEFAULT, deadzone: 0 };
  assert.equal(mapGamepad([1], cfg).wheel, 3);
  assert.equal(mapGamepad([-0.5], cfg).wheel, -1.5);
  const one = { ...cfg, steerMode: 'one', steerRange: 900 };
  assert.ok(Math.abs(mapGamepad([90 / 450], one).wheel - 0.25) < 1e-9);
  assert.equal(mapGamepad([1], one).wheel, 1.25); // 900° 方向盤 1：1 只到 1.25 圈
  assert.equal(mapGamepad([1], { ...one, steerRange: 3000 }).wheel, 3); // 超過 3 圈停在滿舵
  assert.equal(mapGamepad([0.01], { ...GP_DEFAULT }).wheel, 0); // 死區
});

test('方向盤：踏板 油門→前進、煞車→倒車，沒踩＝空檔', () => {
  const cfg = { ...GP_DEFAULT, leverMode: 'pedals' };
  const ax = (gas, brk) => { const a = [0, 0, -1, 0, 0, -1]; a[2] = gas; a[5] = brk; return a; };
  assert.equal(mapGamepad(ax(-1, -1), cfg).lever, 0);
  assert.ok(mapGamepad(ax(1, -1), cfg).lever > 0.9);
  assert.ok(mapGamepad(ax(-1, 0), cfg).lever < -0.1);
});
