// PBR texture library. All maps are CC0 (Poly Haven) — see CREDITS.md.
// Loading never rejects: a missing file just leaves that slot null and the
// material falls back to its procedural / flat look.
import * as THREE from './three.module.js';

const loader = new THREE.TextureLoader();

const MANIFEST = {
  sand: { diff: 'sand_diff.jpg', nor: 'sand_nor.jpg' },
  road: { diff: 'road_diff.jpg', nor: 'road_nor.jpg' },
  rock: { diff: 'rock_diff.jpg', nor: 'rock_nor.jpg' }
};

let cache = null;

function loadOne(url, srgb) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 8;
        resolve(t);
      },
      undefined,
      () => { console.warn('texture unavailable:', url); resolve(null); }
    );
  });
}

export function loadTextures() {
  if (cache) return cache;
  const jobs = [];
  for (const [set, files] of Object.entries(MANIFEST)) {
    jobs.push(loadOne(files.diff, true).then((t) => [set, 'map', t]));
    jobs.push(loadOne(files.nor, false).then((t) => [set, 'normalMap', t]));
  }
  cache = Promise.all(jobs).then((rows) => {
    const out = {};
    for (const [set, slot, tex] of rows) {
      if (!out[set]) out[set] = { map: null, normalMap: null };
      out[set][slot] = tex;
    }
    return out;
  });
  return cache;
}

// ------------------------------------------------------------------ canvas helpers
export function canvasTexture(w, h, draw, { srgb = true, repeat = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

// Soft round sprite used for dust, smoke, sparks and shadow blobs.
export function softSprite(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.35)', size = 128) {
  return canvasTexture(size, size, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.35, mid);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, { srgb: false });
}

// A fluffy dust puff: radial falloff multiplied by soft noise, so edges break up
// instead of reading as a clean circle.
export function dustSprite(seed = 3) {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const rnd = mulberry(seed);
    const h2 = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7 + seed) * 43758.5453; return n - Math.floor(n); };
    const vnoise = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
      return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    };
    const oct = [];
    for (let i = 0; i < 4; i++) oct.push({ f: Math.pow(2, i) * 3.1, a: 1 / Math.pow(1.9, i) });
    const noise = (x, y) => {
      let v = 0, n = 0;
      for (const o of oct) { v += o.a * vnoise(x * o.f, y * o.f); n += o.a; }
      return v / n;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - w / 2) / (w / 2), dy = (y - h / 2) / (h / 2);
        const r = Math.sqrt(dx * dx + dy * dy);
        const fall = Math.max(0, 1 - r);
        const a = Math.pow(fall, 1.7) * (0.45 + 0.75 * noise(x * 0.09, y * 0.09));
        const i = (y * w + x) * 4;
        img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255;
        img.data[i + 3] = Math.min(255, a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Crowd: rows of coloured spectators with a little depth shading.
export function crowdTexture(seed = 11) {
  return canvasTexture(512, 256, (ctx, w, h) => {
    const rnd = mulberry(seed);
    ctx.fillStyle = '#241a16';
    ctx.fillRect(0, 0, w, h);
    const rows = 14;
    const palette = ['#e8d8c0', '#c94b32', '#3f6fa8', '#d9a33c', '#7a4f8c', '#2f7a5c', '#e0e0e0', '#1f2a3a', '#b8563f'];
    for (let r = 0; r < rows; r++) {
      const y = 6 + (r / rows) * (h - 10);
      const scale = 0.55 + (r / rows) * 0.6;
      for (let i = 0; i < 74; i++) {
        const x = (i / 74) * w + (rnd() - 0.5) * 5;
        ctx.fillStyle = palette[(rnd() * palette.length) | 0];
        ctx.globalAlpha = 0.65 + rnd() * 0.35;
        const bw = 3 * scale + rnd() * 2;
        const bh = 7 * scale + rnd() * 3;
        ctx.fillRect(x, y - bh, bw, bh);
        ctx.fillStyle = 'rgba(30,20,16,0.55)';
        ctx.fillRect(x, y - bh - 3 * scale, bw, 3 * scale);
      }
    }
    ctx.globalAlpha = 1;
    // tier shadow bands
    for (let r = 0; r < rows; r++) {
      const y = 6 + (r / rows) * (h - 10);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(0, y, w, 2);
    }
  });
}

// Sponsor / stage banner: flat colour block with a bold word, desert palette.
// `aspect` matches the canvas to the board it goes on so text is not stretched.
export function bannerTexture(text, bg, fg, seed = 1, aspect = 4) {
  const H = 128;
  const W = Math.round(H * aspect);
  return canvasTexture(W, H, (ctx, w, h) => {
    const rnd = mulberry(seed);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    // subtle grain so it does not read as a flat CSS block
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.02 + rnd() * 0.05})`;
      ctx.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
    ctx.fillStyle = fg;
    ctx.fillRect(0, 0, w, 6);
    ctx.fillRect(0, h - 6, w, 6);
    // checkered end blocks, like a real stage banner
    const cell = h / 4;
    for (const originX of [0, w - cell * 3]) {
      for (let yy = 0; yy < 4; yy++) {
        for (let xx = 0; xx < 3; xx++) {
          if ((xx + yy) % 2) continue;
          ctx.fillStyle = 'rgba(246,240,228,0.92)';
          ctx.fillRect(originX + xx * cell, yy * cell, cell, cell);
        }
      }
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.direction = 'rtl';
    let size = Math.floor(h * 0.66);
    const maxW = w - cell * 8;
    ctx.font = `bold ${size}px "Segoe UI", Tahoma, sans-serif`;
    while (ctx.measureText(text).width > maxW && size > 10) {
      size -= 2;
      ctx.font = `bold ${size}px "Segoe UI", Tahoma, sans-serif`;
    }
    ctx.fillText(text, w / 2, h / 2 + h * 0.04);
    ctx.globalAlpha = 0.25;
    ctx.fillRect(0, 0, w, 3);
  });
}
