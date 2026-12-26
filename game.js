// Desert Rally 3D - main game loop.
import * as THREE from './three.module.js';
import { buildTrack, groundY, centreX, lateralOffset, collidersNear, STAGE_LENGTH, roadHeading, ACTIVE_STAGE } from './track.js';
import { STAGES, saveStageId } from './stages.js';
import { buildSky, buildLights, buildScenery, Dust, SUN_DIR, buildEnvironment, FOG_COLOR, skyPalette, weatherPreset, AirDust } from './scenery.js';
import { loadTextures } from './textures.js';
import { Car, CARS, carById, loadCarModel } from './car.js';
import { aiInput } from './ai.js';
import { Hud } from './hud.js';
import { clamp, damp, lerp, wrapAngle } from './util.js';
import { GameAudio } from './audio.js';
import { MusicPlayer, parseMusicLink } from './embeds.js';
import { createFlare, createStreaks, createSparks, createNitroFlames } from './effects.js';
import { PostFX } from './postfx.js';

const FINISH_Z = STAGE_LENGTH - 20;

// ---------- renderer / scene ----------
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;

const SKY_MODE = ACTIVE_STAGE.sky || 'evening';
const skyPal = skyPalette(SKY_MODE);
const WEATHER_ID = new URLSearchParams(location.search).get('weather') || ACTIVE_STAGE.weather || 'clear';
const WX = weatherPreset(WEATHER_ID);
const scene = new THREE.Scene();
const fogColor = WX.tint ? new THREE.Color(skyPal.fog).lerp(new THREE.Color(WX.tint), 0.45) : new THREE.Color(skyPal.fog);
scene.fog = new THREE.FogExp2(fogColor.getHex(), skyPal.fogDensity * WX.fogMul);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.4, 4000);

scene.add(camera);
const streaks = createStreaks(camera);
const sparks = createSparks(scene);
const flare = createFlare();
const audio = new GameAudio();
const music = new MusicPlayer(document.getElementById('playerHost'));

// PBR maps (CC0, Poly Haven). Never throws: missing files fall back to flat materials.
const tex = await loadTextures();

const sky = buildSky(scene, SKY_MODE, WEATHER_ID);
const lights = buildLights(scene, SKY_MODE, WEATHER_ID);
// cool fill that follows the chase camera and only lights the cars (layer 1),
// so the paint keeps a readable shape even when the sun is behind the car
const carFill = new THREE.DirectionalLight(0x9fc2e8, 0.6);
carFill.layers.set(1);
scene.add(carFill);
scene.add(carFill.target);
const postfx = new PostFX(renderer, scene, camera);
postfx.setSize(window.innerWidth, window.innerHeight);
const trackMeshes = buildTrack(scene, tex);
buildScenery(scene, tex);
const dust = new Dust(scene, 2200);
dust.intensity = WX.dustMul;
const airDust = new AirDust(scene, 900, WX.tint || 0xd8a878);
airDust.setDensity(WX.air);
const envMap = buildEnvironment(renderer, sky, SKY_MODE);
scene.environment = envMap;

// ---------- cars ----------
const CAR_KEY = 'desertRally.car';
function readCarId() {
  const q = new URLSearchParams(location.search).get('car');   // ?car=formula wins, for sharing a race
  if (q && CARS.some((c) => c.id === q)) return q;
  try { const v = localStorage.getItem(CAR_KEY); if (v && CARS.some((c) => c.id === v)) return v; } catch (e) {}
  return 'rally';
}
export function saveCarId(id) { try { localStorage.setItem(CAR_KEY, id); } catch (e) {} }
const SELECTED_CAR = carById(readCarId());

const player = new Car(scene, {
  name: 'player', isPlayer: true, color: SELECTED_CAR.paint, accent: SELECTED_CAR.accent,
  x: centreX(6), z: 6, heading: roadHeading(6),
  maxSpeed: SELECTED_CAR.perf.top, offroadMax: SELECTED_CAR.perf.offroad,
  grip: SELECTED_CAR.perf.grip, power: SELECTED_CAR.perf.power, mass: SELECTED_CAR.perf.mass
});
player.carId = SELECTED_CAR.id;

const START_SLOTS = [
  { z: 70, lane: -4.0 }, { z: 122, lane: 4.5 }, { z: 178, lane: -1.5 },
  { z: 238, lane: 5.0 }, { z: 302, lane: -5.0 }
];
// The field is mixed: every rival drives a different class from the garage, starting with
// the classes the player did not pick, so no two cars on the grid look the same.
const FIELD_ORDER = CARS.map((c) => c.id).filter((id) => id !== SELECTED_CAR.id);
const opponents = START_SLOTS.map((slot, i) => {
  const spec = carById(FIELD_ORDER[i % FIELD_ORDER.length]);
  const car = new Car(scene, {
    name: 'ai' + (i + 1), color: spec.paint, accent: spec.accent,
    x: centreX(slot.z) + slot.lane, z: slot.z, heading: roadHeading(slot.z),
    maxSpeed: Math.min(spec.perf.top, 70.5 + i * 2.1),
    offroadMax: spec.perf.offroad, grip: spec.perf.grip * 0.99,
    power: spec.perf.power, mass: spec.perf.mass,
    skill: 0.95 + i * 0.018,
    laneOffset: slot.lane
  });
  car.carId = spec.id;
  car.phase = i * 1.9;
  return car;
});
const cars = [player, ...opponents];

const nitroFlames = cars.map((c) => createNitroFlames(c.mesh));

// Load each distinct car model once, then give it to every car that asked for it.
for (const id of [...new Set(cars.map((c) => c.carId))]) {
  loadCarModel(id).then((tpl) => {
    if (!tpl) return;
    for (const c of cars) {
      if (c.carId !== id) continue;
      c.template = tpl;
      c.attachModel();
    }
  });
}

// ---------- hud / state ----------
const hud = new Hud();

// ---------- stage select ----------
const stageListEl = document.getElementById('stageList');
if (stageListEl) {
  for (const st of STAGES) {
    const card = document.createElement('button');
    card.className = 'stageCard' + (st.id === ACTIVE_STAGE.id ? ' sel' : '');
    card.innerHTML = `<b>${st.name}</b><span>${(st.length / 1000).toFixed(1)} كم · ${st.subtitle || ''}</span>`;
    card.addEventListener('click', () => {
      if (st.id === ACTIVE_STAGE.id) return;
      saveStageId(st.id);
      location.reload();
    });
    stageListEl.appendChild(card);
  }
}
// ---------- car select ----------
const carListEl = document.getElementById('carList');
if (carListEl) {
  for (const spec of CARS) {
    const card = document.createElement('button');
    card.className = 'carCard' + (spec.id === SELECTED_CAR.id ? ' sel' : '');
    const bars = ['speed', 'grip', 'accel']
      .map((k) => `<div class="carBar"><i style="width:${(spec.stats[k] / 5) * 100}%"></i></div>`)
      .join('');
    card.innerHTML = `<div class="carHead"><b>${spec.name}</b><span>${spec.cls}</span></div>`
      + `<div class="carBars">${bars}</div>`
      + `<div class="carBlurb">${spec.blurb}</div>`;
    card.addEventListener('click', () => {
      if (spec.id === SELECTED_CAR.id) return;
      saveCarId(spec.id);
      location.reload();
    });
    carListEl.appendChild(card);
  }
}

const stageNameEl = document.getElementById('stageName');
if (stageNameEl) stageNameEl.textContent = `${ACTIVE_STAGE.name} · ${(STAGE_LENGTH / 1000).toFixed(1)} كم · ${WX.label}`;
const state = {
  phase: 'intro',      // intro | countdown | racing | finished
  time: 0,
  countdown: 0,
  place: cars.length,
  best: null,
  topSpeed: 0,
  lastFrame: performance.now(),
  paused: false
};

const keys = new Set();
const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'nitro'
};

function playerInput() {
  const up = keys.has('up'), down = keys.has('down');
  const left = keys.has('left'), right = keys.has('right');
  return {
    throttle: up ? 1 : 0,
    brake: down ? 1 : 0,
    steer: (left ? 1 : 0) - (right ? 1 : 0),
    nitro: keys.has('nitro')
  };
}

window.addEventListener('keydown', (e) => {
  const k = KEYMAP[e.code];
  if (k) { keys.add(k); e.preventDefault(); }
  if (e.code === 'Enter' || e.code === 'Space') {
    if (state.phase === 'intro') startRace();
    else if (state.phase === 'finished') restart();
  }
  if (e.code === 'KeyR') restart();
});
window.addEventListener('keyup', (e) => {
  const k = KEYMAP[e.code];
  if (k) { keys.delete(k); e.preventDefault(); }
});
window.addEventListener('blur', () => keys.clear());

document.getElementById('startBtn').addEventListener('click', () => {
  if (state.phase === 'intro') startRace();
});
document.getElementById('restartBtn').addEventListener('click', restart);

// ---------- flow ----------
function resetCars() {
  player.pos.set(centreX(6), groundY(centreX(6), 6), 6);
  player.heading = roadHeading(6);
  player.gridX = player.pos.x; player.gridY = player.pos.y; player.gridZ = player.pos.z;
  player.gridHeading = player.heading;
  player.speed = 0; player.nitro = 1; player.finished = false; player.steer = 0;
  opponents.forEach((car, i) => {
    const slot = START_SLOTS[i];
    car.pos.set(centreX(slot.z) + slot.lane, groundY(centreX(slot.z) + slot.lane, slot.z), slot.z);
    car.heading = roadHeading(slot.z);
    car.gridX = car.pos.x; car.gridY = car.pos.y; car.gridZ = car.pos.z;
    car.gridHeading = car.heading;
    car.speed = 0; car.finished = false; car.finishTime = 0;
  });
  for (const c of cars) { c.mesh.position.copy(c.pos); c.mesh.rotation.y = c.heading; }
}

function startRace() {
  document.getElementById('intro').classList.add('hidden');
  resetCars();
  state.phase = 'countdown';
  state.countdown = 3.4;
  state.time = 0;
  state.topSpeed = 0;
  hud.hideResults();
  hud.message('استعد...', 0);
}

function restart() {
  document.getElementById('intro').classList.add('hidden');
  hud.hideResults();
  resetCars();
  state.phase = 'countdown';
  state.countdown = 3.4;
  state.time = 0;
  state.topSpeed = 0;
  hud.message('استعد...', 0);
}

function finishRace() {
  state.phase = 'finished';
  player.finished = true;
  player.finishTime = state.time;
  const place = computePlace();
  state.finalPlace = place;
  if (!state.best || state.time < state.best) state.best = state.time;
  hud.message('', 1);
  hud.clearMessage();
  hud.showResults(place, cars.length, state.time, state.best, state.topSpeed || 0);
}

function computePlace() {
  let ahead = 0;
  for (const c of opponents) if (c.pos.z > player.pos.z + 0.01) ahead++;
  return ahead + 1;
}

// ---------- collisions ----------
const tmpV = new THREE.Vector3();
function resolveCollisions() {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const distSq = dx * dx + dz * dz;
      const minD = 3.4;
      if (distSq < minD * minD && distSq > 0.0001) {
        const dist = Math.sqrt(distSq);
        const push = (minD - dist) * 0.5;
        const nx = dx / dist, nz = dz / dist;
        a.pos.x -= nx * push; a.pos.z -= nz * push;
        b.pos.x += nx * push; b.pos.z += nz * push;
        const rel = Math.abs(a.speed - b.speed);
        // momentum transfer: both cars get shoved along the contact normal, the one
        // that was hit harder also gets a sideways kick and a spin impulse
        const force = clamp(3.0 + rel * 0.75, 3.0, 18.0);
        const aHit = Math.abs(a.speed) >= Math.abs(b.speed);
        const pushA = force * (aHit ? 0.55 : 1.0);
        const pushB = force * (aHit ? 1.0 : 0.55);
        a.pushX = (a.pushX || 0) - nx * pushA;
        a.pushZ = (a.pushZ || 0) - nz * pushA;
        b.pushX = (b.pushX || 0) + nx * pushB;
        b.pushZ = (b.pushZ || 0) + nz * pushB;
        // sideways component of the contact kicks the car into a slide
        const tangent = -nz * (a.isPlayer ? 1 : -1);
        a.pushSpin = (a.pushSpin || 0) + tangent * force * 0.020 * (aHit ? 0.6 : 1.2);
        b.pushSpin = (b.pushSpin || 0) - tangent * force * 0.020 * (aHit ? 1.2 : 0.6);
        if (aHit) { b.speed *= 0.90; a.speed *= 0.975; }
        else { a.speed *= 0.90; b.speed *= 0.975; }
        dust.emit((a.pos.x + b.pos.x) * 0.5, (a.pos.y + b.pos.y) * 0.5 + 0.3, (a.pos.z + b.pos.z) * 0.5, 2.4, 1.4, 2.2);
        if (a.isPlayer || b.isPlayer) {
          player.speed *= 0.985;
          hud.message('احترس!', 600);
          audio.impact(0.5 + Math.min(0.5, rel / 20));
          camShake = Math.max(camShake, 0.18 + Math.min(0.45, rel / 26));
          sparks.burst(
            (a.pos.x + b.pos.x) * 0.5, (a.pos.y + b.pos.y) * 0.5 + 0.6, (a.pos.z + b.pos.z) * 0.5,
            10 + Math.min(22, rel * 1.6), rel
          );
        }
        a.speed *= 0.995; b.speed *= 0.995;
      }
    }
  }
}

// ---------- roadside furniture collisions ----------
const nearColliders = [];
const CAR_RADIUS = 1.05;
let worldHits = 0;
function resolveWorldCollisions(car) {
  collidersNear(car.pos.z, nearColliders);
  for (let i = 0; i < nearColliders.length; i++) {
    const c = nearColliders[i];
    const dx = car.pos.x - c.x;
    const dz = car.pos.z - c.z;
    const minD = c.r + CAR_RADIUS;
    const d2 = dx * dx + dz * dz;
    if (d2 > minD * minD || d2 < 1e-6) continue;
    const d = Math.sqrt(d2);
    const nx = dx / d, nz = dz / d;
    const depth = minD - d;
    // hard shove out of the object
    car.pos.x += nx * depth;
    car.pos.z += nz * depth;
    const impact = Math.abs(car.speed);
    // speed cost grows with how fast you hit it; a scrape is cheap, a square hit hurts
    const hitStrength = Math.min(1, depth / 0.9);
    car.speed *= (1 - 0.42 * hitStrength);
    // kick back toward the road, plus a little spin
    car.pushX = (car.pushX || 0) + nx * (2 + impact * 0.22);
    car.pushZ = (car.pushZ || 0) + nz * (2 + impact * 0.22);
    car.pushSpin = (car.pushSpin || 0) + (Math.random() - 0.5) * 0.9;
    worldHits++;
    if (car.isPlayer) {
      camShake = Math.max(camShake, 0.12 + Math.min(0.5, impact / 60));
      audio.impact(0.35 + Math.min(0.5, impact / 70));
      sparks.burst(car.pos.x, car.pos.y + 0.7, car.pos.z, 8 + Math.min(16, impact * 0.3), impact * 0.5);
      dust.emit(car.pos.x, car.pos.y + 0.3, car.pos.z, 1.6, 1.2, 1.8);
    }
  }
}

// ---------- camera ----------
const camForward = new THREE.Vector3();
const camPos = new THREE.Vector3(player.pos.x, player.pos.y + 7, player.pos.z - 13);
const camLook = new THREE.Vector3();
let camShake = 0;

function updateCamera(dt) {
  const speedT = clamp(player.speed / 72, 0, 1.3);

  // ---- cinematic sweep while the lights count down ----
  if (state.phase === 'countdown') {
    const t = clamp(1 - state.countdown / 3.4, 0, 1);
    const ease = t * t * (3 - 2 * t);
    const ang = lerp(Math.PI * 0.30, Math.PI * 1.0, ease);
    const radius = lerp(10.5, 7.4, ease);
    const height = lerp(3.6, 2.7, ease);
    const cx = player.pos.x + Math.sin(player.heading + ang) * radius;
    const cz = player.pos.z + Math.cos(player.heading + ang) * radius;
    const gy = groundY(cx, cz) + 1.6;
    camPos.x = damp(camPos.x, cx, 4.5, dt);
    camPos.y = damp(camPos.y, Math.max(height + player.pos.y, gy), 4.5, dt);
    camPos.z = damp(camPos.z, cz, 4.5, dt);
    camera.position.copy(camPos);
    camLook.set(player.pos.x, player.pos.y + 1.0, player.pos.z);
    camera.lookAt(camLook);
    camera.rotation.z += Math.sin(t * Math.PI) * 0.035;
    const fovC = lerp(52, 62, ease);
    if (Math.abs(camera.fov - fovC) > 0.05) {
      camera.fov = damp(camera.fov, fovC, 4, dt);
      camera.updateProjectionMatrix();
    }
    sky.position.copy(camera.position);
    carFill.position.copy(camera.position);
    carFill.target.position.copy(player.pos);
    carFill.target.updateMatrixWorld();
    return;
  }

  const back = 6.7 + speedT * 1.15;
  const height = 2.8 + speedT * 0.6;
  const fx = Math.sin(player.heading), fz = Math.cos(player.heading);
  tmpV.set(player.pos.x - fx * back, player.pos.y + height, player.pos.z - fz * back);
  // keep the camera above the ground
  const gy = groundY(tmpV.x, tmpV.z) + 2.0;
  if (tmpV.y < gy) tmpV.y = gy;
  const lambda = 6.5 + speedT * 3.2;
  camPos.x = damp(camPos.x, tmpV.x, lambda, dt);
  camPos.y = damp(camPos.y, tmpV.y, lambda, dt);
  camPos.z = damp(camPos.z, tmpV.z, lambda, dt);
  camera.position.copy(camPos);

  // look-ahead: aim down the road centre so corners open up before you reach them
  const lookDist = 15 + speedT * 26;
  const lz = player.pos.z + lookDist;
  const straightX = player.pos.x + fx * lookDist;
  const lx = lerp(straightX, centreX(lz), 0.62);
  camLook.set(lx, player.pos.y + 1.55 + speedT * 0.45, lz);

  const jitter = camShake * 1.5 + speedT * speedT * 0.05 + (player.nitroActive ? 0.035 : 0);
  if (jitter > 0.001) {
    camLook.x += (Math.random() - 0.5) * jitter;
    camLook.y += (Math.random() - 0.5) * jitter;
    camShake *= 0.9;
  }
  camera.lookAt(camLook);
  // speed lean: bank into the corner, plus the body roll of the car
  camera.rotation.z += -player.steer * 0.075 * clamp(player.speed / 55, 0, 1)
    + player.roll * 0.4;
  const fov = 63 + speedT * 17 + (player.nitroActive ? 6 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = damp(camera.fov, fov, 3, dt);
    camera.updateProjectionMatrix();
  }
  sky.position.copy(camera.position);
  carFill.position.copy(camera.position);
  carFill.target.position.copy(player.pos);
  carFill.target.updateMatrixWorld();
}

// ---------- loop ----------
let frames = 0, fpsTime = 0;
// adaptive quality state
let manualQuality = false;      // set when the player picks a level by hand
let lowStreak = 0;              // consecutive slow windows
let autoDrops = 0;              // automatic downgrades this session
const bootAt = performance.now();
let lastFps = 60;

function step(dt) {
  if (state.phase === 'countdown') {
    state.countdown -= dt;
    const n = Math.ceil(state.countdown - 0.4);
    if (state.countdown > 0.4) {
      if (n !== state.lastCount) { state.lastCount = n; hud.message(n > 0 ? String(n) : 'انطلق!', 0); }
    } else {
      hud.message('انطلق!', 700);
      state.phase = 'racing';
    }
  }

  const racing = state.phase === 'racing';
  if (racing) state.time += dt;

  if (AUTOPILOT && racing) {
    const tz = player.pos.z;
    const targetX = centreX(tz + 28 + player.speed * 0.5);
    const desired = Math.atan2(targetX - player.pos.x, 28 + player.speed * 0.5);
    const err = wrapAngle(desired - player.heading);
    keys.delete('left'); keys.delete('right');
    if (err > 0.02) keys.add('left'); else if (err < -0.02) keys.add('right');
    keys.add('up');
    if (player.nitro > 0.4) keys.add('nitro'); else keys.delete('nitro');
  }
  if (racing) {
    player.update(dt, playerInput(), dust);
    player.speed = Math.max(player.speed, 0);
  } else {
    // hold the grid: no rolling backwards while the lights count down
    player.speed = 0;
    player.steer = 0;
    player.pos.set(player.gridX, player.gridY, player.gridZ);
    player.heading = player.gridHeading;
    player.mesh.position.copy(player.pos);
    player.mesh.rotation.set(0, player.heading, 0);
    player.nitro = Math.min(1, player.nitro + dt * 0.15);
  }
  if (player.nitroActive) camShake = Math.max(camShake, 0.06);

  for (const car of opponents) {
    if (racing) {
      car.update(dt, aiInput(car, state.time, cars), dust);
    } else {
      car.speed = 0;
      car.pos.set(car.gridX, car.gridY, car.gridZ);
      car.heading = car.gridHeading;
      car.mesh.position.copy(car.pos);
      car.mesh.rotation.set(0, car.heading, 0);
    }
  }

  if (racing) {
    resolveCollisions();
    for (const c of cars) resolveWorldCollisions(c);
  }

  // integrate the shove impulses from contact: sideways slide, drift back, settle
  for (const c of cars) {
    if (c.pushX === undefined) { c.pushX = 0; c.pushZ = 0; c.pushSpin = 0; continue; }
    if (Math.abs(c.pushX) < 0.01 && Math.abs(c.pushZ) < 0.01 && Math.abs(c.pushSpin) < 0.001) {
      c.pushX = 0; c.pushZ = 0; c.pushSpin = 0; continue;
    }
    c.pos.x += c.pushX * dt;
    c.pos.z += c.pushZ * dt;
    c.heading += c.pushSpin * dt;
    const decay = Math.exp(-2.6 * dt);
    c.pushX *= decay;
    c.pushZ *= decay;
    c.pushSpin *= Math.exp(-3.2 * dt);
    // never let a shove throw a car off the world
    const off = lateralOffset(c.pos.x, c.pos.z);
    if (Math.abs(off) > 70) {
      c.pos.x = centreX(c.pos.z) + Math.sign(off) * 70;
      c.pushX = 0;
    }
    c.mesh.position.copy(c.pos);
    c.mesh.rotation.y = c.heading;
  }

  audio.update(player.speed, player.nitroActive, player.offroad, dt);
  streaks.update(dt, Math.abs(player.speed));

  const place = state.phase === 'finished' ? state.finalPlace : computePlace();
  state.place = place;
  hud.setRank(place, cars.length);
  hud.setSpeed(player.kmh);
  const remaining = Math.max(0, FINISH_Z - player.pos.z);
  hud.setDistance(remaining, 1 - remaining / FINISH_Z);
  hud.setNitro(player.nitro, player.nitroActive);
  hud.setTime(state.time);
  hud.setCars([player, ...opponents], FINISH_Z);
  if (racing) state.topSpeed = Math.max(state.topSpeed || 0, player.kmh);

  if (racing && player.pos.z >= FINISH_Z) finishRace();

  lights.sun.position.set(player.pos.x + SUN_DIR.x * 200, player.pos.y + SUN_DIR.y * 200, player.pos.z + SUN_DIR.z * 200);
  lights.sun.target.position.set(player.pos.x, player.pos.y, player.pos.z);

  dust.update(dt);
  airDust.update(dt, camera.position, WX.air > 1500 ? 1.7 : 1.0);
  sparks.update(dt);
  for (let i = 0; i < cars.length; i++) nitroFlames[i].update(dt, cars[i]);
  if (sky.userData && sky.userData.uniforms) sky.userData.uniforms.time.value += dt;
  if (DEBUG_CAM === 'top') {
    camera.position.set(player.pos.x, player.pos.y + 90, player.pos.z - 70);
    camera.lookAt(player.pos.x, player.pos.y, player.pos.z + 40);
  } else {
    updateCamera(dt);
  }
}

const sunScreen = new THREE.Vector3();
const horizonPt = new THREE.Vector3();

// Where the sun and the horizon sit on screen this frame: the composite pass uses
// both for the light shafts, the haze band and the far-field softening.
function sunScreenState() {
  camera.getWorldDirection(camForward);
  const facing = clamp(camForward.dot(SUN_DIR), 0, 1);
  sunScreen.copy(SUN_DIR).multiplyScalar(1200).add(camera.position).project(camera);
  const inFront = sunScreen.z < 1;
  horizonPt.set(camForward.x, 0, camForward.z).normalize().multiplyScalar(4000).add(camera.position);
  horizonPt.y = camera.position.y;
  horizonPt.project(camera);
  return {
    sunUV: { x: sunScreen.x * 0.5 + 0.5, y: sunScreen.y * 0.5 + 0.5 },
    sunVis: inFront ? facing : 0,
    horizonY: clamp(horizonPt.y * 0.5 + 0.5, 0.05, 0.95)
  };
}

function tick(now) {
  requestAnimationFrame(tick);
  let dt = clamp((now - state.lastFrame) / 1000, 0, 0.1);
  state.lastFrame = now;
  if (FIXED_DT) dt = FIXED_DT;
  if (FREEZE) dt = 0;
  step(dt);
  const sunState = sunScreenState();
  postfx.render(dt, { speed: player.kmh, nitro: player.nitroActive, ...sunState });
  flare.render(renderer, camera, SUN_DIR, clamp(camForward.dot(SUN_DIR), 0, 1) * 1.2);

  if (DEBUG_CAM) {
    const el = document.getElementById('err');
    const info = renderer.info.render;
    el.textContent = 'DBG tris=' + info.triangles + ' calls=' + info.calls +
      ' cam=' + camera.position.x.toFixed(1) + ',' + camera.position.y.toFixed(1) + ',' + camera.position.z.toFixed(1) +
      ' player=' + player.pos.x.toFixed(1) + ',' + player.pos.y.toFixed(1) + ',' + player.pos.z.toFixed(1) +
      ' kmh=' + player.kmh.toFixed(0) + ' place=' + state.place + ' phase=' + state.phase + ' t=' + state.time.toFixed(1) +
      ' | ' + cars.map(c => c.name + ':' + c.pos.z.toFixed(0) + '/' + c.kmh.toFixed(0)).join(' ');
  }

  frames++; fpsTime += dt;
  if (fpsTime > 2) {
    const fps = frames / fpsTime;
    lastFps = fps;
    frames = 0; fpsTime = 0;
    const warm = (performance.now() - bootAt) < 4500;   // ignore shader/texture warm-up
    const pr = renderer.getPixelRatio();
    if (FORCE_Q != null || warm) {
      // quality pinned for render checks, or still loading
    } else if (manualQuality) {
      // an explicit choice is never overridden; only a quiet hint is offered
      const hint = document.getElementById('qualityHint');
      if (hint) {
        const slow = fps < 40;
        hint.textContent = slow ? 'الإطارات ' + Math.round(fps) + ' — تقدر تنزل الجودة لو حابب' : '';
        hint.classList.toggle('show', slow);
      }
    } else {
      if (fps < 40) lowStreak++; else lowStreak = 0;
      // three slow windows in a row (~6 s) before acting, and at most two auto drops
      if (lowStreak >= 3 && autoDrops < 2) {
        if (postfx.level > 1) { setQuality(postfx.level - 1); autoDrops++; }
        else if (pr > 1) { renderer.setPixelRatio(Math.max(1, pr - 0.15)); autoDrops++; }
        lowStreak = 0;
      } else if (fps > 58 && pr < Math.min(window.devicePixelRatio || 1, 1.5)) {
        renderer.setPixelRatio(Math.min(pr + 0.1, 1.5));
      }
    }
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  postfx.setSize(window.innerWidth, window.innerHeight);
});

// ---------- graphics quality ----------
function setQuality(level) {
  level = clamp(Math.round(level), 0, 3);
  window.__qualityLevel = level;
  postfx.setLevel(level);
  dust.setIntensity(level === 0 ? 0.5 : (level === 1 ? 0.7 : 1));
  const sel = document.getElementById('qualitySel');
  if (sel && parseInt(sel.value, 10) !== level) sel.value = String(level);
}
const FORCE_Q = new URLSearchParams(location.search).has('q')
  ? parseInt(new URLSearchParams(location.search).get('q'), 10) : null;
setQuality(FORCE_Q != null ? FORCE_Q : 2);

// ---------- audio + settings ----------
const initAudio = () => { audio.init(); };
window.addEventListener('pointerdown', initAudio, { once: true });
window.addEventListener('keydown', initAudio, { once: true });

const settingsEl = document.getElementById('settings');
if (settingsEl) {
  const settingsEl = document.getElementById('settings');
  const musicToggle = document.getElementById('musicToggle');
  const musicStatus = document.getElementById('musicStatus');
  const playerWrap = document.getElementById('playerWrap');
  const musicVolEl = document.getElementById('musicVol');
  const sfxToggle = document.getElementById('sfxToggle');
  const sfxVolEl = document.getElementById('sfxVol');
  let musicLoaded = false;

  document.getElementById('gearBtn').addEventListener('click', () => {
    audio.init();
    settingsEl.classList.toggle('hidden');
    if (!settingsEl.classList.contains('hidden')) keys.clear();
  });
  document.getElementById('settingsClose').addEventListener('click', () => settingsEl.classList.add('hidden'));

  musicToggle.addEventListener('change', () => {
    audio.init();
    if (musicToggle.checked) {
      if (!musicLoaded) {
        musicStatus.className = '';
        musicStatus.textContent = 'الصق رابط يوتيوب أو سبوتيفاي ثم اضغط شغّل';
        musicToggle.checked = false;
        return;
      }
      music.play();
      playerWrap.classList.add('on');
    } else {
      music.pause();
    }
  });

  document.getElementById('musicLoad').addEventListener('click', () => {
    audio.init();
    const raw = document.getElementById('musicUrl').value;
    const target = parseMusicLink(raw);
    if (target.error) {
      musicStatus.className = '';
      musicStatus.textContent = 'الرابط غير معروف — الصق رابط يوتيوب (فيديو أو قائمة) أو سبوتيفاي';
      return;
    }
    music.load(target);
    musicLoaded = true;
    music.setVolume(parseInt(musicVolEl.value, 10) / 100);
    musicToggle.checked = true;
    music.play();
    playerWrap.classList.add('on');
    musicStatus.className = 'ok';
    musicStatus.textContent = target.kind === 'youtube'
      ? 'يوتيوب جاهز — الصوت من شريط صوت الموسيقى'
      : 'سبوتيفاي جاهز — اضغط تشغيل داخل المشغّل، صوته من أزراره';
  });

  musicVolEl.addEventListener('input', () => music.setVolume(parseInt(musicVolEl.value, 10) / 100));
  sfxToggle.addEventListener('change', () => { audio.init(); audio.setSfx(sfxToggle.checked); });
  const qualitySel = document.getElementById('qualitySel');
  if (qualitySel) qualitySel.addEventListener('change', () => {
    manualQuality = true;
    lowStreak = 0;
    setQuality(parseInt(qualitySel.value, 10));
  });
  sfxVolEl.addEventListener('input', () => { audio.init(); audio.setSfxVol(parseInt(sfxVolEl.value, 10) / 100); });
}
if (settingsEl && new URLSearchParams(location.search).has('settings')) { settingsEl.classList.remove('hidden'); }

// debug/verification hook
window.__game = {
  get state() { return { phase: state.phase, time: state.time, place: state.place, speed: player.kmh, z: player.pos.z, finishZ: FINISH_Z, nitro: player.nitro }; },
  get cars() { return cars.map(c => ({ name: c.name, z: +c.pos.z.toFixed(1), x: +c.pos.x.toFixed(1), kmh: +c.kmh.toFixed(1) })); },
  get hits() { return worldHits; },
  car: () => SELECTED_CAR.id,
  playerBox: () => {
    const b = new THREE.Box3().setFromObject(player.mesh);
    return { w: +(b.max.x - b.min.x).toFixed(2), h: +(b.max.y - b.min.y).toFixed(2), l: +(b.max.z - b.min.z).toFixed(2), minY: +b.min.y.toFixed(2) };
  },
  setCar: (id) => { saveCarId(id); location.reload(); },
  garage: () => CARS.map((c) => ({ id: c.id, name: c.name, stats: c.stats })),
  start: startRace, restart,
  roadCentre: (z) => centreX(z),
  hint: () => {
    const look = 28 + player.speed * 0.5;
    return {
      z: player.pos.z, x: player.pos.x, heading: player.heading, speed: player.speed,
      targetX: centreX(player.pos.z + look), look
    };
  }
};

resetCars();
state.lastFrame = performance.now();
requestAnimationFrame(tick);

// dev harness: ?auto starts the race and holds the throttle (used for local render checks)
const params = new URLSearchParams(location.search);
const DEBUG_CAM = params.get('cam');
const FIXED_DT = params.has('fixeddt') ? parseFloat(params.get('fixeddt') || '0.016') : 0;
const FREEZE = params.has('freeze');
const WARP = parseFloat(params.get('warp') || '0');
const AUTOPILOT = params.has('autopilot');
if (params.get('dbg') === 'color') {
  trackMeshes.terrain.material.color.set(0x00ff00);
  trackMeshes.road.material.color.set(0x0000ff);
}
if (params.has('auto')) {
  startRace();
  keys.add('up');
  if (params.get('nitro') === '1') keys.add('nitro');
  if (params.get('steer')) keys.add(params.get('steer'));
  for (let i = 0; i < WARP * 60; i++) step(1 / 60);
}
