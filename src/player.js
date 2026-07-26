/* ══════════════════════════════════════════════════════════════
   The walker.

   Movement is carried in a tangent frame that is transported along
   with the walker rather than rebuilt each frame from a world axis.
   The obvious implementation — derive "north" from cross(worldUp,
   position) — degenerates at both poles, and both poles on this
   moon are places you are actively encouraged to go and stand.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { CFG, BIOME } from './config.js';
import { classify } from './field.js';

const Y = new THREE.Vector3(0, 1, 0);

export class Player {
  constructor(field, spawnDir) {
    this.field = field;

    this.dir = spawnDir.clone().normalize();
    this.radius = field.radiusAt(this.dir.x, this.dir.y, this.dir.z);
    this.vertVel = 0;
    this.grounded = true;
    this.swimming = false;

    // Tangent frame. `fwd` is where the camera is pointed; `bodyFwd` is
    // where the walker is actually facing, which lags behind it.
    this.fwd = new THREE.Vector3();
    this.reframe();
    this.bodyFwd = this.fwd.clone();

    this.pitch = -0.18;
    this.vel = new THREE.Vector3();          // world-space, tangent
    this.speed = 0;
    this.stride = 0;                         // walk-cycle phase
    this.distance = 0;                       // metres walked, for the readout

    this.pos = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.nrm = new THREE.Vector3(0, 1, 0);
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camDist = CFG.camDist;
    this.camDistTarget = CFG.camDist;
    this._nrmTmp = [0, 1, 0];
    this._first = true;

    this.biome = BIOME.SHORE;
    this.group = buildWalker();
    this.sync();
  }

  /** Re-orthogonalise the heading against the current up. */
  reframe() {
    const up = this.dir;
    if (this.fwd.lengthSq() < 1e-6) {
      this.fwd.copy(Math.abs(up.y) < 0.9 ? Y : new THREE.Vector3(1, 0, 0)).cross(up).cross(up).negate();
    }
    this.fwd.addScaledVector(up, -this.fwd.dot(up));
    if (this.fwd.lengthSq() < 1e-8) {
      this.fwd.set(1, 0, 0).addScaledVector(up, -up.x);
    }
    this.fwd.normalize();
  }

  look(dx, dy) {
    this.reframe();
    this.fwd.applyAxisAngle(this.dir, -dx * CFG.mouseSens).normalize();
    this.pitch = clamp(this.pitch - dy * CFG.mouseSens, CFG.pitchRange[0], CFG.pitchRange[1]);
  }

  zoom(delta) {
    this.camDistTarget = clamp(this.camDistTarget + delta * 0.011,
      CFG.camDistRange[0], CFG.camDistRange[1]);
  }

  update(dt, input) {
    const f = this.field;
    this.reframe();

    // Snapshot: this.dir is rewritten mid-update by the move step.
    const up = this.dir.clone();
    const right = new THREE.Vector3().crossVectors(this.fwd, up).normalize();

    // ── ground and water under the walker ───────────────────
    const groundR = f.radiusAt(up.x, up.y, up.z);
    const deep = CFG.R - groundR;                    // water column depth
    const wading = deep > 0.35;
    const floatR = CFG.R - 0.85;
    const floorR = wading ? Math.max(groundR, floatR) : groundR;
    this.swimming = wading && groundR < floatR - 0.05;

    f.normalAt([up.x, up.y, up.z], this._nrmTmp);
    this.nrm.set(...this._nrmTmp);
    const slope = 1 - clamp(this.nrm.dot(up), 0, 1);

    // ── desired velocity ────────────────────────────────────
    const want = new THREE.Vector3();
    if (input.f) want.add(this.fwd);
    if (input.b) want.sub(this.fwd);
    if (input.r) want.add(right);
    if (input.l) want.sub(right);
    const moving = want.lengthSq() > 1e-6;
    if (moving) want.normalize();

    let target = this.swimming ? CFG.swimSpeed
      : (input.run ? CFG.runSpeed : CFG.walkSpeed);
    if (wading && !this.swimming) target *= 0.62;
    // Climbing costs you; the ground is not a treadmill.
    target *= 1 - Math.min(slope, 0.55) * 0.85;

    const goal = want.multiplyScalar(moving ? target : 0);
    this.vel.lerp(goal, 1 - Math.exp(-CFG.accel * dt));
    this.speed = this.vel.length();

    // ── move over the surface ───────────────────────────────
    const step = this.vel.clone().multiplyScalar(dt);
    if (step.lengthSq() > 1e-12) {
      this.dir.copy(up).multiplyScalar(this.radius).add(step).normalize();
      this.distance += step.length();
    }

    // ── gravity ─────────────────────────────────────────────
    if (this.swimming) {
      // Bob on the surface rather than sink. Hopping while afloat is a
      // weak paddle, which is enough to get out of a bay.
      const bob = Math.sin(performance.now() * 0.0016) * 0.10;
      this.radius += (floorR + bob - this.radius) * (1 - Math.exp(-7.0 * dt));
      this.vertVel = 0;
      this.grounded = false;
      if (input.jump) this.radius += 1.6 * dt;
    } else {
      this.vertVel -= CFG.gravity * dt;
      this.radius += this.vertVel * dt;
      const newFloor = this.field.radiusAt(this.dir.x, this.dir.y, this.dir.z);
      const fl = wading ? Math.max(newFloor, floatR) : newFloor;
      if (this.radius <= fl) {
        this.radius = fl;
        this.vertVel = 0;
        if (!this.grounded) this.landed = true;
        this.grounded = true;
        if (input.jump) { this.vertVel = CFG.jumpSpeed; this.grounded = false; }
      } else {
        this.grounded = false;
      }
    }

    // ── body heading ────────────────────────────────────────
    if (moving && this.speed > 0.4) {
      const wantFwd = this.vel.clone().normalize();
      this.bodyFwd.lerp(wantFwd, 1 - Math.exp(-CFG.turnLerp * dt));
    }
    this.bodyFwd.addScaledVector(this.dir, -this.bodyFwd.dot(this.dir));
    if (this.bodyFwd.lengthSq() < 1e-8) this.bodyFwd.copy(this.fwd);
    this.bodyFwd.normalize();

    this.stride += this.speed * dt * (this.swimming ? 0.9 : 1.5);

    const e = f.elevation(this.dir.x, this.dir.y, this.dir.z);
    const disp = f.displace(e);
    this.elev = disp;
    this.biome = classify(e, disp,
      f.moisture(this.dir.x, this.dir.y, this.dir.z),
      f.temperature(this.dir.x, this.dir.y, this.dir.z, disp));

    this.sync();
    this.updateCamera(dt);
  }

  sync() {
    this.pos.copy(this.dir).multiplyScalar(this.radius);
    this.up.copy(this.dir);

    // Stand on the surface, but only lean part of the way into it —
    // a walker perfectly normal to a 40° slope looks like it fell over.
    const stand = this.nrm.clone().lerp(this.dir, 0.55).normalize();
    const bx = new THREE.Vector3().crossVectors(stand, this.bodyFwd).normalize();
    const bz = new THREE.Vector3().crossVectors(bx, stand).normalize();
    const m = new THREE.Matrix4().makeBasis(bx, stand, bz);
    this.group.quaternion.setFromRotationMatrix(m);

    // The model's soles sit 0.14 above its own origin, and the origin is
    // what gets placed on the terrain — so without this the walker
    // hovers, most visibly where its shadow meets the ground.
    const bob = this.swimming ? Math.sin(this.stride * 2.0) * 0.05
      : Math.abs(Math.sin(this.stride)) * 0.055 * Math.min(this.speed / 6, 1);
    this.group.position.copy(this.pos).addScaledVector(this.up, bob - 0.14);

    // Legs. A plain sine each, in antiphase, damped to nothing at rest.
    const amp = Math.min(this.speed / 7.5, 1) * 0.62;
    const s = Math.sin(this.stride), c = -s;
    this.legL.rotation.x = s * amp;
    this.legR.rotation.x = c * amp;
    this.armL.rotation.x = c * amp * 0.55;
    if (this.swimming) {
      this.legL.rotation.x = Math.sin(this.stride * 2.2) * 0.35;
      this.legR.rotation.x = Math.sin(this.stride * 2.2 + 2.1) * 0.35;
    }
  }

  updateCamera(dt) {
    const right = new THREE.Vector3().crossVectors(this.fwd, this.dir).normalize();
    const view = this.fwd.clone().applyAxisAngle(right, this.pitch).normalize();

    this.camDist += (this.camDistTarget - this.camDist) * (1 - Math.exp(-9 * dt));

    const target = this.pos.clone().addScaledVector(this.up, CFG.camHeight);
    const want = target.clone().addScaledVector(view, -this.camDist);

    // Keep the camera above ground. One field sample along its own
    // direction is enough: the moon is convex, so there is nothing
    // between the camera and the walker that this misses.
    const cd = want.clone().normalize();
    const minR = Math.max(this.field.radiusAt(cd.x, cd.y, cd.z), CFG.R - 1.2) + 0.75;
    if (want.length() < minR) want.setLength(minR);

    if (this._first) { this.camPos.copy(want); this._first = false; }
    else this.camPos.lerp(want, 1 - Math.exp(-CFG.camLag * dt));

    this.camLook.copy(target).addScaledVector(view, 6.0);
  }

  /** Degrees, in the form the readout wants. */
  get latLon() {
    const lat = Math.asin(clamp(this.dir.y, -1, 1)) * 180 / Math.PI;
    const lon = Math.atan2(this.dir.z, this.dir.x) * 180 / Math.PI;
    return { lat, lon };
  }
}

/* ── the walker's body ──────────────────────────────────────────
   Modelled facing +Z. Small, so it never blocks the view of the
   ground it is there to reveal.
   ─────────────────────────────────────────────────────────────── */

function buildWalker() {
  const g = new THREE.Group();
  const mk = (geo, hex, opts = {}) => {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial(
      Object.assign({ color: hex, roughness: 0.62, metalness: 0.15 }, opts)));
    m.castShadow = true;
    return m;
  };

  const torso = mk(new THREE.CapsuleGeometry(0.25, 0.34, 4, 10), 0xd8d2c4);
  torso.position.y = 0.92;
  g.add(torso);

  const pack = mk(new THREE.BoxGeometry(0.34, 0.40, 0.20), 0x4b5560);
  pack.position.set(0, 0.95, -0.27);
  g.add(pack);

  const head = mk(new THREE.SphereGeometry(0.20, 14, 10), 0xe6e1d6);
  head.position.y = 1.36;
  g.add(head);

  // Visor. Emissive so the walker still reads as present on the night side.
  const visor = mk(new THREE.SphereGeometry(0.205, 14, 10,
    Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.30, Math.PI * 0.34),
    0x0d1a22, { emissive: 0x53c6df, emissiveIntensity: 1.4, roughness: 0.2 });
  visor.position.y = 1.36;
  visor.rotation.y = -Math.PI / 2;
  g.add(visor);

  const leg = () => {
    const pivot = new THREE.Group();
    const l = mk(new THREE.CapsuleGeometry(0.085, 0.36, 3, 6), 0x6a6e74);
    l.position.y = -0.26;
    pivot.add(l);
    const foot = mk(new THREE.BoxGeometry(0.16, 0.08, 0.24), 0x3b4148);
    foot.position.set(0, -0.48, 0.04);
    pivot.add(foot);
    return pivot;
  };
  const legL = leg(), legR = leg();
  legL.position.set(-0.13, 0.66, 0); legR.position.set(0.13, 0.66, 0);
  g.add(legL, legR);

  const armL = new THREE.Group();
  armL.position.set(-0.29, 1.06, 0);
  const arm = mk(new THREE.CapsuleGeometry(0.062, 0.26, 3, 6), 0xc9c3b5);
  arm.position.y = -0.17;
  armL.add(arm);
  g.add(armL);

  // The lantern. It is the only light source the walker owns, and on
  // the night side it is what the ground is lit by.
  const lanternArm = mk(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 5), 0x7d838c);
  lanternArm.position.set(0.30, 1.20, 0.02);
  lanternArm.rotation.z = -0.34;
  g.add(lanternArm);

  // Kept well under 1.0 in linear light. A basic material at full white
  // clips through ACES and the bloom pass and reads as a lens flare
  // stuck to the walker's head rather than as a lamp.
  const bulb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.095, 1),
    new THREE.MeshBasicMaterial({ color: 0xffd79a })
  );
  bulb.position.set(0.40, 1.36, 0.02);
  g.add(bulb);

  const lamp = new THREE.PointLight(0xffc478, 9.0, 26, 1.7);
  lamp.position.copy(bulb.position);
  g.add(lamp);

  g.userData = { legL, legR, armL, bulb, lamp };
  return g;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// The walker's limbs are reached often enough that hanging them off the
// instance beats a userData lookup in the animation path.
Object.defineProperties(Player.prototype, {
  legL: { get() { return this.group.userData.legL; } },
  legR: { get() { return this.group.userData.legR; } },
  armL: { get() { return this.group.userData.armL; } },
  lamp: { get() { return this.group.userData.lamp; } },
  bulb: { get() { return this.group.userData.bulb; } },
});
