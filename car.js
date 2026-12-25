// Car model + arcade physics.
import * as THREE from './three.module.js';
import { groundY, lateralOffset, ROAD_HALF, roadHeading } from './track.js';
import { clamp, damp, wrapAngle, lerp } from './util.js';

const MAX_ONROAD = 72;      // m/s  (~259 km/h)
const MAX_OFFROAD = 42;
const NITRO_MAX = 90;

const UP = new THREE.Vector3(0, 1, 0);
const TUBE = new THREE.CylinderGeometry(1, 1, 1, 6, 1);   // shared unit tube for the cage

// A side profile (points as [length, height]) extruded across the car's width, so the
// silhouette is a real side view instead of a stack of boxes.
function extrudeProfile(pts, width, bevel = 0.05) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width, steps: 1, curveSegments: 1,
    bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1
  });
  geo.rotateY(-Math.PI / 2);          // profile x -> +z (nose forward), extrusion -> x
  geo.translate(width / 2, 0, 0);     // centre the width
  geo.computeVertexNormals();
  return geo;
}

// Tapered hull: separate bottom and top rectangles (front/rear z and widths can differ),
// which is what gives the cabin its raked windscreen and narrower roof.
function hullGeo(w0, w1, y0, y1, zBF, zBR, zTF, zTR) {
  const h0 = w0 / 2, h1 = w1 / 2;
  const v = [
    [-h0, y0, zBF], [h0, y0, zBF], [h0, y0, zBR], [-h0, y0, zBR],
    [-h1, y1, zTF], [h1, y1, zTF], [h1, y1, zTR], [-h1, y1, zTR]
  ];
  const faces = [
    [0, 3, 2], [0, 2, 1],   // floor
    [4, 5, 6], [4, 6, 7],   // roof
    [0, 1, 5], [0, 5, 4],   // windscreen face
    [1, 2, 6], [1, 6, 5],   // right
    [3, 7, 6], [3, 6, 2],   // tail
    [0, 4, 7], [0, 7, 3]    // left
  ];
  const pos = [];
  for (const f of faces) for (const i of f) pos.push(v[i][0], v[i][1], v[i][2]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

// Pull the lower body in and narrow the nose: cheap way to get a shoulder line
// and a tapered plan view out of a straight extrusion.
function shapeHull(geo) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), z = p.getZ(i);
    const waist = 1 - 0.15 * clamp((0.66 - y) / 0.32, 0, 1);
    const nose = 1 - 0.11 * clamp((z - 1.35) / 0.65, 0, 1);
    p.setX(i, p.getX(i) * waist * nose);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// Collects transformed copies of small parts per material, so a whole car is drawn
// in a handful of meshes instead of ~70 (keeps the draw-call count low).
function makeCollector() {
  const buckets = new Map();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();

  function push(mat, geo, matrix) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    let list = buckets.get(mat);
    if (!list) { list = []; buckets.set(mat, list); }
    list.push(g);
  }

  return {
    // place(mat, geo, [x,y,z], [rx,ry,rz], [sx,sy,sz])
    place(mat, geo, pos, rot, scale) {
      e.set(rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0);
      q.setFromEuler(e);
      v.set(pos[0], pos[1], pos[2]);
      s.set(scale ? scale[0] : 1, scale ? scale[1] : 1, scale ? scale[2] : 1);
      push(mat, geo, m4.compose(v, q, s));
    },
    // a tube of radius r between two points (roll cage, bumper stays)
    tube(mat, a, b, r) {
      const A = new THREE.Vector3(a[0], a[1], a[2]);
      const B = new THREE.Vector3(b[0], b[1], b[2]);
      const dir = B.clone().sub(A);
      const len = dir.length();
      const mid = A.clone().addScaledVector(dir, 0.5);
      q.setFromUnitVectors(UP, dir.normalize());
      push(mat, TUBE, m4.compose(mid, q, new THREE.Vector3(r, len, r)));
    },
    build(group) {
      for (const [mat, geos] of buckets) {
        let total = 0;
        for (const g of geos) total += g.attributes.position.count;
        const pos = new Float32Array(total * 3);
        const nrm = new Float32Array(total * 3);
        let off = 0;
        for (const g of geos) {
          pos.set(g.attributes.position.array, off);
          nrm.set(g.attributes.normal.array, off);
          off += g.attributes.position.count * 3;
          g.dispose();
        }
        const merged = new THREE.BufferGeometry();
        merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        merged.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        merged.computeBoundingSphere();
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = true;
        group.add(mesh);
      }
      buckets.clear();
    }
  };
}

export function buildCarMesh(colorHex, accentHex = 0x1b1f22) {
  const car = new THREE.Group();
  const shell = new THREE.Group();          // body shell: carries the squat / dive
  car.add(shell);

  const paintColor = new THREE.Color(colorHex);

  // slightly metallic paint: a tight specular lobe from the sun gives a highlight that
  // slides across the panels as the car turns; a little emissive keeps the colour alive
  // on the shaded side.
  const paint = new THREE.MeshPhongMaterial({
    color: paintColor, specular: 0xa8c2cc, shininess: 64,
    emissive: paintColor.clone().multiplyScalar(0.13), flatShading: false
  });
  const paintShell = paint.clone();
  paintShell.side = THREE.DoubleSide;        // fenders are open arches
  const deep = new THREE.MeshPhongMaterial({ color: accentHex, specular: 0x2b3338, shininess: 34, emissive: 0x060b0c });
  const metal = new THREE.MeshPhongMaterial({ color: 0xa8aeb3, specular: 0x707880, shininess: 50 });
  const rubber = new THREE.MeshLambertMaterial({ color: 0x17181a });
  const rimMat = new THREE.MeshPhongMaterial({ color: 0xc6cbcf, specular: 0x9aa0a6, shininess: 74 });
  const rimDark = new THREE.MeshPhongMaterial({ color: 0x4a5158, specular: 0x30363b, shininess: 40 });
  const glass = new THREE.MeshPhongMaterial({
    color: 0x1e3038, specular: 0xd6e4ec, shininess: 110, emissive: 0x0a1418
  });
  const lampWarm = new THREE.MeshBasicMaterial({ color: 0xfff1cf });
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0x3a0a07 });
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xff2410, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });

  const C = makeCollector();

  // ---- tub: shaped hull with a sloping bonnet, a shoulder line and a rear deck ----
  C.place(paint, shapeHull(extrudeProfile([
    [1.92, 0.34], [-1.94, 0.34], [-2.00, 0.86], [-1.58, 0.94],
    [-0.58, 0.96], [0.58, 0.92], [1.84, 0.68], [2.00, 0.46]
  ], 1.92, 0.06)), [0, 0, 0]);

  // ---- cabin: tapered greenhouse, raked windscreen, sloped tail ----
  C.place(paint, hullGeo(1.50, 1.26, 0.90, 1.57, 0.58, -0.92, 0.20, -0.76), [0, 0, 0]);

  // glass: thin panels sitting just proud of the cabin faces
  C.place(glass, new THREE.BoxGeometry(1.28, 0.72, 0.05), [0, 1.25, 0.416], [-0.516, 0, 0]);
  C.place(glass, new THREE.BoxGeometry(1.10, 0.62, 0.05), [0, 1.24, -0.850], [0.234, 0, 0]);
  C.place(glass, new THREE.BoxGeometry(0.05, 0.34, 0.92), [0.700, 1.22, -0.14], [0, 0, 0.179]);
  C.place(glass, new THREE.BoxGeometry(0.05, 0.34, 0.92), [-0.700, 1.22, -0.14], [0, 0, -0.179]);

  // ---- roll cage with real tube thickness ----
  const CX = 0.82;
  C.tube(metal, [CX, 0.86, 0.60], [0.74, 1.76, 0.34], 0.05);       // A-pillars
  C.tube(metal, [-CX, 0.86, 0.60], [-0.74, 1.76, 0.34], 0.05);
  C.tube(metal, [CX, 0.86, -1.00], [CX, 1.76, -1.00], 0.05);       // main hoop
  C.tube(metal, [-CX, 0.86, -1.00], [-CX, 1.76, -1.00], 0.05);
  C.tube(metal, [0.74, 1.76, 0.34], [CX, 1.76, -1.00], 0.05);      // roof rails
  C.tube(metal, [-0.74, 1.76, 0.34], [-CX, 1.76, -1.00], 0.05);
  C.tube(metal, [-0.74, 1.76, 0.34], [0.74, 1.76, 0.34], 0.05);    // front cross bar
  C.tube(metal, [-CX, 1.76, -1.00], [CX, 1.76, -1.00], 0.05);      // rear cross bar
  C.tube(metal, [CX, 1.76, -1.00], [0.90, 0.88, -1.96], 0.05);     // rear stays
  C.tube(metal, [-CX, 1.76, -1.00], [-0.90, 0.88, -1.96], 0.05);
  C.tube(metal, [0.86, 1.06, 0.52], [0.88, 1.06, -0.94], 0.045);   // door bars
  C.tube(metal, [-0.86, 1.06, 0.52], [-0.88, 1.06, -0.94], 0.045);

  // ---- fenders: open arches that sit down over each wheel and tuck into the body ----
  const fenderGeo = new THREE.CylinderGeometry(0.71, 0.71, 0.56, 10, 1, true, 0, Math.PI);
  fenderGeo.rotateZ(Math.PI / 2);      // arch over +y, length along x
  fenderGeo.scale(1, 0.86, 1);
  for (const [x, z] of [[1.10, 1.45], [-1.10, 1.45], [1.14, -1.5], [-1.14, -1.5]]) {
    C.place(paintShell, fenderGeo, [x, 0.62, z]);
  }

  // ---- spare wheel on the rear deck ----
  const spareTyre = new THREE.CylinderGeometry(0.38, 0.38, 0.22, 12);
  spareTyre.rotateX(Math.PI / 2);
  const spareRim = new THREE.CylinderGeometry(0.18, 0.18, 0.24, 8);
  spareRim.rotateX(Math.PI / 2);
  C.place(rubber, spareTyre, [-0.34, 1.00, -1.94], [0.12, 0, 0]);
  C.place(rimMat, spareRim, [-0.34, 1.00, -1.94], [0.12, 0, 0]);

  // ---- roof light bar ----
  C.place(deep, new THREE.BoxGeometry(1.30, 0.11, 0.15), [0, 1.80, 0.32]);
  for (const x of [-0.48, -0.16, 0.16, 0.48]) {
    C.place(lampWarm, new THREE.BoxGeometry(0.20, 0.08, 0.05), [x, 1.80, 0.40]);
  }

  // ---- nose: bumper, headlights, splitter ----
  C.place(deep, new THREE.BoxGeometry(1.70, 0.16, 0.20), [0, 0.50, 2.02]);
  C.place(deep, new THREE.BoxGeometry(1.90, 0.07, 0.34), [0, 0.34, 1.96]);
  C.place(deep, new THREE.BoxGeometry(0.64, 0.09, 0.44), [0, 0.83, 1.30]);
  C.place(deep, new THREE.BoxGeometry(0.42, 0.22, 0.09), [0.54, 0.70, 1.96]);
  C.place(deep, new THREE.BoxGeometry(0.42, 0.22, 0.09), [-0.54, 0.70, 1.96]);
  C.place(lampWarm, new THREE.BoxGeometry(0.32, 0.13, 0.05), [0.54, 0.70, 2.00]);
  C.place(lampWarm, new THREE.BoxGeometry(0.32, 0.13, 0.05), [-0.54, 0.70, 2.00]);

  // ---- tail: panel, vents, lights, bumper ----
  C.place(deep, new THREE.BoxGeometry(1.60, 0.50, 0.13), [0, 0.60, -2.00]);
  C.place(deep, new THREE.BoxGeometry(0.90, 0.16, 0.06), [0, 0.80, -2.06]);
  C.place(deep, new THREE.BoxGeometry(1.62, 0.12, 0.16), [0, 0.40, -2.04]);
  for (const z of [-1.16, -1.38, -1.60]) {                     // deck louvres
    C.place(deep, new THREE.BoxGeometry(0.92, 0.06, 0.10), [0, 0.97, z]);
  }
  const pipeGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.26, 6);
  pipeGeo.rotateX(Math.PI / 2);
  C.place(metal, pipeGeo, [-0.72, 0.44, -2.06]);
  const tailGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.08, 10);
  tailGeo.rotateX(Math.PI / 2);
  C.place(brakeMat, tailGeo, [0.58, 0.60, -2.07]);
  C.place(brakeMat, tailGeo, [-0.58, 0.60, -2.07]);
  C.place(brakeMat, new THREE.BoxGeometry(0.66, 0.07, 0.07), [0, 1.72, -1.04]);   // high mount
  const glowGeo = new THREE.CircleGeometry(0.30, 8);
  C.place(glowMat, glowGeo, [0.58, 0.60, -2.12], [0, Math.PI, 0]);
  C.place(glowMat, glowGeo, [-0.58, 0.60, -2.12], [0, Math.PI, 0]);

  C.build(shell);

  // ---- rear pennant (kept from the reference) ----
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 5), metal);
  pole.position.set(-0.95, 1.9, -1.9);
  shell.add(pole);
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 0.7),
    new THREE.MeshLambertMaterial({ color: 0xd8341c, side: THREE.DoubleSide })
  );
  flag.position.set(-0.35, 2.95, -1.9);
  shell.add(flag);

  // ---- wheels: chunky tyre, bright rim lip and spokes over a dark dish ----
  const tyreGeo = new THREE.CylinderGeometry(0.63, 0.63, 0.48, 14, 1);
  tyreGeo.rotateZ(Math.PI / 2);
  const dishGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.52, 10);
  dishGeo.rotateZ(Math.PI / 2);
  const lipGeo = new THREE.TorusGeometry(0.375, 0.04, 4, 12);
  lipGeo.rotateY(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.56, 8);
  hubGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.52, 0.30, 0.05);

  const wheels = [];
  const steerWheels = [];
  for (const [x, z, front] of [[-1.08, 1.45, 1], [1.08, 1.45, 1], [-1.12, -1.5, 0], [1.12, -1.5, 0]]) {
    const steer = new THREE.Group();
    steer.position.set(x, 0.63, z);
    const spin = new THREE.Group();
    steer.add(spin);

    const W = makeCollector();
    W.place(rubber, tyreGeo, [0, 0, 0]);
    W.place(rimDark, dishGeo, [0, 0, 0]);
    W.place(deep, hubGeo, [0, 0, 0]);
    for (const sx of [-0.245, 0.245]) W.place(rimMat, lipGeo, [sx, 0, 0]);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      W.place(rimMat, spokeGeo, [0, Math.cos(a) * 0.17, Math.sin(a) * 0.17], [a, 0, 0]);
    }
    W.build(spin);

    car.add(steer);
    wheels.push(spin);
    if (front) steerWheels.push(steer);
  }

  car.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
  car.userData.wheels = wheels;
  car.userData.steerWheels = steerWheels;
  car.userData.shell = shell;
  car.userData.brakeMat = brakeMat;
  car.userData.glowMat = glowMat;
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
    this.squat = 0;          // nose lift under power / dive under braking
    this.brakeGlow = 0;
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
    const prevSpeed = this.speed;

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

    // weight transfer: the shell lifts at the nose under power and dives under braking
    const ud = this.mesh.userData;
    const accelNow = (this.speed - prevSpeed) / Math.max(dt, 1e-4);
    const targetSquat = clamp(-accelNow * 0.0032, -0.05, 0.055);
    this.squat = damp(this.squat, targetSquat, 7, dt);
    ud.shell.rotation.x = this.squat;

    // brake lights glow while braking
    const braking = brake > 0.05 && this.speed > 0.3;
    this.brakeGlow = damp(this.brakeGlow, braking ? 1 : 0, 16, dt);
    ud.brakeMat.color.setRGB(
      lerp(0.23, 1.0, this.brakeGlow),
      lerp(0.04, 0.20, this.brakeGlow),
      lerp(0.03, 0.10, this.brakeGlow)
    );
    ud.glowMat.opacity = this.brakeGlow * 0.55;

    // wheels: spin with speed, front pair steers with the input
    this.wheelSpin += this.speed * dt * 1.6;
    for (const w of ud.wheels) w.rotation.x = this.wheelSpin;
    const steerAngle = this.steer * 0.42;
    for (const s of ud.steerWheels) s.rotation.y = steerAngle;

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
