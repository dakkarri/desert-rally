// Car model (real glTF rally car) + arcade physics.
import * as THREE from './three.module.js';
import { GLTFLoader } from './GLTFLoader.js';
import { mergeGeometries } from './BufferGeometryUtils.js';
import { groundY, lateralOffset, ROAD_HALF, roadHeading, ACTIVE_STAGE } from './track.js';
import { clamp, damp, wrapAngle, lerp } from './util.js';

const MAX_ONROAD = 72;      // m/s  (~259 km/h)
const MAX_OFFROAD = 42;
const NITRO_MAX = 90;

const MODEL_URL = 'rally-car.glb';

// The garage. Every car is a real CC0 glTF from tevy.dev (see CREDITS.md), built on the
// same node/material conventions, so one loader handles all of them. `stats` are 1-5 and
// only shape how the car feels in the select screen and the AI's pace; physics is shared.
export const CARS = [
  {
    id: 'rally', url: 'rally-car.glb', name: 'رالي', cls: 'رالي',
    paint: 0x2fb7c6, accent: 0x1b1f22,
    stats: { speed: 3, grip: 4, accel: 3 },
    blurb: 'الأفضل خارج الأسفلت وفوق المطبات، ثابتة في كل مرحلة.',
    perf: { top: 72, offroad: 46, grip: 1.06, power: 1.00, mass: 1.00 }
  },
  {
    id: 'formula', url: 'formula-car.glb', name: 'فورمولا', cls: 'فورمولا',
    paint: 0xe0453c, accent: 0xf2f4f6,
    stats: { speed: 5, grip: 5, accel: 5 },
    blurb: 'الأسرع والأكثر تماسكاً على الطريق، وتكره الرمل.',
    perf: { top: 78, offroad: 30, grip: 1.12, power: 1.10, mass: 0.86 }
  },
  {
    id: 'sports', url: 'sports-car.glb', name: 'رياضية', cls: 'رياضية',
    paint: 0xf0a01e, accent: 0x14181c,
    stats: { speed: 4, grip: 4, accel: 4 },
    blurb: 'متوازنة في كل شيء، خيار آمن للسباقات الطويلة.',
    perf: { top: 75, offroad: 36, grip: 1.02, power: 1.04, mass: 1.02 }
  },
  {
    id: 'classic', url: 'classic-car.glb', name: 'كلاسيكية', cls: 'كلاسيكية',
    paint: 0x8f4f2a, accent: 0xe8dcc4,
    stats: { speed: 3, grip: 2, accel: 2 },
    blurb: 'ثقيلة ومائلة للانزلاق، ممتعة لكنها تحتاج يداً ثابتة.',
    perf: { top: 70, offroad: 34, grip: 0.90, power: 0.96, mass: 1.08 }
  },
  {
    id: 'pickup', url: 'pickup-truck.glb', name: 'بيك أب', cls: 'بيك أب',
    paint: 0x3f7d4a, accent: 0x22262a,
    stats: { speed: 2, grip: 3, accel: 2 },
    blurb: 'بطيئة في الانطلاق لكنها لا تتوقف عن الدفع.',
    perf: { top: 66, offroad: 44, grip: 0.96, power: 0.90, mass: 1.30 }
  }
];
export function carById(id) {
  return CARS.find((c) => c.id === id) || CARS[0];
}

// The glTF's 30 materials are grouped into a handful of shading families, so each car
// draws in ~10 meshes for the shell and 2-3 per wheel instead of ~90 draw calls.
const BUCKETS = {
  paint:  ['paint_body', 'paint_primary_body', 'paint_body.001'],
  livery: ['livery_blue_body', 'livery_blue', 'paint_secondary_body', 'paint_accent_body',
           'stripe_body', 'stripe'],
  dark:   ['trim_matte', 'trim_matte_body', 'trim_matte_body.001', 'panel_gap', 'panel_gap_body',
           'interior', 'leather', 'flap', 'mud', 'mud_body', 'mud_light_body', 'backlight_body',
           'bays', 'caliper', 'carbon_body', 'dark_body', 'suit_body', 'helmet_body',
           'bedliner_body', 'bumper_body', 'bumper', 'chassis', 'pad_body', 'plank_body',
           'exhaust_body', 'titanium_body', 'bolt'],
  gloss:  ['trim_gloss', 'trim_gloss_body'],
  metal:  ['chrome', 'chrome_body', 'cage', 'reflector', 'reflector_body', 'rim_machined'],
  glass:  ['glass', 'mirror_glass', 'mirror_glass_body', 'mirror', 'screen', 'visor_body'],
  lightF: ['light_front', 'light_front_body', 'lamp', 'rain_light_body'],
  lightR: ['light_rear', 'light_rear_body', 'lamp_red', 'lamp_amber', 'lamp_amber_body', 'red', 'beacon'],
  rim:    ['rim_paint', 'rim'],
  tire:   ['tire', 'tyre']
};
const BUCKET_OF = {};
for (const [bucket, names] of Object.entries(BUCKETS)) {
  for (const n of names) BUCKET_OF[n] = bucket;
}

// ---------------------------------------------------------------- model loading
export const carAssets = { ready: false, template: null, error: null };

const loader = new GLTFLoader();
const templateCache = new Map();   // url -> Promise<template>

// Loads (and caches) one car model. `carAssets` always mirrors the first model loaded so
// existing callers keep working; the select screen uses the per-url cache.
export function loadCarAssets(url = MODEL_URL) {
  if (templateCache.has(url)) return templateCache.get(url);
  const p = loader.loadAsync(url).then((gltf) => {
    const tpl = buildTemplate(gltf.scene);
    if (!carAssets.ready) { carAssets.template = tpl; carAssets.ready = true; }
    p.__tpl = tpl;
    return tpl;
  }).catch((err) => {
    carAssets.error = err;
    console.error('car model failed to load', url, err);
    return null;
  });
  templateCache.set(url, p);
  return p;
}

export function loadCarModel(id) {
  return loadCarAssets(carById(id).url);
}

export function cachedTemplate(id) {
  const p = templateCache.get(carById(id).url);
  return p ? p.__tpl || null : null;
}

// Flattens the loaded scene into geometry merged per shading family, in car-local space.
// Wheels keep their own pivot so they can spin, and the front pair keeps a steering pivot.
function buildTemplate(root) {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

  const corners = {
    FL: { steer: root.getObjectByName('steer_FL'), spin: root.getObjectByName('wheel_FL') },
    FR: { steer: root.getObjectByName('steer_FR'), spin: root.getObjectByName('wheel_FR') },
    RL: { steer: null, spin: root.getObjectByName('wheel_RL') },
    RR: { steer: null, spin: root.getObjectByName('wheel_RR') }
  };

  const bodyGeos = new Map();      // bucket -> [geometry]
  const cornerGeos = {};           // FL -> { steer: Map, spin: Map }
  for (const k of Object.keys(corners)) cornerGeos[k] = { steer: new Map(), spin: new Map() };

  const ownerOf = (obj) => {
    let o = obj;
    while (o && o !== root) {
      for (const k of Object.keys(corners)) {
        if (o === corners[k].spin) return { corner: k, part: 'spin' };
        if (corners[k].steer && o === corners[k].steer) return { corner: k, part: 'steer' };
      }
      o = o.parent;
    }
    return null;
  };

  const push = (map, bucket, geo) => {
    if (!map.has(bucket)) map.set(bucket, []);
    map.get(bucket).push(geo);
  };

  root.traverse((o) => {
    if (!o.isMesh) return;
    const matName = (o.material && o.material.name) || '';
    const bucket = BUCKET_OF[matName] || 'dark';
    const owner = ownerOf(o);
    // local matrix: relative to the pivot this part belongs to (or the car root)
    const pivotWorld = owner
      ? (owner.part === 'spin' ? corners[owner.corner].spin.matrixWorld
        : corners[owner.corner].steer.matrixWorld)
      : root.matrixWorld;
    const local = new THREE.Matrix4().copy(pivotWorld).invert().multiply(o.matrixWorld);
    const geo = o.geometry.clone().applyMatrix4(local).toNonIndexed();
    for (const key of Object.keys(geo.attributes)) {
      if (key !== 'position' && key !== 'normal') geo.deleteAttribute(key);
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (owner) push(cornerGeos[owner.corner][owner.part], bucket, geo);
    else push(bodyGeos, bucket, geo);
  });

  const mergeMaps = (maps) => {
    const out = {};
    for (const [bucket, geos] of maps) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      out[bucket] = merged;
      for (const g of geos) g.dispose();
    }
    return out;
  };

  const body = mergeMaps(bodyGeos);
  const pivots = {};
  for (const k of Object.keys(corners)) {
    const pos = new THREE.Vector3().setFromMatrixPosition(corners[k].spin.matrixWorld).applyMatrix4(rootInv);
    const steerPos = corners[k].steer
      ? new THREE.Vector3().setFromMatrixPosition(corners[k].steer.matrixWorld).applyMatrix4(rootInv)
      : pos;
    pivots[k] = {
      pos,
      steerPos,
      front: !!corners[k].steer,
      steer: mergeMaps(cornerGeos[k].steer),
      spin: mergeMaps(cornerGeos[k].spin)
    };
  }

  // wheel radius from the tyre geometry, for rolling speed and ride height
  const tyre = pivots.FL.spin.tire || pivots.RL.spin.tire;
  let wheelRadius = 0.315;
  if (tyre) {
    tyre.computeBoundingBox();
    wheelRadius = Math.max(
      (tyre.boundingBox.max.y - tyre.boundingBox.min.y) * 0.5,
      (tyre.boundingBox.max.z - tyre.boundingBox.min.z) * 0.5
    );
  }

  const box = new THREE.Box3();
  for (const geo of Object.values(body)) { geo.computeBoundingBox(); box.union(geo.boundingBox); }

  return { body, pivots, wheelRadius, box };
}

// ---------------------------------------------------------------- materials
function makeMaterials(colorHex, accentHex) {
  const paintColor = new THREE.Color(colorHex);
  const accent = new THREE.Color(accentHex);
  return {
    paint: new THREE.MeshPhysicalMaterial({
      color: paintColor, metalness: 0.45, roughness: 0.22,
      clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.35
    }),
    livery: new THREE.MeshPhysicalMaterial({
      color: accent, metalness: 0.25, roughness: 0.38,
      clearcoat: 0.8, clearcoatRoughness: 0.12, envMapIntensity: 1.0
    }),
    dark: new THREE.MeshStandardMaterial({ color: 0x14161a, metalness: 0.12, roughness: 0.82, envMapIntensity: 0.7 }),
    gloss: new THREE.MeshStandardMaterial({ color: 0x0a0c0e, metalness: 0.35, roughness: 0.16, envMapIntensity: 1.1 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9aa2a8, metalness: 1.0, roughness: 0.3, envMapIntensity: 1.3 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x0a1418, metalness: 0.0, roughness: 0.05, transparent: true, opacity: 0.74,
      envMapIntensity: 2.0, clearcoat: 1.0, clearcoatRoughness: 0.02, depthWrite: false
    }),
    lightF: new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xfff0cc, emissiveIntensity: 1.6, roughness: 0.25 }),
    lightR: new THREE.MeshStandardMaterial({ color: 0x8c1008, emissive: 0xff2a12, emissiveIntensity: 0.35, roughness: 0.3 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xd6d9dc, metalness: 0.9, roughness: 0.26, envMapIntensity: 1.4 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x141517, metalness: 0.0, roughness: 0.92, envMapIntensity: 0.4 })
  };
}

// soft elliptical contact shadow, drawn under the car to ground it
let contactTex = null;
function getContactTexture() {
  if (contactTex) return contactTex;
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.05, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(0,0,0,0.72)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.32)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  contactTex = new THREE.CanvasTexture(c);
  contactTex.colorSpace = THREE.SRGBColorSpace;
  return contactTex;
}

// ---------------------------------------------------------------- mesh assembly
export function buildCarMesh(colorHex, accentHex = 0x1b1f22) {
  const car = new THREE.Group();
  const shell = new THREE.Group();          // body shell: carries the squat / dive
  car.add(shell);
  const mats = makeMaterials(colorHex, accentHex);

  car.userData.wheels = [];
  car.userData.steerWheels = [];
  car.userData.shell = shell;
  car.userData.mats = mats;
  car.userData.lightMat = mats.lightR;
  car.userData.wheelRadius = 0.315;
  car.userData.modelLoaded = false;

  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(4.4, 2.5),
    new THREE.MeshBasicMaterial({
      map: getContactTexture(), transparent: true, opacity: 0.38,
      depthWrite: false, color: 0x000000, blending: THREE.NormalBlending
    })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.035;
  blob.renderOrder = 1;
  car.add(blob);
  car.userData.blob = blob;

  return car;
}

// Adds the merged model geometry to an existing car group (called once the GLB is in).
export function attachCarModel(car, colorHex, accentHex, template) {
  const tpl = template || carAssets.template;
  if (!tpl) return false;
  const ud = car.userData;
  const mats = ud.mats;

  for (const [bucket, geo] of Object.entries(tpl.body)) {
    const mat = mats[bucket] || mats.dark;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = bucket !== 'glass';
    mesh.receiveShadow = true;
    mesh.layers.enable(1);          // layer 1 = lit by the chase-camera fill light
    ud.shell.add(mesh);
  }

  for (const [key, pivot] of Object.entries(tpl.pivots)) {
    const steerGroup = new THREE.Group();
    steerGroup.position.copy(pivot.front ? pivot.steerPos : pivot.pos);
    car.add(steerGroup);

    const spinGroup = new THREE.Group();
    if (pivot.front) spinGroup.position.copy(pivot.pos).sub(pivot.steerPos);
    steerGroup.add(spinGroup);

    for (const [bucket, geo] of Object.entries(pivot.steer)) {
      const mesh = new THREE.Mesh(geo, mats[bucket] || mats.dark);
      mesh.castShadow = true;
      mesh.layers.enable(1);
      steerGroup.add(mesh);
    }
    for (const [bucket, geo] of Object.entries(pivot.spin)) {
      const mesh = new THREE.Mesh(geo, mats[bucket] || mats.dark);
      mesh.castShadow = true;
      mesh.layers.enable(1);
      spinGroup.add(mesh);
    }

    ud.wheels.push(spinGroup);
    if (pivot.front) ud.steerWheels.push(steerGroup);
  }

  ud.wheelRadius = tpl.wheelRadius || 0.315;
  ud.modelLoaded = true;
  return true;
}

export class Car {
  constructor(scene, opts) {
    this.name = opts.name || 'car';
    this.isPlayer = !!opts.isPlayer;
    this.color = opts.color;
    this.accent = opts.accent;
    this.mesh = buildCarMesh(opts.color, opts.accent);
    scene.add(this.mesh);
    this.pos = new THREE.Vector3(opts.x || 0, 0, opts.z || 0);
    this.heading = opts.heading || 0;
    this.speed = 0;
    this.steer = 0;
    this.nitro = 1;
    this.nitroActive = false;
    this.wheelSpin = 0;
    this.offroad = false;
    this.roll = 0;
    this.pitch = 0;
    this.squat = 0;          // nose lift under power / dive under braking
    this.brakeGlow = 0;
    this.baseMax = opts.maxSpeed || MAX_ONROAD;
    this.offroadMax = opts.offroadMax || MAX_OFFROAD;
    this.grip = opts.grip || 1;
    this.power = opts.power || 1;
    this.mass = opts.mass || 1;
    this.skill = opts.skill !== undefined ? opts.skill : 1;   // AI cornering care
    this.laneOffset = opts.laneOffset || 0;
    this.finished = false;
    this.finishTime = 0;
    this.hitTimer = 0;
    this.progress = 0;
  }

  // attach the real geometry once the model is available
  attachModel() {
    if (this.mesh.userData.modelLoaded) return true;
    const ok = attachCarModel(this.mesh, this.color, this.accent, this.template || null);
    if (ok && this.isPlayer && ACTIVE_STAGE && ACTIVE_STAGE.sky === 'night') this.addHeadlights();
    return ok;
  }

  // Night stages: two headlight beams plus a dim cool fill so the car reads.
  // No shadows on the beams, so the shadow budget does not change.
  addHeadlights() {
    if (this.headlights) return;
    this.headlights = [];
    for (const side of [-0.62, 0.62]) {
      // penumbra stays small so the pool has a readable cut-off instead of a soft blob
      const beam = new THREE.SpotLight(0xfff2d6, 190, 95, 0.30, 0.18, 1.25);
      beam.position.set(side, 0.80, 1.9);
      beam.target.position.set(side * 2.4, -1.05, 34);
      this.mesh.add(beam);
      this.mesh.add(beam.target);
      this.headlights.push(beam);
    }
    const fill = new THREE.PointLight(0x9fb6ff, 14, 16, 1.4);
    fill.position.set(0, 3.4, -3.2);
    this.mesh.add(fill);
  }

  get kmh() { return Math.abs(this.speed) * 3.6; }

  update(dt, input, dust) {
    const maxSpeed = (this.offroad ? this.offroadMax : this.baseMax);
    const throttle = input.throttle || 0;
    const brake = input.brake || 0;
    const steerIn = input.steer || 0;
    const prevSpeed = this.speed;

    // nitro
    const wantNitro = !!input.nitro && this.nitro > 0.02 && throttle > 0;
    this.nitroActive = wantNitro;
    if (wantNitro) this.nitro = Math.max(0, this.nitro - dt * 0.30);
    else this.nitro = Math.min(1, this.nitro + dt * 0.07);

    const topSpeed = maxSpeed * (this.nitroActive ? 1.25 : 1);
    const accel = (this.offroad ? 11 : (this.nitroActive ? 38 : 24)) * this.power;
    if (throttle > 0) {
      if (this.speed < topSpeed) this.speed += accel * throttle * dt;
    } else if (brake > 0) {
      this.speed -= 34 * brake * dt;
    } else {
      this.speed -= (this.offroad ? 9 : 5.2) * dt;      // engine braking / drag
    }
    if (this.speed > topSpeed) this.speed = damp(this.speed, topSpeed, 2.2, dt);
    if (this.speed < -8) this.speed = -8;

    // steering: tighter at low speed, gentler at top speed
    const speedFactor = clamp(Math.abs(this.speed) / 26, 0, 1);
    const highSpeedDamp = lerp(1, 0.55, clamp(this.speed / MAX_ONROAD, 0, 1));
    this.steer = damp(this.steer, steerIn, 12, dt);
    const turnRate = 1.35 * speedFactor * highSpeedDamp * (this.offroad ? 0.8 : 1) * this.grip;
    this.heading += this.steer * turnRate * dt * (this.speed >= 0 ? 1 : -1);

    // move
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    this.pos.x += fx * this.speed * dt;
    this.pos.z += fz * this.speed * dt;

    // keep inside the desert strip
    const lat = lateralOffset(this.pos.x, this.pos.z);
    if (Math.abs(lat) > 250) {
      const cx = this.pos.x - lat;
      this.pos.x = cx + Math.sign(lat) * 250;
      this.speed *= 0.94;
    }
    if (this.pos.z < 0) this.pos.z = 0;

    this.offroad = Math.abs(lateralOffset(this.pos.x, this.pos.z)) > ROAD_HALF + 1.5;

    // ground follow + body attitude
    const gy = groundY(this.pos.x, this.pos.z);
    this.pos.y = damp(this.pos.y || gy, gy, 14, dt);
    const ahead = 2.4, side = 1.2;
    const hF = groundY(this.pos.x + fx * ahead, this.pos.z + fz * ahead);
    const hB = groundY(this.pos.x - fx * ahead, this.pos.z - fz * ahead);
    const rx = Math.cos(this.heading), rz = -Math.sin(this.heading);
    const hR = groundY(this.pos.x + rx * side, this.pos.z + rz * side);
    const hL = groundY(this.pos.x - rx * side, this.pos.z - rz * side);
    const targetPitch = Math.atan2(hF - hB, ahead * 2);
    const targetRoll = Math.atan2(hL - hR, side * 2) - this.steer * clamp(this.speed / MAX_ONROAD, 0, 1) * 0.09;
    this.pitch = damp(this.pitch, targetPitch, 9, dt);
    this.roll = damp(this.roll, targetRoll, 9, dt);

    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(0, 0, 0);
    this.mesh.rotation.order = 'YXZ';
    this.mesh.rotation.y = this.heading;
    this.mesh.rotation.x = -this.pitch;
    this.mesh.rotation.z = -this.roll;

    // weight transfer: the shell lifts at the nose under power and dives under braking
    const ud = this.mesh.userData;
    const accelNow = (this.speed - prevSpeed) / Math.max(dt, 1e-4);
    const targetSquat = clamp(-accelNow * 0.0032, -0.05, 0.055);
    this.squat = damp(this.squat, targetSquat, 7, dt);
    ud.shell.rotation.x = this.squat;

    // brake lights glow while braking (bloom picks the emissive up)
    const braking = brake > 0.05 && this.speed > 0.3;
    this.brakeGlow = damp(this.brakeGlow, braking ? 1 : 0, 16, dt);
    if (ud.lightMat) ud.lightMat.emissiveIntensity = 0.35 + this.brakeGlow * 6.0;

    // wheels: spin with speed, front pair steers with the input
    this.wheelSpin += this.speed * dt / (ud.wheelRadius || 0.315);
    for (const w of ud.wheels) w.rotation.x = this.wheelSpin;
    const steerAngle = this.steer * 0.42;
    for (const s of ud.steerWheels) s.rotation.y = steerAngle;

    // dust / tyre smoke off the rear wheels
    if (dust && Math.abs(this.speed) > 4) {
      const rate = this.offroad ? 6.0 : 2.4;
      const braking = brake > 0.05 && this.speed > 4;
      const count = (Math.random() < rate * dt * 60 ? 1 : 0) + (braking && Math.random() < 0.6 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const sideSign = Math.random() < 0.5 ? -1 : 1;
        const ox = sideSign * 0.78;
        dust.emit(
          this.pos.x - fx * 1.35 + rx * ox,
          this.pos.y + 0.18,
          this.pos.z - fz * 1.35 + rz * ox,
          this.offroad ? 1.1 : 0.6,
          0.55 + Math.abs(this.speed) / 70,
          (this.offroad ? 1.7 : 1.15) * (braking ? 1.5 : 1.0)
        );
      }
    }

    // rank progress = distance along z
    this.progress = this.pos.z;
  }
}
