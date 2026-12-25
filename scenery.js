// Sky, sun, haze, rocks, mesas, bushes, dust particles.
import * as THREE from './three.module.js';
import { groundY, centreX, lateralOffset, STAGE_LENGTH, CORRIDOR } from './track.js';
import { mulberry32, clamp } from './util.js';

export const SUN_DIR = new THREE.Vector3(-0.62, 0.30, 0.72).normalize();

const SKY_FRAG = `
  uniform vec3 topColor, midColor, horizonColor, groundColor, sunColor, sunDir;
  uniform float time, cloudAmount;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.20, h));
    col = mix(col, topColor, smoothstep(0.13, 0.72, h));
    col = mix(col, groundColor, smoothstep(0.0, -0.05, h));

    float sd = max(dot(d, normalize(sunDir)), 0.0);
    col += sunColor * pow(sd, 1600.0) * 9.0;       // sun disc
    col += sunColor * pow(sd, 40.0) * 0.34;       // tight glow
    col += sunColor * pow(sd, 4.5) * 0.09;         // wide warm haze

    if (h > 0.015) {
      vec2 cp = d.xz / max(h, 0.06) * 0.55 + vec2(time * 0.0045, time * 0.0022);
      float n = fbm(cp * 1.15);
      float cover = smoothstep(0.50, 0.84, n)
                  * smoothstep(0.02, 0.22, h)
                  * (1.0 - smoothstep(0.60, 0.98, h));
      vec3 cloudCol = mix(vec3(0.30, 0.22, 0.20), vec3(1.05, 0.78, 0.60), pow(sd, 2.5));
      col = mix(col, cloudCol, cover * cloudAmount);
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

function skyUniforms() {
  return {
    topColor: { value: new THREE.Color(0x1d4478) },
    midColor: { value: new THREE.Color(0xb97544) },
    horizonColor: { value: new THREE.Color(0xe8a468) },
    groundColor: { value: new THREE.Color(0x4a2d18) },
    sunDir: { value: SUN_DIR.clone() },
    sunColor: { value: new THREE.Color(0xffdcab) },
    time: { value: 0 },
    cloudAmount: { value: 0.55 }
  };
}

export function buildSky(scene) {
  const uniforms = skyUniforms();
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 48, 28), mat);
  sky.frustumCulled = false;
  scene.add(sky);
  sky.userData.uniforms = uniforms;
  return sky;
}

// Pre-filtered environment for the car paint / glass reflections, rendered from the same
// sky shader so reflections match the sky the player sees.
export function buildEnvironment(renderer, skyMesh) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const uniforms = skyUniforms();
  uniforms.time.value = 3.0;
  uniforms.cloudAmount.value = 0.75;
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), mat));
  const rt = pmrem.fromScene(envScene, 0.02, 0.1, 200);
  pmrem.dispose();
  return rt.texture;
}

export function buildLights(scene) {
  const sun = new THREE.DirectionalLight(0xffd0a0, 3.1);
  sun.position.copy(SUN_DIR).multiplyScalar(220);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const d = 46;
  sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
  sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 520;
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.6;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xffd9b0, 0x9a6a3c, 0.55);
  scene.add(hemi);
  const amb = new THREE.AmbientLight(0xffbb88, 0.22);
  scene.add(amb);
  return { sun, hemi };
}

export function buildScenery(scene) {
  const rnd = mulberry32(1337);
  const group = new THREE.Group();

  // ---- big mesas / buttes ----
  const mesaGeo = new THREE.CylinderGeometry(1, 1.18, 1, 7, 1);
  mesaGeo.computeVertexNormals();
  const mesaMat = new THREE.MeshLambertMaterial({ color: 0x9b4a30, flatShading: true });
  const mesas = new THREE.InstancedMesh(mesaGeo, mesaMat, 90);
  mesas.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(90 * 3), 3);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const mesaData = [];
  for (let i = 0; i < 90; i++) {
    const z = rnd() * STAGE_LENGTH;
    const side = rnd() < 0.5 ? -1 : 1;
    const dist = 135 + rnd() * 150;
    const x = centreX(z) + side * dist;
    const h = 16 + rnd() * 42;
    const r = 12 + rnd() * 30;
    p.set(x, groundY(x, z) + h * 0.45, z);
    s.set(r, h, r * (0.7 + rnd() * 0.7));
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
    m.compose(p, q, s);
    mesas.setMatrixAt(i, m);
    const tint = 0.78 + rnd() * 0.42;
    mesas.setColorAt(i, new THREE.Color(0.62 * tint, 0.3 * tint, 0.2 * tint));
    mesaData.push({ x, z, r, h });
  }
  if (mesas.instanceColor) mesas.instanceColor.needsUpdate = true;
  mesas.castShadow = false;
  mesas.receiveShadow = true;
  group.add(mesas);

  // ---- boulders near the road ----
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x83482e, flatShading: true });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 420);
  rocks.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(420 * 3), 3);
  for (let i = 0; i < 420; i++) {
    const z = rnd() * STAGE_LENGTH;
    const side = rnd() < 0.5 ? -1 : 1;
    const dist = 14 + rnd() * 190;
    const x = centreX(z) + side * dist;
    const sc = 0.8 + rnd() * 4.2;
    p.set(x, groundY(x, z) + sc * 0.35, z);
    s.set(sc * (0.8 + rnd() * 0.8), sc * (0.5 + rnd() * 0.7), sc * (0.8 + rnd() * 0.8));
    q.setFromEuler(new THREE.Euler(rnd() * 0.6, rnd() * Math.PI, rnd() * 0.6));
    m.compose(p, q, s);
    rocks.setMatrixAt(i, m);
    const tint = 0.75 + rnd() * 0.5;
    rocks.setColorAt(i, new THREE.Color(0.55 * tint, 0.31 * tint, 0.2 * tint));
  }
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  group.add(rocks);

  // ---- dry bushes ----
  const bushGeo = new THREE.ConeGeometry(0.9, 1.6, 5);
  const bushMat = new THREE.MeshLambertMaterial({ color: 0x5c5c30, flatShading: true });
  const bushes = new THREE.InstancedMesh(bushGeo, bushMat, 700);
  for (let i = 0; i < 700; i++) {
    const z = rnd() * STAGE_LENGTH;
    const side = rnd() < 0.5 ? -1 : 1;
    const dist = 11 + rnd() * 130;
    const x = centreX(z) + side * dist;
    const sc = 0.5 + rnd() * 1.1;
    p.set(x, groundY(x, z) + sc * 0.7, z);
    s.set(sc, sc * (0.8 + rnd() * 0.9), sc);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
    m.compose(p, q, s);
    bushes.setMatrixAt(i, m);
  }
  group.add(bushes);

  // ---- distant ridge walls that close off the horizon ----
  const ridgeGeo = new THREE.ConeGeometry(1, 1, 6);
  const ridgeMat = new THREE.MeshLambertMaterial({ color: 0x7c3c27, flatShading: true });
  const ridge = new THREE.InstancedMesh(ridgeGeo, ridgeMat, 120);
  for (let i = 0; i < 120; i++) {
    const z = -200 + rnd() * (STAGE_LENGTH + 480);
    const side = i % 2 === 0 ? -1 : 1;
    const dist = 340 + rnd() * 130;
    const x = centreX(z) + side * dist;
    const h = 22 + rnd() * 48;
    const r = 80 + rnd() * 70;
    p.set(x, groundY(x, z) + h * 0.42, z);
    s.set(r, h, r * (0.8 + rnd() * 0.6));
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
    m.compose(p, q, s);
    ridge.setMatrixAt(i, m);
  }
  group.add(ridge);

  // ---- roadside flags (red) like the reference ----
  const flagMat = new THREE.MeshLambertMaterial({ color: 0xd23b1c, side: THREE.DoubleSide });
  const poleMat = new THREE.MeshLambertMaterial({ color: 0xd8d2c4 });
  for (let z = 120; z < STAGE_LENGTH - 60; z += 210) {
    const side = (Math.floor(z / 210) % 2 === 0) ? -1 : 1;
    const x = centreX(z) + side * (14 + rnd() * 6);
    const y = groundY(x, z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 7, 6), poleMat);
    pole.position.set(x, y + 3.5, z);
    group.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.9), flagMat);
    flag.position.set(x + 1.6, y + 6.1, z);
    group.add(flag);
  }

  scene.add(group);
  return group;
}

// ---------------- dust ----------------
export class Dust {
  constructor(scene, max = 1600) {
    this.max = max;
    this.intensity = 1;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.cursor = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(238,206,166,0.62)');
    grad.addColorStop(0.45, 'rgba(214,174,128,0.30)');
    grad.addColorStop(1, 'rgba(198,158,114,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, tint: { value: new THREE.Color(0xe8c69c) } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float size;
        attribute float alpha;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = max(-mv.z, 0.5);
          gl_PointSize = clamp(size * 92.0 / dist, 1.0, 58.0);
          gl_Position = projectionMatrix * mv;
          float depthFade = clamp(1.0 - (dist - 45.0) / 320.0, 0.06, 1.0);
          float nearFade = smoothstep(2.0, 7.0, dist);
          vA = alpha * depthFade * nearFade;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        uniform vec3 tint;
        varying float vA;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(tint * t.rgb, t.a * vA);
        }`
    });
    this.mat = mat;
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.geo = g;
    this.points.renderOrder = 2;
  }
  setIntensity(v) { this.intensity = v; }
  emit(x, y, z, spread, up, sizeBase) {
    if (this.intensity <= 0.01) return;
    if (this.intensity < 1 && Math.random() > this.intensity) return;
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x + (Math.random() - 0.5) * spread;
    this.pos[i3 + 1] = y + Math.random() * 0.4;
    this.pos[i3 + 2] = z + (Math.random() - 0.5) * spread;
    this.vel[i3] = (Math.random() - 0.5) * 2.2;
    this.vel[i3 + 1] = up * (0.5 + Math.random());
    this.vel[i3 + 2] = (Math.random() - 0.5) * 2.2;
    this.life[i] = 0.9 + Math.random() * 0.9;
    this.size[i] = sizeBase * (0.7 + Math.random() * 0.9);
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { this.size[i] = 0; continue; }
      this.life[i] -= dt;
      this.alpha[i] = Math.min(1, Math.max(0, this.life[i]));
      const i3 = i * 3;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.vel[i3 + 1] += 1.6 * dt;
      this.size[i] = Math.max(0, this.size[i] + dt * 2.4);
      if (this.life[i] <= 0) this.size[i] = 0;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
  }
}
