// Car model + arcade physics.
import * as THREE from './three.module.js';
import { groundY, lateralOffset, ROAD_HALF, roadHeading } from './track.js';
import { clamp, damp, wrapAngle, lerp } from './util.js';

const MAX_ONROAD = 72;      // m/s  (~259 km/h)
const MAX_OFFROAD = 42;
const NITRO_MAX = 90;

export function buildCarMesh(colorHex, accentHex = 0x1b1f22) {
  const car = new THREE.Group();
  const paint = new THREE.MeshLambertMaterial({ color: colorHex });
  const dark = new THREE.MeshLambertMaterial({ color: accentHex });
  const glass = new THREE.MeshLambertMaterial({ color: 0x2b3a42, transparent: true, opacity: 0.65 });
  const metal = new THREE.MeshLambertMaterial({ color: 0x9aa0a6 });

  // chassis
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.62, 4.3), paint);
  body.position.y = 0.62;
  car.add(body);
  // nose wedge
  const nose = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.42, 1.2), paint);
  nose.position.set(0, 0.52, 2.3);
  car.add(nose);
  // cockpit
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 1.9), dark);
  cockpit.position.set(0, 1.15, -0.15);
  car.add(cockpit);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 0.12), glass);
  screen.position.set(0, 1.28, 0.78);
  screen.rotation.x = -0.28;
  car.add(screen);
  // roll cage
  const tubeGeo = new THREE.CylinderGeometry(0.075, 0.075, 1, 6);
  const cageSpots = [
    [-0.82, 1.0, -0.9, 0, 0, 0], [0.82, 1.0, -0.9, 0, 0, 0],
    [-0.82, 1.0, 0.6, 0, 0, 0], [0.82, 1.0, 0.6, 0, 0, 0]
  ];
  for (const [x, y, z] of cageSpots) {
    const t = new THREE.Mesh(tubeGeo, metal);
    t.scale.y = 1.05; t.position.set(x, y, z);
    car.add(t);
  }
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 0.12), metal);
  topBar.position.set(0, 1.5, -0.9);
  car.add(topBar);
  const topBar2 = topBar.clone(); topBar2.position.z = 0.6; car.add(topBar2);
  const sideBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.5), metal);
  sideBar.position.set(-0.82, 1.5, -0.15); car.add(sideBar);
  const sideBar2 = sideBar.clone(); sideBar2.position.x = 0.82; car.add(sideBar2);

  // wheels
  const wheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.5, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshLambertMaterial({ color: 0x1a1a1a });
  const rimMat = new THREE.MeshLambertMaterial({ color: 0xb8bcc0 });
  const wheels = [];
  for (const [x, z] of [[-1.15, 1.45], [1.15, 1.45], [-1.2, -1.5], [1.2, -1.5]]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(x, 0.62, z);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.54, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    w.add(rim);
    w.castShadow = true;
    car.add(w);
    wheels.push(w);
  }

  // rear flag (the reference has a red pennant)
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 5), metal);
  pole.position.set(-0.95, 1.9, -1.9);
  car.add(pole);
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 0.7),
    new THREE.MeshLambertMaterial({ color: 0xd8341c, side: THREE.DoubleSide })
  );
  flag.position.set(-0.35, 2.95, -1.9);
  car.add(flag);

  // rear light bar
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xff5a2a });
  const tail = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.16, 0.1), lightMat);
  tail.position.set(0, 0.72, -2.2);
  car.add(tail);

  car.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
  car.userData.wheels = wheels;
  car.userData.flag = flag;
  return car;
}

export class Car {
  constructor(scene, opts) {
    this.name = opts.name || 'car';
    this.isPlayer = !!opts.isPlayer;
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
    this.baseMax = opts.maxSpeed || MAX_ONROAD;
    this.skill = opts.skill !== undefined ? opts.skill : 1;   // AI cornering care
    this.laneOffset = opts.laneOffset || 0;
    this.finished = false;
    this.finishTime = 0;
    this.hitTimer = 0;
    this.progress = 0;
  }

  get kmh() { return Math.abs(this.speed) * 3.6; }

  update(dt, input, dust) {
    const maxSpeed = (this.offroad ? MAX_OFFROAD : this.baseMax);
    const throttle = input.throttle || 0;
    const brake = input.brake || 0;
    const steerIn = input.steer || 0;

    // nitro
    const wantNitro = !!input.nitro && this.nitro > 0.02 && throttle > 0;
    this.nitroActive = wantNitro;
    if (wantNitro) this.nitro = Math.max(0, this.nitro - dt * 0.30);
    else this.nitro = Math.min(1, this.nitro + dt * 0.07);

    const topSpeed = maxSpeed * (this.nitroActive ? 1.25 : 1);
    const accel = this.offroad ? 11 : (this.nitroActive ? 38 : 24);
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
    const turnRate = 1.35 * speedFactor * highSpeedDamp * (this.offroad ? 0.8 : 1);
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

    // wheels
    this.wheelSpin += this.speed * dt * 1.6;
    for (const w of this.mesh.userData.wheels) w.rotation.x = this.wheelSpin;

    // dust from the rear wheels
    if (dust && Math.abs(this.speed) > 6) {
      const rate = this.offroad ? 3 : 1.2;
      const n = Math.random() < rate * dt * 60 ? 1 : 0;
      for (let i = 0; i < n; i++) {
        const ox = (Math.random() - 0.5) * 2.6;
        dust.emit(
          this.pos.x - fx * 1.7 + rx * ox,
          this.pos.y + 0.25,
          this.pos.z - fz * 1.7 + rz * ox,
          0.9, 0.6 + this.speed / 60, this.offroad ? 1.5 : 1.0
        );
      }
    }

    // rank progress = distance along z
    this.progress = this.pos.z;
  }
}
