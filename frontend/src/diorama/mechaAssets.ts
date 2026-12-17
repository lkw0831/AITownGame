import * as THREE from 'three';
import { DIORAMA_MECHA_SILO, type MechaEnemyKind } from '@aitown/shared';
import { SIDEWALK_Y } from './dioramaInfrastructure';
import { disposeThreeGroup, mergeGroupByMaterial } from './dioramaPalette';

export interface MechaSiloHandle {
  group: THREE.Group;
  hatchLeft: THREE.Group;
  hatchRight: THREE.Group;
  elevatorDeck: THREE.Mesh;
  beaconLightL: THREE.PointLight;
  beaconLightR: THREE.PointLight;
  pitLight: THREE.PointLight;
  beaconLampMat: THREE.MeshStandardMaterial;
  update: (
    elapsed: number,
    opts: { hatchOpen: number; elevatorY: number; alarmActive: boolean; nightFactor: number },
  ) => void;
  dispose: () => void;
}

export interface CrimsonMechaRig {
  root: THREE.Group;
  hipsPivot: THREE.Group;
  torsoPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  thrusterFlameL: THREE.Mesh;
  thrusterFlameR: THREE.Mesh;
  fireBeamGroup: THREE.Group;
  fireOuterMesh: THREE.Mesh;
  fireInnerMesh: THREE.Mesh;
  eyeMat: THREE.MeshStandardMaterial;
  flagMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshStandardMaterial;
  /** World-space helper positions for cockpit bridge, shoulder pods, chest beam & fist */
  getCockpitWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  getShoulderPodWorldPos: (side: -1 | 1, out: THREE.Vector3) => THREE.Vector3;
  getMouthWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  getRightFistWorldPos: (out: THREE.Vector3) => THREE.Vector3;
  dispose: () => void;
}

// =============================================================================
// 1. PROCEDURAL PACIFIC RIM JAEGER & SUBSTATION TEXTURES
// =============================================================================

function createJaegerVisorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Gipsy Danger / Jaeger golden-amber illuminated panoramic bridge glass
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#fde047');
  g.addColorStop(0.45, '#f59e0b');
  g.addColorStop(0.85, '#b45309');
  g.addColorStop(1, '#451a03');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle internal bridge holo-grid reflection lines
  ctx.strokeStyle = 'rgba(254, 249, 195, 0.36)';
  ctx.lineWidth = 3;
  for (let y = 36; y < 220; y += 34) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  // Angled heavy titanium bridge window mullions (classic Jaeger conn-pod struts!)
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, 512, 24);
  ctx.fillRect(0, 232, 512, 24);
  for (const x of [126, 248, 370]) {
    ctx.fillRect(x, 0, 16, 256);
  }
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 24, 504, 208);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSubstationSignTexture(title: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = 176;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, 480, 176);

  // Industrial yellow-black hazard stripes top & bottom
  ctx.fillStyle = '#eab308';
  for (let x = -30; x < 510; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 18, 0);
    ctx.lineTo(x + 6, 22);
    ctx.lineTo(x - 12, 22);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, 154);
    ctx.lineTo(x + 18, 154);
    ctx.lineTo(x + 6, 176);
    ctx.lineTo(x - 12, 176);
    ctx.fill();
  }

  ctx.strokeStyle = '#ca8a04';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 28, 460, 120);

  ctx.fillStyle = '#facc15';
  ctx.font = '900 40px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 240, 74);

  ctx.fillStyle = '#e4e4e7';
  ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(sub, 240, 122);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHazardStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#18181b';
  for (let x = -64; x < 320; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 22, 0);
    ctx.lineTo(x - 10, 64);
    ctx.lineTo(x - 32, 64);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =============================================================================
// 2. B1 SECRET MECHA SILO ("川电 04 号老式变电站 · 地下秘密整备井")
// =============================================================================

export function buildMechaSiloMesh(): MechaSiloHandle {
  const root = new THREE.Group();
  root.name = 'SecretMechaSilo';
  const staticRaw = new THREE.Group();

  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTex.push(t);
    return t;
  };

  const signMainTex = trackTex(createSubstationSignTexture('川电 04 号变电站', '⚠ 高压重地 · 地下机甲整备井'));
  const signConsoleTex = trackTex(createSubstationSignTexture('出击控制台', '按 E 登机 · 全服实景升井'));
  const hazardTex = trackTex(createHazardStripeTexture());

  const matConcrete = trackMat(new THREE.MeshStandardMaterial({ color: '#585d63', roughness: 0.9 }));
  const matConcreteDark = trackMat(new THREE.MeshStandardMaterial({ color: '#2b3036', roughness: 0.92 }));
  const matPitVoid = trackMat(new THREE.MeshBasicMaterial({ color: '#070b12' }));
  const matSteel = trackMat(new THREE.MeshStandardMaterial({ color: '#39414a', roughness: 0.55, metalness: 0.68 }));
  const matSteelDark = trackMat(new THREE.MeshStandardMaterial({ color: '#1e242b', roughness: 0.5, metalness: 0.78 }));
  const matRust = trackMat(new THREE.MeshStandardMaterial({ color: '#593b2b', roughness: 0.72, metalness: 0.55 }));
  const matHazard = trackMat(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.72 }));
  const matSignMain = trackMat(new THREE.MeshStandardMaterial({ map: signMainTex, roughness: 0.68 }));
  const matSignConsole = trackMat(new THREE.MeshStandardMaterial({ map: signConsoleTex, roughness: 0.65 }));
  const matSubBlue = trackMat(new THREE.MeshStandardMaterial({ color: '#3b647d', roughness: 0.65, metalness: 0.35 }));
  const matInsulator = trackMat(new THREE.MeshStandardMaterial({ color: '#8f4a32', roughness: 0.5, metalness: 0.2 }));
  const matGlowCyan = trackMat(
    new THREE.MeshStandardMaterial({ color: '#7dd3fc', emissive: '#0ea5e9', emissiveIntensity: 1.8, roughness: 0.2 }),
  );
  const beaconLampMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#fca5a5', emissive: '#ef4444', emissiveIntensity: 1.4, roughness: 0.25 }),
  );

  const GY = SIDEWALK_Y;
  const { cx, cz, w, d } = DIORAMA_MECHA_SILO;
  const collarH = 2.05;
  const bayHalf = 5.4; // 10.8×10.8m central launch bay opening

  const addBox = (
    bw: number,
    bh: number,
    bd: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotY = 0,
    rotX = 0,
    target: THREE.Group = staticRaw,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    m.position.set(x, y, z);
    if (rotY) m.rotation.y = rotY;
    if (rotX) m.rotation.x = rotX;
    m.castShadow = true;
    m.receiveShadow = true;
    target.add(m);
    return m;
  };

  // --- A. Heavy Concrete Bunker Collar Framing the 10.8×10.8m Central Pit Opening ---
  const wallT = (w - bayHalf * 2) / 2; // 3.6m thick perimeter bunker deck
  addBox(w, collarH, wallT, cx, GY + collarH / 2, cz - bayHalf - wallT / 2, matConcrete);
  addBox(w, collarH, wallT, cx, GY + collarH / 2, cz + bayHalf + wallT / 2, matConcrete);
  addBox(wallT, collarH, bayHalf * 2, cx - bayHalf - wallT / 2, GY + collarH / 2, cz, matConcrete);
  addBox(wallT, collarH, bayHalf * 2, cx + bayHalf + wallT / 2, GY + collarH / 2, cz, matConcrete);

  // Hazard yellow-black collar rim surrounding the launch opening
  const rimY = GY + collarH + 0.08;
  addBox(bayHalf * 2 + 1.0, 0.16, 0.5, cx, rimY, cz - bayHalf - 0.25, matHazard);
  addBox(bayHalf * 2 + 1.0, 0.16, 0.5, cx, rimY, cz + bayHalf + 0.25, matHazard);
  addBox(0.5, 0.16, bayHalf * 2, cx - bayHalf - 0.25, rimY, cz, matHazard);
  addBox(0.5, 0.16, bayHalf * 2, cx + bayHalf + 0.25, rimY, cz, matHazard);

  // Deep pitch-dark optical well floor + illuminated blue hangar strip lights lining inner shaft walls
  const pitFloor = new THREE.Mesh(new THREE.PlaneGeometry(bayHalf * 2, bayHalf * 2), matPitVoid);
  pitFloor.rotation.x = -Math.PI / 2;
  pitFloor.position.set(cx, GY + 0.06, cz);
  staticRaw.add(pitFloor);
  for (const s of [-1, 1]) {
    addBox(bayHalf * 1.9, 0.14, 0.14, cx, GY + 1.25, cz + s * (bayHalf - 0.08), matGlowCyan);
    addBox(0.14, 0.14, bayHalf * 1.9, cx + s * (bayHalf - 0.08), GY + 1.25, cz, matGlowCyan);
  }

  // --- B. Disguised "Old Chengdu Power Substation" Props Around Perimeter ---
  // North-West high-voltage transformer box + ceramic insulator coils
  addBox(3.4, 2.2, 2.1, cx - 6.8, GY + collarH + 1.1, cz - 7.1, matSubBlue);
  for (let i = -1; i <= 1; i++) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.95, 8), matInsulator);
    ins.position.set(cx - 6.8 + i * 0.85, GY + collarH + 2.65, cz - 7.1);
    staticRaw.add(ins);
  }
  // North-East steel exhaust chimney stacks & steam vents
  for (const dx of [6.2, 7.6]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 3.1, 8), matSteelDark);
    pipe.position.set(cx + dx, GY + collarH + 1.55, cz - 7.1);
    pipe.castShadow = true;
    staticRaw.add(pipe);
  }
  // Perimeter industrial steel safety handrail + corner stanchions
  const railH = GY + collarH + 1.1;
  const rHalf = w / 2 - 0.35;
  addBox(w - 0.7, 0.1, 0.1, cx, railH, cz - rHalf, matSteelDark);
  addBox(w - 0.7, 0.1, 0.1, cx, railH, cz + rHalf, matSteelDark);
  addBox(0.1, 0.1, d - 0.7, cx - rHalf, railH, cz, matSteelDark);
  addBox(0.1, 0.1, d - 0.7, cx + rHalf, railH, cz, matSteelDark);
  for (let u = -8; u <= 8; u += 4) {
    addBox(0.12, 1.15, 0.12, cx + u, GY + collarH + 0.58, cz - rHalf, matSteel);
    addBox(0.12, 1.15, 0.12, cx + u, GY + collarH + 0.58, cz + rHalf, matSteel);
    addBox(0.12, 1.15, 0.12, cx - rHalf, GY + collarH + 0.58, cz + u, matSteel);
    addBox(0.12, 1.15, 0.12, cx + rHalf, GY + collarH + 0.58, cz + u, matSteel);
  }

  // Heavy substation marquee gate frame on South face + interactive Launch Console kiosk
  addBox(5.6, 1.9, 0.18, cx, GY + 1.9, cz + d / 2 + 0.12, matSignMain);
  addBox(2.4, 1.15, 0.9, cx, GY + 0.58, cz + d / 2 + 1.1, matConcreteDark);
  addBox(2.2, 0.9, 0.12, cx, GY + 1.55, cz + d / 2 + 1.45, matSignConsole, 0, -0.25);

  // Twin rotating industrial warning beacons on South corners of bunker collar
  const buildBeacon = (bx: number, bz: number): THREE.PointLight => {
    addBox(0.42, 0.9, 0.42, bx, GY + collarH + 0.45, bz, matSteelDark);
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.36, 8), beaconLampMat);
    dome.position.set(bx, GY + collarH + 1.05, bz);
    staticRaw.add(dome);
    const light = new THREE.PointLight('#ef4444', 1.8, 16, 1.6);
    light.position.set(bx, GY + collarH + 1.3, bz);
    root.add(light);
    return light;
  };
  const beaconLightL = buildBeacon(cx - 5.9, cz + 5.9);
  const beaconLightR = buildBeacon(cx + 5.9, cz + 5.9);

  // Hangar blue-cyan uplight illuminating the parked Crimson Opera Mecha beneath the grating!
  const pitLight = new THREE.PointLight('#38bdf8', 5.5, 18, 1.4);
  pitLight.position.set(cx, GY + 1.65, cz + 1.2);
  root.add(pitLight);

  // Heavy steel slide rails along North & South bay edges for the blast doors
  addBox(w - 1.0, 0.14, 0.36, cx, GY + collarH + 0.1, cz - bayHalf - 0.1, matRust);
  addBox(w - 1.0, 0.14, 0.36, cx, GY + collarH + 0.1, cz + bayHalf + 0.1, matRust);

  root.add(mergeGroupByMaterial(staticRaw));

  // --- C. Dynamic Dual Sliding Heavy Blast Doors with See-Through Steel Grating Bars ---
  const buildHatchLeaf = (side: -1 | 1): THREE.Group => {
    const grp = new THREE.Group();
    const leafW = bayHalf;
    const leafD = bayHalf * 2;
    const ox = side * (leafW / 2);
    // Solid armored frame borders
    addBox(leafW, 0.26, 0.72, ox, 0, -leafD / 2 + 0.36, matSteelDark, 0, 0, grp);
    addBox(leafW, 0.26, 0.72, ox, 0, leafD / 2 - 0.36, matSteelDark, 0, 0, grp);
    addBox(0.72, 0.26, leafD, side * (leafW - 0.36), 0, 0, matSteelDark, 0, 0, grp);
    addBox(0.52, 0.28, leafD, side * 0.26, 0, 0, matHazard, 0, 0, grp);
    // See-through heavy industrial grating ribs so pedestrians can peer down at the glowing red-face mecha!
    for (let gx = 1.05; gx < leafW - 0.6; gx += 0.92) {
      addBox(0.14, 0.18, leafD - 1.2, side * gx, 0, 0, matSteel, 0, 0, grp);
    }
    for (let gz = -leafD / 2 + 1.4; gz <= leafD / 2 - 1.4; gz += 1.6) {
      addBox(leafW - 0.8, 0.14, 0.14, ox, -0.02, gz, matSteel, 0, 0, grp);
    }
    grp.position.set(cx, GY + collarH + 0.08, cz);
    root.add(grp);
    return grp;
  };
  const hatchLeft = buildHatchLeaf(-1);
  const hatchRight = buildHatchLeaf(1);

  // Hydraulic elevator platform deck rising directly beneath the mecha's feet
  const elevatorDeck = new THREE.Mesh(new THREE.BoxGeometry(bayHalf * 1.88, 0.36, bayHalf * 1.88), matSteelDark);
  elevatorDeck.position.set(cx, GY + 0.12, cz);
  elevatorDeck.receiveShadow = true;
  elevatorDeck.visible = false;
  root.add(elevatorDeck);

  return {
    group: root,
    hatchLeft,
    hatchRight,
    elevatorDeck,
    beaconLightL,
    beaconLightR,
    pitLight,
    beaconLampMat,
    update(elapsed, { hatchOpen, elevatorY, alarmActive, nightFactor }) {
      const slide = Math.max(0, Math.min(1, hatchOpen)) * (bayHalf - 0.15);
      hatchLeft.position.x = cx - slide;
      hatchRight.position.x = cx + slide;

      if (elevatorY > GY + 0.08) {
        elevatorDeck.visible = true;
        elevatorDeck.position.y = Math.min(GY + collarH - 0.16, elevatorY - 0.18);
      } else {
        elevatorDeck.visible = false;
      }

      if (alarmActive) {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 12);
        beaconLampMat.emissiveIntensity = 1.2 + pulse * 3.8;
        beaconLightL.intensity = 2.0 + pulse * 10;
        beaconLightR.intensity = 2.0 + (1 - pulse) * 10;
        pitLight.color.set('#f97316');
        pitLight.intensity = 7 + pulse * 4;
      } else {
        beaconLampMat.emissiveIntensity = 0.45 + nightFactor * 0.9;
        beaconLightL.intensity = 0.5 + nightFactor * 1.6;
        beaconLightR.intensity = 0.5 + nightFactor * 1.6;
        pitLight.color.set('#38bdf8');
        pitLight.intensity = 4.2 + nightFactor * 3.2;
      }
    },
    dispose() {
      disposeThreeGroup(root, ownedMats, ownedTex);
    },
  };
}

// =============================================================================
// 3. 13-METER CRIMSON OPERA GIANT MECHA RIG (川剧红脸巨型机甲)
// =============================================================================

export function buildCrimsonOperaMechaRig(): CrimsonMechaRig {
  const root = new THREE.Group();
  root.name = 'CrimsonOperaMecha';

  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTex.push(t);
    return t;
  };

  const visorTex = trackTex(createJaegerVisorTexture());

  const matCrimson = trackMat(new THREE.MeshStandardMaterial({ color: '#991b1b', roughness: 0.36, metalness: 0.62 }));
  const matDarkArmor = trackMat(new THREE.MeshStandardMaterial({ color: '#1b2029', roughness: 0.42, metalness: 0.78 }));
  const matGold = trackMat(new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.32, metalness: 0.82 }));
  const matSteel = trackMat(new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.36, metalness: 0.82 }));
  const flagMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 1.4,
      roughness: 0.25,
      metalness: 0.5,
    }),
  );
  const eyeMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: visorTex,
      color: '#fef08a',
      emissive: '#f59e0b',
      emissiveIntensity: 2.2,
      roughness: 0.12,
      metalness: 0.35,
    }),
  );
  const coreMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#fde047', emissive: '#f97316', emissiveIntensity: 2.6, roughness: 0.15 }),
  );
  const thrusterMat = trackMat(
    new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  const fireOuterMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const fireInnerMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const addPart = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // --- Hips & Pelvis (y = 5.6m) ---
  const hipsPivot = new THREE.Group();
  hipsPivot.position.set(0, 5.6, 0);
  root.add(hipsPivot);

  addPart(new THREE.BoxGeometry(3.2, 1.15, 2.2), matDarkArmor, 0, 0, 0, hipsPivot);
  addPart(new THREE.BoxGeometry(1.1, 1.35, 2.45), matCrimson, 0, -0.1, 0.1, hipsPivot);
  addPart(new THREE.BoxGeometry(1.25, 0.35, 2.55), matGold, 0, 0.55, 0.05, hipsPivot);
  // Armored waist tasset plates
  for (const sx of [-1, 1]) {
    const tasset = addPart(new THREE.BoxGeometry(1.15, 1.75, 0.32), matCrimson, sx * 1.1, -0.75, 1.15, hipsPivot);
    tasset.rotation.x = -0.12;
    addPart(new THREE.BoxGeometry(1.25, 0.16, 0.38), matGold, sx * 1.1, -1.55, 1.24, hipsPivot);
  }

  // --- Articulated Giant Legs (5.6m tall from ground to hip) ---
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 1.28, 5.4, 0);
    // Thigh armor
    addPart(new THREE.BoxGeometry(1.35, 2.35, 1.55), matCrimson, 0, -1.15, 0, pivot);
    addPart(new THREE.BoxGeometry(1.45, 0.3, 1.65), matGold, 0, -0.25, 0, pivot);
    // Heavy sculpted knee shield
    addPart(new THREE.BoxGeometry(1.25, 1.05, 0.65), matGold, 0, -2.35, 0.85, pivot);
    addPart(new THREE.CylinderGeometry(0.55, 0.55, 1.45, 8), matSteel, 0, -2.4, 0, pivot).rotation.z = Math.PI / 2;
    // Broad armored shin & hydraulic calf piston
    addPart(new THREE.BoxGeometry(1.55, 2.45, 1.85), matDarkArmor, 0, -3.75, -0.05, pivot);
    addPart(new THREE.BoxGeometry(1.25, 2.15, 0.45), matCrimson, 0, -3.7, 0.92, pivot);
    addPart(new THREE.CylinderGeometry(0.24, 0.24, 2.0, 6), matSteel, 0, -3.7, -1.05, pivot);
    // Gigantic braced stomp boot (y = -5.4m touches ground!)
    addPart(new THREE.BoxGeometry(1.85, 0.72, 2.95), matDarkArmor, 0, -5.04, 0.42, pivot);
    addPart(new THREE.BoxGeometry(1.65, 0.36, 1.05), matGold, 0, -5.06, 1.62, pivot);
    root.add(pivot);
    return pivot;
  };
  const leftLegPivot = buildLeg(-1);
  const rightLegPivot = buildLeg(1);

  // --- Upper Torso Pivot (Independent aimYaw rotation for crisp aiming!) ---
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.65, 0);
  hipsPivot.add(torsoPivot);

  // Tapered armored waist & broad heroic crimson chest
  addPart(new THREE.CylinderGeometry(1.35, 1.15, 1.1, 8), matDarkArmor, 0, 0.5, 0, torsoPivot);
  addPart(new THREE.BoxGeometry(4.4, 3.1, 2.9), matCrimson, 0, 2.45, 0, torsoPivot);
  addPart(new THREE.BoxGeometry(3.8, 2.5, 0.5), matDarkArmor, 0, 2.55, 1.42, torsoPivot);
  // Gold breastplate framing + glowing golden furnace reactor core
  addPart(new THREE.BoxGeometry(4.65, 0.32, 3.05), matGold, 0, 3.92, 0, torsoPivot);
  addPart(new THREE.BoxGeometry(2.6, 0.28, 0.55), matGold, 0, 1.38, 1.48, torsoPivot);
  const coreRing = addPart(new THREE.TorusGeometry(0.76, 0.16, 8, 16), matGold, 0, 2.65, 1.65, torsoPivot);
  coreRing.castShadow = false;
  addPart(new THREE.SphereGeometry(0.62, 12, 10), coreMat, 0, 2.65, 1.56, torsoPivot);

  // Dual Back Thruster Pack + Glowing Dash Jet Cones
  addPart(new THREE.BoxGeometry(3.1, 2.6, 1.35), matDarkArmor, 0, 2.55, -1.95, torsoPivot);
  const buildThruster = (sx: -1 | 1): THREE.Mesh => {
    const noz = addPart(new THREE.CylinderGeometry(0.45, 0.62, 0.85, 8), matSteel, sx * 0.92, 1.55, -2.55, torsoPivot);
    noz.rotation.x = 0.35;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.52, 2.8, 8), thrusterMat);
    flame.position.set(sx * 0.92, 0.45, -3.15);
    flame.rotation.x = Math.PI + 0.35;
    flame.visible = false;
    torsoPivot.add(flame);
    return flame;
  };
  const thrusterFlameL = buildThruster(-1);
  const thrusterFlameR = buildThruster(1);

  // Pacific Rim Dual Heavy Dorsal Stabilizer Fins & Glowing Coolant Exhaust Vents
  for (const sx of [-1, 1] as const) {
    const fin = new THREE.Group();
    fin.position.set(sx * 1.45, 3.85, -1.75);
    fin.rotation.set(-0.28, sx * 0.12, -sx * 0.22);
    addPart(new THREE.BoxGeometry(0.42, 3.6, 1.35), matDarkArmor, 0, 1.5, 0, fin);
    addPart(new THREE.BoxGeometry(0.48, 2.8, 0.26), flagMat, 0, 1.5, -0.58, fin);
    addPart(new THREE.BoxGeometry(0.52, 0.28, 1.45), matGold, 0, 3.25, 0, fin);
    torsoPivot.add(fin);
  }

  // Dual Shoulder 6-Tube Missile Pods (visible in peripheral edges of first-person bridge window!)
  const leftPodRef = new THREE.Object3D();
  const rightPodRef = new THREE.Object3D();
  for (const sx of [-1, 1] as const) {
    const pod = new THREE.Group();
    pod.position.set(sx * 2.7, 4.25, 0.15);
    addPart(new THREE.BoxGeometry(1.38, 1.25, 2.15), matDarkArmor, 0, 0, 0, pod);
    addPart(new THREE.BoxGeometry(1.44, 0.24, 2.22), matGold, 0, 0.6, 0, pod);
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        addPart(
          new THREE.CylinderGeometry(0.14, 0.14, 0.25, 6),
          coreMat,
          (c - 1) * 0.36,
          (r - 0.5) * 0.42,
          1.08,
          pod,
        ).rotation.x = Math.PI / 2;
      }
    }
    const muzzle = sx === -1 ? leftPodRef : rightPodRef;
    muzzle.position.set(0, 0, 1.3);
    pod.add(muzzle);
    torsoPivot.add(pod);
  }

  // --- Pacific Rim Standard Jaeger Conn-Pod Head (Gipsy Danger / Striker Eureka Style!) ---
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 4.15, 0.22);
  torsoPivot.add(headPivot);

  // Heavy articulated neck pistons & armored collar
  addPart(new THREE.CylinderGeometry(0.74, 0.94, 0.72, 8), matDarkArmor, 0, 0.32, 0, headPivot);
  for (const sx of [-1, 1]) {
    addPart(new THREE.CylinderGeometry(0.14, 0.14, 0.85, 6), matSteel, sx * 0.68, 0.38, 0.24, headPivot);
  }

  // Sculpted rounded-dome + beveled titanium Jaeger cranium
  const dome = addPart(new THREE.SphereGeometry(1.06, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), matDarkArmor, 0, 1.52, -0.05, headPivot);
  dome.scale.set(1.02, 0.92, 1.08);
  addPart(new THREE.BoxGeometry(1.92, 1.05, 1.65), matDarkArmor, 0, 1.18, -0.08, headPivot);
  // Crimson-and-gold armored forehead brow plate & central ridge crest
  const brow = addPart(new THREE.BoxGeometry(1.96, 0.42, 0.62), matCrimson, 0, 1.88, 0.68, headPivot);
  brow.rotation.x = 0.22;
  addPart(new THREE.BoxGeometry(0.34, 0.48, 1.55), matGold, 0, 2.38, -0.02, headPivot);
  // Iconic Wide Curved Glowing Panoramic Jaeger Bridge Visor (the actual Conn-Pod window!)
  const visor = addPart(
    new THREE.CylinderGeometry(1.04, 1.02, 0.72, 16, 1, true, -Math.PI * 0.36, Math.PI * 0.72),
    eyeMat,
    0,
    1.46,
    0.04,
    headPivot,
  );
  visor.castShadow = false;
  // Angular armored jaw cheek guards & mechanical respirator chin grille
  for (const sx of [-1, 1]) {
    const cheek = addPart(new THREE.BoxGeometry(0.46, 0.86, 1.18), matCrimson, sx * 0.92, 1.12, 0.22, headPivot);
    cheek.rotation.y = -sx * 0.18;
    // Side ear sensor pods + twin swept-back tactical comms antennas
    addPart(new THREE.CylinderGeometry(0.34, 0.34, 0.36, 8), matSteel, sx * 1.12, 1.48, -0.05, headPivot).rotation.z = Math.PI / 2;
    const ant = addPart(new THREE.CylinderGeometry(0.04, 0.07, 1.75, 5), matSteel, sx * 1.08, 2.35, -0.52, headPivot);
    ant.rotation.x = -0.45;
  }
  addPart(new THREE.BoxGeometry(1.05, 0.56, 0.68), matSteel, 0, 0.84, 0.72, headPivot);
  addPart(new THREE.BoxGeometry(0.76, 0.16, 0.74), matGold, 0, 0.72, 0.74, headPivot);

  // First-person cockpit eye anchor directly inside the Jaeger Conn-Pod visor!
  const cockpitAnchor = new THREE.Object3D();
  cockpitAnchor.position.set(0, 1.52, 0.52);
  headPivot.add(cockpitAnchor);

  // Chest Nuclear Vortex Thermal Cannon Emitter (visible firing below the bridge window in 1st person too!)
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, 2.65, 1.85);
  torsoPivot.add(mouthAnchor);

  const fireBeamGroup = new THREE.Group();
  const outerGeo = new THREE.CylinderGeometry(2.4, 0.48, 1, 14, 1, true);
  outerGeo.translate(0, 0.5, 0);
  outerGeo.rotateX(Math.PI / 2);
  const fireOuterMesh = new THREE.Mesh(outerGeo, fireOuterMat);
  const innerGeo = new THREE.CylinderGeometry(1.15, 0.24, 1, 10, 1, true);
  innerGeo.translate(0, 0.5, 0);
  innerGeo.rotateX(Math.PI / 2);
  const fireInnerMesh = new THREE.Mesh(innerGeo, fireInnerMat);
  fireBeamGroup.add(fireOuterMesh, fireInnerMesh);
  fireBeamGroup.visible = false;
  mouthAnchor.add(fireBeamGroup);

  // --- Articulated Giant Armored Arms & Blazing Iron Fists ---
  const rightFistAnchor = new THREE.Object3D();
  const buildArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 2.85, 3.35, 0);
    // Broad layered crimson-gold shoulder pauldron
    addPart(new THREE.BoxGeometry(1.75, 1.65, 2.15), matCrimson, side * 0.25, 0.15, 0, pivot);
    addPart(new THREE.BoxGeometry(1.88, 0.26, 2.25), matGold, side * 0.28, 0.92, 0, pivot);
    // Upper arm
    addPart(new THREE.BoxGeometry(1.12, 1.85, 1.18), matDarkArmor, side * 0.22, -1.4, 0, pivot);
    // Heavy forearm gauntlet
    addPart(new THREE.BoxGeometry(1.42, 2.15, 1.52), matCrimson, side * 0.25, -3.2, 0.25, pivot);
    addPart(new THREE.BoxGeometry(1.5, 0.28, 1.6), matGold, side * 0.25, -2.35, 0.25, pivot);
    // Giant Iron Fist with Glowing Gold Knuckle Guard
    addPart(new THREE.BoxGeometry(1.45, 1.25, 1.55), matDarkArmor, side * 0.25, -4.55, 0.4, pivot);
    addPart(new THREE.BoxGeometry(1.52, 0.42, 0.45), matGold, side * 0.25, -4.65, 1.12, pivot);
    if (side === 1) {
      rightFistAnchor.position.set(side * 0.25, -4.6, 1.25);
      pivot.add(rightFistAnchor);
    }
    torsoPivot.add(pivot);
    return pivot;
  };
  const leftArmPivot = buildArm(-1);
  const rightArmPivot = buildArm(1);

  return {
    root,
    hipsPivot,
    torsoPivot,
    headPivot,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    thrusterFlameL,
    thrusterFlameR,
    fireBeamGroup,
    fireOuterMesh,
    fireInnerMesh,
    eyeMat,
    flagMat,
    coreMat,
    getCockpitWorldPos(out) {
      root.updateMatrixWorld(true);
      return cockpitAnchor.getWorldPosition(out);
    },
    getShoulderPodWorldPos(side, out) {
      root.updateMatrixWorld(true);
      return (side === -1 ? leftPodRef : rightPodRef).getWorldPosition(out);
    },
    getMouthWorldPos(out) {
      root.updateMatrixWorld(true);
      return mouthAnchor.getWorldPosition(out);
    },
    getRightFistWorldPos(out) {
      root.updateMatrixWorld(true);
      return rightFistAnchor.getWorldPosition(out);
    },
    dispose() {
      disposeThreeGroup(root, ownedMats, ownedTex);
    },
  };
}

// =============================================================================
// 4. SKY METEOR, MECH BIRD, STREET KAIJU & BOSS "玄铁炎龙" MESH FACTORY
// =============================================================================

export interface MechaEnemyRig {
  kind: MechaEnemyKind;
  root: THREE.Group;
  wingL?: THREE.Object3D;
  wingR?: THREE.Object3D;
  hitMats: THREE.MeshStandardMaterial[];
  baseEmissives: number[];
  hitRadius: number;
}

export class MechaEnemyFactory {
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  private readonly geoMeteor = this.trackGeo(new THREE.DodecahedronGeometry(2.1, 1));
  private readonly geoMeteorTail = this.trackGeo(new THREE.ConeGeometry(1.9, 6.8, 8));
  private readonly geoBirdBody = this.trackGeo(new THREE.ConeGeometry(1.15, 4.4, 6));
  private readonly geoBirdWing = this.trackGeo(new THREE.BoxGeometry(3.8, 0.24, 1.55));
  private readonly geoKaijuTorso = this.trackGeo(new THREE.BoxGeometry(3.6, 3.8, 3.2));
  private readonly geoKaijuHead = this.trackGeo(new THREE.BoxGeometry(2.2, 1.8, 2.4));
  private readonly geoKaijuLimb = this.trackGeo(new THREE.BoxGeometry(1.15, 3.2, 1.25));
  private readonly geoBossBody = this.trackGeo(new THREE.CylinderGeometry(1.9, 1.35, 11.5, 8));
  private readonly geoBossHead = this.trackGeo(new THREE.BoxGeometry(3.2, 2.4, 4.2));
  private readonly geoBossHorn = this.trackGeo(new THREE.ConeGeometry(0.42, 3.4, 5));
  private readonly geoBossWing = this.trackGeo(new THREE.BoxGeometry(9.6, 0.36, 4.2));
  private readonly geoCore = this.trackGeo(new THREE.SphereGeometry(0.95, 8, 8));

  constructor() {
    this.geoMeteorTail.rotateX(-Math.PI / 2);
    this.geoBirdBody.rotateX(Math.PI / 2);
    this.geoBossBody.rotateX(Math.PI / 2);
  }

  create(kind: MechaEnemyKind): MechaEnemyRig {
    const root = new THREE.Group();
    const hitMats: THREE.MeshStandardMaterial[] = [];
    const baseEmissives: number[] = [];

    const makeMat = (params: THREE.MeshStandardMaterialParameters, baseEmissiveHex = 0x000000) => {
      const m = new THREE.MeshStandardMaterial(params);
      this.mats.push(m);
      hitMats.push(m);
      baseEmissives.push(baseEmissiveHex);
      return m;
    };

    if (kind === 'meteor') {
      const rockMat = makeMat({ color: '#3b241e', emissive: '#ea580c', emissiveIntensity: 0.9, roughness: 0.85 }, 0xea580c);
      const tailMat = makeMat(
        { color: '#fb923c', emissive: '#f97316', emissiveIntensity: 1.8, transparent: true, opacity: 0.72 },
        0xf97316,
      );
      const rock = new THREE.Mesh(this.geoMeteor, rockMat);
      rock.castShadow = true;
      const tail = new THREE.Mesh(this.geoMeteorTail, tailMat);
      tail.position.set(0, 2.8, 0);
      tail.rotation.x = Math.PI / 2;
      root.add(rock, tail);
      return { kind, root, hitMats, baseEmissives, hitRadius: 3.1 };
    }

    if (kind === 'bird') {
      const hullMat = makeMat({ color: '#1f2937', roughness: 0.4, metalness: 0.78 });
      const glowMat = makeMat({ color: '#f43f5e', emissive: '#f43f5e', emissiveIntensity: 2.4 }, 0xf43f5e);
      const body = new THREE.Mesh(this.geoBirdBody, hullMat);
      body.castShadow = true;
      const visor = new THREE.Mesh(this.geoCore, glowMat);
      visor.scale.set(0.75, 0.45, 0.8);
      visor.position.set(0, 0.25, 1.25);

      const wingL = new THREE.Group();
      wingL.position.set(-1.1, 0.1, 0);
      const wlMesh = new THREE.Mesh(this.geoBirdWing, hullMat);
      wlMesh.position.x = -1.9;
      wingL.add(wlMesh);

      const wingR = new THREE.Group();
      wingR.position.set(1.1, 0.1, 0);
      const wrMesh = new THREE.Mesh(this.geoBirdWing, hullMat);
      wrMesh.position.x = 1.9;
      wingR.add(wrMesh);

      root.add(body, visor, wingL, wingR);
      return { kind, root, wingL, wingR, hitMats, baseEmissives, hitRadius: 3.4 };
    }

    if (kind === 'kaiju') {
      const ironMat = makeMat({ color: '#27272a', roughness: 0.48, metalness: 0.72 });
      const moltenMat = makeMat({ color: '#fb923c', emissive: '#ef4444', emissiveIntensity: 2.2 }, 0xef4444);
      const torso = new THREE.Mesh(this.geoKaijuTorso, ironMat);
      torso.position.y = 4.5;
      torso.castShadow = true;
      const core = new THREE.Mesh(this.geoCore, moltenMat);
      core.position.set(0, 4.6, 1.5);
      const head = new THREE.Mesh(this.geoKaijuHead, ironMat);
      head.position.set(0, 7.1, 0.7);
      const eye = new THREE.Mesh(this.geoCore, moltenMat);
      eye.scale.set(0.9, 0.32, 0.4);
      eye.position.set(0, 7.25, 1.85);
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(this.geoKaijuLimb, ironMat);
        leg.position.set(sx * 1.4, 1.6, 0);
        leg.castShadow = true;
        const arm = new THREE.Mesh(this.geoKaijuLimb, ironMat);
        arm.position.set(sx * 2.45, 4.4, 0.65);
        arm.rotation.x = -0.65;
        root.add(leg, arm);
      }
      root.add(torso, core, head, eye);
      return { kind, root, hitMats, baseEmissives, hitRadius: 4.5 };
    }

    // BOSS: 20m Wingspan "玄铁炎龙" (Obsidian Iron Flame Dragon!)
    const dragonIron = makeMat({ color: '#18181b', roughness: 0.35, metalness: 0.85 });
    const dragonFlame = makeMat({ color: '#f97316', emissive: '#ef4444', emissiveIntensity: 2.8 }, 0xef4444);
    const body = new THREE.Mesh(this.geoBossBody, dragonIron);
    body.castShadow = true;
    const head = new THREE.Mesh(this.geoBossHead, dragonIron);
    head.position.set(0, 0.6, 6.8);
    const jawGlow = new THREE.Mesh(this.geoCore, dragonFlame);
    jawGlow.scale.set(1.4, 0.7, 1.6);
    jawGlow.position.set(0, 0.1, 8.2);
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(this.geoBossHorn, dragonFlame);
      horn.position.set(sx * 1.25, 2.5, 5.4);
      horn.rotation.set(-0.55, 0, -sx * 0.32);
      root.add(horn);
    }
    for (let s = -4; s <= 4; s += 2) {
      const spine = new THREE.Mesh(this.geoCore, dragonFlame);
      spine.scale.set(0.45, 0.9, 0.65);
      spine.position.set(0, 2.1, s);
      root.add(spine);
    }

    const wingL = new THREE.Group();
    wingL.position.set(-1.8, 0.8, 1.2);
    const bwl = new THREE.Mesh(this.geoBossWing, dragonIron);
    bwl.position.x = -4.8;
    const bwlEdge = new THREE.Mesh(this.geoBossWing, dragonFlame);
    bwlEdge.scale.set(0.95, 0.5, 0.22);
    bwlEdge.position.set(-4.8, 0.05, 1.8);
    wingL.add(bwl, bwlEdge);

    const wingR = new THREE.Group();
    wingR.position.set(1.8, 0.8, 1.2);
    const bwr = new THREE.Mesh(this.geoBossWing, dragonIron);
    bwr.position.x = 4.8;
    const bwrEdge = new THREE.Mesh(this.geoBossWing, dragonFlame);
    bwrEdge.scale.set(0.95, 0.5, 0.22);
    bwrEdge.position.set(4.8, 0.05, 1.8);
    wingR.add(bwr, bwrEdge);

    root.add(body, head, jawGlow, wingL, wingR);
    return { kind, root, wingL, wingR, hitMats, baseEmissives, hitRadius: 7.4 };
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

// =============================================================================
// 5. PROCEDURAL GIANT MECHA & SICHUAN OPERA GONG AUDIO
// =============================================================================

export class MechaSoundFx {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  private tone(f0: number, f1: number, dur: number, type: OscillatorType, gainPeak: number, delay = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  private noise(dur: number, hz: number, gainPeak: number, delay = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(hz, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
  }

  /** 6.5s Heavy Mechanical-Punk Hydraulic Launch Symphony (hatch grind + steam vent + rhythmic piston clanks + Jaeger turbine spool)! */
  playLaunchSequence(): void {
    // Blast-door heavy pneumatic release clang + sustained pressurized steam vent
    this.tone(140, 48, 0.45, 'square', 0.22, 0.02);
    this.noise(1.5, 950, 0.22, 0.08);
    this.tone(62, 54, 1.2, 'sawtooth', 0.14, 0.1);
    // Deep Jaeger nuclear turbine spooling up across the 5s hydraulic climb
    this.tone(42, 128, 4.6, 'sawtooth', 0.12, 1.2);
    this.tone(36, 86, 4.8, 'sine', 0.22, 1.2);
    // 7 rhythmic mechanical-punk hydraulic ratchet clanks + steam bursts during slow ascent!
    for (let i = 0; i < 7; i++) {
      const t = 1.45 + i * 0.62;
      this.tone(185 + i * 14, 58, 0.16, 'triangle', 0.18, t);
      this.noise(0.18, 1200 + i * 90, 0.13, t + 0.03);
    }
    // Top-deck heavy lock-in slam at 5.8s
    this.tone(110, 32, 0.42, 'sine', 0.28, 5.75);
    this.noise(0.28, 420, 0.24, 5.75);
  }

  playStomp(): void {
    this.tone(92, 30, 0.28, 'sine', 0.24);
    this.noise(0.16, 260, 0.18);
  }

  playMissile(): void {
    this.tone(540, 210, 0.14, 'sawtooth', 0.11);
    this.noise(0.1, 2200, 0.12);
  }

  playIronFist(): void {
    this.tone(180, 36, 0.34, 'sawtooth', 0.28);
    this.tone(840, 240, 0.22, 'triangle', 0.18);
    this.noise(0.28, 650, 0.26);
  }

  playOperaFireBreath(): void {
    // Sharp Sichuan Opera gong + roaring flame jet!
    this.tone(520, 490, 0.7, 'triangle', 0.24);
    this.tone(780, 720, 0.55, 'sawtooth', 0.12);
    this.noise(2.6, 520, 0.22, 0.05);
    this.tone(110, 74, 2.5, 'sawtooth', 0.14, 0.05);
  }

  playExplosion(big = false): void {
    this.tone(big ? 115 : 165, 28, big ? 0.52 : 0.26, 'sine', big ? 0.34 : 0.22);
    this.noise(big ? 0.55 : 0.24, big ? 380 : 720, big ? 0.3 : 0.18);
  }

  playTease(kind: 'glow' | 'steam' | 'siren'): void {
    if (kind === 'glow') {
      this.tone(440, 420, 0.65, 'triangle', 0.16);
    } else if (kind === 'steam') {
      this.noise(0.95, 1100, 0.18);
    } else {
      this.tone(460, 760, 0.45, 'sawtooth', 0.13);
      this.tone(760, 460, 0.45, 'sawtooth', 0.13, 0.48);
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
