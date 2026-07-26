/* ══════════════════════════════════════════════════════════════
   Cairns, and where to put them.

   Eight destinations chosen by search rather than by hand. Each
   site has a brief — "the highest ground", "as deep into the night
   side as land goes", "the point antipodal to landfall" — and the
   placer scores twenty thousand candidate directions against it,
   subject to a minimum separation. The result is a tour that hits
   every kind of country the moon has, on a moon nobody authored.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CFG } from './config.js';
import { FRAGMENTS } from './content.js';
import { COMMON } from './glsl.js';
import { mulberry32 } from './noise.js';

const SUN = new THREE.Vector3(...CFG.sunDir).normalize();

/* ── placement ──────────────────────────────────────────────── */

export function candidates(field, n = 20000) {
  const ga = Math.PI * (3 - Math.sqrt(5));
  const out = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * i + 1) / n;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = ga * i;
    const d = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    const e = field.elevation(d.x, d.y, d.z);
    if (e < 0.06) continue;                       // cairns stand on dry land
    const disp = field.displace(e);

    // Steepness, from two neighbouring samples. A cairn is a stack of
    // loose stones; it does not belong on a 40° face.
    const tx = Math.hypot(d.x, d.z) > 1e-6
      ? [-d.z, 0, d.x] : [1, 0, 0];
    const tl = Math.hypot(tx[0], tx[1], tx[2]);
    tx[0] /= tl; tx[1] /= tl; tx[2] /= tl;
    const ty = [d.y * tx[2] - d.z * tx[1], d.z * tx[0] - d.x * tx[2], d.x * tx[1] - d.y * tx[0]];
    const eps = 0.0016, arc = eps * CFG.R, r0 = CFG.R + disp;
    const ha = field.radiusAt(d.x + tx[0] * eps, d.y + tx[1] * eps, d.z + tx[2] * eps);
    const hb = field.radiusAt(d.x + ty[0] * eps, d.y + ty[1] * eps, d.z + ty[2] * eps);
    const slope = Math.hypot((ha - r0) / arc, (hb - r0) / arc);

    // Coastal-ness: four probes at ~12 m out, counting how many find
    // water. Elevation alone cannot tell a beach from a high plateau
    // that merely happens to be low.
    let coast = 0;
    const ce = 12 / CFG.R;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      const ox = tx[0] * Math.cos(a) + ty[0] * Math.sin(a);
      const oy = tx[1] * Math.cos(a) + ty[1] * Math.sin(a);
      const oz = tx[2] * Math.cos(a) + ty[2] * Math.sin(a);
      if (field.elevation(d.x + ox * ce, d.y + oy * ce, d.z + oz * ce) < 0) coast++;
    }

    out.push({
      dir: d, e, disp, slope, coast: coast / 4,
      alt: disp / CFG.landAmp,
      sun: d.dot(SUN),
      temp: field.temperature(d.x, d.y, d.z, disp),
      moist: field.moisture(d.x, d.y, d.z),
      lat: Math.abs(d.y),
    });
  }
  return out;
}

/** Where the walker sets down: low, flat, coastal, and in the morning. */
export function findSpawn(field, pool) {
  let best = null, bestS = -1e9;
  for (const c of pool) {
    if (c.alt > 0.10 || c.alt < 0.004) continue;             // just above the tide
    let s = 0;
    s -= Math.abs(c.sun - 0.42) * 6.0;                       // low morning sun
    s -= Math.abs(c.alt - 0.03) * 22.0;
    // Right on the meadow/forest line, so the first thing the survey
    // does in front of the player is grow a treeline.
    s -= Math.abs(c.moist - 0.56) * 5.0;
    s -= Math.abs(c.lat - 0.25) * 2.0;
    s -= Math.max(0, c.slope - 0.35) * 8.0;
    s += c.coast * 2.2;                                      // set down within sight of the sea
    if (s > bestS) { bestS = s; best = c; }
  }
  return best;
}

/**
 * One scoring function per site brief. Higher is better; the placer
 * adds a separation penalty on top so the eight never bunch up.
 */
function briefs(spawn) {
  const anti = spawn.dir.clone().multiplyScalar(-1);
  return [
    // I — Landfall. Far enough to be a walk, near enough to be the first
    // thing you do. 0.72 rad is about two minutes at a walking pace.
    (c) => {
      const d = angle(c.dir, spawn.dir);
      return -Math.abs(d - 0.72) * 30 + (1 - Math.abs(c.alt - 0.06) * 8);
    },
    // II — The low meadow. Open and gentle: moisture aimed at the middle
    // of the meadow band, not at its maximum, which is closed forest.
    (c) => -Math.abs(c.moist - 0.40) * 16 + (c.alt < 0.20 ? 3 : -6)
      + Math.max(0, c.sun) * 3 - c.lat * 2,
    // III — The shelf. On a real shoreline: probes find water on at
    // least two sides, and the ground is barely above it.
    (c) => c.coast * 22 - Math.abs(c.disp - 2.0) * 2.2 + Math.max(0, c.sun) * 1.5,
    // IV — The terminator. The band where the sun sits on the horizon.
    (c) => -Math.abs(c.sun) * 40 + (1 - c.lat) * 2 + (c.alt > 0.05 ? 1 : 0),
    // V — Nightside basin. As far into the dark as land goes, and low.
    (c) => -c.sun * 9 - c.alt * 5 - c.lat * 1.5,
    // VI — The high ridge. Simply the highest ground on the moon.
    (c) => c.alt * 22 - c.lat * 1.0,
    // VII — The ice. Polar, cold, and reachable.
    (c) => c.lat * 12 - c.temp * 9 - Math.abs(c.alt - 0.10) * 5,
    // VIII — The antipode of landfall. The long way round, whichever way you go.
    (c) => -angle(c.dir, anti) * 26 + Math.min(c.alt, 0.3) * 3,
  ];
}

const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.dot(b))));

export function placeCairns(field, pool, spawn) {
  const fns = briefs(spawn);
  const chosen = [];
  const minSep = 0.72;                             // radians ≈ 112 m of ground

  fns.forEach((score, i) => {
    let best = null, bestS = -1e9;
    for (const c of pool) {
      let s = score(c);
      // Clear of the tide, and standable. Applied to every brief, so an
      // individual brief never has to remember to ask.
      if (c.disp < 1.4) s -= (1.4 - c.disp) * 26;
      s -= Math.max(0, c.slope - 0.40) * 14;
      for (const p of chosen) {
        const a = angle(c.dir, p.dir);
        if (a < minSep) s -= (minSep - a) * 45;     // soft, so a brief can win anyway
      }
      if (s > bestS) { bestS = s; best = c; }
    }
    chosen.push({ ...best, index: i, ...FRAGMENTS[i], found: false });
  });

  return chosen;
}

/* ── the object ─────────────────────────────────────────────── */

const BEAM_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vWPos;
varying vec3 vNrm;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vNrm = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BEAM_FRAG = /* glsl */`
precision highp float;
${COMMON}
varying vec2 vUv;
varying vec3 vWPos;
varying vec3 vNrm;
uniform float uTime;
uniform float uLit;
uniform vec3 uCold;
uniform vec3 uWarm;

void main() {
  // Fade out with height, and harder at the very bottom so the beam
  // appears to rise out of the stones rather than pass through them.
  float up = vUv.y;
  float a = pow(1.0 - up, 2.2) * smoothstep(0.0, 0.05, up);

  // A slow travelling pulse, so an unlit marker still reads as active.
  a *= 0.62 + 0.38 * sin(up * 13.0 - uTime * (1.1 + uLit * 1.8));

  // Brightness tracks how much of the cylinder the view ray crosses,
  // which peaks dead centre and falls to nothing at the silhouette.
  // Taken from the normal rather than from uv.x, which would put a
  // dark seam down the beam where the texture coordinate wraps.
  vec3 toCam = cameraPosition - vWPos;
  float thickness = abs(dot(normalize(vNrm), normalize(toCam)));
  a *= 0.16 + 0.84 * thickness;

  // A beam is a thing you navigate by from a distance. Standing at the
  // foot of one, it is a solid column through the middle of the frame
  // and you no longer need it — you have arrived. So it fades out at
  // both ends: nothing up close, a hint from orbit, full strength over
  // the range where it is actually doing its job.
  float dCam = length(toCam);
  a *= smoothstep(3.0, 17.0, dCam);
  a *= mix(1.0, 0.22, smoothstep(160.0, 330.0, dCam));

  vec3 col = mix(uCold, uWarm, uLit);
  a *= mix(0.11, 0.26, uLit);
  gl_FragColor = vec4(col * (1.0 + uLit * 0.45), a);
}
`;

function stoneStack(rnd) {
  const parts = [];
  let y = 0;
  const n = 6;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const r = 0.62 * (1 - t * 0.62);
    const h = 0.20 + (1 - t) * 0.16;
    const g = new THREE.IcosahedronGeometry(r, 0);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const j = 0.85 + rnd() * 0.3;
      p.setXYZ(k, p.getX(k) * j, p.getY(k) * (h / r) * j, p.getZ(k) * j);
    }
    g.computeVertexNormals();
    g.translate((rnd() - 0.5) * 0.10, y + h * 0.5, (rnd() - 0.5) * 0.10);
    y += h * 0.92;
    parts.push(g);
  }
  parts.forEach((g) => g.deleteAttribute('uv'));
  return { geo: mergeGeometries(parts), height: y };
}

export function buildCairns(field, list, scene) {
  const rnd = mulberry32(0x1CE);
  const { geo, height } = stoneStack(rnd);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8e8577, roughness: 0.95 });

  const beamGeo = new THREE.CylinderGeometry(0.20, 0.42, 46, 10, 1, true);
  beamGeo.translate(0, 23, 0);

  const ringGeo = new THREE.TorusGeometry(0.72, 0.045, 6, 26);

  const nrm = [0, 0, 0];
  const Y = new THREE.Vector3(0, 1, 0);
  const group = new THREE.Group();
  group.frustumCulled = false;

  list.forEach((c) => {
    const r = CFG.R + c.disp;
    field.normalAt([c.dir.x, c.dir.y, c.dir.z], nrm);
    const up = new THREE.Vector3(...nrm).lerp(c.dir, 0.55).normalize();

    const node = new THREE.Group();
    node.position.copy(c.dir).multiplyScalar(r - 0.22);
    node.quaternion.setFromUnitVectors(Y, up);

    const stones = new THREE.Mesh(geo, stoneMat);
    stones.castShadow = true; stones.receiveShadow = true;
    node.add(stones);

    const beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uLit: { value: 0 },
        uCold: { value: new THREE.Color(0x76d9ee) },
        uWarm: { value: new THREE.Color(0xffb955) },
      },
      vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.frustumCulled = false;
    node.add(beam);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9fe8f6, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = height + 0.85;
    ring.rotation.x = Math.PI / 2;
    node.add(ring);

    group.add(node);
    c.node = node; c.beamMat = beamMat; c.ring = ring; c.ringMat = ringMat;
    c.worldPos = node.position.clone();
    c.height = height;
  });

  scene.add(group);
  return group;
}
