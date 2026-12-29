export class Input {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.pressed = new Set();
    this.dx = 0; this.dy = 0;
    this.lmb = false; this.rmb = false;
    this.lmbPressed = false;
    this.wheel = 0;
    this.locked = false;

    addEventListener('keydown', e => {
      if (!this.locked) return;
      if (['Tab', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.lmb = this.rmb = false; });
    addEventListener('mousemove', e => {
      if (!this.locked) return;
      // ignore occasional huge spikes some browsers emit on pointer lock
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX; this.dy += e.movementY;
    });
    addEventListener('mousedown', e => {
      if (!this.locked) return;
      if (e.button === 0) { this.lmb = true; this.lmbPressed = true; }
      if (e.button === 2) this.rmb = true;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.lmb = false;
      if (e.button === 2) this.rmb = false;
    });
    addEventListener('wheel', e => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) { this.keys.clear(); this.lmb = this.rmb = false; }
    });
  }

  lock() {
    // may be refused without a user gesture; the "click to play" overlay covers that case
    try {
      const p = this.el.requestPointerLock({ unadjustedMovement: true });
      if (p?.catch) p.catch(() => { try { this.el.requestPointerLock()?.catch?.(() => {}); } catch {} });
    } catch {}
  }

  down(code) { return this.keys.has(code); }
  hit(code) { const h = this.pressed.has(code); this.pressed.delete(code); return h; }

  endFrame() {
    this.dx = this.dy = 0;
    this.wheel = 0;
    this.lmbPressed = false;
    this.pressed.clear();
  }
}
