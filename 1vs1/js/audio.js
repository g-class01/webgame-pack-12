// Fully synthesized sound effects (no audio files), with HRTF 3D positioning.
import * as THREE from 'three';

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3();

export class Sound {
  constructor() {
    this.ctx = null;
    this.volume = 0.7;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14; this.comp.ratio.value = 6; this.comp.attack.value = 0.002; this.comp.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    // hearing: a lowpass that clamps down after a flashbang or a close blast
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 20000;
    this.master.connect(this.muffle).connect(this.comp).connect(ctx.destination);

    // reverb send with a generated impulse response (outdoor slap + tail)
    this.reverb = ctx.createConvolver();
    const len = ctx.sampleRate * 2.2, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate;
        let v = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
        if (t > 0.08 && t < 0.1) v *= 3; // wall slap
        d[i] = v * 0.6;
      }
    }
    this.reverb.buffer = ir;
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.35;
    this.reverb.connect(this.reverbGain).connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  updateListener(camera) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    camera.getWorldPosition(_v);
    camera.getWorldDirection(_f);
    _u.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const t = this.ctx.currentTime;
    if (L.positionX) {
      L.positionX.setValueAtTime(_v.x, t); L.positionY.setValueAtTime(_v.y, t); L.positionZ.setValueAtTime(_v.z, t);
      L.forwardX.setValueAtTime(_f.x, t); L.forwardY.setValueAtTime(_f.y, t); L.forwardZ.setValueAtTime(_f.z, t);
      L.upX.setValueAtTime(_u.x, t); L.upY.setValueAtTime(_u.y, t); L.upZ.setValueAtTime(_u.z, t);
    } else {
      L.setPosition(_v.x, _v.y, _v.z);
      L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z);
    }
  }

  // output node: positional (panner) or direct, plus reverb send
  _out(pos, send = 0.25, ref = 4) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    if (pos) {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = ref;
      p.rolloffFactor = 1.1;
      p.maxDistance = 300;
      p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
      g.connect(p).connect(this.master);
    } else {
      g.connect(this.master);
    }
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      g.connect(s).connect(this.reverb);
    }
    return g;
  }

  _noise(dest, t, dur, type, freq, q = 0.7, gain = 1, attack = 0.001, decay = dur) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true; // long sounds (explosions) outlast the 2 s noise buffer
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 1.5, attack + decay + 0.05);
    return f;
  }

  _tone(dest, t, type, f0, f1, dur, gain) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }

  gunshot(kind, pos = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const far = pos ? _v.set(pos.x, pos.y, pos.z).distanceTo(this._listenerPos()) : 0;
    const out = this._out(pos, pos ? 0.6 + Math.min(far / 40, 1) : 0.35, 6);
    const pistol = kind === 'pistol';
    const v = pos ? 1.6 : 1;
    const r = 0.92 + Math.random() * 0.16;
    // supersonic crack
    this._noise(out, t, 0.06, 'highpass', 2500 * r, 0.5, 0.9 * v, 0.0008, 0.05);
    // muzzle blast body
    this._noise(out, t, 0.25, 'lowpass', (pistol ? 2600 : 1900) * r, 0.9, 1.4 * v, 0.001, pistol ? 0.16 : 0.22);
    this._noise(out, t, 0.4, 'bandpass', 420 * r, 1.2, 0.9 * v, 0.003, 0.32);
    // low thump
    this._tone(out, t, 'sine', pistol ? 180 : 140, 40, 0.16, 1.2 * v);
    // mechanism
    if (!pos) this._noise(out, t + 0.035, 0.03, 'bandpass', pistol ? 3200 : 4200, 6, 0.25, 0.001, 0.025);
  }

  _listenerPos() {
    const L = this.ctx.listener;
    return L.positionX ? _u.set(L.positionX.value, L.positionY.value, L.positionZ.value) : _u.set(0, 0, 0);
  }

  footstep(pos = null, loud = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const out = this._out(pos, 0.08, 2.5);
    const r = 0.8 + Math.random() * 0.4;
    this._noise(out, t, 0.08, 'bandpass', 900 * r, 1.4, 0.35 * loud, 0.002, 0.07);
    this._noise(out, t + 0.012, 0.12, 'lowpass', 300 * r, 1, 0.5 * loud, 0.002, 0.09);
    this._noise(out, t + 0.03, 0.06, 'highpass', 4000 * r, 0.7, 0.08 * loud, 0.002, 0.05); // gravel
  }

  land() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0.05);
    this._noise(out, t, 0.18, 'lowpass', 400, 1, 0.9, 0.002, 0.15);
    this._noise(out, t, 0.1, 'bandpass', 1200, 1, 0.3, 0.002, 0.08);
  }

  click(freq = 3000, gain = 0.3, delay = 0, pos = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay, out = this._out(pos, 0.03, 2);
    this._noise(out, t, 0.04, 'bandpass', freq, 5, gain, 0.001, 0.035);
    this._tone(out, t, 'square', freq / 3, freq / 5, 0.02, gain * 0.15);
  }

  reload(kind, dur) {
    // mag out, mag in, bolt/slide
    this.click(1800, 0.35, 0.15 * dur);
    this.click(2400, 0.45, 0.55 * dur);
    this.click(1400, 0.5, 0.6 * dur);
    this.click(kind === 'pistol' ? 3500 : 2800, 0.5, 0.85 * dur);
  }

  dryFire() { this.click(5000, 0.25); }
  swap() { this.click(2200, 0.2); this.click(1500, 0.2, 0.12); }

  hitmarker(kill = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0);
    this._noise(out, t, 0.04, 'bandpass', kill ? 2600 : 3800, 8, 0.6, 0.001, 0.03);
    this._tone(out, t, 'triangle', kill ? 1300 : 2200, kill ? 1200 : 2000, 0.05, 0.2);
    if (kill) { this._tone(out, t + 0.07, 'sine', 880, 870, 0.25, 0.25); this._tone(out, t + 0.07, 'sine', 1320, 1310, 0.25, 0.12); }
  }

  hurt() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0);
    this._noise(out, t, 0.2, 'lowpass', 500, 1, 0.9, 0.003, 0.18);
    this._tone(out, t, 'sine', 90, 50, 0.2, 0.6);
  }

  // bullet snapping past your head
  whiz(pos) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(pos, 0.05, 1);
    const f = this._noise(out, t, 0.12, 'bandpass', 5000, 3, 0.9, 0.003, 0.1);
    f.frequency.exponentialRampToValueAtTime(1500, t + 0.12);
  }

  impact(pos, surface) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(pos, 0.05, 2);
    if (surface === 'metal') { this._tone(out, t, 'triangle', 2400 + Math.random() * 1500, 900, 0.12, 0.15); this._noise(out, t, 0.05, 'highpass', 3000, 1, 0.3, 0.001, 0.04); }
    else if (surface === 'flesh') this._noise(out, t, 0.08, 'lowpass', 700, 1, 0.6, 0.001, 0.07);
    else this._noise(out, t, 0.07, 'bandpass', 1600, 1.2, 0.35, 0.001, 0.06);
  }

  heartbeat() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0);
    this._tone(out, t, 'sine', 60, 40, 0.12, 0.5);
    this._tone(out, t + 0.18, 'sine', 55, 38, 0.12, 0.35);
  }

  // gravel scrape for slides
  slide() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0.05);
    const f = this._noise(out, t, 0.7, 'bandpass', 1400, 0.8, 0.45, 0.02, 0.65);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.7);
    this._noise(out, t, 0.6, 'lowpass', 300, 1, 0.35, 0.02, 0.55);
  }

  // hands slapping the ledge + cloth rustle + effort
  mantle(rise = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0.05);
    this._noise(out, t, 0.06, 'bandpass', 900, 1.5, 0.5, 0.002, 0.05);
    this._noise(out, t + 0.03, 0.08, 'lowpass', 350, 1, 0.5, 0.003, 0.07);
    this._noise(out, t + 0.05, 0.35, 'bandpass', 2400, 0.6, 0.12, 0.05, 0.3); // cloth
    if (rise > 1) this._noise(out, t + 0.12, 0.2, 'bandpass', 500, 2, 0.15, 0.03, 0.18); // grunt-ish
  }

  // ---------------------------------------------------------------- grenades
  pin() {
    if (!this.ctx) return;
    this.click(3800, 0.35);
    this.click(2600, 0.25, 0.06);
    const t = this.ctx.currentTime, out = this._out(null, 0.02);
    this._tone(out, t + 0.08, 'triangle', 5200, 4800, 0.12, 0.05); // ring sliding off the pin
  }

  // spoon flying off as it leaves the hand
  spoon(pos = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(pos, 0.05, 2);
    this._tone(out, t, 'triangle', 3100, 2700, 0.18, 0.08);
    this._noise(out, t, 0.05, 'bandpass', 2400, 3, 0.15, 0.001, 0.04);
  }

  nadeBounce(pos, kind, speed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(pos, 0.08, 3);
    const g = Math.min(1, speed / 10);
    const f = kind === 'frag' ? 1500 : 2300;
    this._tone(out, t, 'triangle', f * (0.9 + Math.random() * 0.2), f * 0.7, 0.09, 0.22 * g);
    this._noise(out, t, 0.06, 'bandpass', f * 1.6, 2, 0.4 * g, 0.001, 0.05);
    this._noise(out, t, 0.05, 'lowpass', 500, 1, 0.3 * g, 0.001, 0.04);
  }

  explosion(pos) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(pos, 0.7, 14);
    this._noise(out, t, 0.12, 'bandpass', 1400, 0.8, 2.2, 0.001, 0.1);     // crack
    this._noise(out, t, 1.8, 'lowpass', 220, 0.9, 2.6, 0.003, 1.7);          // body
    this._tone(out, t, 'sine', 70, 28, 0.9, 1.6);                             // thump
    this._noise(out, t + 0.05, 0.6, 'bandpass', 600, 0.7, 0.7, 0.01, 0.55);
    for (let i = 0; i < 6; i++) this._noise(out, t + 0.25 + Math.random() * 0.9, 0.05, 'highpass', 3000, 0.8, 0.12, 0.001, 0.04); // debris
  }

  flashbang(pos) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(pos, 0.6, 16);
    this._noise(out, t, 0.07, 'highpass', 1800, 0.7, 2.6, 0.0005, 0.06);   // sharp bang
    this._noise(out, t, 0.6, 'bandpass', 900, 0.6, 1.4, 0.002, 0.55);
    this._tone(out, t, 'sine', 120, 50, 0.4, 0.9);
  }

  // ears ringing + everything muffled, recovering over `dur` seconds
  deafen(amount, dur) {
    if (!this.ctx || amount <= 0) return;
    const t = this.ctx.currentTime, f = this.muffle.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(250, 20000 * (1 - amount)), t);
    f.linearRampToValueAtTime(Math.max(600, 3000 * (1 - amount)), t + dur * 0.6);
    f.exponentialRampToValueAtTime(20000, t + dur);
    const g = this.ctx.createGain();
    g.connect(this.comp); // bypasses the muffle: the ringing is inside your head
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(3600 + Math.random() * 300, t);
    o.frequency.linearRampToValueAtTime(3400, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12 * amount * this.volume, t + 0.05);
    g.gain.setValueAtTime(0.12 * amount * this.volume, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g);
    o.start(t); o.stop(t + dur + 0.1);
  }

  beep(freq = 880, dur = 0.15) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._out(null, 0);
    this._tone(out, t, 'sine', freq, freq, dur, 0.25);
  }
}
