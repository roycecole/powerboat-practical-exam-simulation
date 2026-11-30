// 美堤碼頭周邊場景（依現場照片）。
// 座標：Three.js X＝場地 x（下游）、Y＝高度、Z＝−場地 y（場地 y 由碼頭指向南岸）。
// 北岸（碼頭側，y<0）：階梯式混凝土護岸、藍灰色短柱與繩索、草坡、路燈；奶油色中高層住宅（綠色屋頂）與大直高樓。
// 南岸（y>175）：混凝土護腳、草皮堤防與彩繪矮牆、橘色護欄、高爾夫練習場網、路燈、高架道路。
// 下游 x≈900 大直橋（白色斜拱、白色鋼索）；更遠處劍潭山上的圓山大飯店；航道兩端轉彎處各有一棟最高大樓（倒車、加速對準用）。

import * as THREE from 'three';

export const V = (x, y, h = 0) => new THREE.Vector3(x, h, -y);
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...extra });
function rng(seed) { let t = seed >>> 0; return () => { t = (t * 1664525 + 1013904223) >>> 0; return t / 4294967296; }; }
const dummy = new THREE.Object3D();
const at = (obj, v) => { obj.position.copy(v); return obj; };

/** 斷面（[場地 y, 高度]）沿 x 擠出 */
function profile(points, x0, x1, mat) {
  const s = new THREE.Shape();
  points.forEach(([y, h], i) => (i ? s.lineTo(y, h) : s.moveTo(y, h)));
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: x1 - x0, bevelEnabled: false }), mat);
  m.rotation.y = Math.PI / 2; // shape (u=y, v=h) 擠出方向 → +X；u 對應 −Z
  m.position.x = x0;
  return m;
}

function canvasTex(w, h, paint, repeat = null) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

/** 住宅立面：奶油色牆、橫向窗帶 */
function facadeTex(base, win, floors = 10) {
  return canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const fh = h / floors;
    for (let i = 0; i < floors; i++) {
      g.fillStyle = win; g.fillRect(4, i * fh + fh * 0.35, w - 8, fh * 0.38);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(4, i * fh + fh * 0.78, w - 8, fh * 0.08);
      for (let x = 10; x < w - 6; x += 14) { g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(x, i * fh + fh * 0.35, 1.5, fh * 0.38); }
    }
  });
}

function cloudTex() {
  return canvasTex(256, 128, (g, w, h) => {
    const r = rng(5);
    for (let i = 0; i < 26; i++) {
      const x = 40 + r() * 176, y = 60 + (r() - 0.5) * 30 - Math.abs(x - 128) * 0.12, rad = 18 + r() * 28;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(255,255,255,.95)'); grd.addColorStop(0.6, 'rgba(250,252,255,.55)'); grd.addColorStop(1, 'rgba(240,245,250,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    }
    // 底部略灰
    const gb = g.createLinearGradient(0, 60, 0, 110); gb.addColorStop(0, 'rgba(0,0,0,0)'); gb.addColorStop(1, 'rgba(120,130,145,.18)');
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = gb; g.fillRect(0, 0, w, h);
  });
}

/**
 * 建立固定場景（不隨潮汐改變）。
 * @param {THREE.Scene} scene
 * @param {object} course  data/course.json
 */
export function buildEnvironment(scene, course) {
  const LM = course.landmarks || {};
  const END = LM.riverEndX ?? 2050;
  const far = course.bankFarY ?? 175, near = course.bankNearY ?? -4.5;
  const r = rng(42);
  const concrete = std('#b9b6ab'), concreteDark = std('#7d796e'), concreteLight = std('#cfccc2');
  const grass = std('#7ea463'), grassDark = std('#6a8f52'), road = std('#8f949a'), asphalt = std('#6c7177');

  // ---------- 北岸（碼頭側） ----------
  const X0 = -END - 60, X1 = END + 60;
  // 水線附近的深色水漬帶 + 直立護岸 + 五階階梯 + 步道
  scene.add(profile([[near, -1.5], [near, 0.35], [near - 0.2, 0.35], [near - 0.2, -1.5]], X0, X1, concreteDark));
  const steps = [[near - 0.2, -1.5], [near - 0.2, 1.0]];
  let yy = near - 0.2, hh = 1.0;
  for (let i = 0; i < 5; i++) { yy -= 1.2; steps.push([yy + 1.2, hh], [yy, hh]); hh += 0.5; steps.push([yy, hh]); }
  steps.push([yy - 3.8, hh], [yy - 3.8, -1.5]);
  scene.add(profile(steps, X0, X1, concrete));
  const walkY = yy, walkH = hh;               // 步道（短柱所在）
  // 草坡到堤頂、堤後平地
  scene.add(profile([[walkY - 3.8, -1.5], [walkY - 3.8, walkH], [walkY - 14, 7.5], [walkY - 60, 7.5], [walkY - 60, -1.5]], X0, X1, grass));
  scene.add(profile([[walkY - 60, -1.5], [walkY - 60, 7.5], [-900, 7.5], [-900, -1.5]], X0, X1, std('#9ea39a')));
  // 藍灰色短柱（每 3 m）與繩索
  {
    const xs = [];
    for (let x = X0; x <= X1; x += 3) xs.push(x);
    const n = xs.length;
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.38, 0.9, 0.38), std('#7f9ab0'), n);
    const caps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.08, 0.44), std('#4f6275'), n);
    const rope = [];
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      dummy.position.copy(V(x, walkY - 0.4, walkH + 0.45)); dummy.updateMatrix(); posts.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(V(x, walkY - 0.4, walkH + 0.94)); dummy.updateMatrix(); caps.setMatrixAt(i, dummy.matrix);
      if (i < n - 1 && xs[i + 1] - x < 3.5) for (let k = 0; k < 4; k++) { const a = k / 4, b = (k + 1) / 4; rope.push(V(x + 3 * a, walkY - 0.4, walkH + 0.7 - 0.18 * Math.sin(Math.PI * a)), V(x + 3 * b, walkY - 0.4, walkH + 0.7 - 0.18 * Math.sin(Math.PI * b))); }
    }
    scene.add(posts, caps);
    scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(rope), new THREE.LineBasicMaterial({ color: '#3b3b38' })));
  }
  // 路燈（北岸步道、南岸堤頂）
  const lamps = (y, h0, step, seed) => {
    const rr = rng(seed), list = [];
    for (let x = X0 + 20; x < X1; x += step) list.push(x + (rr() - 0.5) * 6);
    const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.13, 9, 8), std('#a9b1b6', { metalness: 0.4, roughness: 0.4 }), list.length);
    const head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.18, 0.3), std('#d8dde0'), list.length);
    list.forEach((x, i) => {
      dummy.position.copy(V(x, y, h0 + 4.5)); dummy.updateMatrix(); pole.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(V(x + 0.35, y, h0 + 9)); dummy.updateMatrix(); head.setMatrixAt(i, dummy.matrix);
    });
    scene.add(pole, head);
  };
  lamps(walkY - 2.5, walkH, 32, 3);

  // ---------- 南岸 ----------
  scene.add(profile([[far, -1.5], [far, 0.6], [far + 3, 0.6], [far + 3, -1.5]], X0, X1, concreteDark));
  scene.add(profile([[far + 3, -1.5], [far + 3, 0.6], [far + 12, 5.6], [far + 20, 5.6], [far + 30, 2.2], [far + 420, 2.2], [far + 420, -1.5]], X0, X1, grassDark));
  // 堤頂彩繪矮牆（照片左側那道花花綠綠的牆）
  {
    const mural = canvasTex(1024, 32, (g, w, h) => {
      const cols = ['#e9e4d6', '#5aa0c8', '#e8c547', '#d0574a', '#6db07a', '#f0f0ea', '#8a6fb3', '#e98a3c'];
      const rr = rng(11);
      for (let x = 0; x < w;) { const ww = 8 + rr() * 40; g.fillStyle = cols[Math.floor(rr() * cols.length)]; g.fillRect(x, 0, ww, h); x += ww; }
      g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(0, 0, w, 3);
    }, [12, 1]);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(X1 - X0, 1.3, 0.3), [std('#e2ded3'), std('#e2ded3'), std('#e2ded3'), std('#e2ded3'), std('#ffffff', { map: mural }), std('#e2ded3')]);
    wall.position.copy(V(0, far + 12.2, 6.25));
    scene.add(wall);
  }
  // 橘色、黃色護欄（堤頂一段段）
  {
    const n = 120, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, 0.8, 0.5), std('#f08a2c'), n);
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      dummy.position.copy(V(-700 + i * 9 + r() * 2, far + 16, 6.0)); dummy.rotation.set(0, (r() - 0.5) * 0.2, 0); dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix); inst.setColorAt(i, col.set(i % 3 === 0 ? '#f2c230' : '#f08a2c'));
    }
    dummy.rotation.set(0, 0, 0);
    scene.add(inst);
  }
  lamps(far + 18, 5.6, 45, 8);
  // 高爾夫練習場：高大的綠色網與鋼柱
  {
    const gx0 = 260, gx1 = 560, gy0 = far + 60, gy1 = far + 190, H = 32;
    const net = std('#2f6b46', { transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
    const sides = [[gx0, gy0, gx1, gy0], [gx1, gy0, gx1, gy1], [gx0, gy1, gx1, gy1], [gx0, gy0, gx0, gy1]];
    for (const [ax, ay, bx, by] of sides) {
      const len = Math.hypot(bx - ax, by - ay);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, H), net);
      m.position.copy(V((ax + bx) / 2, (ay + by) / 2, 2.2 + H / 2));
      m.rotation.y = Math.atan2(-(by - ay), bx - ax);
      scene.add(m);
      const nP = Math.max(2, Math.round(len / 30));
      for (let k = 0; k <= nP; k++) { const t = k / nP; const p = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, H + 2, 8), std('#c9d1d4', { metalness: 0.3 })); p.position.copy(V(ax + (bx - ax) * t, ay + (by - ay) * t, 2.2 + (H + 2) / 2)); scene.add(p); }
    }
    // 打擊區屋頂
    scene.add(at(new THREE.Mesh(new THREE.BoxGeometry(gx1 - gx0, 1.2, 14), std('#e8e8e2')), V((gx0 + gx1) / 2, gy1 + 6, 9)));
  }
  // 南岸高架道路
  scene.add(at(new THREE.Mesh(new THREE.BoxGeometry(X1 - X0, 1.6, 24), asphalt), V(0, far + 130, 15)));
  {
    const n = Math.floor((X1 - X0) / 35), inst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 12.8, 2.2), road, n);
    for (let i = 0; i < n; i++) { dummy.position.copy(V(X0 + i * 35, far + 130, 8.6)); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); }
    scene.add(inst);
  }

  // ---------- 河道兩端轉彎（遠處看到的是陸地與建築，不會看到水面盡頭） ----------
  for (const sgn of [-1, 1]) {
    const land = new THREE.Mesh(new THREE.BoxGeometry(3000, 8, 3000), std('#8f9a88'));
    land.position.copy(V(sgn * (END + 1500), 70, -1.5));
    scene.add(land);
  }

  // ---------- 樹 ----------
  {
    const n = 420, inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), std('#4d7d42'), n);
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const north = i % 3 !== 0;
      const y = north ? walkY - 16 - r() * 45 : far + 32 + r() * 80;
      const s = 2.2 + r() * 2.8;
      dummy.position.copy(V(X0 + 40 + r() * (X1 - X0 - 80), y, (north ? 7.5 : 2.2) + s * 0.9));
      dummy.scale.set(s, s * 1.15, s); dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix); inst.setColorAt(i, col.set(['#4d7d42', '#5b8a4a', '#3f6e3a'][i % 3]));
    }
    dummy.scale.set(1, 1, 1);
    scene.add(inst);
  }

  // ---------- 建築 ----------
  const cream = facadeTex('#efe3c4', '#8d9aa0', 9), cream2 = facadeTex('#e7d9b8', '#7d8b93', 12), grey = facadeTex('#c7ccd0', '#5d6b74', 18), tan = facadeTex('#d7c3a3', '#6f7a80', 14);
  const blockSets = [
    // 碼頭後方：奶油色中高層住宅、綠色屋頂
    { n: 46, x: [-520, 520], y: [walkY - 70, walkY - 190], h: [16, 34], w: [16, 30], tex: [cream, cream2], roof: '#4f8f6c', seed: 7 },
    // 大直高樓群（下游北岸，靠近橋）
    { n: 26, x: [560, 1400], y: [walkY - 80, walkY - 330], h: [55, 130], w: [22, 34], tex: [grey, tan], roof: '#a9adb0', seed: 9 },
    // 北岸遠處
    { n: 70, x: [-END, END], y: [walkY - 220, walkY - 900], h: [25, 95], w: [20, 40], tex: [cream2, grey, tan], roof: '#9a9e9a', seed: 13 },
    // 南岸遠處（高架道路後方）
    { n: 60, x: [-END, END], y: [far + 220, far + 900], h: [15, 70], w: [20, 45], tex: [grey, tan], roof: '#9a9e9a', seed: 21 },
  ];
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  for (const set of blockSets) {
    const rr = rng(set.seed);
    const meshes = set.tex.map((t) => new THREE.InstancedMesh(boxGeo, new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }), set.n));
    const roofs = new THREE.InstancedMesh(boxGeo, std(set.roof), set.n);
    const counts = set.tex.map(() => 0);
    for (let i = 0; i < set.n; i++) {
      const w = set.w[0] + rr() * (set.w[1] - set.w[0]), d = set.w[0] + rr() * (set.w[1] - set.w[0]), h = set.h[0] + rr() * (set.h[1] - set.h[0]);
      const x = set.x[0] + rr() * (set.x[1] - set.x[0]), y = set.y[0] + rr() * (set.y[1] - set.y[0]);
      const base = y < 0 ? 7.5 : 2.2;
      const k = Math.floor(rr() * set.tex.length);
      dummy.position.copy(V(x, y, base + h / 2)); dummy.scale.set(w, h, d); dummy.rotation.set(0, (rr() - 0.5) * 0.25, 0); dummy.updateMatrix();
      meshes[k].setMatrixAt(counts[k]++, dummy.matrix);
      dummy.position.copy(V(x, y, base + h + 0.6)); dummy.scale.set(w * 1.02, 1.2, d * 1.02); dummy.updateMatrix();
      roofs.setMatrixAt(i, dummy.matrix);
    }
    meshes.forEach((m, k) => { m.count = counts[k]; m.instanceMatrix.needsUpdate = true; scene.add(m); });
    scene.add(roofs);
  }
  dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);

  // ---------- 地標 ----------
  const landmark = new THREE.Group();
  const whitePaint = std('#f3f3ef', { roughness: 0.6 });
  // 大直橋：橋面、白色斜拱、白色鋼索
  const bx = LM.bridgeX ?? 900;
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(22, 1.6, far + 60), road), V(bx, far / 2, 11)));
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(22.4, 0.9, far + 60), whitePaint), V(bx, far / 2, 12.2)));
  for (const yP of [40, 105]) landmark.add(at(new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 12, 12), concrete), V(bx, yP, 5)));
  const archPts = [];
  for (let i = 0; i <= 32; i++) { const t = i / 32; archPts.push(V(bx + 14 * Math.sin(t * Math.PI), -2 + t * (far + 2), 11 + 72 * Math.sin(t * Math.PI))); }
  const arch = new THREE.CatmullRomCurve3(archPts);
  landmark.add(new THREE.Mesh(new THREE.TubeGeometry(arch, 64, 1.6, 10), whitePaint));
  const cables = [];
  for (let i = 2; i < 31; i++) { const p = arch.getPoint(i / 32); cables.push(p, new THREE.Vector3(bx - 9, 12.6, p.z)); cables.push(p, new THREE.Vector3(bx + 9, 12.6, p.z)); }
  landmark.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(cables), new THREE.LineBasicMaterial({ color: '#e9ecef' })));
  // 上游的麥帥橋（簡化）
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(24, 2, far + 60), road), V(-1300, far / 2, 13)));
  for (let i = 0; i < 5; i++) landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(4, 13, 4), concrete), V(-1300, -10 + i * 38, 6.5)));

  // 最高大樓（倒車回頭、直線加速對準用）
  const tower = (t, col) => {
    if (!t) return;
    const g = new THREE.Group();
    g.add(at(new THREE.Mesh(new THREE.BoxGeometry(t.w, t.h, t.w), new THREE.MeshStandardMaterial({ map: facadeTex(col, '#3e4a55', 40), roughness: 0.5, metalness: 0.2 })), new THREE.Vector3(0, t.h / 2, 0)));
    g.add(at(new THREE.Mesh(new THREE.BoxGeometry(t.w * 0.7, 10, t.w * 0.7), std('#dfe3e6')), new THREE.Vector3(0, t.h + 5, 0)));
    g.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 18, 6), std('#c8cdd0')), new THREE.Vector3(0, t.h + 19, 0)));
    g.position.copy(V(t.x, t.y, 7.5));
    landmark.add(g);
  };
  tower(LM.towerDown, '#6f7b85');
  tower(LM.towerUp, '#7a7468');

  // 圓山大飯店（劍潭山）
  const ht = LM.hotel ?? { x: 2350, y: -560 };
  const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), std('#4f7a45'));
  hill.scale.set(420, 120, 300); hill.position.copy(V(ht.x, ht.y - 40, 0)); landmark.add(hill);
  const hotel = new THREE.Group();
  const red = std('#b3352a'), gold = std('#d2a43a', { roughness: 0.55 });
  hotel.add(at(new THREE.Mesh(new THREE.BoxGeometry(150, 46, 40), red), new THREE.Vector3(0, 23, 0)));
  for (let k = 0; k < 2; k++) {
    const rf = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4, 1), gold);
    rf.rotation.y = Math.PI / 4; rf.scale.set(k ? 70 : 115, 14, k ? 26 : 36); rf.position.set(0, 52 + k * 14, 0); hotel.add(rf);
  }
  hotel.add(at(new THREE.Mesh(new THREE.BoxGeometry(80, 10, 26), red), new THREE.Vector3(0, 58, 0)));
  hotel.position.copy(V(ht.x, ht.y, 112));
  landmark.add(hotel);

  // 遠山（不受霧影響，淡藍灰）
  const mountMat = new THREE.MeshBasicMaterial({ color: '#9fb2c2', fog: false });
  const mountMat2 = new THREE.MeshBasicMaterial({ color: '#b6c5d1', fog: false });
  // 山稜：很多寬而低的錐體交疊，北邊（陽明山）較高
  const rm = rng(77);
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + rm() * 0.1, R = 6400 + rm() * 1400;
    // three.js +Z＝場地 −y＝北方（碼頭那一側），陽明山在北邊較高
    const h = 260 + rm() * 360 + (Math.sin(a) > 0.3 ? 420 : 0);
    const m = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 9), rm() < 0.5 ? mountMat : mountMat2);
    m.scale.set(1600 + rm() * 1600, h, 1100 + rm() * 600);
    m.position.set(Math.cos(a) * R, h / 2 - 40, Math.sin(a) * R);
    m.rotation.y = -a + (rm() - 0.5) * 0.6;
    landmark.add(m);
  }

  // 航道中的標示桿（橋前）
  for (const [x, y] of [[700, 72], [820, 40]]) {
    landmark.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.5, 8), std('#1c1f22')), V(x, y, 1.8)));
    landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.06), std('#f2c230')), V(x, y, 4.3)));
  }
  scene.add(landmark);

  // ---------- 雲 ----------
  const ct = cloudTex();
  for (let i = 0; i < 26; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: ct, fog: false, depthWrite: false, transparent: true, opacity: 0.85 + r() * 0.15 }));
    const a = r() * Math.PI * 2, R = 1800 + r() * 2600;
    const s = 380 + r() * 520;
    sp.scale.set(s, s * 0.45, 1);
    sp.position.set(Math.cos(a) * R, 420 + r() * 700, Math.sin(a) * R);
    scene.add(sp);
  }
}

/**
 * 碼頭區（依路線資料，換潮汐時重建）：浮動碼頭（水藍浮箱、木棧板）、黃色碰墊、繩索欄杆、盆栽、彩色旗桿、黃色門形框、白色鋼構引橋、停泊的船、目標桿子。
 * @returns {THREE.Group}
 */
export function buildDock(o, course) {
  const grp = new THREE.Group();
  const near = course.bankNearY ?? -4.5;
  // 依現場照片（戰略駕駛位看出去）：淺水藍色浮箱側面、木棧板甲板、水線上一排黃色方塊碰墊、
  // 內側木柱＋粗白繩垂成弧形的欄杆、圓柱形黃色高樁與門形框、盆栽、彩色旗桿
  const pontoon = std('#6fc3c0', { roughness: 0.7 }), pontoonDark = std('#3f8f95', { roughness: 0.8 });
  const deckTex = canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#9b7653'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#a57f5b' : '#93704e'; g.fillRect(0, i * 8 + 1, w, 6); }
    g.fillStyle = 'rgba(40,25,15,0.35)'; for (let i = 0; i <= 8; i++) g.fillRect(0, i * 8, w, 1);
  }, [Math.max(1, (o.dock.x1 - o.dock.x0) / 4), 1]);
  const deckMat = std('#ffffff', { map: deckTex, roughness: 0.95 });
  const dl = o.dock.x1 - o.dock.x0, W = o.dock.width, xm = (o.dock.x0 + o.dock.x1) / 2;
  // 浮動碼頭：木棧板甲板 + 淺水藍浮箱（下緣較深色、吃水線），分開不重疊
  grp.add(at(new THREE.Mesh(new THREE.BoxGeometry(dl, 0.1, W), deckMat), V(xm, -W / 2, 0.45)));
  grp.add(at(new THREE.Mesh(new THREE.BoxGeometry(dl, 0.36, W - 0.04), pontoon), V(xm, -W / 2, 0.21)));
  grp.add(at(new THREE.Mesh(new THREE.BoxGeometry(dl, 0.2, W - 0.1), pontoonDark), V(xm, -W / 2, -0.07)));
  // 黃色方塊碰墊：靠船那一面水線上，每 3 m 一塊
  {
    const xs = []; for (let x = o.dock.x0 + 1.5; x < o.dock.x1; x += 3) xs.push(x);
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.26, 0.16), std('#f4b23a', { roughness: 0.6 }), xs.length);
    xs.forEach((x, i) => { dummy.rotation.set(0, 0, 0); dummy.position.copy(V(x, 0.09, 0.12)); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); });
    grp.add(inst);
  }
  // 繫纜樁（藍色）
  {
    const xs = []; for (let x = o.dock.x0 + 3; x <= o.dock.x1; x += 6) xs.push(x);
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.13, 0.28, 10), std('#2f6fb3'), xs.length);
    xs.forEach((x, i) => { dummy.position.copy(V(x, -0.45, 0.64)); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); });
    grp.add(inst);
  }
  // 碼頭內側欄杆：深色木柱（圓頂）＋粗白繩垂成弧形
  {
    const xs = []; for (let x = o.dock.x0 + 1; x <= o.dock.x1 - 1; x += 2.5) xs.push(x);
    const yR = -W + 0.15, top = 1.25;
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.09, top - 0.5, 10), std('#5a3f2c', { roughness: 0.7 }), xs.length);
    const knobs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 10, 8), std('#4a3324', { roughness: 0.6 }), xs.length);
    const ropeMat = std('#f6f3ea', { roughness: 0.9 });
    xs.forEach((x, i) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.copy(V(x, yR, (top + 0.5) / 2)); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(V(x, yR, top + 0.03)); dummy.updateMatrix(); knobs.setMatrixAt(i, dummy.matrix);
      if (i < xs.length - 1) {
        const x2 = xs[i + 1], pts = [];
        for (let k = 0; k <= 8; k++) { const t = k / 8; pts.push(V(x + (x2 - x) * t, yR, top - 0.1 - 0.32 * Math.sin(Math.PI * t))); }
        grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.035, 6), ropeMat));
      }
    });
    grp.add(inst, knobs);
  }
  // 盆栽（照片：碼頭上一盆盆綠色植物），避開引橋、門形框
  {
    const r = rng(77), pot = std('#5d4a3a', { roughness: 0.9 }), leaf = std('#4f8a3a', { roughness: 0.85 }), leaf2 = std('#6aa447', { roughness: 0.85 });
    const avoid = [o.gangwayX, ...(o.frames || []).map((f) => f.x)].filter((v) => v != null);
    for (let x = o.dock.x0 + 2.2; x < o.dock.x1 - 1; x += 4.2) {
      if (avoid.some((ax) => Math.abs(ax - x) < 3)) continue;
      const pg = new THREE.Group();
      pg.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.45, 12), pot), new THREE.Vector3(0, 0.22, 0)));
      for (let k = 0; k < 4; k++) {
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28 + r() * 0.18, 0), k % 2 ? leaf : leaf2);
        m.position.set((r() - 0.5) * 0.4, 0.62 + r() * 0.45, (r() - 0.5) * 0.4); pg.add(m);
      }
      pg.position.copy(V(x, -W + 0.55, 0.5)); grp.add(pg);
    }
  }
  // 彩色旗桿（照片：紫、紅、綠、藍），立在離引橋較遠那一端的內側
  {
    const far = o.gangwayX != null && Math.abs(o.gangwayX - o.dock.x0) < Math.abs(o.gangwayX - o.dock.x1) ? 1 : -1;
    const end = far > 0 ? o.dock.x1 : o.dock.x0;
    ['#7a5aa6', '#d0503c', '#4f9a52', '#3b7fd1'].forEach((c, i) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 5.5, 12), std(c, { roughness: 0.5 }));
      grp.add(at(pole, V(end - far * (1.2 + i * 2.4), -W + 0.4, 0.5 + 2.75)));
    });
  }
  // 黃色門形框（照片：圓管方框、有斜頂的框），跨在浮動碼頭上
  const yellow = std('#f2c318', { roughness: 0.55 });
  const beam = (a, b, s = 0.45) => {
    const d = new THREE.Vector3().subVectors(b, a), len = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(s / 2, s / 2, len + s * 0.5, 14), yellow);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    grp.add(m);
  };
  for (const f of o.frames || []) {
    const yA = -W + 0.25, yB = -0.25, w = 2.4, H = f.kind === 'house' ? 6.5 : 8.5; // 立在浮動碼頭上，不伸出到靠船那一面
    for (const dx of [-w, w]) {
      const a = V(f.x + dx, yA, 0.5), b = V(f.x + dx, yB, 0.5);
      beam(a, V(f.x + dx, yA, H)); beam(b, V(f.x + dx, yB, H));
      if (f.kind === 'house') { const peak = V(f.x + dx, (yA + yB) / 2, H + 2.2); beam(V(f.x + dx, yA, H), peak); beam(V(f.x + dx, yB, H), peak); }
      else beam(V(f.x + dx, yA, H), V(f.x + dx, yB, H));
    }
    beam(V(f.x - w, yA, H), V(f.x + w, yA, H)); beam(V(f.x - w, yB, H), V(f.x + w, yB, H));
    if (f.kind === 'house') beam(V(f.x - w, (yA + yB) / 2, H + 2.2), V(f.x + w, (yA + yB) / 2, H + 2.2));
  }
  // 白色鋼構引橋：從岸上步道斜斜往下接到浮動碼頭
  if (o.gangwayX != null) {
    // 引橋從岸上護岸頂部跨過水面接到凸出的浮動碼頭
    const gx = o.gangwayX, top = V(gx, near - 6.5, 3.5), bot = V(gx, -W + 0.2, 0.55);
    const steel = std('#f1f2f0', { roughness: 0.5, metalness: 0.2 });
    const d = new THREE.Vector3().subVectors(top, bot), len = d.length();
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, len), std('#c9cbc6'));
    deck.position.copy(bot).addScaledVector(d, 0.5);
    deck.lookAt(top); grp.add(deck);
    const pts = [];
    for (const side of [-0.85, 0.85]) {
      const n = 8;
      for (let i = 0; i < n; i++) {
        const a = bot.clone().addScaledVector(d, i / n).add(new THREE.Vector3(side, 0, 0)), b = bot.clone().addScaledVector(d, (i + 1) / n).add(new THREE.Vector3(side, 0, 0));
        const aT = a.clone().add(new THREE.Vector3(0, 1.1, 0)), bT = b.clone().add(new THREE.Vector3(0, 1.1, 0));
        pts.push(a, b, aT, bT, i % 2 ? a : aT, i % 2 ? bT : b, a, aT);
      }
    }
    grp.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ffffff' })));
    for (const side of [-0.85, 0.85]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len, 6), steel);
      rail.position.copy(bot).addScaledVector(d, 0.5).add(new THREE.Vector3(side, 1.1, 0));
      rail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()); grp.add(rail);
    }
  }
  // 停泊的船（白色船殼、小駕駛艙）
  for (const b of o.obstacles || []) {
    const cx = b.cx, cy = b.inner ? -W - 0.3 - b.beam / 2 : 0.3 + b.beam / 2;
    const boat = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(b.len * 0.78, 0.9, b.beam), std('#f1f1ec', { roughness: 0.5 }));
    hull.position.set(-b.len * 0.11, 0.25, 0); boat.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(b.beam / 2, b.len * 0.22, 4, 1), std('#f1f1ec', { roughness: 0.5 }));
    bow.rotation.z = -Math.PI / 2; bow.rotation.x = Math.PI / 4; bow.scale.set(1, 1, 0.65); bow.position.set(b.len * 0.39, 0.25, 0); boat.add(bow);
    boat.add(at(new THREE.Mesh(new THREE.BoxGeometry(b.len * 0.3, 0.9, b.beam * 0.75), std('#e7e9ea')), new THREE.Vector3(-b.len * 0.05, 1.15, 0)));
    boat.add(at(new THREE.Mesh(new THREE.BoxGeometry(b.len * 0.31, 0.3, b.beam * 0.77), std('#26313a', { roughness: 0.3 })), new THREE.Vector3(-b.len * 0.05, 1.3, 0)));
    boat.add(at(new THREE.Mesh(new THREE.BoxGeometry(b.len * 0.78, 0.12, b.beam + 0.02), std('#1d2c4c')), new THREE.Vector3(-b.len * 0.11, -0.12, 0)));
    boat.position.copy(V(cx, cy, 0));
    boat.rotation.y = (cx > 0 ? Math.PI : 0);
    grp.add(boat);
  }
  // 一排 6 根黃色高柱（固定浮動碼頭的樁，考試對準的參考點）：從水裡伸出、高出碼頭約 6 m，頂端有深色帽
  if (o.refPosts?.length) {
    const yellow = std('#f2c318', { roughness: 0.45 });
    const n = o.refPosts.length;
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.3, 0.3, 8, 18), yellow, n);
    const caps = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.32, 0.32, 0.18, 18), std('#2b2f33'), n);
    const hoops = new THREE.InstancedMesh(new THREE.TorusGeometry(0.42, 0.06, 8, 18), std('#7c8186', { metalness: 0.4 }), n);
    o.refPosts.forEach((p, i) => {
      dummy.rotation.set(0, 0, 0); dummy.position.copy(V(p[0], p[1], 2.4)); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(V(p[0], p[1], 6.48)); dummy.updateMatrix(); caps.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(V(p[0], p[1], 0.5)); dummy.rotation.set(Math.PI / 2, 0, 0); dummy.updateMatrix(); hoops.setMatrixAt(i, dummy.matrix);
    });
    dummy.rotation.set(0, 0, 0);
    grp.add(inst, caps, hoops);
  }
  return grp;
}

/** 浮球光暈貼圖：中間亮、左右淡出，下亮上透明（共用一張） */
let beamTex = null;
function getBeamTexture() {
  if (beamTex) return beamTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  const img = g.createImageData(64, 128);
  for (let y = 0; y < 128; y++) {
    const up = 1 - y / 127;                       // 0＝底、1＝頂（canvas 由上往下）
    const fy = Math.pow(1 - up, 1.6) * (up < 0.04 ? up / 0.04 : 1);
    for (let x = 0; x < 64; x++) {
      const dx = (x - 31.5) / 32;
      const fx = Math.exp(-dx * dx * 6);
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * fx * fy);
    }
  }
  g.putImageData(img, 0, 0);
  beamTex = new THREE.CanvasTexture(c);
  return beamTex;
}

/**
 * 浮球向上光暈：從浮球往上 h 公尺、永遠面向鏡頭的柔和光柱，遠處也看得出浮球大致位置（練習輔助）
 */
export function buildBuoyGlow(r, color, h = 10) {
  const mat = new THREE.SpriteMaterial({ color, map: getBeamTexture(), transparent: true, opacity: 0.9, depthWrite: false, fog: false });
  const beam = new THREE.Sprite(mat);
  beam.center.set(0.5, 0);
  beam.scale.set(Math.max(r * 7, 2.6), h, 1);
  beam.renderOrder = 2;
  return beam;
}

/** 浮球：白色（或紅色）圓球加頂部小提把 */
export function buildBuoy(r, color) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), std(color, { roughness: 0.45 })));
  g.add(at(new THREE.Mesh(new THREE.TorusGeometry(r * 0.25, r * 0.06, 6, 12), std('#333')), new THREE.Vector3(0, r * 1.05, 0)));
  return g;
}
