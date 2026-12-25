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

// ---------------- collision sparks ----------------
export function createSparks(scene, max = 320) {
  const pos = new Float32Array(max * 3);
  const vel = new Float32Array(max * 3);
  const life = new Float32Array(max);
  const ttl = new Float32Array(max);
  const size = new Float32Array(max);
  const alpha = new Float32Array(max);
  let cursor = 0;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute float size;
      attribute float alpha;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(-mv.z, 0.5);
        gl_PointSize = clamp(size * 150.0 / dist, 1.0, 26.0);
        gl_Position = projectionMatrix * mv;
        vA = alpha;
      }`,
    fragmentShader: `
      varying float vA;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d);
        if (r > 0.5) discard;
        float core = smoothstep(0.5, 0.0, r);
        vec3 c = mix(vec3(1.0, 0.45, 0.12), vec3(1.0, 0.96, 0.82), core);
        gl_FragColor = vec4(c, core * vA);
      }`
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 4;
  points.visible = false;
  scene.add(points);

  return {
    burst(x, y, z, count = 14, energy = 10) {
      for (let i = 0; i < count; i++) {
        const k = cursor;
        cursor = (cursor + 1) % max;
        const k3 = k * 3;
        pos[k3] = x + (Math.random() - 0.5) * 0.5;
        pos[k3 + 1] = y + (Math.random() - 0.5) * 0.4;
        pos[k3 + 2] = z + (Math.random() - 0.5) * 0.5;
        const sp = 3 + Math.random() * Math.min(16, energy * 0.9);
        vel[k3] = (Math.random() - 0.5) * sp;
        vel[k3 + 1] = Math.random() * sp * 0.7 + 1.5;
        vel[k3 + 2] = (Math.random() - 0.5) * sp;
        ttl[k] = 0.35 + Math.random() * 0.5;
        life[k] = ttl[k];
        size[k] = 0.05 + Math.random() * 0.09;
        alpha[k] = 1;
      }
      points.visible = true;
    },
    update(dt) {
      let live = 0;
      for (let i = 0; i < max; i++) {
        if (life[i] <= 0) { alpha[i] = 0; continue; }
        life[i] -= dt;
        if (life[i] <= 0) { alpha[i] = 0; continue; }
        live++;
        const i3 = i * 3;
        vel[i3 + 1] -= 26 * dt;
        pos[i3] += vel[i3] * dt;
        pos[i3 + 1] += vel[i3 + 1] * dt;
        pos[i3 + 2] += vel[i3 + 2] * dt;
        alpha[i] = Math.max(0, life[i] / ttl[i]);
      }
      points.visible = live > 0;
      if (!points.visible) return;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.size.needsUpdate = true;
      geo.attributes.alpha.needsUpdate = true;
    }
  };
}

// ---------------- nitro exhaust flames ----------------
export function createNitroFlames(carMesh) {
  const group = new THREE.Group();
  const cone = new THREE.ConeGeometry(0.17, 1.25, 7, 1, true);
  const core = new THREE.ConeGeometry(0.08, 0.7, 6, 1, true);
  const flames = [];
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({
      color: 0xffa63a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(side * 0.42, 0.46, -2.05);
    group.add(m);
    flames.push(m);
    const c = new THREE.Mesh(core, new THREE.MeshBasicMaterial({
      color: 0x9fd8ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    c.rotation.x = -Math.PI / 2;
    c.position.set(side * 0.42, 0.46, -1.85);
    group.add(c);
    flames.push(c);
  }
  carMesh.add(group);

  let flick = 0;
  return {
    update(dt, car) {
      const on = !!car.nitroActive;
      flick += dt * 42;
      for (let i = 0; i < flames.length; i++) {
        const m = flames[i];
        const isCore = i % 2 === 1;
        const target = on ? (isCore ? 0.85 : 0.62) : 0;
        m.material.opacity += (target - m.material.opacity) * Math.min(1, dt * 18);
        const jitter = 0.78 + 0.22 * Math.sin(flick + i * 1.7) + (Math.random() - 0.5) * 0.12;
        m.scale.set(jitter, (on ? 0.85 + Math.random() * 0.4 : 0.2) * (isCore ? 0.8 : 1), jitter);
        m.visible = m.material.opacity > 0.01;
      }
    }
  };
}
