// First-person weapons: procedural viewmodels, firing, recoil, ADS, reload, switching.
import * as THREE from 'three';
import { flashTexture } from './effects.js';
import { buildRifle, buildPistol, rifleArms, pistolArms, gunMaterials } from './gunmodels.js';
import { nadeModel } from './grenades.js';

const D2R = Math.PI / 180;

export const WEAPONS = {
  ar: {
    id: 'ar', name: 'M4A1', auto: true, rpm: 780, mag: 30, reserve: 150,
    dmg: { head: 48, body: 28, limb: 23 }, range: 38,
    hip: 3.2, ads: 0.08, moveSpread: 2.6, airSpread: 6, bloom: 0.35, bloomMax: 2.5,
    recoilV: 0.42, recoilH: 0.2, kick: 1.0,
    reload: 2.1, reloadEmpty: 2.6, adsTime: 0.2, adsZoom: 0.7,
    hipPos: [0.13, -0.15, -0.34], adsPos: [0, -0.093, -0.135],
  },
  pistol: {
    id: 'pistol', name: 'M1911', auto: false, rpm: 420, mag: 8, reserve: 48,
    dmg: { head: 70, body: 36, limb: 30 }, range: 22,
    hip: 2.2, ads: 0.25, moveSpread: 1.8, airSpread: 4, bloom: 0.6, bloomMax: 2,
    recoilV: 1.5, recoilH: 0.45, kick: 1.6,
    reload: 1.5, reloadEmpty: 1.8, adsTime: 0.14, adsZoom: 0.85,
    hipPos: [0.12, -0.13, -0.32], adsPos: [0, -0.0465, -0.165],
  },
};

// ------------------------------------------------------------------ models
function muzzleFlash(group, pos) {
  const tex = flashTexture();
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const f = new THREE.Group();
  const front = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  const side1 = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.6).rotateY(Math.PI / 2).translate(0, 0, -0.7), mat);
  const side2 = side1.clone(); side2.rotation.z = Math.PI / 2;
  f.add(front, side1, side2);
  f.position.copy(pos);
  f.visible = false;
  group.add(f);
  return f;
}

function buildAR() {
  const m = buildRifle();
  rifleArms(m.group);
  m.flash = muzzleFlash(m.group, m.muzzle.clone().add(new THREE.Vector3(0, 0, -0.02)));
  return m;
}

function buildHandgun() {
  const m = buildPistol();
  pistolArms(m.group);
  m.flash = muzzleFlash(m.group, m.muzzle.clone().add(new THREE.Vector3(0, 0, -0.015)));
  return m;
}

// ------------------------------------------------------------------ animation helpers
// damped spring on 3 position + 3 rotation channels (semi-implicit Euler, sub-stepped)
class Spring6 {
  constructor(k, c) { this.k = k; this.c = c; this.x = new Float32Array(6); this.v = new Float32Array(6); }
  step(dt, target) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
    for (let s = 0; s < n; s++) for (let i = 0; i < 6; i++) {
      this.v[i] += ((target ? target[i] : 0) - this.x[i]) * this.k * h - this.v[i] * this.c * h;
      this.x[i] += this.v[i] * h;
    }
  }
  kick(i, amount) { this.v[i] += amount; }
  reset() { this.x.fill(0); this.v.fill(0); }
}

// keyframes: [t, x, y, z, rx, ry, rz] with smoothstep easing between keys
function sampleKeys(keys, t, out) {
  if (t <= keys[0][0]) { for (let i = 0; i < 6; i++) out[i] = keys[0][i + 1]; return out; }
  for (let k = 0; k < keys.length - 1; k++) {
    const a = keys[k], b = keys[k + 1];
    if (t <= b[0]) {
      let u = (t - a[0]) / (b[0] - a[0]);
      u = u * u * (3 - 2 * u);
      for (let i = 0; i < 6; i++) out[i] = a[i + 1] + (b[i + 1] - a[i + 1]) * u;
      return out;
    }
  }
  const l = keys[keys.length - 1];
  for (let i = 0; i < 6; i++) out[i] = l[i + 1];
  return out;
}

// reload choreography (normalised time). magOut = mag released, in0..in1 = new mag seated,
// charge = charging handle / slide release on empty reloads
const RELOADS = {
  ar: {
    tactical: { magOut: 0.24, in0: 0.42, in1: 0.6, keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.12, -0.02, -0.03, 0.01, 0.12, 0.1, 0.5],
      [0.22, -0.02, -0.02, 0.01, 0.17, 0.1, 0.53],
      [0.3, -0.02, -0.036, 0.01, 0.09, 0.1, 0.47],
      [0.5, -0.02, -0.04, 0.01, 0.08, 0.12, 0.5],
      [0.6, -0.02, -0.024, 0.004, 0.19, 0.1, 0.45],
      [0.67, -0.02, -0.036, 0.01, 0.1, 0.1, 0.48],
      [0.86, -0.004, -0.01, 0, 0.03, 0.02, 0.1],
      [1, 0, 0, 0, 0, 0, 0]] },
    empty: { magOut: 0.2, in0: 0.36, in1: 0.52, charge: 0.76, keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.1, -0.02, -0.03, 0.01, 0.12, 0.1, 0.5],
      [0.18, -0.02, -0.02, 0.01, 0.17, 0.1, 0.53],
      [0.26, -0.02, -0.036, 0.01, 0.09, 0.1, 0.47],
      [0.42, -0.02, -0.04, 0.01, 0.08, 0.12, 0.5],
      [0.52, -0.02, -0.024, 0.004, 0.19, 0.1, 0.45],
      [0.6, -0.01, -0.03, 0.01, 0.08, 0.0, 0.2],
      [0.7, 0.015, -0.02, 0.02, 0.06, -0.28, -0.3],
      [0.77, 0.015, -0.02, 0.055, 0.1, -0.28, -0.3],
      [0.82, 0.015, -0.02, 0.02, 0.04, -0.26, -0.28],
      [1, 0, 0, 0, 0, 0, 0]] },
  },
  pistol: {
    tactical: { magOut: 0.2, in0: 0.4, in1: 0.58, keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.15, -0.01, -0.01, 0.02, 0.22, -0.25, 0.35],
      [0.22, -0.01, 0.0, 0.02, 0.28, -0.25, 0.38],
      [0.45, -0.01, -0.02, 0.02, 0.2, -0.25, 0.35],
      [0.58, -0.01, -0.005, 0.015, 0.3, -0.22, 0.32],
      [0.66, -0.01, -0.018, 0.02, 0.2, -0.22, 0.33],
      [1, 0, 0, 0, 0, 0, 0]] },
    empty: { magOut: 0.18, in0: 0.36, in1: 0.52, charge: 0.72, keys: [
      [0, 0, 0, 0, 0, 0, 0],
      [0.14, -0.01, -0.01, 0.02, 0.22, -0.25, 0.35],
      [0.2, -0.01, 0.0, 0.02, 0.28, -0.25, 0.38],
      [0.4, -0.01, -0.02, 0.02, 0.2, -0.25, 0.35],
      [0.52, -0.01, -0.005, 0.015, 0.3, -0.22, 0.32],
      [0.64, 0.0, -0.01, 0.02, 0.1, 0.15, -0.15],
      [0.72, 0.0, 0.005, 0.03, 0.2, 0.15, -0.15],
      [0.8, 0.0, -0.01, 0.015, 0.05, 0.1, -0.1],
      [1, 0, 0, 0, 0, 0, 0]] },
  },
};

// ------------------------------------------------------------------ system
const _dir = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3(), _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _qi = new THREE.Quaternion();

export class Weapons {
  constructor({ camera, scene, sound, effects, sunDir }) {
    this.sunDir = sunDir ? sunDir.clone() : new THREE.Vector3(0.5, 1, 0.3).normalize();
    this.camera = camera;
    this.scene = scene;
    this.sound = sound;
    this.effects = effects;

    this.vScene = new THREE.Scene();
    this.vCam = new THREE.PerspectiveCamera(64, innerWidth / innerHeight, 0.01, 10);
    this.vScene.add(new THREE.HemisphereLight(0xcfe2ff, 0x4a3e30, 0.9));
    this.vSun = new THREE.DirectionalLight(0xfff1dc, 2.6);
    this.vSun.position.set(0.5, 1, 0.3);
    this.vScene.add(this.vSun);
    this.vFlashLight = new THREE.PointLight(0xffaa55, 0, 1.5, 2);
    this.vScene.add(this.vFlashLight);

    this.worldFlash = new THREE.PointLight(0xffaa55, 0, 9, 2);
    scene.add(this.worldFlash);

    this.holder = new THREE.Group();
    this.vScene.add(this.holder);

    this.list = [
      { def: WEAPONS.ar, model: buildAR() },
      { def: WEAPONS.pistol, model: buildHandgun() },
    ];
    for (const w of this.list) { this.holder.add(w.model.group); w.model.group.visible = false; }

    // shell casings
    this.shells = [];
    const sg = new THREE.CylinderGeometry(0.0045, 0.0045, 0.03, 6).rotateZ(Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(sg, gunMaterials().brass);
      m.visible = false;
      this.vScene.add(m);
      this.shells.push({ m, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 });
    }
    this.shellIdx = 0;

    // a copy of each magazine that falls out of view during reloads
    for (const w of this.list) {
      const drop = w.model.mag.clone();
      drop.visible = false;
      this.vScene.add(drop);
      w.model.dropMag = { m: drop, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 };
    }

    // throwing hand: gloved fist + sleeve holding a frag or a flashbang
    const GM = gunMaterials();
    this.hand = new THREE.Group();
    const fist = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 10), GM.glove);
    fist.scale.set(1, 0.85, 1.25);
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.035, 4, 8), GM.glove);
    thumb.position.set(-0.03, 0.02, -0.02); thumb.rotation.set(0.6, 0, 0.9);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.034, 0.035, 12), GM.gloveLeather);
    cuff.position.set(0.012, -0.03, 0.05); cuff.rotation.x = Math.PI / 2 - 0.35;
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.32, 6, 12), GM.sleeve);
    arm.position.set(0.05, -0.1, 0.2); arm.rotation.set(Math.PI / 2 - 0.45, 0, 0.25);
    this.hand.add(fist, thumb, cuff, arm);
    this.handNades = { frag: nadeModel('frag'), flash: nadeModel('flash') };
    this.handNades.frag.position.set(0, 0.045, -0.012);
    this.handNades.flash.position.set(0, 0.05, -0.01);
    for (const m of Object.values(this.handNades)) { m.visible = false; this.hand.add(m); }
    this.hand.visible = false;
    this.hand.scale.setScalar(0.85);
    this.vScene.add(this.hand);

    this.pose = new Spring6(230, 25);    // smooth transitions between poses
    this.dyn = new Spring6(110, 10);     // sway / movement inertia (bouncy)
    this.recoil = new Spring6(420, 24);  // per-shot kick
    this._poseT = new Float32Array(6);
    this._dynT = new Float32Array(6);
    this._key = new Float32Array(6);

    this.reset();
  }

  reset() {
    for (const w of this.list) { w.mag = w.def.mag; w.reserve = w.def.reserve; }
    this.idx = 0;
    this.cur = this.list[0];
    this.list.forEach((w, i) => (w.model.group.visible = i === 0));
    this.reloading = false;
    this.reloadEnd = 0;
    this.reloadStart = 0;
    this.switching = 0;     // >0 while lowering/raising
    this.switchTo = -1;
    this.lastShot = -1;
    this.adsT = 0;
    this.bloom = 0;
    this.pose?.reset(); this.dyn?.reset(); this.recoil?.reset();
    this.reloadEmpty = false;
    this.magDropped = false;
    this.sprintT = 0;
    this.flashTime = 0;
    this.raiseT = 0.6; // raise animation on spawn
    this.autoReloadAt = 0;
    this.triggerHeld = false;
    this.lowered = false; this.lowerT = 0;   // gun down while a grenade is in hand
    this.holdKind = null; this.throwT = 0;
    this.underhand = false; this.underT = 0; this.throwUnder = false;
  }

  // ---- grenade hand
  holdNade(kind) {
    this.holdKind = kind;
    this.lowered = true;
    this.reloading = false;
    for (const [k, m] of Object.entries(this.handNades)) { m.visible = k === kind; m.userData.spoon.visible = true; }
  }

  throwNade(under = false) {
    if (!this.holdKind) return;
    this.throwT = 0.38;
    this.throwUnder = under;
    this.lowered = false;
    this.handNades[this.holdKind].userData.spoon.visible = false;
  }

  dropNade() { this.holdKind = null; this.lowered = false; this.throwT = 0; this.hand.visible = false; }

  get def() { return this.cur.def; }

  spreadDeg(player) {
    const d = this.def;
    const base = d.hip + (d.ads - d.hip) * this.adsT;
    const move = d.moveSpread * Math.min(1, player.speed / 6.7) * (1 - this.adsT * 0.8);
    const air = player.body.onGround ? 0 : d.airSpread;
    return base + move + air + this.bloom * (1 - this.adsT * 0.7) + (player.crouching ? -0.4 : 0);
  }

  _startReload(now) {
    const w = this.cur;
    if (this.reloading || w.mag >= w.def.mag || w.reserve <= 0 || this.switching) return;
    this.reloading = true;
    this.reloadStart = now;
    const dur = w.mag === 0 ? w.def.reloadEmpty : w.def.reload;
    this.reloadEmpty = w.mag === 0;
    this.magDropped = false;
    this.reloadEnd = now + dur;
    this.sound.reload(w.def.id, dur);
  }

  _select(i) {
    if (i === this.idx && this.switchTo < 0) return;
    if (this.switchTo === i) return;
    this.switchTo = i;
    this.switching = 0.5;
    this.reloading = false;
    this.sound.swap();
  }

  // returns array of shot results [{origin, end, hit:{part,dmg}|null}]
  update(dt, input, player, now, enemyMeshes, worldMeshes) {
    const shots = [];
    const d = this.def;
    this.holder.visible = player.alive;
    if (!player.alive) return shots;

    // weapon switching
    if (input.hit('Digit1')) this._select(0);
    if (input.hit('Digit2')) this._select(1);
    if (input.wheel) this._select((this.switchTo >= 0 ? this.switchTo : this.idx) === 0 ? 1 : 0);
    if (input.hit('KeyQ')) this._select(this.idx === 0 ? 1 : 0);
    if (this.switching > 0) {
      const before = this.switching;
      this.switching -= dt;
      if (before > 0.25 && this.switching <= 0.25) {
        this.cur.model.group.visible = false;
        this.idx = this.switchTo;
        this.cur = this.list[this.idx];
        this.cur.model.group.visible = true;
      }
      if (this.switching <= 0) { this.switching = 0; this.switchTo = -1; }
    }

    if (input.hit('KeyR')) this._startReload(now);
    if (this.reloading && now >= this.reloadEnd) {
      const w = this.cur, need = w.def.mag - w.mag, take = Math.min(need, w.reserve);
      w.mag += take; w.reserve -= take;
      this.reloading = false;
    }
    if (this.autoReloadAt && now >= this.autoReloadAt) { this.autoReloadAt = 0; this._startReload(now); }

    this.lowerT += ((this.lowered || this.throwT > 0 ? 1 : 0) - this.lowerT) * Math.min(1, dt * 12);
    if (this.throwT > 0) {
      this.throwT -= dt;
      if (this.throwT <= 0) { this.throwT = 0; this.holdKind = null; this.raiseT = 0.45; }
    }

    // ADS
    const canAds = input.rmb && !player.sprinting && !player.mantling && !this.switching && !this.reloading && this.lowerT < 0.1;
    const adsSpeed = dt / this.def.adsTime;
    this.adsT = Math.max(0, Math.min(1, this.adsT + (canAds ? adsSpeed : -adsSpeed * 1.3)));
    player.adsT = this.adsT;
    this.sprintT += ((player.sprinting ? 1 : 0) - this.sprintT) * Math.min(1, dt * 10);

    // fire
    const w = this.cur;
    const interval = 60 / w.def.rpm;
    const wantFire = w.def.auto ? input.lmb : input.lmbPressed;
    if (!input.lmb) this.triggerHeld = false;
    const ready = !this.switching && !this.reloading && this.sprintT < 0.3 && this.raiseT <= 0.15 && !player.mantling && this.lowerT < 0.15 && !this.holdKind;
    if (wantFire && ready && now - this.lastShot >= interval - 0.002) {
      if (w.mag > 0) {
        shots.push(this._fire(player, now, enemyMeshes, worldMeshes));
        if (w.mag === 0) this.autoReloadAt = now + 0.3;
      } else if (!this.triggerHeld) {
        this.sound.dryFire();
        this._startReload(now);
      }
      this.triggerHeld = true;
    }
    this.bloom = Math.max(0, this.bloom - dt * (now - this.lastShot > 0.15 ? 6 : 1.5));

    this._animate(dt, input, player, now);
    return shots;
  }

  _fire(player, now, enemyMeshes, worldMeshes) {
    const w = this.cur, d = w.def, cam = this.camera;
    w.mag--;
    this.lastShot = now;

    // spread cone around view direction
    const spread = this.spreadDeg(player) * D2R;
    cam.updateMatrixWorld();
    cam.getWorldDirection(_dir);
    _right.setFromMatrixColumn(cam.matrixWorld, 0);
    _up.setFromMatrixColumn(cam.matrixWorld, 1);
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * Math.tan(spread / 2);
    _dir.addScaledVector(_right, Math.cos(a) * r).addScaledVector(_up, Math.sin(a) * r).normalize();

    const origin = cam.getWorldPosition(new THREE.Vector3());
    const ray = new THREE.Raycaster(origin, _dir, 0.05, 400);
    const hits = ray.intersectObjects(enemyMeshes.concat(worldMeshes), false);
    const h = hits[0];
    const end = h ? h.point.clone() : origin.clone().addScaledVector(_dir, 400);
    let hit = null, normal = null, surface = null;
    if (h && h.object.userData.part) {
      const part = h.object.userData.part;
      let dmg = d.dmg[part];
      if (h.distance > d.range) dmg = Math.round(dmg * 0.78);
      hit = { part, dmg };
      this.effects.impact(h.point, _dir.clone().negate(), 'flesh');
    } else if (h) {
      _n.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      surface = h.object.userData.surface || 'concrete';
      normal = _n.toArray().map(v => +v.toFixed(3));
      this.effects.impact(h.point, _n, surface);
      if (h.distance < 40) this.sound.impact(h.point, surface);
    }

    // recoil
    const adsK = 1 - this.adsT * 0.35, crouchK = player.crouching ? 0.8 : 1;
    player.pitch += d.recoilV * D2R * adsK * crouchK * (0.8 + Math.random() * 0.4);
    player.yaw += (Math.random() - 0.42) * 2 * d.recoilH * D2R * adsK;
    player.kickPitch += d.recoilV * 0.6 * D2R;
    const vk = d.kick * (1 - this.adsT * 0.55);
    this.recoil.kick(2, 0.55 * vk);                               // push back into the shoulder
    this.recoil.kick(1, 0.06 * vk);
    this.recoil.kick(3, 2.4 * vk);                                // muzzle climb
    this.recoil.kick(4, (Math.random() - 0.5) * 0.9 * vk);
    this.recoil.kick(5, (Math.random() - 0.5) * 2.2 * vk);        // random roll
    this.bloom = Math.min(d.bloomMax, this.bloom + d.bloom);

    // effects
    this.flashTime = now;
    const m = w.model;
    m.flash.visible = true;
    m.flash.rotation.z = Math.random() * Math.PI;
    m.flash.scale.setScalar((d.id === 'pistol' ? 0.07 : 0.1) * (0.8 + Math.random() * 0.5) * (1 - this.adsT * 0.4));
    if (m.slide) m.slide.position.z = m.slideBase + 0.03;
    const muzzleWorld = this.muzzleWorld(_v);
    this.worldFlash.position.copy(muzzleWorld);
    this.worldFlash.intensity = 25;
    this.vFlashLight.intensity = 2.5;
    this.effects.tracer(muzzleWorld, end, 520);
    this._ejectShell();
    this.sound.gunshot(d.id);

    return { origin: muzzleWorld.clone(), end, hit, normal, surface, weapon: d.id };
  }

  // muzzle position in world space (viewmodel space -> camera space -> world)
  muzzleWorld(out) {
    const m = this.cur.model;
    out.copy(m.muzzle);
    m.group.updateMatrixWorld(true);
    out.applyMatrix4(m.group.matrixWorld);
    // vScene is camera-relative; scale a bit so it lines up with the main camera FOV
    return out.applyMatrix4(this.camera.matrixWorld);
  }

  _ejectShell() {
    const s = this.shells[this.shellIdx++ % this.shells.length];
    const m = this.cur.model;
    s.m.position.copy(m.eject).applyMatrix4(m.group.matrixWorld);
    s.vel.set(0.9 + Math.random() * 0.4, 0.9 + Math.random() * 0.5, 0.25 + Math.random() * 0.2);
    s.spin.set(Math.random() * 20, Math.random() * 20, Math.random() * 20);
    s.life = 0.7;
    s.m.visible = true;
  }

  _animate(dt, input, player, now) {
    const d = this.def, m = this.cur.model, g = m.group;
    const ads = this.adsT, hipK = 1 - ads;

    // ---- base: hip <-> ADS (exact, so the sight lines up)
    const hp = d.hipPos, ap = d.adsPos;
    const ease = ads * ads * (3 - 2 * ads);
    let x = hp[0] + (ap[0] - hp[0]) * ease;
    let y = hp[1] + (ap[1] - hp[1]) * ease;
    let z = hp[2] + (ap[2] - hp[2]) * ease;
    let rx = 0, ry = 0, rz = 0;

    // ---- footstep-synced bob (figure-eight), stronger when sprinting
    const ph = player.bobPhase, bob = player.bobAmt * (1 - ads * 0.92);
    const sp = this.sprintT;
    x += Math.cos(ph) * (0.01 + 0.018 * sp) * bob;
    y += (Math.abs(Math.sin(ph)) - 1) * (0.009 + 0.014 * sp) * bob;
    rz += Math.sin(ph) * (0.012 + 0.05 * sp) * bob;
    ry += Math.cos(ph) * 0.01 * bob;
    // idle breathing; while aiming a slow drift of the sight
    y += Math.sin(now * 1.6) * 0.0015 * hipK;
    x += Math.sin(now * 0.83) * 0.0007 * ads;
    y += Math.sin(now * 1.57) * 0.0005 * ads;

    // ---- pose target (sprint / slide / mantle / crouch / switch / reload), smoothed by a spring
    const P = this._poseT;
    P.fill(0);
    P[0] += -0.04 * sp; P[1] += -0.035 * sp; P[2] += 0.03 * sp;
    P[3] += -0.38 * sp; P[4] += 0.75 * sp; P[5] += 0.28 * sp;
    if (player.sliding) { P[0] += -0.03; P[1] += -0.03; P[2] += 0.02; P[3] += 0.06; P[4] += 0.12; P[5] += 0.38 * hipK; }
    if (player.mantling) {
      const e = Math.sin(player.mantleT * Math.PI);
      P[0] += -0.07 * e; P[1] += -0.15 * e; P[2] += 0.05 * e; P[3] += -0.6 * e; P[4] += 0.35 * e; P[5] += 0.65 * e;
    }
    P[5] += player.crouchT * 0.05 * hipK;
    if (this.switching > 0) {
      const k = this.switching > 0.25 ? (0.5 - this.switching) / 0.25 : this.switching / 0.25;
      P[1] -= 0.25 * k; P[3] -= 0.7 * k; P[5] += 0.2 * k;
    }
    if (this.raiseT > 0) {
      this.raiseT = Math.max(0, this.raiseT - dt);
      const k = this.raiseT / 0.6;
      P[1] -= 0.25 * k; P[3] -= 0.7 * k; P[5] += 0.25 * k;
    }
    this._reloadAnim(now, P, m);
    const lk = this.lowerT;
    P[1] -= 0.3 * lk; P[3] -= 0.9 * lk; P[5] += 0.25 * lk;
    this.pose.step(dt, P);

    // ---- dynamics: mouse sway + movement inertia (lags behind and overshoots)
    const T = this._dynT, lv = player.localVel, swayK = 1 - ads * 0.82;
    const clampv = (v, l) => Math.max(-l, Math.min(l, v));
    T[0] = clampv(-input.dx * 0.00035 - lv.x * 0.003, 0.03) * swayK;
    T[1] = clampv(input.dy * 0.00025 - lv.y * 0.0035, 0.03) * swayK;
    T[2] = clampv(lv.z * 0.002, 0.015) * swayK;
    T[3] = clampv(-input.dy * 0.0012, 0.09) * swayK;
    T[4] = clampv(-input.dx * 0.0012, 0.09) * swayK;
    T[5] = clampv(-input.dx * 0.0009 - lv.x * 0.012, 0.12) * swayK;
    const ev = player.events;
    if (ev.jump) { this.dyn.kick(1, -0.25 * swayK); this.dyn.kick(3, -0.7 * swayK); }
    if (ev.land) { this.dyn.kick(1, -0.5 * ev.land * swayK); this.dyn.kick(3, -1.4 * ev.land * swayK); this.dyn.kick(5, (Math.random() - 0.5) * ev.land); }
    if (ev.mantle) { this.dyn.kick(1, -0.4); this.dyn.kick(5, 0.8); }
    this.dyn.step(dt, T);
    this.recoil.step(dt, null);

    const Pp = this.pose.x, D = this.dyn.x, R = this.recoil.x;
    g.position.set(x + Pp[0] + D[0] + R[0] * 0.02, y + Pp[1] + D[1] + R[1] * 0.02, z + Pp[2] + D[2] + R[2] * 0.06);
    g.rotation.set(rx + Pp[3] + D[3] + R[3] * 0.05, ry + Pp[4] + D[4] + R[4] * 0.04, rz + Pp[5] + D[5] + R[5] * 0.02);
    this.holder.position.set(D[0] * 0.3, D[1] * 0.3, 0);

    // pistol slide: recoils on each shot, locks back on empty, released at the end of an empty reload
    if (m.slide) {
      const locked = this.cur.mag === 0 && !(this.reloading && this._reloadK(now) > RELOADS.pistol.empty.charge);
      const target = m.slideBase + (locked ? 0.03 : 0);
      m.slide.position.z += (target - m.slide.position.z) * Math.min(1, dt * 30);
    }

    // muzzle flash fade
    const ft = now - this.flashTime;
    if (ft > 0.045) m.flash.visible = false;
    this.worldFlash.intensity = ft < 0.05 ? 25 * (1 - ft / 0.05) : 0;
    this.vFlashLight.intensity = ft < 0.05 ? 2.5 * (1 - ft / 0.05) : 0;
    this.vFlashLight.position.copy(m.muzzle).applyMatrix4(g.matrixWorld);

    // grenade hand: rises into view, pulls back while cooking, swings through on the throw
    this.hand.visible = !!this.holdKind && (lk > 0.05 || this.throwT > 0);
    if (this.hand.visible) {
      this.underT += ((this.lowered ? (this.underhand ? 1 : 0) : this.throwUnder ? 1 : 0) - this.underT) * Math.min(1, dt * 10);
      const u = this.underT;
      let hx = 0.19, hy = -0.2 - (1 - lk) * 0.22, hz = -0.43, hrx = 0.15, hry = -0.2, hrz = 0.1;
      // overhand: wound up behind the shoulder; underhand: hanging low, ready to swing up
      if (this.lowered) { hz += 0.05 * (1 - u); hy += 0.02 - 0.12 * u; hrx -= 0.35 * (1 - u) - 0.3 * u; hx += Math.sin(now * 1.6) * 0.002; }
      if (this.throwT > 0) {
        const k = 1 - this.throwT / 0.38, e = Math.sin(k * Math.PI);
        if (this.throwUnder) { hz -= 0.3 * k; hy += -0.1 + 0.2 * e - 0.15 * k * k; hrx = 0.45 - 0.9 * k; }
        else { hz -= 0.38 * k; hy += 0.14 * e - 0.25 * k * k; hx -= 0.08 * k; hrx = 0.15 - 1.4 * k; hrz += 0.4 * k; }
      }
      this.hand.position.set(hx + D[0] * 0.5, hy + D[1] * 0.5, hz);
      this.hand.rotation.set(hrx + D[3], hry + D[4], hrz + D[5]);
      // leaves the hand RELEASE_DELAY (0.12 s) into the swing
      if (this.throwT > 0) this.handNades[this.holdKind].visible = this.throwT > 0.26;
    }

    // shells + dropped magazines
    for (const sh of this.shells) this._fall(sh, dt, 6);
    for (const w of this.list) this._fall(w.model.dropMag, dt, 5);

    this.vSun.position.copy(this.sunDir).applyQuaternion(_qi.copy(this.camera.quaternion).invert());
    this.vCam.fov = 64 - 16 * ease * (d.id === 'ar' ? 1 : 0.6);
    this.vCam.updateProjectionMatrix();
  }

  _reloadK(now) { return Math.min(1, (now - this.reloadStart) / (this.reloadEnd - this.reloadStart)); }

  _reloadAnim(now, P, m) {
    if (!this.reloading) { m.mag.position.copy(m.magBase); m.mag.visible = true; return; }
    const R = RELOADS[this.def.id][this.reloadEmpty ? 'empty' : 'tactical'];
    const k = this._reloadK(now);
    const key = sampleKeys(R.keys, k, this._key);
    for (let i = 0; i < 6; i++) P[i] += key[i];
    // magazine: release -> falls away, new one rises into the well and seats with a slap
    if (k >= R.magOut && !this.magDropped) {
      this.magDropped = true;
      const dm = m.dropMag;
      m.group.updateMatrixWorld(true);
      m.mag.matrixWorld.decompose(dm.m.position, dm.m.quaternion, dm.m.scale);
      dm.vel.set(-0.05, -0.6, 0.15);
      dm.spin.set(2 + Math.random() * 2, 0, Math.random() * 3);
      dm.life = 0.9;
      dm.m.visible = true;
      this.recoil.kick(1, 0.15);
    }
    if (k < R.magOut) { m.mag.visible = true; m.mag.position.copy(m.magBase); }
    else if (k < R.in0) m.mag.visible = false;
    else {
      const u = Math.min(1, (k - R.in0) / (R.in1 - R.in0));
      const e = 1 - Math.pow(1 - u, 3);
      m.mag.visible = true;
      m.mag.position.set(m.magBase.x, m.magBase.y - 0.22 * (1 - e), m.magBase.z + 0.04 * (1 - e));
      if (u >= 1 && !this._seated) { this._seated = true; this.recoil.kick(3, 1.2); this.recoil.kick(1, 0.3); }
    }
    if (k < R.in1) this._seated = false;
    if (R.charge && k >= R.charge && !this._charged) { this._charged = true; this.recoil.kick(2, 0.8); this.recoil.kick(3, -0.8); }
    if (!R.charge || k < R.charge) this._charged = false;
  }

  _fall(o, dt, gravity) {
    if (o.life <= 0) return;
    o.life -= dt;
    if (o.life <= 0) { o.m.visible = false; return; }
    o.vel.y -= gravity * dt;
    o.m.position.addScaledVector(o.vel, dt);
    o.m.rotation.x += o.spin.x * dt; o.m.rotation.y += o.spin.y * dt; o.m.rotation.z += o.spin.z * dt;
  }

  // ammo for HUD
  get ammo() { return { mag: this.cur.mag, reserve: this.cur.reserve, name: this.def.name, reloading: this.reloading, max: this.def.mag }; }
}
