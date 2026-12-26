// Procedural desert stage: terrain (two rings), textured road with markings,
// barriers, markers, sponsor boards, grandstands and gates.
import * as THREE from './three.module.js';
import { mergeGeometries } from './BufferGeometryUtils.js';
import { fbm2, clamp, smoothstep, mulberry32 } from './util.js';
import { bannerTexture, crowdTexture } from './textures.js';
import { createRoute } from './route.js';
import { STAGES, stageById, resolveStageId } from './stages.js';

// The active stage. Route shape (corners, hills, crests) comes from stage data in
// stages.js, sampled once here so every system reads the same numbers.
export const ACTIVE_STAGE = stageById(resolveStageId());
export const route = createRoute(ACTIVE_STAGE.route);

export const STAGE_LENGTH = route.length;   // metres, z from 0 to STAGE_LENGTH
export const ROAD_HALF = 9;                // half road width
export const CORRIDOR = 300;               // half width of the detailed terrain strip
export const Z_START = -220;               // terrain/road extend behind the start line
export const Z_END = STAGE_LENGTH + 300;

// Road centre line, heading, elevation and curvature all come from the sampled route.
export const centreX = (z) => route.centreX(z);
export const roadY = (z) => route.elevation(z);
export const roadHeading = (z) => route.heading(z);
export const roadCurvature = (z) => route.curvature(z);
export const zoneAt = (z) => route.zoneAt(z);

export function lateralOffset(x, z) { return x - centreX(z); }

// ---------------------------------------------------------------- colliders
// Roadside furniture the cars can hit. Cheap circle tests, bucketed by z, so a
// car only ever checks the handful of objects around it.
const COLLIDER_BIN = 60;
const colliderBins = new Map();
export function addCollider(x, z, r) {
  const b = Math.floor(z / COLLIDER_BIN);
  if (!colliderBins.has(b)) colliderBins.set(b, []);
  colliderBins.get(b).push({ x, z, r });
}
export function collidersNear(z, out) {
  out.length = 0;
  const b = Math.floor(z / COLLIDER_BIN);
  for (let i = b - 1; i <= b + 1; i++) {
    const list = colliderBins.get(i);
    if (list) for (const c of list) out.push(c);
  }
  return out;
}

function duneHeight(x, z, d) {
  const n = fbm2(x * 0.0065, z * 0.0065, 7, 4);
  const n2 = fbm2(x * 0.024, z * 0.024, 31, 3);
  const ridge = Math.abs(fbm2(x * 0.0032, z * 0.0032, 91, 2));
  const edge = smoothstep(120, CORRIDOR - 30, d) * 44;            // dunes climb away from the road
  const far = smoothstep(CORRIDOR, 1500, d) * (26 + 34 * Math.abs(fbm2(x * 0.0011, z * 0.0011, 55, 3)));
  return n * 11 + n2 * 1.7 + ridge * 17 + edge + far;
}

// Ground height at any point (road surface blended into dunes)
export function groundY(x, z) {
  const d = Math.abs(lateralOffset(x, z));
  const base = roadY(z);
  const k = smoothstep(ROAD_HALF + 1, ROAD_HALF + 60, d);       // 0 on road, 1 in dunes
  const rough = smoothstep(ROAD_HALF + 1, ROAD_HALF + 16, d);
  const dunes = duneHeight(x, z, d);
  const berm = smoothstep(ROAD_HALF, ROAD_HALF + 3.5, d) * (1 - smoothstep(ROAD_HALF + 3.5, ROAD_HALF + 9, d)) * 0.55;
  return base + k * dunes + rough * 0.5 * fbm2(x * 0.12, z * 0.12, 5, 2) + berm + 0.12;
}


// ---------------------------------------------------------------- shared material
// Sand everywhere, rock on steep faces: one extra texture fetch blended by a
// per-vertex attribute, so cliffs and dune faces read as different ground.
function terrainMaterial(tex) {
  const sand = tex && tex.sand;
  const rock = tex && tex.rock;
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    dithering: true
  });
  if (sand && sand.map) {
    mat.map = sand.map;
    mat.map.repeat.set(1, 1);
  }
  if (sand && sand.normalMap) { mat.normalMap = sand.normalMap; mat.normalScale.set(0.85, 0.85); }

  if (sand && sand.map && rock && rock.map) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.rockMap = { value: rock.map };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float rockMix;\nvarying float vRockMix;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRockMix = rockMix;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D rockMap;\nvarying float vRockMix;')
        .replace('#include <map_fragment>', `
          vec4 sandTexel = texture2D( map, vMapUv );
          vec4 rockTexel = texture2D( rockMap, vMapUv * 0.33 );
          float rk = smoothstep( 0.30, 0.72, vRockMix );
          vec4 sampledDiffuseColor = mix( sandTexel, rockTexel, rk );
          diffuseColor *= sampledDiffuseColor;
        `);
    };
    mat.customProgramCacheKey = () => 'terrain-sand-rock';
  }
  return mat;
}

// ---------------------------------------------------------------- strip builder
function stripGeometry({ zFrom, zTo, step = 5, cols = 6, off0, off1, yOffset = 0, uvAcross = 1, uvAlong = 0.1, lift = 0 }) {
  const rows = Math.floor((zTo - zFrom) / step) + 1;
  const pos = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  const idx = [];
  for (let r = 0; r < rows; r++) {
    const z = zFrom + r * step;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    for (let c = 0; c < cols; c++) {
      const t = cols === 1 ? 0.5 : c / (cols - 1);
      const off = off0 + (off1 - off0) * t;
      const x = cx + nx * off;
      const zz = z + nz * off;
      const i = r * cols + c;
      pos[i * 3] = x;
      pos[i * 3 + 1] = groundY(x, zz) + yOffset + lift;
      pos[i * 3 + 2] = zz;
      uv[i * 2] = t * uvAcross;
      uv[i * 2 + 1] = z * uvAlong;
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, cc = a + cols, dd = cc + 1;
      idx.push(a, cc, b, b, cc, dd);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- terrain ring
function buildTerrainRing({ xFrom, xTo, zFrom, zTo, segX, segZ, mat, palette, followRoad = true }) {
  const geo = new THREE.PlaneGeometry(xTo - xFrom, zTo - zFrom, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const rockMix = new Float32Array(n);
  const xMid = (xFrom + xTo) / 2, zMid = (zFrom + zTo) / 2;
  const heights = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lat = pos.getX(i) + xMid;          // offset from the road centre line
    const z = pos.getZ(i) + zMid;
    // the strip follows the road, so a route that wanders never leaves the terrain
    const x = followRoad ? centreX(z) + lat : lat;
    pos.setX(i, x);
    pos.setZ(i, z);
    const d = Math.abs(lat);
    let y = groundY(x, z);
    if (d < ROAD_HALF + 1.5) y -= 0.14;             // sink the terrain under the road ribbon
    pos.setY(i, y);
    heights[i] = y;
    uv.setXY(i, lat / 7, z / 7);
  }
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const { cSand, cSandPale, cSandDark, cRock } = palette;
  const tmp = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i), y = heights[i];
    const d = Math.abs(followRoad ? x - centreX(z) : lateralOffset(x, z));
    const slope = 1 - Math.min(1, Math.abs(nrm.getY(i)));      // 0 flat .. 1 vertical
    const grain = 0.94 + 0.12 * fbm2(x * 0.22, z * 0.22, 12, 3);
    const dune = clamp((y - roadY(z)) / 26, 0, 1);
    tmp.copy(cSand)
      .lerp(cSandPale, clamp(dune * 0.85 + 0.3 * fbm2(x * 0.012, z * 0.012, 44, 2) + 0.15, 0, 1))
      .lerp(cSandDark, clamp((d / 300) * 0.45, 0, 0.4))
      .lerp(cRock, clamp(slope * 2.2 - 0.35, 0, 0.85));
    colors[i * 3] = tmp.r * grain;
    colors[i * 3 + 1] = tmp.g * grain;
    colors[i * 3 + 2] = tmp.b * grain;
    rockMix[i] = clamp(slope * 2.6 - 0.3, 0, 1);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('rockMix', new THREE.BufferAttribute(rockMix, 1));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

export function buildTrack(scene, tex) {
  const group = new THREE.Group();
  const rnd = mulberry32(20261226);

  const cSand = new THREE.Color(0xd9a76a);
  const cSandPale = new THREE.Color(0xf0cf9a);
  const cSandDark = new THREE.Color(0xa8763f);
  const cRock = new THREE.Color(0x9a5a3a);

  const palette = { cSand, cSandPale, cSandDark, cRock };
  const mat = terrainMaterial(tex);

  // near strip: fine detail around the road
  const inner = buildTerrainRing({
    xFrom: -CORRIDOR, xTo: CORRIDOR, zFrom: Z_START, zTo: Z_END,
    segX: 150, segZ: 600, mat, palette
  });
  group.add(inner);

  // outer ring: distant dunes that carry the horizon, coarse on purpose
  const outerL = buildTerrainRing({
    xFrom: -1900, xTo: -CORRIDOR + 4, zFrom: Z_START - 600, zTo: Z_END + 600,
    segX: 44, segZ: 110, mat, palette
  });
  const outerR = buildTerrainRing({
    xFrom: CORRIDOR - 4, xTo: 1900, zFrom: Z_START - 600, zTo: Z_END + 600,
    segX: 44, segZ: 110, mat, palette
  });
  group.add(outerL, outerR);

  // ---------- road ----------
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.94, metalness: 0.0,
    vertexColors: true, dithering: true
  });
  if (tex && tex.road) {
    if (tex.road.map) roadMat.map = tex.road.map;
    // the ARM map's roughness channel is flat black on this set, which turns the
    // road into a mirror — keep the normal detail, drive roughness from the material
    if (tex.road.normalMap) { roadMat.normalMap = tex.road.normalMap; roadMat.normalScale.set(0.45, 0.45); }
  }
  const roadGeo = stripGeometry({
    zFrom: Z_START, zTo: Z_END, step: 4, cols: 13,
    off0: -(ROAD_HALF + 3), off1: ROAD_HALF + 3, yOffset: 0.20,
    uvAcross: 3.2, uvAlong: 0.14
  });
  // wear: darker toward the shoulders, lighter polished line where cars run
  {
    const p = roadGeo.attributes.position;
    const cols = 13;
    const col = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const t = Math.abs(lateralOffset(x, z)) / (ROAD_HALF + 3);
      const wear = 0.86 + 0.2 * fbm2(x * 0.16, z * 0.16, 3, 3) - smoothstep(0.55, 1.0, t) * 0.18;
      c.setRGB(wear, wear * 0.99, wear * 0.96);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    roadGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.receiveShadow = true;
  group.add(road);

  // ---------- painted edge lines ----------
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xd9cfb6, roughness: 0.72, metalness: 0.0 });
  for (const side of [-1, 1]) {
    const g = stripGeometry({
      zFrom: Z_START, zTo: Z_END, step: 6, cols: 2,
      off0: side * (ROAD_HALF - 1.35) - 0.16, off1: side * (ROAD_HALF - 1.35) + 0.16,
      yOffset: 0.245, uvAcross: 1, uvAlong: 0.2
    });
    const m = new THREE.Mesh(g, lineMat);
    m.receiveShadow = true;
    group.add(m);
  }

  // ---------- tyre ruts ----------
  const rutMat = new THREE.MeshStandardMaterial({
    color: 0x5a3d24, transparent: true, opacity: 0.16, roughness: 1.0, depthWrite: false
  });
  for (const off of [-4.4, -2.4, 2.4, 4.4]) {
    const g = stripGeometry({
      zFrom: Z_START, zTo: Z_END, step: 6, cols: 2,
      off0: off - 0.34, off1: off + 0.34, yOffset: 0.238, uvAcross: 1, uvAlong: 0.2
    });
    const m = new THREE.Mesh(g, rutMat);
    m.renderOrder = 1;
    group.add(m);
  }

  // ---------- start / finish line paint ----------
  const checker = makeCheckerTexture();
  const linePaint = (z) => {
    const cx = centreX(z);
    const g = new THREE.PlaneGeometry((ROAD_HALF + 2) * 2, 2.6, 1, 1);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: checker, roughness: 0.75 }));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = -roadHeading(z);
    m.position.set(cx, groundY(cx, z) + 0.26, z);
    group.add(m);
  };
  linePaint(30);
  linePaint(STAGE_LENGTH - 20);

  // ---------- kerbs on the corners ----------
  const kerbGeo = new THREE.BoxGeometry(1.9, 0.22, 0.55);
  const kerbWhite = new THREE.MeshStandardMaterial({ color: 0xf2ece0, roughness: 0.7 });
  const kerbRed = new THREE.MeshStandardMaterial({ color: 0xc23a22, roughness: 0.7 });
  const kerbPos = { w: [], r: [] };
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let z = 20; z < STAGE_LENGTH - 30; z += 2.4) {
    const curv = roadCurvature(z);
    if (Math.abs(curv) < 0.0035) continue;
    const side = curv > 0 ? -1 : 1;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const off = side * (ROAD_HALF + 1.4);
    const x = cx + nx * off, zz = z + nz * off;
    q.setFromAxisAngle(up, -hd);
    mtx.compose(new THREE.Vector3(x, groundY(x, zz) + 0.16, zz), q, new THREE.Vector3(1, 1, 1));
    const bucket = (Math.floor(z / 2.4) % 2 === 0) ? 'w' : 'r';
    kerbPos[bucket].push(mtx.clone());
  }
  for (const [bucket, mat] of [['w', kerbWhite], ['r', kerbRed]]) {
    const list = kerbPos[bucket];
    if (!list.length) continue;
    const inst = new THREE.InstancedMesh(kerbGeo, mat, list.length);
    list.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    group.add(inst);
  }

  // ---------- roadside barrier boards on the outside of corners ----------
  const barrierGeo = new THREE.BoxGeometry(2.2, 0.9, 0.16);
  const barrierWhite = new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.75 });
  const barrierRed = new THREE.MeshStandardMaterial({ color: 0xb8341f, roughness: 0.75 });
  const bPos = { w: [], r: [] };
  for (let z = 10; z < STAGE_LENGTH; z += 2.6) {
    const curv = roadCurvature(z);
    if (Math.abs(curv) < 0.0026) continue;
    const side = curv > 0 ? -1 : 1;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const off = side * (ROAD_HALF + 4.6);
    const x = cx + nx * off, zz = z + nz * off;
    q.setFromAxisAngle(up, -hd);
    mtx.compose(new THREE.Vector3(x, groundY(x, zz) + 0.55, zz), q, new THREE.Vector3(1, 1, 1));
    const bucket = (Math.floor(z / 2.6) % 2 === 0) ? 'w' : 'r';
    bPos[bucket].push(mtx.clone());
    addCollider(x, zz, 1.25);
  }
  for (const [bucket, mat] of [['w', barrierWhite], ['r', barrierRed]]) {
    const list = bPos[bucket];
    if (!list.length) continue;
    const inst = new THREE.InstancedMesh(barrierGeo, mat, list.length);
    list.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    group.add(inst);
  }

  // ---------- marker posts with a red band ----------
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.13, 1.7, 6);
  const bandGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.3, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d2, roughness: 0.7 });
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.6 });
  const postPositions = [];
  for (let z = 40; z < STAGE_LENGTH; z += 46) {
    for (const side of [-1, 1]) {
      const cx = centreX(z);
      const hd = roadHeading(z);
      const nx = Math.cos(hd), nz = -Math.sin(hd);
      const off = side * (ROAD_HALF + 2.3);
      const x = cx + nx * off, zz = z + nz * off;
      postPositions.push({ x, z: zz, y: groundY(x, zz) });
      addCollider(x, zz, 0.28);
    }
  }
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, postPositions.length);
  const bands = new THREE.InstancedMesh(bandGeo, bandMat, postPositions.length);
  postPositions.forEach((p, i) => {
    mtx.makeTranslation(p.x, p.y + 0.85, p.z);
    poles.setMatrixAt(i, mtx);
    mtx.makeTranslation(p.x, p.y + 1.45, p.z);
    bands.setMatrixAt(i, mtx);
  });
  poles.instanceMatrix.needsUpdate = true;
  bands.instanceMatrix.needsUpdate = true;
  poles.castShadow = true;
  group.add(poles, bands);

  // ---------- sponsor boards ----------
  const banners = [
    bannerTexture('رالي الصحراء', '#1c2a3a', '#f6c65b', 5),
    bannerTexture('دلتا للطاقة', '#7a1f18', '#f4e3c2', 6),
    bannerTexture('صحراء للزيوت', '#123a2c', '#f0d9a0', 7)
  ];
  const boardGeo = new THREE.PlaneGeometry(9.5, 2.4);
  for (let i = 0, z = 180; z < STAGE_LENGTH - 120; z += 340, i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const off = side * (ROAD_HALF + 9.5);
    const x = cx + nx * off, zz = z + nz * off;
    const holder = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ map: banners[i % banners.length], roughness: 0.85, side: THREE.DoubleSide });
    const board = new THREE.Mesh(boardGeo, mat);
    board.position.y = 1.5;
    board.castShadow = true;
    holder.add(board);
    for (const dx of [-4.2, 4.2]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.6, 0.16), poleMat);
      leg.position.set(dx, 0.6, 0);
      holder.add(leg);
    }
    holder.position.set(x, groundY(x, zz), zz);
    holder.rotation.y = (side > 0 ? -1 : 1) * Math.PI / 2 + hd;
    group.add(holder);
  }

  // ---------- grandstands ----------
  const crowdTex = crowdTexture(11);
  const crowdMat = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.9 });
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8d8577, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xb84a2c, roughness: 0.75, side: THREE.DoubleSide });
  function grandstand(z, side) {
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const off = side * (ROAD_HALF + 20);
    const bx = cx + nx * off, bz = z + nz * off;
    const by = groundY(bx, bz);
    const g = new THREE.Group();
    const WIDTH = 34;
    const TIERS = 6;
    const steps = [];
    const crowdGeos = [];
    for (let t = 0; t < TIERS; t++) {
      const h = 1.0, depth = 1.9;
      const box = new THREE.BoxGeometry(WIDTH, h + 0.1, depth);
      box.translate(0, (t + 0.5) * h, -t * depth);
      steps.push(box);
      // crowd sitting on the riser face, one plane per tier
      const face = new THREE.PlaneGeometry(WIDTH - 0.6, h);
      face.translate(0, (t + 0.5) * h + 0.42, -t * depth + depth / 2 + 0.02);
      crowdGeos.push(face);
    }
    // back wall + front wall
    const back = new THREE.BoxGeometry(WIDTH, TIERS * 1.0 + 1.6, 0.5);
    back.translate(0, (TIERS * 1.0 + 1.6) / 2, -(TIERS - 1) * 1.9 - 0.5);
    steps.push(back);
    const front = new THREE.BoxGeometry(WIDTH, 1.4, 0.45);
    front.translate(0, 0.7, 1.0);
    steps.push(front);

    const body = new THREE.Mesh(mergeGeometries(steps, false), standMat);
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);

    const crowd = new THREE.Mesh(mergeGeometries(crowdGeos, false), crowdMat);
    g.add(crowd);

    // canopy roof, tilted toward the track
    const roofH = TIERS * 1.0 + 2.6;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(WIDTH + 1.5, 0.26, 10.5), roofMat);
    roof.position.set(0, roofH, -2.2);
    roof.rotation.x = 0.1;
    roof.castShadow = true;
    g.add(roof);
    // fascia board along the leading edge so the roof has thickness from the track
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(WIDTH + 1.5, 0.7, 0.24), standMat);
    fascia.position.set(0, roofH - 0.42, 2.9);
    g.add(fascia);
    for (const px of [-WIDTH / 2 + 1, WIDTH / 2 - 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.32, roofH, 0.32), standMat);
      leg.position.set(px, roofH / 2, 2.6);
      leg.castShadow = true;
      g.add(leg);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.32, roofH, 0.32), standMat);
      back.position.set(px, roofH / 2, -7.2);
      g.add(back);
    }
    g.position.set(bx, by - 0.35, bz);
    g.rotation.y = (side > 0 ? -1 : 1) * Math.PI / 2 + hd;
    return g;
  }
  group.add(grandstand(46, -1), grandstand(46, 1), grandstand(STAGE_LENGTH - 34, -1), grandstand(STAGE_LENGTH - 34, 1));

  // ---------- start / finish gantries ----------
  function gantry(z, text, bg, fg) {
    const g = new THREE.Group();
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    const span = ROAD_HALF + 5;
    const height = 9.5;
    for (const side of [-1, 1]) {
      const px = cx + nx * side * span, pz = z + nz * side * span;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.55, height, 10), standMat);
      pole.position.set(px, groundY(px, pz) + height / 2, pz);
      pole.castShadow = true;
      g.add(pole);
    }
    const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTexture(text, bg, fg, 9, (span * 2) / 3.4), roughness: 0.8 });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(span * 2, 3.4, 0.5), bannerMat);
    banner.position.set(cx, groundY(cx, z) + height - 1.1, z);
    banner.rotation.y = -hd;
    banner.castShadow = true;
    g.add(banner);
    return g;
  }
  group.add(gantry(30, 'انطلاق', '#12181f', '#f6c65b'));
  group.add(gantry(STAGE_LENGTH - 20, 'النهاية', '#1a1008', '#ffd479'));

  scene.add(group);
  return { group, terrain: inner, road };
}

function makeCheckerTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 32;
  const ctx = c.getContext('2d');
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = ((x + y) % 2 === 0) ? '#f4efe4' : '#1d1a17';
      ctx.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
