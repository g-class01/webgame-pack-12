// Remote opponent: procedural soldier model, animation and snapshot interpolation.
import * as THREE from 'three';
import { flashTexture } from './effects.js';
import { RiggedSoldier } from './soldier.js';

const INTERP_DELAY = 0.1; // seconds behind the newest snapshot

function camo(cols, base) {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 80; i++) {
    g.fillStyle = cols[i % cols.length];
    g.beginPath();
    g.ellipse(Math.random() * S, Math.random() * S, 5 + Math.random() * 12, 3 + Math.random() * 7, Math.random() * 3, 0, 7);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const _z = new THREE.Vector3(0, 0, 1);
const _y = new THREE.Vector3(0, -1, 0);

export class Soldier {
  constructor(scene, shadows) {
    const M = {
      uniform: new THREE.MeshStandardMaterial({ map: camo(['#5d5240', '#8a7a5c', '#3e3a2e', '#a3946f'], '#776a50'), roughness: 1 }),
      vest: new THREE.MeshStandardMaterial({ color: 0x3a3a30, roughness: 0.85 }),
      skin: new THREE.MeshStandardMaterial({ color: 0xb98c6c, roughness: 0.7 }),
      helmet: new THREE.MeshStandardMaterial({ color: 0x4a4a3c, roughness: 0.75 }),
      black: new THREE.MeshStandardMaterial({ color: 0x1d1d1d, roughness: 0.8 }),
      gun: new THREE.MeshStandardMaterial({ color: 0x232426, roughness: 0.4, metalness: 0.8 }),
      band: new THREE.MeshStandardMaterial({ color: 0xb01c14, roughness: 0.8, emissive: 0x300000 }),
    };
    this.hitMeshes = [];
    const mk = (geo, mat, part, parent, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = shadows;
      if (part) { m.userData.part = part; this.hitMeshes.push(m); }
      parent.add(m);
      return m;
    };
    const limbSeg = (parent, a, b, r, mat, part) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
      const m = mk(new THREE.CapsuleGeometry(r, A.distanceTo(B), 3, 8).rotateX(Math.PI / 2), mat, part, parent);
      m.position.lerpVectors(A, B, 0.5);
      m.quaternion.setFromUnitVectors(_z, B.clone().sub(A).normalize());
      return m;
    };

    const root = this.root = new THREE.Group();
    root.rotation.order = 'YXZ';
    scene.add(root);

    const pelvis = this.pelvis = new THREE.Group();
    pelvis.position.y = 0.95;
    root.add(pelvis);
    mk(new THREE.BoxGeometry(0.34, 0.18, 0.22), M.uniform, 'body', pelvis);
    mk(new THREE.BoxGeometry(0.36, 0.05, 0.24), M.black, null, pelvis, 0, 0.07, 0); // belt

    // legs
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.1, -0.05, 0);
      pelvis.add(hip);
      mk(new THREE.CapsuleGeometry(0.085, 0.3, 3, 8), M.uniform, 'limb', hip, 0, -0.22, 0);
      const knee = new THREE.Group();
      knee.position.y = -0.44;
      hip.add(knee);
      mk(new THREE.CapsuleGeometry(0.07, 0.3, 3, 8), M.uniform, 'limb', knee, 0, -0.2, 0);
      mk(new THREE.BoxGeometry(0.11, 0.09, 0.26), M.black, 'limb', knee, 0, -0.43, -0.05);
      mk(new THREE.BoxGeometry(0.15, 0.13, 0.05), M.black, null, knee, 0, 0, -0.07); // knee pad
      this.legs.push({ hip, knee });
    }

    // upper body
    const spine = this.spine = new THREE.Group();
    spine.position.y = 0.08;
    pelvis.add(spine);
    mk(new THREE.BoxGeometry(0.38, 0.52, 0.22), M.uniform, 'body', spine, 0, 0.27, 0);
    mk(new THREE.BoxGeometry(0.42, 0.36, 0.29), M.vest, 'body', spine, 0, 0.3, 0);
    for (let i = 0; i < 3; i++) mk(new THREE.BoxGeometry(0.09, 0.12, 0.05), M.vest, null, spine, -0.11 + i * 0.11, 0.22, -0.165); // pouches

    const neck = this.neck = new THREE.Group();
    neck.position.y = 0.55;
    spine.add(neck);
    mk(new THREE.CylinderGeometry(0.055, 0.06, 0.08, 8), M.skin, 'head', neck, 0, 0.03, 0);
    mk(new THREE.SphereGeometry(0.11, 14, 10), M.skin, 'head', neck, 0, 0.15, 0);
    const helmet = mk(new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), M.helmet, 'head', neck, 0, 0.17, 0.01);
    helmet.scale.set(1, 0.95, 1.08);
    mk(new THREE.BoxGeometry(0.15, 0.035, 0.03), M.black, null, neck, 0, 0.17, -0.105); // goggles strap/visor

    // arms + rifle pivot at the shoulders
    const arms = this.arms = new THREE.Group();
    arms.position.y = 0.45;
    spine.add(arms);
    limbSeg(arms, [0.22, 0, 0], [0.22, -0.24, -0.1], 0.06, M.uniform, 'limb');
    limbSeg(arms, [0.22, -0.24, -0.1], [0.1, -0.16, -0.32], 0.05, M.uniform, 'limb');
    mk(new THREE.BoxGeometry(0.15, 0.06, 0.02), M.band, null, arms, 0.22, -0.08, -0.03).rotation.y = Math.PI / 2;
    limbSeg(arms, [-0.22, 0, 0], [-0.2, -0.2, -0.28], 0.06, M.uniform, 'limb');
    limbSeg(arms, [-0.2, -0.2, -0.28], [0.03, -0.1, -0.52], 0.05, M.uniform, 'limb');
    mk(new THREE.SphereGeometry(0.045, 8, 6), M.black, null, arms, 0.1, -0.16, -0.33);
    mk(new THREE.SphereGeometry(0.045, 8, 6), M.black, null, arms, 0.03, -0.1, -0.53);

    const rifle = this.rifle = new THREE.Group();
    rifle.position.set(0.08, -0.09, -0.3);
    arms.add(rifle);
    mk(new THREE.BoxGeometry(0.05, 0.08, 0.46), M.gun, null, rifle, 0, 0, -0.1);
    mk(new THREE.BoxGeometry(0.04, 0.07, 0.2), M.gun, null, rifle, 0, -0.01, 0.2);
    mk(new THREE.BoxGeometry(0.03, 0.15, 0.06), M.gun, null, rifle, 0, -0.1, -0.08).rotation.x = 0.2;
    mk(new THREE.CylinderGeometry(0.012, 0.012, 0.25, 6).rotateX(Math.PI / 2), M.gun, null, rifle, 0, 0.01, -0.45);
    mk(new THREE.BoxGeometry(0.03, 0.04, 0.06), M.gun, null, rifle, 0, 0.06, -0.08);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.01, -0.6);
    rifle.add(this.muzzle);

    const flashMat = new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    this.flash = new THREE.Sprite(flashMat);
    this.flash.scale.setScalar(0.5);
    this.flash.visible = false;
    this.muzzle.add(this.flash);

    this.walkPhase = 0;
    this.deadT = -1;
  }

  pose(dt, { speed, crouch, pitch, sprint, forwardness }) {
    const c = crouch;
    this.walkPhase += speed * dt * (sprint ? 2.1 : 2.6);
    const k = Math.min(1, speed / 4.5) * (1 - c * 0.5);
    const amp = sprint ? 0.75 : 0.5;
    const dirSign = forwardness < -0.3 ? -1 : 1;
    this.pelvis.position.y = 0.95 - 0.38 * c - Math.abs(Math.sin(this.walkPhase)) * 0.03 * k;
    this.legs.forEach((L, i) => {
      const ph = this.walkPhase + i * Math.PI;
      L.hip.rotation.x = Math.sin(ph) * amp * k * dirSign + 1.1 * c;
      L.knee.rotation.x = -Math.max(0, Math.sin(ph + 1.9)) * 0.9 * k - 1.9 * c;
    });
    const lean = sprint ? 0.25 : 0.06 * k;
    this.spine.rotation.x = -lean + pitch * 0.3 + c * 0.15;
    this.arms.rotation.x = pitch * 0.7 - c * 0.15 + (sprint ? -0.6 : 0);
    this.arms.rotation.y = sprint ? 0.6 : 0;
    this.neck.rotation.x = pitch * 0.4 - c * 0.1 + (sprint ? 0.3 : 0);
  }

  die() { this.deadT = 0; }
  revive() { this.deadT = -1; this.root.rotation.x = 0; this.root.visible = true; }

  updateDeath(dt) {
    if (this.deadT < 0) return;
    this.deadT += dt;
    const t = Math.min(1, this.deadT / 0.7);
    const e = t * t;
    this.root.rotation.x = e * Math.PI * 0.48;
    this.legs.forEach(L => { L.knee.rotation.x = -0.6 * e; });
    if (this.deadT > 4) this.root.visible = false;
  }
}

export class RemotePlayer {
  constructor(scene, shadows) {
    this.soldier = new Soldier(scene, shadows);
    this.snaps = [];
    this.offset = null; // estimated (local clock - remote clock)
    this.pos = new THREE.Vector3(0, -100, 0);
    this.yaw = 0; this.pitch = 0; this.crouch = 0;
    this.alive = false;
    this.speed = 0;
    this.lastPos = new THREE.Vector3();
    this.lastY = 0;
    this.stepDist = 0;
    this.flashT = 0;
    this.lastFireT = -99;
    this.name = 'ENEMY';
    this.soldier.root.visible = false;
    this.light = new THREE.PointLight(0xffaa55, 0, 10, 2);
    scene.add(this.light);

    // upgrade to the rigged, animated soldier when it finishes loading
    this.onLoadProgress = null; // (0..1) while the model downloads
    this.ready = RiggedSoldier.load(scene, shadows, e => { if (e.total) this.onLoadProgress?.(e.loaded / e.total); }).then(s => {
      const old = this.soldier;
      s.root.visible = old.root.visible;
      s.deadT = old.deadT;
      scene.remove(old.root);
      this.soldier = s;
    }).catch(e => console.warn('Rigged soldier failed to load, using the procedural fallback.', e));
  }

  get hitMeshes() { return this.alive && this.soldier.root.visible && this.soldier.deadT < 0 ? this.soldier.hitMeshes : []; }

  push(s, nowSec) {
    const off = nowSec - s.ts;
    if (this.offset === null || off < this.offset) this.offset = off;
    else this.offset += (off - this.offset) * 0.01;
    s.lt = s.ts + this.offset;
    // insert ordered
    let i = this.snaps.length;
    while (i > 0 && this.snaps[i - 1].lt > s.lt) i--;
    this.snaps.splice(i, 0, s);
    if (this.snaps.length > 40) this.snaps.shift();
  }

  reset() { this.snaps.length = 0; this.offset = null; }

  muzzleWorld(out) { this.soldier.muzzle.updateWorldMatrix(true, false); return this.soldier.muzzle.getWorldPosition(out); }
  headWorld(out) { return out.set(this.pos.x, this.pos.y + 1.6 - this.crouch * 0.55, this.pos.z); }

  fireFx(now) {
    this.flashT = now;
    this.lastFireT = now;
    this.soldier.flash.visible = true;
    this.soldier.flash.material.rotation = Math.random() * 6.28;
  }

  update(dt, nowSec, sound) {
    const S = this.snaps;
    if (S.length) {
      const rt = nowSec - INTERP_DELAY;
      let a = S[0], b = S[0];
      for (let i = S.length - 1; i >= 0; i--) {
        if (S[i].lt <= rt) { a = S[i]; b = S[i + 1] || S[i]; break; }
      }
      // drop very old snapshots
      while (S.length > 2 && S[1].lt < rt) S.shift();
      const span = b.lt - a.lt;
      const t = span > 0 ? Math.max(0, Math.min(1, (rt - a.lt) / span)) : 1;
      const teleport = Math.hypot(b.x - a.x, b.z - a.z) > 4;
      const k = teleport ? 1 : t;
      this.pos.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
      let dy = b.yaw - a.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw = a.yaw + dy * k;
      this.pitch = a.pitch + (b.pitch - a.pitch) * k;
      this.crouch = a.c + (b.c - a.c) * k;
      this.sprint = b.sp;
      this.slide = !!b.sl;
      this.air = b.g === 0;
      const wasAlive = this.alive;
      this.alive = !!b.a;
      if (wasAlive && !this.alive) this.soldier.die();
      if (!wasAlive && this.alive) this.soldier.revive();
    }

    const sol = this.soldier;
    const moved = Math.hypot(this.pos.x - this.lastPos.x, this.pos.z - this.lastPos.z);
    const inst = dt > 0 ? moved / dt : 0;
    this.speed += (Math.min(inst, 8) - this.speed) * Math.min(1, dt * 10);
    const vx = this.pos.x - this.lastPos.x, vz = this.pos.z - this.lastPos.z;
    const fwd = moved > 1e-4 ? (-Math.sin(this.yaw) * vx - Math.cos(this.yaw) * vz) / moved : 1;
    const side = moved > 1e-4 ? (Math.cos(this.yaw) * vx - Math.sin(this.yaw) * vz) / moved : 0;
    if (moved > 1e-4) this.moveAng = Math.atan2(side, fwd);
    this.lastPos.copy(this.pos);

    if (this.alive || sol.deadT >= 0) {
      if (sol.deadT < 0) sol.root.visible = true;
      sol.root.position.copy(this.pos);
      sol.root.rotation.y = this.yaw;
      if (sol.deadT < 0) sol.pose(dt, { speed: this.speed, crouch: this.crouch, pitch: this.pitch, sprint: this.sprint, forwardness: fwd, moveAng: this.moveAng || 0, air: this.air, slide: this.slide });
      sol.updateDeath(dt);
    } else {
      sol.root.visible = false;
    }

    // remote footsteps (crouch walking is silent)
    const vy = dt > 0 ? Math.abs(this.pos.y - this.lastY) / dt : 0;
    this.lastY = this.pos.y;
    if (this.alive && this.speed > 1.2 && this.crouch < 0.5 && !this.air && !this.slide) {
      this.stepDist += this.speed * dt;
      if (this.stepDist > (this.sprint ? 2.2 : 1.9)) {
        this.stepDist = 0;
        sound.footstep(this.pos, this.sprint ? 1.6 : 1.1);
      }
    }

    const ft = nowSec - this.flashT;
    if (ft > 0.05) sol.flash.visible = false;
    else sol.flash.scale.setScalar(0.4 + Math.random() * 0.3);
    if (ft < 0.06) { this.muzzleWorld(this.light.position); this.light.intensity = 30 * (1 - ft / 0.06); }
    else this.light.intensity = 0;
  }
}
