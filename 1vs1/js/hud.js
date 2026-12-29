// DOM based HUD + canvas minimap.
const $ = id => document.getElementById(id);

export class HUD {
  constructor(world) {
    this.el = $('hud');
    this.ch = $('crosshair');
    this.chParts = { t: this.ch.querySelector('.t'), b: this.ch.querySelector('.b'), l: this.ch.querySelector('.l'), r: this.ch.querySelector('.r') };
    this.hm = $('hitmarker');
    this.vig = $('vignette');
    this.dmgdir = $('dmgdir');
    this.mag = $('mag'); this.reserve = $('reserve'); this.wname = $('wname'); this.hint = $('hint');
    this.hpfill = $('hpfill');
    this.center = $('center-msg'); this.sub = $('sub-msg');
    this.tag = $('enemy-tag');
    this.hmT = 0; this.dmgT = 0; this.msgT = 0;
    this.flashEl = $('flashout'); this.after = $('afterimage');
    this.blindT = 0; this.blindDur = 0; this.blindAmt = 0;
    this.dmgAngle = 0;
    this.cache = {};

    // minimap background pre-rendered
    this.mm = $('minimap');
    this.mctx = this.mm.getContext('2d');
    const scale = 6; // px per metre in the offscreen map
    this.mmScale = scale;
    const W = 120, H = 90;
    const off = document.createElement('canvas');
    off.width = W * scale; off.height = H * scale;
    const g = off.getContext('2d');
    g.fillStyle = 'rgba(70,74,70,0.55)';
    g.fillRect(0, 0, off.width, off.height);
    for (const f of world.footprints) {
      g.fillStyle = f.h > 2.2 ? 'rgba(220,220,210,0.85)' : 'rgba(170,170,160,0.65)';
      g.fillRect((f.x0 + W / 2) * scale, (f.z0 + H / 2) * scale, (f.x1 - f.x0) * scale, (f.z1 - f.z0) * scale);
    }
    this.mmBg = off; this.mmW = W; this.mmH = H;
  }

  show(v) { this.el.classList.toggle('hidden', !v); }
  setDead(v) { this.el.classList.toggle('dead', v); }

  _set(key, el, prop, val) {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    el[prop] = val;
  }

  ammo(a) {
    this._set('mag', this.mag, 'textContent', String(a.mag));
    this._set('res', this.reserve, 'textContent', String(a.reserve));
    this._set('wn', this.wname, 'textContent', a.name);
    this.mag.classList.toggle('low', a.mag <= Math.ceil(a.max * 0.25));
    const hint = a.reloading ? 'RELOADING…' : a.mag === 0 && a.reserve === 0 ? 'NO AMMO' : a.mag <= Math.ceil(a.max * 0.25) ? 'PRESS R TO RELOAD' : '';
    this._set('hint', this.hint, 'textContent', hint);
  }

  health(hp, sinceDamage) {
    this._set('hp', this.hpfill.style, 'width', hp.toFixed(0) + '%');
    this.hpfill.classList.toggle('low', hp < 40);
    // CoD-style blood vignette scaled by missing health
    const miss = 1 - hp / 100;
    const pulse = sinceDamage < 0.25 ? (0.25 - sinceDamage) * 2 : 0;
    this.vig.style.opacity = Math.min(1, miss * 1.15 + pulse).toFixed(2);
  }

  crosshair(spreadPx, visible) {
    const g = Math.max(4, spreadPx);
    this.chParts.t.style.top = (-g - 9) + 'px';
    this.chParts.b.style.top = g + 'px';
    this.chParts.l.style.left = (-g - 9) + 'px';
    this.chParts.r.style.left = g + 'px';
    this.ch.style.opacity = visible ? 1 : 0;
  }

  hitmarker(kill) {
    this.hmT = kill ? 0.45 : 0.22;
    this.hm.classList.toggle('kill', kill);
    this.hm.style.opacity = 1;
  }

  damageFrom(angle) {
    this.dmgAngle = angle;
    this.dmgT = 1.2;
  }

  message(text, sub = '', dur = 2.5) {
    this.center.textContent = text;
    this.sub.textContent = sub;
    this.msgT = dur;
  }

  killfeed(killerIsYou, killer, victim, weapon, head) {
    const d = document.createElement('div');
    d.innerHTML = `<span class="${killerIsYou ? 'y' : 'e'}"></span><span class="w"></span><span class="${killerIsYou ? 'e' : 'y'}"></span>`;
    d.children[0].textContent = killer;
    d.children[1].textContent = `[${weapon}${head ? ' ✛' : ''}]`;
    d.children[2].textContent = victim;
    const kf = $('killfeed');
    kf.prepend(d);
    while (kf.children.length > 5) kf.lastChild.remove();
    setTimeout(() => d.remove(), 5200);
  }

  score(you, enemy, enemyName, limit) {
    this._set('sy', $('sc-you'), 'textContent', String(you));
    this._set('se', $('sc-enemy'), 'textContent', String(enemy));
    this._set('en', $('enemy-name'), 'textContent', enemyName);
    this._set('lim', $('limit'), 'textContent', `FIRST TO ${limit}`);
  }

  timer(sec) {
    sec = Math.max(0, Math.ceil(sec));
    this._set('tm', $('timer'), 'textContent', `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
  }

  net(text) { this._set('net', $('netinfo'), 'textContent', text); }

  enemyTag(name, visible) {
    this._set('tagn', this.tag, 'textContent', name);
    this.tag.style.opacity = visible ? 1 : 0;
  }

  nades(frag, flash, held, cookLeft, under = false) {
    for (const [k, n] of [['frag', frag], ['flash', flash]]) {
      const el = $('nade-' + k);
      this._set('n' + k, el.querySelector('b'), 'textContent', String(n));
      el.classList.toggle('empty', n <= 0 && held !== k);
      el.classList.toggle('held', held === k);
    }
    const cook = $('cook');
    const mode = under ? 'UNDERHAND' : 'OVERHAND · RMB UNDERHAND';
    const txt = held === 'frag' ? `COOKING ${Math.max(0, cookLeft).toFixed(1)}s · ${mode}` : held === 'flash' ? `FLASH · ${mode}` : '';
    this._set('cook', cook, 'textContent', txt);
    cook.classList.toggle('danger', held === 'frag' && cookLeft < 1.2);
  }

  // Flashbanged: full white for most of the duration, then the frozen
  // afterimage of the moment it went off fades out last.
  flash(amount, dur, source) {
    if (amount <= 0) return;
    if (source) {
      const c = this.after;
      c.width = Math.max(1, Math.floor(innerWidth / 2)); c.height = Math.max(1, Math.floor(innerHeight / 2));
      try { c.getContext('2d').drawImage(source, 0, 0, c.width, c.height); } catch {}
    }
    if (amount >= this.blindAmt * (this.blindT / Math.max(this.blindDur, 1e-3))) {
      this.blindAmt = amount; this.blindDur = dur; this.blindT = dur;
    }
  }

  clearFlash() { this.blindT = 0; this.flashEl.style.opacity = 0; this.after.style.opacity = 0; }

  update(dt, playerYaw) {
    if (this.blindT > 0) {
      this.blindT = Math.max(0, this.blindT - dt);
      const k = this.blindT / this.blindDur; // 1 -> 0
      // white holds near full, then drops off quickly; the afterimage lingers
      const white = Math.min(1, this.blindAmt * 1.4) * Math.min(1, k * 2.2);
      this.flashEl.style.opacity = white.toFixed(3);
      this.after.style.opacity = (Math.min(0.85, this.blindAmt) * Math.min(1, k * 1.3)).toFixed(3);
    }
    if (this.hmT > 0) { this.hmT -= dt; this.hm.style.opacity = Math.max(0, Math.min(1, this.hmT * 6)); }
    if (this.dmgT > 0) {
      this.dmgT -= dt;
      this.dmgdir.style.opacity = Math.max(0, Math.min(1, this.dmgT));
      this.dmgdir.style.transform = `rotate(${playerYaw - this.dmgAngle}rad)`;
    }
    if (this.msgT > 0) {
      this.msgT -= dt;
      if (this.msgT <= 0) { this.center.textContent = ''; this.sub.textContent = ''; }
    }
  }

  minimap(px, pz, yaw, enemy) {
    const c = this.mctx, S = this.mm.width, R = S / 2;
    const view = 38; // metres radius shown
    const k = R / view;
    c.clearRect(0, 0, S, S);
    c.save();
    c.beginPath(); c.arc(R, R, R - 1, 0, 7); c.clip();
    c.fillStyle = 'rgba(30,34,30,0.6)'; c.fillRect(0, 0, S, S);
    c.translate(R, R);
    c.rotate(yaw);
    c.scale(k / this.mmScale, k / this.mmScale);
    c.translate(-(px + this.mmW / 2) * this.mmScale, -(pz + this.mmH / 2) * this.mmScale);
    c.drawImage(this.mmBg, 0, 0);
    c.restore();
    // enemy dot (only when they fired recently, like an unsuppressed weapon)
    if (enemy) {
      const dx = enemy.x - px, dz = enemy.z - pz;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const rx = (dx * cs - dz * sn) * k, rz = (dx * sn + dz * cs) * k;
      if (Math.hypot(rx, rz) < R - 6) {
        c.globalAlpha = enemy.alpha;
        c.fillStyle = '#ff3b30';
        c.beginPath(); c.arc(R + rx, R + rz, 5, 0, 7); c.fill();
        c.globalAlpha = 1;
      }
    }
    // player arrow
    c.fillStyle = '#ffd34d';
    c.beginPath(); c.moveTo(R, R - 8); c.lineTo(R + 6, R + 6); c.lineTo(R, R + 3); c.lineTo(R - 6, R + 6); c.closePath(); c.fill();
    // view cone
    c.fillStyle = 'rgba(255,255,255,0.07)';
    c.beginPath(); c.moveTo(R, R); c.arc(R, R, R, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); c.closePath(); c.fill();
  }
}
