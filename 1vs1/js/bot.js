// Offline practice opponent. It talks to the game through the same message
// interface as a real WebRTC peer, so the whole netcode path gets exercised.
//
// It plays by human rules. It only knows where you are if it can see you
// (after a short spotting delay) or hears you, and a sound only gives it a
// rough bearing that gets worse with distance and through walls. It finds its
// way with a nav grid, takes cover that actually hides it, holds or re-peeks
// angles, flanks along routes that stay out of your sight, and retreats to
// reload or recover health. Its aim is a spring that has to track you, and every bullet is
// traced against your hitbox, so it misses for real reasons: lag, movement,
// recoil and distance. It carries one frag and one flashbang per life: frags
// to flush you out of cover, flashes before pushing, and it runs from your
// frags and gets blinded by your flashes like anyone else.
import * as THREE from 'three';
import { Body, STAND_H, CROUCH_H, GRAVITY } from './physics.js';
import { WEAPONS } from './weapon.js';
import { NavGrid } from './nav.js';
import { NadeSim, NADE, THROW_SPEED, predict, throwVelocity, fragDamage, flashAmount, blindTime } from './grenades.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3(), _f = new THREE.Vector3();

const MEMORY = 10;                                 // seconds an unconfirmed threat stays relevant
const SHOT_RANGE = { ar: 150, pistol: 110 };       // how far a gunshot carries
const STEP_RANGE = { sprint: 30, slide: 22, walk: 14 };
const REGEN_DELAY = 4.5, REGEN_RATE = 38;          // same rules as the player
const SPEED = { sprint: 6.2, jog: 4.4, walk: 3.3, sneak: 2.0, strafe: 3.7 };

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const yawTo = (fx, fz, tx, tz) => Math.atan2(-(tx - fx), -(tz - fz)); // facing convention: -Z forward
const hdist = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const dirFrom = (yaw, pitch, out) => out.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));

// Closest approach between a ray (o + d*s, s in [0,len]) and a vertical
// segment at (x, z) from y0 to y1. Returns [distance, s].
function rayToVSeg(o, d, len, x, y0, y1, z) {
  const H = y1 - y0;
  const wx = o.x - x, wy = o.y - y0, wz = o.z - z;
  const b = d.y, dw = d.x * wx + d.y * wy + d.z * wz, ew = wy;
  const den = 1 - b * b;
  let t = den < 1e-6 ? ew : (ew - b * dw) / den;
  t = clamp(t, 0, H);
  const s = clamp(t * b - dw, 0, len);
  t = clamp(ew + s * b, 0, H);
  return [Math.hypot(wx + d.x * s, wy + d.y * s - t, wz + d.z * s), s];
}

export class BotPeer {
  constructor(world, getPlayer, clock = () => performance.now() / 1000) {
    this.world = world;
    this.getPlayer = getPlayer; // () => { pos, alive, crouching, speed, yaw, sprinting, sliding, grounded }
    this.clock = clock;         // game clock (stops while practice is paused)
    this.isHost = true;
    this.connected = true;
    this.rtt = 0;
    this.onMessage = () => {};
    this.body = new Body(world);
    this.ray = new THREE.Raycaster();
    this.nav = world.nav || (world.nav = new NavGrid(world));
    this.near = (x, z) => this.nav._near(x, z);
    // its own copy of every grenade in play, like a second client would have
    this.nades = new NadeSim(world);
    this.nades.onExplode = g => this._blast(g);
    this.pVel = new THREE.Vector3();
    this.pPrev = new THREE.Vector3();
    this.lastSeenPos = new THREE.Vector3();
    this.lastCheck = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.hp = 100;
    this.alive = false;
    this.deadAt = 0;
    this.lastHurt = -99;
    this.yaw = 0; this.pitch = 0; this.yawV = 0; this.pitchV = 0;
    this.tYawPrev = null; this.tYawRate = 0;
    this.mag = 30; this.reloadUntil = 0;
    this.nextShot = 0; this.burst = 0; this.burstLen = 0; this.pauseUntil = 0;
    this.contact = false; this.spotT = 0; this.spotNeed = 0; this.contactT = 0; this.firstShotAt = 0;
    this.lastSeenT = -99; this.aimHead = false; this.wantRetreat = false;
    this.alert = null;      // { pos, t, reactAt, urgency, kind, handled }
    this.enemyHint = null;  // where the enemy was last believed to be, for hunting
    this.lastShot = null;
    this.plan = null; this.route = null;
    this.strafe = 0; this.strafeT = 0; this.fightCrouch = false;
    this.crouch = 0;
    this.stuckT = 0; this.stuckN = 0;
    this.glanceNext = 0; this.glanceUntil = 0; this.glanceYaw = 0;
    this.coverCheckT = 0;
    this.stepT = 0;
    this.havePrev = false;
    this.frag = 1; this.flash = 1;
    this.blindUntil = 0; this.nadeEvalAt = 0; this.avoid = null;
    this.started = false;
  }

  // ----- peer interface -----
  send(msg) {
    const now = this.clock();
    if (msg.t === 'hit' && this.alive) {
      this.hp -= msg.dmg;
      this.lastHurt = now;
      if (this.hp <= 0) {
        this.alive = false;
        this.deadAt = now;
        this.contact = false;
        this.alert = this.plan = this.route = null;
        this._emit({ t: 'die', head: msg.part === 'head', w: msg.w });
        return;
      }
      // flinch: aim punch and a short hesitation before the next shot
      this.pitchV += rand(1.2, 2.4);
      this.yawV += rand(-1.3, 1.3);
      this.nextShot = Math.max(this.nextShot, now + rand(0.1, 0.2));
      // you can feel which side a round came from, not exactly where the shooter is
      const src = this.lastShot && now - this.lastShot.t < 0.25
        ? _f.copy(this.lastShot.o).setY(this.lastShot.o.y - 1.45)
        : _f.set(msg.from[0], 0, msg.from[1]);
      this._alarm(this._estimate(src, 0.1, 0.25), 3, 'hit', now, rand(0.1, 0.22));
      if (this.contact && this.hp < 40 && Math.random() < 0.6) this.wantRetreat = true;
    } else if (msg.t === 'shot' && this.alive) {
      this.lastShot = { o: new THREE.Vector3().fromArray(msg.o), t: now };
      if (!this.contact) this._hearShot(msg, now);
    } else if (msg.t === 'nade') {
      this.nades.spawn(msg.k, msg.o, msg.v, msg.f, 'enemy');
      // the pin and spoon give the thrower away up close
      const o = _f.fromArray(msg.o);
      if (this.alive && !this.contact && hdist(o, this.body.pos) < 22) this._alarm(this._estimate(o.setY(o.y - 1.5), 0.2, 0.3), 2, 'shot', now, rand(0.3, 0.6));
    } else if (msg.t === 'start') {
      this.started = true;
    }
  }
  sendFast() {}
  close() { this.connected = false; }
  _emit(m) { setTimeout(() => this.onMessage(m), 0); }

  spawn(s) {
    this.body.pos.set(s.x, 0, s.z);
    this.body.vel.set(0, 0, 0);
    this.yaw = s.yaw; this.pitch = 0; this.yawV = this.pitchV = 0;
    this.tYawPrev = null; this.tYawRate = 0;
    this.hp = 100;
    this.alive = true;
    this.mag = 30; this.reloadUntil = 0;
    this.contact = false; this.spotT = 0;
    this.alert = this.plan = this.route = null;
    this.burst = 0;
    this.crouch = 0;
    this.havePrev = false;
    this.frag = 1; this.flash = 1;
    this.blindUntil = 0; this.avoid = null;
  }

  // ================================================================ grenades
  // A grenade went off in our copy of the world: take our own damage / flash.
  _blast(g) {
    if (!this.alive) return;
    const now = this.clock(), b = this.body;
    if (g.kind === 'frag') {
      const dmg = fragDamage(this.world, g.pos, b.pos, this.crouch > 0.5);
      if (dmg > 0) {
        this.hp -= dmg;
        this.lastHurt = now;
        this.pitchV += rand(1.5, 3); this.yawV += rand(-2, 2);
        if (this.hp <= 0) {
          this.alive = false;
          this.deadAt = now;
          this.contact = false;
          this.alert = this.plan = this.route = null;
          this._emit({ t: 'die', head: false, w: 'FRAG', self: g.owner === 'me' });
          return;
        }
      }
      if (g.owner === 'enemy' && hdist(g.pos, b.pos) < 30 && !this.contact) this._alarm(this._estimate(g.pos, 0.15, 0.2), 2, 'shot', now, rand(0.2, 0.4));
    } else {
      const eye = this._eye(new THREE.Vector3());
      const a = flashAmount(this.world, g.pos, eye, dirFrom(this.yaw, this.pitch, new THREE.Vector3()));
      if (a > 0.05) {
        const dur = blindTime(a) * 0.9;
        this.blindUntil = Math.max(this.blindUntil, now + dur);
        const recent = now - this.lastSeenT < 1.5 && hdist(this.lastSeenPos, b.pos) < 18;
        const threat = this.alert ? this.alert.pos.clone() : g.pos.clone();
        this.contact = false; this.spotT = 0;
        this._setPlan({ kind: 'blind', until: now + dur, threat, spray: recent && Math.random() < 0.7 });
      }
    }
  }

  // Notice live grenades: run from frags, look away from flashes.
  _watchNades(now) {
    const b = this.body.pos, eye = this._eye(new THREE.Vector3());
    this.avoid = null;
    if (now < this.blindUntil) return;
    for (const g of this.nades.list) {
      const d = g.pos.distanceTo(eye);
      const mine = g.owner === 'me';
      const off = Math.abs(wrap(yawTo(b.x, b.z, g.pos.x, g.pos.z) - this.yaw));
      const noticed = mine || (g.t > 0.3 && off < 1.2 && d < 30 && this.world.lineOfSight(eye, g.pos)) || (g.t > 0.55 && d < 5); // seen, or heard clattering close by
      if (!noticed) continue;
      if (g.kind === 'frag' && d < NADE.frag.radius + 1.5 && !(this.plan && this.plan.kind === 'dodge' && this.plan.nade === g)) {
        const esc = this._findEscape(g);
        if (esc) this._setPlan({ kind: 'dodge', nade: g, ...esc, threat: this.alert ? this.alert.pos.clone() : g.pos.clone() });
        else if (!(this.plan && this.plan.kind === 'evade' && this.plan.away)) this._setPlan({ kind: 'evade', until: now + 1.5, dir: 1, threat: g.pos.clone(), away: true });
      } else if (g.kind === 'flash' && d < NADE.flash.range && NADE.flash.fuse - g.t < 0.9 && this.world.lineOfSight(eye, g.pos)) {
        this.avoid = g; // about to pop: turn away
      }
    }
  }

  // Closest spot out of the blast: far enough, or behind something solid.
  _findEscape(g) {
    const nav = this.nav, b = this.body.pos;
    const start = nav.nearest(b.x, b.y, b.z, 6);
    if (start < 0) return null;
    const c = _e.set(g.pos.x, g.pos.y + 0.15, g.pos.z);
    const nodes = nav.flood(start, 14);
    for (const n of nodes) {
      const cell = nav.cellOf[n];
      if ((cell % nav.nx) % 2 || ((cell / nav.nx) | 0) % 2) continue;
      const x = nav.X[n], y = nav.Y[n], z = nav.Z[n];
      const d = Math.hypot(x - c.x, z - c.z);
      if (d > NADE.frag.radius + 0.8 || (d > 2.5 && !this.world.lineOfSight(c, _d.set(x, y + 0.9, z)) && !this.world.lineOfSight(c, _d.set(x, y + 0.3, z)))) {
        return { spot: nav.pos(n), pts: nav.smooth(nav.trace(n)) };
      }
    }
    return null;
  }

  // Search for a throw (direction, arc, strength) that lands where we want.
  _solveThrow(kind, target, fuse) {
    const b = this.body.pos;
    const eye = this._eye(new THREE.Vector3());
    const yaw0 = yawTo(b.x, b.z, target.x, target.z);
    const aimAt = new THREE.Vector3(target.x, target.y + (kind === 'flash' ? 1.6 : 0.9), target.z);
    const o = new THREE.Vector3(), v = new THREE.Vector3(), dir = new THREE.Vector3(), c = new THREE.Vector3();
    let best = null, be = kind === 'frag' ? 3 : 9;
    for (const dy of [0, -0.22, 0.22]) {
      for (const pitch of [-0.05, 0.12, 0.3, 0.5, 0.7, 0.92]) for (const sk of [0.5, 0.75, 1]) {
        const yaw = yaw0 + dy;
        throwVelocity(yaw, pitch, THROW_SPEED * sk, null, v);
        o.copy(eye).addScaledVector(dirFrom(yaw, pitch, dir), 0.3);
        if (!this.world.lineOfSight(eye, o)) continue;
        const end = predict(this.world, kind, o, v, fuse, this.near);
        const reach = this.world.lineOfSight(c.copy(end).setY(end.y + 0.15), aimAt);
        const d = hdist(end, target);
        // flashes are best popping in the air in the target's face; frags at their feet
        const err = kind === 'frag' ? d + (reach ? 0 : 6) : d * 0.4 + (reach ? 0 : 20) - Math.min(end.y, 2) * 0.5;
        // never throw anything that comes back to land on us
        if (kind === 'frag' && hdist(end, b) < NADE.frag.radius + 1) continue;
        if (err < be) { be = err; best = { yaw, pitch, o: o.toArray().map(n => +n.toFixed(3)), v: v.toArray().map(n => +n.toFixed(3)), fuse: +fuse.toFixed(3), end: end.clone() }; }
      }
      if (best) break; // only try angled throws if the straight one doesn't work
    }
    return best;
  }

  // Decide whether this is a moment for a grenade.
  _considerNade(now, A) {
    if (now < this.nadeEvalAt || this.contact || now < this.blindUntil || (!this.frag && !this.flash)) return;
    this.nadeEvalAt = now + 0.8;
    const pl = this.plan, kind = pl ? pl.kind : null;
    if (!A || now - A.t > 8 || A.kind === 'step') return;
    if (kind === 'throw' || kind === 'flashwait' || kind === 'dodge' || kind === 'blind' || kind === 'evade' || (kind === 'cover' && !pl.arrived)) return;
    const b = this.body.pos, d = hdist(b, A.pos);
    const exposed = this.world.lineOfSight(this._eye(new THREE.Vector3()), new THREE.Vector3(A.pos.x, A.pos.y + 1.2, A.pos.z));
    // they're tucked behind cover: flush them out
    if (this.frag && d > 9 && d < 32 && !exposed && Math.random() < 0.4) {
      const cook = d > 18 ? rand(0.55, 0.9) : rand(0.9, 1.5);
      const s = this._solveThrow('frag', A.pos, NADE.frag.fuse - cook);
      if (s) { this._setPlan({ kind: 'throw', nk: 'frag', ...s, at: now + cook, threat: A.pos.clone() }); return; }
    }
    // about to push them: blind them first
    if (this.flash && d > 6 && d < 26 && (kind === 'investigate' || kind === 'hold' || kind === 'peek' || kind === 'cover') && Math.random() < 0.35) {
      const s = this._solveThrow('flash', A.pos, NADE.flash.fuse);
      if (s) this._setPlan({ kind: 'throw', nk: 'flash', ...s, at: now + rand(0.45, 0.6), threat: A.pos.clone() });
    }
  }

  _throw(pl, now) {
    this[pl.nk]--;
    const msg = { t: 'nade', k: pl.nk, o: pl.o, v: pl.v, f: pl.fuse };
    this.nades.spawn(pl.nk, pl.o, pl.v, pl.fuse, 'me');
    this._emit(msg);
    if (pl.nk === 'flash') this._setPlan({ kind: 'flashwait', until: now + pl.fuse + 0.12, pop: pl.end, threat: pl.threat });
    else this._setPlan({ kind: 'hold', until: now + pl.fuse + rand(0.8, 1.6), at: pl.threat, threat: pl.threat, crouch: false });
  }

  // =================================================================== senses
  _eye(out) {
    const b = this.body;
    return out.set(b.pos.x, b.pos.y + STAND_H - 0.15 - this.crouch * 0.55, b.pos.z);
  }

  // A noisy guess of where a sound came from (feet position, snapped to the
  // map). Humans get bearing to within ~10-20 degrees and judge distance badly.
  _estimate(src, angSd, distSd) {
    const b = this.body.pos;
    const dx = src.x - b.x, dz = src.z - b.z;
    const d = Math.hypot(dx, dz);
    const ang = Math.atan2(dx, dz) + gauss() * angSd;
    const de = Math.max(1.5, d * (1 + gauss() * distSd));
    const x = b.x + Math.sin(ang) * de, z = b.z + Math.cos(ang) * de;
    const y = Math.max(0, src.y + gauss() * 0.3 * Math.min(1, d / 30));
    const n = this.nav.nearest(x, y, z, 24);
    return n >= 0 ? this.nav.pos(n) : new THREE.Vector3(x, 0, z);
  }

  // Newer or more urgent information replaces older, vaguer information.
  _alarm(pos, urgency, kind, now, delay) {
    const A = this.alert;
    if (A && now - A.t < 1.5 && A.urgency > urgency) return;
    const reactAt = A && !A.handled && now < A.reactAt ? A.reactAt : now + delay;
    this.alert = { pos, t: now, reactAt, urgency, kind, handled: false };
    this.enemyHint = { pos: pos.clone(), t: now };
  }

  _hearShot(msg, now) {
    const o = _c.fromArray(msg.o), e = _d.fromArray(msg.e);
    const eye = this._eye(_e);
    const dist = eye.distanceTo(o);
    if (dist > (SHOT_RANGE[msg.w] || 130)) return;
    const src = _f.set(o.x, o.y - 1.45, o.z);

    // bullet cracking past or smacking into cover nearby: unmistakable direction
    const seg = _b.subVectors(e, o);
    const len = seg.length() || 1;
    seg.divideScalar(len);
    const along = clamp(_a.subVectors(eye, o).dot(seg), 0, len);
    const miss = _a.copy(o).addScaledVector(seg, along).distanceTo(eye);
    if (miss < 2.5 || e.distanceTo(eye) < 3) {
      this._alarm(this._estimate(src, 0.12, 0.3), 3, 'whiz', now, rand(0.16, 0.3));
      return;
    }
    // just the report: muffled and reflected through walls, much vaguer
    const clear = this.world.lineOfSight(eye, o);
    const k = Math.min(1, dist / 80);
    const angSd = clear ? 0.08 + 0.12 * k : 0.25 + 0.2 * k;
    this._alarm(this._estimate(src, angSd, clear ? 0.2 : 0.4), dist < 25 ? 2 : 1, 'shot', now, rand(0.25, 0.5) + k * 0.2);
  }

  _hearSteps(P, now, dt) {
    this.stepT -= dt;
    if (this.stepT > 0) return;
    this.stepT = 0.4;
    if (!P.alive || P.grounded === false || P.crouching || P.speed < 1.2) return;
    let range = P.sliding ? STEP_RANGE.slide : P.sprinting ? STEP_RANGE.sprint : STEP_RANGE.walk;
    if (Math.hypot(this.body.vel.x, this.body.vel.z) > 3.5) range *= 0.7; // own footsteps mask quiet sounds
    const eye = this._eye(_e);
    const feet = _f.set(P.pos.x, P.pos.y + 0.3, P.pos.z);
    const dist = eye.distanceTo(feet);
    if (dist > range) return;
    if (!this.world.lineOfSight(eye, feet) && dist > range * 0.6) return;
    if (this.alert && now - this.alert.t < 1 && this.alert.urgency >= 2) return;
    this._alarm(this._estimate(P.pos, 0.2 + dist / range * 0.25, 0.35), dist < 8 ? 2 : 1, 'step', now, rand(0.3, 0.6));
  }

  // How long it takes to notice someone who just came into view.
  _noticeTime(hor, off, P, now) {
    let t = rand(0.12, 0.24) + hor / 140;
    if (off > 0.6) t += 0.18;                       // peripheral vision
    if (P.crouching && P.speed < 1) t += 0.15;      // still and low is hard to pick out
    if (P.speed > 4) t -= 0.05;                     // movement catches the eye
    const A = this.alert, b = this.body.pos;
    if (A && now - A.t < MEMORY && Math.abs(wrap(yawTo(b.x, b.z, P.pos.x, P.pos.z) - yawTo(b.x, b.z, A.pos.x, A.pos.z))) < 0.4) t -= 0.12; // expected
    return Math.max(0.06, t);
  }

  _exposedTo(eye) {
    const b = this.body.pos;
    return this.world.lineOfSight(eye, _d.set(b.x, b.y + 1.6 - this.crouch * 0.55, b.z)) || this.world.lineOfSight(eye, _d.set(b.x, b.y + 0.9, b.z));
  }

  // ================================================================ tactics
  _setPlan(p) {
    this.plan = p;
    this.route = p.pts ? { pts: p.pts, i: p.pts.length > 1 ? 1 : 0, goal: p.spot || p.goal } : null;
    this.stuckN = 0;
  }

  // Nearby reachable spot hidden from `threat`. Low cover (hidden only when
  // crouched) is preferred because the bot can pop up and fight from it.
  _findCover(threat, maxCost, lowOnly = false) {
    const nav = this.nav, b = this.body.pos;
    const start = nav.nearest(b.x, b.y, b.z, 6);
    if (start < 0) return null;
    const eye = _e.set(threat.x, threat.y + 1.5, threat.z);
    const nodes = nav.flood(start, maxCost);
    const myDist = Math.hypot(b.x - threat.x, b.z - threat.z);
    const p = _d;
    let best = -1, bs = Infinity, bestLow = false;
    for (const n of nodes) {
      const c = nav.cellOf[n];
      if ((c % nav.nx) % 2 || ((c / nav.nx) | 0) % 2) continue; // thin out the candidates
      const x = nav.X[n], y = nav.Y[n], z = nav.Z[n];
      const td = Math.hypot(x - threat.x, z - threat.z);
      if (td < 5) continue;
      if (this.world.lineOfSight(eye, p.set(x, y + 1.1, z))) continue;  // crouched head
      if (this.world.lineOfSight(eye, p.set(x, y + 0.6, z))) continue;  // body
      const low = this.world.lineOfSight(eye, p.set(x, y + 1.65, z));
      if (lowOnly && !low) continue;
      const score = nav.g[n] + Math.max(0, myDist - td) * 1.5 + (nav.wide[n] ? 0 : 0.6) - (low ? 1 : 0);
      if (score < bs) { bs = score; best = n; bestLow = low; }
    }
    if (best < 0) return null;
    return { spot: nav.pos(best), low: bestLow, pts: nav.smooth(nav.trace(best)) };
  }

  // Closest spot from which the threat area can be seen again.
  _findPeek(threat, maxCost) {
    const nav = this.nav, b = this.body.pos;
    const start = nav.nearest(b.x, b.y, b.z, 6);
    if (start < 0) return null;
    const tgt = _e.set(threat.x, threat.y + 1.2, threat.z);
    const nodes = nav.flood(start, maxCost);
    for (const n of nodes) { // flood order = path distance order
      if (nav.g[n] < 0.7) continue;
      if (this.world.lineOfSight(_d.set(nav.X[n], nav.Y[n] + 1.6, nav.Z[n]), tgt)) {
        return { spot: nav.pos(n), pts: nav.smooth(nav.trace(n)) };
      }
    }
    return null;
  }

  _takeCover(threat, maxCost, now, hold) {
    const c = this._findCover(threat, maxCost);
    if (!c) return false;
    this._setPlan({ kind: 'cover', ...c, threat: threat.clone(), hold, arrived: false });
    return true;
  }

  _investigate(pos, now, fresh) {
    const d = hdist(this.body.pos, pos);
    this._setPlan({ kind: 'investigate', goal: pos.clone(), threat: pos.clone(), flank: !fresh && d > 12, sneak: !fresh && Math.random() < 0.55 });
  }

  // React to something heard or felt while the enemy is out of sight.
  _respond(A, now) {
    A.handled = true;
    const pl = this.plan, kind = pl && pl.kind;
    if (A.urgency >= 3) {
      // under fire: if the current spot already hides us, stay put
      if ((kind === 'cover' && pl.arrived) || kind === 'hold') {
        if (!this._exposedTo(_a.set(A.pos.x, A.pos.y + 1.5, A.pos.z))) { pl.threat = A.pos.clone(); pl.at = A.pos.clone(); return; }
      }
      if (this._takeCover(A.pos, this.hp < 60 ? 13 : 8, now, this.hp < 60 ? rand(3, 5) : rand(1.2, 2.5))) return;
      this._setPlan({ kind: 'evade', until: now + rand(0.6, 1.2), dir: Math.random() < 0.5 ? -1 : 1, threat: A.pos.clone() });
      return;
    }
    if (kind === 'cover' || kind === 'hold' || kind === 'peek' || kind === 'evade') { pl.threat = A.pos.clone(); if (pl.at) pl.at = A.pos.clone(); return; }
    this._investigate(A.pos, now, false);
  }

  _gainContact(now, hor, P) {
    this.contact = true;
    this.contactT = now;
    this.firstShotAt = now + rand(0.05, 0.14);
    this.aimHead = hor < 14 && Math.random() < 0.35;
    this.burst = 0;
    this.tYawPrev = null; this.tYawRate = 0;
    const pl = this.plan;
    if (pl && pl.kind === 'dodge') return; // keep running from the frag, shoot on the way
    if (pl && pl.kind === 'cover' && pl.arrived && pl.low) return; // fight from here
    if (this.hp < 45 || this.reloadUntil) { if (this._takeCover(P.pos, 8, now, rand(1.5, 3))) return; }
    if (hor > 18 && Math.random() < 0.5) {
      const c = this._findCover(P.pos, 4, true);
      if (c) { this._setPlan({ kind: 'cover', ...c, threat: P.pos.clone(), hold: 0, arrived: false }); return; }
    }
    this._setPlan({ kind: 'fight' });
  }

  _loseContact(now) {
    // they most likely kept moving the way they were going
    const g = _a.copy(this.lastSeenPos).addScaledVector(this.pVel, 0.8);
    const n = this.nav.nearest(g.x, g.y, g.z, 10);
    const pred = n >= 0 ? this.nav.pos(n) : this.lastSeenPos.clone();
    this.alert = { pos: pred, t: now, reactAt: now, urgency: 2, kind: 'lost', handled: true };
    this.enemyHint = { pos: pred.clone(), t: now };
    if ((this.hp < 50 || this.mag < 10) && this._takeCover(this.lastSeenPos, 8, now, rand(2, 4))) return;
    if (Math.random() < 0.45) {
      // hold the angle: they often come back out the same way
      this._setPlan({ kind: 'hold', until: now + rand(1.8, 3.5), at: this.lastSeenPos.clone(), threat: this.lastSeenPos.clone(), crouch: Math.random() < 0.3 });
    } else this._investigate(pred, now, true);
  }

  _reload(now) {
    if (this.reloadUntil || this.mag >= 30) return;
    this.reloadUntil = now + 2.3;
    if (this.contact && Math.random() < 0.7) this._takeCover(this.lastSeenPos, 7, now, 2.4);
  }

  _huntGoal(now) {
    const nav = this.nav, b = this.body.pos;
    const H = this.enemyHint && now - this.enemyHint.t < 40 ? this.enemyHint.pos : null;
    for (let i = 0; i < 16; i++) {
      let x, z;
      if (H && Math.random() < 0.6) { x = H.x + rand(-10, 10); z = H.z + rand(-10, 10); }
      else if (Math.random() < 0.5) { const s = this.world.spawns[randi(0, this.world.spawns.length - 1)]; x = s.x; z = s.z; }
      else { const k = randi(0, nav.count - 1); if (!nav.reach[k]) continue; x = nav.X[k]; z = nav.Z[k]; }
      const d = Math.hypot(x - b.x, z - b.z);
      if (d < 10 || d > 65) continue;
      const n = nav.nearest(x, 0, z, 12);
      if (n >= 0) return nav.pos(n);
    }
    return null;
  }

  // ============================================================== movement
  _routeTo(goal, threat) {
    const nav = this.nav, b = this.body.pos;
    const s = nav.nearest(b.x, b.y, b.z, 8), g = nav.nearest(goal.x, goal.y, goal.z, 20);
    if (s < 0 || g < 0) return null;
    const cost = threat ? nav.exposure(_f.set(threat.x, threat.y + 1.5, threat.z), 5) : null;
    const ids = s === g ? [s] : nav.path(s, g, cost);
    if (!ids) return null;
    const pts = nav.smooth(ids);
    return { pts, i: pts.length > 1 ? 1 : 0, goal: goal.clone() };
  }

  // Steering along the route: heads for the next corner, rounds it off and
  // slows for sharp turns and on arrival.
  _follow() {
    const R = this.route, b = this.body.pos, pts = R.pts, last = pts.length - 1;
    while (R.i < last && hdist(b, pts[R.i]) < 0.6) R.i++;
    const p = pts[R.i];
    let dx = p.x - b.x, dz = p.z - b.z;
    const d = Math.hypot(dx, dz) || 1e-6;
    dx /= d; dz /= d;
    let remaining = d;
    for (let k = R.i; k < last; k++) remaining += hdist(pts[k], pts[k + 1]);
    let slow = 1;
    if (R.i < last) {
      const q = pts[R.i + 1];
      let ex = q.x - p.x, ez = q.z - p.z;
      const el = Math.hypot(ex, ez) || 1e-6;
      ex /= el; ez /= el;
      const sharp = (1 - (dx * ex + dz * ez)) / 2; // 0 straight on .. 1 full reversal
      slow = 1 - sharp * 0.65 * clamp(1 - d / 2.2, 0, 1);
      // start turning before the corner so the path curves
      const w = clamp(1 - d / 1.1, 0, 1) * 0.6;
      dx = dx * (1 - w) + ex * w; dz = dz * (1 - w) + ez * w;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    } else slow = Math.min(1, remaining / 1.6 + 0.12);
    return { x: dx, z: dz, remaining, slow };
  }

  // A point a few metres ahead along the route, for looking where we're going.
  _lookAhead() {
    const R = this.route, b = this.body.pos, pts = R.pts;
    let budget = 6, from = b;
    for (let k = R.i; k < pts.length; k++) {
      const seg = hdist(from, pts[k]);
      if (seg >= budget) return _f.copy(from).lerp(pts[k], budget / seg);
      budget -= seg; from = pts[k];
    }
    return pts[pts.length - 1];
  }

  // Momentum: velocity changes are acceleration-limited, harder when reversing.
  _steer(wx, wz, speed, dt) {
    const b = this.body;
    const l = Math.hypot(wx, wz);
    const tx = l > 1e-6 ? wx / l * speed : 0, tz = l > 1e-6 ? wz / l * speed : 0;
    let dx = tx - b.vel.x, dz = tz - b.vel.z;
    const dl = Math.hypot(dx, dz);
    const braking = tx * b.vel.x + tz * b.vel.z < 0 || speed < 0.1;
    const max = (b.onGround ? (braking ? 26 : 15) : 2.5) * dt;
    if (dl > max) { dx *= max / dl; dz *= max / dl; }
    b.vel.x += dx; b.vel.z += dz;
  }

  // Occasionally check an open sightline instead of staring down the route.
  _glance(now, heading) {
    if (now < this.glanceNext) return now < this.glanceUntil ? this.glanceYaw : null;
    this.glanceNext = now + rand(1.6, 3.8);
    const eye = this._eye(_d);
    let best = null, bd = 7;
    for (let i = 0; i < 6; i++) {
      const off = rand(-1.5, 1.5);
      if (Math.abs(off) < 0.35) continue;
      const y = heading + off;
      this.ray.set(eye, dirFrom(y, 0, _e)); this.ray.far = 50;
      const h = this.ray.intersectObjects(this.world.meshes, false)[0];
      const d = (h ? h.distance : 50) * rand(0.8, 1.2);
      if (d > bd) { bd = d; best = y; }
    }
    if (best === null) return null;
    this.glanceYaw = best;
    this.glanceUntil = now + rand(0.45, 1.0);
    return best;
  }

  // ================================================================= update
  update(dt, now) {
    const P = this.getPlayer();
    this.nades.update(Math.min(dt, 0.05));
    if (!this.alive) {
      if (this.started && now - this.deadAt > 3) this.spawn(this.world.pickSpawn(P.pos));
      this._snapshot(now);
      return;
    }
    dt = Math.min(dt, 0.05);
    if (dt <= 0) return;
    const b = this.body;
    if (now - this.lastHurt > REGEN_DELAY) this.hp = Math.min(100, this.hp + REGEN_RATE * dt);

    // read the target's movement (what a player sees, used to lead and predict)
    if (this.havePrev) {
      const vx = (P.pos.x - this.pPrev.x) / dt, vz = (P.pos.z - this.pPrev.z) / dt;
      if (Math.hypot(vx, vz) > 15) this.pVel.set(0, 0, 0); // respawn teleport
      else { const k = Math.min(1, dt * 6); this.pVel.x += (vx - this.pVel.x) * k; this.pVel.z += (vz - this.pVel.z) * k; }
    }
    this.pPrev.copy(P.pos); this.havePrev = true;

    // ---------------------------------------------------------- perception
    const eye = this._eye(_a);
    const f = P.pos;
    const head = _b.set(f.x, f.y + (P.crouching ? 1.02 : 1.62), f.z);
    const chest = _c.set(f.x, f.y + (P.crouching ? 0.75 : 1.2), f.z);
    const hor = Math.hypot(f.x - b.pos.x, f.z - b.pos.z);
    const toP = yawTo(b.pos.x, b.pos.z, f.x, f.z);
    const off = Math.abs(wrap(toP - this.yaw));
    let visHead = false, visChest = false;
    const blind = now < this.blindUntil;
    if (P.alive && !blind && hor < 95 && (off < 1.25 || hor < 2.5)) {
      visHead = this.world.lineOfSight(eye, head);
      visChest = this.world.lineOfSight(eye, chest);
    }
    const sees = visHead || visChest;
    if (sees) {
      this.lastSeenT = now; this.lastSeenPos.copy(f);
      if (!this.contact) {
        if (this.spotT === 0) this.spotNeed = this._noticeTime(hor, off, P, now);
        this.spotT += dt;
        if (this.spotT >= this.spotNeed) this._gainContact(now, hor, P);
      }
    } else {
      this.spotT = 0;
      if (this.contact && (now - this.lastSeenT > 0.4 || !P.alive)) {
        this.contact = false;
        if (P.alive) this._loseContact(now);
        else { this.alert = null; this.plan = null; this.route = null; }
      }
    }
    if (this.contact && sees) {
      this.alert = { pos: f.clone(), t: now, reactAt: now, urgency: 2, kind: 'seen', handled: true };
      this.enemyHint = { pos: f.clone(), t: now };
    }
    if (!this.contact) this._hearSteps(P, now, dt);

    let A = this.alert;
    if (A && now - A.t > MEMORY) A = this.alert = null;
    if (A && !A.handled && !this.contact && now >= A.reactAt && now >= this.blindUntil) this._respond(A, now);
    A = this.alert;
    const aware = A && now >= A.reactAt;
    const alarmed = aware && A.urgency >= 3 && now - A.t < 1.5;

    if (this.contact && this.wantRetreat) {
      this.wantRetreat = false;
      if (!(this.plan && this.plan.kind === 'cover')) this._takeCover(f, 9, now, rand(2.5, 4));
    }

    // reloading
    if (this.reloadUntil && now >= this.reloadUntil) { this.reloadUntil = 0; this.mag = 30; }
    if (!this.reloadUntil && this.mag <= 0) this._reload(now);
    if (!this.reloadUntil && !this.contact && this.mag < 15 && (!A || now - A.t > 2.5)) this._reload(now);

    this._watchNades(now);
    this._considerNade(now, A);

    // -------------------------------------------------------------- plans
    let wx = 0, wz = 0, speed = 0, crouch = false, lookYaw = null, sweep = false;
    let pl = this.plan;
    if (!pl && !this.contact) {
      const g = this._huntGoal(now);
      if (g) this._setPlan({ kind: 'patrol', goal: g });
      pl = this.plan;
    }
    const kind = pl ? pl.kind : null;
    let moving = false; // following a route this frame

    const go = (spd) => {
      if (!this.route) {
        this.route = this._routeTo(pl.spot || pl.goal, pl.flank ? pl.threat : null);
        if (!this.route) { this.plan = null; return null; }
      }
      const s = this._follow();
      wx = s.x; wz = s.z; speed = spd * s.slow; moving = true;
      return s;
    };

    if (kind === 'dodge') {
      // live frag: sprint for the escape spot, keep shooting if there's someone to shoot
      const s = go(SPEED.sprint);
      if (!this.nades.list.includes(pl.nade) || (s && s.remaining < 0.4)) {
        if (this.plan === pl) this.plan = null;
        if (pl.threat && !this.contact) this._setPlan({ kind: 'hold', until: now + rand(1, 2), at: pl.threat, threat: pl.threat, crouch: false });
      }
    } else if (kind === 'blind') {
      // can't see: back off from where the enemy was, unsteadily
      const ty = yawTo(b.pos.x, b.pos.z, pl.threat.x, pl.threat.z);
      wx = Math.sin(ty); wz = Math.cos(ty);
      if (this.nav.at(b.pos.x + wx * 1.1, b.pos.y, b.pos.z + wz * 1.1) < 0) { wx = Math.cos(ty); wz = -Math.sin(ty); }
      speed = 2.4;
      if (now > pl.until) this._setPlan({ kind: 'hold', until: now + rand(1, 2), at: pl.threat, threat: pl.threat, crouch: Math.random() < 0.4 });
    } else if (kind === 'throw') {
      // pin pulled, winding up: stand and line up the throw
      if (now >= pl.at) this._throw(pl, now);
    } else if (kind === 'flashwait') {
      if (now > pl.until) { this._investigate(pl.threat, now, true); if (this.plan) this.plan.rush = true; }
    } else if (this.contact && (kind !== 'cover' || pl.arrived)) {
      if (kind === 'cover' && pl.low) {
        // fighting from low cover: pop up to shoot, duck to reload or between bursts
        crouch = !!this.reloadUntil || now < this.pauseUntil || now - this.lastHurt < 0.3;
        this.coverCheckT -= dt;
        if (this.coverCheckT <= 0) {
          this.coverCheckT = 0.5;
          // the enemy moved and the cover no longer hides us crouched
          if (this.world.lineOfSight(_d.set(f.x, f.y + 1.5, f.z), _e.set(b.pos.x, b.pos.y + 1.1, b.pos.z))) this._setPlan({ kind: 'fight' });
        }
      } else {
        // ADAD strafing, mostly alternating, never off a ledge or into a wall
        this.strafeT -= dt;
        if (this.strafeT <= 0) {
          this.strafe = Math.random() < 0.15 ? 0 : (this.strafe > 0 ? -1 : 1) * (Math.random() < 0.8 ? 1 : 0.6);
          this.strafeT = hor < 12 ? rand(0.3, 0.8) : rand(0.5, 1.3);
          this.fightCrouch = hor > 15 && Math.random() < 0.25;
        }
        const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
        if (this.strafe && this.nav.at(b.pos.x + rx * this.strafe * 1.1, b.pos.y, b.pos.z + rz * this.strafe * 1.1) < 0) {
          this.strafe = -this.strafe; this.strafeT = rand(0.4, 0.9);
        }
        const firing = this.burst > 0;
        let s = this.strafe;
        if (hor > 25 && firing) s = 0; // stand still for accuracy at range
        wx = rx * s; wz = rz * s;
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
        if (hor > 32 && this.hp > 50) { wx += fx * 0.6; wz += fz * 0.6; }
        else if (hor < 4) { wx -= fx * 0.5; wz -= fz * 0.5; }
        speed = this.reloadUntil ? SPEED.jog : SPEED.strafe;
        crouch = this.fightCrouch && firing;
      }
    } else if (kind === 'cover') {
      if (!pl.arrived) {
        const s = go(this.contact ? SPEED.jog : SPEED.sprint);
        if (s && s.remaining < 0.45) { pl.arrived = true; pl.arrivedAt = now; }
      }
      if (pl.arrived && this.plan === pl) {
        crouch = true;
        const healing = this.hp < 60 && now - pl.arrivedAt < 8 && this.hp < 85;
        if (now - pl.arrivedAt > pl.hold && !healing && !this.reloadUntil) {
          if (pl.low) {
            this._setPlan({ kind: 'hold', until: now + rand(1.2, 2.2), at: pl.threat, threat: pl.threat, crouch: false });
          } else {
            const pk = this._findPeek(pl.threat, 4.5);
            if (pk) this._setPlan({ kind: 'peek', ...pk, threat: pl.threat, arrived: false });
            else this._investigate(pl.threat, now, false);
          }
        }
      }
    } else if (kind === 'evade') {
      const ty = yawTo(b.pos.x, b.pos.z, pl.threat.x, pl.threat.z);
      if (pl.away) { wx = Math.sin(ty); wz = Math.cos(ty); } // straight away from it
      else { wx = Math.cos(ty) * pl.dir; wz = -Math.sin(ty) * pl.dir; }
      if (this.nav.at(b.pos.x + wx * 1.1, b.pos.y, b.pos.z + wz * 1.1) < 0) pl.dir = -pl.dir;
      speed = 5.4;
      if (now > pl.until && !this._takeCover(pl.threat, 10, now, rand(1.5, 3))) this._investigate(pl.threat, now, false);
    } else if (kind === 'hold') {
      crouch = pl.crouch;
      if (now > pl.until) this._investigate(pl.threat, now, A && now - A.t < 3);
    } else if (kind === 'peek') {
      if (!pl.arrived) {
        const s = go(SPEED.walk);
        if (s && s.remaining < 0.4) { pl.arrived = true; pl.until = now + rand(1, 2); }
      } else if (now > pl.until) this._investigate(pl.threat, now, false);
    } else if (kind === 'investigate') {
      const s = go(SPEED.jog);
      if (s) {
        if (s.remaining > 20 || pl.rush) speed = SPEED.jog * s.slow;
        else if (pl.sneak && s.remaining < 12) { speed = SPEED.sneak; crouch = true; } // silent approach
        else speed = SPEED.walk * s.slow;
        if (s.remaining < 1.5) this._setPlan({ kind: 'search', until: now + rand(2, 3.5), center: pl.goal });
      }
    } else if (kind === 'search') {
      sweep = true;
      if (now > pl.until) { this.plan = null; this.alert = null; }
    } else if (kind === 'patrol') {
      const s = go(SPEED.jog);
      if (s) {
        // rotate quickly across the map when nothing is going on
        const calm = !A && now - this.lastHurt > 6;
        speed = (calm && s.remaining > 14 ? SPEED.sprint : SPEED.jog) * s.slow;
        if (s.remaining < 1.2) this._setPlan({ kind: 'search', until: now + rand(0.8, 1.8), center: this._lookAhead().clone() });
      }
    }

    // stuck on something the nav grid didn't capture: re-route, hop, give up
    if (moving) {
      this.stuckT += dt;
      if (this.stuckT > 0.8) {
        if (this.lastCheck.distanceTo(b.pos) < 0.35) {
          this.stuckN++;
          this.route = null;
          if (this.stuckN >= 2 && b.onGround) b.vel.y = 5.6;
          if (this.stuckN >= 4) { this.plan = null; this.stuckN = 0; }
        } else this.stuckN = 0;
        this.lastCheck.copy(b.pos);
        this.stuckT = 0;
      }
    }

    // ------------------------------------------------------------ physics
    let wantCrouch = crouch;
    if (!wantCrouch && this.crouch > 0.5 && !b.canStand()) wantCrouch = true;
    if (wantCrouch) speed = Math.min(speed, SPEED.sneak);
    b.height = wantCrouch ? CROUCH_H : STAND_H;
    this.crouch += ((wantCrouch ? 1 : 0) - this.crouch) * Math.min(1, dt * 8);
    this._steer(wx, wz, speed, dt);
    b.vel.y -= GRAVITY * dt;
    b.move(dt);

    // -------------------------------------------------------- look / aim
    const eye2 = this._eye(_a);
    let tgt = null, w, maxV, ff = 0;
    const cur = this.plan;
    const ck = cur ? cur.kind : null;
    let engaged = false; // eyes on the enemy (not looking away from a flash, mid-throw, ...)
    if (ck === 'blind') {
      // eyes screwed shut, weapon roughly toward where they were
      const t = cur.threat;
      tgt = _d.set(t.x + Math.sin(now * 1.7) * 2.5, t.y + 1.2 + Math.sin(now * 2.3) * 0.6, t.z + Math.cos(now * 1.3) * 2.5);
      w = 5; maxV = 3;
    } else if (this.avoid || ck === 'flashwait') {
      const p = this.avoid ? this.avoid.pos : cur.pop;
      lookYaw = yawTo(b.pos.x, b.pos.z, p.x, p.z) + Math.PI;
      w = 14; maxV = 11;
    } else if (ck === 'throw') {
      lookYaw = cur.yaw;
      w = 10; maxV = 8;
    } else if (this.contact) {
      engaged = true;
      if (sees) {
        tgt = _d.copy((this.aimHead && visHead) || !visChest ? head : chest).addScaledVector(this.pVel, 0.06); // slight lead
      } else {
        const lost = now - this.lastSeenT;
        tgt = _d.copy(this.lastSeenPos).addScaledVector(this.pVel, Math.min(lost, 0.6)).setY(this.lastSeenPos.y + 1.2);
      }
      w = 13; maxV = 9; ff = 0.85;
    } else if (cur && (cur.kind === 'hold' || cur.kind === 'evade' || cur.kind === 'peek' || (cur.kind === 'cover' && cur.arrived))) {
      const t = cur.at || cur.threat;
      tgt = _d.set(t.x, t.y + 1.3, t.z);
      w = alarmed ? 15 : 9; maxV = alarmed ? 12 : 7;
    } else if (cur && cur.kind === 'search') {
      const c = cur.center;
      lookYaw = yawTo(b.pos.x, b.pos.z, c.x, c.z) + Math.sin(now * 1.3) * 1.2;
      w = 6; maxV = 4;
    } else if (aware && (alarmed || (A.urgency >= 2 && this.world.lineOfSight(eye2, _f.set(A.pos.x, A.pos.y + 1.3, A.pos.z))))) {
      // pre-aim where the threat should be when that spot is in view
      tgt = _d.set(A.pos.x, A.pos.y + 1.3, A.pos.z);
      w = alarmed ? 15 : 8; maxV = alarmed ? 12 : 6;
    } else if (this.route && moving) {
      const la = this._lookAhead();
      const heading = yawTo(b.pos.x, b.pos.z, la.x, la.z);
      const g = this._glance(now, heading);
      lookYaw = g !== null ? g : heading;
      w = 5; maxV = 3.2;
    } else {
      lookYaw = this.yaw; w = 4; maxV = 3;
    }
    if (sweep) w = 6;

    let tYaw, tPitch;
    if (tgt) {
      tYaw = yawTo(eye2.x, eye2.z, tgt.x, tgt.z);
      tPitch = Math.atan2(tgt.y - eye2.y, Math.hypot(tgt.x - eye2.x, tgt.z - eye2.z) || 1e-3);
    } else {
      tYaw = lookYaw;
      tPitch = ck === 'throw' ? cur.pitch * 0.6 : this.avoid || ck === 'flashwait' ? -0.5 : -0.04;
    }
    // breathing / idle sway
    tYaw += Math.sin(now * 0.9) * 0.006 + Math.sin(now * 2.3) * 0.003;
    tPitch += Math.sin(now * 1.2 + 1) * 0.005;

    // target angular velocity, so tracking a moving target doesn't lag forever
    // (a sudden jump is a new target, not motion)
    if (ff && this.tYawPrev !== null) {
      const dy = wrap(tYaw - this.tYawPrev);
      if (Math.abs(dy) < 0.08) this.tYawRate += (clamp(dy / dt, -3, 3) - this.tYawRate) * Math.min(1, dt * 10);
    } else this.tYawRate = 0;
    this.tYawPrev = tYaw;

    // critically damped spring, sub-stepped for stability
    const steps = Math.ceil(dt / 0.012), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const e = wrap(tYaw - this.yaw);
      this.yawV += (w * w * e + 2 * w * (ff * this.tYawRate - this.yawV)) * h;
      this.yawV = clamp(this.yawV, -maxV, maxV);
      this.yaw = wrap(this.yaw + this.yawV * h);
      const ep = tPitch - this.pitch;
      this.pitchV += (w * w * ep - 2 * w * this.pitchV) * h;
      this.pitchV = clamp(this.pitchV, -5, 5);
      this.pitch = clamp(this.pitch + this.pitchV * h, -1.2, 1.2);
    }

    // ------------------------------------------------------------ shooting
    if (ck === 'blind' && cur.spray && !this.reloadUntil && now >= this.nextShot && now >= this.pauseUntil) {
      // panic fire toward where they were
      const dist = eye2.distanceTo(tgt);
      this._shoot(now, P, tgt, tYaw, tPitch, dist);
      this.nextShot = now + 60 / WEAPONS.ar.rpm;
      if (++this.burst >= 4) { this.burst = 0; this.pauseUntil = now + rand(0.4, 0.9); }
      if (--this.mag <= 0) { this.burst = 0; this.reloadUntil = now + 2.3; }
    }
    if (engaged && sees && !this.reloadUntil && now >= this.firstShotAt && now >= this.nextShot && now >= this.pauseUntil) {
      const dist = eye2.distanceTo(tgt);
      const tol = Math.max(0.012, Math.atan2(0.3, dist)) * (this.burst > 0 ? 2.5 : 1.3);
      if (Math.abs(wrap(tYaw - this.yaw)) < tol && Math.abs(tPitch - this.pitch) < tol * 1.5) {
        this._shoot(now, P, tgt, tYaw, tPitch, dist);
        this.nextShot = now + 60 / WEAPONS.ar.rpm;
        if (this.burst === 0) this.burstLen = dist < 12 ? randi(6, 12) : dist < 28 ? randi(3, 6) : randi(1, 3);
        this.burst++;
        if (this.burst >= this.burstLen) {
          this.burst = 0;
          this.pauseUntil = now + (dist < 12 ? rand(0.12, 0.3) : dist < 28 ? rand(0.2, 0.45) : rand(0.3, 0.6));
        }
        if (--this.mag <= 0) { this.burst = 0; this._reload(now); }
      } else if (this.burst > 0 && now - this.nextShot > 0.2) this.burst = 0;
    }

    this._snapshot(now);
  }

  _spread(now) {
    const b = this.body;
    const settle = Math.exp(-(now - this.contactT) * 1.6);   // first shots after spotting are rushed
    const mv = Math.min(1, Math.hypot(b.vel.x, b.vel.z) / 4); // shooting on the move
    return Math.max(0.004, (now < this.blindUntil ? 0.05 : 0) + 0.006 + 0.016 * settle + 0.011 * mv + Math.min(this.burst, 10) * 0.001 - this.crouch * 0.002 + (now - this.lastHurt < 0.4 ? 0.008 : 0));
  }

  _shoot(now, P, aim, tYaw, tPitch, dist) {
    const d = WEAPONS.ar, b = this.body;
    const origin = new THREE.Vector3(b.pos.x, b.pos.y + 1.45 - this.crouch * 0.5, b.pos.z);
    // carry the eye's current aim error over to the muzzle, plus human/weapon spread
    const oYaw = yawTo(origin.x, origin.z, aim.x, aim.z);
    const oPitch = Math.atan2(aim.y - origin.y, Math.hypot(aim.x - origin.x, aim.z - origin.z));
    const sd = this._spread(now);
    const dir = dirFrom(oYaw + wrap(this.yaw - tYaw) + gauss() * sd, oPitch + (this.pitch - tPitch) + gauss() * sd, new THREE.Vector3());

    // trace against the player's hitbox (head sphere, torso and leg capsules)
    const f = P.pos, cr = P.crouching;
    const parts = [
      ['head', f.y + (cr ? 0.98 : 1.58), f.y + (cr ? 1.06 : 1.66), 0.13],
      ['body', f.y + (cr ? 0.55 : 0.95), f.y + (cr ? 0.92 : 1.44), 0.24],
      ['limb', f.y + 0.08, f.y + (cr ? 0.55 : 0.95), 0.16],
    ];
    let hit = null;
    if (P.alive) {
      for (const [part, y0, y1, r] of parts) {
        const [dd, s] = rayToVSeg(origin, dir, 300, f.x, y0, y1, f.z);
        if (dd < r) { const t = s - Math.sqrt(r * r - dd * dd); if (!hit || t < hit.t) hit = { part, t }; }
      }
    }
    this.ray.set(origin, dir); this.ray.far = hit ? hit.t : 300;
    const wall = this.ray.intersectObjects(this.world.meshes, false)[0];
    let end, n = null, s = null;
    if (wall) {
      hit = null;
      end = wall.point;
      n = wall.face.normal.clone().transformDirection(wall.object.matrixWorld).toArray();
      s = wall.object.userData.surface || 'concrete';
    } else end = origin.clone().addScaledVector(dir, hit ? hit.t : 300);
    this._emit({ t: 'shot', o: origin.toArray(), e: end.toArray(), n, s, w: 'ar' });

    // recoil: muzzle climbs, the aim spring pulls it back down
    this.pitch += rand(0.004, 0.008);
    this.yawV += rand(-0.15, 0.15);

    if (hit) {
      let dmg = d.dmg[hit.part];
      if (dist > d.range) dmg = Math.round(dmg * 0.78);
      this._emit({ t: 'hit', dmg, part: hit.part, from: [b.pos.x, b.pos.z], w: 'M4A1' });
    }
  }

  _snapshot(now) {
    const b = this.body;
    this.onMessage({
      t: 's', ts: now, x: b.pos.x, y: b.pos.y, z: b.pos.z, yaw: this.yaw, pitch: this.pitch,
      c: this.crouch, a: this.alive ? 1 : 0, sp: Math.hypot(b.vel.x, b.vel.z) > 5 ? 1 : 0, g: b.onGround ? 1 : 0,
    });
  }
}
