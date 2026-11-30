// 操作回饋（規格書 6.4）：震動、碰撞紅框、提示字。聲音在 M2 加入。
// iPhone 的瀏覽器不支援 navigator.vibrate，呼叫會被安全忽略。

const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

export function createFeedback({ toasts, hitFrame }) {
  const state = { vibrate: true, quiet: false, opToasts: false }; // quiet：自動示範時不震動；opToasts：換檔、滿舵提示框（預設關，避免干擾第一人稱畫面）
  // 使用者還沒觸碰過畫面時瀏覽器會擋震動，先不呼叫
  const activated = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  const buzz = (pattern) => { if (state.vibrate && !state.quiet && canVibrate && activated()) { try { navigator.vibrate(pattern); } catch { /* 不支援時忽略 */ } } };
  const toast = (text, cls = '') => {
    const el = document.createElement('div');
    el.className = 'toast ' + cls;
    el.textContent = text;
    toasts.appendChild(el);
    setTimeout(() => el.remove(), 1700);
    while (toasts.children.length > 3) toasts.firstChild.remove();
  };
  const flash = (strength) => {
    hitFrame.style.setProperty('--hit', String(Math.min(0.35, 0.12 + strength * 0.2)));
    hitFrame.classList.remove('on'); void hitFrame.offsetWidth; hitFrame.classList.add('on');
  };

  function handle(ev) {
    switch (ev.type) {
      case 'gear':
        if (ev.gear === 'N') { buzz(25); } else { buzz(80); if (state.opToasts) toast(ev.gear === 'D' ? 'D 檔' : 'R 檔', 'ok'); }
        break;
      case 'harshShift': {
        const s = ev.severity;
        buzz([40, 20, 40, 20, Math.round(100 + 120 * s)]);
        toast(ev.reason === 'rpm' ? '換檔過快（轉速太高）' : '換檔過快（空檔沒停頓）', 'warn');
        break;
      }
      case 'fullLock': buzz(150); if (state.opToasts) toast(ev.side === 'R' ? '右滿舵' : '左滿舵'); break;
      case 'center': buzz(20); break;
      case 'collision': {
        const sp = ev.speed;
        buzz(sp > 0.6 ? [200, 60, 200] : 100);
        flash(sp);
        const what = ev.target === 'dock' ? '碼頭' : ev.target === 'mob' ? '搜救球' : '浮球';
        toast(`碰撞${what} ${sp.toFixed(1)} m/s`, 'danger');
        break;
      }
      case 'unmoor': if (state.opToasts) toast('進檔，船開始動', 'ok'); break;
      case 'line': toast(ev.which === 'bow' ? '前纜已收' : '後纜已收', 'ok'); break;
      default: break;
    }
  }
  return { state, handle, toast, canVibrate };
}
