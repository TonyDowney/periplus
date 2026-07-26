/* ══════════════════════════════════════════════════════════════
   The sky, and the thing the moon is a moon of.

   KEL is a banded gas giant with a ring, parked in a fixed spot in
   world space about seventy planet-radii out. It never moves, which
   means it is a landmark: if you can see KEL you are on the near
   hemisphere, and the far hemisphere — the one with no KEL in the
   sky and no sun either — is the one worth walking to.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { COMMON, SKY } from './glsl.js';
import { CFG } from './config.js';

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vDir = wp.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */`
precision highp float;
${COMMON}
${SKY}
varying vec3 vDir;

uniform vec3 uUp;
uniform vec3 uSunDir;
uniform float uTime;
uniform vec3 uCompPos;
uniform float uCompR;
uniform vec3 uCompAxis;
uniform vec2 uRing;          // inner, outer radius
uniform float uStarFade;     // 0 hides the stars entirely (used by the ending)

/* One cell of a 3D lattice sampled on the view sphere holds at most
   one star. Sampling a shell of a uniform lattice gives a uniform
   distribution on the sphere, which is why this is done in 3D — the
   obvious 2D version piles every star onto the poles. */
vec3 starLayer(vec3 rd, float density, float thresh, float size, float bright) {
  vec3 p = rd * density;
  vec3 id = floor(p);
  vec3 f = p - id - 0.5;
  vec3 r = hash33(id);
  if (r.x < thresh) return vec3(0.0);
  vec3 off = (hash33(id + 7.13) - 0.5) * 0.5;
  float d = length(f - off);
  float b = smoothstep(size, 0.0, d);
  b *= b * b;
  float tw = 0.70 + 0.30 * sin(uTime * (0.9 + r.z * 2.2) + r.y * 41.0);
  vec3 tint = mix(vec3(0.70, 0.80, 1.00), vec3(1.00, 0.85, 0.64), r.z);
  return tint * b * (0.30 + 0.70 * r.y) * bright * tw;
}

void main() {
  vec3 rd = normalize(vDir);
  vec3 col = skyBase(rd, uUp, uSunDir);
  float night = nightAmount(uUp, uSunDir);

  /* ── stars, and the galaxy they sit in ────────────────────── */
  // Stars come out at night, and also as soon as there is not enough
  // air left to wash them out — which is what makes the orbital view
  // read as space rather than as a very high afternoon.
  float vis = max(night, 1.0 - uAir) * uStarFade;
  if (vis > 0.002) {
    vec3 gal = normalize(vec3(0.44, 0.33, -0.83));
    float gb = abs(dot(rd, gal));
    float band = exp(-gb * gb * 16.0);
    float dust = fbm3(rd * 7.0 + 4.0, 4);

    vec3 stars = vec3(0.0);
    stars += starLayer(rd,  62.0, 0.965, 0.34, 1.00);
    stars += starLayer(rd, 128.0, 0.955, 0.30, 0.42);
    stars += starLayer(rd, 210.0, 0.930, 0.28, 0.16) * (0.35 + 1.4 * band);
    col += stars * vis;
    col += vec3(0.26, 0.30, 0.44) * band * (0.30 + 0.60 * dust) * 0.13 * vis;

    /* ── aurora ───────────────────────────────────────────────
       Ribbons in the band between 2° and 50° above the horizon,
       stronger the closer the walker is to a pole. Two scrolling
       noise fields: one carves the curtain, one lights it. */
    float pol = 0.45 + 0.55 * smoothstep(0.30, 0.88, abs(uUp.y));
    float h = dot(rd, uUp);
    float m = smoothstep(0.02, 0.22, h) * (1.0 - smoothstep(0.40, 0.92, h));
    float w1 = fbm3(vec3(rd.x * 2.4, rd.z * 2.4, uTime * 0.030), 4);
    float w2 = fbm3(vec3(rd.x * 5.6 + 11.0, rd.z * 5.6, uTime * 0.055), 3);
    float ribbon = smoothstep(0.46, 0.74, w1) * (0.35 + 0.75 * w2);
    vec3 auro = mix(vec3(0.16, 0.92, 0.58), vec3(0.36, 0.42, 1.00), w2);
    col += auro * ribbon * m * pol * vis * 0.42;
  }

  /* ── KEL ──────────────────────────────────────────────────── */
  vec3 oc = uCompPos - cameraPosition;
  float tca = dot(oc, rd);
  float d2 = dot(oc, oc) - tca * tca;
  float r2 = uCompR * uCompR;
  float tSphere = 1e20;

  if (tca > 0.0 && d2 < r2) {
    tSphere = tca - sqrt(r2 - d2);
    vec3 hp = cameraPosition + rd * tSphere;
    vec3 n = normalize(hp - uCompPos);
    float lat = dot(n, uCompAxis);

    // Bands. A low-frequency noise decides the belt structure, a sine
    // in latitude cuts the individual belts, and the noise warps the
    // sine so the belts wobble the way real ones do.
    float warp = fbm3(vec3(lat * 5.0, uTime * 0.003, 0.0), 4);
    float belt = sin(lat * 21.0 + warp * 5.5) * 0.5 + 0.5;
    vec3 g = mix(vec3(0.230, 0.150, 0.092), vec3(0.560, 0.470, 0.340), belt);
    g = mix(g, vec3(0.700, 0.480, 0.270), smoothstep(0.56, 0.88, warp));
    g = mix(g, vec3(0.780, 0.740, 0.640), smoothstep(0.72, 0.98, abs(lat)));

    // One storm, because a featureless giant reads as a beach ball.
    vec3 sp = normalize(vec3(0.42, -0.34, 0.84));
    float sd = dot(n, sp);
    float storm = smoothstep(0.972, 0.998, sd);
    g = mix(g, vec3(0.640, 0.230, 0.140), storm * 0.85);

    float nl = smoothstep(-0.14, 0.38, dot(n, uSunDir));
    float limb = sqrt(max(1.0 - d2 / r2, 0.0));
    g *= (0.30 + 0.70 * limb);                       // limb darkening
    // Kept under 1.0 in linear light. Brighter than this and ACES plus
    // the bloom pass turn the whole disc into a white hole and the
    // banding — the only reason to draw a gas giant — disappears.
    col = g * (0.018 + 0.88 * nl);
    col += vec3(0.42, 0.55, 0.78) * pow(1.0 - limb, 5.0) * nl * 0.34;   // haze rim
  } else {
    // Outer glow, so the disc is seated in the sky rather than pasted on.
    float ang = acos(clamp(tca / max(length(oc), 1e-4), -1.0, 1.0));
    float sub = asin(clamp(uCompR / length(oc), 0.0, 1.0));
    col += vec3(0.36, 0.42, 0.60) * exp(-(ang - sub) * 46.0) * 0.30;
  }

  /* ── the ring ─────────────────────────────────────────────── */
  float denom = dot(rd, uCompAxis);
  if (abs(denom) > 1e-5) {
    float tr = dot(uCompPos - cameraPosition, uCompAxis) / denom;
    if (tr > 0.0 && tr < tSphere) {
      vec3 rel = cameraPosition + rd * tr - uCompPos;
      float rr = length(rel);
      if (rr > uRing.x && rr < uRing.y) {
        float u = (rr - uRing.x) / (uRing.y - uRing.x);
        // Gaps, from banded noise across the radius.
        float dens = fbm3(vec3(u * 22.0, 3.7, 0.0), 4);
        dens *= smoothstep(0.0, 0.09, u) * (1.0 - smoothstep(0.80, 1.0, u));
        float a = clamp(dens * 1.9, 0.0, 1.0);
        a *= 0.18 + 0.82 * abs(denom);                  // thin when edge-on
        // The giant casts a shadow across its own ring.
        float along = dot(rel, uSunDir);
        float perp = length(rel - uSunDir * along);
        float shade = (along < 0.0 && perp < uCompR) ? 0.10 : 1.0;
        vec3 rc = mix(vec3(0.44, 0.40, 0.33), vec3(0.62, 0.60, 0.55), dens);
        col = mix(col, rc * shade, a * 0.80);
      }
    }
  }

  /* ── the sun ──────────────────────────────────────────────── */
  float sdot = dot(rd, uSunDir);
  col += vec3(1.00, 0.96, 0.88) * smoothstep(0.99972, 0.99981, sdot) * 12.0;
  col += vec3(1.00, 0.74, 0.44) * pow(max(sdot, 0.0), 800.0) * 2.4;

  gl_FragColor = vec4(col, 1.0);
}
`;

export function makeSky(survey) {
  const sunDir = new THREE.Vector3(...CFG.sunDir).normalize();

  // Roughly opposite the sun, tipped off-axis, so from the night side
  // KEL hangs gibbous rather than dead flat-full.
  const compDir = sunDir.clone().multiplyScalar(-1)
    .add(new THREE.Vector3(0.46, 0.30, -0.16)).normalize();

  // Shared by reference with every other material, so one write per
  // frame in main.js updates the ground, the sea, the props and the sky
  // together and they can never disagree about where the sun is.
  const uniforms = {
    uUp: survey.uniforms.uUp,
    uSunDir: survey.uniforms.uSunDir,
    uTime: survey.uniforms.uTime,
    uAir: survey.uniforms.uAir,
    uCompPos: { value: compDir.clone().multiplyScalar(9200) },
    uCompR: { value: 1150 },
    uCompAxis: { value: new THREE.Vector3(0.16, 0.94, 0.30).normalize() },
    uRing: { value: new THREE.Vector2(1560, 2380) },
    uStarFade: { value: 1 },
  };

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(900, 48, 32),
    new THREE.ShaderMaterial({
      uniforms, vertexShader: VERT, fragmentShader: FRAG,
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    })
  );
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.userData.uniforms = uniforms;
  return mesh;
}
