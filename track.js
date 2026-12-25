// Procedural desert stage: wandering road corridor, terrain, dunes, ground query.
import * as THREE from './three.module.js';
import { fbm2, clamp, smoothstep } from './util.js';

export const STAGE_LENGTH = 5200;      // metres, z from 0 to STAGE_LENGTH
export const ROAD_HALF = 9;            // half road width
export const CORRIDOR = 300;           // half width of playable desert strip
export const Z_START = -220;           // terrain/road extend behind the start line
export const Z_END = STAGE_LENGTH + 300;

// Road centre line: x as a smooth function of z (z is monotonic => cheap lookups)
export function centreX(z) {
  return (
    78 * Math.sin(z * 0.00115) +
    34 * Math.sin(z * 0.0031 + 1.3) +
    14 * Math.sin(z * 0.0077 + 0.6) +
    6 * Math.sin(z * 0.0151 + 2.1)
  );
}
export function roadY(z) {
  return 7 * Math.sin(z * 0.00085 + 0.4) + 3.2 * Math.sin(z * 0.0023 + 2.0);
}
export function roadHeading(z) {
  const dz = 2;
  const dx = centreX(z + dz) - centreX(z - dz);
  return Math.atan2(dx, dz * 2);
}
export function lateralOffset(x, z) { return x - centreX(z); }

function duneHeight(x, z, d) {
  const n = fbm2(x * 0.006, z * 0.006, 7, 4);
  const n2 = fbm2(x * 0.021, z * 0.021, 31, 3);
  const ridge = Math.abs(fbm2(x * 0.0032, z * 0.0032, 91, 2));
  const edge = smoothstep(180, CORRIDOR - 20, d) * 34;   // dunes climb at the edges of the strip
  return n * 9.5 + n2 * 1.8 + ridge * 16 + edge;
}

// Ground height at any point (road surface blended into dunes)
export function groundY(x, z) {
  const d = Math.abs(lateralOffset(x, z));
  const base = roadY(z);
  const k = smoothstep(ROAD_HALF + 1, ROAD_HALF + 60, d);       // 0 on road, 1 in dunes
  const rough = smoothstep(ROAD_HALF + 1, ROAD_HALF + 16, d);
  const dunes = duneHeight(x, z, d);
  const berm = smoothstep(ROAD_HALF, ROAD_HALF + 3.5, d) * (1 - smoothstep(ROAD_HALF + 3.5, ROAD_HALF + 9, d)) * 0.5;
  return base + k * dunes + rough * 0.5 * fbm2(x * 0.12, z * 0.12, 5, 2) + berm + 0.12;
}

// ---------- procedural textures ----------
function grainTexture(seed, base, spread, specks, speckColor) {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const n = fbm2(x * 0.055, y * 0.055, seed, 4) * 0.5 + 0.5;
      const g = base + n * spread;
      const i = (y * s + x) * 4;
      img.data[i] = g;
      img.data[i + 1] = g * 0.96;
      img.data[i + 2] = g * 0.9;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < specks; i++) {
    ctx.fillStyle = speckColor.replace('ALPHA', (0.05 + Math.random() * 0.16).toFixed(3));
    const r = Math.random() * 2.2 + 0.4;
    ctx.beginPath();
    ctx.arc(Math.random() * s, Math.random() * s, r, 0, 6.3);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

export function buildTrack(scene) {
  const group = new THREE.Group();
  const W = CORRIDOR * 2;
  const L = Z_END - Z_START;
  const zMid = (Z_START + Z_END) / 2;

  // ---------- terrain strip ----------
  const segX = 130, segZ = 560;
  const geo = new THREE.PlaneGeometry(W, L, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const colors = new Float32Array(pos.count * 3);
  const cSand = new THREE.Color(0xdca864);
  const cSandDark = new THREE.Color(0xb87c40);
  const cRock = new THREE.Color(0x96543a);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) + zMid;
    pos.setZ(i, z);
    const d = Math.abs(lateralOffset(x, z));
    let y = groundY(x, z);
    if (d < ROAD_HALF + 1.5) y -= 0.12;             // sink the terrain under the road ribbon
    pos.setY(i, y);
    uv.setXY(i, x / 9, z / 9);
    const hAboveRoad = y - roadY(z);
    const rockMix = clamp((hAboveRoad - 7) / 18, 0, 1);
    tmp.copy(cSand).lerp(cSandDark, clamp(d / 200, 0, 1) * 0.6).lerp(cRock, rockMix * 0.8);
    const grain = 0.92 + 0.16 * fbm2(x * 0.3, z * 0.3, 12, 2);
    colors[i * 3] = tmp.r * grain;
    colors[i * 3 + 1] = tmp.g * grain;
    colors[i * 3 + 2] = tmp.b * grain;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const sandTex = grainTexture(77, 190, 78, 3400, 'rgba(112,76,40,ALPHA)');
  const terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: sandTex });
  const terrain = new THREE.Mesh(geo, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);

  // ---------- road ribbon ----------
  const step = 5;
  const rows = Math.floor(L / step) + 1;
  const roadVerts = [], roadUV = [], roadColors = [], roadIdx = [];
  const cols = 7;
  const cRoad = new THREE.Color(0xa87f52);
  const cRoadEdge = new THREE.Color(0x8b663d);
  for (let r = 0; r < rows; r++) {
    const z = Z_START + r * step;
    const cx = centreX(z);
    const hd = roadHeading(z);
    const nx = Math.cos(hd), nz = -Math.sin(hd);
    for (let c = 0; c < cols; c++) {
      const t = (c / (cols - 1)) * 2 - 1;
      const w = t * (ROAD_HALF + 3 * Math.abs(t) * Math.abs(t));
      const x = cx + nx * w;
      const zz = z + nz * w;
      const y = groundY(x, zz) + 0.20;
      roadVerts.push(x, y, zz);
      roadUV.push((t + 1) * 0.5, z / 16);
      const edge = Math.abs(t);
      const shade = 0.9 + 0.16 * fbm2(x * 0.18, zz * 0.18, 3, 2) - edge * 0.1;
      const col = cRoad.clone().lerp(cRoadEdge, edge * 0.7);
      roadColors.push(col.r * shade, col.g * shade, col.b * shade);
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, cc = a + cols, dd = cc + 1;
      roadIdx.push(a, cc, b, b, cc, dd);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUV, 2));
  roadGeo.setAttribute('color', new THREE.Float32BufferAttribute(roadColors, 3));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();
  const roadTex = grainTexture(9, 150, 62, 2600, 'rgba(70,46,24,ALPHA)');
  const road = new THREE.Mesh(roadGeo, new THREE.MeshLambertMaterial({ vertexColors: true, map: roadTex }));
  road.receiveShadow = true;
  group.add(road);

  // ---------- tyre ruts ----------
  const rutMat = new THREE.MeshLambertMaterial({ color: 0x7d5c39, transparent: true, opacity: 0.45 });
  for (const off of [-3.6, 3.6]) {
    const pts = [], idx = [];
    const halfW = 0.75;
    let i = 0;
    for (let z = Z_START; z <= Z_END; z += step) {
      const hd = roadHeading(z);
      const nx = Math.cos(hd), nz = -Math.sin(hd);
      const x = centreX(z) + nx * off, zz = z + nz * off;
      const y = groundY(x, zz) + 0.24;
      pts.push(x - nx * halfW, y, zz - nz * halfW);
      pts.push(x + nx * halfW, y, zz + nz * halfW);
      if (i > 0) {
        const a = (i - 1) * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      i++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, rutMat));
  }

  // ---------- roadside marker posts (speed cues) ----------
  const postCount = Math.floor((STAGE_LENGTH - 60) / 55) * 2;
  const postGeo = new THREE.BoxGeometry(0.22, 1.5, 0.22);
  const capGeo = new THREE.BoxGeometry(0.28, 0.34, 0.28);
  const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshLambertMaterial({ color: 0xe6ded0 }), postCount);
  const caps = new THREE.InstancedMesh(capGeo, new THREE.MeshLambertMaterial({ color: 0xc4391f }), postCount);
  const pm = new THREE.Matrix4();
  let pi = 0;
  for (let z = 60; z < STAGE_LENGTH && pi < postCount; z += 55) {
    for (const side of [-1, 1]) {
      if (pi >= postCount) break;
      const px = centreX(z) + side * (ROAD_HALF + 3.2);
      const py = groundY(px, z);
      pm.makeTranslation(px, py + 0.75, z);
      posts.setMatrixAt(pi, pm);
      pm.makeTranslation(px, py + 1.35, z);
      caps.setMatrixAt(pi, pm);
      pi++;
    }
  }
  group.add(posts);
  group.add(caps);

  // ---------- start / finish gates ----------
  const gate = new THREE.Group();
  const poleMat = new THREE.MeshLambertMaterial({ color: 0xe8e2d4 });
  function gateAt(z, bannerColor, height) {
    const cx = centreX(z);
    for (const side of [-1, 1]) {
      const px = cx + side * (ROAD_HALF + 3);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, height, 8), poleMat);
      pole.position.set(px, groundY(px, z) + height / 2, z);
      pole.castShadow = true;
      gate.add(pole);
    }
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(2 * (ROAD_HALF + 4), 2.4, 0.6),
      new THREE.MeshLambertMaterial({ color: bannerColor })
    );
    banner.position.set(cx, groundY(cx, z) + height - 1.2, z);
    banner.castShadow = true;
    gate.add(banner);
  }
  gateAt(30, 0xb8341f, 9);
  gateAt(STAGE_LENGTH - 20, 0xf0c419, 11);
  group.add(gate);

  scene.add(group);
  return { group, terrain, road };
}
