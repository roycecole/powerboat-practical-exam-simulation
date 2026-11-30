// 第一人稱 3D 場景（Three.js）。
// 座標換算：Three.js X＝場地 x，Y＝高度，Z＝−場地 y。船航向 h → rotation.y = −h。
// 場景依現場照片：北岸（碼頭側）大直住宅大樓，南岸草皮堤防、橘色護欄與高架道路；
// 下游（+x）大直橋（白色單拱、紅色鋼索）、細長高樓、劍潭山上的圓山大飯店；上游（−x）麥帥橋與高樓。

import * as THREE from 'three';
import { buildBoat } from './boatModel.js';
import { groundVelocity } from '../physics/vessel.js';
import { buildEnvironment, buildDock, buildBuoy } from './environment3d.js';
import { createVr } from './vr.js';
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

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} course  data/course.json（地標位置）
 */
export function createScene3D(canvas, course) {
  // 對數深度緩衝：近處座艙 5 cm、遠處山 7 km 同時不會深度打架（破圖）
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const skyTop = new THREE.Color('#6fa3d8'), skyHorizon = new THREE.Color('#d9e8f2');
  scene.background = skyHorizon;
  scene.fog = new THREE.Fog(skyHorizon, 700, 5200);

  // 天空
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: skyTop }, bottom: { value: skyHorizon } },
    vertexShader: 'varying float vH; void main(){ vH = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float vH; void main(){ float t = clamp(vH*2.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, t), 1.0); }',
  }));
  sky.material.depthTest = false; sky.renderOrder = -2;
  scene.add(sky);

  // 光：白天晴天，太陽在南方偏高
  scene.add(new THREE.HemisphereLight('#e8f1fb', '#c9c4b4', 1.0));
  const sun = new THREE.DirectionalLight('#fff6e6', 1.6);
  sun.position.set(-150, 500, -520);
  scene.add(sun);

  // 水面
  const nTex = waterNormal();
  nTex.repeat.set(220, 30);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(4400, 600), new THREE.MeshStandardMaterial({ color: '#4a737d', roughness: 0.22, metalness: 0.05, normalMap: nTex, normalScale: new THREE.Vector2(0.55, 0.55) }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, 0, -70);
  water.renderOrder = -1;
  scene.add(water);

  buildEnvironment(scene, course);

  // 碼頭與浮球（依路線資料建立，換潮汐時重建）
  let courseGroup = null;
  function buildCourse(route) {
    if (courseGroup) scene.remove(courseGroup);
    courseGroup = new THREE.Group();
    const o = route.obj;
    courseGroup.add(buildDock(o, course));
    buoyMeshes = [];
    for (const b of o.buoys) {
      const m = buildBuoy(Math.max(b.r, 0.3), b.red ? '#e2402f' : '#f4efe6');
      m.position.copy(V(b.p[0], b.p[1], 0.05)); courseGroup.add(m); buoyMeshes.push(m);
    }
    const mob = buildBuoy(Math.max(o.mobR, 0.25), '#f07a35');
    mob.position.copy(V(o.M[0], o.M[1], 0.05)); courseGroup.add(mob); buoyMeshes.push(mob);
    scene.add(courseGroup);
  }
  let buoyMeshes = [];
  // 前纜、後纜（白色纜繩）
  // 每條 12 段細圓柱（直徑約 2.5 cm），每幀更新位置
  const ropeMat = std('#efeadb', { roughness: 0.9 });
  const ropes = [0, 1].map(() => {
    const m = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.013, 0.013, 1, 6), ropeMat, 12);
    m.frustumCulled = false; m.visible = false; scene.add(m); return m;
  });
  const ropeTmp = new THREE.Object3D(), ropeA = new THREE.Vector3(), ropeB = new THREE.Vector3(), ropeUp = new THREE.Vector3(0, 1, 0);

  // 本船
  let boatParts = null, boatKey = null;
  function setBoat(boat, key) {
    if (boatParts) scene.remove(boatParts.group);
    boatParts = buildBoat(boat, key);
    boatKey = key;
    scene.add(boatParts.group);
    boatParts.group.add(camera);
  }

  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 16000);
  const rig = new THREE.Group(); // WebXR 頭部原點
  const vr = createVr(renderer);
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
    camera.fov = camera.aspect < 1 ? 70 : 68; // 手機直向：視野不要太高，擋風窗看出去的範圍才夠大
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
    // 保持直線平衡前進：船頭上揚、轉彎側傾、浪的晃動都壓小，第一人稱地平線穩定
    const hump = kn < 4 ? kn / 4 * 0.8 : kn < 14 ? 0.8 + (kn - 4) / 10 * 1.4 : Math.max(0.8, 2.2 - (kn - 14) * 0.12);
    const g = boatParts.group;
    g.position.copy(V(s.x, s.y, 0.015 * Math.sin(t * 1.6) + 0.008 * Math.sin(t * 2.7)));
    g.rotation.order = 'YXZ';
    g.rotation.y = -s.h * D2R;
    g.rotation.x = (hump + 0.12 * Math.sin(t * 1.3)) * D2R;
    g.rotation.z = clamp(-s.r * s.u * 0.6, -2.5, 2.5) * D2R + 0.15 * Math.sin(t * 1.1) * D2R;
    buoyMeshes.forEach((m, i) => { m.position.y = 0.05 + 0.04 * Math.sin(t * 1.8 + i); });

    // 繫纜：碼頭繫纜樁到船上纜樁，鬆的時候往下垂，拉緊時接近直線
    for (let i = 0; i < 2; i++) {
      const l = world.lines?.[i], rope = ropes[i];
      rope.visible = !!(l && l.attached);
      if (!rope.visible) continue;
      const f = [Math.sin(s.h * D2R), Math.cos(s.h * D2R)], st = [Math.cos(s.h * D2R), -Math.sin(s.h * D2R)];
      const P = [s.x + f[0] * l.xb + st[0] * l.yb, s.y + f[1] * l.xb + st[1] * l.yb];
      const span = Math.hypot(P[0] - l.A[0], P[1] - l.A[1]), sag = Math.max(0.05, (l.len - span) * 0.8 + 0.05);
      const at = (u, out) => out.copy(V(l.A[0] + (P[0] - l.A[0]) * u, l.A[1] + (P[1] - l.A[1]) * u, 0.55 + (boatParts.gunY - 0.55) * u - sag * 4 * u * (1 - u)));
      for (let k = 0; k < 12; k++) {
        at(k / 12, ropeA); at((k + 1) / 12, ropeB);
        const d = ropeB.clone().sub(ropeA), len = d.length();
        ropeTmp.position.copy(ropeA).addScaledVector(d, 0.5);
        ropeTmp.quaternion.setFromUnitVectors(ropeUp, d.normalize());
        ropeTmp.scale.set(1, len, 1); ropeTmp.updateMatrix();
        rope.setMatrixAt(k, ropeTmp.matrix);
      }
      rope.instanceMatrix.needsUpdate = true;
    }

    // 方向盤、單桿、舷外機、轉速表
    boatParts.wheel.rotation.z = -controls.wheel * Math.PI * 2;
    boatParts.lever.rotation.x = -controls.lever * 0.7;
    boatParts.outboard.rotation.y = world.last.rudder;
    if (t - lastTach > 0.1) {
      lastTach = t; boatParts.tach.draw(engine.rpm);
      const vg = world.moored ? [0, 0] : groundVelocity(world.vessel, world.last.current);
      boatParts.speedo.draw(Math.hypot(vg[0], vg[1]) / 0.5144);
    }

    // VR：頭部固定在駕駛座眼睛位置
    if (vr.state.mode === 'xr') {
      if (rig.parent !== g) g.add(rig);
      rig.position.copy(boatParts.eye);
      if (camera.parent !== rig) { rig.add(camera); camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0); }
      renderer.render(scene, camera);
      return;
    }
    if (vr.state.mode === 'stereo') {
      if (camera.parent !== g) g.add(camera);
      camera.position.copy(boatParts.eye);
      const hq = vr.headQuaternion();
      if (hq) camera.quaternion.copy(hq); else camera.rotation.set(look.pitch, 0, 0);
      vr.renderStereo(scene, camera, width, height);
      return;
    }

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
      const back = look.view === 'back';
      // 回頭看：轉身走到艙門口、靠船中心線，視線放平：船尾（舷外機）上方看得到最高大樓
      if (back) eye.copy(boatParts.backEye);
      camera.position.copy(eye);
      camera.rotation.set((back ? 0.0 : look.pitch) + look.pitchOffset, look.yaw, 0);
    }
    renderer.render(scene, camera);
  }

  /** 對準輔助：船中心線正前方遠處在畫面上的 x（像素），看不到時回傳 null */
  function aimScreenX(world) {
    if ((look.view !== 'front' && look.view !== 'back') || !boatParts) return null;
    const s = world.vessel, k = look.view === 'back' ? -800 : 800; // 回頭看時：船尾中心線往後
    const p = V(s.x + Math.sin(s.h * D2R) * k, s.y + Math.cos(s.h * D2R) * k, 2).project(camera);
    if (p.z > 1 || Math.abs(p.x) > 1) return null;
    return (p.x * 0.5 + 0.5) * width;
  }

  return {
    update, buildCourse, aimScreenX, resize, vr,
    /** 主迴圈交給 renderer（進入 WebXR 時瀏覽器的 requestAnimationFrame 會停） */
    setLoop(fn) { renderer.setAnimationLoop(fn); },
    setView(v) { look.view = v; look.yawOffset = 0; look.pitchOffset = 0; if (v === 'chase') chaseInit = false; },
    get view() { return look.view; },
    lookDrag(dx, dy) { look.yawOffset = clamp(look.yawOffset - dx * 0.005, -Math.PI, Math.PI); look.pitchOffset = clamp(look.pitchOffset - dy * 0.004, -0.6, 0.5); },
    lookReset() { look.yawOffset = 0; look.pitchOffset = 0; },
  };
}
