// Screen-space lens flare + high-speed streaks.
import * as THREE from './three.module.js';
import { clamp } from './util.js';

function glowTexture(inner = 'rgba(255,240,210,1)', outer = 'rgba(255,180,90,0)') {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.25, 'rgba(255,225,175,0.55)');
  g.addColorStop(0.6, 'rgba(255,190,110,0.14)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  return t;
}

export function createFlare() {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  const tex = glowTexture();
  const specs = [
    { k: 1.0, size: 0.34, color: 0xffe9c4, op: 0.34 },
    { k: -0.55, size: 0.08, color: 0xffb87a, op: 0.05 }
  ];
  const sprites = specs.map((s) => {
    const m = new THREE.SpriteMaterial({
      map: tex, color: s.color, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false
    });
    const sp = new THREE.Sprite(m);
    sp.scale.set(s.size, s.size, 1);
    scene.add(sp);
    return { sp, spec: s };
  });
  const v = new THREE.Vector3();
  return {
    render(renderer, mainCamera, sunDir, strength) {
      v.copy(sunDir).multiplyScalar(900).add(mainCamera.position).project(mainCamera);
      const inFront = v.z < 1;
      const vis = inFront ? clamp(strength, 0, 1) : 0;
      for (const { sp, spec } of sprites) {
        const x = v.x * spec.k;
        const y = v.y * spec.k;
        sp.position.set(x, y, 0);
        sp.material.opacity = spec.op * vis;
      }
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = true;
    }
  };
}

export function createStreaks(camera) {
  const n = 40;
  const pos = new Float32Array(n * 6);
  const data = [];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 2.6 + Math.random() * 7.5;
    data.push({
      x: Math.cos(a) * r,
      y: Math.sin(a) * r * 0.6,
      z: -6 - Math.random() * 34,
      len: 0.9 + Math.random() * 1.8
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xfff1d6, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  camera.add(lines);
  return {
    update(dt, speedMs) {
      const t = clamp((speedMs - 42) / 45, 0, 1);
      mat.opacity = t * 0.055;
      lines.visible = t > 0.01;
      if (!lines.visible) return;
      for (let i = 0; i < n; i++) {
        const d = data[i];
        d.z += speedMs * dt * 1.35;
        if (d.z > -3) { d.z = -38 - Math.random() * 8; }
        const i6 = i * 6;
        pos[i6] = d.x; pos[i6 + 1] = d.y; pos[i6 + 2] = d.z;
        pos[i6 + 3] = d.x; pos[i6 + 4] = d.y; pos[i6 + 5] = d.z + d.len * (0.3 + t * 0.8);
      }
      geo.attributes.position.needsUpdate = true;
    }
  };
}
