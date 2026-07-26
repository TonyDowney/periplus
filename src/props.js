/* ══════════════════════════════════════════════════════════════
   Everything standing on the ground.

   Five instanced meshes, five draw calls, about twenty thousand
   objects. None of them are ever added or removed at runtime: each
   instance carries the chart coordinate of the ground it stands on
   as a vertex attribute, reads the survey texture, and scales
   itself from zero. The world does not spawn in — it was always
   there at scale zero, waiting to be looked at.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CFG, BIOME } from './config.js';
import { COMMON, SKY, REVEAL, SURVEY_UNIFORMS } from './glsl.js';
import { mulberry32 } from './noise.js';
import { dirToUV } from './field.js';

/* ── shared material patch ──────────────────────────────────── */

function patchProp(mat, survey, { sway = 0.0, height = 3.0, glow = null, cull = 135 } = {}) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, survey.uniforms);
    sh.uniforms.uSway = { value: sway };
    sh.uniforms.uCull = { value: cull };
    sh.uniforms.uEmit = { value: glow ? new THREE.Color(glow) : new THREE.Color(0, 0, 0) };

    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        ${COMMON}
        attribute vec2 aUV;
        attribute float aSeed;
        uniform sampler2D uDiscovery;
        uniform float uTime;
        uniform float uSway;
        uniform float uCull;
        varying vec3 vWPos;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 iOrigin = (modelMatrix * instanceMatrix[3]).xyz;

        // The survey decides whether this thing exists yet. Props use a
        // slightly earlier threshold than the ground does, so growth
        // leads the frontier instead of trailing it.
        float raw = texture2D(uDiscovery, aUV).r;
        float rev = smoothstep(0.26, 0.54, raw);

        // Overshoot on the way in: a plant that springs past its size and
        // settles reads as alive, a plant that lerps reads as a fade.
        float s = rev * (1.0 + 0.22 * sin(rev * 3.14159265));

        float d = distance(iOrigin, cameraPosition);
        s *= 1.0 - smoothstep(uCull * 0.80, uCull, d);

        // And shrink away anything pressed right against the lens. The
        // camera trails the walker by seven metres, so this only ever
        // catches things that are already behind them and filling the
        // frame with one flat leaf.
        s *= smoothstep(0.9, 2.9, d);

        transformed *= s;

        if (uSway > 0.0) {
          float ph = aSeed * 43.0;
          float w = sin(uTime * 1.6 + ph) * 0.62 + sin(uTime * 2.7 + ph * 1.7) * 0.28;
          float bend = pow(clamp(position.y / ${height.toFixed(2)}, 0.0, 1.0), 1.8);
          transformed.x += w * bend * uSway * ${height.toFixed(2)};
          transformed.z += w * bend * uSway * ${height.toFixed(2)} * 0.55;
        }

        vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      `);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        ${COMMON}${SKY}
        ${SURVEY_UNIFORMS}
        uniform vec3 uEmit;
        varying vec3 vWPos;
      `)
      .replace('#include <opaque_fragment>', `
        vec3 col = outgoingLight;
        float night = nightAmount(uUp, uSunDir);
        col += uEmit * (0.22 + night * 0.85);

        vec3 vray = vWPos - cameraPosition;
        float fogAmt = 1.0 - exp(-length(vray) * uFog);
        col = mix(col, skyBase(normalize(vray), uUp, uSunDir), fogAmt);

        gl_FragColor = vec4(col, diffuseColor.a);
      `);
  };
  // The bend height is baked into the shader source as a literal, so it
  // has to be part of the cache key — otherwise conifers, broadleaves
  // and grass all share one compiled program and inherit whichever
  // height happened to compile first.
  mat.customProgramCacheKey = () => `periplus-prop-${sway}-${height}-${glow ? 'g' : 'n'}`;
  return mat;
}

/* ── geometry ───────────────────────────────────────────────────
   Deliberately cheap. A conifer is thirty-one triangles because
   there are two thousand of them and they are mostly seen as
   silhouettes against a bright horizon.
   ─────────────────────────────────────────────────────────────── */

/**
 * Paint a solid colour onto a part and normalise it for merging.
 * Cylinders and cones come out of three indexed, icosahedra come out
 * non-indexed, and mergeGeometries will not mix the two — so every
 * part is flattened here rather than at each call site.
 */
function tinted(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed();
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
const at = (g, y) => (g.translate(0, y, 0), g);

// Open-ended everywhere: trunk bottoms are underground and cone bases
// are inside the tier below them, so the caps are pure vertex cost.
function coniferGeo() {
  const trunk = tinted(at(new THREE.CylinderGeometry(0.08, 0.15, 1.2, 5, 1, true), 0.6), 0x4a3524);
  const tiers = [[1.00, 1.9, 1.45], [0.76, 1.6, 2.30], [0.48, 1.3, 3.05]].map(
    ([r, h, y], i) => tinted(at(new THREE.ConeGeometry(r, h, 7, 1, true), y), [0x24401f, 0x2b4a23, 0x335229][i])
  );
  return mergeGeometries([trunk, ...tiers]);
}

function broadleafGeo(rnd) {
  const trunk = tinted(at(new THREE.CylinderGeometry(0.09, 0.19, 1.6, 5, 1, true), 0.8), 0x50412b);
  const blobs = [[0, 2.25, 0, 1.05], [0.55, 1.95, 0.30, 0.72], [-0.45, 2.05, -0.40, 0.66]].map(
    ([x, y, z, r], i) => {
      const g = new THREE.IcosahedronGeometry(r, 0);
      const p = g.attributes.position;
      // Gentle: enough to stop three identical spheres reading as three
      // identical spheres, not enough to turn a canopy into broken glass.
      for (let k = 0; k < p.count; k++) {
        const s = 0.90 + rnd() * 0.20;
        p.setXYZ(k, p.getX(k) * s, p.getY(k) * s * 0.84, p.getZ(k) * s);
      }
      g.computeVertexNormals();
      g.translate(x, y, z);
      return tinted(g, [0x3d5a24, 0x466428, 0x35521f][i]);
    }
  );
  return mergeGeometries([trunk, ...blobs]);
}

function rockGeo(rnd) {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  const sx = 0.8 + rnd() * 0.7, sy = 0.45 + rnd() * 0.45, sz = 0.8 + rnd() * 0.7;
  for (let k = 0; k < p.count; k++) {
    const j = 0.72 + rnd() * 0.5;
    p.setXYZ(k, p.getX(k) * sx * j, p.getY(k) * sy * j, p.getZ(k) * sz * j);
  }
  g.computeVertexNormals();
  g.translate(0, 0.28, 0);
  return tinted(g, 0x6b6459);
}

function crystalGeo() {
  const shaft = tinted(at(new THREE.CylinderGeometry(0.17, 0.26, 1.15, 6, 1, true), 0.575), 0x2f7f96);
  const tip = tinted(at(new THREE.ConeGeometry(0.17, 0.55, 6, 1, true), 1.42), 0x63d8ea);
  return mergeGeometries([shaft, tip]);
}

/** Three tapered blades, one triangle each. Nine thousand of these. */
function grassGeo() {
  const pos = [], col = [], nrm = [];
  const c = new THREE.Color(0x5c7a33);
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + 0.4;
    const dx = Math.cos(a), dz = Math.sin(a);
    const w = 0.042, h = 0.26 + (b % 3) * 0.045;
    pos.push(-dz * w, 0, dx * w, dz * w, 0, -dx * w, dx * 0.13, h, dz * 0.13);
    for (let i = 0; i < 3; i++) { col.push(c.r, c.g, c.b); nrm.push(0, 1, 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/* ── scatter ────────────────────────────────────────────────────
   Candidates come off a Fibonacci spiral rather than a uniform
   random draw: a spiral has no clumps and no bald patches, so the
   jitter and the biome test are the only things deciding density.
   ─────────────────────────────────────────────────────────────── */

export function scatterProps(field, survey, quality) {
  const rnd = mulberry32(0xC0FFEE);
  const scale = CFG.propScale[quality];
  const N = Math.round(120000 * scale);

  const buckets = {
    conifer: [], broadleaf: [], rock: [], crystal: [], grass: [],
  };
  // Tuned by standing in it. Denser than this and the third-person
  // camera spends the whole game inside a canopy, which is fatal for a
  // game about looking at the middle distance.
  const caps = {
    conifer: 2000 * scale, broadleaf: 1100 * scale, rock: 2600 * scale,
    crystal: 620 * scale, grass: 16000 * scale,
  };

  /*
   * Visit the spiral in a shuffled order.
   *
   * This is not a nicety. The Fibonacci spiral runs pole to pole, so
   * walking it in index order fills every bucket to its cap out of the
   * first band of latitude it crosses and then rejects the entire rest
   * of the moon. The first build put all ten thousand objects in the
   * northern hemisphere and left the landing site bare.
   */
  const order = new Uint32Array(N);
  for (let i = 0; i < N; i++) order[i] = i;
  for (let i = N - 1; i > 0; i--) {
    const j = (rnd() * (i + 1)) | 0;
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }

  const ga = Math.PI * (3 - Math.sqrt(5));
  const uv = [0, 0];
  const dir = new THREE.Vector3();
  const tA = new THREE.Vector3(), tB = new THREE.Vector3();

  for (const i of order) {
    // Fibonacci point, then pushed off it by up to half a spacing.
    const y = 1 - (2 * i + 1) / N;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = ga * i;
    dir.set(Math.cos(th) * rad, y, Math.sin(th) * rad);
    dir.x += (rnd() - 0.5) * 0.010; dir.y += (rnd() - 0.5) * 0.010; dir.z += (rnd() - 0.5) * 0.010;
    dir.normalize();

    const e = field.elevation(dir.x, dir.y, dir.z);
    if (e < 0.035) continue;                       // nothing grows below the tide line
    const disp = field.displace(e);

    // Steepness, from two neighbouring samples rather than a full
    // normal — this loop runs a hundred thousand times.
    tA.set(-dir.z, 0, dir.x); if (tA.lengthSq() < 1e-6) tA.set(1, 0, 0);
    tA.normalize(); tB.crossVectors(dir, tA);
    const eps = 0.0016, arc = eps * CFG.R;
    const hA = field.radiusAt(dir.x + tA.x * eps, dir.y + tA.y * eps, dir.z + tA.z * eps);
    const hB = field.radiusAt(dir.x + tB.x * eps, dir.y + tB.y * eps, dir.z + tB.z * eps);
    const r0 = CFG.R + disp;
    const slope = Math.hypot((hA - r0) / arc, (hB - r0) / arc);

    const moist = field.moisture(dir.x, dir.y, dir.z);
    const temp = field.temperature(dir.x, dir.y, dir.z, disp);
    const alt = disp / CFG.landAmp;

    let kind = null;
    if (slope > 1.35) {
      if (rnd() < 0.30) kind = 'rock';
    } else if (temp < 0.22) {
      // Cold country: bare, with crystal growth in the high hollows.
      if (alt > 0.30 && rnd() < 0.12) kind = 'crystal';
      else if (rnd() < 0.18) kind = 'rock';
      else if (temp > 0.14 && rnd() < 0.16) kind = 'conifer';
    } else if (alt > 0.52) {
      if (rnd() < 0.34) kind = 'rock';
      else if (rnd() < 0.10) kind = 'crystal';
    } else if (moist > 0.56) {
      const d = 0.78 - slope * 0.30;
      if (rnd() < d) kind = temp < 0.52 ? 'conifer' : (rnd() < 0.62 ? 'broadleaf' : 'conifer');
      else if (rnd() < 0.30) kind = 'grass';
    } else if (moist > 0.27) {
      if (rnd() < 0.10) kind = temp < 0.45 ? 'conifer' : 'broadleaf';
      else if (rnd() < 0.55) kind = 'grass';
      else if (rnd() < 0.10) kind = 'rock';
    } else {
      if (rnd() < 0.10) kind = 'rock';
      else if (rnd() < 0.10) kind = 'grass';
    }
    if (!kind || buckets[kind].length >= caps[kind]) continue;

    // Only accepted candidates pay for a real surface normal — it costs
    // five more field evaluations, and most candidates are rejected.
    field.normalAt([dir.x, dir.y, dir.z], tmpN);
    buckets[kind].push({
      dir: dir.clone(), r: r0, slope,
      nx: tmpN[0], ny: tmpN[1], nz: tmpN[2],
      seed: rnd(), yaw: rnd() * Math.PI * 2, size: 0.70 + rnd() * 0.48,
      alt, temp, moist,
    });
  }

  const group = new THREE.Group();
  const meshes = [];

  const build = (name, geo, mat, opts) => {
    const list = buckets[name];
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const aUVs = new Float32Array(list.length * 2);
    const aSeeds = new Float32Array(list.length);
    const obj = new THREE.Object3D();
    const up = new THREE.Vector3();
    const qUp = new THREE.Quaternion(), qYaw = new THREE.Quaternion();
    const Y = new THREE.Vector3(0, 1, 0);

    list.forEach((p, i) => {
      // Rocks lie on the ground, so they take the surface normal.
      // Trees answer to gravity, so they take the radial up with only
      // a hint of the slope in them.
      up.set(p.nx, p.ny, p.nz);
      if (opts.align < 1) up.lerp(p.dir, 1 - opts.align).normalize();
      qUp.setFromUnitVectors(Y, up);
      qYaw.setFromAxisAngle(Y, p.yaw);
      obj.position.copy(p.dir).multiplyScalar(p.r - opts.sink);
      obj.quaternion.copy(qUp).multiply(qYaw);
      obj.scale.setScalar(p.size * opts.scale);
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
      dirToUV(p.dir.x, p.dir.y, p.dir.z, uv);
      aUVs[i * 2] = uv[0]; aUVs[i * 2 + 1] = uv[1];
      aSeeds[i] = p.seed;
    });

    mesh.geometry.setAttribute('aUV', new THREE.InstancedBufferAttribute(aUVs, 2));
    mesh.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeeds, 1));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.castShadow = opts.shadow !== false;
    mesh.receiveShadow = true;
    group.add(mesh);
    meshes.push(mesh);
  };

  const std = (o) => new THREE.MeshStandardMaterial(Object.assign({
    vertexColors: true, roughness: 0.92, metalness: 0.0,
  }, o));

  build('conifer', coniferGeo(),
    patchProp(std({}), survey, { sway: 0.012, height: 3.7 }),
    { align: 0.22, sink: 0.25, scale: 1.0 });

  build('broadleaf', broadleafGeo(mulberry32(7)),
    patchProp(std({}), survey, { sway: 0.020, height: 3.0 }),
    { align: 0.22, sink: 0.25, scale: 1.0 });

  build('rock', rockGeo(mulberry32(19)),
    patchProp(std({ roughness: 0.98 }), survey, { sway: 0 }),
    { align: 1.0, sink: 0.30, scale: 1.15 });

  build('crystal', crystalGeo(),
    patchProp(std({ roughness: 0.22, metalness: 0.15 }), survey,
      { sway: 0, glow: 0x1f93a8 }),
    { align: 0.75, sink: 0.20, scale: 1.35 });

  build('grass', grassGeo(),
    patchProp(std({ side: THREE.DoubleSide, roughness: 1.0 }), survey,
      { sway: 0.055, height: 0.5 }),
    { align: 0.6, sink: 0.03, scale: 1.0, shadow: false });

  const counts = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length]));
  return { group, meshes, counts };
}

const tmpN = [0, 1, 0];
