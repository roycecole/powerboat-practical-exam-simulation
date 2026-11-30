// 2D 空拍圖（Canvas 2D）。
// 方位：'north' 北朝上（同 Google 地圖）、'heading' 船頭朝上、'diagram' 動線示意圖（碼頭在下）。

import { D2R, KN, fv, sv } from '../util/math.js';
import { hullPoints, groundVelocity } from '../physics/vessel.js';

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const DIRS = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
export const compassName = (deg) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function createMap(canvas) {
  const view = { center: [0, 20], scale: 4, orient: 'north', follow: true, showRoute: true, dragging: null };
  const colors = {};
  const loadColors = () => {
    for (const k of ['water', 'land', 'land-line', 'grid', 'grid-major', 'dock', 'pile', 'route', 'accent', 'buoy', 'mob', 'ink', 'muted', 'boat', 'trail', 'current', 'wind', 'panel', 'ok', 'danger']) colors[k] = css('--' + k);
    colors.route = css('--map-route') || colors.route; // 空拍圖理想路線：紫色（海圖慣例）
  };
  loadColors();

  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  // 互動：滾輪縮放、拖曳平移、雙擊回到跟隨
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.scale = Math.min(40, Math.max(0.6, view.scale * Math.pow(1.0015, -e.deltaY))); }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => { canvas.focus(); view.dragging = { x: e.clientX, y: e.clientY, c: [...view.center] }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!view.dragging) return;
    const dx = e.clientX - view.dragging.x, dy = e.clientY - view.dragging.y;
    if (Math.hypot(dx, dy) < 4) return;
    view.follow = false;
    const phi = view.phiLast ?? 0, U = fv(phi), R = sv(phi);
    view.center = [view.dragging.c[0] - (dx * R[0] - dy * U[0]) / view.scale, view.dragging.c[1] - (dx * R[1] - dy * U[1]) / view.scale];
    view.onFollowChange?.(false);
  });
  canvas.addEventListener('pointerup', () => { view.dragging = null; });
  canvas.addEventListener('dblclick', () => { view.follow = true; view.onFollowChange?.(true); });

  function render(world, trail) {
    const { vessel: s, route, boat, env } = world;
    const obj = route.obj;
    if (view.follow) view.center = [s.x, s.y];
    const plusY = env.site.plusYBearing;
    const phi = view.orient === 'north' ? -plusY : view.orient === 'heading' ? s.h : 0;
    view.phiLast = phi;
    const U = fv(phi), R = sv(phi), k = view.scale;
    const cx = W / 2, cy = H / 2;
    const T = (x, y) => { const dx = x - view.center[0], dy = y - view.center[1]; return [cx + (dx * R[0] + dy * R[1]) * k, cy - (dx * U[0] + dy * U[1]) * k]; };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = colors.water; ctx.fillRect(0, 0, W, H);

    const poly = (pts, fill, stroke, lw = 1) => {
      ctx.beginPath(); pts.forEach((p, i) => { const q = T(p[0], p[1]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
    };
    const line = (pts, color, lw, dash) => {
      // 跳過無效點（NaN），不要讓整條線畫不出來
      ctx.beginPath(); let pen = false;
      for (const p of pts) { const q = T(p[0], p[1]); if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) { pen = false; continue; } pen ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); pen = true; }
      ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]);
    };

    // 格線（10 m）
    if (k > 1.6) {
      const X0 = -400, X1 = 400;
      for (let x = X0; x <= X1; x += 10) line([[x, obj.bankNearY], [x, obj.bankFarY]], x % 50 === 0 ? colors['grid-major'] : colors.grid, 1);
      for (let y = 0; y <= obj.bankFarY; y += 10) line([[X0, y], [X1, y]], y % 50 === 0 ? colors['grid-major'] : colors.grid, 1);
    }
    // 兩岸
    poly([[-2000, -2000], [2000, -2000], [2000, obj.bankNearY], [-2000, obj.bankNearY]], colors.land, colors['land-line'], 1.5);
    poly([[-2000, obj.bankFarY], [2000, obj.bankFarY], [2000, 2000], [-2000, 2000]], colors.land, colors['land-line'], 1.5);
    // 碼頭、導樁、繫纜樁、目標桿子
    poly([[obj.dock.x0, -obj.dock.width], [obj.dock.x1, -obj.dock.width], [obj.dock.x1, 0], [obj.dock.x0, 0]], colors.dock);
    const dot = (x, y, r, fill, stroke, lw = 1) => { const q = T(x, y); ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); } };
    for (let x = obj.dock.x0 + 2; x <= obj.dock.x1; x += 6) dot(x, -0.5, Math.max(1, 0.35 * k), colors.accent);
    // 碼頭黃色參考柱（對準的那根畫大一點）＋ 45° 進岸對準線；引橋
    if (obj.gangwayX != null) poly([[obj.gangwayX - 0.9, obj.bankNearY], [obj.gangwayX + 0.9, obj.bankNearY], [obj.gangwayX + 0.9, -obj.dock.width], [obj.gangwayX - 0.9, -obj.dock.width]], colors.panel, colors.muted, 1);
    for (const p of obj.refPosts || []) { const r = p === obj.aimPost || (p[0] === obj.aimPost?.[0]) ? 1.1 : 0.6; poly([[p[0] - r, p[1] - r], [p[0] + r, p[1] - r], [p[0] + r, p[1] + r], [p[0] - r, p[1] + r]], colors.pile); }
    if (obj.aimPost && view.showRoute) {
      const a = T(obj.lS[0], obj.lS[1]), b = T(obj.aimPost[0], obj.aimPost[1]);
      ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = colors.pile; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.restore();
    }

    // 水流箭頭
    const cur = world.last.current;
    const cMag = Math.hypot(cur[0], cur[1]);
    if (cMag > 0.01) {
      const ux = cur[0] / cMag, uy = cur[1] / cMag, al = 5;
      for (let x = -400; x <= 400; x += 30) for (let y = 15; y < obj.bankFarY; y += 30) {
        const q = T(x, y); if (q[0] < -20 || q[0] > W + 20 || q[1] < -20 || q[1] > H + 20) continue;
        const a = [x - ux * al, y - uy * al], b = [x + ux * al, y + uy * al];
        line([a, b], colors.current, 1.5);
        const h1 = [b[0] - ux * 2.5 + uy * 1.5, b[1] - uy * 2.5 - ux * 1.5], h2 = [b[0] - ux * 2.5 - uy * 1.5, b[1] - uy * 2.5 + ux * 1.5];
        line([h1, b, h2], colors.current, 1.5);
      }
    }

    // 理想路線
    if (view.showRoute) {
      ctx.globalAlpha = 0.55;
      for (const it of route.items) for (const sg of it.segs) {
        if (sg.mode === 'hold') continue;
        line(sg.poses.map((p) => [p.x, p.y]), colors.route, 2, sg.mode === 'rev' ? [7, 6] : null);
      }
      ctx.globalAlpha = 1;
      if (obj.waitP) { const q = T(obj.waitP[0], obj.waitP[1]); ctx.beginPath(); ctx.arc(q[0], q[1], 7 * k, 0, Math.PI * 2); ctx.setLineDash([5, 4]); ctx.strokeStyle = colors.route; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); }
      const b = T(obj.back[0], obj.back[1]); ctx.strokeStyle = colors.ink; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(b[0] - 5, b[1] - 5); ctx.lineTo(b[0] + 5, b[1] + 5); ctx.moveTo(b[0] - 5, b[1] + 5); ctx.lineTo(b[0] + 5, b[1] - 5); ctx.stroke();
    }

    // 浮球、搜救球
    for (const bu of obj.buoys) dot(bu.p[0], bu.p[1], Math.max(3.5, bu.r * k), bu.red ? colors.buoy : colors.panel, colors.buoy, 1.5);
    dot(obj.M[0], obj.M[1], Math.max(4, obj.mobR * k), colors.mob, colors.ink, 1);

    // 航跡
    if (trail.length > 1) line(trail, colors.trail, 1.5);

    // 本船
    const pts = hullPoints(boat);
    const bp = T(s.x, s.y);
    ctx.save();
    ctx.translate(bp[0], bp[1]);
    ctx.rotate((s.h - phi) * D2R);
    ctx.beginPath();
    pts.forEach((p, i) => { const x = p[1] * k, y = -p[0] * k; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.fillStyle = colors.boat; ctx.fill(); ctx.strokeStyle = colors.ink; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = colors.ink; ctx.globalAlpha = 0.45;
    ctx.fillRect(-boat.B * 0.32 * k, -boat.L * 0.14 * k, boat.B * 0.64 * k, boat.L * 0.3 * k);
    ctx.globalAlpha = 1;
    // 舷外機（方向盤右轉時機腳往左舷擺）
    const d = world.last.rudder, sx = 0, sy = boat.L / 2 * k, lu = Math.max(6, 0.9 * k);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - Math.sin(d) * lu, sy + Math.cos(d) * lu);
    ctx.strokeStyle = colors.route; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
    ctx.restore();

    // 5 秒後位置預測（對地速度向量）
    const vg = groundVelocity(s, world.last.current);
    if (!world.moored && Math.hypot(vg[0], vg[1]) > 0.15) {
      line([[s.x, s.y], [s.x + vg[0] * 5, s.y + vg[1] * 5]], colors.accent, 2, [4, 3]);
      dot(s.x + vg[0] * 5, s.y + vg[1] * 5, 3, colors.accent);
    }

    // 指北、風、水流、上下游
    drawCompass(phi, world, plusY);
    // 比例尺
    const meters = pickScale(120 / k), px = meters * k;
    ctx.fillStyle = colors.ink; ctx.strokeStyle = colors.ink; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(W - 84 - px, H - 18); ctx.lineTo(W - 84, H - 18); ctx.moveTo(W - 84 - px, H - 22); ctx.lineTo(W - 84 - px, H - 14); ctx.moveTo(W - 84, H - 22); ctx.lineTo(W - 84, H - 14); ctx.stroke();
    ctx.font = '12px ' + css('--font-mono'); ctx.textAlign = 'center'; ctx.fillText(meters + ' m', W - 84 - px / 2, H - 26);
  }

  function pickScale(m) { for (const v of [1, 2, 5, 10, 20, 50, 100, 200, 500]) if (v >= m) return v; return 1000; }

  function drawCompass(phi, world, plusY) {
    const r = Math.max(22, Math.min(44, Math.min(W, H) * 0.2)), x = W - r - 16, y = r + 14;
    ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.strokeStyle = colors.ink; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 螢幕上的角度：場地航向 h 在螢幕上相對向上的角度＝h − phi
    const arrow = (hCourse, len, color, w, label) => {
      const a = (hCourse - phi) * D2R, dx = Math.sin(a), dy = -Math.cos(a);
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x - dx * len, y - dy * len); ctx.lineTo(x + dx * len, y + dy * len); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + dx * len, y + dy * len); ctx.lineTo(x + dx * (len - 8) - dy * 5, y + dy * (len - 8) + dx * 5); ctx.lineTo(x + dx * (len - 8) + dy * 5, y + dy * (len - 8) - dx * 5); ctx.closePath(); ctx.fill();
      if (label) { ctx.font = '600 12px ' + css('--font-body'); ctx.textAlign = 'center'; ctx.fillText(label, x + dx * (len + 10), y + dy * (len + 10) + 4); }
    };
    // 北
    const na = (-plusY - phi) * D2R;
    ctx.fillStyle = colors.ink; ctx.font = '700 12px ' + css('--font-body'); ctx.textAlign = 'center';
    ctx.fillText('北', x + Math.sin(na) * (r - 9), y - Math.cos(na) * (r - 9) + 4);
    const w = world.last.wind, ws = Math.hypot(w[0], w[1]);
    if (ws > 0.2) arrow(Math.atan2(w[0], w[1]) / D2R, 26, colors.wind, 3);
    const c = world.last.current;
    if (Math.hypot(c[0], c[1]) > 0.01) arrow(Math.atan2(c[0], c[1]) / D2R, 16, colors.current, 2);
    // 下游方向（場地 +x）
    const da = (90 - phi) * D2R;
    ctx.fillStyle = colors.muted; ctx.font = '11px ' + css('--font-body');
    ctx.fillText('下游', x + Math.sin(da) * (r + 16), y - Math.cos(da) * (r + 16) + 4);
    ctx.fillStyle = colors.ink; ctx.font = '11px ' + css('--font-mono');
    ctx.fillText(`風 ${(ws / KN).toFixed(0)} kn`, x, y + r + 16);
  }

  return { view, render, resize, loadColors };
}
