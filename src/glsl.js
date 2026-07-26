/* ══════════════════════════════════════════════════════════════
   Shared GLSL. Every surface in the scene — ground, sea, props,
   the sky itself — resolves its distance haze by calling the same
   skyBase(). That is the whole trick behind the image holding
   together: the fog is never a colour someone picked, it is
   literally the sky in that direction, so the horizon dissolves
   instead of ending.
   ══════════════════════════════════════════════════════════════ */

export const COMMON = /* glsl */`
#ifndef PERIPLUS_COMMON
#define PERIPLUS_COMMON
// Named PX_ to stay clear of three's own <common> chunk, which already
// #defines PI2 — a collision that expands to a const declaration
// whose name is the literal 6.28318…, and fails to compile.
const float PX_TAU = 6.28318530718;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec3 x) {
  vec3 i = floor(x), f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(hash13(i + vec3(0,0,0)), hash13(i + vec3(1,0,0)), f.x),
                mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y);
  float b = mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x),
                mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y);
  return mix(a, b, f.z);
}
float fbm3(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    s += a * vnoise(p); n += a; p *= 2.03; a *= 0.5;
  }
  return s / max(n, 1e-4);
}
/** Direction on the unit sphere → equirectangular chart coordinates. */
vec2 equirect(vec3 d) {
  return vec2(atan(d.z, d.x) / PX_TAU + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5);
}
#endif
`;

/* ── the sky, as a function of direction ───────────────────────
   Three palettes and a mix. The sun does not move; the walker
   does, so `s` — the sun's height over the walker's own horizon —
   is a function of where on the moon they are standing. Walking
   east really is walking into evening.
   ───────────────────────────────────────────────────────────── */
export const SKY = /* glsl */`
#ifndef PERIPLUS_SKY
#define PERIPLUS_SKY
uniform float uAir;      // 1 at the surface, →0 in orbit
vec3 skyBase(vec3 rd, vec3 up, vec3 sunDir) {
  float h = dot(rd, up);
  float s = dot(sunDir, up);

  float t = smoothstep(-0.26, 0.20, s);      // 0 night → 1 day
  float dusk = 1.0 - abs(t * 2.0 - 1.0);
  dusk *= dusk;                              // tighten the band to a real sunset

  vec3 zen = mix(vec3(0.008, 0.014, 0.032), vec3(0.070, 0.190, 0.450), t);
  vec3 hor = mix(vec3(0.026, 0.040, 0.072), vec3(0.330, 0.480, 0.660), t);
  zen = mix(zen, vec3(0.115, 0.085, 0.215), dusk * 0.72);
  hor = mix(hor, vec3(0.930, 0.350, 0.135), dusk * 0.90);

  float g = pow(1.0 - clamp(h, 0.0, 1.0), 4.0);
  vec3 col = mix(zen, hor, g);
  col *= mix(1.0, 0.42, smoothstep(0.0, -0.28, h));   // below the horizon line

  // Forward scattering. Wide and warm at dusk, tight and pale at noon.
  float sd = max(dot(rd, sunDir), 0.0);
  float above = smoothstep(-0.30, 0.02, s);
  col += vec3(1.00, 0.55, 0.26) * pow(sd, 5.0) * (0.06 + 0.62 * dusk) * above;
  col += vec3(1.00, 0.88, 0.70) * pow(sd, 42.0) * 0.32 * smoothstep(-0.10, 0.10, s);

  // There is only a sky where there is air to scatter in. Without this
  // the orbital shot renders a flat noon-blue field instead of space,
  // because the gradient has no idea how high the camera has climbed.
  return col * uAir;
}
float nightAmount(vec3 up, vec3 sunDir) {
  return 1.0 - smoothstep(-0.22, 0.06, dot(sunDir, up));
}
#endif
`;

/* ── ground palette ───────────────────────────────────────────
   Continuous, not classified. The CPU sorts the moon into ten
   named biomes because the readout and the prop scatter need a
   noun, but the shader never sees those names — it blends four
   fields (height, moisture, warmth, steepness) so that meadow
   becomes forest becomes scree without a visible border.
   ───────────────────────────────────────────────────────────── */
export const GROUND = /* glsl */`
#ifndef PERIPLUS_GROUND
#define PERIPLUS_GROUND
vec3 groundColor(float disp, float moist, float temp, float slope, vec3 dir, float grain) {
  float alt = disp / LAND_AMP;
  float depth = clamp(-disp / OCEAN_DEPTH, 0.0, 1.0);

  // Sea floor. Kept light near the shelf so shallows read turquoise
  // through the water, dark and cold in the trenches.
  vec3 sea = mix(vec3(0.090, 0.155, 0.150), vec3(0.014, 0.032, 0.055), pow(depth, 0.55));

  // Land, built up in layers.
  vec3 dry    = vec3(0.310, 0.268, 0.132);
  vec3 meadow = vec3(0.150, 0.225, 0.086);
  vec3 forest = vec3(0.062, 0.122, 0.062);
  vec3 land = mix(dry, meadow, smoothstep(0.20, 0.52, moist));
  land = mix(land, forest, smoothstep(0.50, 0.80, moist));

  // Rock takes over with height and, harder, with steepness.
  vec3 rock = mix(vec3(0.135, 0.126, 0.115), vec3(0.255, 0.238, 0.212), grain);
  land = mix(land, rock, smoothstep(0.24, 0.58, alt));
  land = mix(land, rock, smoothstep(0.11, 0.33, slope));

  // Snow lies where it is cold and the ground is flat enough to hold it.
  float snow = smoothstep(0.32, 0.11, temp) * (1.0 - smoothstep(0.13, 0.36, slope));
  land = mix(land, vec3(0.760, 0.815, 0.870), snow);

  // Beach. A narrow band just above the waterline, damp at the bottom.
  vec3 sand = mix(vec3(0.245, 0.205, 0.148), vec3(0.500, 0.435, 0.310), smoothstep(0.0, 0.030, alt));
  land = mix(sand, land, smoothstep(0.008, 0.042, alt));

  vec3 col = disp < 0.0 ? sea : land;
  col *= 0.80 + 0.42 * grain;                      // break up the flats
  return col;
}
#endif
`;

/* ── the unwalked ground ──────────────────────────────────────
   Ground the walker has not stood next to is not hidden and it is
   not fogged — it is drawn as the chart it currently is. Contours
   at 2.2 m, index contours at 11 m, a 10° graticule, and just
   enough directional shading that a ridge still reads as a ridge
   from a distance. It has to be legible: you navigate by it.
   ───────────────────────────────────────────────────────────── */
export const CHART = /* glsl */`
#ifndef PERIPLUS_CHART
#define PERIPLUS_CHART
/* One anti-aliased line at every integer of x/k, faded out once the
   spacing stops being resolvable. */
float rulingAt(float x, float k) {
  float xs = x / k;
  float w = fwidth(xs);
  float line = 1.0 - min(abs(fract(xs - 0.5) - 0.5) / max(w, 1e-5), 1.0);
  return line * (1.0 - smoothstep(0.34, 0.92, w));
}

/*
 * Contours that survive perspective.
 *
 * A fixed interval is only legible for the first fifty metres. Past
 * that the lines converge below a pixel, the anti-aliasing fade takes
 * them out, and the unwalked country — which is the entire point of
 * the game — goes from a drawing to a dark grey mass. So the interval
 * doubles as the screen-space derivative grows and cross-fades between
 * the two nearest powers of two, exactly the way a mip chain does. The
 * chart stays a chart all the way to the horizon.
 */
float ruling(float x) {
  float lod = max(0.0, log2(max(fwidth(x) * 2.6, 1e-5)));
  float k0 = exp2(floor(lod));
  return mix(rulingAt(x, k0), rulingAt(x, k0 * 2.0), fract(lod));
}

vec3 chartColor(float disp, vec2 uv, float ndl, float night) {
  float line = ruling(disp / 2.2);          // contours every 2.2 m, near
  float lineI = ruling(disp / 11.0);        // index contour every fifth

  vec2 gr = uv * vec2(36.0, 18.0);          // graticule every 10°
  float grat = max(ruling(gr.x), ruling(gr.y));

  vec3 base = disp < 0.0 ? vec3(0.014, 0.034, 0.056) : vec3(0.034, 0.049, 0.070);
  base *= 0.45 + 0.85 * ndl;

  vec3 ink = vec3(0.200, 0.560, 0.660);
  vec3 col = base;
  col += ink * line  * 0.42;
  col += ink * lineI * 0.95;
  col += ink * grat  * 0.18;

  // At night the chart is the only thing lit out there, so it is
  // allowed to glow like an instrument rather than sit like ink.
  col *= 1.0 + night * 0.85;
  return col;
}
#endif
`;

/** Uniform block + varyings shared by terrain and props. */
export const SURVEY_UNIFORMS = /* glsl */`
// uAir is declared by the SKY chunk, which every consumer of this block
// also includes — declaring it here as well is a redefinition error.
uniform sampler2D uDiscovery;
uniform vec3 uUp;
uniform vec3 uSunDir;
uniform float uFog;
uniform float uTime;
`;

/**
 * Raw discovery value → a reveal factor with a ragged edge.
 * A clean circle of "explored" following the walker around looks
 * like a spotlight; breaking the threshold with noise makes it a
 * frontier instead.
 */
export const REVEAL = /* glsl */`
#ifndef PERIPLUS_REVEAL
#define PERIPLUS_REVEAL
float revealAt(sampler2D disc, vec3 dir) {
  float raw = texture2D(disc, equirect(dir)).r;
  float n = fbm3(dir * 38.0, 3) - 0.5;
  return smoothstep(0.30 + n * 0.20, 0.60 + n * 0.20, raw);
}
#endif
`;
