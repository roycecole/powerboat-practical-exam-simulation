import { readFileSync } from 'node:fs';
import { createWorld } from '../src/physics/world.js';

const root = new URL('../', import.meta.url);
export const boats = JSON.parse(readFileSync(new URL('data/boats.json', root), 'utf8'));
export const course = JSON.parse(readFileSync(new URL('data/course.json', root), 'utf8'));

/** 無風無流、開闊水域（遠離碼頭）的測試世界 */
export function openWater(boatKey = 'strategy', env = {}) {
  return createWorld({
    boats, course, boatKey,
    env: { windKn: 0, currentKn: 0, gustPct: 0, ...env },
    startPose: { x: 0, y: 80, h: 90 },
  });
}
