// 本船 3D 模型：船殼（空心，看得到座艙地板）、前甲板、駕駛艙、儀表、方向盤、單桿、轉速表、舷外機。
// 本體座標（Three.js）：+X 右舷、+Y 上、−Z 船頭。原點在船中央水線。
// 依現場照片：兩船都是右舷駕駛、側裝單桿在方向盤右側。
//   戰略：白色內裝、頂棚無線電＋捲線麥克風、木紋面板上的魚探螢幕、左舷艙門、硬頂延伸到船尾。
//   168 ：白色駕駛台、Raymarine 螢幕、黑色側裝單桿、右舷木框門與側窗、後甲板深藍遮陽篷。
// 避免破圖：所有面不重疊（不同零件之間至少留 5 mm）、同平面不疊放，搭配對數深度緩衝。

import * as THREE from 'three';
import { rpmForSpeed } from '../physics/speed.js';

const M = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.02, ...extra });

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}
function cyl(rt, rb, h, mat, x, y, z, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  return m;
}
const tube = (pts, r, mat, seg = 24) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, 8), mat);
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

/** 平面輪廓：船頭圓弧（半寬 ∝ √t），船尾方 */
function hullOutline(L, B, inset = 0) {
  const Lb = B * 1.15, pts = [];
  const hw = (z) => {
    const t = (z + L / 2) / Lb;
    return t >= 1 ? B / 2 : (B / 2) * Math.sqrt(Math.max(0, t));
  };
  const N = 14;
  // 右舷：船尾 → 船頭
  pts.push([B / 2 - inset, L / 2 - inset]);
  pts.push([B / 2 - inset, -L / 2 + Lb]);
  for (let i = N - 1; i >= 1; i--) { const z = -L / 2 + Lb * (i / N) ** 1.6; pts.push([Math.max(0.02, hw(z) - inset), z + inset * 0.6]); }
  pts.push([0, -L / 2 + inset * 1.8]);
  // 左舷：船頭 → 船尾
  for (let i = pts.length - 2; i >= 0; i--) pts.push([-pts[i][0], pts[i][1]]);
  return pts;
}
// Shape 的 (x, y) 對應本體 (x, −z)，擠出後轉成直立
const toShape = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z))); s.closePath(); return s; };
const toPath = (pts) => { const p = new THREE.Path(); pts.slice().reverse().forEach(([x, z], i) => (i ? p.lineTo(x, -z) : p.moveTo(x, -z))); p.closePath(); return p; };
function band(outer, inner, y0, y1, mat) {
  const s = toShape(outer);
  if (inner) s.holes.push(toPath(inner));
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 }), mat);
  m.rotation.x = -Math.PI / 2; m.position.y = y0;
  return m;
}
function flat(pts, y, mat) {
  const m = new THREE.Mesh(new THREE.ShapeGeometry(toShape(pts)), mat);
  m.rotation.x = -Math.PI / 2; m.position.y = y;
  return m;
}

/**
 * 儀表板指針錶（Canvas 貼圖）。max＝滿刻度、n＝大刻度格數、marks＝[{v, color}] 目標刻度、unit＝錶面下方文字
 */
function makeGaugeTexture({ max, n, label = (i) => String(i), marks = [], unit = '' }) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const a0 = Math.PI * 0.75, span = Math.PI * 1.5;
  const ang = (v) => a0 + span * Math.min(Math.max(v, 0), max) / max;
  const draw = (v) => {
    const g = c.getContext('2d'), k = 2;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = '#0c0f12'; g.beginPath(); g.arc(64, 64, 63, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#c9ced2'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 59, 0, Math.PI * 2); g.stroke();
    for (const m of marks) {
      const a = ang(m.v);
      g.strokeStyle = m.color; g.lineWidth = 5;
      g.beginPath(); g.moveTo(64 + Math.cos(a) * 47, 64 + Math.sin(a) * 47); g.lineTo(64 + Math.cos(a) * 58, 64 + Math.sin(a) * 58); g.stroke();
    }
    g.lineWidth = 2; g.font = 'bold 12px sans-serif'; g.textAlign = 'center';
    for (let i = 0; i <= n; i++) {
      const a = a0 + span * i / n;
      g.strokeStyle = '#eee';
      g.beginPath(); g.moveTo(64 + Math.cos(a) * 45, 64 + Math.sin(a) * 45); g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56); g.stroke();
      g.fillStyle = '#eee'; g.fillText(label(i), 64 + Math.cos(a) * 35, 68 + Math.sin(a) * 35);
    }
    const a = ang(v);
    g.strokeStyle = '#ff5a3c'; g.lineWidth = 4; g.lineCap = 'round';
    g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(a) * 50, 64 + Math.sin(a) * 50); g.stroke();
    g.fillStyle = '#555'; g.beginPath(); g.arc(64, 64, 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#aaa'; g.font = '10px sans-serif'; g.fillText(unit, 64, 100);
    tex.needsUpdate = true;
  };
  draw(0);
  return { tex, draw };
}

function screenTexture(kind) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 96;
  const g = c.getContext('2d');
  // 魚探／海圖機的畫面：深藍底、等深線、文字
  const grd = g.createLinearGradient(0, 0, 0, 96);
  grd.addColorStop(0, kind === 'chart' ? '#1b4f7a' : '#0d2c4d'); grd.addColorStop(1, kind === 'chart' ? '#2d7fb0' : '#174a73');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 96);
  g.strokeStyle = kind === 'chart' ? '#e9d98b' : '#e86a3a'; g.lineWidth = 2;
  g.beginPath(); for (let x = 0; x <= 128; x += 4) g.lineTo(x, 62 + 10 * Math.sin(x / 13) + 4 * Math.sin(x / 5)); g.stroke();
  g.fillStyle = '#fff'; g.font = 'bold 12px sans-serif'; g.fillText(kind === 'chart' ? '4.8 m' : '3.2 m', 6, 16);
  g.font = '9px sans-serif'; g.fillText(kind === 'chart' ? 'Raymarine' : 'HONDEX', 6, 90);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 貼紙：PENN 紅色橢圓、黑黃警示帶、Yamaha 側面字樣 */
function decalTexture(kind, hp = 250) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (kind === 'penn') {
    c.width = 256; c.height = 150;
    g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(128, 75, 124, 72, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#b8212b'; g.beginPath(); g.ellipse(128, 75, 116, 64, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.font = 'bold 66px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('PENN', 128, 78);
  } else if (kind === 'hazard') {
    c.width = 256; c.height = 16;
    for (let x = -16; x < 256; x += 32) { g.fillStyle = '#111'; g.beginPath(); g.moveTo(x, 16); g.lineTo(x + 16, 0); g.lineTo(x + 32, 0); g.lineTo(x + 16, 16); g.fill(); }
    g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#f2c318'; g.fillRect(0, 0, 256, 16);
  } else if (kind === 'yamahaFront') {
    c.width = 340; c.height = 220;
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 120px Arial, sans-serif'; g.fillText(String(hp), 170, 90);
    g.font = 'bold 30px Arial, sans-serif'; g.fillText('YAMAHA', 185, 185);
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(85, 185, 15, 0, Math.PI * 2); g.stroke();
  } else {
    // Yamaha 側面：大大的馬力數字＋YAMAHA＋紅色 FourStroke 斜條
    c.width = 512; c.height = 320;
    g.fillStyle = '#c4262e'; g.save(); g.translate(30, 250); g.rotate(-0.12); g.fillRect(0, 0, 230, 34); g.fillStyle = '#fff'; g.font = 'italic bold 26px Arial, sans-serif'; g.fillText('FourStroke', 14, 26); g.restore();
    g.fillStyle = '#ffffff'; g.font = 'bold 150px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(hp), 330, 130);
    g.font = 'bold 34px Arial, sans-serif'; g.fillText('YAMAHA', 330, 230);
    g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.arc(225, 230, 18, 0, Math.PI * 2); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/**
 * Yamaha 四行程舷外機（本體座標：+z 往船後）。依照片：深灰色圓弧整流罩、前上方進氣口、
 * 側面白色馬力數字、下方較深的下罩、細長的機腳、防空蝕板、齒輪箱、尾鰭，船尾的托架與液壓轉向缸。
 */
function buildOutboard(hp, gunY) {
  const k = hp >= 200 ? 1 : 0.84;                         // 115 hp 小一號
  const grp = new THREE.Group();
  const cowlMat = new THREE.MeshStandardMaterial({ color: '#626a74', roughness: 0.28, metalness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2f3338', roughness: 0.5, metalness: 0.2 });
  const black = new THREE.MeshStandardMaterial({ color: '#111315', roughness: 0.6 });
  const W = 0.5 * k, Lc = 0.86 * k, Hc = 0.62 * k, bev = 0.06 * k;
  // 整流罩側面輪廓（u＝往後、v＝往上），沿寬度方向擠出並導圓角
  const sh = new THREE.Shape();
  sh.moveTo(0.04 * k, 0);
  sh.lineTo(0.0, 0.42 * k);
  sh.quadraticCurveTo(0.02 * k, Hc, 0.26 * k, Hc);
  sh.lineTo(0.56 * k, Hc - 0.02 * k);
  sh.quadraticCurveTo(Lc, Hc - 0.06 * k, Lc, 0.3 * k);
  sh.lineTo(Lc - 0.06 * k, 0);
  sh.closePath();
  const geo = new THREE.ExtrudeGeometry(sh, { depth: W, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 5, curveSegments: 14 });
  geo.rotateY(-Math.PI / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x + bb.max.x) / 2, 0, 0);
  const cowl = new THREE.Mesh(geo, cowlMat);
  const yTop = gunY + 0.12;                               // 上罩底緣
  cowl.position.set(0, yTop, 0.06);
  grp.add(cowl);
  // 前上方進氣口（深色長槽）
  const vent = new THREE.Mesh(new THREE.BoxGeometry(W * 0.55, 0.035 * k, 0.16 * k), black);
  vent.position.set(0, yTop + Hc + bev - 0.01, 0.06 + 0.2 * k); vent.rotation.x = 0.18; grp.add(vent);
  // 側面字樣（兩側）
  const decal = new THREE.MeshBasicMaterial({ map: decalTexture('yamaha', hp), transparent: true });
  for (const sx of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.52 * k, 0.32 * k), decal);
    d.position.set(sx * (W / 2 + bev + 0.004), yTop + 0.3 * k, 0.06 + 0.46 * k);
    d.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    grp.add(d);
  }
  // 朝船內這一面也有「250 YAMAHA」（照片從甲板看得到）
  const front = new THREE.Mesh(new THREE.PlaneGeometry(0.34 * k, 0.22 * k), new THREE.MeshBasicMaterial({ map: decalTexture('yamahaFront', hp), transparent: true }));
  front.position.set(0, yTop + 0.24 * k, 0.06 - bev - 0.004); front.rotation.y = Math.PI; grp.add(front);
  // 上下罩接縫、下罩
  grp.add(box(W + 2 * bev + 0.01, 0.025, Lc + 0.02, black, 0, yTop - 0.012, 0.06 + Lc / 2 - 0.02));
  const apronH = 0.3 * k;
  const apron = box(W + 0.04, apronH, Lc * 0.82, dark, 0, yTop - 0.025 - apronH / 2, 0.06 + Lc * 0.45);
  grp.add(apron);
  // 機腳（往下漸細）、防空蝕板、齒輪箱、尾鰭、螺旋槳轂
  const yMidTop = yTop - 0.025 - apronH;
  const mid = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * k, 0.085 * k, yMidTop + 0.25, 12), dark);
  mid.scale.set(0.9, 1, 1.6); mid.position.set(0, (yMidTop - 0.25) / 2, 0.06 + 0.42 * k); grp.add(mid);
  grp.add(box(0.36 * k, 0.025, 0.62 * k, dark, 0, -0.22, 0.06 + 0.42 * k));
  const gear = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * k, 0.06 * k, 0.6 * k, 14), dark);
  gear.rotation.x = Math.PI / 2; gear.position.set(0, -0.42, 0.06 + 0.42 * k); grp.add(gear);
  grp.add(box(0.03, 0.22, 0.26 * k, dark, 0, -0.56, 0.06 + 0.5 * k));
  const hub = cyl(0.05, 0.05, 0.12, black, 0, -0.42, 0.06 + 0.78 * k, 12); hub.rotation.x = Math.PI / 2; grp.add(hub);
  for (let i = 0; i < 3; i++) { const bl = box(0.012, 0.16 * k, 0.07, black, 0, -0.42, 0.06 + 0.8 * k); const h = new THREE.Group(); h.position.set(0, -0.42, 0.06 + 0.8 * k); bl.position.set(0, 0.09 * k, 0); h.add(bl); h.rotation.z = i * Math.PI * 2 / 3; grp.add(h); }
  // 船尾托架、液壓轉向缸與黑色油管
  grp.add(box(0.34 * k, 0.32, 0.14, black, 0, gunY - 0.32, 0.03));
  const cylH = cyl(0.03, 0.03, 0.5 * k, M('#9aa1a6', { metalness: 0.7, roughness: 0.3 }), 0, gunY - 0.1, -0.02, 12);
  cylH.rotation.z = Math.PI / 2; grp.add(cylH);
  for (const sx of [-1, 1]) grp.add(tube([v3(sx * 0.2 * k, gunY - 0.1, -0.02), v3(sx * 0.24, gunY - 0.25, -0.2), v3(sx * 0.12, gunY - 0.42, -0.45)], 0.018, black, 16));
  return grp;
}

/**
 * @param {object} boat  data/boats.json 的一艘（已 prepareBoat）
 * @param {string} key   'strategy' | 's168'
 */
export function buildBoat(boat, key) {
  const L = boat.L, B = boat.B, isS = key === 'strategy';
  const g = new THREE.Group();
  const white = M('#f3f4f0'), offWhite = M('#e7e8e2'), gel = M('#f6f6f2', { roughness: 0.35 });
  const boot = M(isS ? '#1d2c4c' : '#7a2a1c'), bottom = M('#cfd3cf');
  const dark = M('#1f2427', { roughness: 0.55 }), black = M('#0f1214', { roughness: 0.45 });
  const sole = M('#9da3a1', { roughness: 0.95 }), wood = M('#7a5535', { roughness: 0.6 }), woodDark = M('#5a3b24', { roughness: 0.6 });
  const steel = M('#d4d9dc', { metalness: 0.85, roughness: 0.25 });
  const glass = new THREE.MeshStandardMaterial({ color: '#9fb7c4', transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.2, depthWrite: false });

  // ---------- 船殼 ----------
  const outer = hullOutline(L, B), inner = hullOutline(L, B, 0.07);
  const gunY = isS ? 1.0 : 0.92, floorY = isS ? 0.38 : 0.34;
  g.add(band(outer, null, -0.35, -0.05, bottom));             // 水線下（看得到一點）
  g.add(band(outer, null, -0.05, 0.12, boot));                // 水線色帶
  g.add(band(outer, inner, 0.12, gunY, gel));                 // 舷側（空心）
  g.add(band(hullOutline(L + 0.04, B + 0.04), hullOutline(L, B, 0.07), gunY, gunY + 0.05, offWhite)); // 舷緣壓條
  g.add(flat(inner, floorY, sole));                           // 座艙地板
  // 船艙內側下半（地板到舷緣）用淺灰，避免全白看不出深度
  g.add(band(hullOutline(L, B, 0.07), hullOutline(L, B, 0.085), floorY + 0.005, gunY - 0.005, offWhite));

  // ---------- 駕駛艙尺寸 ----------
  const cf = -L * (isS ? 0.2 : 0.17);           // 艙前緣（擋風窗底）
  const cr = L * (isS ? 0.12 : 0.1);            // 艙後緣
  const cw = B - 0.22, sillY = gunY + 0.5, roofY = isS ? 2.38 : 2.3;
  const helmX = boat.helmEye.x;
  // 前甲板（船頭到艙前緣，略高於舷緣）
  const fore = [];
  for (const [x, z] of outer) if (z <= cf) fore.push([x, z]);
  const foreDeck = [[B / 2, cf], ...fore.filter(([x]) => x > 0).sort((a, b) => b[1] - a[1]), [0, -L / 2], ...fore.filter(([x]) => x < 0).sort((a, b) => a[1] - b[1]), [-B / 2, cf]];
  g.add(flat(foreDeck, gunY + 0.055, white));
  // 前甲板防滑紋（淺灰中央區）
  g.add(flat(foreDeck.map(([x, z]) => [x * 0.55, (z - cf) * 0.75 + cf]), gunY + 0.06, M('#dfe1dc', { roughness: 0.95 })));
  // 船頭欄杆（兩側不鏽鋼管＋立柱）
  for (const sgn of [-1, 1]) {
    const pts = [v3(sgn * (B / 2 - 0.1), gunY + 0.55, cf - 0.3), v3(sgn * (B / 2 - 0.16), gunY + 0.55, -L / 2 + B * 0.9), v3(sgn * 0.32, gunY + 0.55, -L / 2 + 0.45), v3(0, gunY + 0.55, -L / 2 + 0.32)];
    g.add(tube(pts, 0.016, steel, 30));
    for (const p of pts.slice(0, 3)) g.add(cyl(0.012, 0.012, 0.55, steel, p.x, gunY + 0.28, p.z, 8));
  }
  g.add(cyl(0.05, 0.06, 0.12, steel, 0.35, gunY + 0.12, -L / 2 + 1.0, 10)); // 繫纜樁
  g.add(cyl(0.05, 0.06, 0.12, steel, -0.35, gunY + 0.12, -L / 2 + 1.0, 10));
  if (isS) g.add(box(0.12, 0.08, 0.5, steel, 0, gunY + 0.1, -L / 2 + 0.35)); // 錨座

  // ---------- 駕駛艙外殼 ----------
  const cd = cr - cf, wallMid = (sillY + gunY) / 2;
  // 擋風窗下方前牆（艙內是儀表台）
  g.add(box(cw, sillY - gunY, 0.06, white, 0, wallMid, cf));
  // 側牆下半
  for (const sx of [-1, 1]) g.add(box(0.06, sillY - gunY, cd, white, sx * cw / 2, wallMid, cf + cd / 2));
  // 頂棚：外殼＋內襯（內襯略低，兩者不重疊）
  const roofLen = isS ? (L / 2 - 0.45) - (cf - 0.25) : cd + 0.5;
  const roofZ = (cf - 0.25) + roofLen / 2;
  g.add(box(cw + 0.16, 0.07, roofLen, white, 0, roofY + 0.04, roofZ));
  g.add(box(cw - 0.06, 0.02, cd - 0.08, M('#eceee9', { roughness: 0.9 }), 0, roofY - 0.012, cf + cd / 2));
  // 擋風窗：兩側立柱、中柱、窗框上下緣，加上淡色玻璃
  const pillar = isS ? 0.08 : 0.1;
  const winH = roofY - sillY;
  for (const sx of [-1, 1]) g.add(box(pillar, winH, 0.08, white, sx * (cw / 2 - pillar / 2), sillY + winH / 2, cf));
  const mull = isS ? [-cw / 6, cw / 6] : [-0.05];
  for (const x of mull) g.add(box(0.05, winH, 0.05, dark, x, sillY + winH / 2, cf - 0.01));
  g.add(box(cw, 0.05, 0.07, dark, 0, sillY + 0.025, cf - 0.005));       // 下窗框
  g.add(box(cw, 0.08, 0.07, white, 0, roofY - 0.04, cf - 0.005));        // 上窗框
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(cw - 0.1, winH - 0.12), glass);
  ws.position.set(0, sillY + winH / 2, cf - 0.03); g.add(ws);
  // 側窗：窗框（前段開窗、後段留門）
  for (const sx of [-1, 1]) {
    g.add(box(0.06, winH, 0.06, white, sx * cw / 2, sillY + winH / 2, cf + cd * 0.48));
    g.add(box(0.06, 0.05, cd * 0.48, dark, sx * cw / 2, sillY + 0.025, cf + cd * 0.24));
    const sw = new THREE.Mesh(new THREE.PlaneGeometry(cd * 0.46, winH - 0.1), glass);
    sw.rotation.y = Math.PI / 2; sw.position.set(sx * (cw / 2 + 0.035), sillY + winH / 2, cf + cd * 0.24); g.add(sw);
  }
  // 後柱
  for (const sx of [-1, 1]) g.add(box(0.07, roofY - gunY, 0.07, white, sx * cw / 2, (roofY + gunY) / 2, cr));
  // 艙門：戰略在左舷（開口＋白框），168 在右舷（木框玻璃門）
  const doorSide = isS ? -1 : 1, doorZ = cf + cd * 0.74, doorW = cd * 0.44;
  if (isS) {
    g.add(box(0.06, 0.06, doorW, white, doorSide * cw / 2, roofY - 0.06, doorZ));
  } else {
    const fx = doorSide * (cw / 2 + 0.01);
    g.add(box(0.06, roofY - gunY - 0.05, 0.07, wood, fx, (roofY + gunY) / 2, doorZ - doorW / 2));
    g.add(box(0.06, roofY - gunY - 0.05, 0.07, wood, fx, (roofY + gunY) / 2, doorZ + doorW / 2));
    g.add(box(0.06, 0.07, doorW, wood, fx, roofY - 0.06, doorZ));
    g.add(box(0.06, 0.07, doorW, wood, fx, sillY - 0.05, doorZ));
    const dw = new THREE.Mesh(new THREE.PlaneGeometry(doorW - 0.08, roofY - sillY - 0.12), glass);
    dw.rotation.y = Math.PI / 2; dw.position.set(fx + 0.04, (roofY + sillY) / 2, doorZ); g.add(dw);
  }
  // 非門側的艙後段：第二片側窗（窗框＋玻璃），坐在駕駛位往旁邊看得到碼頭
  {
    const sx = -doorSide * cw / 2, z0 = cf + cd * 0.48, z1 = cr;
    g.add(box(0.06, 0.05, z1 - z0, dark, sx, sillY + 0.025, (z0 + z1) / 2));
    g.add(box(0.06, 0.06, z1 - z0, white, sx, roofY - 0.03, (z0 + z1) / 2));
    const aw = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0 - 0.1, winH - 0.12), glass);
    aw.rotation.y = Math.PI / 2; aw.position.set(sx + Math.sign(sx) * 0.035, sillY + winH / 2, (z0 + z1) / 2); g.add(aw);
  }

  // ---------- 儀表台與駕駛台 ----------
  const dashTop = sillY - 0.04, dashD = 0.55;
  // 儀表台頂面（擋風窗下方，整排），前緣比窗框低 1 cm
  g.add(box(cw - 0.08, 0.04, dashD, white, 0, dashTop, cf + 0.035 + dashD / 2));
  // 駕駛台（右舷）：箱體到地板
  const conW = 0.8, conZ = cf + 0.035 + dashD + 0.2;
  g.add(box(conW, dashTop - floorY - 0.02, 0.4, white, helmX - 0.02, (dashTop + floorY) / 2, conZ));
  if (isS) {
    // 木紋面板＋HONDEX 魚探
    // 木紋面板在擋風窗下緣以下，斜向駕駛
    const panel = box(0.6, 0.3, 0.03, wood, helmX - 0.1, dashTop - 0.06, conZ - 0.22);
    panel.rotation.x = -0.6; g.add(panel);
    const bz = box(0.25, 0.18, 0.035, black, helmX - 0.16, dashTop - 0.03, conZ - 0.2); bz.rotation.x = -0.6; g.add(bz);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.155), new THREE.MeshBasicMaterial({ map: screenTexture('sonar') }));
    scr.position.set(helmX - 0.16, dashTop - 0.019, conZ - 0.186); scr.rotation.x = -0.6; g.add(scr);
    // 頂棚 VHF 無線電與 SIMRAD 盒、捲線麥克風
    // 擋風窗上方的面板：VHF 無線電、SIMRAD 盒、掛著的捲線麥克風
    g.add(box(cw - 0.2, 0.16, 0.03, offWhite, 0, roofY - 0.11, cf + 0.09));
    g.add(box(0.36, 0.08, 0.1, dark, 0.05, roofY - 0.11, cf + 0.15));
    g.add(box(0.2, 0.07, 0.09, M('#2a2d30'), 0.42, roofY - 0.11, cf + 0.15));
    g.add(box(0.05, 0.08, 0.035, black, 0.28, roofY - 0.2, cf + 0.17));
    const coil = []; for (let i = 0; i <= 50; i++) { const t = i / 50, a = t * Math.PI * 2 * 7; coil.push(v3(0.28 + 0.022 * Math.cos(a), roofY - 0.25 - t * 0.3, cf + 0.17 + 0.022 * Math.sin(a))); }
    g.add(tube(coil, 0.004, black, 200));
    // 儀表台上的米色喇叭盒
    g.add(box(0.12, 0.07, 0.08, M('#d9cdb0'), -0.35, dashTop + 0.055, cf + 0.25));
  } else {
    // Raymarine 螢幕、雜物
    g.add(box(0.26, 0.2, 0.05, black, helmX - 0.42, dashTop + 0.12, cf + 0.18));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.15), new THREE.MeshBasicMaterial({ map: screenTexture('chart') }));
    scr.position.set(helmX - 0.42, dashTop + 0.125, cf + 0.21); g.add(scr);
    g.add(box(0.28, 0.02, 0.18, M('#d9c35a'), helmX - 0.05, dashTop + 0.03, cf + 0.3)); // 抹布
    g.add(cyl(0.035, 0.035, 0.2, M('#f2d64b'), helmX - 0.75, dashTop + 0.12, cf + 0.2, 10)); // 噴瓶
    g.add(cyl(0.035, 0.035, 0.16, white, helmX - 0.65, dashTop + 0.1, cf + 0.22, 10));
    // 滅火器（駕駛台右下）
    g.add(cyl(0.07, 0.07, 0.42, steel, helmX + 0.45, floorY + 0.22, conZ + 0.25, 14));
  }
  // 轉速表：168 在駕駛正前方（對準參考物），戰略在駕駛台右側
  // 轉速表標出 18 節大約要幾轉（綠）、直線加速（藍）、倒車加油 1800（黃）；時速表在轉速表左邊
  const r18 = rpmForSpeed(boat, 18), r24 = rpmForSpeed(boat, boat.vAccelKn ?? 24);
  const tach = makeGaugeTexture({ max: 7000, n: 7, unit: '×1000 rpm',
    marks: [{ v: r18, color: '#2fd16f' }, { v: r24, color: '#4aa3ff' }, { v: 1800, color: '#f5c400' }] });
  const speedo = makeGaugeTexture({ max: 40, n: 8, label: (i) => String(i * 5), unit: 'knots',
    marks: [{ v: 18, color: '#2fd16f' }, { v: 24, color: '#4aa3ff' }] });
  const tachX = isS ? helmX + 0.28 : helmX;
  const nrm = new THREE.Vector3(0, Math.sin(0.75), Math.cos(0.75));
  const dial = (tx, x) => {
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.08, 40), new THREE.MeshBasicMaterial({ map: tx.tex }));
    face.position.set(x, dashTop + 0.075, conZ - 0.12);
    face.rotation.x = -0.75;
    g.add(face);
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.084, 0.008, 6, 40), steel);
    bezel.position.copy(face.position); bezel.rotation.x = -0.75; g.add(bezel);
    // 錶殼在錶面正後方（沿錶面法線往後 4 cm），不會擋到錶面
    const base = cyl(0.088, 0.088, 0.06, black, 0, 0, 0, 24);
    base.position.copy(face.position).addScaledVector(nrm, -0.036);
    base.rotation.x = Math.PI / 2 - 0.75; g.add(base);
    return face;
  };
  const tachMesh = dial(tach, tachX);
  dial(speedo, tachX - 0.2);

  // ---------- 方向盤 ----------
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 10, 40), black));
  for (let i = 0; i < 3; i++) {
    const holder = new THREE.Group(); holder.rotation.z = i * Math.PI * 2 / 3 + Math.PI / 2;
    const sp = box(0.03, 0.17, 0.014, black, 0, 0.09, -0.01); holder.add(sp); wheel.add(holder);
  }
  const hub = cyl(0.05, 0.055, 0.06, black, 0, 0, -0.02, 20); hub.rotation.x = Math.PI / 2; wheel.add(hub);
  const cap = cyl(0.03, 0.03, 0.01, steel, 0, 0, 0.012, 16); cap.rotation.x = Math.PI / 2; wheel.add(cap);
  wheel.add(box(0.03, 0.03, 0.03, M('#ad2a8d'), 0, 0.19, 0.012)); // 正舵記號
  const wheelMount = new THREE.Group();
  wheelMount.position.set(helmX, dashTop - 0.3, conZ + 0.3);
  wheelMount.rotation.x = -0.45;
  wheelMount.add(wheel);
  const col = cyl(0.03, 0.035, 0.24, dark, 0, 0, -0.14, 12); col.rotation.x = Math.PI / 2; wheelMount.add(col);
  g.add(wheelMount);

  // ---------- 側裝單桿（方向盤右側） ----------
  const lever = new THREE.Group();
  lever.add(box(0.035, 0.26, 0.035, black, 0, 0.13, 0));
  const grip = cyl(0.03, 0.03, 0.13, black, 0.04, 0.27, 0, 12); grip.rotation.z = Math.PI / 2; lever.add(grip);
  const lx = helmX + conW / 2 + 0.08;
  g.add(box(0.12, 0.2, 0.22, black, lx, dashTop - 0.18, conZ + 0.05));
  const disc = cyl(0.06, 0.06, 0.03, steel, lx - 0.065, dashTop - 0.14, conZ + 0.05, 16); disc.rotation.z = Math.PI / 2; g.add(disc);
  lever.position.set(lx - 0.07, dashTop - 0.14, conZ + 0.05);
  g.add(lever);

  // ---------- 後甲板 ----------
  if (isS) {
    // 硬頂延伸到船尾的支柱
    for (const sx of [-1, 1]) g.add(cyl(0.03, 0.03, roofY - gunY, steel, sx * (cw / 2 - 0.08), (roofY + gunY) / 2, L / 2 - 0.3, 10)); // 立在船尾角落箱上
    // 雷達罩
    g.add(cyl(0.34, 0.36, 0.24, white, 0, roofY + 0.2, cf + 1.0, 24));
  } else {
    // 168：深藍遮陽篷（不鏽鋼支架）
    const bimZ0 = cr + 0.25, bimZ1 = L / 2 - 0.5, bimY = 2.15;
    const bim = new THREE.Mesh(new THREE.BoxGeometry(cw + 0.1, 0.04, bimZ1 - bimZ0), M('#1d2c5a', { roughness: 0.9 }));
    bim.position.set(0, bimY, (bimZ0 + bimZ1) / 2); g.add(bim);
    for (const z of [bimZ0 + 0.05, bimZ1 - 0.05]) for (const sx of [-1, 1]) g.add(cyl(0.015, 0.015, bimY - gunY, steel, sx * (cw / 2 + 0.03), (bimY + gunY) / 2, z, 8));
    g.add(cyl(0.32, 0.34, 0.2, white, 0, roofY + 0.18, cf + 0.6, 24));
  }
  // ---------- 船尾甲板（依照片） ----------
  const inX = B / 2 - 0.08;                       // 舷牆內側
  const cream = M('#ece6d6', { roughness: 0.6 });
  if (isS) {
    // 引擎井：中間一個米白色凹槽，舷外機掛在後面
    const wellW = 1.0, wellD = 0.7, wellZ0 = L / 2 - wellD;
    g.add(box(wellW, gunY - 0.12 - floorY, 0.06, cream, 0, (gunY - 0.12 + floorY) / 2, wellZ0));
    for (const sx of [-1, 1]) g.add(box(0.06, gunY - 0.12 - floorY, wellD, cream, sx * wellW / 2, (gunY - 0.12 + floorY) / 2, wellZ0 + wellD / 2));
    g.add(box(wellW - 0.06, 0.05, wellD - 0.06, M('#cfc9b8'), 0, gunY - 0.5, wellZ0 + wellD / 2));
    // 引擎井兩側的船尾角落箱（PENN 貼紙）
    const penn = decalTexture('penn');
    for (const sx of [-1, 1]) {
      const x0 = wellW / 2 + 0.03, w0 = inX - x0, cx = sx * (x0 + w0 / 2), zf = L / 2 - 0.55;
      g.add(box(w0, gunY - 0.06 - floorY, 0.55, cream, cx, (gunY - 0.06 + floorY) / 2, zf + 0.275));
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.16), new THREE.MeshBasicMaterial({ map: penn, transparent: true }));
      d.position.set(cx, floorY + 0.38, zf - 0.004); d.rotation.y = Math.PI; g.add(d);
    }
    // 兩側不鏽鋼條板長椅
    for (const sx of [-1, 1]) {
      const bx = sx * (inX - 0.22), z0 = L / 2 - 1.8, z1 = L / 2 - 0.6, seatY = floorY + 0.44;
      g.add(box(0.4, seatY - floorY - 0.04, z1 - z0 - 0.1, M('#8d8a80', { metalness: 0.3, roughness: 0.6 }), bx, (seatY + floorY) / 2 - 0.02, (z0 + z1) / 2));
      for (let k = 0; k < 6; k++) g.add(box(0.055, 0.025, z1 - z0, steel, bx - 0.17 + k * 0.068, seatY, (z0 + z1) / 2));
    }
    // 兩張白腳藍面的塑膠凳
    for (const [x, z] of [[-0.25, L / 2 - 1.3], [0.05, L / 2 - 2.0]]) {
      g.add(cyl(0.13, 0.17, 0.4, M('#e8e8e4'), x, floorY + 0.2, z, 14));
      g.add(cyl(0.15, 0.15, 0.035, M('#2a4f7f'), x, floorY + 0.42, z, 18));
    }
    // 船尾不鏽鋼欄杆（兩側角落各一圈）、繫纜樁、竿座
    for (const sx of [-1, 1]) {
      const yR = gunY + 0.36, xa = sx * (inX + 0.02), xb = sx * 0.58;
      const pts = [v3(xa, yR, L / 2 - 1.3), v3(xa, yR, L / 2 - 0.06), v3(xb, yR, L / 2 - 0.06)];
      g.add(tube(pts, 0.016, steel, 24));
      for (const p of [pts[0], v3(xa, yR, L / 2 - 0.65), pts[1], pts[2]]) g.add(cyl(0.013, 0.013, 0.36, steel, p.x, gunY + 0.18, p.z, 8));
      g.add(box(0.05, 0.05, 0.22, steel, sx * (inX - 0.02), gunY + 0.07, L / 2 - 1.5));
      g.add(cyl(0.025, 0.025, 0.3, steel, sx * (inX - 0.02), gunY + 0.1, L / 2 - 1.95, 10));
    }
    // 船尾角落的橘色浮球
    const fb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), M('#e98a4f', { roughness: 0.5 }));
    fb.position.set(inX - 0.15, gunY + 0.12, L / 2 - 0.25); g.add(fb);
    // 硬頂後緣垂下的藍色遮陽布
    // 窄窄一條貼在頂棚下緣，不擋回頭看的視線
    g.add(box(cw + 0.12, 0.09, 0.03, M('#2f8fb0', { roughness: 0.9 }), 0, roofY - 0.035, roofZ + roofLen / 2 - 0.02));
  } else {
    // 168：灰色甲板、可掀的艙蓋、左舷有靠背的長椅、低矮船尾板
    const hatchMat = M('#c4c8ca', { roughness: 0.95 });
    for (const [x, z, w, d] of [[0.1, cr + 0.6, 0.55, 0.5], [0.1, cr + 1.15, 0.55, 0.45], [0.45, cr + 1.7, 0.5, 0.45]]) {
      g.add(box(w, 0.012, d, hatchMat, x, floorY + 0.006, z));
      g.add(box(0.06, 0.01, 0.03, steel, x, floorY + 0.016, z + d / 2 - 0.05));
    }
    const grey = M('#c7cbcd', { roughness: 0.7 });
    const bz0 = cr + 0.35, bz1 = L / 2 - 0.35;
    g.add(box(0.48, 0.42, bz1 - bz0, grey, -inX + 0.24, floorY + 0.21, (bz0 + bz1) / 2));
    g.add(box(0.1, 0.45, bz1 - bz0, grey, -inX + 0.05, floorY + 0.62, (bz0 + bz1) / 2));
    g.add(box(cw - 0.2, 0.42, 0.4, grey, 0.1, floorY + 0.21, L / 2 - 0.3));
    // 船尾繫纜樁、舷緣黑黃警示帶
    for (const sx of [-1, 1]) {
      g.add(box(0.05, 0.05, 0.2, steel, sx * (inX - 0.02), gunY + 0.08, L / 2 - 0.3));
      g.add(cyl(0.04, 0.04, 0.1, steel, sx * (inX - 0.02), gunY + 0.11, L / 2 - 0.3, 12));
    }
    const hz = decalTexture('hazard');
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.06), new THREE.MeshBasicMaterial({ map: hz }));
    strip.rotation.x = -Math.PI / 2; strip.position.set(inX - 0.55, gunY + 0.056, L / 2 - 0.12); g.add(strip);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.06, 8, 24), M('#e8682c'));
  ring.position.set(-cw / 2 + 0.05, gunY + 0.4, cr + 0.6); ring.rotation.y = Math.PI / 2; g.add(ring);

  // ---------- 航行燈、碰墊 ----------
  // 船頭欄杆前端的紅綠舷燈（左紅右綠），頂棚後段的白色環照燈（燈桿）
  const lamp = (c) => new THREE.MeshBasicMaterial({ color: c });
  g.add(box(0.05, 0.045, 0.07, lamp('#e0302a'), -0.028, gunY + 0.6, -L / 2 + 0.34));
  g.add(box(0.05, 0.045, 0.07, lamp('#22c463'), 0.028, gunY + 0.6, -L / 2 + 0.34));
  g.add(box(0.012, 0.05, 0.075, black, 0, gunY + 0.6, -L / 2 + 0.34)); // 中間隔板
  const mastZ = roofZ + roofLen / 2 - 0.25, mastX = -(cw / 2 - 0.2);
  g.add(cyl(0.014, 0.014, 0.42, steel, mastX, roofY + 0.075 + 0.21, mastZ, 8));
  g.add(cyl(0.03, 0.03, 0.06, lamp('#fffbe8'), mastX, roofY + 0.075 + 0.45, mastZ, 12));
  // 兩舷各兩顆白色碰墊（掛在舷外、繩子綁在舷緣）
  const fenderMat = M('#f4f5f2', { roughness: 0.5 }), ropeMat = M('#1f3b6e', { roughness: 0.9 });
  for (const sx of [-1, 1]) for (const z of [-L * 0.08, L * 0.18]) {
    const fx = sx * (B / 2 + 0.12);
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.32, 6, 14), fenderMat);
    f.position.set(fx, gunY - 0.42, z); g.add(f);
    g.add(cyl(0.006, 0.006, 0.26, ropeMat, sx * (B / 2 + 0.06), gunY - 0.08, z, 6));
  }

  // ---------- 舷外機（Yamaha 四行程：圓弧整流罩、側面 250／115 字樣） ----------
  const outboard = buildOutboard(isS ? 250 : 115, gunY);
  outboard.position.set(0, 0, L / 2 + 0.06);
  g.add(outboard);

  // 艙內補光，避免從內側看頂棚一片黑
  const cabinLight = new THREE.PointLight('#ffffff', 1.6, 4, 1.6);
  cabinLight.position.set(0, roofY - 0.35, cf + 0.8);
  g.add(cabinLight);

  const eye = new THREE.Vector3(helmX, floorY + boat.helmEye.z, conZ + 0.74);
  const aimRef = isS ? new THREE.Vector3(0, gunY + 0.1, -L / 2) : tachMesh.position.clone();
  // 回頭看的位置：轉身走到艙門口（艙後緣），頂棚邊緣才不會擋到地平線
  const backEye = new THREE.Vector3(helmX * 0.5, floorY + boat.helmEye.z + 0.05, cr + 0.35);
  return { group: g, eye, backEye, wheel, lever, outboard, tach, speedo, aimRef, gunY };
}
