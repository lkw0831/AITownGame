import * as THREE from 'three';
import { SIDEWALK_Y } from './dioramaInfrastructure';
import { createSignTexture, disposeThreeGroup } from './dioramaPalette';

/** Exact architectural geometry of the permanent B1 Tower Sightseeing Lift (天府观光电梯). */
export const TOWER_LIFT = {
  shaftX: -132.5,
  shaftZ: -96.2,
  shaftW: 3.6,
  shaftD: 3.4,
  groundY: SIDEWALK_Y,
  roofY: SIDEWALK_Y + 38.5 + 1.4, // 40.06m (exact top of B1 main tower parapet slab)
  helipadX: -124.0,
  helipadZ: -120.0,
  helipadRadius: 6.9,
  helipadY: SIDEWALK_Y + 38.5 + 1.7, // 40.36m (exact top of H helipad cylinder)
  /** Walkable rooftop bounds (inside tempered glass safety railings). */
  roofMinX: -137.7,
  roofMaxX: -110.3,
  roofMinZ: -132.7,
  roofMaxZ: -107.3,
  /** Skybridge connecting top elevator landing to main tower roof. */
  bridgeMinX: -134.1,
  bridgeMaxX: -130.9,
  bridgeMinZ: -107.4,
  bridgeMaxZ: -97.6,
  /** Ground boarding trigger point directly south of the lift doors. */
  boardGroundX: -132.5,
  boardGroundZ: -93.4,
  /** Roof boarding trigger point at the south end of the skybridge. */
  boardRoofX: -132.5,
  boardRoofZ: -98.4,
  /** Real-world high-rise panoramic lift cruise speed (m/s) & smooth acceleration (m/s²). */
  speedMps: 2.2,
  accelMps2: 1.5,
} as const;

export type TowerLiftState = 'idle_ground' | 'moving_up' | 'idle_roof' | 'moving_down';

export class TowerSightseeingLift {
  readonly group = new THREE.Group();
  /** Walkable/solid meshes exposed for static BVH baking in Breakout FPS mode. */
  readonly staticColliderMeshes: THREE.Mesh[] = [];

  private readonly carGroup = new THREE.Group();
  private readonly counterweightGroup = new THREE.Group();
  private readonly doorLeft: THREE.Mesh;
  private readonly doorRight: THREE.Mesh;
  private readonly carFloorMesh: THREE.Mesh;
  private readonly accentLedMat: THREE.MeshStandardMaterial;
  private readonly beaconMat: THREE.MeshStandardMaterial;
  private readonly warBeaconGroup = new THREE.Group();
  private readonly warBeaconRing: THREE.Mesh;

  state: TowerLiftState = 'idle_ground';
  carY: number = TOWER_LIFT.groundY;
  velocity = 0;
  doorOpen = 1; // 0 closed .. 1 open

  constructor() {
    this.group.name = 'TowerSightseeingLift';
    const { shaftX, shaftZ, shaftW, shaftD, groundY, roofY } = TOWER_LIFT;
    const totalH = roofY - groundY + 3.6;

    const steelMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.36,
      metalness: 0.72,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.44,
      metalness: 0.64,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: '#64748b',
      roughness: 0.72,
      metalness: 0.18,
    });
    const woodDeckMat = new THREE.MeshStandardMaterial({
      color: '#8b6547',
      roughness: 0.62,
      metalness: 0.08,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#b8e0f5',
      roughness: 0.12,
      metalness: 0.15,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const railGlassMat = new THREE.MeshStandardMaterial({
      color: '#bae6fd',
      roughness: 0.14,
      metalness: 0.12,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.accentLedMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#38bdf8',
      emissiveIntensity: 0.5,
      roughness: 0.3,
    });
    this.beaconMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#ef4444',
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });

    const addBox = (
      parent: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      collider = false,
      castShadow = false,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      parent.add(mesh);
      if (collider) this.staticColliderMeshes.push(mesh);
      return mesh;
    };

    // 1. Vertical panoramic steel-and-glass shaft (south facade of B1 Office Tower)
    const hx = shaftW * 0.5;
    const hz = shaftD * 0.5;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(
          this.group,
          0.24,
          totalH,
          0.24,
          shaftX + sx * hx,
          groundY + totalH * 0.5,
          shaftZ + sz * hz,
          steelMat,
          false,
          true,
        );
      }
      // Vertical architectural LED strip along the two front columns
      addBox(
        this.group,
        0.07,
        totalH - 1.2,
        0.07,
        shaftX + sx * (hx + 0.08),
        groundY + totalH * 0.5,
        shaftZ + hz + 0.08,
        this.accentLedMat,
      );
    }

    // Horizontal cross-bracing rings every 4.4m
    for (let y = groundY + 4.0; y <= roofY + 3.2; y += 4.4) {
      addBox(this.group, shaftW + 0.24, 0.16, 0.16, shaftX, y, shaftZ + hz, steelMat);
      addBox(this.group, shaftW + 0.24, 0.16, 0.16, shaftX, y, shaftZ - hz, steelMat);
      addBox(this.group, 0.16, 0.16, shaftD + 0.24, shaftX - hx, y, shaftZ, steelMat);
      addBox(this.group, 0.16, 0.16, shaftD + 0.24, shaftX + hx, y, shaftZ, steelMat);
    }

    // Shaft crown cap & cable pulley housing
    addBox(this.group, shaftW + 0.6, 0.55, shaftD + 0.6, shaftX, groundY + totalH + 0.25, shaftZ, darkTrimMat, false, true);
    // Side & front tempered glass enclosure (starts above 3.0m on front so ground entrance stays open)
    addBox(this.group, shaftW - 0.16, totalH - 3.2, 0.06, shaftX, groundY + 3.2 + (totalH - 3.2) * 0.5, shaftZ + hz, glassMat);
    addBox(this.group, 0.06, totalH - 0.4, shaftD - 0.16, shaftX - hx, groundY + totalH * 0.5, shaftZ, glassMat);
    addBox(this.group, 0.06, totalH - 0.4, shaftD - 0.16, shaftX + hx, groundY + totalH * 0.5, shaftZ, glassMat);

    // Ground boarding portal frame & crisp Chinese signage
    addBox(this.group, shaftW + 0.8, 0.32, 1.5, shaftX, groundY + 3.25, shaftZ + hz + 0.55, darkTrimMat);
    const signTex = createSignTexture('天府观光电梯 · 1F ⇄ 40M停机坪', 'PANORAMIC OBSERVATION LIFT · 按 E 乘梯观景', '#0f172a', '#f8fafc', '#38bdf8');
    const signMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 0.88),
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35, metalness: 0.1 }),
    );
    signMesh.position.set(shaftX, groundY + 3.72, shaftZ + hz + 0.18);
    this.group.add(signMesh);

    // 2. Top skybridge linking shaft north exit (z = -97.9) onto B1 main tower roof (z = -106.8)
    const bridgeLen = 9.4;
    const bridgeZ = -102.4;
    addBox(this.group, 3.6, 0.28, bridgeLen, shaftX, roofY - 0.14, bridgeZ, deckMat, true, true);
    // Skybridge side glass railings + top handrails
    for (const sx of [-1, 1]) {
      const rx = shaftX + sx * 1.72;
      addBox(this.group, 0.08, 1.18, bridgeLen, rx, roofY + 0.59, bridgeZ, railGlassMat, true);
      addBox(this.group, 0.12, 0.08, bridgeLen, rx, roofY + 1.2, bridgeZ, steelMat);
      for (let z = -106.6; z <= -98.0; z += 2.15) {
        addBox(this.group, 0.1, 1.22, 0.1, rx, roofY + 0.61, z, steelMat);
      }
    }

    // 3. Rooftop walkable deck & perimeter safety glass railings around B1 main tower roof
    const roofW = TOWER_LIFT.roofMaxX - TOWER_LIFT.roofMinX + 1.2;
    const roofD = TOWER_LIFT.roofMaxZ - TOWER_LIFT.roofMinZ + 1.2;
    const roofCx = (TOWER_LIFT.roofMinX + TOWER_LIFT.roofMaxX) * 0.5;
    const roofCz = (TOWER_LIFT.roofMinZ + TOWER_LIFT.roofMaxZ) * 0.5;
    // Invisible/flush collision floor plate aligned with parapet top + raised helipad cylinder
    const roofDeckMesh = addBox(this.group, roofW, 0.16, roofD, roofCx, roofY - 0.08, roofCz, deckMat, true);
    roofDeckMesh.visible = false; // Uses existing B1 roof visual; mesh exists cleanly for BVH floor collision
    const heliCol = new THREE.Mesh(
      new THREE.CylinderGeometry(TOWER_LIFT.helipadRadius, TOWER_LIFT.helipadRadius + 0.25, 0.3, 20),
      deckMat,
    );
    heliCol.position.set(TOWER_LIFT.helipadX, TOWER_LIFT.helipadY - 0.15, TOWER_LIFT.helipadZ);
    heliCol.visible = false;
    this.group.add(heliCol);
    this.staticColliderMeshes.push(heliCol);

    const rMinX = TOWER_LIFT.roofMinX - 0.55;
    const rMaxX = TOWER_LIFT.roofMaxX + 0.55;
    const rMinZ = TOWER_LIFT.roofMinZ - 0.55;
    const rMaxZ = TOWER_LIFT.roofMaxZ + 0.55;
    const addRailingSegment = (x1: number, z1: number, x2: number, z2: number) => {
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.2) return;
      const isX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
      const cx = (x1 + x2) * 0.5;
      const cz = (z1 + z2) * 0.5;
      addBox(this.group, isX ? len : 0.1, 1.22, isX ? 0.1 : len, cx, roofY + 0.61, cz, railGlassMat, true);
      addBox(this.group, isX ? len : 0.14, 0.08, isX ? 0.14 : len, cx, roofY + 1.24, cz, steelMat);
      const posts = Math.max(2, Math.round(len / 3.5));
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        addBox(this.group, 0.1, 1.26, 0.1, x1 + (x2 - x1) * t, roofY + 0.63, z1 + (z2 - z1) * t, steelMat);
      }
    };
    addRailingSegment(rMinX, rMinZ, rMaxX, rMinZ); // North edge
    addRailingSegment(rMinX, rMinZ, rMinX, rMaxZ); // West edge
    addRailingSegment(rMaxX, rMinZ, rMaxX, rMaxZ); // East edge
    // South edge split around the skybridge opening (x ∈ [-134.3, -130.7])
    addRailingSegment(rMinX, rMaxZ, TOWER_LIFT.bridgeMinX - 0.15, rMaxZ);
    addRailingSegment(TOWER_LIFT.bridgeMaxX + 0.15, rMaxZ, rMaxX, rMaxZ);

    // 4 rooftop red aviation warning beacons
    const beaconGeo = new THREE.SphereGeometry(0.24, 10, 8);
    for (const [bx, bz] of [
      [rMinX, rMinZ],
      [rMaxX, rMinZ],
      [rMinX, rMaxZ],
      [rMaxX, rMaxZ],
    ]) {
      addBox(this.group, 0.12, 0.7, 0.12, bx, roofY + 1.55, bz, darkTrimMat);
      const bulb = new THREE.Mesh(beaconGeo, this.beaconMat);
      bulb.position.set(bx, roofY + 1.98, bz);
      this.group.add(bulb);
    }

    // 4. Moving panoramic elevator car (bullet-resistant waist rail + glass upper walls)
    const carW = shaftW - 0.5;
    const carD = shaftD - 0.5;
    const carH = 2.85;
    this.carFloorMesh = addBox(this.carGroup, carW, 0.18, carD, 0, 0.09, 0, woodDeckMat, false, true);
    addBox(this.carGroup, carW, 0.16, carD, 0, carH, 0, darkTrimMat);
    // Warm overhead cabin ceiling light panel
    addBox(
      this.carGroup,
      carW * 0.62,
      0.05,
      carD * 0.62,
      0,
      carH - 0.09,
      0,
      new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#fde68a', emissiveIntensity: 0.9, roughness: 0.3 }),
    );
    // Waist-high solid side/front protective panels (1.05m) + glass upper panoramic windows
    addBox(this.carGroup, carW, 0.98, 0.08, 0, 0.64, carD * 0.5 - 0.04, darkTrimMat);
    addBox(this.carGroup, 0.08, 0.98, carD, -carW * 0.5 + 0.04, 0.64, 0, darkTrimMat);
    addBox(this.carGroup, 0.08, 0.98, carD, carW * 0.5 - 0.04, 0.64, 0, darkTrimMat);
    addBox(this.carGroup, carW - 0.12, carH - 1.18, 0.05, 0, 1.15 + (carH - 1.18) * 0.5, carD * 0.5 - 0.04, glassMat);
    addBox(this.carGroup, 0.05, carH - 1.18, carD - 0.12, -carW * 0.5 + 0.04, 1.15 + (carH - 1.18) * 0.5, 0, glassMat);
    addBox(this.carGroup, 0.05, carH - 1.18, carD - 0.12, carW * 0.5 - 0.04, 1.15 + (carH - 1.18) * 0.5, 0, glassMat);
    // Sliding front glass doors (south side for ground entry; north side opens cleanly onto top skybridge)
    const doorGeo = new THREE.BoxGeometry(carW * 0.44, carH - 0.25, 0.06);
    this.doorLeft = new THREE.Mesh(doorGeo, railGlassMat);
    this.doorRight = new THREE.Mesh(doorGeo, railGlassMat);
    this.doorLeft.position.set(-carW * 0.24, carH * 0.5, carD * 0.5 + 0.02);
    this.doorRight.position.set(carW * 0.24, carH * 0.5, carD * 0.5 + 0.02);
    this.carGroup.add(this.doorLeft, this.doorRight);

    this.carGroup.position.set(shaftX, groundY, shaftZ);
    this.group.add(this.carGroup);

    // Moving steel counterweight running along the north inner rail
    addBox(this.counterweightGroup, 1.5, 2.4, 0.28, 0, 1.2, 0, steelMat);
    this.counterweightGroup.position.set(shaftX, roofY, shaftZ - hz + 0.24);
    this.group.add(this.counterweightGroup);

    // 5. Wartime highlight ring (hidden in daily mode, glowing green-cyan during Breakout)
    const ringGeo = new THREE.RingGeometry(1.5, 2.1, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.warBeaconRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.warBeaconRing.position.set(TOWER_LIFT.boardGroundX, groundY + 0.08, TOWER_LIFT.boardGroundZ);
    this.warBeaconGroup.add(this.warBeaconRing);
    this.warBeaconGroup.visible = false;
    this.group.add(this.warBeaconGroup);
  }

  requestRide(direction: 'up' | 'down'): boolean {
    if (direction === 'up' && (this.state === 'idle_ground' || this.state === 'moving_down')) {
      this.state = 'moving_up';
      return true;
    }
    if (direction === 'down' && (this.state === 'idle_roof' || this.state === 'moving_up')) {
      this.state = 'moving_down';
      return true;
    }
    return false;
  }

  resetToGround(): void {
    this.state = 'idle_ground';
    this.carY = TOWER_LIFT.groundY;
    this.velocity = 0;
    this.doorOpen = 1;
    this.syncCarTransform();
  }

  setWartimeHighlight(active: boolean): void {
    this.warBeaconGroup.visible = active;
  }

  getCarFloorWorldY(): number {
    return this.carY + 0.18;
  }

  /** Returns walkable elevation on the B1 rooftop or skybridge, or null if outside. */
  getRoofWalkHeight(x: number, z: number): number | null {
    const dx = x - TOWER_LIFT.helipadX;
    const dz = z - TOWER_LIFT.helipadZ;
    if (dx * dx + dz * dz <= TOWER_LIFT.helipadRadius * TOWER_LIFT.helipadRadius) {
      return TOWER_LIFT.helipadY;
    }
    if (
      x >= TOWER_LIFT.roofMinX &&
      x <= TOWER_LIFT.roofMaxX &&
      z >= TOWER_LIFT.roofMinZ &&
      z <= TOWER_LIFT.roofMaxZ
    ) {
      return TOWER_LIFT.roofY;
    }
    if (
      x >= TOWER_LIFT.bridgeMinX &&
      x <= TOWER_LIFT.bridgeMaxX &&
      z >= TOWER_LIFT.bridgeMinZ &&
      z <= TOWER_LIFT.bridgeMaxZ
    ) {
      return TOWER_LIFT.roofY;
    }
    return null;
  }

  /** Clamps daily rooftop sightseeing movement safely inside glass railings and skybridge. */
  clampRoofPosition(x: number, z: number): { x: number; z: number } {
    const onBridgeStrip = x >= TOWER_LIFT.bridgeMinX && x <= TOWER_LIFT.bridgeMaxX;
    if (z > TOWER_LIFT.roofMaxZ) {
      return {
        x: THREE.MathUtils.clamp(x, TOWER_LIFT.bridgeMinX + 0.25, TOWER_LIFT.bridgeMaxX - 0.25),
        z: THREE.MathUtils.clamp(z, TOWER_LIFT.roofMaxZ, TOWER_LIFT.bridgeMaxZ - 0.2),
      };
    }
    return {
      x: THREE.MathUtils.clamp(x, TOWER_LIFT.roofMinX + 0.35, TOWER_LIFT.roofMaxX - 0.35),
      z: THREE.MathUtils.clamp(
        z,
        TOWER_LIFT.roofMinZ + 0.35,
        onBridgeStrip ? TOWER_LIFT.bridgeMaxZ - 0.2 : TOWER_LIFT.roofMaxZ - 0.35,
      ),
    };
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    const { groundY, roofY, speedMps, accelMps2 } = TOWER_LIFT;
    const isMoving = this.state === 'moving_up' || this.state === 'moving_down';

    // Close doors smoothly before accelerating; open doors upon arrival
    const targetDoor = isMoving ? 0 : 1;
    this.doorOpen += (targetDoor - this.doorOpen) * Math.min(1, dt * 6.5);

    if (this.state === 'moving_up' && this.doorOpen < 0.15) {
      const rem = roofY - this.carY;
      const stopDist = (this.velocity * this.velocity) / (2 * accelMps2);
      if (rem <= Math.max(0.06, stopDist)) {
        this.velocity = Math.max(0.35, this.velocity - accelMps2 * dt);
      } else {
        this.velocity = Math.min(speedMps, this.velocity + accelMps2 * dt);
      }
      this.carY += this.velocity * dt;
      if (this.carY >= roofY) {
        this.carY = roofY;
        this.velocity = 0;
        this.state = 'idle_roof';
      }
    } else if (this.state === 'moving_down' && this.doorOpen < 0.15) {
      const rem = this.carY - groundY;
      const stopDist = (this.velocity * this.velocity) / (2 * accelMps2);
      if (rem <= Math.max(0.06, stopDist)) {
        this.velocity = Math.max(0.35, this.velocity - accelMps2 * dt);
      } else {
        this.velocity = Math.min(speedMps, this.velocity + accelMps2 * dt);
      }
      this.carY -= this.velocity * dt;
      if (this.carY <= groundY) {
        this.carY = groundY;
        this.velocity = 0;
        this.state = 'idle_ground';
      }
    }

    this.syncCarTransform();

    // Night LED & aviation beacon pulse
    this.accentLedMat.emissiveIntensity = 0.4 + nightFactor * 1.45;
    this.beaconMat.emissiveIntensity = 0.6 + (Math.sin(elapsed * 4.5) > 0.25 ? 2.2 : 0.15);
    if (this.warBeaconGroup.visible) {
      const s = 0.92 + Math.sin(elapsed * 5.2) * 0.12;
      this.warBeaconRing.scale.set(s, s, 1);
    }
  }

  private syncCarTransform(): void {
    const { groundY, roofY, shaftW } = TOWER_LIFT;
    this.carGroup.position.y = this.carY;
    const t = THREE.MathUtils.clamp((this.carY - groundY) / Math.max(0.1, roofY - groundY), 0, 1);
    this.counterweightGroup.position.y = roofY - t * (roofY - groundY);
    const carW = shaftW - 0.5;
    const slide = this.doorOpen * (carW * 0.24);
    this.doorLeft.position.x = -carW * 0.24 - slide;
    this.doorRight.position.x = carW * 0.24 + slide;
    void this.carFloorMesh;
  }

  dispose(): void {
    disposeThreeGroup(this.group);
    this.staticColliderMeshes.length = 0;
  }
}
