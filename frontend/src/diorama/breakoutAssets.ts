import * as THREE from 'three';
import { disposeThreeGroup } from './dioramaPalette';
import type { BreakoutWeaponId } from './breakoutAudio';

// =============================================================================
// 1. FIRST-PERSON ANTI-CLIPPING VIEWMODEL (AR / SG / DMR + TACTICAL GLOVED HANDS)
// =============================================================================

export interface WeaponSpec {
  id: BreakoutWeaponId;
  name: string;
  shortName: string;
  magSize: number;
  rpm: number;
  reloadSec: number;
  damage: number;
  headMul: number;
  pellets: number;
  hipSpread: number;
  adsSpread: number;
  adsFov: number;
  recoilPitch: number;
  recoilYaw: number;
  auto: boolean;
  range: number;
  /** Viewmodel local hip position vs ADS aligned-to-optic position */
  hipPos: [number, number, number];
  adsPos: [number, number, number];
}

export const BREAKOUT_WEAPONS: Record<BreakoutWeaponId, WeaponSpec> = {
  ar: {
    id: 'ar',
    name: 'MK18 战术突击步枪',
    shortName: 'MK18 AR',
    magSize: 30,
    rpm: 670,
    reloadSec: 1.75,
    damage: 30,
    headMul: 2.5,
    pellets: 1,
    hipSpread: 0.022,
    adsSpread: 0.0032,
    adsFov: 52,
    recoilPitch: 0.017,
    recoilYaw: 0.009,
    auto: true,
    range: 190,
    hipPos: [0.22, -0.21, -0.44],
    adsPos: [0.0, -0.142, -0.34],
  },
  sg: {
    id: 'sg',
    name: 'M870 战术霰弹枪',
    shortName: 'M870 SG',
    magSize: 6,
    rpm: 78,
    reloadSec: 2.15,
    damage: 24,
    headMul: 1.85,
    pellets: 8,
    hipSpread: 0.068,
    adsSpread: 0.044,
    adsFov: 60,
    recoilPitch: 0.062,
    recoilYaw: 0.024,
    auto: false,
    range: 46,
    hipPos: [0.23, -0.22, -0.46],
    adsPos: [0.0, -0.132, -0.36],
  },
  dmr: {
    id: 'dmr',
    name: 'M110 精确射手步枪',
    shortName: 'M110 DMR',
    magSize: 10,
    rpm: 215,
    reloadSec: 2.05,
    damage: 78,
    headMul: 2.6,
    pellets: 1,
    hipSpread: 0.036,
    adsSpread: 0.0008,
    adsFov: 26,
    recoilPitch: 0.042,
    recoilYaw: 0.011,
    auto: false,
    range: 280,
    hipPos: [0.24, -0.22, -0.48],
    adsPos: [0.0, -0.155, -0.30],
  },
};

interface BuiltWeaponRig {
  group: THREE.Group;
  mag: THREE.Object3D;
  pumpOrBolt: THREE.Object3D;
  muzzleFlash: THREE.Group;
  muzzleTipLocal: THREE.Vector3;
  magRestY: number;
  boltRestZ: number;
}

export class BreakoutViewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.02, 8);
  private readonly rigRoot = new THREE.Group();
  private readonly muzzleLight: THREE.PointLight;
  private readonly weapons: Record<BreakoutWeaponId, BuiltWeaponRig>;
  private activeId: BreakoutWeaponId = 'ar';
  private flashTimer = 0;

  // Procedural spring animation states
  private swayX = 0;
  private swayY = 0;
  private kickZ = 0;
  private kickPitch = 0;
  private pumpCycle = 0;
  private adsBlend = 0;
  private sprintBlend = 0;
  private equipDrop = 0;
  private meleeSwing = 0;
  private walkPhase = 0;

  constructor() {
    const hemi = new THREE.HemisphereLight('#f8fafc', '#1e293b', 0.95);
    const key = new THREE.DirectionalLight('#fff5e4', 2.4);
    key.position.set(1.5, 2.4, 1.8);
    const rim = new THREE.DirectionalLight('#60a5fa', 1.1);
    rim.position.set(-2.0, 0.8, -1.5);
    this.scene.add(hemi, key, rim);

    this.muzzleLight = new THREE.PointLight('#ff9d3b', 0, 2.8);
    this.rigRoot.add(this.muzzleLight);
    this.scene.add(this.rigRoot);

    const gunmetal = new THREE.MeshStandardMaterial({ color: '#272c35', roughness: 0.34, metalness: 0.82 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: '#171b22', roughness: 0.42, metalness: 0.78 });
    const fdeTan = new THREE.MeshStandardMaterial({ color: '#8f7d63', roughness: 0.56, metalness: 0.25 });
    const polymer = new THREE.MeshStandardMaterial({ color: '#1f232b', roughness: 0.74, metalness: 0.14 });
    const stainless = new THREE.MeshStandardMaterial({ color: '#9ca3af', roughness: 0.26, metalness: 0.9 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: '#252a33', roughness: 0.82, metalness: 0.08 });
    const sleeveMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.86, metalness: 0.05 });
    const opticLens = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      roughness: 0.08,
      metalness: 0.3,
      transparent: true,
      opacity: 0.35,
    });
    const redDot = new THREE.MeshBasicMaterial({ color: '#ff2e2e' });
    const greenDot = new THREE.MeshBasicMaterial({ color: '#22c55e' });
    const shellRed = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.45, metalness: 0.18 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d4a348', roughness: 0.32, metalness: 0.85 });

    const makeFlash = (scale: number): THREE.Group => {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.2, 1.9, 0.55), // HDR emissive > 1.0 triggers Selective Bloom
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      for (let i = 0; i < 3; i++) {
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.16 * scale, 0.055 * scale), mat);
        plane.rotation.z = (i * Math.PI) / 3;
        g.add(plane);
      }
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.036 * scale, 8, 6), mat);
      g.add(core);
      g.visible = false;
      return g;
    };

    const addGlovedHands = (parent: THREE.Group, leftZ: number, rightZ: number): void => {
      // Right trigger hand + forearm
      const rGlove = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.082, 0.095), gloveMat);
      rGlove.position.set(0.015, -0.075, rightZ);
      const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.05, 0.36, 10), sleeveMat);
      rArm.rotation.set(Math.PI * 0.44, 0, -0.18);
      rArm.position.set(0.085, -0.16, rightZ + 0.18);
      // Left support hand gripping handguard + tactical watch
      const lGlove = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.066, 0.098), gloveMat);
      lGlove.position.set(-0.022, -0.034, leftZ);
      const lArm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, 0.42, 10), sleeveMat);
      lArm.rotation.set(Math.PI * 0.39, 0.34, 0.42);
      lArm.position.set(-0.14, -0.135, leftZ + 0.18);
      const watch = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.016, 0.046), darkSteel);
      watch.position.set(-0.048, -0.052, leftZ + 0.07);
      const watchDial = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.026), greenDot);
      watchDial.rotation.x = -Math.PI / 2;
      watchDial.position.set(-0.048, -0.042, leftZ + 0.07);
      parent.add(rGlove, rArm, lGlove, lArm, watch, watchDial);
    };

    const box = (
      p: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      m: THREE.Material,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      p.add(mesh);
      return mesh;
    };

    // --- 1) MK18 Tactical Assault Rifle ---
    const arGroup = new THREE.Group();
    box(arGroup, 0.054, 0.076, 0.28, 0, 0.02, 0.02, gunmetal); // Upper + lower receiver
    box(arGroup, 0.044, 0.014, 0.50, 0, 0.064, -0.07, darkSteel); // Full top Picatinny rail
    box(arGroup, 0.052, 0.062, 0.27, 0, 0.022, -0.25, fdeTan); // Quad handguard
    // Ventilated rail slots
    for (let z = -0.16; z >= -0.35; z -= 0.045) {
      box(arGroup, 0.056, 0.012, 0.022, 0, 0.022, z, darkSteel);
    }
    const arBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.013, 0.24, 10), darkSteel);
    arBarrel.rotation.x = Math.PI / 2;
    arBarrel.position.set(0, 0.026, -0.45);
    const arFlashHider = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.016, 0.055, 10), stainless);
    arFlashHider.rotation.x = Math.PI / 2;
    arFlashHider.position.set(0, 0.026, -0.58);
    arGroup.add(arBarrel, arFlashHider);
    // Pistol grip & collapsible stock
    const arGrip = box(arGroup, 0.036, 0.11, 0.046, 0, -0.062, 0.10, polymer);
    arGrip.rotation.x = 0.26;
    box(arGroup, 0.046, 0.095, 0.19, 0, 0.008, 0.25, polymer);
    // Curved detachable magazine
    const arMag = new THREE.Group();
    const arMagBody = box(arMag, 0.032, 0.155, 0.066, 0, -0.088, -0.045, darkSteel);
    arMagBody.rotation.x = -0.14;
    arGroup.add(arMag);
    // Charging handle / bolt carrier
    const arBolt = box(arGroup, 0.014, 0.02, 0.065, 0.028, 0.034, 0.01, stainless);
    // EOTech Holographic Sight (frame + lens + centered glowing red dot at y = +0.142!)
    box(arGroup, 0.052, 0.018, 0.095, 0, 0.082, -0.01, darkSteel);
    box(arGroup, 0.008, 0.056, 0.072, -0.024, 0.118, -0.01, darkSteel);
    box(arGroup, 0.008, 0.056, 0.072, 0.024, 0.118, -0.01, darkSteel);
    box(arGroup, 0.056, 0.008, 0.072, 0, 0.146, -0.01, darkSteel);
    const arLens = new THREE.Mesh(new THREE.PlaneGeometry(0.042, 0.044), opticLens);
    arLens.position.set(0, 0.118, -0.01);
    const arDot = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), redDot);
    arDot.position.set(0, 0.118, -0.012);
    arGroup.add(arLens, arDot);
    const arFlash = makeFlash(1.0);
    arFlash.position.set(0, 0.026, -0.63);
    arGroup.add(arFlash);
    addGlovedHands(arGroup, -0.24, 0.10);

    // --- 2) M870 Tactical Pump Shotgun ---
    const sgGroup = new THREE.Group();
    box(sgGroup, 0.054, 0.078, 0.26, 0, 0.018, 0.02, darkSteel);
    const sgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.018, 0.62, 12), gunmetal);
    sgBarrel.rotation.x = Math.PI / 2;
    sgBarrel.position.set(0, 0.042, -0.34);
    const sgTube = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.56, 10), darkSteel);
    sgTube.rotation.x = Math.PI / 2;
    sgTube.position.set(0, 0.004, -0.31);
    sgGroup.add(sgBarrel, sgTube);
    // Ribbed sliding pump forend
    const sgPump = new THREE.Group();
    box(sgPump, 0.056, 0.056, 0.21, 0, 0.002, -0.30, polymer);
    for (let z = -0.22; z >= -0.38; z -= 0.032) {
      box(sgPump, 0.06, 0.06, 0.01, 0, 0.002, z, gunmetal);
    }
    sgGroup.add(sgPump);
    // Side-saddle red 12-gauge shells on receiver left side
    const sgMag = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.048, 8), shellRed);
      sh.position.set(-0.034, 0.015, -0.04 + i * 0.026);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.014, 8), brassMat);
      cap.position.set(-0.034, -0.014, -0.04 + i * 0.026);
      sgMag.add(sh, cap);
    }
    sgGroup.add(sgMag);
    // Ghost-ring glowing tritium front bead + rear ring
    const sgRear = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.003, 6, 12), darkSteel);
    sgRear.position.set(0, 0.088, 0.06);
    const sgFrontPost = box(sgGroup, 0.007, 0.024, 0.012, 0, 0.068, -0.62, darkSteel);
    const sgFrontGlow = new THREE.Mesh(new THREE.SphereGeometry(0.004, 6, 6), greenDot);
    sgFrontGlow.position.set(0, 0.084, -0.62);
    sgGroup.add(sgRear, sgFrontPost, sgFrontGlow);
    // Stock & grip
    const sgGrip = box(sgGroup, 0.042, 0.11, 0.052, 0, -0.055, 0.13, polymer);
    sgGrip.rotation.x = 0.34;
    box(sgGroup, 0.048, 0.095, 0.22, 0, -0.01, 0.27, polymer);
    const sgFlash = makeFlash(1.65);
    sgFlash.position.set(0, 0.042, -0.68);
    sgGroup.add(sgFlash);
    addGlovedHands(sgGroup, -0.28, 0.12);

    // --- 3) M110 Precision Marksman Rifle ---
    const dmrGroup = new THREE.Group();
    box(dmrGroup, 0.056, 0.08, 0.30, 0, 0.018, 0.02, fdeTan);
    box(dmrGroup, 0.05, 0.058, 0.34, 0, 0.022, -0.28, fdeTan);
    box(dmrGroup, 0.04, 0.012, 0.62, 0, 0.062, -0.14, darkSteel);
    const dmrBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.014, 0.36, 12), stainless);
    dmrBarrel.rotation.x = Math.PI / 2;
    dmrBarrel.position.set(0, 0.026, -0.58);
    const dmrSupp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.18, 12), darkSteel);
    dmrSupp.rotation.x = Math.PI / 2;
    dmrSupp.position.set(0, 0.026, -0.78);
    dmrGroup.add(dmrBarrel, dmrSupp);
    // High-power magnified scope tube
    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.32, 14), darkSteel);
    scopeTube.rotation.x = Math.PI / 2;
    scopeTube.position.set(0, 0.115, -0.04);
    const scopeMount1 = box(dmrGroup, 0.032, 0.042, 0.022, 0, 0.082, 0.04, gunmetal);
    const scopeMount2 = box(dmrGroup, 0.032, 0.042, 0.022, 0, 0.082, -0.12, gunmetal);
    const scopeGlass = new THREE.Mesh(new THREE.CircleGeometry(0.02, 12), opticLens);
    scopeGlass.position.set(0, 0.115, 0.122);
    const scopeDot = new THREE.Mesh(new THREE.SphereGeometry(0.002, 6, 6), greenDot);
    scopeDot.position.set(0, 0.115, 0.11);
    dmrGroup.add(scopeTube, scopeMount1, scopeMount2, scopeGlass, scopeDot);
    const dmrMag = new THREE.Group();
    box(dmrMag, 0.034, 0.135, 0.075, 0, -0.078, -0.04, darkSteel);
    dmrGroup.add(dmrMag);
    const dmrBolt = box(dmrGroup, 0.018, 0.018, 0.06, 0.032, 0.032, 0.02, stainless);
    const dmrGrip = box(dmrGroup, 0.038, 0.11, 0.048, 0, -0.06, 0.11, polymer);
    dmrGrip.rotation.x = 0.25;
    box(dmrGroup, 0.048, 0.10, 0.22, 0, 0.005, 0.27, fdeTan);
    const dmrFlash = makeFlash(1.15);
    dmrFlash.position.set(0, 0.026, -0.90);
    dmrGroup.add(dmrFlash);
    addGlovedHands(dmrGroup, -0.26, 0.11);

    this.weapons = {
      ar: { group: arGroup, mag: arMag, pumpOrBolt: arBolt, muzzleFlash: arFlash, muzzleTipLocal: new THREE.Vector3(0, 0.026, -0.63), magRestY: 0, boltRestZ: 0.01 },
      sg: { group: sgGroup, mag: sgMag, pumpOrBolt: sgPump, muzzleFlash: sgFlash, muzzleTipLocal: new THREE.Vector3(0, 0.042, -0.68), magRestY: 0, boltRestZ: 0 },
      dmr: { group: dmrGroup, mag: dmrMag, pumpOrBolt: dmrBolt, muzzleFlash: dmrFlash, muzzleTipLocal: new THREE.Vector3(0, 0.026, -0.90), magRestY: 0, boltRestZ: 0.02 },
    };

    for (const id of ['ar', 'sg', 'dmr'] as BreakoutWeaponId[]) {
      this.weapons[id].group.visible = id === 'ar';
      this.rigRoot.add(this.weapons[id].group);
    }
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setWeapon(id: BreakoutWeaponId): void {
    if (this.activeId === id) return;
    this.weapons[this.activeId].group.visible = false;
    this.activeId = id;
    this.weapons[id].group.visible = true;
    this.equipDrop = 1;
    this.flashTimer = 0;
    this.weapons[id].muzzleFlash.visible = false;
  }

  triggerFire(): void {
    const w = this.weapons[this.activeId];
    w.muzzleFlash.visible = true;
    w.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    this.flashTimer = 0.045;
    this.muzzleLight.position.copy(w.muzzleTipLocal);
    this.muzzleLight.intensity = this.activeId === 'sg' ? 6.5 : 4.2;
    this.kickZ = Math.min(0.11, this.kickZ + (this.activeId === 'sg' ? 0.088 : this.activeId === 'dmr' ? 0.068 : 0.036));
    this.kickPitch = Math.min(0.24, this.kickPitch + (this.activeId === 'sg' ? 0.16 : this.activeId === 'dmr' ? 0.11 : 0.042));
    if (this.activeId === 'sg') this.pumpCycle = 1;
  }

  triggerMelee(): void {
    this.meleeSwing = 1;
  }

  addLookSway(dx: number, dy: number): void {
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00018, -0.045, 0.045);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00016, -0.035, 0.035);
  }

  /** Hide viewmodel cleanly when DMR sniper scope overlay is fully zoomed in. */
  setScopeHidden(hidden: boolean): void {
    this.rigRoot.visible = !hidden;
  }

  update(
    dt: number,
    opts: {
      ads: boolean;
      sprinting: boolean;
      sliding: boolean;
      moveSpeed: number;
      reloadProgress: number; // 0 = not reloading, 0..1 = reload anim
    },
  ): void {
    const spec = BREAKOUT_WEAPONS[this.activeId];
    const rig = this.weapons[this.activeId];

    // Muzzle flash decay
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        rig.muzzleFlash.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    // Smooth blend states
    const targetAds = opts.ads && opts.reloadProgress === 0 ? 1 : 0;
    this.adsBlend += (targetAds - this.adsBlend) * Math.min(1, dt * 15);
    const targetSprint = opts.sprinting && !opts.ads && opts.reloadProgress === 0 ? 1 : 0;
    this.sprintBlend += (targetSprint - this.sprintBlend) * Math.min(1, dt * 11);
    this.equipDrop = Math.max(0, this.equipDrop - dt * 3.8);
    this.meleeSwing = Math.max(0, this.meleeSwing - dt * 3.6);
    this.pumpCycle = Math.max(0, this.pumpCycle - dt * 2.1);

    // Recoil spring recovery & sway damping
    this.kickZ += (0 - this.kickZ) * Math.min(1, dt * 18);
    this.kickPitch += (0 - this.kickPitch) * Math.min(1, dt * 14);
    this.swayX += (0 - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (0 - this.swayY) * Math.min(1, dt * 10);

    // Walk / breathe bobbing
    const moveFactor = THREE.MathUtils.clamp(opts.moveSpeed / 7.2, 0, 1.25);
    this.walkPhase += dt * (opts.sprinting ? 12.5 : moveFactor > 0.08 ? 8.2 : 1.7);
    const bobScale = (1 - this.adsBlend * 0.82) * (moveFactor > 0.08 ? 0.012 * moveFactor : 0.0022);
    const bobX = Math.cos(this.walkPhase) * bobScale;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * bobScale * 0.85;

    const px = THREE.MathUtils.lerp(spec.hipPos[0], spec.adsPos[0], this.adsBlend);
    const py = THREE.MathUtils.lerp(spec.hipPos[1], spec.adsPos[1], this.adsBlend);
    const pz = THREE.MathUtils.lerp(spec.hipPos[2], spec.adsPos[2], this.adsBlend);

    // Reload dip & magazine drop/insert animation
    const rp = opts.reloadProgress;
    const reloadTilt = rp > 0 ? Math.sin(rp * Math.PI) : 0;
    if (rp > 0) {
      const magOut = rp < 0.45 ? rp / 0.45 : rp < 0.72 ? 1 - (rp - 0.45) / 0.27 : 0;
      rig.mag.position.y = rig.magRestY - magOut * 0.16;
    } else {
      rig.mag.position.y = rig.magRestY;
    }

    // Pump / bolt slide animation
    if (this.activeId === 'sg') {
      const pumpBack = this.pumpCycle > 0.2 && this.pumpCycle < 0.8 ? Math.sin(((this.pumpCycle - 0.2) / 0.6) * Math.PI) : 0;
      rig.pumpOrBolt.position.z = rig.boltRestZ + pumpBack * 0.095;
    } else {
      rig.pumpOrBolt.position.z = rig.boltRestZ + this.kickZ * 0.8;
    }

    // Melee rifle-butt shove arc
    const meleeArc = Math.sin(this.meleeSwing * Math.PI);
    const slideTilt = opts.sliding ? 0.24 : 0;

    this.rigRoot.position.set(
      px + bobX + this.swayX * (1 - this.adsBlend * 0.7) - this.sprintBlend * 0.06 - meleeArc * 0.16,
      py - bobY + this.swayY * (1 - this.adsBlend * 0.7) - this.sprintBlend * 0.055 - this.equipDrop * 0.26 - reloadTilt * 0.075,
      pz + this.kickZ - meleeArc * 0.18,
    );
    this.rigRoot.rotation.set(
      this.kickPitch - this.sprintBlend * 0.16 - this.equipDrop * 0.55 + reloadTilt * 0.22 - meleeArc * 0.28,
      this.sprintBlend * 0.52 + meleeArc * 0.68,
      -this.sprintBlend * 0.18 - reloadTilt * 0.38 - slideTilt + this.swayX * 1.4,
    );
  }

  getMuzzleWorldPos(mainCamera: THREE.PerspectiveCamera, out: THREE.Vector3): THREE.Vector3 {
    const spec = BREAKOUT_WEAPONS[this.activeId];
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(mainCamera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(mainCamera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(mainCamera.quaternion);
    const side = THREE.MathUtils.lerp(spec.hipPos[0] * 0.9, 0.01, this.adsBlend);
    const down = THREE.MathUtils.lerp(-0.16, -0.09, this.adsBlend);
    return out
      .copy(mainCamera.position)
      .addScaledVector(forward, 0.78)
      .addScaledVector(right, side)
      .addScaledVector(up, down);
  }

  dispose(): void {
    disposeThreeGroup(this.scene);
  }
}

// =============================================================================
// 2. SHADOW TACTICAL SQUAD RIG (ASSAULT / SHIELD / LASER SNIPER)
// =============================================================================

export type MercArchetype = 'assault' | 'shield' | 'sniper';

export interface MercRig {
  archetype: MercArchetype;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  gunPivot: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  muzzleFlash: THREE.Mesh;
  shieldMesh: THREE.Mesh | null;
  laserLine: THREE.Line | null;
  hitMats: THREE.MeshStandardMaterial[];
  baseEmissive: number[];
}

export class BreakoutEnemySharedAssets {
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  private readonly torsoGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.62, 0.28));
  private readonly vestGeo = this.trackGeo(new THREE.BoxGeometry(0.50, 0.44, 0.34));
  private readonly headGeo = this.trackGeo(new THREE.SphereGeometry(0.165, 10, 8));
  private readonly helmetGeo = this.trackGeo(new THREE.SphereGeometry(0.185, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62));
  private readonly visorGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.065, 0.06));
  private readonly limbGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.68, 0.14));
  private readonly armGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 0.52, 0.12));
  private readonly rifleGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.09, 0.72));
  private readonly shieldGeo = this.trackGeo(new THREE.BoxGeometry(0.68, 1.24, 0.08));
  private readonly flashGeo = this.trackGeo(new THREE.SphereGeometry(0.12, 6, 6));

  private readonly gunMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#181c22', roughness: 0.4, metalness: 0.8 }));
  private readonly shieldMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.38, metalness: 0.68 }));
  private readonly flashMat = this.trackMat(new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.7, 0.45) }));

  createMercRig(archetype: MercArchetype): MercRig {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = 0.86;
    root.add(bodyPivot);

    const suitColor = archetype === 'shield' ? '#1f2937' : archetype === 'sniper' ? '#2c3531' : '#263143';
    const vestColor = archetype === 'shield' ? '#0f172a' : archetype === 'sniper' ? '#3f4b3b' : '#1b2330';
    const visorHex = archetype === 'sniper' ? '#ff2a2a' : archetype === 'shield' ? '#f59e0b' : '#ef4444';

    const suitMat = this.trackMat(new THREE.MeshStandardMaterial({ color: suitColor, roughness: 0.78, metalness: 0.12 }));
    const vestMat = this.trackMat(new THREE.MeshStandardMaterial({ color: vestColor, roughness: 0.62, metalness: 0.26 }));
    const visorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: visorHex,
        emissive: visorHex,
        emissiveIntensity: 2.2, // HDR visor pops cleanly in Bloom & night alleys
        roughness: 0.2,
      }),
    );

    const torso = new THREE.Mesh(this.torsoGeo, suitMat);
    torso.position.y = 0.34;
    torso.castShadow = true;
    const vest = new THREE.Mesh(this.vestGeo, vestMat);
    vest.position.y = 0.38;
    bodyPivot.add(torso, vest);

    const headPivot = new THREE.Group();
    headPivot.position.y = 0.78;
    const head = new THREE.Mesh(this.headGeo, suitMat);
    const helmet = new THREE.Mesh(this.helmetGeo, vestMat);
    helmet.position.y = 0.04;
    helmet.castShadow = true;
    const visor = new THREE.Mesh(this.visorGeo, visorMat);
    visor.position.set(0, 0.02, 0.155);
    headPivot.add(head, helmet, visor);
    bodyPivot.add(headPivot);

    // Legs
    const leftLeg = new THREE.Group();
    leftLeg.position.set(-0.14, 0.02, 0);
    const lLegM = new THREE.Mesh(this.limbGeo, suitMat);
    lLegM.position.y = -0.34;
    lLegM.castShadow = true;
    leftLeg.add(lLegM);

    const rightLeg = new THREE.Group();
    rightLeg.position.set(0.14, 0.02, 0);
    const rLegM = new THREE.Mesh(this.limbGeo, suitMat);
    rLegM.position.y = -0.34;
    rLegM.castShadow = true;
    rightLeg.add(rLegM);
    bodyPivot.add(leftLeg, rightLeg);

    // Weapon arms
    const gunPivot = new THREE.Group();
    gunPivot.position.set(0.24, 0.50, 0.14);
    const rArm = new THREE.Mesh(this.armGeo, suitMat);
    rArm.rotation.x = Math.PI * 0.44;
    rArm.position.set(0, -0.02, 0.16);
    const lArm = new THREE.Mesh(this.armGeo, suitMat);
    lArm.rotation.set(Math.PI * 0.42, 0.32, 0);
    lArm.position.set(-0.34, -0.02, 0.22);
    const rifle = new THREE.Mesh(this.rifleGeo, this.gunMat);
    rifle.position.set(-0.04, 0.02, 0.36);
    if (archetype === 'sniper') rifle.scale.set(0.95, 0.95, 1.38);
    const muzzleFlash = new THREE.Mesh(this.flashGeo, this.flashMat);
    muzzleFlash.position.set(-0.04, 0.02, archetype === 'sniper' ? 0.92 : 0.76);
    muzzleFlash.visible = false;
    gunPivot.add(rArm, lArm, rifle, muzzleFlash);
    bodyPivot.add(gunPivot);

    let shieldMesh: THREE.Mesh | null = null;
    if (archetype === 'shield') {
      shieldMesh = new THREE.Mesh(this.shieldGeo, this.shieldMat);
      shieldMesh.position.set(-0.14, 0.26, 0.44);
      shieldMesh.castShadow = true;
      const slit = new THREE.Mesh(this.visorGeo, visorMat);
      slit.position.set(0, 0.32, 0.05);
      shieldMesh.add(slit);
      bodyPivot.add(shieldMesh);
    }

    let laserLine: THREE.Line | null = null;
    if (archetype === 'sniper') {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
      this.geos.push(geo);
      const lMat = this.trackMat(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(3.5, 0.18, 0.18),
          transparent: true,
          opacity: 0.85,
        }),
      );
      laserLine = new THREE.Line(geo, lMat);
      laserLine.frustumCulled = false;
      laserLine.visible = false;
    }

    const hitMats = [suitMat, vestMat];
    return {
      archetype,
      root,
      bodyPivot,
      headPivot,
      gunPivot,
      leftLeg,
      rightLeg,
      muzzleFlash,
      shieldMesh,
      laserLine,
      hitMats,
      baseEmissive: hitMats.map((m) => m.emissive.getHex()),
    };
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
  }
}

// =============================================================================
// 3. RESCUE HELICOPTER + EXTRACTION SMOKE + B9 EMERGENCY COMMAND VEHICLE
// =============================================================================

export interface RescueHeliRig {
  group: THREE.Group;
  mainRotor: THREE.Group;
  tailRotor: THREE.Group;
  searchCone: THREE.Mesh;
  strobeMat: THREE.MeshStandardMaterial;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function createRescueHelicopter(): RescueHeliRig {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.42, metalness: 0.55 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.45, metalness: 0.2 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.12, metalness: 0.4, transparent: true, opacity: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5, metalness: 0.72 });
  const cabinGlow = new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#fbbf24', emissiveIntensity: 1.6 });
  const strobeMat = new THREE.MeshStandardMaterial({ color: '#ff3b30', emissive: '#ff3b30', emissiveIntensity: 2.5 });

  // Main fuselage + nose + rescue orange stripe
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.1, 6.4), hullMat);
  body.position.set(0, 1.9, 0);
  body.castShadow = true;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.5, 2.0), hullMat);
  nose.position.set(0, 1.65, 3.8);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.95, 1.85), glassMat);
  canopy.position.set(0, 2.15, 3.35);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.86, 0.42, 6.2), stripeMat);
  stripe.position.set(0, 1.45, 0);
  // Open side cabin warm glow inviting player aboard
  const cabinDoor = new THREE.Mesh(new THREE.BoxGeometry(2.9, 1.35, 1.9), cabinGlow);
  cabinDoor.position.set(0, 1.85, 0.4);
  // Tail boom + stabilizer fin
  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.72, 6.2), hullMat);
  boom.position.set(0, 2.35, -5.8);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.1, 1.25), stripeMat);
  fin.position.set(0, 3.05, -8.5);
  // Landing skids
  for (const sx of [-1.25, 1.25]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 5.2, 8), darkMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(sx, 0.16, 0.3);
    group.add(skid);
    for (const sz of [-1.2, 1.6]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.05, 6), darkMat);
      strut.position.set(sx * 0.88, 0.65, sz);
      strut.rotation.z = sx > 0 ? 0.25 : -0.25;
      group.add(strut);
    }
  }

  // Main 4-blade rotor + blur disk
  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 3.35, 0.2);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.7, 10), darkMat);
  mast.position.y = -0.25;
  mainRotor.add(mast);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 5.4), darkMat);
    blade.rotation.y = (i * Math.PI) / 2;
    blade.position.set(Math.sin((i * Math.PI) / 2) * 2.7, 0.05, Math.cos((i * Math.PI) / 2) * 2.7);
    mainRotor.add(blade);
  }
  const blurDisk = new THREE.Mesh(
    new THREE.CircleGeometry(5.3, 28),
    new THREE.MeshBasicMaterial({ color: '#0f172a', transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
  );
  blurDisk.rotation.x = -Math.PI / 2;
  blurDisk.position.y = 0.04;
  mainRotor.add(blurDisk);

  // Tail rotor
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.32, 3.35, -8.5);
  for (let i = 0; i < 2; i++) {
    const tb = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.65, 0.18), darkMat);
    tb.rotation.x = (i * Math.PI) / 2;
    tailRotor.add(tb);
  }

  // Volumetric searchlight cone
  const searchCone = new THREE.Mesh(
    new THREE.ConeGeometry(4.8, 22, 18, 1, true),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 2.1, 2.5),
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  searchCone.position.set(0, -9.8, 3.6);
  searchCone.rotation.x = -0.18;

  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), strobeMat);
  strobe.position.set(0, 4.18, -8.5);

  group.add(body, nose, canopy, stripe, cabinDoor, boom, fin, mainRotor, tailRotor, searchCone, strobe);

  return {
    group,
    mainRotor,
    tailRotor,
    searchCone,
    strobeMat,
    update(dt: number, elapsed: number) {
      mainRotor.rotation.y += dt * 24;
      tailRotor.rotation.x += dt * 36;
      strobeMat.emissiveIntensity = Math.sin(elapsed * 9) > 0.35 ? 3.2 : 0.2;
    },
    dispose() {
      disposeThreeGroup(group);
    },
  };
}

/** Tall orange-red extraction smoke plume visible from 400m across the entire 300m city. */
export interface ExtractionBeaconRig {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function createExtractionSmokeBeacon(x: number, y: number, z: number): ExtractionBeaconRig {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  // Glowing flare canister + laser-bright vertical guide beam
  const flareMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 1.05, 0.25) });
  const flare = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.45, 10), flareMat);
  flare.position.y = 0.22;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(4.8, 5.5, 36),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.9, 0.2), transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.08;
  group.add(flare, ring);

  // Rising smoke puffs (34m tall column)
  const puffs: Array<{ mesh: THREE.Mesh; phase: number; speed: number; driftX: number; driftZ: number }> = [];
  const puffGeo = new THREE.DodecahedronGeometry(1.0, 0);
  for (let i = 0; i < 14; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? '#f97316' : '#fb923c',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(puffGeo, mat);
    group.add(mesh);
    puffs.push({
      mesh,
      phase: i / 14,
      speed: 0.16 + (i % 3) * 0.03,
      driftX: 0.8 + (i % 5) * 0.22,
      driftZ: -0.6 + ((i * 7) % 5) * 0.2,
    });
  }

  return {
    group,
    update(dt: number, elapsed: number) {
      ring.scale.setScalar(0.95 + Math.sin(elapsed * 4.2) * 0.08);
      for (const p of puffs) {
        p.phase = (p.phase + dt * p.speed) % 1;
        const t = p.phase;
        p.mesh.position.set(Math.sin(elapsed * 0.7 + t * 5) * 1.4 + t * p.driftX * 5, 0.6 + t * 36, t * p.driftZ * 5);
        const s = 0.6 + t * 3.8;
        p.mesh.scale.setScalar(s);
        p.mesh.rotation.y = elapsed * 0.5 + t * 3;
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * Math.min(1, t * 5) * 0.44;
      }
    },
    dispose() {
      disposeThreeGroup(group);
    },
  };
}

/** Permanent tactical emergency SUV landmark parked at B9 SE corner (`148.5, 148.5`). */
export interface StagingVehicleLandmark {
  group: THREE.Group;
  update: (elapsed: number) => void;
  dispose: () => void;
}

export function createBreakoutStagingVehicle(): StagingVehicleLandmark {
  const group = new THREE.Group();
  group.position.set(148.6, 0.06, 148.6);
  group.rotation.y = Math.PI * 0.75; // Facing NW toward B1 Tower

  const bodyMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.44, metalness: 0.52 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.65, metalness: 0.3 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.4, metalness: 0.2 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.15, metalness: 0.65 });
  const redLightMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 2.2 });
  const blueLightMat = new THREE.MeshStandardMaterial({ color: '#3b82f6', emissive: '#3b82f6', emissiveIntensity: 2.2 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.85, 4.75), bodyMat);
  chassis.position.y = 0.78;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.78, 2.55), glassMat);
  cabin.position.set(0, 1.54, -0.25);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.14, 2.6), bodyMat);
  roof.position.set(0, 1.96, -0.25);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 4.5), accentMat);
  stripe.position.set(0, 0.82, 0);
  const barRed = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.26), redLightMat);
  barRed.position.set(-0.32, 2.1, 0.15);
  const barBlue = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.26), blueLightMat);
  barBlue.position.set(0.32, 2.1, 0.15);
  group.add(chassis, cabin, roof, stripe, barRed, barBlue);

  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.28, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const wx of [-1.05, 1.05]) {
    for (const wz of [-1.42, 1.42]) {
      const w = new THREE.Mesh(wheelGeo, trimMat);
      w.position.set(wx, 0.42, wz);
      group.add(w);
    }
  }

  return {
    group,
    update(elapsed: number) {
      const flash = Math.sin(elapsed * 11) > 0;
      redLightMat.emissiveIntensity = flash ? 2.8 : 0.2;
      blueLightMat.emissiveIntensity = flash ? 0.2 : 2.8;
    },
    dispose() {
      disposeThreeGroup(group);
    },
  };
}
