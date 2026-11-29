// 第一人稱 3D 場景（Three.js）。
// 座標換算：Three.js X＝場地 x，Y＝高度，Z＝−場地 y。船航向 h → rotation.y = −h。
// 場景依現場照片：北岸（碼頭側）大直住宅大樓，南岸草皮堤防、橘色護欄與高架道路；
// 下游（+x）大直橋（白色單拱、紅色鋼索）、細長高樓、劍潭山上的圓山大飯店；上游（−x）麥帥橋與高樓。

import * as THREE from 'three';
import { buildBoat } from './boatModel.js';
import { D2R, KN, clamp } from '../util/math.js';

const V = (x, y, h = 0) => new THREE.Vector3(x, h, -y);
const at = (obj, v) => { obj.position.copy(v); return obj; };
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...extra });

function rng(seed) { let t = seed; return () => { t = (t * 1664525 + 1013904223) % 4294967296; return t / 4294967296; }; }

function waterNormal(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const waves = [[3, 1, 0.9, 0.3], [1, 4, 0.6, 1.7], [5, 3, 0.35, 2.4], [7, -2, 0.25, 0.8], [2, -5, 0.3, 4.1], [9, 6, 0.15, 5.2]];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let dx = 0, dy = 0;
    for (const [kx, ky, a, ph] of waves) {
      const arg = (kx * i + ky * j) / size * Math.PI * 2 + ph;
      const c = Math.cos(arg) * a;
      dx += c * kx; dy += c * ky;
    }
    const n = new THREE.Vector3(-dx * 0.08, -dy * 0.08, 1).normalize();
    const o = (j * size + i) * 4;
    data[o] = (n.x * 0.5 + 0.5) * 255; data[o + 1] = (n.y * 0.5 + 0.5) * 255; data[o + 2] = (n.z * 0.5 + 0.5) * 255; data[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function bankMesh(points, mat) {
  // points：[場地 y, 高度]；沿 x 方向擠出 6000 m
  const s = new THREE.Shape();
  points.forEach(([y, h], i) => (i ? s.lineTo(y, h) : s.moveTo(y, h)));
  const geo = new THREE.ExtrudeGeometry(s, { depth: 6000, bevelEnabled: false });
  const m = new THREE.Mesh(geo, mat);
  m.rotation.y = Math.PI / 2; // shape (u=場地 y, v=高度, d) → (d, v, −u)
  m.position.x = -3000;
  return m;
}

export function createScene3D(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const skyTop = new THREE.Color('#6fa3d8'), skyHorizon = new THREE.Color('#d9e8f2');
  scene.background = skyHorizon;
  scene.fog = new THREE.Fog(skyHorizon, 400, 3200);

  // 天空
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: skyTop }, bottom: { value: skyHorizon } },
    vertexShader: 'varying float vH; void main(){ vH = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float vH; void main(){ float t = clamp(vH*2.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, t), 1.0); }',
  }));
  scene.add(sky);

  // 光：白天晴天，太陽在南方偏高
  scene.add(new THREE.HemisphereLight('#e8f1fb', '#c9c4b4', 1.0));
  const sun = new THREE.DirectionalLight('#fff6e6', 1.6);
  sun.position.set(-150, 500, -520);
  scene.add(sun);

  // 水面
  const nTex = waterNormal();
  nTex.repeat.set(300, 90);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 1800), new THREE.MeshStandardMaterial({ color: '#4f7a84', roughness: 0.22, metalness: 0.05, normalMap: nTex, normalScale: new THREE.Vector2(0.55, 0.55) }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, 0, -70);
  scene.add(water);

  const grass = std('#7fa36a'), concrete = std('#a7a69c'), road = std('#8e939a');
  // 北岸（碼頭側）：護坡 + 草皮
  scene.add(bankMesh([[-4.5, -1], [-4.5, 0.2], [-11, 4.5], [-11, -1]], concrete));
  scene.add(bankMesh([[-11, -1], [-11, 4.5], [-600, 4.5], [-600, -1]], grass));
  // 南岸：護坡 + 草皮堤防
  scene.add(bankMesh([[146, -1], [146, 0.2], [153, 4.8], [153, -1]], concrete));
  scene.add(bankMesh([[153, -1], [153, 4.8], [700, 4.8], [700, -1]], grass));

  const r = rng(42);
  const dummy = new THREE.Object3D();
  // 南岸堤頂橘色護欄
  {
    const n = 400, inst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.28, 0.7, 4), std('#f08a2c'), n);
    for (let i = 0; i < n; i++) { dummy.position.copy(V(-600 + i * 3, 156, 5.15)); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); }
    scene.add(inst);
  }
  // 南岸高架道路
  scene.add(at(new THREE.Mesh(new THREE.BoxGeometry(6000, 1.6, 22), road), V(0, 235, 14)));
  {
    const n = 200, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 10, 2), road, n);
    for (let i = 0; i < n; i++) { dummy.position.copy(V(-3000 + i * 30, 235, 9)); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); }
    scene.add(inst);
  }
  // 樹
  {
    const n = 260, inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), std('#4f7d45'), n);
    for (let i = 0; i < n; i++) {
      const north = i % 2 === 0;
      const y = north ? -25 - r() * 50 : 165 + r() * 50;
      const s = 2.5 + r() * 2.5;
      dummy.position.copy(V(-1200 + r() * 2400, y, (north ? 4.5 : 4.8) + s * 0.8)); dummy.scale.set(s, s * 1.1, s); dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
    }
    scene.add(inst);
  }
  // 建築群
  const buildings = (count, yMin, yMax, hMin, hMax, palette, seed) => {
    const rr = rng(seed), inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std('#ffffff'), count);
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const w = 18 + rr() * 22, d = 18 + rr() * 22, h = hMin + rr() * (hMax - hMin);
      dummy.position.copy(V(-1800 + rr() * 3600, yMin + rr() * (yMax - yMin), h / 2)); dummy.scale.set(w, h, d); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix); inst.setColorAt(i, col.set(palette[Math.floor(rr() * palette.length)]));
    }
    scene.add(inst);
  };
  buildings(90, -110, -500, 25, 95, ['#d9cbb4', '#c7b9a6', '#e2dccf', '#b8a48d', '#cfc7bd'], 7);
  buildings(70, 300, 800, 20, 70, ['#cfd3d6', '#bfc6cc', '#d7d1c4', '#aab3ba'], 9);

  // 地標
  const landmark = new THREE.Group();
  // 大直橋（下游）：橋面 + 白色單拱 + 紅色鋼索
  const bx = 800;
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(20, 1.4, 270), road), V(bx, 75, 10)));
  const archPts = [];
  for (let i = 0; i <= 24; i++) { const t = i / 24; archPts.push(V(bx + 6 * Math.sin(t * Math.PI), -20 + t * 190, 10 + 70 * Math.sin(t * Math.PI))); }
  const archCurve = new THREE.CatmullRomCurve3(archPts);
  landmark.add(new THREE.Mesh(new THREE.TubeGeometry(archCurve, 40, 1.4, 8), std('#f4f4f2')));
  const cablePts = [];
  for (let i = 1; i < 12; i++) { const t = i / 12, p = archCurve.getPoint(t); cablePts.push(p, new THREE.Vector3(bx, 10.7, p.z)); }
  landmark.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(cablePts), new THREE.LineBasicMaterial({ color: '#c8333a' })));
  // 下游細長高樓（推定為最高大樓）
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(26, 170, 26), std('#8d9aa3')), V(1300, 240, 85)));
  // 圓山大飯店（劍潭山）
  const hill = new THREE.Mesh(new THREE.ConeGeometry(260, 95, 24), std('#557a48'));
  hill.position.copy(V(2300, -420, 47)); landmark.add(hill);
  const hotel = new THREE.Mesh(new THREE.BoxGeometry(130, 40, 45), std('#b8362a'));
  hotel.position.copy(V(2300, -420, 112)); landmark.add(hotel);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(80, 22, 4), std('#c9a23a'));
  roof.position.copy(V(2300, -420, 143)); roof.rotation.y = Math.PI / 4; roof.scale.set(1.3, 1, 0.55); landmark.add(roof);
  // 上游：麥帥橋與高樓
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(22, 1.6, 300), road), V(-1100, 75, 12)));
  for (let i = 0; i < 6; i++) landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(3, 12, 3), road), V(-1100, -40 + i * 45, 6)));
  landmark.add(at(new THREE.Mesh(new THREE.BoxGeometry(30, 150, 30), std('#9aa6ae')), V(-1600, 60, 75)));
  scene.add(landmark);

  // 碼頭與浮球（依路線資料建立，換潮汐時重建）
  let courseGroup = null;
  function buildCourse(route) {
    if (courseGroup) scene.remove(courseGroup);
    courseGroup = new THREE.Group();
    const o = route.obj;
    const dl = o.dock.x1 - o.dock.x0;
    courseGroup.add(at(new THREE.Mesh(new THREE.BoxGeometry(dl, 0.6, o.dock.width), std('#6e5140')), V((o.dock.x0 + o.dock.x1) / 2, -o.dock.width / 2, 0.25)));
    courseGroup.add(at(new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 4.5), std('#8b8f93')), V(o.dock.x0 + dl * 0.4, -5.2, 1.8)));
    const piles = [];
    for (let x = o.dock.x0 + 5; x <= o.dock.x1; x += 15) piles.push(x);
    const pileInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.28, 6, 12), std('#e0b200'), piles.length);
    piles.forEach((x, i) => { dummy.position.copy(V(x, -2.4, 2)); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pileInst.setMatrixAt(i, dummy.matrix); });
    courseGroup.add(pileInst);
    const bolls = [];
    for (let x = o.dock.x0 + 2; x <= o.dock.x1; x += 6) bolls.push(x);
    const bInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.15, 0.3, 8), std('#2f6fb3'), bolls.length);
    bolls.forEach((x, i) => { dummy.position.copy(V(x, -0.5, 0.7)); dummy.updateMatrix(); bInst.setMatrixAt(i, dummy.matrix); });
    courseGroup.add(bInst);
    // 目標桿子：白桿紅頂
    courseGroup.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 8), std('#f4f4f2')), V(o.pole[0], o.pole[1] - 0.3, 1.8)));
    courseGroup.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), std('#cf3a2b')), V(o.pole[0], o.pole[1] - 0.3, 3.15)));
    // 浮球
    buoyMeshes = [];
    for (const b of o.buoys) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(Math.max(b.r, 0.3), 16, 12), std(b.red ? '#e2402f' : '#f4efe6', { roughness: 0.5 }));
      m.position.copy(V(b.p[0], b.p[1], 0.05)); courseGroup.add(m); buoyMeshes.push(m);
    }
    const mob = new THREE.Mesh(new THREE.SphereGeometry(Math.max(o.mobR, 0.25), 16, 12), std('#f07a35', { roughness: 0.5 }));
    mob.position.copy(V(o.M[0], o.M[1], 0.05)); courseGroup.add(mob); buoyMeshes.push(mob);
    scene.add(courseGroup);
  }
  let buoyMeshes = [];

  // 本船
  let boatParts = null, boatKey = null;
  function setBoat(boat, key) {
    if (boatParts) scene.remove(boatParts.group);
    boatParts = buildBoat(boat, key);
    boatKey = key;
    scene.add(boatParts.group);
    boatParts.group.add(camera);
  }

  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 8000);
  camera.rotation.order = 'YXZ';
  const look = { view: 'front', yaw: 0, pitch: -0.17, yawOffset: 0, pitchOffset: 0 };
  const VIEW_YAW = { front: 0, left: Math.PI / 2, right: -Math.PI / 2, back: Math.PI, chase: 0 };
  const chase = new THREE.Vector3();
  let chaseInit = false;
  let width = 1, height = 1;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 900 ? 1.5 : 2);
    width = canvas.clientWidth || 1; height = canvas.clientHeight || 1;
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = camera.aspect < 1 ? 80 : 68;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  let t = 0, lastTach = 0;
  function update(world, dt) {
    t += dt;
    const { vessel: s, boat, controls, engine } = world;
    if (!boatParts || boatKey !== world.boatKey) setBoat(boat, world.boatKey);
    nTex.offset.x += dt * 0.004 + world.last.current[0] * dt / 20;
    nTex.offset.y += dt * 0.002 + world.last.current[1] * dt / 20;

    // 船姿：浪的起伏、速度造成的船頭上揚、轉彎側傾（純視覺）
    const kn = Math.abs(s.u) / KN;
    const hump = kn < 4 ? kn / 4 * 1.5 : kn < 14 ? 1.5 + (kn - 4) / 10 * 3 : Math.max(1.5, 4.5 - (kn - 14) * 0.25);
    const g = boatParts.group;
    g.position.copy(V(s.x, s.y, 0.04 * Math.sin(t * 1.6) + 0.02 * Math.sin(t * 2.7)));
    g.rotation.order = 'YXZ';
    g.rotation.y = -s.h * D2R;
    g.rotation.x = (hump + 0.4 * Math.sin(t * 1.3)) * D2R;
    g.rotation.z = clamp(-s.r * s.u * 1.6, -8, 8) * D2R + 0.6 * Math.sin(t * 1.1) * D2R;
    buoyMeshes.forEach((m, i) => { m.position.y = 0.05 + 0.04 * Math.sin(t * 1.8 + i); });

    // 方向盤、單桿、舷外機、轉速表
    boatParts.wheel.rotation.z = -controls.wheel * Math.PI * 2;
    boatParts.lever.rotation.x = -controls.lever * 0.7;
    boatParts.outboard.rotation.y = world.last.rudder;
    if (t - lastTach > 0.1) { lastTach = t; boatParts.tach.draw(engine.rpm, boat.maxRpm); }

    // 視角
    const targetYaw = VIEW_YAW[look.view] + look.yawOffset;
    look.yaw += (targetYaw - look.yaw) * Math.min(1, dt * 6);
    if (look.view === 'chase') {
      if (camera.parent !== scene) scene.add(camera);
      const f = new THREE.Vector3(Math.sin(s.h * D2R), 0, -Math.cos(s.h * D2R));
      const want = V(s.x, s.y, 7).sub(f.clone().multiplyScalar(22));
      if (!chaseInit) { chase.copy(want); chaseInit = true; } else chase.lerp(want, Math.min(1, dt * 3));
      camera.position.copy(chase);
      camera.lookAt(V(s.x, s.y, 1.5).add(f.multiplyScalar(6)));
    } else {
      if (camera.parent !== g) g.add(camera);
      const eye = boatParts.eye.clone();
      if (look.view === 'back') eye.z += 0.6; // 回頭看時站起轉身
      camera.position.copy(eye);
      camera.rotation.set(look.pitch + look.pitchOffset, look.yaw, 0);
    }
    renderer.render(scene, camera);
  }

  /** 對準輔助：船中心線正前方遠處在畫面上的 x（像素），看不到時回傳 null */
  function aimScreenX(world) {
    if (look.view !== 'front' || !boatParts) return null;
    const s = world.vessel;
    const p = V(s.x + Math.sin(s.h * D2R) * 800, s.y + Math.cos(s.h * D2R) * 800, 2).project(camera);
    if (p.z > 1 || Math.abs(p.x) > 1) return null;
    return (p.x * 0.5 + 0.5) * width;
  }

  return {
    update, buildCourse, aimScreenX, resize,
    setView(v) { look.view = v; look.yawOffset = 0; look.pitchOffset = 0; if (v === 'chase') chaseInit = false; },
    get view() { return look.view; },
    lookDrag(dx, dy) { look.yawOffset = clamp(look.yawOffset - dx * 0.005, -Math.PI, Math.PI); look.pitchOffset = clamp(look.pitchOffset - dy * 0.004, -0.6, 0.5); },
    lookReset() { look.yawOffset = 0; look.pitchOffset = 0; },
  };
}
