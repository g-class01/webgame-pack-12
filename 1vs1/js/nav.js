// Navigation for the practice bot. The map is built from axis-aligned boxes,
// so it is sampled into a layered grid (ground, stair steps, the tower deck...)
// of spots a body can stand on. Neighbouring spots are linked when the body
// could walk, step up or drop between them, and A* / Dijkstra run over that.
// Paths are string-pulled so the bot walks straight lines between corners
// instead of zig-zagging from cell to cell.
import * as THREE from 'three';
import { ARENA } from './world.js';
import { RADIUS, STAND_H, STEP_H } from './physics.js';

export const CELL = 0.35;
const MAX_DROP = 3.2;
const BUCKET = 4;
const NARROW_COST = 1.6;   // keep paths off walls unless there is no other way
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

class Heap {
  constructor() { this.ids = []; this.pri = []; }
  clear() { this.ids.length = 0; this.pri.length = 0; }
  get size() { return this.ids.length; }
  push(id, p) {
    const I = this.ids, P = this.pri;
    let i = I.length;
    I.push(id); P.push(p);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (P[up] <= p) break;
      I[i] = I[up]; P[i] = P[up]; i = up;
    }
    I[i] = id; P[i] = p;
  }
  pop() {
    const I = this.ids, P = this.pri;
    const top = I[0];
    const id = I.pop(), p = P.pop();
    const n = I.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && P[c + 1] < P[c]) c++;
        if (P[c] >= p) break;
        I[i] = I[c]; P[i] = P[c]; i = c;
      }
      I[i] = id; P[i] = p;
    }
    return top;
  }
}

export class NavGrid {
  constructor(world) {
    this.world = world;
    this.x0 = ARENA.minX; this.z0 = ARENA.minZ;
    this.nx = Math.ceil((ARENA.maxX - ARENA.minX) / CELL);
    this.nz = Math.ceil((ARENA.maxZ - ARENA.minZ) / CELL);
    this._buckets();
    this._nodes();
    this._edges();
    const n = this.count;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.gen = 0;
    this.heap = new Heap();
    this._reachability();
  }

  // ------------------------------------------------------------------ build
  _buckets() {
    this.bnx = Math.ceil((ARENA.maxX - ARENA.minX) / BUCKET) + 2;
    this.bnz = Math.ceil((ARENA.maxZ - ARENA.minZ) / BUCKET) + 2;
    this.buckets = Array.from({ length: this.bnx * this.bnz }, () => []);
    const m = 1.0; // larger than any query radius
    for (const b of this.world.colliders) {
      const i0 = this._bx(b.min.x - m), i1 = this._bx(b.max.x + m);
      const j0 = this._bz(b.min.z - m), j1 = this._bz(b.max.z + m);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.buckets[j * this.bnx + i].push(b);
    }
  }
  _bx(x) { return Math.max(0, Math.min(this.bnx - 1, Math.floor((x - this.x0) / BUCKET) + 1)); }
  _bz(z) { return Math.max(0, Math.min(this.bnz - 1, Math.floor((z - this.z0) / BUCKET) + 1)); }
  _near(x, z) { return this.buckets[this._bz(z) * this.bnx + this._bx(x)]; }

  _hits(list, x, y, z, h, r) {
    for (const b of list) {
      if (x + r > b.min.x && x - r < b.max.x && z + r > b.min.z && z - r < b.max.z && y + h > b.min.y && y < b.max.y) return true;
    }
    return false;
  }

  _nodes() {
    const { nx, nz } = this;
    const R = RADIUS + 0.03;
    const X = [], Y = [], Z = [], W = [], C = [];
    this.cellStart = new Int32Array(nx * nz + 1);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      this.cellStart[c] = X.length;
      const x = this.x0 + (i + 0.5) * CELL, z = this.z0 + (j + 0.5) * CELL;
      const list = this._near(x, z);
      // anything the body would rest on here is a candidate floor
      const floors = [0];
      for (const b of list) {
        if (x + R > b.min.x && x - R < b.max.x && z + R > b.min.z && z - R < b.max.z && b.max.y < 8) floors.push(b.max.y);
      }
      floors.sort((a, b) => a - b);
      let prev = -1;
      for (const y of floors) {
        if (y - prev < 0.01) continue;
        prev = y;
        if (this._hits(list, x, y + 0.01, z, STAND_H, R)) continue;
        X.push(x); Y.push(y); Z.push(z); C.push(c);
        W.push(this._hits(list, x, y + 0.05, z, 1.6, 0.75) ? 0 : 1);
      }
    }
    this.cellStart[nx * nz] = X.length;
    this.count = X.length;
    this.X = Float32Array.from(X); this.Y = Float32Array.from(Y); this.Z = Float32Array.from(Z);
    this.wide = Uint8Array.from(W); this.cellOf = Int32Array.from(C);
  }

  _edges() {
    const { nx, nz, X, Y, Z, wide, cellStart, cellOf } = this;
    const R = RADIUS + 0.03;
    const start = new Int32Array(this.count + 1);
    const to = [], cost = [];
    const hasNear = (c, y0, y1) => {
      for (let k = cellStart[c]; k < cellStart[c + 1]; k++) {
        if (Math.abs(Y[k] - y0) <= STEP_H || Math.abs(Y[k] - y1) <= STEP_H) return true;
      }
      return false;
    };
    for (let a = 0; a < this.count; a++) {
      start[a] = to.length;
      const c = cellOf[a], i = c % nx, j = (c / nx) | 0;
      for (const [di, dj] of DIRS) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
        const c2 = nj * nx + ni;
        const diag = di && dj;
        for (let b = cellStart[c2]; b < cellStart[c2 + 1]; b++) {
          const dy = Y[b] - Y[a];
          if (dy > STEP_H - 0.03 || dy < -MAX_DROP) continue;
          // dropping off a ledge: there must be room to step out at our height first
          if (dy < -STEP_H && this._hits(this._near(X[b], Z[b]), X[b], Y[a] + 0.01, Z[b], STAND_H, R)) continue;
          // no cutting diagonally past a corner
          if (diag && !(hasNear(j * nx + ni, Y[a], Y[b]) && hasNear(nj * nx + i, Y[a], Y[b]))) continue;
          to.push(b);
          cost.push((diag ? CELL * Math.SQRT2 : CELL) * (wide[b] ? 1 : NARROW_COST) + (dy < -STEP_H ? 1.5 : 0));
        }
      }
    }
    start[this.count] = to.length;
    this.eStart = start;
    this.eTo = Int32Array.from(to);
    this.eCost = Float32Array.from(cost);
  }

  // Only spots reachable from the spawns are useful (container roofs are not).
  _reachability() {
    this.reach = new Uint8Array(this.count).fill(1); // let nearest() see everything while seeding
    const seeds = this.world.spawns.map(s => this.nearest(s.x, 0, s.z)).filter(n => n >= 0);
    this.reach.fill(0);
    const queue = [...seeds];
    for (const s of seeds) this.reach[s] = 1;
    while (queue.length) {
      const a = queue.pop();
      for (let e = this.eStart[a]; e < this.eStart[a + 1]; e++) {
        const b = this.eTo[e];
        if (!this.reach[b]) { this.reach[b] = 1; queue.push(b); }
      }
    }
  }

  // ---------------------------------------------------------------- queries
  cellIndex(x, z) {
    const i = Math.floor((x - this.x0) / CELL), j = Math.floor((z - this.z0) / CELL);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    return j * this.nx + i;
  }

  // Closest reachable spot, preferring the floor level nearest to y.
  nearest(x, y, z, maxRing = 14) {
    const ci = Math.floor((x - this.x0) / CELL), cj = Math.floor((z - this.z0) / CELL);
    let best = -1, bd = Infinity;
    for (let r = 0; r <= maxRing; r++) {
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
        const c = j * this.nx + i;
        for (let n = this.cellStart[c]; n < this.cellStart[c + 1]; n++) {
          if (!this.reach[n]) continue;
          const d = Math.hypot(this.X[n] - x, this.Z[n] - z) + Math.max(0, Math.abs(this.Y[n] - y) - 0.3) * 3;
          if (d < bd) { bd = d; best = n; }
        }
      }
      if (best >= 0 && r * CELL > bd) break;
    }
    return best;
  }

  // Spot in this exact cell at a height the body could step to from y.
  at(x, y, z) {
    const c = this.cellIndex(x, z);
    if (c < 0) return -1;
    let best = -1, bd = STEP_H + 0.01;
    for (let n = this.cellStart[c]; n < this.cellStart[c + 1]; n++) {
      const d = Math.abs(this.Y[n] - y);
      if (this.reach[n] && d < bd) { bd = d; best = n; }
    }
    return best;
  }

  pos(n, out = new THREE.Vector3()) { return out.set(this.X[n], this.Y[n], this.Z[n]); }

  // A*. costFn(node) multiplies the cost of entering a node (e.g. exposure).
  path(from, to, costFn = null, maxExpand = 45000) {
    const { X, Y, Z, g, parent, seen, closed, heap, eStart, eTo, eCost } = this;
    const gen = ++this.gen;
    const tx = X[to], ty = Y[to], tz = Z[to];
    const h = n => Math.hypot(X[n] - tx, Z[n] - tz) + Math.abs(Y[n] - ty) * 0.5;
    heap.clear();
    g[from] = 0; parent[from] = -1; seen[from] = gen;
    heap.push(from, h(from));
    let expanded = 0;
    while (heap.size) {
      const a = heap.pop();
      if (closed[a] === gen) continue;
      closed[a] = gen;
      if (a === to) break;
      if (++expanded > maxExpand) return null;
      for (let e = eStart[a]; e < eStart[a + 1]; e++) {
        const b = eTo[e];
        if (closed[b] === gen) continue;
        const c = g[a] + eCost[e] * (costFn ? costFn(b) : 1);
        if (seen[b] !== gen || c < g[b]) {
          seen[b] = gen; g[b] = c; parent[b] = a;
          heap.push(b, c + h(b) * 1.15);
        }
      }
    }
    if (closed[to] !== gen) return null;
    return this._trace(to);
  }

  // Dijkstra out to maxCost. Returns the visited nodes; g/parent stay valid
  // (for trace()) until the next query.
  flood(from, maxCost, costFn = null) {
    const { g, parent, seen, closed, heap, eStart, eTo, eCost } = this;
    const gen = ++this.gen;
    heap.clear();
    g[from] = 0; parent[from] = -1; seen[from] = gen;
    heap.push(from, 0);
    const out = [];
    while (heap.size) {
      const a = heap.pop();
      if (closed[a] === gen) continue;
      closed[a] = gen;
      out.push(a);
      for (let e = eStart[a]; e < eStart[a + 1]; e++) {
        const b = eTo[e];
        if (closed[b] === gen) continue;
        const c = g[a] + eCost[e] * (costFn ? costFn(b) : 1);
        if (c > maxCost) continue;
        if (seen[b] !== gen || c < g[b]) { seen[b] = gen; g[b] = c; parent[b] = a; heap.push(b, c); }
      }
    }
    return out;
  }

  _trace(n) {
    const ids = [];
    for (let k = n; k >= 0; k = this.parent[k]) ids.push(k);
    return ids.reverse();
  }
  trace(n) { return this._trace(n); }

  // Can the body walk a straight line from node p to node q?
  walkLine(p, q) {
    const { X, Y, Z } = this;
    const dx = X[q] - X[p], dz = Z[q] - Z[p];
    const L = Math.hypot(dx, dz);
    const steps = Math.ceil(L / (CELL * 0.5));
    const narrowOk = !this.wide[p] || !this.wide[q];
    let y = Y[p];
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const m = this.at(X[p] + dx * t, y, Z[p] + dz * t);
      if (m < 0 || (!this.wide[m] && !narrowOk)) return false;
      if (Y[m] - y > STEP_H - 0.03) return false;
      y = Y[m];
    }
    return Math.abs(Y[q] - y) <= STEP_H;
  }

  // Node path -> corner points.
  smooth(ids) {
    const pts = [];
    let a = 0;
    pts.push(this.pos(ids[0]));
    while (a < ids.length - 1) {
      let best = a + 1;
      for (let k = a + 2; k < ids.length && k - a < 70; k++) {
        if (this.walkLine(ids[a], ids[k])) best = k;
        else if (k - best > 8) break;
      }
      pts.push(this.pos(ids[best]));
      a = best;
    }
    return pts;
  }

  // Cost multiplier for spots visible from `from` (eye position). Results are
  // cached per ~1.4 m block so a whole search costs only a few hundred rays.
  exposure(from, weight = 4, range = 70) {
    const cache = new Map();
    const p = new THREE.Vector3();
    const eye = from.clone();
    return n => {
      const c = this.cellOf[n];
      const key = ((((c / this.nx) | 0) >> 2) * 512 + ((c % this.nx) >> 2)) * 16 + Math.round(this.Y[n]);
      let v = cache.get(key);
      if (v === undefined) {
        p.set(this.X[n], this.Y[n] + 1.5, this.Z[n]);
        v = p.distanceTo(eye) < range && this.world.lineOfSight(eye, p) ? weight : 1;
        cache.set(key, v);
      }
      return v;
    };
  }
}
