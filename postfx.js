// Post-processing chain: HDR scene target -> bright pass -> bloom mips -> composite
// (ACES tonemap, vignette, radial speed blur, heat shimmer, chromatic edges, grain).
import * as THREE from './three.module.js';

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

const COMPOSITE_FRAG = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform vec2 resolution;
uniform float bloomStrength;
uniform float exposure;
uniform float speedBlur;
uniform float vignette;
uniform float grain;
uniform float shimmer;
uniform float aberration;
uniform float time;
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

  // heat haze band over the far road
  if (shimmer > 0.001) {
    float band = smoothstep(0.40, 0.52, uv.y) * (1.0 - smoothstep(0.58, 0.74, uv.y));
    uv.x += sin(uv.y * 120.0 + time * 2.4) * 0.0016 * band * shimmer;
    uv.y += sin(uv.x * 80.0 + time * 1.7) * 0.0009 * band * shimmer;
  }

  // radial speed blur (edges only, so the car stays sharp)
  vec3 col;
  float amt = speedBlur * edge * edge;
  if (amt > 0.002) {
    vec3 sum = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 6; i++) {
      float t = float(i) / 5.0;
      vec2 off = fromCenter * amt * t * 0.35;
      float w = 1.0 - t * 0.6;
      sum += texture2D(tScene, uv - off).rgb * w;
      wsum += w;
    }
    col = sum / wsum;
  } else {
    col = texture2D(tScene, uv).rgb;
  }

  // slight chromatic separation at the edges
  if (aberration > 0.001) {
    vec2 ab = fromCenter * aberration * edge * edge * edge * 0.0016;
    col.r = texture2D(tScene, uv + ab).r;
    col.b = texture2D(tScene, uv - ab).b;
  }

  col += texture2D(tBloom, uv).rgb * bloomStrength;

  // vignette
  float vig = smoothstep(1.05, 0.25, length(fromCenter * vec2(1.08, 1.0)));
  col *= mix(1.0, vig, vignette);

  col = aces(col * exposure);
  col = toSRGB(col);

  // film grain
  if (grain > 0.001) {
    float n = hash(uv * resolution + fract(time) * 91.7) - 0.5;
    col += n * grain * 0.09;
  }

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

    const opts = { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false };
    this.rtScene = new THREE.WebGLRenderTarget(2, 2, { ...opts, samples: 4 });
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

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(geo, null);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, threshold: { value: 1.45 }, knee: { value: 0.5 } },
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
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloom: { value: null },
        resolution: { value: new THREE.Vector2(1, 1) },
        bloomStrength: { value: 0.38 }, exposure: { value: 0.95 },
        speedBlur: { value: 0 }, vignette: { value: 0.55 }, grain: { value: 0.5 },
        shimmer: { value: 1 }, aberration: { value: 0.5 }, time: { value: 0 }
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
    this.compositeMat.uniforms.resolution.value.set(w, h);
  }

  setLevel(level) {
    const wasEnabled = this.enabled;
    this.level = level;
    this.enabled = level > 0;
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

    // 1. scene -> HDR target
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
      this.copyMat.uniforms.weight.value = 1.0 / (1.0 + i * 0.85);
      this.blit(this.copyMat, this.rtBloom);
    }

    // 5. composite to screen
    const u = this.compositeMat.uniforms;
    u.tScene.value = this.rtScene.texture;
    u.tBloom.value = this.rtBloom.texture;
    u.time.value = this.time;
    const fast = Math.max(0, (speed - 60) / 190);
    u.speedBlur.value = this.level >= 2 ? Math.min(1.0, fast * 0.55 + nitro * 0.25) : 0;
    u.bloomStrength.value = this.level >= 3 ? 0.3 : (this.level >= 2 ? 0.24 : 0.18);
    u.shimmer.value = this.level >= 3 ? 1.0 : (this.level >= 2 ? 0.5 : 0.0);
    u.aberration.value = 0;
    u.grain.value = this.level >= 3 ? 0.35 : 0.2;
    u.vignette.value = 0.5;
    u.exposure.value = 0.95;
    this.blit(this.compositeMat, null);

    r.autoClear = prevAutoClear;
  }
}
