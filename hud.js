// HUD wiring: rank, speed, distance, nitro, timer, messages, results.
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.rankEl = $('rankValue');
    this.speedEl = $('speedValue');
    this.distEl = $('distValue');
    this.nitroEl = $('nitroFill');
    this.timeEl = $('timeValue');
    this.msgEl = $('message');
    this.resultsEl = $('results');
    this.resultPlace = $('resultPlace');
    this.resultTime = $('resultTime');
    this.bestEl = $('resultBest');
    this.speedWrap = $('speedWrap');
    this._last = {};
  }

  setRank(place, total) {
    const key = place + '/' + total;
    if (this._last.rank === key) return;
    this._last.rank = key;
    this.rankEl.textContent = place;
    this.rankTotal = total;
    const t = $('rankTotal');
    if (t) t.textContent = '/' + total;
  }

  setSpeed(kmh) {
    const v = Math.round(kmh);
    if (this._last.speed === v) return;
    this._last.speed = v;
    this.speedEl.textContent = v;
    this.speedWrap.classList.toggle('fast', v > 200);
  }

  setDistance(metres) {
    const v = Math.max(0, Math.round(metres / 10) * 10);
    if (this._last.dist === v) return;
    this._last.dist = v;
    this.distEl.textContent = v >= 1000 ? (v / 1000).toFixed(1) + ' كم' : v + ' م';
  }

  setNitro(f) {
    this.nitroEl.style.width = Math.round(f * 100) + '%';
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

  message(text, ms = 1400) {
    this.msgEl.textContent = text;
    this.msgEl.classList.add('show');
    clearTimeout(this._msgTimer);
    if (ms > 0) this._msgTimer = setTimeout(() => this.msgEl.classList.remove('show'), ms);
  }

  clearMessage() {
    this.msgEl.classList.remove('show');
  }

  showResults(place, total, time, best) {
    this.resultPlace.textContent = place;
    $('resultTotal').textContent = total;
    const m = Math.floor(time / 60), s = (time % 60).toFixed(2);
    this.resultTime.textContent = `${m}:${s.padStart(5, '0')}`;
    this.bestEl.textContent = best ? `${Math.floor(best / 60)}:${(best % 60).toFixed(2).padStart(5, '0')}` : '—';
    this.resultsEl.classList.remove('hidden');
    document.body.classList.add('finished');
  }

  hideResults() {
    this.resultsEl.classList.add('hidden');
    document.body.classList.remove('finished');
  }
}
