// Local first-person player: movement (accel/friction, jump buffering, slide,
// mantle and vault), camera feel (footstep-synced bob, landing spring, strafe
// roll, FOV kick) and health.
import * as THREE from 'three';
import { Body, RADIUS, STAND_H, CROUCH_H, GRAVITY } from './physics.js';

const WALK = 4.6, SPRINT = 6.9, CROUCH = 2.4, ADS_MUL = 0.62;
const GROUND_ACCEL = 12, AIR_ACCEL = 1.8, FRICTION = 8, STOP_SPEED = 1.5;
const JUMP_V = 5.8;
const COYOTE = 0.12, JUMP_BUFFER = 0.15;
const SLIDE_SPEED = 9, SLIDE_TIME = 0.85, SLIDE_DECEL = 7, SLIDE_COOLDOWN = 0.5;
const MANTLE_MIN = 0.42, MANTLE_MAX = 1.8, MANTLE_REACH = 0.75, VAULT_MAX = 1.25, VAULT_DEPTH = 1.05;
const REGEN_DELAY = 4.5, REGEN_RATE = 38;

const smooth = t => t * t * (3 - 2 * t);
const _f = new THREE.Vector3(), _r = new THREE.Vector3();

export class Player {
  constructor(world, camera, sound) {
    this.world = world;
    this.camera = camera;
    this.sound = sound;
    this.body = new Body(world);
    this.yaw = 0; this.pitch = 0;
    this.kickPitch = 0; this.kickYaw = 0;   // visual recoil / flinch (recovers)
    this.crouchT = 0;
    this.crouching = false;
    this.sprinting = false;
    this.sliding = false;
    this.mantle = null;      // active mantle / vault
    this.moving = false;
    this.speed = 0;
    this.hp = 100;
    this.alive = true;
    this.lastDamage = -99;
    this.deathTime = 0;
    this.time = 0;
    this.shake = 0;
    this.sens = 1;
    this.adsSens = 0.55;     // multiplier on sens while aiming down sights
    this.fovBase = 80;
    this.fovKick = 0;
    this.adsT = 0;           // provided by weapon
    // camera feel state
    this.bobPhase = 0; this.bobAmt = 0; this.bobStride = 1.9;
    this.eyeY = STAND_H - 0.12;
    this.landOff = 0; this.landVel = 0;
    this.roll = 0;
    this.localVel = new THREE.Vector3(); // velocity in view space (x right, y up, z back)
    this.groundT = 0;        // time since last on ground
    this.jumpBufT = -1;
    this.slideT = 0; this.slideCool = 0; this.slideDir = new THREE.Vector3(); this.slideSpeed = 0;
    // one-shot impulses consumed by the weapon animator
    this.events = { land: 0, jump: 0, mantle: 0 };
  }

  get pos() { return this.body.pos; }
  get mantling() { return !!this.mantle; }
  get mantleT() { return this.mantle ? this.mantle.t / this.mantle.dur : 0; }

  spawn(s) {
    this.body.pos.set(s.x, 0, s.z);
    this.body.vel.set(0, 0, 0);
    this.body.height = STAND_H;
    this.yaw = s.yaw; this.pitch = 0;
    this.hp = 100; this.alive = true;
    this.crouching = false; this.crouchT = 0;
    this.sliding = false; this.mantle = null;
    this.eyeY = STAND_H - 0.12;
    this.kickPitch = this.kickYaw = 0;
    this.landOff = this.landVel = 0;
  }

  damage(amount, now) {
    if (!this.alive) return false;
    this.hp -= amount;
    this.lastDamage = now;
    this.shake = Math.min(1, this.shake + amount / 50);
    // flinch: the camera jolts a little
    this.kickPitch += (0.01 + Math.random() * 0.012) * amount / 25;
    this.kickYaw += (Math.random() - 0.5) * 0.03 * amount / 25;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.deathTime = now;
      this.mantle = null;
      this.sliding = false;
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ update
  update(dt, input, now, blockSprint, frozen = false) {
    const key = c => !frozen && input.down(c);
    this.time = now;
    const b = this.body;
    this.events.land = this.events.jump = this.events.mantle = 0;

    if (this.alive) {
      // blend from hip to ADS sensitivity as the sights come up
      const s = 0.0022 * this.sens * (1 + (this.adsSens - 1) * this.adsT);
      this.yaw -= input.dx * s;
      this.pitch -= input.dy * s;
      this.pitch = Math.max(-1.52, Math.min(1.52, this.pitch));
    }

    if (this.mantle) {
      this._updateMantle(dt);
      this._post(dt, now);
      return;
    }

    if (this.alive) {
      // wish direction
      let fx = 0, fz = 0;
      if (key('KeyW')) fz -= 1;
      if (key('KeyS')) fz += 1;
      if (key('KeyA')) fx -= 1;
      if (key('KeyD')) fx += 1;
      const len = Math.hypot(fx, fz);
      if (len) { fx /= len; fz /= len; }
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      const wx = fx * cos + fz * sin;
      const wz = -fx * sin + fz * cos;

      this.groundT = b.onGround ? 0 : this.groundT + dt;
      this.slideCool -= dt;

      // crouch / slide
      const crouchPressed = !frozen && input.hit('KeyC');
      if (crouchPressed && this.sprinting && b.onGround && this.speed > 5.2 && this.slideCool <= 0) this._startSlide();
      const wantCrouch = key('KeyC');
      if (!this.sliding) {
        if (wantCrouch) this.crouching = true;
        else if (this.crouching && b.canStand()) this.crouching = false;
      }

      this.sprinting = !this.sliding && key('ShiftLeft') && fz < 0 && !this.crouching && this.adsT < 0.3 && !blockSprint;
      let speed = this.crouching ? CROUCH : this.sprinting ? SPRINT : WALK;
      speed *= 1 - this.adsT * (1 - ADS_MUL);
      if (fz > 0 && !this.crouching) speed *= 0.85;

      // jump buffering + coyote time; jumping into a ledge mantles instead
      if (!frozen && input.hit('Space')) this.jumpBufT = now;
      const buffered = this.jumpBufT > 0 && now - this.jumpBufT < JUMP_BUFFER;
      if (buffered && this.groundT < COYOTE && this._tryMantle(true)) {
        this.jumpBufT = -1;
        this._post(dt, now);
        return;
      }
      // catch a ledge mid-air while holding jump and moving forward
      if (!b.onGround && key('Space') && fz < 0 && b.vel.y < 2.5 && this._tryMantle(true, true)) {
        this._post(dt, now);
        return;
      }

      if (this.sliding) this._updateSlide(dt, wx, wz, buffered);
      else {
        if (b.onGround) {
          this._friction(dt);
          this._accelerate(wx, wz, len ? speed : 0, GROUND_ACCEL, dt);
        } else {
          this._accelerate(wx, wz, len ? speed : 0, AIR_ACCEL, dt);
        }
        if (buffered && this.groundT < COYOTE) {
          this.jumpBufT = -1;
          if (this.crouching) { if (b.canStand()) this.crouching = false; }
          else {
            b.vel.y = JUMP_V;
            b.onGround = false;
            this.groundT = COYOTE; // consume coyote time
            this.events.jump = 1;
          }
        }
      }
    } else {
      b.vel.x *= 0.9; b.vel.z *= 0.9;
      this.sprinting = this.sliding = false;
    }

    b.height = this.crouching || this.sliding ? CROUCH_H : STAND_H;
    b.vel.y -= GRAVITY * dt;
    const wasGround = b.onGround;
    const vyBefore = b.vel.y;
    b.move(dt);

    if (!wasGround && b.onGround && vyBefore < -3) {
      const impact = Math.min(1, (-vyBefore - 3) / 9);
      this.landVel -= 0.4 + impact * 1.6;
      this.events.land = 0.3 + impact;
      if (vyBefore < -9) { b.vel.x *= 0.55; b.vel.z *= 0.55; } // heavy landing
      if (vyBefore < -5) this.sound.land();
      else this.sound.footstep(null, 0.5);
    }

    this._post(dt, now);
  }

  // Quake-style ground friction and acceleration: snappy with a little momentum
  _friction(dt) {
    const v = this.body.vel, sp = Math.hypot(v.x, v.z);
    if (sp < 1e-4) return;
    const drop = Math.max(sp, STOP_SPEED) * FRICTION * dt;
    const k = Math.max(0, sp - drop) / sp;
    v.x *= k; v.z *= k;
  }

  _accelerate(wx, wz, wishSpeed, accel, dt) {
    const v = this.body.vel;
    const cur = v.x * wx + v.z * wz;
    const add = wishSpeed - cur;
    if (add <= 0) return;
    const a = Math.min(accel * Math.max(wishSpeed, 2) * dt, add);
    v.x += wx * a; v.z += wz * a;
  }

  // ------------------------------------------------------------------ slide
  _startSlide() {
    const v = this.body.vel, sp = Math.hypot(v.x, v.z);
    this.sliding = true;
    this.slideT = 0;
    this.slideDir.set(v.x / sp, 0, v.z / sp);
    this.slideSpeed = Math.max(SLIDE_SPEED, sp + 1.5);
    this.sprinting = false;
    this.sound.slide?.();
  }

  _updateSlide(dt, wx, wz, jump) {
    const b = this.body;
    this.slideT += dt;
    this.slideSpeed = Math.max(0, this.slideSpeed - SLIDE_DECEL * dt);
    // slight steering
    if (wx || wz) {
      this.slideDir.x += wx * dt * 1.2; this.slideDir.z += wz * dt * 1.2;
      this.slideDir.normalize();
    }
    b.vel.x = this.slideDir.x * this.slideSpeed;
    b.vel.z = this.slideDir.z * this.slideSpeed;
    const hitWall = Math.hypot(b.vel.x, b.vel.z) < this.slideSpeed * 0.5;
    if (jump && b.canStand()) {
      // slide-jump keeps momentum
      this.sliding = false;
      this.crouching = false;
      b.vel.y = JUMP_V * 0.95;
      this.jumpBufT = -1;
      this.events.jump = 1;
      this.slideCool = SLIDE_COOLDOWN;
      return;
    }
    if (this.slideT > SLIDE_TIME || this.slideSpeed < 3 || hitWall || !b.onGround) {
      this.sliding = false;
      this.crouching = true; // stand up next frame if C released and there is room
      this.slideCool = SLIDE_COOLDOWN;
    }
  }

  // ------------------------------------------------------------------ mantle / vault
  // Finds a ledge in front of the player. Returns null or a mantle plan.
  _findLedge(airborne) {
    const b = this.body, p = b.pos;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let best = null;
    for (const box of this.world.colliders) {
      const top = box.max.y - p.y;
      if (top < (airborne ? -0.1 : MANTLE_MIN) || top > MANTLE_MAX) continue;
      if (box.min.y > p.y + 0.6) continue; // floating geometry (roofs, stacked containers)
      // ray (p, f) vs the box footprint expanded by the player radius
      const hit = rayRect(p.x, p.z, fx, fz, box.min.x - RADIUS, box.min.z - RADIUS, box.max.x + RADIUS, box.max.z + RADIUS);
      if (!hit || hit.t0 < -0.05 || hit.t0 > MANTLE_REACH) continue;
      const raw = rayRect(p.x, p.z, fx, fz, box.min.x, box.min.z, box.max.x, box.max.z);
      if (!raw) continue;
      if (!best || hit.t0 < best.t0 - 0.05 || (Math.abs(hit.t0 - best.t0) < 0.05 && box.max.y < best.box.max.y)) best = { box, t0: hit.t0, raw };
    }
    if (!best) return null;
    const top = best.box.max.y, rise = top - p.y;
    const { raw } = best;
    const depth = raw.t1 - Math.max(0, raw.t0);
    const plan = { top, fx, fz };

    // vault over thin, low cover when moving fast
    const fast = this.sprinting || this.speed > 4.2;
    const canVault = rise <= VAULT_MAX && depth <= VAULT_DEPTH;
    if (canVault) {
      const land = raw.t1 + RADIUS + 0.2;
      const lx = p.x + fx * land, lz = p.z + fz * land;
      const mid = (Math.max(0, raw.t0) + raw.t1) / 2;
      const groundY = this._floorAt(lx, lz, p.y);
      const clearOver = !b.hits(p.x + fx * mid, top + 0.02, p.z + fz * mid, 0.9);
      if (groundY !== null && clearOver && !b.hits(lx, groundY + 0.01, lz, STAND_H)) {
        plan.vault = { x: lx, y: groundY, z: lz };
      }
    }
    // climb on top
    const on = Math.max(0, raw.t0) + Math.min(depth * 0.5, RADIUS + 0.25);
    const ox = p.x + fx * on, oz = p.z + fz * on;
    const stand = !b.hits(ox, top + 0.01, oz, STAND_H);
    const crouch = stand || !b.hits(ox, top + 0.01, oz, CROUCH_H);
    if (crouch && depth >= RADIUS * 2 - 0.05) plan.climb = { x: ox, y: top, z: oz, crouch: !stand };

    if (plan.vault && (fast || !plan.climb)) plan.type = 'vault';
    else if (plan.climb) plan.type = 'climb';
    else return null;
    return plan;
  }

  // floor height directly below (x, z) near level y (ground or a box top)
  _floorAt(x, z, y) {
    let floor = y <= 0.01 ? 0 : null;
    for (const box of this.world.colliders) {
      if (x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z) {
        if (box.max.y <= y + 0.3 && box.max.y >= y - 0.6 && (floor === null || box.max.y > floor)) floor = box.max.y;
        else if (box.min.y < y + STAND_H && box.max.y > y + 0.3) return null; // blocked
      }
    }
    if (floor === null && y < 1.2) floor = 0;
    return floor;
  }

  _tryMantle(forward, airborne = false) {
    if (!forward || this.crouching && !this.sliding && !airborne && !this.body.canStand()) return false;
    const plan = this._findLedge(airborne);
    if (!plan) return false;
    const p = this.body.pos;
    const rise = plan.top - p.y;
    const m = { type: plan.type, t: 0, from: p.clone(), top: plan.top, exitSpeed: Math.max(this.speed, 4.5) };
    if (plan.type === 'vault') {
      m.to = new THREE.Vector3(plan.vault.x, plan.vault.y, plan.vault.z);
      m.dur = 0.42 + Math.max(0, rise - 0.6) * 0.15;
      m.dir = new THREE.Vector3(plan.fx, 0, plan.fz);
    } else {
      m.to = new THREE.Vector3(plan.climb.x, plan.climb.y, plan.climb.z);
      m.dur = 0.3 + Math.max(0, rise) * 0.2;
      m.crouch = plan.climb.crouch;
    }
    this.mantle = m;
    this.sliding = false;
    this.sprinting = false;
    this.body.vel.set(0, 0, 0);
    this.events.mantle = 1;
    this.sound.mantle?.(rise);
    return true;
  }

  _updateMantle(dt) {
    const m = this.mantle, b = this.body;
    m.t += dt;
    const k = Math.min(1, m.t / m.dur);
    const p = b.pos;
    if (m.type === 'climb') {
      // rise to the ledge, then pull forward onto it
      const up = smooth(Math.min(1, k / 0.6));
      const fwd = smooth(Math.max(0, (k - 0.35) / 0.65));
      p.x = m.from.x + (m.to.x - m.from.x) * fwd;
      p.z = m.from.z + (m.to.z - m.from.z) * fwd;
      p.y = m.from.y + (m.top + 0.02 - m.from.y) * up;
    } else {
      // vault: hop up, arc over, land on the far side
      const h = m.top + 0.12;
      const fwd = k * k * (2.2 - 1.2 * k);           // quick start, carry through
      p.x = m.from.x + (m.to.x - m.from.x) * fwd;
      p.z = m.from.z + (m.to.z - m.from.z) * fwd;
      if (k <= 0.5) p.y = m.from.y + (h - m.from.y) * Math.sin(Math.min(1, k / 0.35) * Math.PI / 2);
      else p.y = h + (m.to.y - h) * smooth((k - 0.5) / 0.5);
    }
    b.height = CROUCH_H;
    if (k >= 1) {
      p.copy(m.to);
      if (m.type === 'vault') {
        b.vel.set(m.dir.x * m.exitSpeed, 0, m.dir.z * m.exitSpeed);
        this.landVel -= 0.9;
        this.events.land = 0.6;
        this.sound.footstep(null, 0.9);
      } else {
        b.vel.set(0, 0, 0);
        this.landVel -= 0.5;
        this.events.land = 0.35;
        this.sound.footstep(null, 0.7);
      }
      this.crouching = !!m.crouch || !b.canStand();
      b.height = this.crouching ? CROUCH_H : STAND_H;
      b.onGround = true;
      this.mantle = null;
    }
  }

  // ------------------------------------------------------------------ shared tail
  _post(dt, now) {
    const b = this.body;
    // crouch amount (slides sit lower)
    const target = this.sliding ? 1.25 : this.mantle ? 0.55 : this.crouching ? 1 : 0;
    this.crouchT += (target - this.crouchT) * Math.min(1, dt * 12);

    this.speed = Math.hypot(b.vel.x, b.vel.z);
    this.moving = this.speed > 0.5;

    // footsteps synced to the head bob phase (one step per half cycle)
    this.bobStride = this.sprinting ? 2.3 : this.crouching ? 1.35 : 1.9;
    const grounded = b.onGround && !this.mantle && !this.sliding;
    if (grounded && this.alive && this.speed > 0.6) {
      const before = Math.floor(this.bobPhase / Math.PI);
      this.bobPhase += (this.speed * dt / this.bobStride) * Math.PI;
      if (Math.floor(this.bobPhase / Math.PI) !== before && this.speed > 1.2 && !this.crouching)
        this.sound.footstep(null, this.sprinting ? 0.9 : 0.55);
    }

    if (this.alive && this.hp < 100 && now - this.lastDamage > REGEN_DELAY) this.hp = Math.min(100, this.hp + REGEN_RATE * dt);

    // view-space velocity for camera roll and weapon inertia
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    this.localVel.set(b.vel.x * cos - b.vel.z * sin, b.vel.y, b.vel.x * sin + b.vel.z * cos);

    this._camera(dt, now);
  }

  _camera(dt, now) {
    const b = this.body, cam = this.camera;
    const eyeTarget = STAND_H - 0.12 - (STAND_H - CROUCH_H) * this.crouchT;
    if (b.stepped) this.eyeY -= b.stepped; // absorb step-ups
    this.eyeY += (eyeTarget - this.eyeY) * Math.min(1, dt * 12);

    // landing spring (underdamped: dips then settles)
    this.landVel += (-this.landOff * 160 - this.landVel * 16) * dt;
    this.landOff += this.landVel * dt;

    // footstep-synced bob: head lowest at foot strike, sways towards the planted foot
    const grounded = b.onGround && !this.mantle && !this.sliding;
    const moveAmt = grounded ? Math.min(1, this.speed / WALK) : 0;
    this.bobAmt += (moveAmt - this.bobAmt) * Math.min(1, dt * 8);
    const ampY = this.sprinting ? 0.055 : this.crouching ? 0.02 : 0.034;
    const ampX = this.sprinting ? 0.034 : this.crouching ? 0.012 : 0.02;
    const bobScale = (1 - this.adsT * 0.85) * this.bobAmt;
    const bobY = (Math.abs(Math.sin(this.bobPhase)) - 1) * ampY * bobScale;
    const bobX = Math.cos(this.bobPhase) * ampX * bobScale;

    // roll into strafes and slides
    let rollT = -this.localVel.x / SPRINT * 0.022 + Math.sin(this.bobPhase) * 0.004 * bobScale;
    if (this.sliding) rollT += 0.07;
    if (this.mantle) rollT += Math.sin(this.mantleT * Math.PI) * (this.mantle.type === 'vault' ? -0.06 : 0.03);
    this.roll += (rollT - this.roll) * Math.min(1, dt * 8);

    // FOV kick when sprinting / sliding
    const fovT = this.sliding ? 9 : this.sprinting ? 5 : 0;
    this.fovKick += (fovT - this.fovKick) * Math.min(1, dt * 6);

    const rec = Math.pow(0.0008, dt);
    this.kickPitch *= rec; this.kickYaw *= rec;
    this.shake *= Math.pow(0.02, dt);

    if (this.alive) {
      // mantle: dip the view toward the hands, then look back up
      const mantleDip = this.mantle ? -Math.sin(this.mantleT * Math.PI) * (this.mantle.type === 'vault' ? 0.12 : 0.2) : 0;
      cam.position.set(b.pos.x, b.pos.y + this.eyeY + bobY + this.landOff * 0.08, b.pos.z);
      _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      cam.position.addScaledVector(_r, bobX);
      const sh = this.shake * 0.02;
      cam.rotation.set(
        this.pitch + this.kickPitch + mantleDip + this.landOff * 0.05 + (Math.random() - 0.5) * sh,
        this.yaw + this.kickYaw + (Math.random() - 0.5) * sh,
        this.roll, 'YXZ');
    } else {
      const t = Math.min(1, (now - this.deathTime) / 0.8);
      const e = 1 - Math.pow(1 - t, 3);
      cam.position.set(b.pos.x, b.pos.y + this.eyeY * (1 - e) + 0.25 * e, b.pos.z);
      cam.rotation.set(this.pitch * (1 - e) + 0.3 * e, this.yaw, e * 1.1, 'YXZ');
    }
  }
}

// 2D ray vs axis-aligned rect: returns entry/exit distances or null
function rayRect(px, pz, dx, dz, x0, z0, x1, z1) {
  let t0 = -Infinity, t1 = Infinity;
  for (const [p, d, a, b] of [[px, dx, x0, x1], [pz, dz, z0, z1]]) {
    if (Math.abs(d) < 1e-6) { if (p < a || p > b) return null; continue; }
    let ta = (a - p) / d, tb = (b - p) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
  }
  return t1 >= t0 && t1 > 0 ? { t0, t1 } : null;
}
