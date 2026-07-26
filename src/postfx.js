/* ══════════════════════════════════════════════════════════════
   Post chain: render → bloom → tonemap → grade.

   Note the order. Three switches material tone mapping off when it
   renders into a render target, so RenderPass hands the bloom pass
   real linear HDR — the sun disc arrives at 12.0, not clipped at 1.
   OutputPass then does ACES and sRGB, and the grade runs last, in
   display space, where a vignette and a grain belong.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.34 },
    uGrain: { value: 0.038 },
    uAberration: { value: 0.0009 },
    uFade: { value: 0.0 },        // 1 = black, for the opening and the ending
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */`
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uGrain, uAberration, uFade;
    varying vec2 vUv;

    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);

      // Lateral chromatic aberration: the channels are sampled along
      // the radius, scaled by r², the way a real lens misbehaves.
      vec2 off = c * r2 * uAberration * 6.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - off).b;

      // Vignette, cosine-fourth-ish rather than a hard radial ramp.
      float v = 1.0 - uVignette * pow(r2 * 2.0, 1.35);
      col *= clamp(v, 0.0, 1.0);

      // Grain, scaled down in the highlights where film has less of it.
      float n = fract(sin(dot(vUv * vec2(1271.3, 913.7) + uTime * 31.7, vec2(12.9898, 78.233))) * 43758.5453);
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col += (n - 0.5) * uGrain * (1.0 - lum * 0.75);

      col *= 1.0 - uFade;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export function makePost(renderer, scene, camera, quality) {
  const size = renderer.getSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();

  /*
   * No `samples` here, and it is not an oversight.
   *
   * UnrealBloomPass reads readBuffer.texture, then blends its result
   * additively back into readBuffer. On a multisampled target three
   * resolves the MSAA buffer to a texture in order to serve that read
   * and then calls invalidateFramebuffer on the multisample colour
   * attachment (WebGLTextures.js). The scene is gone by the time bloom
   * blends over it, and the frame comes back black with only the bloom
   * in it. Antialiasing is SMAA's job instead.
   */
  const target = new THREE.WebGLRenderTarget(size.x * dpr, size.y * dpr, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
  });

  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(dpr);
  composer.setSize(size.x, size.y);

  composer.addPass(new RenderPass(scene, camera));

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(size.x, size.y),
    0.62,      // strength
    0.72,      // radius
    0.82       // threshold, in linear light
  );
  composer.addPass(bloom);

  // SMAA works in linear-srgb, so it belongs before the tone map.
  if (quality > 0) composer.addPass(new SMAAPass());

  composer.addPass(new OutputPass());
  composer.addPass(new ShaderPass(GradeShader));
  const grade = composer.passes[composer.passes.length - 1];

  return {
    composer, bloom, grade,
    // EffectComposer.setSize already forwards the device-pixel size to
    // every pass; calling bloom.setSize again here with CSS pixels is
    // what halves the bloom buffers on the first window resize.
    setSize(w, h) { composer.setSize(w, h); },
  };
}
