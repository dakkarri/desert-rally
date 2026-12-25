// HUD: speedometer arc, nitro bar with flame, position board, progress strip, results.
const $ = (id) => document.getElementById(id);

const ARC_START = 150;     // degrees, bottom-left
const ARC_SWEEP = 240;     // degrees clockwise through the top
const MAX_KMH = 300;

export class Hud {
  constructor() {
    this.speedEl = $('speedValue');
    this.rankEl = $('rankValue');
    this.distEl = $('distValue');
    this.distFill = $('distFill');
    this.nitroEl = $('nitroFill');
    this.nitroWrap = $('nitroWrap');
    this.flame = $('flame');
    this.timeEl = $('timeValue');
    this.msgEl = $('message');
    this.resultsEl = $('results');
    this.resultPlace = $('resultPlace');
    this.resultTime = $('resultTime');
    this.bestEl = $('resultBest');
    this.topEl = $('resultTop');
    this.speedWrap = $('speedWrap');
    this.needle = $('needle');
    this.arc = $('speedoArc');
    this.arcGlow = $('speedoArcGlow');
    this.progressWrap = $('progressWrap');
    this._last = {};
    this._dots = [];

    // arc fill: the dash pattern is the path length, so offset maps straight to speed
    if (this.arc && this.arc.getTotalLength) {
      const len = this.arc.getTotalLength();
      this._arcLen = len;
      for (const p of [this.arc, this.arcGlow]) {
        p.style.strokeDasharray = `${len}`;
        p.style.strokeDashoffset = `${len}`;
      }
    } else {
      this._arcLen = 0;
    }

    this._buildTicks();
    this._buildDots();
  }

  _buildTicks() {
    const g = $('ticks');
    if (!g) return;
    let html = '';
    for (let i = 0; i <= 12; i++) {
      const a = (ARC_START + (ARC_SWEEP * i) / 12) * Math.PI / 180;
      const major = i % 2 === 0;
      const r0 = major ? 62 : 66;
      const r1 = 73;
      const x0 = 100 + Math.cos(a) * r0, y0 = 100 + Math.sin(a) * r0;
      const x1 = 100 + Math.cos(a) * r1, y1 = 100 + Math.sin(a) * r1;
      html += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke-width="${major ? 2.4 : 1.3}" opacity="${major ? 0.75 : 0.4}"/>`;
    }
    g.innerHTML = html;
  }

  _buildDots() {
    if (!this.progressWrap) return;
    for (let i = 0; i < 6; i++) {
      const d = document.createElement('div');
      d.className = 'carDot' + (i === 0 ? ' me' : '');
      d.style.bottom = '0%';
      this.progressWrap.appendChild(d);
      this._dots.push(d);
    }
  }

  setRank(place, total) {
    const key = place + '/' + total;
    if (this._last.rank !== key) {
      this._last.rank = key;
      this.rankEl.textContent = place;
      const t = $('rankTotal');
      if (t) t.textContent = '/' + total;
      this.rankEl.classList.toggle('p1', place === 1);
    }
  }

  setSpeed(kmh) {
    const v = Math.round(kmh);
    if (this._last.speed === v) return;
    this._last.speed = v;
    this.speedEl.textContent = v;
    const f = Math.min(1, Math.max(0, v / MAX_KMH));
    if (this._arcLen) {
      const off = (this._arcLen * (1 - f)).toFixed(1);
      this.arc.style.strokeDashoffset = off;
      this.arcGlow.style.strokeDashoffset = off;
    }
    const angle = ARC_START + ARC_SWEEP * f;
    this.needle.setAttribute('transform', `rotate(${angle.toFixed(1)} 100 100)`);
  }

  setDistance(metres, fraction) {
    const v = Math.max(0, Math.round(metres / 10) * 10);
    if (this._last.dist !== v) {
      this._last.dist = v;
      this.distEl.textContent = v >= 1000 ? (v / 1000).toFixed(1) + ' كم' : v + ' م';
    }
    if (this.distFill && fraction !== undefined) {
      this.distFill.style.width = (Math.min(1, Math.max(0, fraction)) * 100).toFixed(1) + '%';
    }
  }

  setNitro(f, active) {
    if (this.nitroEl) this.nitroEl.style.width = Math.round(f * 100) + '%';
    if (this.nitroWrap) this.nitroWrap.classList.toggle('low', f < 0.18);
    if (this.flame) this.flame.classList.toggle('on', !!active && f > 0.02);
  }

  setTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    const cs = Math.floor((seconds * 100) % 100);
    const txt = `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    if (this._last.time === txt) return;
    this._last.time = txt;
    this.timeEl.textContent = txt;
  }

  // cars: [{z}] in grid order with the player first; finishZ is the stage end
  setCars(cars, finishZ) {
    if (!this._dots.length) return;
    for (let i = 0; i < this._dots.length; i++) {
      const car = cars[i];
      const f = car ? Math.min(1, Math.max(0, car.z / finishZ)) : 0;
      this._dots[i].style.bottom = (f * 100).toFixed(1) + '%';
    }
  }

  message(text, ms = 1400) {
    this.msgEl.textContent = text;
    this.msgEl.classList.add('show');
    clearTimeout(this._msgTimer);
    if (ms > 0) this._msgTimer = setTimeout(() => this.msgEl.classList.remove('show'), ms);
  }

  clearMessage() {
    this.msgEl.classList.remove('show');
  }

  showResults(place, total, time, best, topKmh) {
    this.resultPlace.textContent = place;
    $('resultTotal').textContent = total;
    const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
    this.resultTime.textContent = fmt(time);
    this.bestEl.textContent = best ? fmt(best) : '—';
    if (this.topEl) this.topEl.textContent = Math.round(topKmh || 0) + ' كم/س';
    const verdict = $('resultVerdict');
    if (verdict) {
      verdict.textContent = place === 1 ? 'فوز! أنت أسرع من في الصحراء'
        : place <= 3 ? 'منصة التتويج — مركز ' + place
        : 'كمّل السباق وأسرع في المنعطفات';
    }
    this.resultsEl.classList.remove('hidden');
    document.body.classList.add('finished');
  }

  hideResults() {
    this.resultsEl.classList.add('hidden');
    document.body.classList.remove('finished');
  }
}
