// Post-processing chain: HDR scene -> bright pass -> bloom mips -> god rays -> composite.
// Composite does the grade: ACES tonemap, sun shafts, bloom, horizon softening, edge
// chromatic aberration, radial speed blur (only above ~150 km/h), vignette, film grain.
import * as THREE from './three.module.js';
import { STAGE_EXPOSURE } from './scenery.js';

const QUAD_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const BRIGHT_FRAG = `
uniform sampler2D tDiffuse;
uniform float threshold;
uniform float knee;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 0.0001);
  float contrib = max(soft, br - threshold) / max(br, 0.0001);
  gl_FragColor = vec4(c * contrib, 1.0);
}`;

const BLUR_FRAG = `
uniform sampler2D tDiffuse;
uniform vec2 dir;
varying vec2 vUv;
void main() {
  float w0 = 0.227027, w1 = 0.1945946, w2 = 0.1216216, w3 = 0.054054, w4 = 0.016216;
  vec3 sum = texture2D(tDiffuse, vUv).rgb * w0;
  sum += texture2D(tDiffuse, vUv + dir * 1.0).rgb * w1;
  sum += texture2D(tDiffuse, vUv - dir * 1.0).rgb * w1;
  sum += texture2D(tDiffuse, vUv + dir * 2.0).rgb * w2;
  sum += texture2D(tDiffuse, vUv - dir * 2.0).rgb * w2;
  sum += texture2D(tDiffuse, vUv + dir * 3.0).rgb * w3;
  sum += texture2D(tDiffuse, vUv - dir * 3.0).rgb * w3;
  sum += texture2D(tDiffuse, vUv + dir * 4.0).rgb * w4;
  sum += texture2D(tDiffuse, vUv - dir * 4.0).rgb * w4;
  gl_FragColor = vec4(sum, 1.0);
}`;

const COPY_FRAG = `
uniform sampler2D tDiffuse;
uniform float weight;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb * weight, 1.0); }`;

// Radial light shafts: march from the sun's screen position outward through the
// blurred bright pass. Falls off with distance from the sun and with sun visibility.
const RAYS_FRAG = `
uniform sampler2D tDiffuse;
uniform vec2 sunUV;
uniform float density;
uniform float decay;
uniform float weight;
varying vec2 vUv;
void main() {
  vec2 delta = (vUv - sunUV) * density / 22.0;
  vec2 uv = vUv;
  vec3 sum = vec3(0.0);
  float illum = 1.0;
  for (int i = 0; i < 22; i++) {
    uv -= delta;
    sum += texture2D(tDiffuse, clamp(uv, 0.0, 1.0)).rgb * illum;
    illum *= decay;
  }
  gl_FragColor = vec4(sum * weight / 22.0, 1.0);
}`;

const COMPOSITE_FRAG = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform vec2 resolution;
uniform float bloomStrength;
uniform float raysStrength;
uniform float exposure;
uniform float speedBlur;
uniform float vignette;
uniform float grain;
uniform float shimmer;
uniform float aberration;
uniform float time;
uniform float horizonY;
uniform float farSoften;
varying vec2 vUv;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec2 uv = vUv;
  vec2 fromCenter = uv - 0.5;
  float edge = clamp(length(fromCenter) * 1.7, 0.0, 1.0);

  // heat haze band just above the horizon line
  float band = smoothstep(horizonY - 0.02, horizonY + 0.03, uv.y) * (1.0 - smoothstep(horizonY + 0.10, horizonY + 0.26, uv.y));
  uv.x += sin(uv.y * 140.0 + time * 2.2) * 0.0013 * band * shimmer;
  uv.y += sin(uv.x * 90.0 + time * 1.6) * 0.0008 * band * shimmer;

  // NOTE: every texture read below runs in uniform control flow (fixed loop counts,
  // no early-outs). Texture reads inside a non-uniform branch get undefined mip
  // selection, which shows up as coloured blotches.

  // radial speed blur, edges only so the car stays sharp
  float amt = clamp(speedBlur * edge * edge * 3.0, 0.0, 1.0);
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 7; i++) {
    float t = float(i) / 6.0;
    vec2 off = fromCenter * speedBlur * edge * edge * t * 0.30;
    float w = 1.0 - t * 0.55;
    sum += texture2D(tScene, uv - off).rgb * w;
    wsum += w;
  }
  vec3 col = mix(texture2D(tScene, uv).rgb, sum / wsum, amt);

  // distance softening: the far field gets a wider kernel, like a long lens
  float far = smoothstep(horizonY - 0.05, horizonY + 0.10, uv.y) * farSoften;
  vec2 px = 2.4 / resolution;
  vec3 soft = col * 0.36;
  soft += texture2D(tScene, uv + vec2(px.x, px.y)).rgb * 0.16;
  soft += texture2D(tScene, uv + vec2(-px.x, px.y)).rgb * 0.16;
  soft += texture2D(tScene, uv + vec2(px.x, -px.y)).rgb * 0.16;
  soft += texture2D(tScene, uv + vec2(-px.x, -px.y)).rgb * 0.16;
  col = mix(col, soft, clamp(far, 0.0, 0.8));

  // chromatic separation toward the edges (samples are taken unconditionally)
  vec2 ab = fromCenter * aberration * edge * edge * edge * 0.0016;
  vec3 ca = vec3(
    texture2D(tScene, uv + ab).r,
    texture2D(tScene, uv).g,
    texture2D(tScene, uv - ab).b
  );
  col = mix(col, ca, step(0.0001, aberration));

  col += texture2D(tBloom, uv).rgb * bloomStrength;
  col += texture2D(tRays, uv).rgb * raysStrength;

  float vig = smoothstep(1.15, 0.28, length(fromCenter * vec2(1.05, 1.0)));
  col *= mix(1.0, vig, vignette);

  col = aces(col * exposure);
  col = toSRGB(col);

  float n = hash(uv * resolution + fract(time) * 91.7) - 0.5;
  col += n * grain * 0.055;

  gl_FragColor = vec4(col, 1.0);
}`;

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = true;
    this.level = 3;             // 0 off, 1 low, 2 medium, 3 high
    this.time = 0;

    this.rtScene = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false, samples: 4
    });
    this.rtScene.texture.colorSpace = THREE.LinearSRGBColorSpace;

    const mipCount = 5;
    this.mips = [];
    for (let i = 0; i < mipCount; i++) {
      this.mips.push({
        a: new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false }),
        b: new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false })
      });
    }
    this.rtBloom = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });
    this.rtRays = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(geo, null);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, threshold: { value: 1.05 }, knee: { value: 0.6 } },
      vertexShader: QUAD_VERT, fragmentShader: BRIGHT_FRAG, depthTest: false, depthWrite: false
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, dir: { value: new THREE.Vector2() } },
      vertexShader: QUAD_VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false
    });
    this.copyMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, weight: { value: 1 } },
      vertexShader: QUAD_VERT, fragmentShader: COPY_FRAG, depthTest: false, depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.raysMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null }, sunUV: { value: new THREE.Vector2(0.5, 0.5) },
        density: { value: 0.9 }, decay: { value: 0.955 }, weight: { value: 1.0 }
      },
      vertexShader: QUAD_VERT, fragmentShader: RAYS_FRAG, depthTest: false, depthWrite: false
    });
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloom: { value: null }, tRays: { value: null },
        resolution: { value: new THREE.Vector2(1, 1) },
        bloomStrength: { value: 0.34 }, raysStrength: { value: 0.5 }, exposure: { value: STAGE_EXPOSURE || 1.0 },
        speedBlur: { value: 0 }, vignette: { value: 0.5 }, grain: { value: 0.5 },
        shimmer: { value: 1 }, aberration: { value: 0.6 }, time: { value: 0 },
        horizonY: { value: 0.45 }, farSoften: { value: 0.5 }
      },
      vertexShader: QUAD_VERT, fragmentShader: COMPOSITE_FRAG, depthTest: false, depthWrite: false
    });

    this._size = new THREE.Vector2(2, 2);
    this._prevAutoClear = renderer.autoClear;
  }

  setSize(w, h) {
    w = Math.max(2, Math.floor(w));
    h = Math.max(2, Math.floor(h));
    this._size.set(w, h);
    this.rtScene.setSize(w, h);
    for (let i = 0; i < this.mips.length; i++) {
      const s = Math.pow(2, i + 1);
      const mw = Math.max(2, Math.floor(w / s));
      const mh = Math.max(2, Math.floor(h / s));
      this.mips[i].a.setSize(mw, mh);
      this.mips[i].b.setSize(mw, mh);
    }
    this.rtBloom.setSize(Math.max(2, Math.floor(w / 2)), Math.max(2, Math.floor(h / 2)));
    this.rtRays.setSize(Math.max(2, Math.floor(w / 4)), Math.max(2, Math.floor(h / 4)));
    this.compositeMat.uniforms.resolution.value.set(w, h);
  }

  setLevel(level) {
    const wasEnabled = this.enabled;
    this.level = level;
    this.enabled = level > 0;
    // MSAA on the HDR target is the main anti-aliasing route: 4x, 2x, off
    const samples = level >= 3 ? 4 : (level >= 2 ? 2 : 0);
    if (this.rtScene.samples !== samples) {
      this.rtScene.samples = samples;
      this.rtScene.dispose();
    }
    if (this.enabled !== wasEnabled) {
      // tone mapping moves between the material shaders and the composite pass
      this.renderer.toneMapping = this.enabled ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
      this.scene.traverse((o) => {
        if (o.material) {
          const list = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of list) m.needsUpdate = true;
        }
      });
    }
  }

  blit(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.clear(true, false, false);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  render(dt, opts = {}) {
    const speed = opts.speed || 0;          // km/h
    const nitro = opts.nitro ? 1 : 0;
    this.time += dt;

    if (!this.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const r = this.renderer;
    const prevAutoClear = r.autoClear;
    r.autoClear = true;

    // 1. scene -> HDR target (MSAA)
    r.setRenderTarget(this.rtScene);
    r.clear(true, true, true);
    r.render(this.scene, this.camera);

    // 2. bright pass into the first bloom mip
    this.brightMat.uniforms.tDiffuse.value = this.rtScene.texture;
    this.blit(this.brightMat, this.mips[0].a);

    // 3. downsample + separable blur per mip
    const blurMips = this.level >= 3 ? 5 : (this.level >= 2 ? 4 : 3);
    for (let i = 0; i < blurMips; i++) {
      if (i > 0) {
        this.copyMat.uniforms.tDiffuse.value = this.mips[i - 1].a.texture;
        this.copyMat.uniforms.weight.value = 1.0;
        this.copyMat.blending = THREE.NoBlending;
        this.blit(this.copyMat, this.mips[i].a);
      }
      const target = this.mips[i];
      const tw = target.a.width, th = target.a.height;
      this.blurMat.uniforms.tDiffuse.value = target.a.texture;
      this.blurMat.uniforms.dir.value.set(1.0 / tw, 0);
      this.blit(this.blurMat, target.b);
      this.blurMat.uniforms.tDiffuse.value = target.b.texture;
      this.blurMat.uniforms.dir.value.set(0, 1.0 / th);
      this.blit(this.blurMat, target.a);
    }

    // 4. additively gather mips into one bloom texture
    r.setRenderTarget(this.rtBloom);
    r.clear(true, false, false);
    this.copyMat.blending = THREE.AdditiveBlending;
    for (let i = 0; i < blurMips; i++) {
      this.copyMat.uniforms.tDiffuse.value = this.mips[i].a.texture;
      this.copyMat.uniforms.weight.value = 1.0 / (1.0 + i * 0.9);
      this.blit(this.copyMat, this.rtBloom);
    }

    // 5. god rays from the sun, using the widest blurred bright mip
    const sunVis = opts.sunVis || 0;
    if (this.level >= 2 && sunVis > 0.01 && opts.sunUV) {
      this.raysMat.uniforms.tDiffuse.value = this.mips[Math.min(2, blurMips - 1)].a.texture;
      this.raysMat.uniforms.sunUV.value.set(opts.sunUV.x, opts.sunUV.y);
      this.blit(this.raysMat, this.rtRays);
    }

    // 6. composite to screen
    const u = this.compositeMat.uniforms;
    u.tScene.value = this.rtScene.texture;
    u.tBloom.value = this.rtBloom.texture;
    u.tRays.value = this.rtRays.texture;
    u.time.value = this.time;
    // speed blur ramps in above ~150 km/h and is subtle until well past 220
    const fast = Math.max(0, (speed - 150) / 150);
    u.speedBlur.value = this.level >= 2 ? Math.min(1.0, fast * 0.7 + nitro * 0.18) : 0;
    u.bloomStrength.value = this.level >= 3 ? 0.30 : (this.level >= 2 ? 0.24 : 0.16);
    u.raysStrength.value = (this.level >= 2 && sunVis > 0.01) ? 0.30 * sunVis : 0;
    u.shimmer.value = this.level >= 3 ? 0.7 : (this.level >= 2 ? 0.35 : 0.0);
    u.aberration.value = this.level >= 3 ? 0.45 : (this.level >= 2 ? 0.28 : 0.0);
    u.grain.value = this.level >= 3 ? 0.45 : 0.25;
    u.vignette.value = 0.52;
    u.exposure.value = STAGE_EXPOSURE || 1.02;
    u.horizonY.value = opts.horizonY !== undefined ? opts.horizonY : 0.45;
    u.farSoften.value = this.level >= 3 ? 0.55 : (this.level >= 2 ? 0.3 : 0.0);
    this.blit(this.compositeMat, null);

    r.autoClear = prevAutoClear;
  }
}
