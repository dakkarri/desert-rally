// Route generation. A stage is data: curvature events, hills, crests and scenery
// zones. Everything else (road mesh, AI, physics) reads the sampled arrays, so a
// new stage is a new object here, not a copy of the code.
import { clamp } from './util.js';

const SAMPLE = 4;          // metres between samples

// A corner is a smooth bell of curvature centred on `at`.
// peak is in radians per metre: 0.005 is a ~200 m radius.
export function createRoute(spec) {
  const L = spec.length;
  const n = Math.ceil(L / SAMPLE) + 4;

  const kappa = new Float32Array(n);
  for (const c of spec.corners) {
    const half = Math.max(30, c.span / 2);
    for (let i = 0; i < n; i++) {
      const t = (i * SAMPLE - c.at) / half;
      if (t <= -1 || t >= 1) continue;
      const w = Math.cos(t * Math.PI / 2);
      kappa[i] += c.peak * w * w;
    }
  }

  const heading = new Float32Array(n);
  const xs = new Float32Array(n);
  let h = 0, x = 0;
  for (let i = 1; i < n; i++) {
    h += kappa[i] * SAMPLE;
    heading[i] = h;
    x += Math.sin(h) * SAMPLE;
    xs[i] = x;
  }

  // elevation: rolling hills plus crests the car can launch off
  const ys = new Float32Array(n);
  const base = spec.baseY || 0;
  for (let i = 0; i < n; i++) {
    const z = i * SAMPLE;
    let y = base;
    for (const hl of spec.hills || []) {
      const t = (z - hl.at) / (hl.span / 2);
      if (t <= -1 || t >= 1) continue;
      const w = Math.cos(t * Math.PI / 2);
      y += hl.amp * w * w;
    }
    for (const cr of spec.crests || []) {
      const t = (z - cr.at) / (cr.span / 2);
      if (t <= -1 || t >= 1) continue;
      // fast rise, sharper fall: the far side drops away under the car
      const w = t < 0
        ? Math.cos(t * Math.PI / 2) ** 2
        : Math.cos(t * Math.PI / 2) ** 0.55;
      y += cr.amp * w;
    }
    ys[i] = y;
  }

  const sample = (arr, z) => {
    const f = clamp(z / SAMPLE, 0, n - 1.001);
    const i = Math.floor(f);
    const t = f - i;
    return arr[i] + (arr[i + 1] - arr[i]) * t;
  };

  const zones = (spec.zones || []).slice().sort((a, b) => a.from - b.from);

  return {
    id: spec.id || 'stage',
    name: spec.name || '',
    length: L,
    kappa,
    centreX: (z) => sample(xs, z),
    heading: (z) => sample(heading, z),
    elevation: (z) => sample(ys, z),
    curvature: (z) => sample(kappa, z),
    zoneAt(z) {
      for (const zn of zones) {
        if (z >= zn.from && z < zn.to) return zn.kind;
      }
      return zones.length ? zones[zones.length - 1].kind : 'dunes';
    }
  };
}
