/* ══════════════════════════════════════════════════════════════
   Every number that changes how the world feels, in one place.
   The rule while tuning: the moon has to be small enough that the
   horizon is visibly a curve, and big enough that a lap is a walk
   rather than a stroll.
   ══════════════════════════════════════════════════════════════ */

export const CFG = {
  seed: 0x50e21b,          // the moon. change this and it is a different moon.
  designation: 'MOON KEL-9',

  // ── geometry ──────────────────────────────────────────────
  R: 155,                  // sea-level radius, world units. 1 unit ≈ 1 metre.
  landAmp: 28,             // saturation height of land above sea level
  oceanDepth: 13,          // trench depth below it

  // Terrain shaping. These three decide what the moon looks like from
  // orbit; everything else is decoration. landBias slides the whole
  // elevation field against the waterline, so it is the land/sea dial.
  landBias: 0.15,
  ridgeBase: 0.45,         // ridged-noise value that counts as "flat"
  ridgeAmt: 1.80,          // how far above and below that ranges go

  // Subdivision level of the icosphere, per quality tier.
  // v = 10·4ⁿ+2 vertices, f = 20·4ⁿ faces.  6 → 40k/82k, 7 → 164k/328k.
  detail: [5, 6, 7],
  propScale: [0.42, 0.75, 1.0],

  // ── movement ──────────────────────────────────────────────
  eyeHeight: 1.55,
  walkSpeed: 7.4,
  runSpeed: 13.8,
  swimSpeed: 4.6,
  jumpSpeed: 9.0,
  gravity: 24.0,
  accel: 12.0,             // how fast the walker reaches target speed
  turnLerp: 11.0,          // how fast the body swings to face travel

  // ── camera ────────────────────────────────────────────────
  camDist: 7.4,
  camDistRange: [3.2, 15.0],
  camHeight: 2.35,
  camLag: 9.0,
  pitchRange: [-0.95, 0.75],   // more room to look down than up: the ground is the point
  mouseSens: 0.0023,

  // ── survey ────────────────────────────────────────────────
  chartW: 1024,
  chartH: 512,

  // The single most load-bearing number in the game. The horizon on a
  // 155-unit sphere sits ~27 units out at eye height, so the survey
  // radius has to stay well inside that or there is never any chart
  // left on screen to walk toward — the mechanic would erase itself.
  revealRadius: 15,
  cairnReveal: 38,         // a lit cairn surveys its own valley

  // ── sun ───────────────────────────────────────────────────
  // Fixed in world space. Walking east is walking into evening.
  sunDir: [0.62, 0.36, 0.70],
  sunColor: 0xffd9a8,
  sunIntensity: 3.1,
  moonColor: 0x8fb4e8,
  moonIntensity: 0.42,

  cairnCount: 8,
};

export const BIOME = {
  ABYSS: 0, SHELF: 1, SHORE: 2, DUNE: 3, MEADOW: 4,
  FOREST: 5, HIGHLAND: 6, SCREE: 7, SNOW: 8, ICE: 9,
};

export const BIOME_NAME = [
  'abyssal', 'shelf', 'shore', 'dunes', 'meadow',
  'forest', 'highland', 'scree', 'snowfield', 'ice cap',
];
