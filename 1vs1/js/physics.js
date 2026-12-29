// Simple kinematic AABB body vs. static box colliders with step-up.
import * as THREE from 'three';

export const RADIUS = 0.33;
export const STAND_H = 1.8;
export const CROUCH_H = 1.15;
export const STEP_H = 0.45;
export const GRAVITY = 20;
const EPS = 0.001;

export class Body {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.height = STAND_H;
    this.onGround = false;
    this.stepped = 0; // vertical amount stepped this frame (for camera smoothing)
  }

  hits(x, y, z, h) {
    const r = RADIUS;
    for (const b of this.world.colliders) {
      if (x + r > b.min.x && x - r < b.max.x && z + r > b.min.z && z - r < b.max.z && y + h > b.min.y && y < b.max.y) return b;
    }
    return null;
  }

  canStand() {
    return !this.hits(this.pos.x, this.pos.y + 0.01, this.pos.z, STAND_H);
  }

  move(dt) {
    this.stepped = 0;
    // sub-step to avoid tunnelling at low frame rates
    const steps = Math.max(1, Math.ceil(this.vel.length() * dt / 0.25));
    const h = dt / steps;
    let grounded = false;
    for (let i = 0; i < steps; i++) {
      this._axis('x', this.vel.x * h);
      this._axis('z', this.vel.z * h);
      grounded = this._vertical(this.vel.y * h) || grounded;
    }
    this.onGround = grounded;
  }

  _axis(ax, d) {
    if (!d) return;
    const p = this.pos;
    p[ax] += d;
    for (let guard = 0; guard < 4; guard++) {
      const b = this.hits(p.x, p.y, p.z, this.height);
      if (!b) return;
      const up = b.max.y - p.y;
      if (this.onGround && up > 0 && up <= STEP_H && !this.hits(p.x, b.max.y + EPS, p.z, this.height)) {
        p.y = b.max.y + EPS;
        this.stepped += up;
        continue;
      }
      p[ax] = d > 0 ? b.min[ax] - RADIUS - EPS : b.max[ax] + RADIUS + EPS;
      this.vel[ax] = 0;
    }
  }

  _vertical(d) {
    const p = this.pos;
    p.y += d;
    let grounded = false;
    for (let guard = 0; guard < 4; guard++) {
      const b = this.hits(p.x, p.y, p.z, this.height);
      if (!b) break;
      if (d <= 0) { p.y = b.max.y; grounded = true; }
      else p.y = b.min.y - this.height - EPS;
      this.vel.y = 0;
    }
    if (p.y <= 0) { p.y = 0; this.vel.y = Math.max(0, this.vel.y); grounded = true; }
    // standing check (resting exactly on a top surface)
    if (!grounded && d <= 0 && this.hits(p.x, p.y - 0.02, p.z, 0.02)) grounded = true;
    return grounded;
  }
}
