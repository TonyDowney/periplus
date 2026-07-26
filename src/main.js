/* ══════════════════════════════════════════════════════════════
   PERIPLUS — a survey of one small world.

   Boot, loop, and the glue between the systems. The load runs as a
   sequence of awaited steps with two animation frames between each
   so the progress bar is telling the truth rather than jumping from
   0 to 100 after a one-second freeze.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { CFG } from './config.js';
import { Field } from './field.js';
import { Survey } from './survey.js';
import { buildTerrainGeometry, makeTerrainMaterial, makeSea } from './planet.js';
import { makeSky } from './sky.js';
import { scatterProps } from './props.js';
import { findSpawn, placeCairns, buildCairns, candidates } from './cairns.js';
import { Player } from './player.js';
import { Audio } from './audio.js';
import { makePost } from './postfx.js';
import { UI, bearing, bearingTo } from './ui.js';
import { MILESTONES, ENDING } from './content.js';

const ui = new UI();
const audio = new Audio();

const S = {
  phase: 'load',            // load | title | play | log | journal | end
  quality: 1,
  time: 0,
  elapsed: 0,
  camBlend: 1,              // 1 = orbit, 0 = over the walker's shoulder
  camBlendTarget: 1,
  milestone: 0,
  locked: false,
};

const input = { f: 0, b: 0, l: 0, r: 0, run: 0, jump: false };

let renderer, scene, camera, post, sky, skyU;
let field, survey, player, cairns, terrain, sea, props;
let sun, sunTarget, hemi, fill, cairnLights;
const SUNDIR = new THREE.Vector3(...CFG.sunDir).normalize();

/* ══ boot ═══════════════════════════════════════════════════ */

const tick2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
async function step(pct, name, fn) {
  ui.loading(pct, name);
  await tick2();
  const t0 = performance.now();
  const out = fn();
  console.info(`[periplus] ${name} — ${(performance.now() - t0).toFixed(0)}ms`);
  return out;
}

async function boot() {
  S.quality = readQuality();

  await step(0.04, 'Waking the instrument', () => {
    const canvas = document.getElementById('gl');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, S.quality === 2 ? 2 : 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = S.quality > 0;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.25, 2600);

    // A constant light count, forever. Adding or removing a light makes
    // three recompile every material in the scene, which on a shader set
    // this size is a visible half-second stall.
    sun = new THREE.DirectionalLight(CFG.sunColor, CFG.sunIntensity);
    sun.castShadow = S.quality > 0;
    const sm = [1024, 2048, 2048][S.quality];
    sun.shadow.mapSize.set(sm, sm);
    Object.assign(sun.shadow.camera, { near: 1, far: 300, left: -34, right: 34, top: 34, bottom: -34 });
    // Neither LightShadow nor DirectionalLightShadow recomputes the
    // projection when the frustum bounds change, so without this the
    // shadow camera silently keeps its default ±5 box and only the
    // ground directly under the walker ever receives a shadow.
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.10;
    sunTarget = new THREE.Object3D();
    scene.add(sun, sunTarget);
    sun.target = sunTarget;

    fill = new THREE.DirectionalLight(CFG.moonColor, CFG.moonIntensity);
    fill.position.copy(SUNDIR).multiplyScalar(-1).add(new THREE.Vector3(0.4, 0.3, -0.2)).normalize().multiplyScalar(400);
    scene.add(fill);

    hemi = new THREE.HemisphereLight(0x86b0d4, 0x2b2419, 0.55);
    scene.add(hemi);

    cairnLights = [0, 1].map(() => {
      const l = new THREE.PointLight(0xffb45c, 0, 44, 1.8);
      scene.add(l);
      return l;
    });
  });

  field = await step(0.12, 'Sampling the elevation field', () => new Field(CFG.seed));
  survey = await step(0.20, 'Drawing the base relief', () => {
    const s = new Survey(field);
    s.bakeRelief();
    return s;
  });

  await step(0.24, 'Hanging the sky', () => {
    sky = makeSky(survey);
    skyU = sky.userData.uniforms;
    scene.add(sky);
  });

  await step(0.30, 'Triangulating the sphere', () => {
    const geo = buildTerrainGeometry(field, CFG.detail[S.quality]);
    terrain = new THREE.Mesh(geo, makeTerrainMaterial(survey));
    terrain.receiveShadow = true;
    terrain.castShadow = false;        // 328k triangles is not worth a second pass
    terrain.frustumCulled = false;
    scene.add(terrain);
  });

  await step(0.52, 'Flooding the basins', () => {
    sea = makeSea(survey, survey.heightTex, Math.min(5, CFG.detail[S.quality]));
    scene.add(sea);
  });

  const pool = await step(0.60, 'Choosing a landing site', () => candidates(field));
  const spawn = findSpawn(field, pool) || pool[0];

  await step(0.66, 'Seeding the ground', () => {
    props = scatterProps(field, survey, S.quality);
    scene.add(props.group);
    console.info('[periplus] props', props.counts);
  });

  await step(0.86, 'Stacking the cairns', () => {
    cairns = placeCairns(field, pool, spawn);
    buildCairns(field, cairns, scene);
  });

  await step(0.92, 'Calibrating', () => {
    player = new Player(field, spawn.dir);
    scene.add(player.group);
    post = makePost(renderer, scene, camera, S.quality);
    // Paint the landing site before the first frame, so the walker is
    // never standing in the middle of their own blank chart.
    survey.paint(player.dir, CFG.revealRadius * 1.15);
    survey.flush();
  });

  await step(0.97, 'Compiling shaders', () => {
    orbitCamera(0);
    renderer.compile(scene, camera);
  });

  /* ── console handles ──────────────────────────────────────
     Tuning a shader by reloading is a bad way to spend an evening.
     PX.teleport(lat, lon) is the useful one: most of what is worth
     looking at is on the night side, four hundred metres away.     */
  window.PX = {
    THREE, renderer, scene, camera, post, sky, field, survey, player,
    cairns, props, S, CFG, sun, hemi, ui, audio,

    begin: () => ui.el.begin.click(),
    bearing, bearingTo,

    teleport(latDeg, lonDeg) {
      const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180;
      player.dir.set(Math.cos(lo) * Math.cos(la), Math.sin(la), Math.sin(lo) * Math.cos(la)).normalize();
      player.radius = field.radiusAt(player.dir.x, player.dir.y, player.dir.z);
      player.vertVel = 0;
      player.fwd.set(0, 0, 0); player.reframe();
      player.bodyFwd.copy(player.fwd);
      player._first = true;                       // let the camera snap, not sweep
      survey.paint(player.dir, CFG.revealRadius);
      survey.flush();
      return player.latLon;
    },

    /** Jump to cairn n (1-8) without lighting it. */
    goTo(n) {
      const c = cairns[Math.max(0, Math.min(cairns.length - 1, n - 1))];
      const lat = Math.asin(c.dir.y) * 180 / Math.PI;
      const lon = Math.atan2(c.dir.z, c.dir.x) * 180 / Math.PI;
      return { site: c.site, ...this.teleport(lat, lon) };
    },
  };

  // No pointer lock and no WASD on a phone. Better to say so on the
  // title card than to let someone load a megabyte and then discover it.
  if (matchMedia('(pointer: coarse)').matches) {
    const n = document.getElementById('touch-note');
    if (n) n.hidden = false;
  }

  // Capture hooks, so a screenshot run does not need a human to click.
  const q = new URLSearchParams(location.search);
  if (q.has('skip')) setTimeout(() => window.PX.begin(), 60);
  if (q.has('at')) {
    const [a, b] = q.get('at').split(',').map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) window.PX.teleport(a, b);
  }
  if (q.has('nohud')) document.getElementById('hud').style.display = 'none';

  ui.loading(1, 'Ready');
  await tick2();
  ui.loadingDone();
  S.phase = 'title';
  ui.showTitle();
  ui.buildJournal(cairns);
  requestAnimationFrame(loop);
}

function readQuality() {
  const saved = +(localStorage.getItem('periplus.q') ?? NaN);
  if (Number.isFinite(saved)) return saved;
  const cores = navigator.hardwareConcurrency || 4;
  return cores >= 8 ? 2 : cores >= 4 ? 1 : 0;
}

/* ══ camera ═════════════════════════════════════════════════ */

const orbitPos = new THREE.Vector3();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();

/** The title shot: a slow circle high above the landing site. */
function orbitCamera(t) {
  const d = player ? player.dir : new THREE.Vector3(0, 1, 0);
  // Tilt off the spawn direction, then precess around it.
  const ref = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  tmpA.crossVectors(ref, d).normalize();
  orbitPos.copy(d).applyAxisAngle(tmpA, 0.60).applyAxisAngle(d, t * 0.055);
  orbitPos.multiplyScalar(CFG.R * 2.55);
}

function applyCamera(dt) {
  orbitCamera(S.time);
  const k = S.camBlend;
  if (k > 0.999) {
    camera.position.copy(orbitPos);
    camera.up.copy(player ? player.up : new THREE.Vector3(0, 1, 0));
    camera.lookAt(0, 0, 0);
  } else if (k < 0.001) {
    camera.position.copy(player.camPos);
    camera.up.copy(player.up);
    camera.lookAt(player.camLook);
  } else {
    const e = k * k * (3 - 2 * k);
    camera.position.copy(player.camPos).lerp(orbitPos, e);
    camera.up.copy(player.up);
    tmpB.copy(player.camLook).lerp(new THREE.Vector3(0, 0, 0), e);
    camera.lookAt(tmpB);
  }

  // Air thins with height, so both the aerial perspective and the sky
  // itself have to thin with it — otherwise the orbital shot is a
  // uniform wall of noon-blue. Held flat through the walkable band so
  // that standing on a summit does not drain the colour out of the sky.
  const alt = Math.max(0, camera.position.length() - CFG.R);
  survey.uniforms.uFog.value = 0.0058 * Math.exp(-Math.max(0, alt - 8) / 40);
  survey.uniforms.uAir.value = Math.exp(-Math.max(0, alt - 30) / 70);

  // The sky is computed against the camera's own up, not the walker's,
  // so that the orbital shot gets a sky too. The sky material shares
  // these uniform objects, so this one write covers it as well.
  tmpA.copy(camera.position).normalize();
  survey.uniforms.uUp.value.copy(tmpA);
  sky.position.copy(camera.position);
}

/* ══ loop ═══════════════════════════════════════════════════ */

let last = performance.now();
let lastStep = 0, wasSwimming = false;

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  S.time += dt;

  const playing = S.phase === 'play';
  if (playing) S.elapsed += dt;

  if (player) {
    if (playing) {
      player.update(dt, input);
      input.jump = false;
      if (survey.track(player.pos)) survey.flush();
      checkCairns();
      checkMilestones();
      footsteps();
    } else {
      // Keep the walker breathing while a card is open. Clear the jump
      // latch too, or a space press used to dismiss a log card is still
      // queued and fires the moment control comes back.
      input.jump = false;
      player.update(dt, { f: 0, b: 0, l: 0, r: 0, run: 0, jump: false });
    }
  }

  // Camera blend, easing toward whichever mode we want to be in.
  const rate = S.camBlendTarget > S.camBlend ? 0.55 : 0.36;
  S.camBlend += (S.camBlendTarget - S.camBlend) * (1 - Math.exp(-rate * dt * 3));
  if (Math.abs(S.camBlendTarget - S.camBlend) < 0.002) S.camBlend = S.camBlendTarget;

  applyCamera(dt);
  updateLights();

  survey.uniforms.uTime.value = S.time;      // shared with the sky material
  post.grade.uniforms.uTime.value = S.time;

  cairns?.forEach((c, i) => {
    c.beamMat.uniforms.uTime.value = S.time;
    const want = c.found ? 1 : 0;
    const u = c.beamMat.uniforms.uLit;
    u.value += (want - u.value) * (1 - Math.exp(-2.2 * dt));
    c.ring.rotation.z += dt * (0.35 + c.found * 0.9);
    c.ringMat.color.setHex(c.found ? 0xffc776 : 0x9fe8f6);
    c.ringMat.opacity = 0.34 + 0.28 * Math.sin(S.time * 1.6 + i);
  });

  if (playing || S.phase === 'log' || S.phase === 'journal') {
    ui.readout(player, survey, S.time);
    ui.drawChart(survey, cairns, player, S.time);
    ui.drawCompass(player, cairns);
  }

  if (audio.ok && player) {
    const night = 1 - smooth(-0.22, 0.06, SUNDIR.dot(player.up));
    audio.update(dt, {
      speed: player.speed,
      altitude: Math.max(0, player.elev ?? 0) / CFG.landAmp,
      night,
      nearWater: 1 - smooth(0.5, 6.0, Math.abs(player.elev ?? 9)),
      swimming: player.swimming,
    });
  }

  post.composer.render();
}

function updateLights() {
  if (!player) return;
  const anchor = S.camBlend > 0.5 ? tmpA.copy(camera.position).normalize().multiplyScalar(CFG.R) : player.pos;
  sun.position.copy(anchor).addScaledVector(SUNDIR, 150);
  sunTarget.position.copy(anchor);
  sunTarget.updateMatrixWorld();

  const night = 1 - smooth(-0.22, 0.06, SUNDIR.dot(survey.uniforms.uUp.value));
  hemi.intensity = 0.13 + 0.46 * (1 - night);
  player.lamp.intensity = 1.8 + night * 7.5;
  player.bulb.material.color.setRGB(0.82, 0.60 + night * 0.06, 0.30 + night * 0.08);

  // Two roving point lights, assigned to the nearest lit cairns. Kept
  // at a fixed count so nothing recompiles.
  const lit = cairns.filter((c) => c.found)
    .map((c) => ({ c, d: c.worldPos.distanceTo(player.pos) }))
    .sort((a, b) => a.d - b.d);
  cairnLights.forEach((l, i) => {
    const e = lit[i];
    if (e && e.d < 70) {
      l.position.copy(e.c.worldPos).addScaledVector(e.c.dir, 1.4);
      l.intensity = 13 * (1 - e.d / 70);
    } else l.intensity = 0;
  });
}

/* ══ interactions ═══════════════════════════════════════════ */

function checkCairns() {
  for (const c of cairns) {
    if (c.found) continue;
    if (player.pos.distanceTo(c.worldPos) < 7.0) {
      c.found = true;
      survey.paint(c.dir, CFG.cairnReveal);
      survey.flush();
      audio.bell(174.6 * [1, 1.125, 1.2, 1.333, 1.5, 1.667, 1.8, 2][c.index]);
      ui.setCairns(cairns);
      ui.showLog(c);
      S.phase = 'log';
      document.exitPointerLock?.();
      break;
    }
  }
}

function dismissLog() {
  ui.hideLog();
  const all = cairns.every((c) => c.found);
  if (all) { runEnding(); return; }
  S.phase = 'play';
}

function checkMilestones() {
  const p = survey.percent;
  while (S.milestone < MILESTONES.length && p >= MILESTONES[S.milestone][0]) {
    ui.toast(MILESTONES[S.milestone][1]);
    audio.blip(true);
    S.milestone++;
  }
}

function footsteps() {
  if (player.swimming !== wasSwimming) {
    audio.splash();
    wasSwimming = player.swimming;
  }
  if (player.landed) { audio.step(player.biome, 1.6); player.landed = false; lastStep = player.stride; return; }
  if (!player.grounded || player.speed < 0.6) return;
  if (player.stride - lastStep >= Math.PI) {
    lastStep = player.stride;
    audio.step(player.biome, player.swimming ? 0.7 : 1);
  }
}

function runEnding() {
  S.phase = 'end';
  S.camBlendTarget = 1;
  document.exitPointerLock?.();
  setTimeout(() => {
    ui.showEnding(ENDING, survey.percent, player.distance / 1000, S.elapsed);
  }, 4200);
}

/* ══ input ══════════════════════════════════════════════════ */

const KEYS = {
  KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b',
  KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
};

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const k = KEYS[e.code];
  if (k) { input[k] = 1; e.preventDefault(); }
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.run = 1;
  if (e.code === 'Space') { input.jump = true; e.preventDefault(); }

  if (S.phase === 'log' && ['Space', 'KeyE', 'Enter', 'Escape'].includes(e.code)) { dismissLog(); return; }

  if (e.code === 'KeyJ') {
    if (S.phase === 'play') { S.phase = 'journal'; ui.toggleJournal(cairns, true); document.exitPointerLock?.(); }
    else if (S.phase === 'journal') { S.phase = 'play'; ui.toggleJournal(cairns, false); }
  }
  if (e.code === 'Escape' && S.phase === 'journal') { S.phase = 'play'; ui.toggleJournal(cairns, false); }
  if (e.code === 'KeyM') ui.el.chart.classList.toggle('big');
  if (e.code === 'KeyH') ui.el.hud.classList.toggle('dim');
});

addEventListener('keyup', (e) => {
  const k = KEYS[e.code];
  if (k) input[k] = 0;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.run = 0;
});

addEventListener('blur', () => { input.f = input.b = input.l = input.r = input.run = 0; });

addEventListener('mousemove', (e) => {
  if (S.phase !== 'play' || !S.locked || !player) return;
  player.look(e.movementX, e.movementY);
});

addEventListener('wheel', (e) => {
  if (!player || S.phase === 'title') return;
  player.zoom(e.deltaY);
}, { passive: true });

document.addEventListener('pointerlockchange', () => {
  S.locked = document.pointerLockElement === document.getElementById('gl');
});

/**
 * requestPointerLock returns a promise in current Chrome and rejects if
 * the gesture is not accepted — inside an iframe, in a headless run, or
 * during the browser's own cooldown after an Escape. Unhandled, that
 * surfaces as a console exception on a perfectly normal click.
 */
function grabPointer() {
  const el = document.getElementById('gl');
  try { Promise.resolve(el.requestPointerLock?.()).catch(() => {}); } catch { /* not available */ }
}

document.getElementById('gl').addEventListener('click', () => {
  // Dismissing with a click should hand control straight back, rather
  // than making the player click a second time to retake the mouse.
  if (S.phase === 'log') dismissLog();
  if (S.phase === 'play') grabPointer();
});

ui.el.begin.addEventListener('click', () => {
  audio.start();
  ui.hideTitle();
  S.phase = 'play';
  S.camBlendTarget = 0;
  setTimeout(grabPointer, 400);
  ui.toast('Landfall — walk to write the chart', 5);
});

ui.el.endContinue.addEventListener('click', () => {
  ui.hideEnding();
  S.phase = 'play';
  S.camBlendTarget = 0;
});

document.getElementById('opt-quality').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  localStorage.setItem('periplus.q', b.dataset.q);
  location.reload();
});
document.getElementById('opt-audio').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  [...b.parentNode.children].forEach((x) => x.classList.toggle('on', x === b));
  audio.setEnabled(b.dataset.a === '1');
});

addEventListener('resize', () => {
  if (!renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.setSize(window.innerWidth, window.innerHeight);
});

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ══ go ═════════════════════════════════════════════════════ */

boot().catch((err) => {
  console.error(err);
  ui.el.loadName.textContent = 'Failed: ' + err.message;
});

// Mark the saved quality button, once the title exists.
{
  const q = readQuality();
  const seg = document.getElementById('opt-quality');
  [...seg.children].forEach((b) => b.classList.toggle('on', +b.dataset.q === q));
}
