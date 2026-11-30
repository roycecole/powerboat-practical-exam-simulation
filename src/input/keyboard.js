// 鍵盤操作（規格書 6.2）。按住 A/D 持續轉舵、放開停在原位；W/S 單桿一格。

import { stepLever } from './controls.js';

/**
 * @param {() => object} getWorld
 * @param {object} actions  { togglePause, cycleOrient, toggleFollow, zoom, reset, horn, say, pole, toggleCard, takeOver, onDrive }
 */
export function attachKeyboard(getWorld, actions) {
  const held = { left: false, right: false };
  const sync = () => { const w = getWorld(); if (w) w.controls.wheelInput = (held.right ? 1 : 0) - (held.left ? 1 : 0); };
  const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);

  window.addEventListener('keydown', (e) => {
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const w = getWorld(); if (!w) return;
    const k = e.key.toLowerCase();
    if (['a', 'd', 'arrowleft', 'arrowright', 'c', 'w', 's', 'arrowup', 'arrowdown', ' '].includes(k)) actions.onDrive?.();
    let used = true;
    switch (k) {
      case 'a': case 'arrowleft': held.left = true; sync(); break;
      case 'd': case 'arrowright': held.right = true; sync(); break;
      case 'c': w.controls.centering = true; break;
      case 'w': case 'arrowup': if (!e.repeat) stepLever(w.controls, 1, w.boat); break;
      case 's': case 'arrowdown': if (!e.repeat) stepLever(w.controls, -1, w.boat); break;
      case ' ': w.controls.lever = 0; break;
      case 'h': if (!e.repeat) actions.horn(); break;
      case 't': if (!e.repeat) actions.say?.(); break;
      case 'g': if (!e.repeat) actions.pole?.(); break;
      case 'k': actions.toggleCard?.(); break;
      case 'b': actions.toggleSide?.(); break;
      case 'i': actions.toggleHud?.(); break;
      case 'r': if (!e.repeat) actions.retry?.(); break;
      case 'j': actions.takeOver?.(); break;
      case 'p': actions.togglePause(); break;
      case 'o': actions.cycleOrient(); break;
      case 'v': actions.cycleView?.(); break;
      case 'm': actions.toggleMap?.(); break;
      case 'f': actions.toggleFollow(); break;
      case '+': case '=': actions.zoom(1.25); break;
      case '-': case '_': actions.zoom(0.8); break;
      case 'backspace': actions.reset(); break;
      default: used = false;
    }
    if (used) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'a' || k === 'arrowleft') { held.left = false; sync(); }
    if (k === 'd' || k === 'arrowright') { held.right = false; sync(); }
  });
  window.addEventListener('blur', () => { held.left = held.right = false; sync(); });
}
