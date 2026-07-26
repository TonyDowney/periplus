/* ══════════════════════════════════════════════════════════════
   The instrument panel.

   The chart in the corner is the same canvas the shaders read,
   multiplied against a baked shaded relief. There is no second
   source of truth about what has been surveyed — if it is on the
   chart, the ground out there is coloured in, and vice versa.
   ══════════════════════════════════════════════════════════════ */

import { CFG, BIOME_NAME } from './config.js';
import { FRAGMENTS } from './content.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor() {
    this.el = {
      loading: $('loading'), loadFill: $('load-fill'),
      loadName: $('load-step-name'), loadPct: $('load-step-pct'),
      title: $('title'), begin: $('btn-begin'),
      hud: $('hud'), hint: $('hint'),
      lat: $('r-lat'), lon: $('r-lon'), elev: $('r-elev'), biome: $('r-biome'),
      pct: $('r-pct'), bar: $('r-bar'), cairns: $('r-cairns'),
      chart: $('chart'), minimap: $('minimap'), chartScale: $('chart-scale'),
      compass: $('compass'),
      toast: $('toast'),
      logCard: $('log-card'), logNo: $('log-no'), logSite: $('log-site'),
      logTitle: $('log-title'), logBody: $('log-body'),
      journal: $('journal'), jrnList: $('jrn-list'), jrnCount: $('jrn-count'),
      ending: $('ending'), endBody: $('end-body'), endPct: $('end-pct'),
      endDist: $('end-dist'), endTime: $('end-time'), endContinue: $('end-continue'),
      desig: $('hud-desig'),
    };
    this.mctx = this.el.minimap.getContext('2d');
    this.cctx = this.el.compass.getContext('2d');

    // The chart draws at the minimap element's own resolution, not the
    // survey canvas's. The survey is 1024×512 because the shaders want
    // that much precision on the ground; the panel is 268 CSS px wide
    // and wants a quarter of it.
    this.MW = this.el.minimap.width;
    this.MH = this.el.minimap.height;
    this.scratch = document.createElement('canvas');
    this.scratch.width = this.MW; this.scratch.height = this.MH;
    this.sctx = this.scratch.getContext('2d');
    this.el.desig.textContent = CFG.designation;

    this._dots = FRAGMENTS.map(() => {
      const i = document.createElement('i');
      this.el.cairns.appendChild(i);
      return i;
    });
    this._toastT = 0;
    this._lastMap = -1;
    this._lastRead = -1;
  }

  /* ── loading ─────────────────────────────────────────────── */
  loading(pct, name) {
    this.el.loadFill.style.width = (pct * 100).toFixed(0) + '%';
    this.el.loadName.textContent = name;
    this.el.loadPct.textContent = String(Math.round(pct * 100)).padStart(2, '0') + '%';
  }
  loadingDone() {
    this.el.loading.classList.add('is-out');
    setTimeout(() => { this.el.loading.hidden = true; }, 700);
  }

  showTitle() { this.el.title.hidden = false; }
  hideTitle() {
    this.el.title.classList.add('is-out');
    setTimeout(() => { this.el.title.hidden = true; }, 700);
    this.el.hud.classList.add('on');
    setTimeout(() => this.el.hint.classList.add('fade'), 16000);
  }

  /* ── per-frame readouts ──────────────────────────────────── */
  readout(player, survey, now) {
    // Eight textContent writes a frame is eight style invalidations a
    // frame for numbers that change in the second decimal place.
    if (now - this._lastRead < 0.06) return;
    this._lastRead = now;
    const { lat, lon } = player.latLon;
    this.el.lat.textContent = `${Math.abs(lat).toFixed(2).padStart(5, '0')} ${lat >= 0 ? 'N' : 'S'}`;
    this.el.lon.textContent = `${Math.abs(lon).toFixed(2).padStart(6, '0')} ${lon >= 0 ? 'E' : 'W'}`;
    const e = player.elev ?? 0;
    this.el.elev.textContent = `${e >= 0 ? '+' : '−'}${Math.abs(e).toFixed(1).padStart(5, '0')} m`;
    this.el.biome.textContent = player.swimming ? 'afloat' : BIOME_NAME[player.biome];

    const p = survey.percent;
    this.el.pct.textContent = (p * 100).toFixed(1);
    this.el.bar.style.width = (p * 100).toFixed(2) + '%';
  }

  setCairns(list) {
    list.forEach((c, i) => this._dots[i].classList.toggle('lit', !!c.found));
  }

  /* ── chart ───────────────────────────────────────────────── */
  drawChart(survey, cairns, player, now) {
    if (now - this._lastMap < 0.085) return;
    this._lastMap = now;

    const W = this.MW, H = this.MH;
    const m = this.mctx, s = this.sctx;

    m.globalCompositeOperation = 'source-over';
    m.fillStyle = '#070c14';
    m.fillRect(0, 0, W, H);

    // Graticule, under everything, so it stays legible in unwalked country.
    m.strokeStyle = 'rgba(120,180,205,0.10)';
    m.lineWidth = 1;
    m.beginPath();
    for (let i = 1; i < 12; i++) { const x = (i / 12) * W; m.moveTo(x, 0); m.lineTo(x, H); }
    for (let j = 1; j < 6; j++) { const y = (j / 6) * H; m.moveTo(0, y); m.lineTo(W, y); }
    m.stroke();
    m.strokeStyle = 'rgba(120,180,205,0.22)';
    m.beginPath(); m.moveTo(0, H / 2); m.lineTo(W, H / 2); m.stroke();

    // Relief × discovery. Multiply is the whole masking step: unwalked
    // ground multiplies by black and vanishes, and the soft edge of the
    // painted disc becomes a soft edge on the chart for free.
    s.globalCompositeOperation = 'source-over';
    s.clearRect(0, 0, W, H);
    s.drawImage(survey.relief, 0, 0, W, H);
    s.globalCompositeOperation = 'multiply';
    s.drawImage(survey.canvas, 0, 0, W, H);
    s.globalCompositeOperation = 'source-over';

    m.globalCompositeOperation = 'lighter';
    m.drawImage(this.scratch, 0, 0);
    m.globalCompositeOperation = 'source-over';

    // ── markers ──
    const proj = (d) => [
      (Math.atan2(d.z, d.x) / (Math.PI * 2) + 0.5) * W,
      (1 - (Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI + 0.5)) * H,
    ];

    cairns.forEach((c) => {
      const [x, y] = proj(c.dir);
      if (c.found) {
        m.fillStyle = 'rgba(242,183,92,0.95)';
        m.beginPath(); m.arc(x, y, 5.5, 0, 7); m.fill();
        m.strokeStyle = 'rgba(242,183,92,0.35)'; m.lineWidth = 2;
        m.beginPath(); m.arc(x, y, 11, 0, 7); m.stroke();
        m.fillStyle = '#0b0f16';
        m.font = 'bold 7px ui-monospace, monospace';
        m.textAlign = 'center'; m.textBaseline = 'middle';
        m.fillText(c.roman, x, y + 0.5);
      } else {
        m.strokeStyle = 'rgba(121,210,230,0.62)'; m.lineWidth = 1.8;
        m.beginPath(); m.arc(x, y, 5, 0, 7); m.stroke();
      }
    });

    // The walker, with a heading tick.
    const [px, py] = proj(player.dir);
    const b = bearing(player);
    m.save();
    m.translate(px, py);
    m.fillStyle = '#7fe4f6';
    m.beginPath(); m.arc(0, 0, 3.4, 0, 7); m.fill();
    if (b !== null) {
      m.rotate(b);
      m.strokeStyle = '#7fe4f6'; m.lineWidth = 1.6;
      m.beginPath(); m.moveTo(0, -4); m.lineTo(0, -11); m.stroke();
    }
    m.restore();

    this.el.chartScale.textContent = `${(survey.percent * 100).toFixed(1)}% inked`;
  }

  /* ── compass ─────────────────────────────────────────────── */
  drawCompass(player, cairns) {
    const c = this.cctx, W = this.el.compass.width, H = this.el.compass.height;
    c.clearRect(0, 0, W, H);
    const b = bearing(player);
    if (b === null) {
      c.fillStyle = 'rgba(120,140,155,0.5)';
      c.font = '11px ui-monospace, monospace';
      c.textAlign = 'center';
      c.fillText('— NO BEARING · POLE —', W / 2, 22);
      return;
    }
    const deg = (b * 180 / Math.PI + 360) % 360;
    const SPAN = 150;                       // degrees across the whole ribbon
    const pxPerDeg = W / SPAN;

    const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    c.textAlign = 'center';
    for (let a = 0; a < 360; a += 5) {
      let d = ((a - deg + 540) % 360) - 180;
      if (Math.abs(d) > SPAN / 2) continue;
      const x = W / 2 + d * pxPerDeg;
      const major = a % 45 === 0;
      c.strokeStyle = major ? 'rgba(190,215,228,0.75)' : 'rgba(150,180,200,0.30)';
      c.lineWidth = major ? 1.6 : 1;
      c.beginPath(); c.moveTo(x, 4); c.lineTo(x, major ? 15 : 10); c.stroke();
      if (names[a]) {
        c.fillStyle = a === 0 ? '#79d2e6' : 'rgba(196,216,228,0.82)';
        c.font = `${a === 0 ? 'bold ' : ''}13px ui-monospace, monospace`;
        c.fillText(names[a], x, 32);
      }
    }

    // Cairn bearings. Direction only — never distance, so the ribbon
    // gives you somewhere to go without telling you how far it is.
    cairns.forEach((k) => {
      const kb = bearingTo(player, k.dir);
      if (kb === null) return;
      let d = ((kb * 180 / Math.PI - deg + 540) % 360) - 180;
      if (Math.abs(d) > SPAN / 2) return;
      const x = W / 2 + d * pxPerDeg;
      c.fillStyle = k.found ? 'rgba(242,183,92,0.95)' : 'rgba(121,210,230,0.80)';
      c.beginPath();
      c.moveTo(x, 38); c.lineTo(x - 4.5, 44); c.lineTo(x + 4.5, 44);
      c.closePath(); c.fill();
    });
  }

  /* ── messages ────────────────────────────────────────────── */
  toast(text, secs = 3.4) {
    this.el.toast.textContent = text;
    this.el.toast.classList.add('on');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => this.el.toast.classList.remove('on'), secs * 1000);
  }

  showLog(frag) {
    this.el.logNo.textContent = `Fragment ${frag.roman}`;
    this.el.logSite.textContent = frag.site;
    this.el.logTitle.textContent = frag.title;
    this.el.logBody.innerHTML = frag.body.map((p) => `<p>${p}</p>`).join('');
    this.el.logCard.classList.add('on');
  }
  hideLog() { this.el.logCard.classList.remove('on'); }

  buildJournal(cairns) {
    this.el.jrnList.innerHTML = cairns.map((c) => `
      <div class="jrn__item${c.found ? '' : ' locked'}">
        <div class="jrn__meta">
          <span class="jrn__no">FRAGMENT ${c.roman}</span>
          <span class="jrn__site">${c.found ? c.site : 'UNVISITED'}</span>
        </div>
        <div class="jrn__title">${c.found ? c.title : '—'}</div>
        <div class="jrn__body">${c.found
          ? c.body.map((p) => `<p>${p}</p>`).join('')
          : '<p>A cairn stands somewhere on this moon. You have not stood next to it.</p>'}</div>
      </div>`).join('');
    const n = cairns.filter((c) => c.found).length;
    this.el.jrnCount.textContent = `${n} / ${cairns.length} recovered`;
  }
  toggleJournal(cairns, on) {
    if (on) {
      this.buildJournal(cairns);
      this.el.journal.hidden = false;
      requestAnimationFrame(() => this.el.journal.classList.remove('is-out'));
    } else {
      this.el.journal.classList.add('is-out');
      setTimeout(() => { this.el.journal.hidden = true; }, 600);
    }
  }

  showEnding(text, pct, distKm, seconds) {
    this.el.endBody.innerHTML = text.map((p) => `<p>${p}</p>`).join('');
    this.el.endPct.textContent = (pct * 100).toFixed(1) + '%';
    this.el.endDist.textContent = distKm.toFixed(2);
    const mm = Math.floor(seconds / 60), ss = Math.floor(seconds % 60);
    this.el.endTime.textContent = `${mm}:${String(ss).padStart(2, '0')}`;
    this.el.ending.hidden = false;
    requestAnimationFrame(() => this.el.ending.classList.remove('is-out'));
  }
  hideEnding() {
    this.el.ending.classList.add('is-out');
    setTimeout(() => { this.el.ending.hidden = true; }, 700);
  }
}

/* ── bearings ───────────────────────────────────────────────────
   Local north is the component of the world axis that survives
   projection into the tangent plane. Within a few degrees of a pole
   there isn't one, and the compass says so rather than spinning.
   ─────────────────────────────────────────────────────────────── */

function frame(player) {
  const up = player.dir;
  const ny = 1 - up.y * up.y;
  if (ny < 0.0016) return null;              // ~2.3° from a pole
  const n = { x: -up.y * up.x, y: 1 - up.y * up.y, z: -up.y * up.z };
  const l = Math.hypot(n.x, n.y, n.z);
  n.x /= l; n.y /= l; n.z /= l;
  const e = {
    x: up.y * n.z - up.z * n.y,
    y: up.z * n.x - up.x * n.z,
    z: up.x * n.y - up.y * n.x,
  };
  return { n, e };
}

export function bearing(player) {
  const f = frame(player);
  if (!f) return null;
  const v = player.fwd;
  return Math.atan2(v.x * f.e.x + v.y * f.e.y + v.z * f.e.z,
    v.x * f.n.x + v.y * f.n.y + v.z * f.n.z);
}

export function bearingTo(player, target) {
  const f = frame(player);
  if (!f) return null;
  const up = player.dir;
  const d = target.dot(up);
  const t = { x: target.x - up.x * d, y: target.y - up.y * d, z: target.z - up.z * d };
  const l = Math.hypot(t.x, t.y, t.z);
  if (l < 1e-5) return null;
  t.x /= l; t.y /= l; t.z /= l;
  return Math.atan2(t.x * f.e.x + t.y * f.e.y + t.z * f.e.z,
    t.x * f.n.x + t.y * f.n.y + t.z * f.n.z);
}
