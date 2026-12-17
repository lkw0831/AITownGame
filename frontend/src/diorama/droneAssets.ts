import * as THREE from 'three';
import { createVividSkyDome, type VividSkyDomeHandle } from './parkourAssets.js';

export interface CinewhoopDroneHandle {
  root: THREE.Group;
  rotors: THREE.Group[];
  thrusterMat: THREE.MeshBasicMaterial;
  leftTip: THREE.Object3D;
  rightTip: THREE.Object3D;
}

export type GhostDroneTier = 'scout' | 'interceptor' | 'ace' | 'wingman';

export interface GhostDroneMeshHandle {
  root: THREE.Group;
  core: THREE.Mesh;
  leftTip: THREE.Object3D;
  rightTip: THREE.Object3D;
}

/**
 * Live 3D ribbon trail streaming behind a drone wingtip with zero per-frame GC allocation.
 */
export class DroneRibbonTrail {
  readonly mesh: THREE.Mesh;
  private readonly points: THREE.Vector3[] = [];
  private readonly maxPts: number;
  private readonly halfWidth: number;
  private readonly baseColor: string;
  private readonly boostColor: string;
  private readonly positions: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;

  constructor(maxPts = 26, halfWidth = 0.085, colorHex = '#22d3ee', boostHex = '#fb923c') {
    this.maxPts = maxPts;
    this.halfWidth = halfWidth;
    this.baseColor = colorHex;
    this.boostColor = boostHex;
    this.positions = new Float32Array(maxPts * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < maxPts - 1; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setIndex(indices);
    this.mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  getPoints(): readonly THREE.Vector3[] {
    return this.points;
  }

  reset(pos: THREE.Vector3): void {
    this.points.length = 0;
    for (let i = 0; i < this.maxPts; i++) this.points.push(pos.clone());
    this.rebuild(new THREE.Vector3(0, 1, 0));
  }

  push(pos: THREE.Vector3, sideAxis: THREE.Vector3, boosting: boolean): void {
    this.mat.color.set(boosting ? this.boostColor : this.baseColor);
    this.mat.opacity = boosting ? 0.92 : 0.64;
    if (this.points.length === 0) {
      this.reset(pos);
      return;
    }
    if (this.points[0].distanceToSquared(pos) > 0.03) {
      const last = this.points.pop()!;
      last.copy(pos);
      this.points.unshift(last);
    } else {
      this.points[0].copy(pos);
    }
    this.rebuild(sideAxis);
  }

  private rebuild(sideAxis: THREE.Vector3): void {
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i];
      const taper = (1 - i / Math.max(1, this.points.length - 1)) * this.halfWidth;
      const idx = i * 6;
      this.positions[idx] = p.x - sideAxis.x * taper;
      this.positions[idx + 1] = p.y - sideAxis.y * taper;
      this.positions[idx + 2] = p.z - sideAxis.z * taper;
      this.positions[idx + 3] = p.x + sideAxis.x * taper;
      this.positions[idx + 4] = p.y + sideAxis.y * taper;
      this.positions[idx + 5] = p.z + sideAxis.z * taper;
    }
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/**
 * Shared sculpted 3D asset factory for Chengdu FPV Drone:
 * Cinewhoop quadcopter, glowing energy portal rings, stealth Neon Ghost Drones,
 * homing EMP missiles, twin pulse bolts, and floating EMP interference mines.
 */
export class DroneAssets {
  readonly geos: THREE.BufferGeometry[] = [];
  readonly mats: THREE.Material[] = [];
  readonly skyDome: VividSkyDomeHandle;

  readonly sparkGeo: THREE.SphereGeometry;
  readonly ringPulseGeo: THREE.RingGeometry;
  readonly waterMat: THREE.MeshBasicMaterial;
  readonly goldSparkMat: THREE.MeshBasicMaterial;
  readonly cyanSparkMat: THREE.MeshBasicMaterial;
  readonly roseSparkMat: THREE.MeshBasicMaterial;
  readonly violetSparkMat: THREE.MeshBasicMaterial;

  private readonly ringOuterGeo: THREE.TorusGeometry;
  private readonly ringInnerGeo: THREE.TorusGeometry;
  private readonly ringPortalGeo: THREE.CircleGeometry;
  private readonly ringBeaconConeGeo: THREE.ConeGeometry;
  private readonly ringActiveOuterMat: THREE.MeshStandardMaterial;
  private readonly ringActiveInnerMat: THREE.MeshBasicMaterial;
  private readonly ringActivePortalMat: THREE.MeshBasicMaterial;
  private readonly ringBeaconMat: THREE.MeshBasicMaterial;
  private readonly ringNextOuterMat: THREE.MeshStandardMaterial;
  private readonly ringDimOuterMat: THREE.MeshStandardMaterial;
  readonly guideBeadGeo: THREE.OctahedronGeometry;
  readonly guideBeadActiveMat: THREE.MeshBasicMaterial;
  readonly guideBeadNextMat: THREE.MeshBasicMaterial;

  // Sky Dogfight shared geometries & materials
  private readonly ghostWingGeo: THREE.BufferGeometry;
  private readonly ghostFinGeo: THREE.BoxGeometry;
  private readonly ghostCoreGeo: THREE.OctahedronGeometry;
  private readonly ghostHullMat: THREE.MeshStandardMaterial;
  private readonly ghostTierMats: Record<GhostDroneTier, THREE.MeshStandardMaterial>;
  private readonly missileBodyGeo: THREE.CylinderGeometry;
  private readonly missileNoseGeo: THREE.ConeGeometry;
  private readonly missileBodyMat: THREE.MeshStandardMaterial;
  private readonly missileGlowMat: THREE.MeshBasicMaterial;
  private readonly pulseBoltGeo: THREE.CylinderGeometry;
  private readonly pulseBoltMat: THREE.MeshBasicMaterial;
  private readonly empMineCoreGeo: THREE.IcosahedronGeometry;
  private readonly empMineAuraGeo: THREE.TorusGeometry;
  private readonly empMineCoreMat: THREE.MeshStandardMaterial;
  private readonly empMineAuraMat: THREE.MeshBasicMaterial;

  constructor() {
    const g = <T extends THREE.BufferGeometry>(geo: T): T => {
      this.geos.push(geo);
      return geo;
    };
    const m = <T extends THREE.Material>(mat: T): T => {
      this.mats.push(mat);
      return mat;
    };

    // Giant sky dome (R=2800) so it never clips or intersects the R=950 curved Earth sphere beneath
    this.skyDome = createVividSkyDome(2800);

    this.sparkGeo = g(new THREE.SphereGeometry(0.18, 8, 8));
    this.ringPulseGeo = g(new THREE.RingGeometry(0.45, 0.78, 24));
    this.ringPulseGeo.rotateX(-Math.PI / 2);
    this.waterMat = m(
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
    );
    this.goldSparkMat = m(new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.94 }));
    this.cyanSparkMat = m(
      new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    this.roseSparkMat = m(new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.92 }));
    this.violetSparkMat = m(
      new THREE.MeshBasicMaterial({ color: '#e879f9', transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
    );

    // High-visibility unit-radius (R=1) energy portal rings + holographic portal fill + overhead gold beacon
    this.ringOuterGeo = g(new THREE.TorusGeometry(1.0, 0.115, 14, 42));
    this.ringInnerGeo = g(new THREE.TorusGeometry(0.45, 0.036, 10, 32));
    this.ringPortalGeo = g(new THREE.CircleGeometry(0.95, 32));
    this.ringBeaconConeGeo = g(new THREE.ConeGeometry(0.28, 0.56, 4));
    this.ringBeaconConeGeo.rotateX(Math.PI);
    this.ringActiveOuterMat = m(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 1.5,
        roughness: 0.18,
        metalness: 0.55,
      }),
    );
    this.ringActiveInnerMat = m(
      new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.95 }),
    );
    this.ringActivePortalMat = m(
      new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.ringBeaconMat = m(new THREE.MeshBasicMaterial({ color: '#facc15' }));
    this.ringNextOuterMat = m(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#d97706',
        emissiveIntensity: 0.85,
        roughness: 0.3,
        metalness: 0.45,
      }),
    );
    this.ringDimOuterMat = m(
      new THREE.MeshStandardMaterial({
        color: '#94a3b8',
        emissive: '#475569',
        emissiveIntensity: 0.35,
        roughness: 0.45,
        transparent: true,
        opacity: 0.45,
      }),
    );
    this.guideBeadGeo = g(new THREE.OctahedronGeometry(0.42, 0));
    this.guideBeadActiveMat = m(
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.9 }),
    );
    this.guideBeadNextMat = m(
      new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.72 }),
    );

    // Sculpted Stealth Delta-Wing Neon Ghost Drone (~3.2m wingspan so it reads crisply at 80m!)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 1.55); // sharp nose (+Z after rotateX)
    wingShape.lineTo(1.65, -0.85);
    wingShape.lineTo(0.82, -1.18);
    wingShape.lineTo(0.32, -0.78);
    wingShape.lineTo(-0.32, -0.78);
    wingShape.lineTo(-0.82, -1.18);
    wingShape.lineTo(-1.65, -0.85);
    wingShape.closePath();
    this.ghostWingGeo = g(
      new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.22,
        bevelEnabled: true,
        bevelThickness: 0.08,
        bevelSize: 0.06,
        bevelSegments: 2,
      }),
    );
    this.ghostWingGeo.rotateX(Math.PI / 2);
    this.ghostWingGeo.translate(0, 0.12, 0);
    this.ghostFinGeo = g(new THREE.BoxGeometry(0.08, 0.56, 0.72));
    this.ghostCoreGeo = g(new THREE.OctahedronGeometry(0.42, 1));
    this.ghostHullMat = m(
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        emissive: '#334155',
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.65,
      }),
    );
    this.ghostTierMats = {
      scout: m(
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#0ea5e9',
          emissiveIntensity: 2.1,
          roughness: 0.15,
        }),
      ),
      wingman: m(
        new THREE.MeshStandardMaterial({
          color: '#2dd4bf',
          emissive: '#14b8a6',
          emissiveIntensity: 2.0,
          roughness: 0.15,
        }),
      ),
      interceptor: m(
        new THREE.MeshStandardMaterial({
          color: '#f0abfc',
          emissive: '#d946ef',
          emissiveIntensity: 2.2,
          roughness: 0.15,
        }),
      ),
      ace: m(
        new THREE.MeshStandardMaterial({
          color: '#fde047',
          emissive: '#f43f5e',
          emissiveIntensity: 2.4,
          roughness: 0.12,
        }),
      ),
    };

    // Homing EMP Missile + Twin Pulse Bolts + Pulsing EMP Interference Mines
    this.missileBodyGeo = g(new THREE.CylinderGeometry(0.11, 0.13, 1.35, 10));
    this.missileBodyGeo.rotateX(Math.PI / 2);
    this.missileNoseGeo = g(new THREE.ConeGeometry(0.11, 0.42, 10));
    this.missileNoseGeo.rotateX(Math.PI / 2);
    this.missileBodyMat = m(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.2, metalness: 0.6 }),
    );
    this.missileGlowMat = m(new THREE.MeshBasicMaterial({ color: '#fde047' }));

    this.pulseBoltGeo = g(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 8));
    this.pulseBoltGeo.rotateX(Math.PI / 2);
    this.pulseBoltMat = m(new THREE.MeshBasicMaterial({ color: '#38bdf8' }));

    this.empMineCoreGeo = g(new THREE.IcosahedronGeometry(0.95, 0));
    this.empMineAuraGeo = g(new THREE.TorusGeometry(2.15, 0.09, 10, 28));
    this.empMineCoreMat = m(
      new THREE.MeshStandardMaterial({
        color: '#f43f5e',
        emissive: '#e11d48',
        emissiveIntensity: 1.65,
        roughness: 0.25,
        metalness: 0.5,
      }),
    );
    this.empMineAuraMat = m(
      new THREE.MeshBasicMaterial({ color: '#e879f9', transparent: true, opacity: 0.8 }),
    );
  }

  /** Sculpted 3D Cinewhoop FPV Drone (~1.3m wingspan so it reads clearly in third-person!) */
  buildCinewhoopDrone(): CinewhoopDroneHandle {
    const root = new THREE.Group();
    const carbonMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.32, metalness: 0.68 });
    const shellMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.24, metalness: 0.25 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#06b6d4',
      emissive: '#0891b2',
      emissiveIntensity: 0.85,
      roughness: 0.22,
    });
    const lensMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.08, metalness: 0.92 });
    const thrusterMat = new THREE.MeshBasicMaterial({ color: '#22d3ee' });
    const propMat = new THREE.MeshBasicMaterial({
      color: '#67e8f9',
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mats.push(carbonMat, shellMat, accentMat, lensMat, thrusterMat, propMat);

    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(0, 0.56);
    bodyShape.quadraticCurveTo(0.28, 0.42, 0.24, -0.18);
    bodyShape.quadraticCurveTo(0.18, -0.5, 0, -0.54);
    bodyShape.quadraticCurveTo(-0.18, -0.5, -0.24, -0.18);
    bodyShape.quadraticCurveTo(-0.28, 0.42, 0, 0.56);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.05,
      bevelSegments: 3,
    });
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.translate(0, 0.08, 0);
    this.geos.push(bodyGeo);
    root.add(new THREE.Mesh(bodyGeo, shellMat));

    const camGeo = new THREE.SphereGeometry(0.13, 14, 12);
    const eyeRingGeo = new THREE.TorusGeometry(0.095, 0.022, 8, 18);
    this.geos.push(camGeo, eyeRingGeo);
    const cam = new THREE.Mesh(camGeo, lensMat);
    cam.position.set(0, 0.02, 0.54);
    const eyeRing = new THREE.Mesh(eyeRingGeo, accentMat);
    eyeRing.position.set(0, 0.02, 0.65);
    root.add(cam, eyeRing);

    const thrustGeo = new THREE.CylinderGeometry(0.055, 0.07, 0.14, 12);
    thrustGeo.rotateX(Math.PI / 2);
    this.geos.push(thrustGeo);
    for (const sx of [-0.12, 0.12]) {
      const th = new THREE.Mesh(thrustGeo, thrusterMat);
      th.position.set(sx, 0.02, -0.54);
      root.add(th);
    }

    const ductGeo = new THREE.TorusGeometry(0.28, 0.045, 10, 24);
    ductGeo.rotateX(Math.PI / 2);
    const rimGeo = new THREE.TorusGeometry(0.29, 0.016, 8, 24);
    rimGeo.rotateX(Math.PI / 2);
    const armGeo = new THREE.CylinderGeometry(0.032, 0.038, 0.66, 8);
    armGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.09, 10);
    const bladeGeo = new THREE.BoxGeometry(0.46, 0.012, 0.055);
    const blurDiscGeo = new THREE.CircleGeometry(0.24, 18);
    blurDiscGeo.rotateX(-Math.PI / 2);
    this.geos.push(ductGeo, rimGeo, armGeo, hubGeo, bladeGeo, blurDiscGeo);

    const rotors: THREE.Group[] = [];
    const mounts: Array<[number, number]> = [
      [-0.44, 0.36],
      [0.44, 0.36],
      [-0.44, -0.36],
      [0.44, -0.36],
    ];
    for (const [mx, mz] of mounts) {
      const arm = new THREE.Mesh(armGeo, carbonMat);
      arm.position.set(mx * 0.5, -0.02, mz * 0.5);
      arm.rotation.y = Math.atan2(-mz, mx);
      root.add(arm);

      const duct = new THREE.Mesh(ductGeo, carbonMat);
      duct.position.set(mx, 0.02, mz);
      const rim = new THREE.Mesh(rimGeo, accentMat);
      rim.position.set(mx, 0.055, mz);
      root.add(duct, rim);

      const rotor = new THREE.Group();
      rotor.position.set(mx, 0.035, mz);
      const hub = new THREE.Mesh(hubGeo, shellMat);
      const b1 = new THREE.Mesh(bladeGeo, carbonMat);
      const b2 = new THREE.Mesh(bladeGeo, carbonMat);
      b2.rotation.y = Math.PI / 3;
      const b3 = new THREE.Mesh(bladeGeo, carbonMat);
      b3.rotation.y = (Math.PI * 2) / 3;
      const blur = new THREE.Mesh(blurDiscGeo, propMat);
      blur.position.y = 0.01;
      rotor.add(hub, b1, b2, b3, blur);
      root.add(rotor);
      rotors.push(rotor);
    }

    const leftTip = new THREE.Object3D();
    leftTip.position.set(-0.62, 0.02, -0.45);
    const rightTip = new THREE.Object3D();
    rightTip.position.set(0.62, 0.02, -0.45);
    root.add(leftTip, rightTip);

    return { root, rotors, thrusterMat, leftTip, rightTip };
  }

  buildEnergyRing(): {
    group: THREE.Group;
    outer: THREE.Mesh;
    inner: THREE.Mesh;
    portal: THREE.Mesh;
    beacon: THREE.Mesh;
    setState: (state: 'active' | 'next' | 'dim') => void;
  } {
    const group = new THREE.Group();
    const outer = new THREE.Mesh(this.ringOuterGeo, this.ringDimOuterMat);
    const inner = new THREE.Mesh(this.ringInnerGeo, this.ringActiveInnerMat);
    const portal = new THREE.Mesh(this.ringPortalGeo, this.ringActivePortalMat);
    const beacon = new THREE.Mesh(this.ringBeaconConeGeo, this.ringBeaconMat);
    beacon.position.set(0, 1.55, 0);
    group.add(outer, inner, portal, beacon);
    return {
      group,
      outer,
      inner,
      portal,
      beacon,
      setState: (state) => {
        if (state === 'active') {
          outer.material = this.ringActiveOuterMat;
          inner.visible = true;
          portal.visible = true;
          beacon.visible = true;
        } else if (state === 'next') {
          outer.material = this.ringNextOuterMat;
          inner.visible = false;
          portal.visible = false;
          beacon.visible = false;
        } else {
          outer.material = this.ringDimOuterMat;
          inner.visible = false;
          portal.visible = false;
          beacon.visible = false;
        }
      },
    };
  }

  buildGhostDrone(tier: GhostDroneTier): GhostDroneMeshHandle {
    const root = new THREE.Group();
    const accentMat = this.ghostTierMats[tier];
    const scale = tier === 'wingman' ? 1.05 : tier === 'ace' ? 1.55 : 1.35;

    const wing = new THREE.Mesh(this.ghostWingGeo, this.ghostHullMat);
    root.add(wing);

    const core = new THREE.Mesh(this.ghostCoreGeo, accentMat);
    core.position.set(0, 0.24, 0.15);
    root.add(core);

    for (const sx of [-0.75, 0.75]) {
      const fin = new THREE.Mesh(this.ghostFinGeo, accentMat);
      fin.position.set(sx, 0.28, -0.78);
      fin.rotation.z = sx > 0 ? -0.35 : 0.35;
      root.add(fin);
    }

    const leftTip = new THREE.Object3D();
    leftTip.position.set(-1.55, 0.05, -0.92);
    const rightTip = new THREE.Object3D();
    rightTip.position.set(1.55, 0.05, -0.92);
    root.add(leftTip, rightTip);

    root.scale.setScalar(scale);
    return { root, core, leftTip, rightTip };
  }

  buildHomingMissile(): THREE.Group {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.missileBodyGeo, this.missileBodyMat);
    const nose = new THREE.Mesh(this.missileNoseGeo, this.missileGlowMat);
    nose.position.z = 0.88;
    const flare = new THREE.Mesh(this.sparkGeo, this.missileGlowMat);
    flare.scale.setScalar(1.3);
    flare.position.z = -0.78;
    group.add(body, nose, flare);
    return group;
  }

  buildPulseBolt(): THREE.Mesh {
    return new THREE.Mesh(this.pulseBoltGeo, this.pulseBoltMat);
  }

  buildEmpMine(): { group: THREE.Group; core: THREE.Mesh; ringA: THREE.Mesh; ringB: THREE.Mesh } {
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.empMineCoreGeo, this.empMineCoreMat);
    const ringA = new THREE.Mesh(this.empMineAuraGeo, this.empMineAuraMat);
    const ringB = new THREE.Mesh(this.empMineAuraGeo, this.empMineAuraMat);
    ringB.rotation.x = Math.PI / 2;
    group.add(core, ringA, ringB);
    return { group, core, ringA, ringB };
  }

  dispose(): void {
    this.skyDome.dispose();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
  }
}
