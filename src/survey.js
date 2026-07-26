/* ══════════════════════════════════════════════════════════════
   The survey — the one piece of state the whole game is about.

   A 512×256 equirectangular canvas, black at the start. Standing
   somewhere paints a soft disc of white onto it. That canvas is
   uploaded as a texture and every shader in the scene reads it to
   decide whether the ground it is drawing is real yet. The same
   canvas, composited against a baked relief, is the chart in the
   corner. Walking is the only way to write to it.
   ══════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { CFG } from './config.js';
import { uvToDir } from './field.js';

const W = CFG.chartW, H = CFG.chartH;
const GW = 288, GH = 144;                // coverage bookkeeping grid

export class Survey {
  constructor(field) {
    this.field = field;

    // ── the discovery canvas ────────────────────────────────
    this.canvas = mkCanvas(W, H);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false });
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, W, H);

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.NoColorSpace;

    this.uniforms = {
      uDiscovery: { value: this.texture },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uSunDir: { value: new THREE.Vector3(...CFG.sunDir).normalize() },
      uFog: { value: 0.0055 },
      uAir: { value: 1 },
      uTime: { value: 0 },
    };

    // ── coverage bookkeeping ────────────────────────────────
    // Reading the canvas back every frame to count white pixels would
    // stall the pipeline, so coverage is tracked analytically on a
    // coarser grid as the discs are drawn.
    this.grid = new Uint8Array(GW * GH);
    this.cellW = new Float32Array(GH);
    this.totalW = 0;
    for (let j = 0; j < GH; j++) {
      const lat = ((j + 0.5) / GH - 0.5) * Math.PI;
      this.cellW[j] = Math.cos(lat);
      this.totalW += this.cellW[j] * GW;
    }
    this.coveredW = 0;
    this.dirty = true;
    this._lastPaint = new THREE.Vector3(0, 0, 0);
  }

  get percent() { return this.coveredW / this.totalW; }

  /** Bake elevation into an equirect texture, and a shaded relief for the chart. */
  bakeRelief() {
    const f = this.field;
    const disp = new Float32Array(W * H);
    const d = [0, 0, 0];
    const moist = new Float32Array(W * H);
    const temp = new Float32Array(W * H);

    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        uvToDir((i + 0.5) / W, 1 - (j + 0.5) / H, d);
        const e = f.elevation(d[0], d[1], d[2]);
        const k = j * W + i;
        disp[k] = f.displace(e);
        moist[k] = f.moisture(d[0], d[1], d[2]);
        temp[k] = f.temperature(d[0], d[1], d[2], disp[k]);
      }
    }
    this.disp = disp;

    // ── height texture, read by the sea shader ──────────────
    // R holds depth with the precision spent below the waterline,
    // where the foam band needs it; G holds land height.
    // The bake loop runs north-first, which is what the relief canvas
    // and the discovery canvas both want. DataTexture uploads with
    // flipY off, so the rows are mirrored here on the way in rather
    // than leaning on UNPACK_FLIP_Y, which is only reliable for DOM
    // sources.
    const hdata = new Uint8Array(W * H * 4);
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const src = j * W + i, dst = ((H - 1 - j) * W + i) * 4;
        const dp = disp[src];
        hdata[dst] = Math.round(clamp01(-dp / CFG.oceanDepth) * 255);
        hdata[dst + 1] = Math.round(clamp01(dp / CFG.landAmp) * 255);
        hdata[dst + 2] = Math.round(moist[src] * 255);
        hdata[dst + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(hdata, W, H, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    this.heightTex = tex;

    // ── shaded relief for the chart in the corner ───────────
    this.relief = mkCanvas(W, H);
    const rctx = this.relief.getContext('2d');
    const img = rctx.createImageData(W, H);
    const px = img.data;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const dp = disp[k];
        // Hillshade from the north-west, the convention every paper
        // relief map uses, because the eye reads it as raised.
        const l = disp[j * W + ((i - 1 + W) % W)], r = disp[j * W + ((i + 1) % W)];
        const u = disp[Math.max(0, j - 1) * W + i], dn = disp[Math.min(H - 1, j + 1) * W + i];
        const sh = clamp01(0.5 + ((l - r) * 0.5 + (dn - u) * 0.5) * 0.16);

        let cr, cg, cb;
        if (dp < 0) {
          const t = clamp01(-dp / CFG.oceanDepth);
          cr = 18 + (1 - t) * 26; cg = 44 + (1 - t) * 62; cb = 66 + (1 - t) * 58;
        } else {
          const alt = clamp01(dp / CFG.landAmp);
          const m = moist[k], tp = temp[k];
          cr = 118 - m * 56 + alt * 78;
          cg = 116 - m * 26 + alt * 70;
          cb = 82 - m * 34 + alt * 74;
          if (tp < 0.26) {                       // snow and ice
            const s = clamp01((0.26 - tp) / 0.20);
            cr = cr + (226 - cr) * s; cg = cg + (234 - cg) * s; cb = cb + (240 - cb) * s;
          }
          if (alt < 0.022) { cr = 150; cg = 136; cb = 100; }   // beach
        }
        const s = 0.55 + sh * 0.9;
        px[k * 4] = clamp255(cr * s); px[k * 4 + 1] = clamp255(cg * s);
        px[k * 4 + 2] = clamp255(cb * s); px[k * 4 + 3] = 255;
      }
    }
    rctx.putImageData(img, 0, 0);
  }

  /**
   * Paint one disc of "surveyed" at a direction.
   *
   * Equirectangular projection stretches horizontally by 1/cos(lat),
   * so a circle on the moon is an ellipse on the canvas, and near the
   * poles it is an ellipse wider than the canvas. Both the wrap at the
   * antimeridian and the overrun past the poles have to be drawn
   * explicitly or the survey grows holes exactly where it is hardest
   * to walk back to.
   */
  paint(dir, metres) {
    const ang = metres / CFG.R;                     // angular radius, radians
    const u = Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5;
    const lat = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    const v = 1 - (lat / Math.PI + 0.5);

    const ry = (ang / Math.PI) * H;
    const cosLat = Math.max(Math.cos(lat), 1e-3);
    const rx = Math.min((ang / (Math.PI * 2 * cosLat)) * W, W * 0.75);

    const px = u * W, py = v * H;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighten';       // accumulate a maximum, not a sum

    const blot = (cx) => {
      ctx.save();
      ctx.translate(cx, py);
      ctx.scale(rx / ry, 1);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
      g.addColorStop(0.00, 'rgba(255,255,255,1)');
      g.addColorStop(0.52, 'rgba(255,255,255,0.97)');
      g.addColorStop(0.80, 'rgba(255,255,255,0.55)');
      g.addColorStop(1.00, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, ry, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };

    blot(px);
    if (px - rx < 0) blot(px + W);
    if (px + rx > W) blot(px - W);

    // Crossing a pole: the disc covers every longitude up there, so the
    // rows above the pole get filled outright.
    if (py - ry < 0 || py + ry > H) {
      const top = py - ry < 0;
      const depth = top ? (ry - py) : (py + ry - H);
      const grd = ctx.createLinearGradient(0, top ? 0 : H, 0, top ? depth : H - depth);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(1, 'rgba(255,255,255,0.35)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, top ? 0 : H - depth, W, depth);
    }
    ctx.restore();
    this.dirty = true;

    this._mark(u, v, ang);
  }

  /** Mirror the disc onto the coverage grid so the percentage is free. */
  _mark(u, v, ang) {
    const gy = v * GH, gx = u * GW;
    const ry = (ang / Math.PI) * GH * 0.80;         // 0.8 ≈ where the shader crosses 50%
    const j0 = Math.max(0, Math.floor(gy - ry)), j1 = Math.min(GH - 1, Math.ceil(gy + ry));
    for (let j = j0; j <= j1; j++) {
      const dy = (j + 0.5 - gy) / ry;
      if (dy * dy > 1) continue;
      const lat = ((j + 0.5) / GH - 0.5) * Math.PI;
      const span = Math.sqrt(1 - dy * dy) * ry * (GW / GH) / Math.max(Math.cos(lat), 1e-3);
      const i0 = Math.floor(gx - span), i1 = Math.ceil(gx + span);
      for (let ii = i0; ii <= i1; ii++) {
        const i = ((ii % GW) + GW) % GW;
        const k = j * GW + i;
        if (!this.grid[k]) { this.grid[k] = 1; this.coveredW += this.cellW[j]; }
      }
    }
  }

  /** Called once per frame from the walker; throttled by distance moved. */
  track(pos) {
    if (pos.distanceToSquared(this._lastPaint) < 2.2 * 2.2) return false;
    this._lastPaint.copy(pos);
    this.paint(pos.clone().normalize(), CFG.revealRadius);
    return true;
  }

  flush() {
    if (!this.dirty) return;
    this.texture.needsUpdate = true;
    this.dirty = false;
  }
}

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
