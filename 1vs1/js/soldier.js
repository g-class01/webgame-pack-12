// Realistic opponent: rigged + animated Mixamo soldier (three.js example asset)
// with procedural IK so the hands hold the rifle, the spine follows aim pitch and
// legs bend for crouching. Invisible per-bone hitboxes give head/body/limb damage.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildRifle } from './gunmodels.js';
import { flashTexture } from './effects.js';

const MODEL_URL = './models/Soldier.glb';

// ---------------------------------------------------------------- bone helpers
const _qp = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qd = new THREE.Quaternion();
const _A = new THREE.Vector3(), _B = new THREE.Vector3(), _C = new THREE.Vector3();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// apply a world-space rotation delta to a bone
function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_qp);
  _qw.copy(_qp).multiply(bone.quaternion).premultiply(q);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}

function moveWorld(bone, delta) {
  bone.getWorldPosition(_v1).add(delta);
  bone.parent.worldToLocal(_v1);
  bone.position.copy(_v1);
  bone.updateMatrixWorld(true);
}

// analytic two-bone IK: rotates upper (a) and lower (b) so end (c) reaches target,
// with the middle joint bending towards pole
function solveTwoBone(a, b, c, target, pole) {
  a.getWorldPosition(_A); b.getWorldPosition(_B); c.getWorldPosition(_C);
  const lab = _A.distanceTo(_B), lbc = _B.distanceTo(_C);
  const lat = clamp(_A.distanceTo(target), 0.01, (lab + lbc) * 0.999);

  // 1) set the elbow/knee angle
  const ba = _v1.subVectors(_A, _B).normalize();
  const bc = _v2.subVectors(_C, _B).normalize();
  const cur = Math.acos(clamp(ba.dot(bc), -1, 1));
  const want = Math.acos(clamp((lab * lab + lbc * lbc - lat * lat) / (2 * lab * lbc), -1, 1));
  const axis = _v3.crossVectors(ba, bc);
  if (axis.lengthSq() < 1e-10) axis.crossVectors(_v4.subVectors(_C, _A), _v1.subVectors(pole, _A));
  if (axis.lengthSq() > 1e-10) rotateWorld(b, _qd.setFromAxisAngle(axis.normalize(), want - cur));

  // 2) swing the chain so the end points at the target
  c.getWorldPosition(_C);
  const ac = _v1.subVectors(_C, _A).normalize();
  const at = _v2.subVectors(target, _A).normalize();
  rotateWorld(a, _qd.setFromUnitVectors(ac, at));

  // 3) twist around the shoulder->target axis so the joint faces the pole
  b.getWorldPosition(_B);
  const pb = _v3.subVectors(_B, _A); pb.addScaledVector(at, -pb.dot(at));
  const pp = _v4.subVectors(pole, _A); pp.addScaledVector(at, -pp.dot(at));
  if (pb.lengthSq() > 1e-8 && pp.lengthSq() > 1e-8) {
    pb.normalize(); pp.normalize();
    const ang = Math.acos(clamp(pb.dot(pp), -1, 1));
    const sign = Math.sign(_v1.crossVectors(pb, pp).dot(at)) || 1;
    rotateWorld(a, _qd.setFromAxisAngle(at, ang * sign));
  }
}

// ---------------------------------------------------------------- soldier
export class RiggedSoldier {
  static async load(scene, shadows, onProgress) {
    const gltf = await new GLTFLoader().loadAsync(MODEL_URL, onProgress);
    return new RiggedSoldier(scene, gltf, shadows);
  }

  constructor(scene, gltf, shadows) {
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    scene.add(this.root);
    const model = gltf.scene;
    this.root.add(model);
    model.traverse(o => {
      if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; o.frustumCulled = false; }
    });

    const bone = n => model.getObjectByName('mixamorig' + n);
    this.b = {};
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
      'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']) this.b[n] = bone(n);

    // animation
    this.mixer = new THREE.AnimationMixer(model);
    const clip = n => gltf.animations.find(a => a.name === n);
    this.act = {};
    for (const n of ['Idle', 'Walk', 'Run']) {
      const a = this.mixer.clipAction(clip(n));
      a.play();
      a.setEffectiveWeight(n === 'Idle' ? 1 : 0);
      this.act[n] = a;
    }

    // rifle carried in the hands (child of root, positioned every frame)
    const rifle = buildRifle({ shadows });
    this.rifle = rifle;
    this.root.add(rifle.group);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.copy(rifle.muzzle);
    rifle.group.add(this.muzzle);
    const flashMat = new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, toneMapped: false });
    this.flash = new THREE.Sprite(flashMat);
    this.flash.scale.setScalar(0.5);
    this.flash.visible = false;
    this.muzzle.add(this.flash);

    // invisible hitboxes attached to bones
    model.updateMatrixWorld(true);
    this.hitMeshes = [];
    const hbMat = new THREE.MeshBasicMaterial({ visible: false });
    const unit = 1 / this.b.Hips.getWorldScale(_v1).x; // bone-space units per metre
    const capsuleOn = (b, r, part, childName, padEnd = 0) => {
      const child = childName ? bone(childName) : b.children.find(c => c.isBone);
      const dir = child.position.clone();
      const len = dir.length() * (1 + padEnd);
      const g = new THREE.CapsuleGeometry(r * unit, Math.max(0.001, len - r * unit), 3, 8).translate(0, len / 2, 0);
      const m = new THREE.Mesh(g, hbMat);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      m.userData.part = part;
      b.add(m);
      this.hitMeshes.push(m);
    };
    capsuleOn(this.b.Hips, 0.15, 'body', 'Spine');
    capsuleOn(this.b.Spine, 0.16, 'body', 'Spine2');
    capsuleOn(this.b.Spine2, 0.17, 'body', 'Neck');
    capsuleOn(this.b.Neck, 0.07, 'body', 'Head');
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.125 * unit, 10, 8), hbMat);
    head.position.set(0, 0.09 * unit, 0.01 * unit);
    head.userData.part = 'head';
    this.b.Head.add(head);
    this.hitMeshes.push(head);
    for (const s of ['Left', 'Right']) {
      capsuleOn(this.b[s + 'Arm'], 0.06, 'limb', s + 'ForeArm');
      capsuleOn(this.b[s + 'ForeArm'], 0.05, 'limb', s + 'Hand', 0.3);
      capsuleOn(this.b[s + 'UpLeg'], 0.09, 'limb', s + 'Leg');
      capsuleOn(this.b[s + 'Leg'], 0.07, 'limb', s + 'Foot');
    }

    this.deadT = -1;
    this.footL = new THREE.Vector3(); this.footR = new THREE.Vector3();
    this.airT = 0; this.slideT = 0; this.legYaw = 0;
    this.flinch = [0, 0]; this.flinchV = [0, 0];
    this.rifleDropped = false;
  }

  pose(dt, params) {
    this.last = params;
    const { speed, crouch, pitch, sprint } = params;
    const moveAng = params.moveAng ?? 0, air = params.air ? 1 : 0, slide = params.slide ? 1 : 0;
    const dying = params.dying || 0;
    // smoothed blend factors
    const k = Math.min(1, dt * 10);
    this.airT += (air - this.airT) * k;
    this.slideT += (slide - this.slideT) * Math.min(1, dt * 12);
    this.flinchV[0] += (-this.flinch[0] * 260 - this.flinchV[0] * 18) * dt; this.flinch[0] += this.flinchV[0] * dt;
    this.flinchV[1] += (-this.flinch[1] * 260 - this.flinchV[1] * 18) * dt; this.flinch[1] += this.flinchV[1] * dt;

    // legs face the movement direction (strafing), walking backwards past 90 degrees
    const moving = speed > 0.6 && !slide;
    let back = false, legT = 0;
    if (moving) {
      legT = moveAng;
      if (Math.abs(moveAng) > Math.PI / 2 + 0.15) { back = true; legT = moveAng - Math.sign(moveAng) * Math.PI; }
      legT = clamp(legT, -1.15, 1.15);
    }
    this.legYaw += (legT - this.legYaw) * Math.min(1, dt * 8);

    const c = Math.max(crouch, this.slideT);
    // blend idle / walk / run by speed
    const walkW = clamp((speed - 0.3) / 2.2, 0, 1) * (1 - clamp((speed - 4.8) / 1.5, 0, 1));
    const runW = clamp((speed - 4.8) / 1.5, 0, 1) * (back ? 0 : 1);
    const airW = this.airT * 0.7;
    const idleW = (1 - Math.max(walkW, runW)) * (1 - this.slideT);
    this.act.Idle.setEffectiveWeight(Math.max(idleW, this.slideT));
    this.act.Walk.setEffectiveWeight((back ? Math.max(walkW, runW) : walkW) * (1 - airW) * (1 - this.slideT));
    this.act.Run.setEffectiveWeight(runW * (1 - airW) * (1 - this.slideT));
    this.act.Walk.timeScale = (back ? -1 : 1) * clamp(speed / 1.7, 0.6, 2.6) * (1 - c * 0.35);
    this.act.Run.timeScale = clamp(speed / 5.5, 0.8, 1.35);
    this.mixer.update(dying ? dt * 0.3 : dt);
    this.root.updateMatrixWorld(true);

    const B = this.b;
    const yaw = this.root.rotation.y;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const up = new THREE.Vector3(0, 1, 0);

    // lower body yaw toward the strafe direction
    if (Math.abs(this.legYaw) > 0.01) rotateWorld(B.Hips, _qd.setFromAxisAngle(up, this.legYaw));

    // crouch / jump tuck / slide via leg IK
    if (c > 0.02 || this.airT > 0.02) {
      B.LeftFoot.getWorldPosition(this.footL);
      B.RightFoot.getWorldPosition(this.footR);
      const drop = 0.45 * crouch * (1 - this.slideT) + 0.62 * this.slideT;
      moveWorld(B.Hips, new THREE.Vector3().addScaledVector(up, -drop).addScaledVector(fwd, -0.08 * c));
      const hips = B.Hips.getWorldPosition(new THREE.Vector3());
      const ground = this.root.position.y;
      for (const [s, foot] of [['Left', this.footL], ['Right', this.footR]]) {
        const side = s === 'Left' ? -1 : 1;
        let target = foot.clone().addScaledVector(up, 0.02 + 0.3 * this.airT).addScaledVector(fwd, 0.08 * this.airT);
        if (this.slideT > 0.05) {
          // lead leg stretched forward, trailing leg folded under
          const slideFoot = s === 'Left'
            ? hips.clone().addScaledVector(fwd, 0.8).addScaledVector(right, -0.12).setY(ground + 0.08)
            : hips.clone().addScaledVector(fwd, 0.15).addScaledVector(right, 0.18).setY(ground + 0.04);
          target.lerp(slideFoot, this.slideT);
        }
        const pole = target.clone().addScaledVector(fwd, 1.2).addScaledVector(up, 0.6).addScaledVector(right, side * 0.25);
        solveTwoBone(B[s + 'UpLeg'], B[s + 'Leg'], B[s + 'Foot'], target, pole);
      }
      rotateWorld(B.Spine, _qd.setFromAxisAngle(right, -0.25 * crouch * (1 - this.slideT) + 0.35 * this.slideT));
    }

    // upper body keeps facing the aim direction
    if (Math.abs(this.legYaw) > 0.01) {
      rotateWorld(B.Spine, _qd.setFromAxisAngle(up, -this.legYaw * 0.55));
      rotateWorld(B.Spine1, _qd.setFromAxisAngle(up, -this.legYaw * 0.45));
    }

    // aim pitch over the spine; sprinting leans forward; hit flinch on top
    const lean = sprint ? -0.2 : 0;
    const p = clamp(pitch, -1.2, 1.2);
    for (const n of ['Spine', 'Spine1', 'Spine2']) rotateWorld(B[n], _qd.setFromAxisAngle(right, p / 3 + lean / 3));
    rotateWorld(B.Spine2, _qd.setFromAxisAngle(right, this.flinch[0]));
    rotateWorld(B.Spine2, _qd.setFromAxisAngle(fwd, this.flinch[1]));
    rotateWorld(B.Neck, _qd.setFromAxisAngle(right, -lean * 0.8 + this.flinch[0] * 1.5));

    if (this.rifleDropped) { this.root.updateMatrixWorld(true); return; }

    // rifle: butt in the right shoulder pocket, pointing along aim
    const chest = B.Spine2.getWorldPosition(new THREE.Vector3());
    const pocket = chest.addScaledVector(right, 0.13).addScaledVector(up, 0.1);
    this.root.worldToLocal(pocket);
    const rg = this.rifle.group;
    const aimPitch = sprint ? -0.7 : p + this.flinch[0];
    rg.rotation.set(aimPitch, sprint ? 0.5 : 0, sprint ? 0.3 : this.flinch[1], 'YXZ');
    const off = new THREE.Vector3(0, -0.02, -0.3).applyEuler(rg.rotation);
    rg.position.copy(pocket).add(off);
    rg.updateMatrixWorld(true);

    // arm IK onto the rifle
    const grip = rg.localToWorld(this.rifle.grip.clone());
    const fore = rg.localToWorld(this.rifle.fore.clone());
    const shR = B.RightArm.getWorldPosition(new THREE.Vector3());
    const shL = B.LeftArm.getWorldPosition(new THREE.Vector3());
    solveTwoBone(B.RightArm, B.RightForeArm, B.RightHand, grip,
      shR.clone().addScaledVector(right, 0.5).addScaledVector(up, -0.7).addScaledVector(fwd, -0.2));
    solveTwoBone(B.LeftArm, B.LeftForeArm, B.LeftHand, fore,
      shL.clone().addScaledVector(right, -0.4).addScaledVector(up, -0.8).addScaledVector(fwd, 0.1));
    for (const s of ['Left', 'Right']) {
      const h = B[s + 'Hand'];
      h.parent.getWorldQuaternion(_qp);
      rg.getWorldQuaternion(_qw);
      const target = _qw.multiply(s === 'Right' ? HAND_R : HAND_L);
      h.quaternion.copy(_qp.invert().multiply(target));
    }
    this.root.updateMatrixWorld(true);
  }

  // upper body jolt when hit (bigger for headshots)
  flinch(part) {
    const k = part === 'head' ? 1.6 : part === 'body' ? 1 : 0.6;
    this.flinchV[0] += (1.5 + Math.random()) * k;
    this.flinchV[1] += (Math.random() - 0.5) * 3 * k;
  }

  die() {
    this.deadT = 0;
    this.fallDir = Math.random() < 0.65 ? 1 : -1; // mostly backwards
    // drop the rifle: detach it into the world and let it tumble
    const rg = this.rifle.group;
    rg.updateMatrixWorld(true);
    const parent = this.root.parent;
    parent.attach(rg);
    const yaw = this.root.rotation.y;
    this.rifleVel = new THREE.Vector3(-Math.sin(yaw) * 0.8 + (Math.random() - 0.5), 1.2, -Math.cos(yaw) * 0.8 + (Math.random() - 0.5));
    this.rifleSpin = new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 8);
    this.rifleGround = this.root.position.y + 0.035;
    this.rifleDropped = true;
  }

  revive() {
    this.deadT = -1;
    this.root.rotation.x = 0;
    this.root.visible = true;
    if (this.rifleDropped) {
      this.root.add(this.rifle.group);
      this.rifle.group.visible = true;
      this.rifleDropped = false;
    }
  }

  updateDeath(dt) {
    if (this.deadT < 0) return;
    this.deadT += dt;
    const t = this.deadT;
    // knees buckle first, then the body falls
    if (this.last) {
      const buckle = Math.min(1, t / 0.35);
      this.pose(dt, { ...this.last, speed: 0, sprint: 0, slide: 0, air: 0, crouch: Math.max(this.last.crouch, buckle), pitch: -0.6 * buckle, dying: 1 });
    }
    const f = clamp((t - 0.2) / 0.6, 0, 1);
    this.root.rotation.x = this.fallDir * f * f * Math.PI * 0.47;

    // rifle tumble with a bounce
    if (this.rifleDropped && this.rifleVel) {
      const rg = this.rifle.group;
      if (rg.position.y > this.rifleGround || this.rifleVel.y > 0) {
        this.rifleVel.y -= 9.8 * dt;
        rg.position.addScaledVector(this.rifleVel, dt);
        rg.rotation.x += this.rifleSpin.x * dt; rg.rotation.y += this.rifleSpin.y * dt; rg.rotation.z += this.rifleSpin.z * dt;
        if (rg.position.y <= this.rifleGround) {
          rg.position.y = this.rifleGround;
          if (Math.abs(this.rifleVel.y) > 1.2) { this.rifleVel.y *= -0.3; this.rifleVel.x *= 0.5; this.rifleVel.z *= 0.5; this.rifleSpin.multiplyScalar(0.4); }
          else { this.rifleVel.set(0, 0, 0); rg.rotation.x = 0; rg.rotation.z = Math.PI / 2; }
        }
      }
    }
    if (t > 4) { this.root.visible = false; this.rifle.group.visible = false; }
  }
}

// hand bone orientation relative to the rifle (Mixamo hands: +Y along fingers)
const HAND_R = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, -Math.PI / 2));
const HAND_L = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2));
