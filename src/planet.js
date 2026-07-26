/* ══════════════════════════════════════════════════════════════
   Geometry and surfaces.

   The ground is a subdivided icosahedron, which is the only common
   sphere tessellation with no poles and no seam — both of which
   would show, because the walker can and will go stand on them.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { CFG } from './config.js';
import { COMMON, SKY, GROUND, CHART, REVEAL, SURVEY_UNIFORMS } from './glsl.js';

/* ── icosphere ──────────────────────────────────────────────────
   Recursive edge subdivision with a midpoint cache, so shared
   vertices stay shared: 164k unique points instead of 983k
   duplicates, which matters because every one of them costs a
   full evaluation of the terrain field.
   ─────────────────────────────────────────────────────────────── */
export function icosphere(level) {
  const t = (1 + Math.sqrt(5)) / 2;
  const base = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const vMax = 10 * 4 ** level + 2;
  const pos = new Float32Array(vMax * 3);
  for (let i = 0; i < 12; i++) {
    const v = base[i], l = 1 / Math.hypot(v[0], v[1], v[2]);
    pos[i * 3] = v[0] * l; pos[i * 3 + 1] = v[1] * l; pos[i * 3 + 2] = v[2] * l;
  }
  let count = 12;

  let idx = new Uint32Array([
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11,
    1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
    4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ]);

  for (let s = 0; s < level; s++) {
    const nf = idx.length / 3;
    const next = new Uint32Array(nf * 12);
    const cache = new Map();
    let w = 0;

    const mid = (a, b) => {
      // Numeric key rather than a string: `a * vMax + b` tops out around
      // 2.7e10 at level 7, comfortably inside exact integer range.
      const key = a < b ? a * vMax + b : b * vMax + a;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const m = count++;
      let x = (pos[a * 3] + pos[b * 3]) * 0.5;
      let y = (pos[a * 3 + 1] + pos[b * 3 + 1]) * 0.5;
      let z = (pos[a * 3 + 2] + pos[b * 3 + 2]) * 0.5;
      const l = 1 / Math.hypot(x, y, z);
      pos[m * 3] = x * l; pos[m * 3 + 1] = y * l; pos[m * 3 + 2] = z * l;
      cache.set(key, m);
      return m;
    };

    for (let f = 0; f < nf; f++) {
      const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next[w++] = a; next[w++] = ab; next[w++] = ca;
      next[w++] = b; next[w++] = bc; next[w++] = ab;
      next[w++] = c; next[w++] = ca; next[w++] = bc;
      next[w++] = ab; next[w++] = bc; next[w++] = ca;
    }
    idx = next;
  }
  return { dirs: pos, index: idx, count };
}

/* ── terrain ──────────────────────────────────────────────────── */

export function buildTerrainGeometry(field, level) {
  const { dirs, index, count } = icosphere(level);
  const pos = new Float32Array(count * 3);
  const ter = new Float32Array(count * 3);   // (displacement, moisture, warmth)

  for (let i = 0; i < count; i++) {
    const x = dirs[i * 3], y = dirs[i * 3 + 1], z = dirs[i * 3 + 2];
    const e = field.elevation(x, y, z);
    const disp = field.displace(e);
    const r = CFG.R + disp;
    pos[i * 3] = x * r; pos[i * 3 + 1] = y * r; pos[i * 3 + 2] = z * r;
    ter[i * 3] = disp;
    ter[i * 3 + 1] = field.moisture(x, y, z);
    ter[i * 3 + 2] = field.temperature(x, y, z, disp);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aTer', new THREE.BufferAttribute(ter, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), CFG.R + CFG.landAmp + 1);
  return g;
}

/**
 * Ground material: three's standard PBR with the art direction spliced
 * in. Going through MeshStandardMaterial rather than a bare
 * ShaderMaterial buys the whole lighting rig — shadow maps, IBL,
 * tone mapping — for the price of four string replacements.
 */
export function makeTerrainMaterial(survey) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.95, metalness: 0.0, flatShading: false,
  });

  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, survey.uniforms);

    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aTer;
        varying vec3 vTer;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        varying float vSlope;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTer = aTer;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);
        // On a sphere the local up is the position itself, so steepness
        // is just how far the surface normal has fallen away from it.
        vSlope = 1.0 - clamp(dot(normalize(objectNormal), normalize(transformed)), 0.0, 1.0);
      `);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        #define LAND_AMP ${CFG.landAmp.toFixed(1)}
        #define OCEAN_DEPTH ${CFG.oceanDepth.toFixed(1)}
        ${COMMON}${SKY}${GROUND}${CHART}${REVEAL}
        ${SURVEY_UNIFORMS}
        varying vec3 vTer;
        varying vec3 vWPos;
        varying vec3 vWNrm;
        varying float vSlope;
      `)
      .replace('#include <map_fragment>', `
        vec3 gDir = normalize(vWPos);
        vec2 gUV = equirect(gDir);
        float gRev = revealAt(uDiscovery, gDir);
        float gGrain = fbm3(vWPos * 0.42, 4) * 0.72 + fbm3(vWPos * 2.70, 2) * 0.28;
        diffuseColor.rgb = groundColor(vTer.x, vTer.y, vTer.z, vSlope, gDir, gGrain);
      `)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = mix(0.97, 0.62, smoothstep(0.30, 0.10, vTer.z));
        roughnessFactor = mix(roughnessFactor, 0.55, smoothstep(0.05, -0.4, vTer.x));
      `)
      .replace('#include <opaque_fragment>', `
        vec3 litRGB = outgoingLight;
        float night = nightAmount(uUp, uSunDir);
        float ndl = max(dot(vWNrm, uSunDir), 0.0);

        vec3 col = mix(chartColor(vTer.x, gUV, ndl, night), litRGB, gRev);

        // The frontier: a thin bright seam exactly where the survey ends.
        float edge = smoothstep(0.24, 0.50, gRev) * (1.0 - smoothstep(0.50, 0.78, gRev));
        col += vec3(0.30, 0.80, 0.92) * edge * (0.45 + night * 1.05);

        // Aerial perspective, taken from the sky in this exact direction.
        vec3 vray = vWPos - cameraPosition;
        float fogAmt = 1.0 - exp(-length(vray) * uFog);
        col = mix(col, skyBase(normalize(vray), uUp, uSunDir), fogAmt);

        gl_FragColor = vec4(col, diffuseColor.a);
      `);
  };
  mat.customProgramCacheKey = () => 'periplus-terrain';
  return mat;
}

/* ── sea ────────────────────────────────────────────────────────
   A plain sphere at sea-level radius. Depth comes from a baked
   equirectangular height texture rather than from geometry, which
   keeps the mesh at five thousand triangles and still gives a
   per-pixel-smooth shoreline for the foam to sit on.
   ─────────────────────────────────────────────────────────────── */

const SEA_VERT = /* glsl */`
${COMMON}
varying vec3 vWPos;
uniform float uTime;
void main() {
  vec3 p = position;
  vec3 d = normalize(p);
  /* A long, low swell.
     The frequency has to stay inside what the mesh can represent.
     dot(d, axis) moves by 1.0 over about 240 m of arc, so a factor of
     42 here meant a four-metre wavelength on a sphere whose triangles
     are four metres across — every vertex sampled a random phase and
     the sea came out as a field of shards. 4.2 is a ~57 m swell. */
  float sw = sin(dot(d, vec3(0.7, 0.2, 0.68)) * 4.2 + uTime * 0.55)
           + sin(dot(d, vec3(-0.3, 0.8, 0.5)) * 6.8 - uTime * 0.80);
  p += d * sw * 0.10;
  vWPos = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWPos, 1.0);
}
`;

const SEA_FRAG = /* glsl */`
precision highp float;
${COMMON}${SKY}${CHART}${REVEAL}
${SURVEY_UNIFORMS}
uniform sampler2D uHeight;
varying vec3 vWPos;

/* Surface normal from two counter-scrolling noise fields, sampled by
   central difference. Cheaper than a normal map, and it tiles onto a
   sphere without a projection to argue with. */
vec3 waterNormal(vec3 d, vec3 up) {
  float t = uTime * 0.16;
  vec3 q = d * 128.0;
  /* The sample offset has to be small against the noise it is
     differencing. At 0.55 the second octave — evaluated at q*1.60 —
     was being sampled 0.88 of a feature apart, so the gradient was
     averaging over whole ripples and the sea came out marbled rather
     than rippled. Smaller offset, proportionally larger strength. */
  float e = 0.16;
  vec3 tx = normalize(cross(up, vec3(0.0, 1.0, 0.31)));
  vec3 ty = cross(up, tx);
  #define WV(P) (fbm3((P) * 0.55 + vec3(t, 0.0, -t), 3) + fbm3((P) * 1.60 - vec3(0.0, t * 1.7, t), 2) * 0.5)
  float h0 = WV(q);
  float hx = WV(q + tx * e);
  float hy = WV(q + ty * e);
  vec3 n = normalize(up - (tx * (hx - h0) + ty * (hy - h0)) * 5.6);
  return n;
}

void main() {
  vec3 dir = normalize(vWPos);
  vec2 uv = equirect(dir);
  float depth = texture2D(uHeight, uv).r;          // 0 at the shore → 1 in the trenches
  float rev = revealAt(uDiscovery, dir);

  vec3 V = normalize(cameraPosition - vWPos);
  vec3 N = waterNormal(dir, dir);
  float facing = abs(dot(N, V));

  // Colour by depth. Shallow water keeps the sea floor's turquoise,
  // deep water swallows it.
  vec3 shallow = vec3(0.075, 0.290, 0.290);
  vec3 deep    = vec3(0.008, 0.040, 0.088);
  vec3 body = mix(shallow, deep, smoothstep(0.02, 0.42, depth));

  vec3 sky = skyBase(reflect(-V, N), uUp, uSunDir);
  float fres = 0.028 + 0.972 * pow(1.0 - facing, 5.0);
  vec3 col = mix(body, sky, clamp(fres, 0.0, 1.0) * 0.92);

  // Sun glitter.
  vec3 H = normalize(V + uSunDir);
  float spec = pow(max(dot(N, H), 0.0), 220.0);
  col += vec3(1.0, 0.92, 0.78) * spec * 3.4 * smoothstep(-0.10, 0.06, dot(uSunDir, uUp));

  /* Foam where the sea floor comes up to meet the surface.
     Two numbers here were wrong on the first pass. The band was wide
     enough (0.7 m) that a shallow inland pond was foam edge to edge,
     and the churn ran at 620 cycles per radian — a quarter-metre
     feature, well past Nyquist at any distance, which aliased into
     crawling ink blots on the water. */
  float band = 1.0 - smoothstep(0.004, 0.032, depth);
  float churn = fbm3(dir * 150.0 + vec3(uTime * 0.30), 3);
  float foam = smoothstep(0.42, 0.86, band * (0.55 + churn));
  col = mix(col, vec3(0.86, 0.93, 0.95), foam * 0.72);

  float night = nightAmount(uUp, uSunDir);
  vec3 vray = vWPos - cameraPosition;
  float fogAmt = 1.0 - exp(-length(vray) * uFog);
  col = mix(col, skyBase(normalize(vray), uUp, uSunDir), fogAmt);

  // Unsurveyed sea stays a chart: the floor's contour lines show
  // straight through it, and the water only "fills in" once walked.
  float a = mix(0.14, mix(0.62, 0.985, smoothstep(0.0, 0.25, depth)), rev);
  a = mix(a, 1.0, foam * 0.7);
  gl_FragColor = vec4(col, a);
}
`;

export function makeSea(survey, heightTex, detail = 5) {
  const { dirs, index, count } = icosphere(detail);
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count * 3; i++) pos[i] = dirs[i] * CFG.R;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), CFG.R + 1);

  const mat = new THREE.ShaderMaterial({
    uniforms: Object.assign({ uHeight: { value: heightTex } }, survey.uniforms),
    vertexShader: SEA_VERT,
    fragmentShader: SEA_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return mesh;
}
