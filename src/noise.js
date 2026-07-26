/* ══════════════════════════════════════════════════════════════
   Improved Perlin (Perlin 2002) in 3D, plus the two summations
   the terrain needs. 3D and not 2D because the domain is a sphere:
   sampling a sphere out of a solid noise field is the only way to
   get a seam-free world without arguing with a projection.
   ══════════════════════════════════════════════════════════════ */

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (t, a, b) => a + t * (b - a);

function grad(h, x, y, z) {
  const g = h & 15;
  const u = g < 8 ? x : y;
  const v = g < 4 ? y : (g === 12 || g === 14 ? x : z);
  return ((g & 1) === 0 ? u : -u) + ((g & 2) === 0 ? v : -v);
}

export class Perlin {
  constructor(seed = 1) {
    const rnd = mulberry32(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {          // Fisher–Yates, seeded
      const j = (rnd() * (i + 1)) | 0;
      const t = p[i]; p[i] = p[j]; p[j] = t;
    }
    this.p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
  }

  noise(x, y, z) {
    const p = this.p;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    x -= fx; y -= fy; z -= fz;
    const u = fade(x), v = fade(y), w = fade(z);

    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;

    return lerp(w,
      lerp(v,
        lerp(u, grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z)),
        lerp(u, grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z))),
      lerp(v,
        lerp(u, grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1)),
        lerp(u, grad(p[AB + 1], x, y - 1, z - 1), grad(p[BB + 1], x - 1, y - 1, z - 1))));
  }

  /** Plain fractional Brownian motion. Returns roughly [-1, 1]. */
  fbm(x, y, z, oct = 5, lac = 2.02, gain = 0.5) {
    let f = 1, a = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += a * this.noise(x * f, y * f, z * f);
      norm += a;
      f *= lac; a *= gain;
    }
    return sum / norm;
  }

  /** Ridged multifractal. Returns [0, 1]; makes crests, not blobs. */
  ridged(x, y, z, oct = 5, lac = 2.07, gain = 0.5) {
    let f = 1, a = 1, sum = 0, norm = 0, prev = 1;
    for (let i = 0; i < oct; i++) {
      let n = 1 - Math.abs(this.noise(x * f, y * f, z * f));
      n *= n;
      n *= prev;                 // each octave is gated by the one above it
      prev = n;
      sum += a * n; norm += a;
      f *= lac; a *= gain;
    }
    return sum / norm;
  }
}
