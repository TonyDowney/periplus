/* ══════════════════════════════════════════════════════════════
   The moon, as a pure function.

   Everything downstream — the mesh, the props, the chart, the
   ground the walker stands on, the biome word in the readout —
   asks this file the same question about a direction and gets the
   same answer. There is no baked heightmap anywhere; the world is
   only ever this function, sampled at different densities.
   ══════════════════════════════════════════════════════════════ */

import { Perlin } from './noise.js';
import { CFG, BIOME } from './config.js';

export class Field {
  constructor(seed = CFG.seed) {
    this.p = new Perlin(seed);
    this.q = new Perlin(seed ^ 0x9e3779b9);   // warp + moisture, decorrelated
  }

  /** Dimensionless elevation. Negative is sea, 0 is the shoreline. */
  elevation(x, y, z) {
    const { p, q } = this;

    // Domain warp. Straight fbm on a sphere makes islands that look
    // like spilled paint; warping the lookup gives them the drawn-out,
    // fractured coastlines that read as tectonic.
    const w = 0.38;
    const wx = q.fbm(x * 1.7 + 11.3, y * 1.7 - 4.1, z * 1.7 + 7.7, 3);
    const wy = q.fbm(x * 1.7 - 8.2, y * 1.7 + 3.4, z * 1.7 - 1.9, 3);
    const wz = q.fbm(x * 1.7 + 2.6, y * 1.7 + 9.8, z * 1.7 + 5.2, 3);
    const ax = x + wx * w, ay = y + wy * w, az = z + wz * w;

    // Continents.
    let c = p.fbm(ax * 1.12, ay * 1.12, az * 1.12, 6) * 2.05 + CFG.landBias;

    // Mountains, gated so they only grow where there is already land
    // to grow out of. Without the gate you get ridges in the ocean.
    // Ridged noise is offset by its own mean before it is applied, so
    // the term carves basins as often as it raises crests — otherwise
    // every continent interior becomes one undifferentiated plateau.
    const mask = smoothstep(0.02, 0.44, c);
    if (mask > 0.001) {
      const r = p.ridged(ax * 2.15 + 31.0, ay * 2.15 - 17.0, az * 2.15 + 5.0, 5);
      c += (r - CFG.ridgeBase) * CFG.ridgeAmt * mask;
    }

    // Fine relief. Damped near the waterline so beaches stay walkable
    // and the shoreline reads as a clean line rather than a fringe.
    const fine = p.fbm(x * 7.4 - 3.0, y * 7.4 + 6.0, z * 7.4 - 9.0, 4);
    c += fine * 0.14 * smoothstep(-0.10, 0.18, c);

    return c;
  }

  /**
   * Elevation → displacement from sea level, in world units.
   *
   * Land uses e²/(e²+k). Two properties earn it the job: the slope at
   * the waterline is zero, so beaches come out flat and walkable for
   * free, and it saturates, so a freak noise value makes a high peak
   * instead of a spike through the sky.
   */
  displace(e) {
    if (e >= 0) return (e * e) / (e * e + 0.9) * CFG.landAmp;
    return -Math.pow(-e, 0.78) * CFG.oceanDepth;
  }

  /** Distance from planet centre to solid ground along a unit direction. */
  radiusAt(x, y, z) {
    return CFG.R + this.displace(this.elevation(x, y, z));
  }

  moisture(x, y, z) {
    return clamp01(this.q.fbm(x * 2.35 + 41.0, y * 2.35 + 13.0, z * 2.35 - 27.0, 4) * 1.5 + 0.5);
  }

  /**
   * 0 = polar, 1 = equatorial. Altitude takes a bite out of it, and a
   * little noise is folded in so the snow line is a coastline rather
   * than a latitude — a perfect circle of snow reads as a bug.
   */
  temperature(x, y, z, disp) {
    const lat = Math.abs(y);
    let t = 1.0 - Math.pow(lat, 3.0) * 1.15;
    t -= Math.max(0, disp) / CFG.landAmp * 0.52;
    t += this.q.fbm(x * 3.1 - 55.0, y * 3.1 + 21.0, z * 3.1 + 8.0, 3) * 0.12;
    return clamp01(t);
  }

  /** Everything about one direction, in one pass. */
  sample(x, y, z) {
    const e = this.elevation(x, y, z);
    const disp = this.displace(e);
    const moist = this.moisture(x, y, z);
    const temp = this.temperature(x, y, z, disp);
    return { e, disp, moist, temp, biome: classify(e, disp, moist, temp) };
  }

  /**
   * Surface normal by central difference on the two local tangents.
   * eps is in radians of arc; 0.0016 rad ≈ 0.2 m at R=128, which is
   * fine enough to catch relief and coarse enough to ignore noise.
   */
  normalAt(dir, out, eps = 0.0018) {
    const [tx, ty] = tangentFrame(dir);
    const h = (v) => this.radiusAt(v[0], v[1], v[2]);
    const a = h(step(dir, tx, eps)), b = h(step(dir, tx, -eps));
    const c = h(step(dir, ty, eps)), d = h(step(dir, ty, -eps));
    const r = this.radiusAt(dir[0], dir[1], dir[2]);
    const arc = eps * r;
    // Slope of the surface along each tangent, expressed in the local frame.
    const su = (a - b) / (2 * arc), sv = (c - d) / (2 * arc);
    let nx = dir[0] - (tx[0] * su + ty[0] * sv);
    let ny = dir[1] - (tx[1] * su + ty[1] * sv);
    let nz = dir[2] - (tx[2] * su + ty[2] * sv);
    const l = 1 / Math.hypot(nx, ny, nz);
    out[0] = nx * l; out[1] = ny * l; out[2] = nz * l;
    return out;
  }
}

/* ── helpers ────────────────────────────────────────────────── */

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export function smoothstep(a, b, x) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Any two unit vectors perpendicular to dir and to each other. */
export function tangentFrame(d) {
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let tx = cross(ref, d); norm(tx);
  let ty = cross(d, tx);
  return [tx, ty];
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(v) {
  const l = 1 / (Math.hypot(v[0], v[1], v[2]) || 1);
  v[0] *= l; v[1] *= l; v[2] *= l; return v;
}
function step(d, t, e) {
  const v = [d[0] + t[0] * e, d[1] + t[1] * e, d[2] + t[2] * e];
  return norm(v);
}

/**
 * Sea is classified by depth in metres, not by elevation, because the
 * elevation field is dense near zero and a threshold there would put
 * nearly the whole ocean into one bucket.
 */
export function classify(e, disp, moist, temp) {
  if (disp < -5.5) return BIOME.ABYSS;
  if (disp < -0.55) return BIOME.SHELF;
  if (e < 0.05) return temp < 0.12 ? BIOME.ICE : BIOME.SHORE;
  const alt = disp / CFG.landAmp;
  if (temp < 0.09) return BIOME.ICE;
  if (temp < 0.23) return BIOME.SNOW;
  if (alt > 0.50) return temp < 0.40 ? BIOME.SNOW : BIOME.SCREE;
  if (alt > 0.28) return BIOME.HIGHLAND;
  if (moist > 0.58) return BIOME.FOREST;
  if (moist > 0.27) return BIOME.MEADOW;
  return BIOME.DUNE;
}

/* ── spherical ↔ equirectangular ────────────────────────────── */

export function dirToUV(x, y, z, out) {
  out[0] = Math.atan2(z, x) / (Math.PI * 2) + 0.5;
  out[1] = Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI + 0.5;
  return out;
}

export function uvToDir(u, v, out) {
  const lon = (u - 0.5) * Math.PI * 2;
  const lat = (v - 0.5) * Math.PI;
  const cl = Math.cos(lat);
  out[0] = Math.cos(lon) * cl;
  out[1] = Math.sin(lat);
  out[2] = Math.sin(lon) * cl;
  return out;
}
