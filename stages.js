// Stage definitions. A stage is data: route, biome, palette, scenery mix, sky.
// Adding a stage means adding an object here (and a palette entry in scenery.js).

export const STAGES = [
  {
    id: 'desert',
    name: 'رالي الصحراء',
    subtitle: 'كثبان مفتوحة ومنعطفات سريعة',
    length: 5200,
    biome: 'desert',
    sky: 'evening',
    weather: 'clear',
    weather: 'wind',
    route: {
      length: 5200,
      baseY: 0,
      corners: [
        { at: 420, span: 300, peak: 0.0030 },
        { at: 780, span: 340, peak: -0.0038 },
        { at: 1180, span: 240, peak: 0.0048 },
        { at: 1560, span: 280, peak: -0.0042 },
        { at: 1920, span: 360, peak: 0.0032 },
        { at: 2340, span: 260, peak: -0.0046 },
        { at: 2760, span: 300, peak: 0.0036 },
        { at: 3140, span: 380, peak: -0.0028 },
        { at: 3520, span: 240, peak: 0.0044 },
        { at: 3900, span: 320, peak: -0.0034 },
        { at: 4300, span: 340, peak: 0.0030 },
        { at: 4700, span: 420, peak: -0.0026 }
      ],
      hills: [
        { at: 700, span: 900, amp: 7 },
        { at: 1900, span: 1100, amp: -5 },
        { at: 3000, span: 1200, amp: 9 },
        { at: 4300, span: 900, amp: -6 }
      ],
      crests: [
        { at: 2250, span: 260, amp: 5.5 },
        { at: 3750, span: 240, amp: 4.8 }
      ],
      zones: [
        { from: 0, to: 1300, kind: 'dunes' },
        { from: 1300, to: 2600, kind: 'canyon' },
        { from: 2600, to: 3500, kind: 'oasis' },
        { from: 3500, to: 5200, kind: 'dunes' }
      ]
    }
  },
  {
    id: 'canyon',
    name: 'وادي الصخر',
    subtitle: 'ممرات ضيقة وجدران صخرية',
    length: 4200,
    biome: 'canyon',
    sky: 'evening',
    route: {
      length: 4200,
      baseY: 0,
      corners: [
        { at: 300, span: 200, peak: 0.0052 },
        { at: 620, span: 220, peak: -0.0058 },
        { at: 940, span: 180, peak: 0.0060 },
        { at: 1260, span: 240, peak: -0.0050 },
        { at: 1600, span: 200, peak: 0.0056 },
        { at: 1950, span: 260, peak: -0.0044 },
        { at: 2300, span: 200, peak: 0.0054 },
        { at: 2650, span: 220, peak: -0.0052 },
        { at: 3000, span: 240, peak: 0.0046 },
        { at: 3350, span: 200, peak: -0.0056 },
        { at: 3700, span: 260, peak: 0.0042 }
      ],
      hills: [
        { at: 800, span: 700, amp: 8 },
        { at: 1900, span: 800, amp: -6 },
        { at: 2900, span: 700, amp: 10 }
      ],
      crests: [
        { at: 1500, span: 200, amp: 4.6 },
        { at: 3100, span: 200, amp: 4.0 }
      ],
      zones: [
        { from: 0, to: 4200, kind: 'canyon' }
      ]
    }
  },
  {
    id: 'night',
    name: 'ليل الصحراء',
    subtitle: 'سباق ليلي بأضواء أمامية',
    length: 4800,
    biome: 'desert',
    sky: 'night',
    weather: 'clear',
    route: {
      length: 4800,
      baseY: 0,
      corners: [
        { at: 380, span: 320, peak: 0.0032 },
        { at: 760, span: 300, peak: -0.0040 },
        { at: 1150, span: 260, peak: 0.0044 },
        { at: 1520, span: 300, peak: -0.0036 },
        { at: 1900, span: 340, peak: 0.0038 },
        { at: 2300, span: 280, peak: -0.0042 },
        { at: 2700, span: 320, peak: 0.0034 },
        { at: 3100, span: 300, peak: -0.0030 },
        { at: 3500, span: 280, peak: 0.0040 },
        { at: 3950, span: 340, peak: -0.0032 },
        { at: 4400, span: 300, peak: 0.0028 }
      ],
      hills: [
        { at: 900, span: 900, amp: 8 },
        { at: 2100, span: 1000, amp: -7 },
        { at: 3300, span: 900, amp: 9 }
      ],
      crests: [
        { at: 1600, span: 240, amp: 5.0 },
        { at: 3600, span: 220, amp: 4.4 }
      ],
      zones: [
        { from: 0, to: 1400, kind: 'dunes' },
        { from: 1400, to: 2400, kind: 'oasis' },
        { from: 2400, to: 4800, kind: 'dunes' }
      ]
    }
  }
];

export function stageById(id) {
  return STAGES.find((s) => s.id === id) || STAGES[0];
}

export const STAGE_KEY = 'desert-rally-stage';

// Stage choice comes from ?stage= or the saved choice, so a stage is just data.
export function resolveStageId() {
  let wanted = null;
  try { wanted = new URLSearchParams(location.search).get('stage'); } catch (e) { wanted = null; }
  if (!wanted) {
    try { wanted = localStorage.getItem(STAGE_KEY); } catch (e) { wanted = null; }
  }
  return STAGES.some((s) => s.id === wanted) ? wanted : STAGES[0].id;
}

export function saveStageId(id) {
  try { localStorage.setItem(STAGE_KEY, id); } catch (e) { /* private mode */ }
}
