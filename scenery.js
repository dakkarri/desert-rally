// Sky, sun, atmosphere, rocks, palms, mesas, dust.
import * as THREE from './three.module.js';
import { groundY, centreX, lateralOffset, STAGE_LENGTH, CORRIDOR, roadHeading, roadCurvature, zoneAt, addCollider, ACTIVE_STAGE, ROAD_HALF } from './track.js';
import { mulberry32, clamp } from './util.js';
import { dustSprite, canvasTexture } from './textures.js';

// Low warm sun: ~13 degrees above the horizon, ahead and to the left, so the
// chase camera looks into long shadows.
export const SUN_DIR = new THREE.Vector3(-0.52, 0.235, 0.82).normalize();
export const SKY_HORIZON = 0xffa768;


const SKY_FRAG = `
  uniform vec3 topColor, midColor, horizonColor, groundColor, sunColor, sunDir, hazeColor;
  uniform float time, cloudAmount, sunPower, starAmount, discPower, discGain, halo;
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
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;

    // vertical gradient: deep blue overhead, violet mid, hot orange at the horizon
    vec3 col = mix(horizonColor, midColor, smoothstep(-0.02, 0.16, h));
    col = mix(col, topColor, smoothstep(0.10, 0.62, h));
    col = mix(col, groundColor, smoothstep(0.005, -0.10, h));

    float sd = max(dot(d, normalize(sunDir)), 0.0);

    // haze hugging the horizon
    float band = exp(-abs(h) * 12.0);
    col = mix(col, hazeColor, band * 0.55);

    // disc + bloom halo. discPower is huge for a sun (hard rim) and much smaller for a
    // moon, which needs a soft edge and a wide halo instead of a cut-out circle.
    col += sunColor * pow(sd, discPower) * discGain * sunPower;
    col += sunColor * pow(sd, discPower * 0.05) * halo * sunPower;
    col += sunColor * pow(sd, 8.0) * 0.16 * sunPower;
    col += sunColor * pow(sd, 2.2) * 0.05 * sunPower;

    // stars: a sparse hash grid in direction space, only above the horizon
    if (starAmount > 0.001) {
      vec3 cell = floor(d * 260.0);
      float r1 = hash(cell.xy * 0.31 + cell.z * 7.13);
      float r2 = hash(cell.zy * 0.57 + cell.x * 3.71);
      float star = smoothstep(0.9962, 0.9995, r1) * smoothstep(0.02, 0.30, h);
      float tw = 0.65 + 0.35 * sin(time * 1.7 + r2 * 40.0);
      col += vec3(0.86, 0.92, 1.0) * star * tw * starAmount * 1.8;
    }

    // high cirrus, lit from below by the low sun
    if (h > 0.012) {
      vec2 cp = d.xz / max(h, 0.08) * 0.42 + vec2(time * 0.0035, time * 0.0012);
      float n = fbm(cp * vec2(0.55, 1.9));
      float n2 = fbm(cp * vec2(1.6, 4.4) + 11.0);
      float cover = smoothstep(0.52, 0.86, n * 0.72 + n2 * 0.38)
                  * smoothstep(0.015, 0.20, h)
                  * (1.0 - smoothstep(0.55, 0.95, h));
      vec3 lit = mix(vec3(0.44, 0.28, 0.34), vec3(1.35, 0.86, 0.62), pow(sd, 1.6));
      col = mix(col, lit, cover * cloudAmount);
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

// Sky / light palettes. A stage picks one by name, so time of day is stage data.
const SKY_MODES = {
  evening: {
    top: 0x14284f, mid: 0x6b5c8c, horizon: 0xff9d5c, ground: 0x6b432a, haze: 0xffcf9c,
    sun: 0xffe0b4, sunPower: 1.0, cloud: 0.75, fog: 0xe0a072, fogDensity: 0.00165,
    sunColor: 0xffbd85, sunIntensity: 4.4, hemiSky: 0xa8c4ff, hemiGround: 0xc98a52,
    hemiIntensity: 0.75, ambient: 0x5a4a6a, ambientIntensity: 0.35, exposure: 1.02,
    stars: 0.0, discPower: 2200.0, discGain: 14.0, halo: 0.55
  },
  night: {
    top: 0x04070f, mid: 0x0b1730, horizon: 0x1d2b46, ground: 0x0a0d14, haze: 0x24344f,
    sun: 0xbfd0ff, sunPower: 0.35, cloud: 0.28, fog: 0x101a2c, fogDensity: 0.0021,
    sunColor: 0x9fb6ff, sunIntensity: 0.55, hemiSky: 0x1b2c50, hemiGround: 0x0d1018,
    hemiIntensity: 0.40, ambient: 0x1a2642, ambientIntensity: 0.30, exposure: 1.35,
    stars: 1.6, discPower: 1500.0, discGain: 2.4, halo: 0.26
  }
};

// Weather is stage data too: it only bends the atmosphere (fog, sun, cloud, airborne dust),
// never the physics, so a sandstorm changes how the stage reads, not how it drives.
export const WEATHERS = {
  clear: { label: 'صافٍ', fogMul: 1.00, tint: null, sunMul: 1.00, cloudAdd: 0.00, dustMul: 1.0, air: 0 },
  wind:  { label: 'رياح مغبرة', fogMul: 1.75, tint: 0xd9a06a, sunMul: 0.86, cloudAdd: 0.10, dustMul: 1.7, air: 900 },
  storm: { label: 'عاصفة رملية', fogMul: 3.10, tint: 0xc98a4e, sunMul: 0.62, cloudAdd: 0.18, dustMul: 2.6, air: 2600 }
};

export function weatherPreset(name) {
  return WEATHERS[name] || WEATHERS.clear;
}

export function skyPalette(mode) {
  return SKY_MODES[mode] || SKY_MODES.evening;
}

// The active stage decides the time of day; everything below defaults to it so a
// stage can change the sky without touching the game loop.
export const STAGE_SKY_MODE = (ACTIVE_STAGE && ACTIVE_STAGE.sky) || 'evening';
export const FOG_COLOR = skyPalette(STAGE_SKY_MODE).fog;
export const STAGE_EXPOSURE = skyPalette(STAGE_SKY_MODE).exposure;

function skyUniforms(mode = 'evening') {
  const p = skyPalette(mode);
  return {
    topColor: { value: new THREE.Color(p.top) },
    midColor: { value: new THREE.Color(p.mid) },
    horizonColor: { value: new THREE.Color(p.horizon) },
    groundColor: { value: new THREE.Color(p.ground) },
    hazeColor: { value: new THREE.Color(p.haze) },
    sunDir: { value: SUN_DIR.clone() },
    sunColor: { value: new THREE.Color(p.sun) },
    time: { value: 0 },
    cloudAmount: { value: p.cloud },
    sunPower: { value: p.sunPower },
    starAmount: { value: p.stars || 0 },
    discPower: { value: p.discPower || 2200 },
    discGain: { value: p.discGain || 14 },
    halo: { value: p.halo !== undefined ? p.halo : 0.55 }
  };
}

export function buildSky(scene, mode = STAGE_SKY_MODE, weather = 'clear') {
  const uniforms = skyUniforms(mode);
  const wx = weatherPreset(weather);
  uniforms.cloudAmount.value = Math.min(1, uniforms.cloudAmount.value + wx.cloudAdd);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3200, 48, 32), mat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);
  sky.userData.uniforms = uniforms;
  return sky;
}

// Pre-filtered environment for the car paint / glass reflections, rendered from the
// same sky shader so reflections match the sky the player sees.
export function buildEnvironment(renderer, skyMesh, mode = STAGE_SKY_MODE) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  const uniforms = skyUniforms(mode);
  uniforms.time.value = 3.0;
  uniforms.cloudAmount.value = 0.85;
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), mat));
  // a dim ground bounce so the underside of the car is not black
  const floor = new THREE.Mesh(
    new THREE.SphereGeometry(48, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x8a5a38, side: THREE.BackSide })
  );
  envScene.add(floor);
  const rt = pmrem.fromScene(envScene, 0.02, 0.1, 200);
  pmrem.dispose();
  return rt.texture;
}

export function buildLights(scene, mode = STAGE_SKY_MODE, weather = 'clear') {
  const pal = skyPalette(mode);
  const wx = weatherPreset(weather);
  const sun = new THREE.DirectionalLight(pal.sunColor, pal.sunIntensity * wx.sunMul);
  sun.position.copy(SUN_DIR).multiplyScalar(260);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const d = 62;
  sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
  sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 620;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.28;
  sun.shadow.radius = 2.2;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity * (0.6 + 0.4 * wx.sunMul));
  scene.add(hemi);
  const amb = new THREE.AmbientLight(pal.ambient, pal.ambientIntensity);
  scene.add(amb);
  return { sun, hemi };
}

// ---------------------------------------------------------------- palm frond texture
function frondTexture() {
  return canvasTexture(128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // central rachis
    ctx.strokeStyle = '#4a6b2a';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(w / 2, h);
    ctx.quadraticCurveTo(w / 2 + 6, h * 0.45, w / 2, 6);
    ctx.stroke();
    // leaflets
    for (let i = 0; i < 34; i++) {
      const t = i / 34;
      const y = h - t * (h - 10);
      const len = 52 * Math.sin(Math.PI * (0.15 + t * 0.8));
      for (const side of [-1, 1]) {
        const grad = ctx.createLinearGradient(w / 2, y, w / 2 + side * len, y - 26);
        grad.addColorStop(0, '#5c7d31');
        grad.addColorStop(1, '#87a444');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(w / 2, y);
        ctx.quadraticCurveTo(w / 2 + side * len * 0.6, y - 6, w / 2 + side * len, y - 30);
        ctx.stroke();
      }
    }
  });
}

// ---------------------------------------------------------------- butte geometry
function butteGeometry(seed) {
  const rnd = mulberry32(seed);
  const geo = new THREE.CylinderGeometry(0.72, 1.0, 1, 11, 6);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const strataA = new THREE.Color(0x8e4c30);
  const strataB = new THREE.Color(0x5e2c1d);
  const strataC = new THREE.Color(0xb87a4e);
  const tmp = new THREE.Color();
  const n = pos.count;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const r = Math.sqrt(x * x + z * z);
    if (r > 0.01) {
      const wob = 1 + 0.16 * Math.sin(ang * 3 + seed) + 0.1 * Math.sin(ang * 7 + y * 4);
      pos.setX(i, x * wob);
      pos.setZ(i, z * wob);
    }
    // strata banding by height
    const band = (Math.sin(y * 22 + Math.sin(ang * 2) * 0.8) + 1) * 0.5;
    tmp.copy(strataA).lerp(strataB, band).lerp(strataC, clamp(y + 0.5, 0, 1) * 0.35);
    const shade = 0.85 + rnd() * 0.25;
    colors[i * 3] = tmp.r * shade;
    colors[i * 3 + 1] = tmp.g * shade;
    colors[i * 3 + 2] = tmp.b * shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------- scenery
export function buildScenery(scene, tex) {
  const rnd = mulberry32(1337);
  const group = new THREE.Group();
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.92, metalness: 0.0, vertexColors: true, dithering: true
  });
  if (tex && tex.rock) {
    if (tex.rock.map) rockMat.map = tex.rock.map;
    if (tex.rock.normalMap) { rockMat.normalMap = tex.rock.normalMap; rockMat.normalScale.set(1.0, 1.0); }
  }

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const euler = new THREE.Euler();
  const up = new THREE.Vector3(0, 1, 0);

  // ---- mesas: mid distance, textured, strata coloured ----
  const mesaMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, metalness: 0.0, flatShading: false
  });
  if (tex && tex.rock && tex.rock.map) {
    mesaMat.map = tex.rock.map.clone();
    mesaMat.map.repeat.set(3, 1.6);
    mesaMat.map.needsUpdate = true;
  }
  const mesaVariants = [butteGeometry(7), butteGeometry(19), butteGeometry(41)];
  const mesaGroups = mesaVariants.map((geo) => ({ geo, mats: [] }));
  for (let i = 0; i < 96; i++) {
    const z = -400 + rnd() * (STAGE_LENGTH + 900);
    const side = rnd() < 0.5 ? -1 : 1;
    const zone = zoneAt(z);
    const canyon = zone === 'canyon';
    const dist = canyon ? (70 + rnd() * 240) : (150 + rnd() * 620);
    const x = centreX(z) + side * dist;
    const wide = rnd() < (canyon ? 0.25 : 0.45);
    const h = canyon ? (34 + rnd() * 70) : (wide ? 14 + rnd() * 26 : 30 + rnd() * 72);
    const r = canyon ? (16 + rnd() * 30) : (wide ? 34 + rnd() * 60 : 14 + rnd() * 34);
    p.set(x, groundY(x, z) + h * 0.40, z);
    s.set(r, h, r * (0.7 + rnd() * 0.8));
    euler.set(0, rnd() * Math.PI * 2, 0);
    q.setFromEuler(euler);
    m.compose(p, q, s);
    mesaGroups[i % mesaVariants.length].mats.push(m.clone());
  }
  for (const mg of mesaGroups) {
    const inst = new THREE.InstancedMesh(mg.geo, mesaMat, mg.mats.length);
    mg.mats.forEach((mm, i) => inst.setMatrixAt(i, mm));
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    group.add(inst);
  }

  // ---- far ridge: closes the horizon, mostly eaten by fog ----
  const ridgeGeo = new THREE.ConeGeometry(1, 1, 5);
  const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x8a4c33, roughness: 1, flatShading: true });
  const ridge = new THREE.InstancedMesh(ridgeGeo, ridgeMat, 150);
  for (let i = 0; i < 150; i++) {
    const z = -900 + rnd() * (STAGE_LENGTH + 2200);
    const side = i % 2 === 0 ? -1 : 1;
    const dist = 1250 + rnd() * 700;
    const x = centreX(z) + side * dist;
    const h = 60 + rnd() * 150;
    const r = 190 + rnd() * 220;
    p.set(x, groundY(x, z) + h * 0.40, z);
    s.set(r, h, r * (0.8 + rnd() * 0.6));
    q.setFromAxisAngle(up, rnd() * Math.PI);
    m.compose(p, q, s);
    ridge.setMatrixAt(i, m);
  }
  ridge.instanceMatrix.needsUpdate = true;
  group.add(ridge);

  // ---- boulders near the road ----
  const rockGeo = new THREE.SphereGeometry(1, 9, 6);
  {
    const pos = rockGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const nn = 1 + 0.30 * Math.sin(px * 4.1 + pz * 2.7) + 0.18 * Math.cos(py * 5.3 - px * 1.9);
      pos.setXYZ(i, px * nn, py * nn * 0.86, pz * nn);
    }
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const k = 0.82 + 0.3 * Math.abs(Math.sin(i * 12.9898));
      c.setRGB(k, k * 0.96, k * 0.9);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    rockGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  const boulderMat = rockMat.clone();
  const rocks = new THREE.InstancedMesh(rockGeo, boulderMat, 460);
  for (let i = 0; i < 460; i++) {
    const z = rnd() * STAGE_LENGTH;
    const side = rnd() < 0.5 ? -1 : 1;
    const near = rnd() < 0.45;
    const dist = near ? (ROAD_HALF + 5 + rnd() * 24) : (ROAD_HALF + 26 + rnd() * 220);
    const x = centreX(z) + side * dist;
    const sc = near ? (0.5 + rnd() * 1.6) : (0.8 + rnd() * 4.6);
    p.set(x, groundY(x, z) + sc * 0.30, z);
    s.set(sc * (0.8 + rnd() * 0.7), sc * (0.55 + rnd() * 0.7), sc * (0.8 + rnd() * 0.7));
    euler.set(rnd() * 0.5, rnd() * Math.PI * 2, rnd() * 0.5);
    q.setFromEuler(euler);
    m.compose(p, q, s);
    rocks.setMatrixAt(i, m);
    if (dist < ROAD_HALF + 26 && sc > 0.7) addCollider(x, z, sc * 0.85);
  }
  rocks.instanceMatrix.needsUpdate = true;
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  group.add(rocks);

  // ---- palms ----
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.95 });
  if (tex && tex.rock && tex.rock.map) {
    trunkMat.map = tex.rock.map.clone();
    trunkMat.map.repeat.set(1, 3);
    trunkMat.map.needsUpdate = true;
  }
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 7.5, 7, 3);
  const frondMat = new THREE.MeshStandardMaterial({
    map: frondTexture(), transparent: true, alphaTest: 0.35, side: THREE.DoubleSide,
    roughness: 0.85, color: 0xffffff
  });
  const frondGeo = new THREE.PlaneGeometry(2.6, 5.0);
  const palms = [];
  const palmSpots = [];
  for (let z = 60; z < STAGE_LENGTH - 60; z += 26) {
    const zone = zoneAt(z);
    // oasis: dense clusters close to the road; dunes: a rare lone palm
    const chance = zone === 'oasis' ? 0.85 : (zone === 'canyon' ? 0.04 : 0.12);
    if (rnd() > chance) continue;
    const side = rnd() < 0.5 ? -1 : 1;
    const dist = ROAD_HALF + (zone === 'oasis' ? 8 + rnd() * 26 : 16 + rnd() * 70);
    palmSpots.push({ z, side, dist });
    if (zone === 'oasis' && rnd() < 0.7) {
      palmSpots.push({ z: z + (rnd() - 0.5) * 14, side, dist: dist + (rnd() - 0.5) * 12 });
    }
  }
  for (const spot of palmSpots) {
    const { z, side, dist } = spot;
    const x = centreX(z) + side * dist;
    palms.push({ x, z, y: groundY(x, z), lean: (rnd() - 0.5) * 0.22, yaw: rnd() * Math.PI * 2, sc: 0.8 + rnd() * 0.55 });
    if (dist < ROAD_HALF + 24) addCollider(x, z, 0.55);
  }
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, palms.length);
  const fronds = new THREE.InstancedMesh(frondGeo, frondMat, palms.length * 7);
  let fi = 0;
  palms.forEach((pl, i) => {
    euler.set(pl.lean, pl.yaw, pl.lean * 0.6);
    q.setFromEuler(euler);
    p.set(pl.x, pl.y + 3.6 * pl.sc, pl.z);
    s.set(pl.sc, pl.sc, pl.sc);
    m.compose(p, q, s);
    trunks.setMatrixAt(i, m);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + pl.yaw;
      const droop = -0.5 - (k % 3) * 0.16;
      const fp = new THREE.Vector3(pl.x, pl.y + 7.2 * pl.sc, pl.z);
      const dir = new THREE.Vector3(Math.cos(a), Math.tan(droop) * 0.55, Math.sin(a)).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      const fm = new THREE.Matrix4().compose(
        fp.clone().addScaledVector(dir, 2.3 * pl.sc),
        quat,
        new THREE.Vector3(pl.sc, pl.sc, pl.sc)
      );
      fronds.setMatrixAt(fi++, fm);
    }
  });
  trunks.instanceMatrix.needsUpdate = true;
  fronds.instanceMatrix.needsUpdate = true;
  trunks.castShadow = true;
  fronds.castShadow = false;
  group.add(trunks, fronds);

  // ---- dry scrub tufts ----
  const bushGeo = new THREE.ConeGeometry(0.8, 1.3, 5);
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x6d6b38, roughness: 1, flatShading: true });
  const bushes = new THREE.InstancedMesh(bushGeo, bushMat, 1400);
  const bc = new THREE.Color();
  bushes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(1400 * 3), 3);
  for (let i = 0; i < 1400; i++) {
    const z = rnd() * STAGE_LENGTH;
    const side = rnd() < 0.5 ? -1 : 1;
    const dist = ROAD_HALF + 4 + rnd() * 160;
    const x = centreX(z) + side * dist;
    const sc = 0.4 + rnd() * 1.0;
    p.set(x, groundY(x, z) + sc * 0.5, z);
    s.set(sc * (0.8 + rnd() * 0.5), sc * (0.7 + rnd() * 0.8), sc * (0.8 + rnd() * 0.5));
    q.setFromAxisAngle(up, rnd() * Math.PI);
    m.compose(p, q, s);
    bushes.setMatrixAt(i, m);
    const t = 0.75 + rnd() * 0.5;
    bc.setRGB(0.42 * t, 0.42 * t, 0.22 * t);
    bushes.setColorAt(i, bc);
  }
  bushes.instanceMatrix.needsUpdate = true;
  if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
  group.add(bushes);

  // ---- red stage flags ----
  const flagPoleMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.7 });
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xd23b1c, side: THREE.DoubleSide, roughness: 0.85 });
  const flagCount = 26;
  const flagPoles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.11, 5.2, 6), flagPoleMat, flagCount);
  const flags = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.6, 1.5), flagMat, flagCount);
  for (let i = 0; i < flagCount; i++) {
    const z = 120 + i * ((STAGE_LENGTH - 200) / flagCount);
    const side = i % 2 === 0 ? -1 : 1;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const x = cx + nx * side * (ROAD_HALF + 6.5), zz = z + nz * side * (ROAD_HALF + 6.5);
    const y = groundY(x, zz);
    m.makeTranslation(x, y + 2.6, zz);
    flagPoles.setMatrixAt(i, m);
    q.setFromAxisAngle(up, -hd + 0.4);
    m.compose(new THREE.Vector3(x + 1.2, y + 4.6, zz), q, new THREE.Vector3(1, 1, 1));
    flags.setMatrixAt(i, m);
  }
  flagPoles.instanceMatrix.needsUpdate = true;
  flags.instanceMatrix.needsUpdate = true;
  flags.castShadow = true;
  group.add(flagPoles, flags);

  // ---- utility poles marching along the stage ----
  const poleM = new THREE.MeshStandardMaterial({ color: 0x6b5844, roughness: 0.95 });
  const armM = new THREE.MeshStandardMaterial({ color: 0x4a3d30, roughness: 0.95 });
  const poleGeo = new THREE.CylinderGeometry(0.16, 0.24, 9.5, 6);
  const armGeo = new THREE.BoxGeometry(2.6, 0.16, 0.16);
  const POLE_N = 34;
  const poles = new THREE.InstancedMesh(poleGeo, poleM, POLE_N);
  const arms = new THREE.InstancedMesh(armGeo, armM, POLE_N * 2);
  for (let i = 0; i < POLE_N; i++) {
    const z = 90 + i * ((STAGE_LENGTH - 160) / POLE_N);
    const side = i % 2 === 0 ? -1 : 1;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const x = cx + nx * side * (ROAD_HALF + 16), zz = z + nz * side * (ROAD_HALF + 16);
    const y = groundY(x, zz);
    m.makeTranslation(x, y + 4.75, zz);
    poles.setMatrixAt(i, m);
    q.setFromAxisAngle(up, -hd);
    for (let k = 0; k < 2; k++) {
      m.compose(new THREE.Vector3(x, y + 8.2 - k * 1.1, zz), q, new THREE.Vector3(1, 1, 1));
      arms.setMatrixAt(i * 2 + k, m);
    }
  }
  poles.instanceMatrix.needsUpdate = true;
  arms.instanceMatrix.needsUpdate = true;
  poles.castShadow = true;
  group.add(poles, arms);

  // ---- tyre stacks on the outside of the tighter corners ----
  const tyreGeo = new THREE.TorusGeometry(0.55, 0.22, 6, 10);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.95 });
  const stackMats = [];
  for (let z = 60; z < STAGE_LENGTH - 60; z += 9) {
    const curv = roadCurvature(z);
    if (Math.abs(curv) < 0.0042) continue;
    const side = curv > 0 ? -1 : 1;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const x = cx + nx * side * (ROAD_HALF + 2.9), zz = z + nz * side * (ROAD_HALF + 2.9);
    const y = groundY(x, zz);
    const height = 2 + Math.floor(rnd() * 2);
    for (let k = 0; k < height; k++) {
      q.setFromEuler(new THREE.Euler(Math.PI / 2, 0, rnd() * Math.PI));
      m.compose(new THREE.Vector3(x, y + 0.24 + k * 0.44, zz), q, new THREE.Vector3(1, 1, 1));
      stackMats.push(m.clone());
    }
  }
  if (stackMats.length) {
    const stacks = new THREE.InstancedMesh(tyreGeo, tyreMat, stackMats.length);
    stackMats.forEach((mm, i) => stacks.setMatrixAt(i, mm));
    stacks.instanceMatrix.needsUpdate = true;
    stacks.castShadow = true;
    group.add(stacks);
  }

  // ---- canyon walls: rock slabs close to the road where the zone says canyon ----
  const wallGeos = [];
  // the boulder material uses vertex colours; a plain box has none, so build a
  // separate material for the walls or they render black
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xb98a68, roughness: 0.95, metalness: 0.0 });
  if (tex && tex.rock && tex.rock.map) {
    wallMat.map = tex.rock.map.clone();
    wallMat.map.repeat.set(2, 2);
    wallMat.map.needsUpdate = true;
  }
  if (tex && tex.rock && tex.rock.normalMap) { wallMat.normalMap = tex.rock.normalMap; wallMat.normalScale.set(1.1, 1.1); }
  const wallGeo = new THREE.BoxGeometry(1, 1, 1, 2, 3, 2);
  {
    const pos = wallGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const n = 1 + 0.16 * Math.sin(px * 5.3 + py * 2.1) + 0.12 * Math.cos(pz * 4.7 - py * 3.3);
      pos.setXYZ(i, px * n, py, pz * n);
    }
    wallGeo.computeVertexNormals();
  }
  for (let z = 40; z < STAGE_LENGTH - 40; z += 22) {
    if (zoneAt(z) !== 'canyon') continue;
    for (const side of [-1, 1]) {
      if (rnd() < 0.25) continue;
      const cx = centreX(z);
      const hd = roadHeading(z);
      const nx = Math.cos(hd), nz = -Math.sin(hd);
      const dist = ROAD_HALF + 15 + rnd() * 30;
      const x = cx + nx * side * dist, zz = z + nz * side * dist;
      const h = 8 + rnd() * 14;
      const w = 7 + rnd() * 12;
      const y = groundY(x, zz);
      const e = new THREE.Euler(0, rnd() * Math.PI, (rnd() - 0.5) * 0.08);
      const qq = new THREE.Quaternion().setFromEuler(e);
      const mm = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y + h * 0.42, zz), qq, new THREE.Vector3(w, h, w * (0.6 + rnd() * 0.6))
      );
      wallGeos.push(mm);
      addCollider(x, zz, w * 0.62);
    }
  }
  if (wallGeos.length) {
    const walls = new THREE.InstancedMesh(wallGeo, wallMat, wallGeos.length);
    wallGeos.forEach((mm, i) => walls.setMatrixAt(i, mm));
    walls.instanceMatrix.needsUpdate = true;
    walls.castShadow = true;
    walls.receiveShadow = true;
    group.add(walls);
  }

  scene.add(group);
  return group;
}

// ---------------------------------------------------------------- dust / smoke
export class Dust {
  constructor(scene, max = 2000) {
    this.max = max;
    this.intensity = 1;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.ttl = new Float32Array(max);
    this.size = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.tint = new Float32Array(max * 3);
    this.cursor = 0;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3));

    const tex = dustSprite(5);
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, sunDir: { value: SUN_DIR.clone() } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float size;
        attribute float alpha;
        attribute vec3 tint;
        varying float vA;
        varying vec3 vTint;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = max(-mv.z, 0.5);
          gl_PointSize = clamp(size * 340.0 / dist, 2.0, 78.0);
          gl_Position = projectionMatrix * mv;
          float depthFade = clamp(1.0 - (dist - 70.0) / 480.0, 0.0, 1.0);
          float nearFade = smoothstep(1.5, 6.0, dist);
          vA = alpha * depthFade * nearFade;
          vTint = tint;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        varying float vA;
        varying vec3 vTint;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          if (t.a * vA < 0.004) discard;
          gl_FragColor = vec4(vTint * t.rgb, t.a * vA);
        }`
    });
    this.mat = mat;
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
    this.geo = g;
  }

  setIntensity(v) { this.intensity = v; }

  emit(x, y, z, spread, up, sizeBase, tint = null) {
    if (this.intensity <= 0.01) return;
    if (this.intensity < 1 && Math.random() > this.intensity) return;
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x + (Math.random() - 0.5) * spread;
    this.pos[i3 + 1] = y + Math.random() * 0.35;
    this.pos[i3 + 2] = z + (Math.random() - 0.5) * spread;
    this.vel[i3] = (Math.random() - 0.5) * 2.4;
    this.vel[i3 + 1] = up * (0.4 + Math.random() * 0.9);
    this.vel[i3 + 2] = (Math.random() - 0.5) * 2.4;
    this.ttl[i] = 1.1 + Math.random() * 1.3;
    this.life[i] = this.ttl[i];
    this.size[i] = sizeBase * (0.7 + Math.random() * 0.8);
    this.grow[i] = 1.6 + Math.random() * 2.2;
    this.alpha[i] = 0;
    if (tint) { this.tint[i3] = tint.r; this.tint[i3 + 1] = tint.g; this.tint[i3 + 2] = tint.b; }
    else { this.tint[i3] = 0.44; this.tint[i3 + 1] = 0.33; this.tint[i3 + 2] = 0.24; }
    this._tintDirty = true;
  }

  update(dt) {
    const pos = this.pos, vel = this.vel, life = this.life, alpha = this.alpha, size = this.size;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) { if (size[i] !== 0) size[i] = 0; alpha[i] = 0; continue; }
      life[i] -= dt;
      if (life[i] <= 0) { size[i] = 0; alpha[i] = 0; continue; }
      const i3 = i * 3;
      // drift: dust slows, rises a little, then settles
      vel[i3] *= 1 - 0.9 * dt;
      vel[i3 + 2] *= 1 - 0.9 * dt;
      vel[i3 + 1] += (0.55 - vel[i3 + 1] * 0.5) * dt;
      pos[i3] += (vel[i3] + 1.1) * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      const t = 1 - life[i] / this.ttl[i];
      size[i] += this.grow[i] * dt;
      // fade in fast, out slow
      alpha[i] = Math.min(1, t * 7) * (1 - t) * 0.5;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
    if (this._tintDirty) { this.geo.attributes.tint.needsUpdate = true; this._tintDirty = false; }
  }
}


// Airborne sand: a coarse particle shell that rides along with the camera, so a windy or
// stormy stage has grit in the air without a per-frame cost that scales with the map.
export class AirDust {
  constructor(scene, count = 900, colour = 0xd8a878) {
    this.count = count;
    this.radius = 90;
    this.pos = new Float32Array(count * 3);
    this.seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.pos[i * 3] = (Math.random() - 0.5) * this.radius * 2;
      this.pos[i * 3 + 1] = Math.random() * 22 + 0.4;
      this.pos[i * 3 + 2] = (Math.random() - 0.5) * this.radius * 2;
      this.seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.mat = new THREE.PointsMaterial({
      size: 0.42, map: dustSprite(4), transparent: true, depthWrite: false,
      opacity: 0.0, color: new THREE.Color(colour), sizeAttenuation: true,
      blending: THREE.NormalBlending
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
    this.time = 0;
    this.target = 0;
  }

  setDensity(n) { this.target = n; }

  update(dt, camPos, wind = 1) {
    this.time += dt;
    const want = Math.min(1, this.target / 900);
    this.mat.opacity += (want * 0.34 - this.mat.opacity) * Math.min(1, dt * 1.5);
    this.points.visible = this.mat.opacity > 0.01;
    if (!this.points.visible) return;
    const p = this.pos;
    const cx = camPos.x, cz = camPos.z, cy = camPos.y;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      p[i3] += (14 + this.seed[i] * 12) * wind * dt;          // wind blows across the road
      p[i3 + 1] += Math.sin(this.time * 1.7 + this.seed[i] * 9) * 1.6 * dt;
      p[i3 + 2] -= (5 + this.seed[i] * 9) * wind * dt;
      // wrap the shell around the camera so the air is always full
      if (p[i3] - cx > this.radius) p[i3] -= this.radius * 2;
      if (p[i3] - cx < -this.radius) p[i3] += this.radius * 2;
      if (p[i3 + 2] - cz > this.radius) p[i3 + 2] -= this.radius * 2;
      if (p[i3 + 2] - cz < -this.radius) p[i3 + 2] += this.radius * 2;
      if (p[i3 + 1] - cy > 24) p[i3 + 1] = cy + 0.4;
      if (p[i3 + 1] - cy < -2) p[i3 + 1] = cy + 22;
      // keep grit out of the camera's face: a grain 2 m away would read as a dinner plate
      const dx = p[i3] - cx, dz = p[i3 + 2] - cz;
      if (dx * dx + dz * dz < 64) {
        p[i3] += dx >= 0 ? 8 : -8;
        p[i3 + 2] += dz >= 0 ? 8 : -8;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
