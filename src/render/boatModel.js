// 本船 3D 模型（低多邊形）：船殼、駕駛艙、方向盤、單桿、轉速表、舷外機。
// 本體座標（Three.js）：+X 右舷、+Y 上、−Z 船頭。原點在船中央水線。
// 依規格書 4.2：兩船都是右舷駕駛、側裝單桿在方向盤右側；
// 戰略：左舷艙門、寬三片擋風窗、頂棚無線電、硬頂延伸到船尾；168：右舷木框艙門、後甲板深藍遮陽篷。

import * as THREE from 'three';

const M = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...extra });

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function makeTachTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const draw = (rpm, max) => {
    const g = c.getContext('2d');
    g.fillStyle = '#111'; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ddd'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.stroke();
    const a0 = Math.PI * 0.75, span = Math.PI * 1.5;
    g.lineWidth = 2;
    for (let i = 0; i <= 7; i++) {
      const a = a0 + span * i / 7;
      g.strokeStyle = i >= 6 ? '#e44' : '#eee';
      g.beginPath(); g.moveTo(64 + Math.cos(a) * 46, 64 + Math.sin(a) * 46); g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56); g.stroke();
      g.fillStyle = '#eee'; g.font = '12px sans-serif'; g.textAlign = 'center';
      g.fillText(String(i), 64 + Math.cos(a) * 36, 68 + Math.sin(a) * 36);
    }
    // 1800 rpm 刻度標記（口訣：倒車加油 1800）
    const a18 = a0 + span * 1.8 / 7;
    g.strokeStyle = '#f5c400'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(64 + Math.cos(a18) * 50, 64 + Math.sin(a18) * 50); g.lineTo(64 + Math.cos(a18) * 58, 64 + Math.sin(a18) * 58); g.stroke();
    const a = a0 + span * Math.min(rpm, 7000) / 7000;
    g.strokeStyle = '#ff5a3c'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(a) * 50, 64 + Math.sin(a) * 50); g.stroke();
    g.fillStyle = '#bbb'; g.font = '10px sans-serif'; g.fillText('×1000 rpm', 64, 100);
    tex.needsUpdate = true;
  };
  draw(700, 6000);
  return { tex, draw };
}

/**
 * @param {object} boat  data/boats.json 的一艘（加上 key）
 * @returns {{group, eye:THREE.Vector3, wheel:THREE.Object3D, lever:THREE.Object3D, outboard:THREE.Object3D, tach:{draw:Function}, aimRef:THREE.Vector3}}
 */
export function buildBoat(boat, key) {
  const L = boat.L, B = boat.B, isStrategy = key === 'strategy';
  const g = new THREE.Group();
  const white = M('#f2f3ef'), hullLow = M(isStrategy ? '#1f2f4a' : '#f0eee6'), stripe = M(isStrategy ? '#e9ecef' : '#8a3a24');
  const dark = M('#2b3438'), deckMat = M('#c9cdc7'), wood = M('#6b4a2e'), metal = M('#c0c6ca', { metalness: 0.6, roughness: 0.35 });

  // 船殼（擠出成形：船頭尖、船尾方）
  const shape = new THREE.Shape();
  const sh = L / 2 - B * 0.9;
  shape.moveTo(0, L / 2); shape.lineTo(B / 2, sh); shape.lineTo(B / 2, -L / 2); shape.lineTo(-B / 2, -L / 2); shape.lineTo(-B / 2, sh); shape.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.2, bevelEnabled: false });
  const hull = new THREE.Mesh(hullGeo, [deckMat, hullLow]);
  hull.rotation.x = -Math.PI / 2; hull.position.y = -0.3;
  g.add(hull);
  // 舷側上緣白色帶
  const rail = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.35, bevelEnabled: false }), [white, isStrategy ? white : stripe]);
  rail.rotation.x = -Math.PI / 2; rail.position.y = 0.6;
  rail.scale.set(1.001, 1.001, 1);
  g.add(rail);
  // 甲板內凹（座艙地板）
  const floorY = 0.55;
  g.add(box(B - 0.4, 0.05, L * 0.62, deckMat, 0, floorY, L * 0.12));

  // 駕駛艙
  const cf = -L * 0.2;                   // 艙前緣（Z）
  const cr = isStrategy ? L * 0.1 : L * 0.08; // 艙後緣
  const cw = B - 0.25, roofY = 2.45, sillY = 1.45;
  const cd = cr - cf;
  // 前方下牆（儀表板外側）、側牆下半、頂棚
  g.add(box(cw, sillY - 0.95, 0.12, white, 0, (sillY + 0.95) / 2, cf));
  g.add(box(0.1, sillY - 0.95, cd, white, -cw / 2, (sillY + 0.95) / 2, cf + cd / 2));
  g.add(box(0.1, sillY - 0.95, cd, white, cw / 2, (sillY + 0.95) / 2, cf + cd / 2));
  const roofLen = isStrategy ? (L / 2 - 0.6) - cf : cd + 0.3;
  g.add(box(cw + 0.2, 0.12, roofLen, white, 0, roofY, cf + roofLen / 2 - 0.15));
  // 擋風窗框：兩側立柱 + 中央兩根窗框
  const pillar = isStrategy ? 0.09 : 0.12;
  for (const x of [-cw / 2 + 0.05, cw / 2 - 0.05]) g.add(box(pillar, roofY - sillY, 0.1, white, x, (roofY + sillY) / 2, cf));
  const mull = isStrategy ? [-cw / 6, cw / 6] : [0];
  for (const x of mull) g.add(box(0.06, roofY - sillY, 0.08, dark, x, (roofY + sillY) / 2, cf - 0.02));
  // 側窗後柱與後牆（留門口）
  for (const x of [-cw / 2, cw / 2]) g.add(box(0.1, roofY - sillY, 0.1, white, x, (roofY + sillY) / 2, cr));
  const doorSide = isStrategy ? -1 : 1; // 戰略左舷門、168 右舷門
  g.add(box(0.1, roofY - 0.95, 0.9, isStrategy ? white : wood, doorSide * cw / 2, (roofY + 0.95) / 2, cr - 0.45 - 0.4));
  g.add(box(cw * 0.55, roofY - 0.95, 0.08, white, -doorSide * cw * 0.2, (roofY + 0.95) / 2, cr));
  // 頂棚雷達罩
  const radar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.22, 16), white);
  radar.position.set(0, roofY + 0.18, cf + (isStrategy ? 1.2 : 0.5));
  g.add(radar);
  // 戰略：硬頂延伸的支柱；168：後甲板深藍遮陽篷
  if (isStrategy) {
    for (const x of [-cw / 2 + 0.1, cw / 2 - 0.1]) g.add(box(0.06, roofY - floorY, 0.06, metal, x, (roofY + floorY) / 2, L / 2 - 0.9));
    g.add(box(0.42, 0.11, 0.16, dark, 0.1, roofY - 0.09, cf + 0.12)); // 頂棚無線電
  } else {
    const bim = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.05, L * 0.3), M('#1d2c5a'));
    bim.position.set(0, 2.25, cr + L * 0.17);
    g.add(bim);
    for (const z of [cr + 0.2, cr + L * 0.31]) for (const x of [-cw / 2, cw / 2]) g.add(box(0.04, 2.25 - floorY, 0.04, metal, x, (2.25 + floorY) / 2, z));
  }

  // 儀表板
  const dashZ = cf + 0.35;
  g.add(box(cw - 0.15, 0.12, 0.5, dark, 0, sillY - 0.02, dashZ));
  const helmX = boat.helmEye.x;
  g.add(box(0.75, 0.55, 0.12, isStrategy ? wood : white, helmX - 0.05, sillY - 0.3, dashZ + 0.25));
  // 轉速表：168 在駕駛正前方（對準參考物），戰略在右側
  const tach = makeTachTexture();
  const tachMesh = new THREE.Mesh(new THREE.CircleGeometry(0.075, 32), new THREE.MeshBasicMaterial({ map: tach.tex }));
  const tachX = isStrategy ? helmX + 0.3 : helmX;
  tachMesh.position.set(tachX, sillY + 0.045, dashZ + 0.1);
  tachMesh.rotation.x = -0.9;
  g.add(tachMesh);
  // 魚探螢幕（戰略）
  if (isStrategy) { const scr = box(0.32, 0.22, 0.04, M('#0d1418', { roughness: 0.2 }), helmX - 0.35, sillY + 0.1, dashZ + 0.05); scr.rotation.x = -0.4; g.add(scr); }

  // 方向盤
  const wheel = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.018, 8, 32), dark);
  wheel.add(rim);
  for (let i = 0; i < 3; i++) {
    const sp = box(0.012, 0.18, 0.012, metal, 0, 0.09, 0);
    const holder = new THREE.Group(); holder.rotation.z = i * Math.PI * 2 / 3; holder.add(sp); wheel.add(holder);
  }
  const knob = box(0.04, 0.04, 0.04, M('#ad2a8d'), 0, 0.18, 0.01); wheel.add(knob);
  const wheelMount = new THREE.Group();
  wheelMount.position.set(helmX, sillY - 0.12, dashZ + 0.5);
  wheelMount.rotation.x = -0.55;
  wheelMount.add(wheel);
  g.add(wheelMount);

  // 側裝單桿（方向盤右側）
  const lever = new THREE.Group();
  lever.add(box(0.04, 0.32, 0.04, dark, 0, 0.16, 0));
  lever.add(box(0.1, 0.05, 0.05, dark, 0, 0.32, 0));
  const leverBase = box(0.14, 0.18, 0.2, dark, helmX + 0.42, sillY - 0.25, dashZ + 0.75);
  lever.position.set(helmX + 0.42, sillY - 0.16, dashZ + 0.75);
  g.add(leverBase, lever);

  // 舷外機
  const outboard = new THREE.Group();
  outboard.add(box(0.55, 0.75, 0.6, M(isStrategy ? '#4b4f57' : '#5a5f66'), 0, 0.85, 0.25));
  outboard.add(box(0.18, 0.9, 0.22, M('#3a3d42'), 0, 0.05, 0.3));
  outboard.position.set(0, 0, L / 2 + 0.05);
  g.add(outboard);

  // 船頭欄杆、船頭樁
  const railMat = metal;
  for (const sgn of [-1, 1]) {
    const pts = [new THREE.Vector3(sgn * (B / 2 - 0.15), 1.25, -sh + 0.2), new THREE.Vector3(sgn * 0.3, 1.25, -L / 2 + 0.6)];
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(pts[0], pts[1]), 1, 0.02, 6), railMat);
    g.add(tube);
  }
  g.add(box(0.06, 0.15, 0.06, metal, 0, 1.0, -L / 2 + 0.7));

  // 艙內補光，避免從內側看頂棚、牆面一片黑
  const cabinLight = new THREE.PointLight('#ffffff', 2.2, 5, 1.5);
  cabinLight.position.set(0, roofY - 0.3, cf + 0.9);
  g.add(cabinLight);

  const eye = new THREE.Vector3(helmX, floorY + boat.helmEye.z, dashZ + 0.95);
  const aimRef = isStrategy ? new THREE.Vector3(0, 0.9, -L / 2) : tachMesh.position.clone();
  return { group: g, eye, wheel, lever, outboard, tach, aimRef };
}
