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
  }
];

export function stageById(id) {
  return STAGES.find((s) => s.id === id) || STAGES[0];
}
