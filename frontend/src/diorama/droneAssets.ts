import * as THREE from 'three';
import { ThreeResourcePool } from './dioramaPalette.js';
import { createVividSkyDome, type VividSkyDomeHandle } from './parkourAssets.js';

export interface CinewhoopDroneHandle {
  root: THREE.Group;
  rotors: THREE.Group[];
  thrusterMat: THREE.MeshBasicMaterial;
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
  private readonly positions: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;

  constructor(maxPts = 26, halfWidth = 0.085, colorHex = '#22d3ee') {
    this.maxPts = maxPts;
    this.halfWidth = halfWidth;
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
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  reset(pos: THREE.Vector3): void {
    this.points.length = 0;
    for (let i = 0; i < this.maxPts; i++) this.points.push(pos.clone());
    this.rebuild(new THREE.Vector3(1, 0, 0));
  }

  push(pos: THREE.Vector3, sideAxis: THREE.Vector3, boosting: boolean): void {
    this.mat.color.set(boosting ? '#fb923c' : '#22d3ee');
    this.mat.opacity = boosting ? 0.88 : 0.56;
    if (this.points.length === 0) {
      this.reset(pos);
      return;
    }
    if (this.points[0].distanceToSquared(pos) > 0.015) {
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

function makeHelipadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Outer emerald ring + dashed guidance + inner gold bullseye + crisp H
  ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 118, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(128, 128, 52, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(250, 204, 21, 0.28)';
  ctx.beginPath();
  ctx.arc(128, 128, 48, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fef08a';
  ctx.font = '900 72px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('H', 128, 132);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Shared sculpted 3D asset factory for Chengdu FPV Drone (Cinewhoop quadcopter,
 * glowing energy rings, rooftop airdrop targets, parachute supply crates, water splashes).
 */
export class DroneAssets extends ThreeResourcePool {
  readonly skyDome: VividSkyDomeHandle;

  readonly sparkGeo: THREE.SphereGeometry;
  readonly ringPulseGeo: THREE.RingGeometry;
  readonly waterMat: THREE.MeshBasicMaterial;
  readonly goldSparkMat: THREE.MeshBasicMaterial;
  readonly cyanSparkMat: THREE.MeshBasicMaterial;
  readonly roseSparkMat: THREE.MeshBasicMaterial;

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

  private readonly crateBoxGeo: THREE.BufferGeometry;
  private readonly crateMat: THREE.MeshStandardMaterial;
  private readonly chuteCanopyGeo: THREE.SphereGeometry;
  private readonly chuteMat: THREE.MeshStandardMaterial;
  private readonly chuteCordGeo: THREE.CylinderGeometry;
  private readonly cordMat: THREE.MeshBasicMaterial;

  constructor() {
    super();
    const { g, m } = this;

    this.skyDome = createVividSkyDome(460);

    this.sparkGeo = g(new THREE.SphereGeometry(0.16, 8, 8));
    this.ringPulseGeo = g(new THREE.RingGeometry(0.42, 0.72, 24));
    this.ringPulseGeo.rotateX(-Math.PI / 2);
    this.waterMat = m(
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
    );
    this.goldSparkMat = m(new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.94 }));
    this.cyanSparkMat = m(
      new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    this.roseSparkMat = m(new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.92 }));

    // High-visibility unit-radius (R=1) energy portal rings + holographic portal fill + overhead gold beacon!
    this.ringOuterGeo = g(new THREE.TorusGeometry(1.0, 0.115, 14, 42));
    this.ringInnerGeo = g(new THREE.TorusGeometry(0.45, 0.036, 10, 32));
    this.ringPortalGeo = g(new THREE.CircleGeometry(0.95, 32));
    this.ringBeaconConeGeo = g(new THREE.ConeGeometry(0.28, 0.56, 4));
    this.ringBeaconConeGeo.rotateX(Math.PI); // Point downward straight into the active ring!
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

    // Sculpted beveled airdrop crate + curved dome parachute
    const crateShape = new THREE.Shape();
    crateShape.moveTo(-0.34, -0.34);
    crateShape.lineTo(0.34, -0.34);
    crateShape.lineTo(0.34, 0.34);
    crateShape.lineTo(-0.34, 0.34);
    crateShape.closePath();
    this.crateBoxGeo = g(
      new THREE.ExtrudeGeometry(crateShape, {
        depth: 0.62,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 2,
      }),
    );
    this.crateBoxGeo.center();
    this.crateMat = m(
      new THREE.MeshStandardMaterial({
        color: '#f97316',
        emissive: '#c2410c',
        emissiveIntensity: 0.42,
        roughness: 0.32,
        metalness: 0.28,
      }),
    );
    this.chuteCanopyGeo = g(new THREE.SphereGeometry(1.18, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52));
    this.chuteMat = m(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#f59e0b',
        emissiveIntensity: 0.35,
        roughness: 0.5,
        side: THREE.DoubleSide,
      }),
    );
    this.chuteCordGeo = g(new THREE.CylinderGeometry(0.014, 0.014, 1.55, 5));
    this.cordMat = m(new THREE.MeshBasicMaterial({ color: '#e2e8f0' }));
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

    // Aerodynamic beveled central teardrop fuselage (facing +Z!)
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
    const fuselage = new THREE.Mesh(bodyGeo, shellMat);
    root.add(fuselage);

    // Tinted FPV gimbal camera eye on the front nose (+Z)
    const camGeo = new THREE.SphereGeometry(0.13, 14, 12);
    const eyeRingGeo = new THREE.TorusGeometry(0.095, 0.022, 8, 18);
    this.geos.push(camGeo, eyeRingGeo);
    const cam = new THREE.Mesh(camGeo, lensMat);
    cam.position.set(0, 0.02, 0.54);
    const eyeRing = new THREE.Mesh(eyeRingGeo, accentMat);
    eyeRing.position.set(0, 0.02, 0.65);
    root.add(cam, eyeRing);

    // Twin rear glowing thruster LEDs (-Z)
    const thrustGeo = new THREE.CylinderGeometry(0.055, 0.07, 0.14, 12);
    thrustGeo.rotateX(Math.PI / 2);
    this.geos.push(thrustGeo);
    for (const sx of [-0.12, 0.12]) {
      const th = new THREE.Mesh(thrustGeo, thrusterMat);
      th.position.set(sx, 0.02, -0.54);
      root.add(th);
    }

    // 4 Cinewhoop shrouded ducts + spinning 3-blade glowing rotors!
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

  buildAirdropTarget(): {
    group: THREE.Group;
    beam: THREE.Mesh;
    ring: THREE.Mesh;
  } {
    const group = new THREE.Group();
    const padTex = makeHelipadTexture();
    this.texs.push(padTex);

    const padGeo = new THREE.CircleGeometry(8.2, 32);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({
      map: padTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.y = 0.14;

    const ringGeo = new THREE.RingGeometry(7.8, 8.6, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.22;

    // Towering 82m translucent sky pillar so the target rooftop is visible across the entire 332m city!
    const beamGeo = new THREE.CylinderGeometry(1.15, 2.9, 82, 18, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#10b981',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = 41;

    this.geos.push(padGeo, ringGeo, beamGeo);
    this.mats.push(padMat, ringMat, beamMat);
    group.add(pad, ring, beam);
    return { group, beam, ring };
  }

  buildDropReticle(): {
    group: THREE.Group;
    beam: THREE.Mesh;
    setLocked: (locked: boolean) => void;
  } {
    const group = new THREE.Group();
    const outerGeo = new THREE.RingGeometry(1.75, 2.35, 28);
    outerGeo.rotateX(-Math.PI / 2);
    const crossGeo = new THREE.BoxGeometry(3.8, 0.08, 0.18);
    const beamGeo = new THREE.CylinderGeometry(0.08, 0.22, 1.0, 10, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.geos.push(outerGeo, crossGeo, beamGeo);
    this.mats.push(mat, beamMat);

    const outer = new THREE.Mesh(outerGeo, mat);
    const c1 = new THREE.Mesh(crossGeo, mat);
    const c2 = new THREE.Mesh(crossGeo, mat);
    c2.rotation.y = Math.PI / 2;
    const beam = new THREE.Mesh(beamGeo, beamMat);
    group.add(outer, c1, c2, beam);
    group.position.y = 0.28;
    return {
      group,
      beam,
      setLocked: (locked) => {
        mat.color.set(locked ? '#fde047' : '#38bdf8');
        beamMat.color.set(locked ? '#fde047' : '#38bdf8');
        beamMat.opacity = locked ? 0.58 : 0.32;
      },
    };
  }

  buildParachuteCrate(): { group: THREE.Group; chute: THREE.Group } {
    const group = new THREE.Group();
    const box = new THREE.Mesh(this.crateBoxGeo, this.crateMat);
    group.add(box);

    const chute = new THREE.Group();
    const canopy = new THREE.Mesh(this.chuteCanopyGeo, this.chuteMat);
    canopy.position.y = 1.65;
    chute.add(canopy);
    for (const [cx, cz] of [
      [-0.45, -0.45],
      [0.45, -0.45],
      [-0.45, 0.45],
      [0.45, 0.45],
    ] as const) {
      const cord = new THREE.Mesh(this.chuteCordGeo, this.cordMat);
      cord.position.set(cx * 0.65, 1.0, cz * 0.65);
      cord.rotation.z = -cx * 0.42;
      cord.rotation.x = cz * 0.42;
      chute.add(cord);
    }
    chute.scale.setScalar(0.1);
    group.add(chute);
    return { group, chute };
  }

  override dispose(): void {
    this.skyDome.dispose();
    super.dispose();
  }
}
