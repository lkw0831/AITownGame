import * as THREE from 'three';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  type DioramaWeather,
  mergeGroupByMaterial,
} from './dioramaPalette';
import { ROAD_CENTERS, SIDEWALK_Y } from './dioramaInfrastructure';
import { BUS_STOP_ANCHORS } from './dioramaStreetFurniture';

export interface StreetLife300mHandle {
  group: THREE.Group;
  update: (elapsed: number, dt: number) => void;
  applyAtmosphere: (preset: DioramaLightingPreset, weather: DioramaWeather) => void;
  dispose: () => void;
}

const GY = SIDEWALK_Y;
const SIGNAL_HALF_CYCLE = 15.0; // 15s per axis: 12s green + 3s yellow
const SIGNAL_GREEN_LEN = 12.0;

type AxisLightState = 'green' | 'yellow' | 'red';

function getSignalStates(elapsed: number): { ns: AxisLightState; ew: AxisLightState } {
  const t = elapsed % (SIGNAL_HALF_CYCLE * 2);
  if (t < SIGNAL_GREEN_LEN) return { ns: 'green', ew: 'red' };
  if (t < SIGNAL_HALF_CYCLE) return { ns: 'yellow', ew: 'red' };
  if (t < SIGNAL_HALF_CYCLE + SIGNAL_GREEN_LEN) return { ns: 'red', ew: 'green' };
  return { ns: 'red', ew: 'yellow' };
}

interface MovingVehicle {
  group: THREE.Group;
  axis: 'x' | 'z';
  dir: 1 | -1;
  roadCenter: number;
  laneOffset: number;
  maxSpeed: number;
  curSpeed: number;
  length: number;
  isBus: boolean;
  pos: number;
  busDwellTimer: number;
  busCooldown: number;
}

interface WalkingCitizen {
  group: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  umbrella: THREE.Object3D;
  waypoints: Array<[number, number]>;
  segIdx: number;
  t: number;
  speed: number;
  phase: number;
  baseY: number;
}

export function buildVehiclesAndPeople(
  textures: DioramaTextureSet,
  puddleSpots: Array<{ x: number; z: number; rx: number; rz: number }>,
  courtLampPositions: Array<[number, number, number]>,
): StreetLife300mHandle {
  const root = new THREE.Group();
  root.name = 'StreetLife300m';
  const staticBatch = new THREE.Group();

  const ownedMaterials: THREE.Material[] = [];
  const ownedGeoms: THREE.BufferGeometry[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeoms.push(g);
    return g;
  };

  // ── Shared materials ──
  const metalDark = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.metalDark, roughness: 0.45, metalness: 0.55 }));
  const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1f2329', roughness: 0.88, metalness: 0.08 }));
  const alloyMat = trackMat(new THREE.MeshStandardMaterial({ color: '#cfd6de', roughness: 0.28, metalness: 0.82 }));
  const carGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#1e3852',
      roughness: 0.04,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.5,
    }),
  );
  const plateBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2c68b8', roughness: 0.4 }));
  const plateGreenMat = trackMat(new THREE.MeshStandardMaterial({ color: '#45b874', roughness: 0.4 }));
  const wireMat = trackMat(new THREE.MeshBasicMaterial({ color: '#272c35' }));
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.foliageTrunk, roughness: 0.9, flatShading: true }));
  const pitMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5b544c', roughness: 0.92 }));
  const contactMat = trackMat(new THREE.MeshBasicMaterial({ map: textures.contactShadow, transparent: true, opacity: 0.46, depthWrite: false }));
  const lampBulbMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fff5dc', emissive: '#ffbe61', emissiveIntensity: 0.0, roughness: 0.25 }));
  const lampPoolMat = trackMat(new THREE.MeshBasicMaterial({ map: textures.lampPool, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false }));
  const headLightMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fff8e3', emissive: '#ffe6ab', emissiveIntensity: 0.15, roughness: 0.18 }));
  const tailLightMat = trackMat(new THREE.MeshStandardMaterial({ color: '#d93226', emissive: '#ff3624', emissiveIntensity: 0.2, roughness: 0.25 }));
  const busLedMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffcf66', emissive: '#ffb838', emissiveIntensity: 0.85, roughness: 0.3 }));

  // =========================================================================
  // 1. MULTI-PART SCULPTED PURE-CODE VEHICLES (5 Distinct Types — ZERO 2-Box Cars!)
  // =========================================================================
  const addWheelAssembly = (parent: THREE.Group, x: number, y: number, z: number, r = 0.34, w = 0.24) => {
    const tireGeo = new THREE.CylinderGeometry(r, r, w, 14);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(x, y, z);
    tire.castShadow = true;
    parent.add(tire);

    const rimGeo = new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.02, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, alloyMat);
    rim.position.set(x, y, z);
    parent.add(rim);

    // Center hubcap boss
    const hubGeo = new THREE.CylinderGeometry(r * 0.22, r * 0.22, w + 0.04, 8);
    hubGeo.rotateZ(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, metalDark);
    hub.position.set(x, y, z);
    parent.add(hub);
  };

  /** Sculpted Aerodynamic City Sedan (ExtrudeGeometry bevelled body + recessed cabin + mirrors + alloy rims) */
  const buildDetailedSedan = (paintHex: string, isEV = false): THREE.Group => {
    const g = new THREE.Group();
    const paintMat = trackMat(new THREE.MeshStandardMaterial({ color: paintHex, roughness: 0.32, metalness: 0.32 }));

    // Sculpted side profile (X along car length [-2.15..+2.15], Y up; rotated so +Z is forward!)
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-2.1, 0.32);
    bodyShape.lineTo(2.15, 0.32);
    bodyShape.lineTo(2.2, 0.56);
    bodyShape.quadraticCurveTo(2.14, 0.86, 1.85, 0.90);
    bodyShape.lineTo(1.02, 0.96); // hood line
    bodyShape.lineTo(0.42, 1.44); // sloped windshield!
    bodyShape.lineTo(-0.78, 1.44); // sleek roofline
    bodyShape.lineTo(-1.46, 1.00); // fastback rear glass
    bodyShape.lineTo(-2.06, 0.92); // trunk lip
    bodyShape.quadraticCurveTo(-2.18, 0.84, -2.14, 0.52);
    bodyShape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 1.66,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.07,
      bevelSegments: 2,
    });
    bodyGeo.translate(0, 0, -0.83);
    bodyGeo.rotateY(-Math.PI / 2); // now +Z is front!
    const bodyMesh = new THREE.Mesh(bodyGeo, paintMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    g.add(bodyMesh);

    // Sculpted tinted greenhouse cabin glass slightly inset/proud cleanly
    const glassShape = new THREE.Shape();
    glassShape.moveTo(0.92, 0.96);
    glassShape.lineTo(0.40, 1.38);
    glassShape.lineTo(-0.74, 1.38);
    glassShape.lineTo(-1.36, 0.98);
    glassShape.closePath();
    const glassGeo = new THREE.ExtrudeGeometry(glassShape, { depth: 1.72, bevelEnabled: false });
    glassGeo.translate(0, 0, -0.86);
    glassGeo.rotateY(-Math.PI / 2);
    const glassMesh = new THREE.Mesh(glassGeo, carGlassMat);
    g.add(glassMesh);

    // Lower front/rear bumpers & black radiator grille
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.24, 0.18), metalDark);
    frontBumper.position.set(0, 0.40, 2.20);
    g.add(frontBumper);
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.22, 0.08), metalDark);
    grille.position.set(0, 0.66, 2.23);
    g.add(grille);
    const grilleBar = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.04, 0.09), alloyMat);
    grilleBar.position.set(0, 0.68, 2.24);
    g.add(grilleBar);
    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.24, 0.16), metalDark);
    rearBumper.position.set(0, 0.40, -2.14);
    g.add(rearBumper);

    // Side wing mirrors!
    for (const sx of [-0.98, 0.98]) {
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.14), paintMat);
      mirror.position.set(sx, 1.02, 0.52);
      mirror.castShadow = true;
      g.add(mirror);
    }

    // LED Headlights, full-width ruby taillight bar & license plates
    for (const lx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.08), headLightMat);
      hl.position.set(lx, 0.72, 2.21);
      g.add(hl);
    }
    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.11, 0.08), tailLightMat);
    tailBar.position.set(0, 0.76, -2.18);
    g.add(tailBar);
    const plateMat = isEV ? plateGreenMat : plateBlueMat;
    const pF = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.04), plateMat);
    pF.position.set(0, 0.46, 2.29);
    const pR = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.04), plateMat);
    pR.position.set(0, 0.56, -2.22);
    g.add(pF, pR);

    // 4 alloy wheels with black tires
    for (const [wx, wz] of [[-0.92, 1.32], [0.92, 1.32], [-0.92, -1.32], [0.92, -1.32]]) {
      addWheelAssembly(g, wx, 0.34, wz, 0.34, 0.24);
    }

    const sh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.1), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    g.add(sh);
    return mergeGroupByMaterial(g);
  };

  /** Sculpted Modern Urban SUV (Taller bevelled body + roof luggage rails + larger wheels) */
  const buildDetailedSUV = (paintHex: string): THREE.Group => {
    const g = new THREE.Group();
    const paintMat = trackMat(new THREE.MeshStandardMaterial({ color: paintHex, roughness: 0.34, metalness: 0.28 }));

    const suvShape = new THREE.Shape();
    suvShape.moveTo(-2.2, 0.38);
    suvShape.lineTo(2.25, 0.38);
    suvShape.lineTo(2.3, 0.96);
    suvShape.quadraticCurveTo(2.22, 1.12, 1.98, 1.14);
    suvShape.lineTo(1.05, 1.18);
    suvShape.lineTo(0.55, 1.72);
    suvShape.lineTo(-1.72, 1.72);
    suvShape.lineTo(-2.14, 1.12);
    suvShape.lineTo(-2.22, 0.56);
    suvShape.closePath();

    const geo = new THREE.ExtrudeGeometry(suvShape, {
      depth: 1.76,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -0.88);
    geo.rotateY(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, paintMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);

    const glassShape = new THREE.Shape();
    glassShape.moveTo(0.95, 1.18);
    glassShape.lineTo(0.52, 1.64);
    glassShape.lineTo(-1.62, 1.64);
    glassShape.lineTo(-1.98, 1.18);
    glassShape.closePath();
    const gGeo = new THREE.ExtrudeGeometry(glassShape, { depth: 1.82, bevelEnabled: false });
    gGeo.translate(0, 0, -0.91);
    gGeo.rotateY(-Math.PI / 2);
    g.add(new THREE.Mesh(gGeo, carGlassMat));

    // Silver rooftop luggage rails + lower dark cladding
    for (const rx of [-0.66, 0.66]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 2.05), alloyMat);
      rail.position.set(rx, 1.84, -0.58);
      g.add(rail);
    }
    const clad = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.24, 4.55), metalDark);
    clad.position.set(0, 0.44, 0.02);
    g.add(clad);

    for (const sx of [-1.04, 1.04]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.16), paintMat);
      m.position.set(sx, 1.24, 0.58);
      g.add(m);
    }
    for (const lx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.08), headLightMat);
      hl.position.set(lx, 0.92, 2.34);
      g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.08), tailLightMat);
      tl.position.set(lx, 0.98, -2.25);
      g.add(tl);
    }
    for (const [wx, wz] of [[-0.98, 1.42], [0.98, 1.42], [-0.98, -1.42], [0.98, -1.42]]) {
      addWheelAssembly(g, wx, 0.40, wz, 0.40, 0.28);
    }
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 5.4), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    g.add(sh);
    return mergeGroupByMaterial(g);
  };

  /** Modern Chengdu Electric Transit Bus (9.2m rounded body + panoramic glass + LED route sign + rooftop AC pod!) */
  const buildDetailedEVBus = (): THREE.Group => {
    const g = new THREE.Group();
    const whitePaint = trackMat(new THREE.MeshStandardMaterial({ color: '#eef2f5', roughness: 0.35, metalness: 0.15 }));
    const mintAccent = trackMat(new THREE.MeshStandardMaterial({ color: '#45a37e', roughness: 0.38, metalness: 0.18 }));

    // Rounded bus body
    const busShape = new THREE.Shape();
    busShape.moveTo(-4.4, 0.48);
    busShape.lineTo(4.4, 0.48);
    busShape.quadraticCurveTo(4.62, 0.65, 4.58, 2.55);
    busShape.quadraticCurveTo(4.52, 2.95, 4.1, 2.98);
    busShape.lineTo(-4.2, 2.98);
    busShape.quadraticCurveTo(-4.52, 2.95, -4.54, 2.55);
    busShape.lineTo(-4.54, 0.62);
    busShape.closePath();

    const bGeo = new THREE.ExtrudeGeometry(busShape, { depth: 2.34, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.08, bevelSegments: 2 });
    bGeo.translate(0, 0, -1.17);
    bGeo.rotateY(-Math.PI / 2);
    const body = new THREE.Mesh(bGeo, whitePaint);
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    // Mint-green Chengdu lower transit livery stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.54, 0.72, 9.15), mintAccent);
    stripe.position.set(0, 0.92, 0);
    g.add(stripe);

    // Panoramic side & front tinted windows
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(2.55, 1.15, 7.6), carGlassMat);
    sideGlass.position.set(0, 2.02, -0.15);
    g.add(sideGlass);
    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(2.22, 1.38, 0.12), carGlassMat);
    frontGlass.position.set(0, 1.98, 4.62);
    g.add(frontGlass);

    // Glowing amber LED route display board above windshield!
    const led = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.26, 0.08), busLedMat);
    led.position.set(0, 2.74, 4.63);
    g.add(led);

    // Rooftop white EV battery & AC pod
    const pod = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.38, 5.2), whitePaint);
    pod.position.set(0, 3.22, -0.4);
    pod.castShadow = true;
    g.add(pod);

    for (const lx of [-0.9, 0.9]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.2, 0.08), headLightMat);
      hl.position.set(lx, 0.88, 4.66);
      g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.56, 0.08), tailLightMat);
      tl.position.set(lx, 1.18, -4.60);
      g.add(tl);
    }
    for (const [wx, wz] of [[-1.22, 2.75], [1.22, 2.75], [-1.22, -2.65], [1.22, -2.65]]) {
      addWheelAssembly(g, wx, 0.48, wz, 0.48, 0.32);
    }
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 10.2), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    g.add(sh);
    return mergeGroupByMaterial(g);
  };

  /** Wet-Market Electric Produce Trike with colorful veggie crates! */
  const buildProduceTrike = (x: number, z: number, rotY: number) => {
    const g = new THREE.Group();
    const cabMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3973a8', roughness: 0.45 }));
    const cargo = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.58, 1.75), cabMat);
    cargo.position.set(0, 0.64, -0.45);
    cargo.castShadow = true;
    g.add(cargo);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.38, 0.92), cabMat);
    cab.position.set(0, 1.04, 0.86);
    cab.castShadow = true;
    g.add(cab);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.62, 0.1), carGlassMat);
    wind.position.set(0, 1.34, 1.33);
    g.add(wind);
    // Colorful veggie crates in back
    const cColors = ['#5cb85c', '#e67e22', '#d9534f'];
    for (let i = 0; i < 3; i++) {
      const cm = trackMat(new THREE.MeshStandardMaterial({ color: cColors[i], roughness: 0.8 }));
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.36, 0.62), cm);
      box.position.set((i - 1) * 0.38, 1.06, -0.42 + (i % 2) * 0.25);
      box.castShadow = true;
      g.add(box);
    }
    addWheelAssembly(g, 0, 0.28, 1.25, 0.28, 0.18);
    addWheelAssembly(g, -0.68, 0.28, -0.68, 0.28, 0.18);
    addWheelAssembly(g, 0.68, 0.28, -0.68, 0.28, 0.18);
    const merged = mergeGroupByMaterial(g);
    merged.position.set(x, GY, z);
    merged.rotation.y = rotY;
    root.add(merged);
  };

  /** Refined Shared Bicycle */
  const bikeTeal = trackMat(new THREE.MeshStandardMaterial({ color: '#429aa6', roughness: 0.42, metalness: 0.3 }));
  const bikeGold = trackMat(new THREE.MeshStandardMaterial({ color: '#e0ad38', roughness: 0.42, metalness: 0.3 }));
  const addDetailedBike = (x: number, z: number, rotY: number, frameMat: THREE.Material) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;
    const wGeo = new THREE.TorusGeometry(0.32, 0.04, 6, 14);
    for (const wx of [-0.54, 0.54]) {
      const w = new THREE.Mesh(wGeo, tireMat);
      w.position.set(wx, 0.34, 0);
      w.castShadow = true;
      g.add(w);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 8), alloyMat);
      hub.rotation.x = Math.PI / 2;
      hub.position.set(wx, 0.34, 0);
      g.add(hub);
    }
    const topTube = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.055, 0.055), frameMat);
    topTube.position.set(0, 0.58, 0);
    topTube.rotation.z = 0.22;
    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.68, 0.055), frameMat);
    fork.position.set(0.45, 0.62, 0);
    fork.rotation.z = 0.22;
    const basket = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.32), metalDark);
    basket.position.set(0.62, 0.82, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.52), metalDark);
    bar.position.set(0.36, 0.96, 0);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.14), metalDark);
    seat.position.set(-0.24, 0.86, 0);
    g.add(topTube, fork, basket, bar, seat);
    staticBatch.add(g);
  };

  // Spawn 15 diverse detailed vehicles cruising in ordered traffic along the 2x2 Main Avenue Grid!
  const mkVeh = (
    group: THREE.Group,
    axis: 'x' | 'z',
    dir: 1 | -1,
    roadCenter: number,
    laneOffset: number,
    maxSpeed: number,
    pos: number,
    isBus = false,
  ): MovingVehicle => ({
    group,
    axis,
    dir,
    roadCenter,
    laneOffset,
    maxSpeed,
    curSpeed: maxSpeed,
    length: isBus ? 9.4 : 4.5,
    isBus,
    pos,
    busDwellTimer: 0,
    busCooldown: 0,
  });

  const movingVehicles: MovingVehicle[] = [
    // East–West North Avenue (z = -52)
    mkVeh(buildDetailedSedan('#d45d48', false), 'x', 1, -52, 2.8, 10.5, -125),
    mkVeh(buildDetailedSUV('#527c9c'), 'x', 1, -52, 2.8, 9.6, 18),
    mkVeh(buildDetailedEVBus(), 'x', -1, -52, -2.8, 8.2, 95, true),
    mkVeh(buildDetailedSedan('#e8e4dc', true), 'x', -1, -52, -2.8, 10.8, -32),
    // East–West South Avenue (z = +52)
    mkVeh(buildDetailedSUV('#6d8770'), 'x', 1, 52, 2.8, 9.4, -85),
    mkVeh(buildDetailedEVBus(), 'x', 1, 52, 2.8, 8.0, 35, true),
    mkVeh(buildDetailedSedan('#dfa845', false), 'x', -1, 52, -2.8, 10.6, 110),
    mkVeh(buildDetailedSedan('#425166', true), 'x', -1, 52, -2.8, 10.0, -45),
    // North–South West Avenue (x = -52)
    mkVeh(buildDetailedEVBus(), 'z', 1, -52, -2.8, 8.0, -115, true),
    mkVeh(buildDetailedSedan('#ebe5da', false), 'z', 1, -52, -2.8, 10.2, 20),
    mkVeh(buildDetailedSUV('#c97059'), 'z', -1, -52, 2.8, 9.6, 82),
    // North–South East Avenue (x = +52)
    mkVeh(buildDetailedSUV('#3f4c5e'), 'z', 1, 52, -2.8, 9.5, -90),
    mkVeh(buildDetailedSedan('#d98448', false), 'z', 1, 52, -2.8, 10.4, 45),
    mkVeh(buildDetailedEVBus(), 'z', -1, 52, 2.8, 8.0, 60, true),
    mkVeh(buildDetailedSedan('#7da38a', true), 'z', -1, 52, 2.8, 10.2, -35),
  ];
  for (const mv of movingVehicles) {
    mv.group.rotation.y = mv.axis === 'x' ? (mv.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : mv.dir > 0 ? 0 : Math.PI;
    root.add(mv.group);
  }

  // =========================================================================
  // 1B. 4 MAJOR INTERSECTION TRAFFIC LIGHTS (16 L-Arm Gantries + Vehicle & Pedestrian Signals!)
  // =========================================================================
  const makeLensMat = (offHex: string, onHex: string) =>
    trackMat(new THREE.MeshStandardMaterial({ color: offHex, emissive: onHex, emissiveIntensity: 0.0, roughness: 0.22 }));

  const matNsRed = makeLensMat('#4d1614', '#ff2e24');
  const matNsYel = makeLensMat('#4f3c10', '#ffc426');
  const matNsGrn = makeLensMat('#104726', '#24e66e');
  const matEwRed = makeLensMat('#4d1614', '#ff2e24');
  const matEwYel = makeLensMat('#4f3c10', '#ffc426');
  const matEwGrn = makeLensMat('#104726', '#24e66e');

  const tlNsRedRaw = new THREE.Group();
  const tlNsYelRaw = new THREE.Group();
  const tlNsGrnRaw = new THREE.Group();
  const tlEwRedRaw = new THREE.Group();
  const tlEwYelRaw = new THREE.Group();
  const tlEwGrnRaw = new THREE.Group();

  const addTrafficGantry = (
    px: number,
    pz: number,
    armDirX: number,
    armDirZ: number,
    controlsAxis: 'ns' | 'ew',
  ) => {
    // Tall steel corner post + cantilevered horizontal arm over incoming traffic lanes
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.8, 8), metalDark);
    post.position.set(px, GY + 2.9, pz);
    post.castShadow = true;
    staticBatch.add(post);

    const armLen = 4.6;
    const armX = px + armDirX * (armLen / 2);
    const armZ = pz + armDirZ * (armLen / 2);
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(armDirX !== 0 ? armLen : 0.14, 0.14, armDirZ !== 0 ? armLen : 0.14),
      metalDark,
    );
    arm.position.set(armX, GY + 5.65, armZ);
    arm.castShadow = true;
    staticBatch.add(arm);

    // Overhead Vehicle 3-lens Signal Housing facing incoming direction
    const hx = px + armDirX * 3.4;
    const hz = pz + armDirZ * 3.4;
    const isNs = controlsAxis === 'ns';
    const housing = new THREE.Mesh(
      new THREE.BoxGeometry(isNs ? 1.55 : 0.34, 0.56, isNs ? 0.34 : 1.55),
      metalDark,
    );
    housing.position.set(hx, GY + 5.45, hz);
    housing.castShadow = true;
    staticBatch.add(housing);

    const addLens = (targetGroup: THREE.Group, mat: THREE.Material, lx: number, ly: number, lz: number, r = 0.14) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), mat);
      m.position.set(lx, ly, lz);
      targetGroup.add(m);
    };
    const [rG, yG, gG] = isNs ? [tlNsRedRaw, tlNsYelRaw, tlNsGrnRaw] : [tlEwRedRaw, tlEwYelRaw, tlEwGrnRaw];
    const [rM, yM, gM] = isNs ? [matNsRed, matNsYel, matNsGrn] : [matEwRed, matEwYel, matEwGrn];

    // Put lenses on BOTH sides of housing so traffic & viewer see them clearly from 360°!
    for (const faceOff of [-0.17, 0.17]) {
      if (isNs) {
        addLens(rG, rM, hx - 0.45, GY + 5.45, hz + faceOff);
        addLens(yG, yM, hx, GY + 5.45, hz + faceOff);
        addLens(gG, gM, hx + 0.45, GY + 5.45, hz + faceOff);
      } else {
        addLens(rG, rM, hx + faceOff, GY + 5.45, hz - 0.45);
        addLens(yG, yM, hx + faceOff, GY + 5.45, hz);
        addLens(gG, gM, hx + faceOff, GY + 5.45, hz + 0.45);
      }
    }

    // Lower Pedestrian Crosswalk 2-lens Signal Box on post (y = 2.65m)
    const pedBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.62, 0.28), metalDark);
    pedBox.position.set(px + armDirX * 0.22, GY + 2.65, pz + armDirZ * 0.22);
    staticBatch.add(pedBox);
    // Pedestrian crossing parallel to controlsAxis moves when controlsAxis is green!
    addLens(rG, rM, px + armDirX * 0.34, GY + 2.8, pz + armDirZ * 0.34, 0.09);
    addLens(gG, gM, px + armDirX * 0.34, GY + 2.5, pz + armDirZ * 0.34, 0.09);
  };

  for (const ix of ROAD_CENTERS) {
    for (const iz of ROAD_CENTERS) {
      // 4 corners around intersection (ix, iz) at ±7.1m inside sidewalks
      addTrafficGantry(ix - 7.1, iz - 7.1, 1, 0, 'ns');  // NW corner arm over NS Southbound
      addTrafficGantry(ix + 7.1, iz + 7.1, -1, 0, 'ns'); // SE corner arm over NS Northbound
      addTrafficGantry(ix + 7.1, iz - 7.1, 0, 1, 'ew');  // NE corner arm over EW Westbound
      addTrafficGantry(ix - 7.1, iz + 7.1, 0, -1, 'ew'); // SW corner arm over EW Eastbound
    }
  }
  root.add(
    mergeGroupByMaterial(tlNsRedRaw),
    mergeGroupByMaterial(tlNsYelRaw),
    mergeGroupByMaterial(tlNsGrnRaw),
    mergeGroupByMaterial(tlEwRedRaw),
    mergeGroupByMaterial(tlEwYelRaw),
    mergeGroupByMaterial(tlEwGrnRaw),
  );

  // Parked vehicles + Wet-Market produce trikes + Shared bike racks!
  const parkedCars: Array<[THREE.Group, number, number, number]> = [
    [buildDetailedSedan('#e6e2da', true), -62, -74, Math.PI / 2],
    [buildDetailedSUV('#4a6680'), 42, -72, 0],
    [buildDetailedSedan('#c75644', false), 62, 16, Math.PI],
    [buildDetailedSUV('#d4a950'), -114, 62, Math.PI / 2],
  ];
  for (const [car, px, pz, ry] of parkedCars) {
    car.position.set(px, 0.04, pz);
    car.rotation.y = ry;
    root.add(car);
  }
  // Wet-market & supermarket electric produce trikes!
  buildProduceTrike(-84, 8.5, Math.PI * 0.15);
  buildProduceTrike(-96, 9.2, -Math.PI * 0.45);
  buildProduceTrike(100, 1.5, Math.PI * 0.5);

  // Shared bike docks at B5 Court, B1 Office Plaza & B2 Mall
  for (const [bx, bz, rot, gold] of [
    [-33, -35.6, 0.1, false], [-31.3, -35.6, -0.08, true], [-29.6, -35.6, 0.12, false],
    [-128, -66.5, 0.05, true], [-126.4, -66.5, -0.05, false], [-124.8, -66.5, 0.08, true],
    [10, -64.5, 0.04, false], [11.6, -64.5, -0.06, true],
  ] as Array<[number, number, number, boolean]>) {
    addDetailedBike(bx, bz, rot, gold ? bikeGold : bikeTeal);
  }

  // =========================================================================
  // 2. ARTICULATED DETAILED STYLIZED CITIZENS (6 Hairstyles, Props & Rain Umbrellas!)
  // =========================================================================
  const skinTones = ['#f2cfb1', '#e8be9c', '#dfb18d'];
  const hairColors = ['#241f1d', '#3d2c23', '#5c4130', '#c7c5c0'];
  const umbrellaColors = ['#d9534f', '#4a8ec2', '#f0b849', '#67a677', '#c97ba8'];
  const shoeMat = trackMat(new THREE.MeshStandardMaterial({ color: '#272c33', roughness: 0.78 }));

  const citizens: WalkingCitizen[] = [];
  const createDetailedCitizen = (
    idx: number,
    shirtHex: string,
    pantsHex: string,
    hairStyle: number,
    propType: 'none' | 'bag' | 'backpack' | 'coffee',
    waypoints: Array<[number, number]>,
    speed: number,
    baseY = GY,
  ) => {
    const g = new THREE.Group();
    const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: skinTones[idx % skinTones.length], roughness: 0.74 }));
    const shirtMat = trackMat(new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.76 }));
    const pantsMat = trackMat(new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.84 }));
    const hairMat = trackMat(new THREE.MeshStandardMaterial({ color: hairStyle === 5 ? hairColors[3] : hairColors[idx % 3], roughness: 0.82 }));

    // Rounded capsule torso & shoulders (NO square box torso!)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.34, 6, 10), shirtMat);
    torso.scale.set(1.12, 1.0, 0.76);
    torso.position.y = 1.05;
    torso.castShadow = true;
    g.add(torso);

    // Neck + sculpted head
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.1, 8), skinMat);
    neck.position.y = 1.38;
    g.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.165, 12, 10), skinMat);
    head.position.y = 1.54;
    head.castShadow = true;
    g.add(head);

    // 6 Distinct Sculpted Hairstyles!
    const crownCap = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
    crownCap.position.y = 1.56;
    g.add(crownCap);
    if (hairStyle === 0) {
      // High ponytail
      const pony = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.18, 4, 8), hairMat);
      pony.position.set(0, 1.52, -0.18);
      pony.rotation.x = 0.35;
      g.add(pony);
    } else if (hairStyle === 1) {
      // Flowing shoulder-length hair
      const backHair = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.24, 5, 8), hairMat);
      backHair.scale.set(1.05, 1.0, 0.55);
      backHair.position.set(0, 1.44, -0.09);
      g.add(backHair);
    } else if (hairStyle === 2) {
      // Top bun
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), hairMat);
      bun.position.set(0, 1.74, -0.04);
      g.add(bun);
    } else if (hairStyle === 3) {
      // Sporty baseball cap with visor!
      const capMat = trackMat(new THREE.MeshStandardMaterial({ color: '#395c78', roughness: 0.72 }));
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.18), capMat);
      visor.position.set(0, 1.62, 0.14);
      g.add(visor);
    }

    // Articulated capsule legs + shoes
    const buildLeg = (xOff: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(xOff, 0.78, 0);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.44, 4, 8), pantsMat);
      leg.position.y = -0.32;
      leg.castShadow = true;
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.22), shoeMat);
      shoe.position.set(0, -0.68, 0.04);
      pivot.add(leg, shoe);
      g.add(pivot);
      return pivot;
    };
    const leftLeg = buildLeg(-0.1);
    const rightLeg = buildLeg(0.1);

    // Articulated capsule arms + lifestyle micro-props!
    const buildArm = (xOff: number, isRight: boolean) => {
      const pivot = new THREE.Group();
      pivot.position.set(xOff, 1.26, 0);
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.36, 4, 8), shirtMat);
      arm.position.y = -0.22;
      arm.castShadow = true;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), skinMat);
      hand.position.y = -0.44;
      pivot.add(arm, hand);
      if (isRight && propType === 'bag') {
        const bagMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e08e48', roughness: 0.72 }));
        const bag = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.24), bagMat);
        bag.position.set(0.06, -0.58, 0);
        pivot.add(bag);
      } else if (isRight && propType === 'coffee') {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.036, 0.14, 8), alloyMat);
        cup.position.set(0, -0.45, 0.08);
        pivot.add(cup);
      }
      g.add(pivot);
      return pivot;
    };
    const leftArm = buildArm(-0.25, false);
    const rightArm = buildArm(0.25, true);

    if (propType === 'backpack') {
      const bpMat = trackMat(new THREE.MeshStandardMaterial({ color: '#395570', roughness: 0.78 }));
      const bp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.16), bpMat);
      bp.position.set(0, 1.08, -0.2);
      bp.castShadow = true;
      g.add(bp);
    }

    // Pop-up colorful rain umbrella (auto-shows in rain mode!)
    const umbrella = new THREE.Group();
    const uPole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.95, 6), metalDark);
    uPole.position.set(0.22, 1.52, 0.08);
    const uMat = trackMat(new THREE.MeshStandardMaterial({ color: umbrellaColors[idx % umbrellaColors.length], roughness: 0.55, side: THREE.DoubleSide }));
    const uCanopy = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.22, 10, 1, true), uMat);
    uCanopy.position.set(0.22, 2.02, 0.08);
    uCanopy.castShadow = true;
    umbrella.add(uPole, uCanopy);
    umbrella.visible = false;
    g.add(umbrella);

    const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.88), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.025;
    g.add(sh);

    g.position.set(waypoints[0][0], baseY, waypoints[0][1]);
    root.add(g);
    citizens.push({
      group: g,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      umbrella,
      waypoints,
      segIdx: 0,
      t: (idx * 0.23) % 1,
      speed,
      phase: idx * 1.17,
      baseY,
    });
  };

  // 28 Active Citizens across all 9 Districts!
  const citizenDefs: Array<[string, string, number, 'none' | 'bag' | 'backpack' | 'coffee', Array<[number, number]>, number, number?]> = [
    // B5 Basketball players & Café/Park strollers
    ['#d95843', '#2e3845', 3, 'none', [[-26, -24], [-18, -20], [-22, -18], [-27, -21]], 2.1],
    ['#437ea8', '#2c333d', 4, 'none', [[-16, -21], [-23, -25], [-19, -26], [-15, -23]], 1.9],
    ['#e6b65a', '#3c4d63', 0, 'coffee', [[12, -6], [42, -6], [42, -38], [12, -38]], 1.35],
    ['#c97b8e', '#38414f', 1, 'bag', [[-32, 24], [-22, 24], [-14.5, 14], [-14.5, 34]], 1.2, 0.53],
    ['#6ea378', '#424954', 5, 'none', [[-4, 24], [6, 24], [-14.5, 34], [-14.5, 14]], 1.05, 0.53],
    // B2 Mall & Cinema shoppers
    ['#e06e7c', '#2e3845', 1, 'bag', [[-36, -60], [36, -60], [36, -82], [-36, -82]], 1.35],
    ['#4b7ca3', '#303945', 4, 'bag', [[34, -61], [-22, -61], [-22, -82], [34, -82]], 1.25],
    ['#f0d8a8', '#524943', 2, 'coffee', [[-8, -61], [28, -61], [28, -74], [-8, -74]], 1.2],
    // B1 Office commuters
    ['#36495e', '#262d36', 4, 'coffee', [[-136, -62], [-64, -62], [-64, -92], [-136, -92]], 1.5],
    ['#61768c', '#2e3540', 0, 'backpack', [[-62, -134], [-62, -66], [-96, -66], [-62, -66]], 1.45],
    ['#d9d2c5', '#344152', 1, 'coffee', [[-118, -63], [-80, -63], [-80, -88], [-118, -88]], 1.35],
    // B3 Concert Hall & Bookstore visitors
    ['#8c6bb0', '#2d333d', 2, 'none', [[64, -62], [136, -62], [136, -90], [64, -90]], 1.2],
    ['#e8dfd3', '#3e4a59', 0, 'bag', [[68, -92], [114, -92], [114, -63], [68, -63]], 1.25],
    // B4 Wet Market & Street Shoppers
    ['#cf6a48', '#3c4552', 5, 'bag', [[-138, 13], [-64, 13], [-64, 43], [-138, 43]], 1.15],
    ['#59966e', '#323a45', 2, 'bag', [[-62, -36], [-62, 38], [-84, 13], [-62, -36]], 1.25],
    ['#d9a54a', '#394654', 4, 'bag', [[-132, 43], [-66, 43], [-66, 13], [-132, 13]], 1.3],
    // B6 Chengdu Food Street diners & Supermarket shoppers
    ['#d94e4e', '#2c3540', 0, 'none', [[62, -3], [140, -3], [140, -40], [62, -40]], 1.3],
    ['#4f88a8', '#333b45', 3, 'bag', [[62, 38], [62, -36], [100, -3], [62, 38]], 1.35],
    ['#e0a94c', '#3c4752', 1, 'bag', [[104, -2], [142, -2], [142, 40], [104, 40]], 1.25],
    ['#789c68', '#2d3640', 4, 'none', [[64, -40], [138, -40], [138, -3], [64, -3]], 1.3],
    // B7 Tutoring students & parents
    ['#f0be4a', '#2f445c', 3, 'backpack', [[-140, 62], [-105, 62], [-105, 138], [-140, 138]], 1.45],
    ['#d67c8c', '#36414f', 0, 'backpack', [[-105, 64], [-105, 136], [-62, 136], [-62, 64]], 1.35],
    // B8 Residential courtyard & bottom-shop strollers
    ['#58859c', '#303945', 5, 'none', [[-40, 62], [40, 62], [40, 114], [-40, 114]], 1.1],
    ['#d98762', '#353e4a', 1, 'bag', [[-40, 143], [40, 143], [40, 114], [-40, 114]], 1.25],
    // B9 Waterfront Park Joggers (on the red rubber jogging ring!)
    ['#e65c40', '#232a33', 3, 'none', [[68.5, 68.5], [139.5, 68.5], [139.5, 139.5], [68.5, 139.5]], 2.6, 0.54],
    ['#47a387', '#262e38', 0, 'none', [[139.5, 139.5], [68.5, 139.5], [68.5, 68.5], [139.5, 68.5]], 2.4, 0.54],
    ['#e3c15b', '#384452', 2, 'none', [[84, 110], [108, 110], [84, 110]], 1.15, 0.72],
    ['#6889b0', '#2e3845', 4, 'none', [[118, 86], [136, 86], [136, 128], [118, 128]], 1.3, 0.54],
    // Sidewalk & Crosswalk-Crossing Citizens (obeying 15s pedestrian traffic signals across all 4 intersections!)
    ['#e05f75', '#2c3540', 0, 'bag', [[-70, -44.2], [-34, -44.2], [-34, -60.2], [-70, -60.2]], 1.45, 0.18],
    ['#4f8ec9', '#2b313a', 4, 'coffee', [[34, -44.2], [72, -44.2], [72, -60.2], [34, -60.2]], 1.4, 0.18],
    ['#e6b64c', '#344152', 1, 'bag', [[-70, 44.2], [-34, 44.2], [-34, 60.2], [-70, 60.2]], 1.35, 0.18],
    ['#59a377', '#2d3640', 2, 'coffee', [[34, 44.2], [72, 44.2], [72, 60.2], [34, 60.2]], 1.4, 0.18],
    ['#c97b9e', '#323a45', 1, 'bag', [[-44.2, -72], [-44.2, -32], [-60.2, -32], [-60.2, -72]], 1.35, 0.18],
    ['#3d6a8a', '#262d36', 3, 'backpack', [[44.2, -72], [44.2, -32], [60.2, -32], [60.2, -72]], 1.5, 0.18],
    ['#e08951', '#2e3845', 5, 'bag', [[-44.2, 32], [-44.2, 72], [-60.2, 72], [-60.2, 32]], 1.2, 0.18],
    ['#7f6bb3', '#2d333d', 0, 'coffee', [[44.2, 32], [44.2, 72], [60.2, 72], [60.2, 32]], 1.45, 0.18],
  ];
  citizenDefs.forEach((d, idx) => {
    createDetailedCitizen(idx, d[0], d[1], d[2], d[3], d[4], d[5], d[6] ?? GY);
  });

  // =========================================================================
  // 3. 130+ MULTI-LOBE FACETED TREES VIA 5 INSTANCED MESHES (ONLY 5 DRAW CALLS TOTAL!!)
  // =========================================================================
  interface TreeSpot { x: number; z: number; s: number; color: string; yBase: number; pit: boolean }
  const treeSpots: TreeSpot[] = [];
  const paletteCycle = [DIORAMA_COLORS.foliageMid, DIORAMA_COLORS.foliageDeep, DIORAMA_COLORS.foliageLight, DIORAMA_COLORS.foliageOchre];
  let tIdx = 0;
  const pushTree = (x: number, z: number, s = 1.0, yBase = GY, pit = false, customCol?: string) => {
    const col = customCol ?? paletteCycle[tIdx % paletteCycle.length];
    tIdx++;
    treeSpots.push({ x, z, s, color: col, yBase, pit });
  };

  // Boulevard avenue trees along all 4 main 12m avenues (skipping intersections ±52!)
  const isClearOfCross = (v: number) => Math.abs(v + 52) > 13 && Math.abs(v - 52) > 13;
  for (let d = -140; d <= 140; d += 22) {
    if (isClearOfCross(d)) {
      for (const rc of ROAD_CENTERS) {
        pushTree(rc - 8.2, d, 0.96 + (tIdx % 3) * 0.08, GY, true);
        pushTree(rc + 8.2, d, 0.94 + (tIdx % 3) * 0.09, GY, true);
        pushTree(d, rc - 8.2, 0.96 + (tIdx % 3) * 0.08, GY, true);
        pushTree(d, rc + 8.2, 0.95 + (tIdx % 3) * 0.08, GY, true);
      }
    }
  }
  // B5 Pocket Park lush trees (including cherry blossom pink accents!)
  for (const [tx, tz, sc, col] of [
    [-34, 12, 1.25, DIORAMA_COLORS.foliageDeep], [-28, 35, 1.15, DIORAMA_COLORS.foliageOchre],
    [-4, 12, 1.18, DIORAMA_COLORS.foliageSakura], [4, 34, 1.22, DIORAMA_COLORS.foliageMid],
    [-35, 34, 1.05, DIORAMA_COLORS.foliageLight], [5, 13, 1.12, DIORAMA_COLORS.foliageSakura],
  ] as Array<[number, number, number, string]>) {
    pushTree(tx, tz, sc, 0.5, false, col);
  }
  // B9 Waterfront Park dense ecological grove!
  for (const [tx, tz, sc, col] of [
    [74, 76, 1.35, DIORAMA_COLORS.foliageDeep], [86, 74, 1.2, DIORAMA_COLORS.foliageOchre],
    [98, 76, 1.25, DIORAMA_COLORS.foliageMid], [74, 92, 1.18, DIORAMA_COLORS.foliageSakura],
    [74, 124, 1.32, DIORAMA_COLORS.foliageDeep], [86, 132, 1.22, DIORAMA_COLORS.foliageLight],
    [108, 132, 1.28, DIORAMA_COLORS.foliageOchre], [126, 126, 1.35, DIORAMA_COLORS.foliageMid],
    [132, 108, 1.22, DIORAMA_COLORS.foliageSakura], [116, 118, 1.15, DIORAMA_COLORS.foliageDeep],
    [76, 108, 1.1, DIORAMA_COLORS.foliageMid], [94, 86, 1.12, DIORAMA_COLORS.foliageLight],
  ] as Array<[number, number, number, string]>) {
    pushTree(tx, tz, sc, 0.48, false, col);
  }

  // Build InstancedMeshes (5 draw calls TOTAL for ALL ~130 trees!)
  const nTrees = treeSpots.length;
  const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.24, 2.35, 7));
  const lobe1Geo = trackGeo(new THREE.IcosahedronGeometry(1.0, 1));
  const lobe2Geo = trackGeo(new THREE.DodecahedronGeometry(0.76, 0));
  const shadowPlaneGeo = trackGeo(new THREE.PlaneGeometry(4.2, 4.2));
  shadowPlaneGeo.rotateX(-Math.PI / 2);

  const instFoliageMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, flatShading: true }));
  const imTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, nTrees);
  imTrunks.castShadow = true;
  imTrunks.receiveShadow = true;
  const imLobe1 = new THREE.InstancedMesh(lobe1Geo, instFoliageMat, nTrees);
  imLobe1.castShadow = true;
  imLobe1.receiveShadow = true;
  const imLobe2 = new THREE.InstancedMesh(lobe2Geo, instFoliageMat, nTrees);
  imLobe2.castShadow = true;
  imLobe2.receiveShadow = true;
  const imLobe3 = new THREE.InstancedMesh(lobe2Geo, instFoliageMat, nTrees);
  imLobe3.castShadow = true;
  imLobe3.receiveShadow = true;
  const imTreeShadows = new THREE.InstancedMesh(shadowPlaneGeo, contactMat, nTrees);

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  treeSpots.forEach((sp, i) => {
    const s = sp.s;
    const trunkH = 2.35 * s;
    const baseY = sp.yBase + trunkH * 0.92;
    tmpColor.set(sp.color);

    dummy.position.set(sp.x, sp.yBase + trunkH / 2, sp.z);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    imTrunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(sp.x, baseY + 1.05 * s, sp.z);
    dummy.rotation.set(i * 0.5, i * 1.1, 0);
    dummy.scale.set(1.42 * s, 1.24 * s, 1.38 * s);
    dummy.updateMatrix();
    imLobe1.setMatrixAt(i, dummy.matrix);
    imLobe1.setColorAt(i, tmpColor);

    dummy.position.set(sp.x + 0.72 * s, baseY + 0.72 * s, sp.z + 0.45 * s);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(1.12 * s, 0.96 * s, 1.1 * s);
    dummy.updateMatrix();
    imLobe2.setMatrixAt(i, dummy.matrix);
    imLobe2.setColorAt(i, tmpColor.clone().multiplyScalar(1.06));

    dummy.position.set(sp.x - 0.65 * s, baseY + 0.82 * s, sp.z - 0.42 * s);
    dummy.rotation.set(i * 0.4, 0, 0);
    dummy.scale.set(1.0 * s, 0.86 * s, 1.04 * s);
    dummy.updateMatrix();
    imLobe3.setMatrixAt(i, dummy.matrix);
    imLobe3.setColorAt(i, tmpColor.clone().multiplyScalar(0.92));

    dummy.position.set(sp.x, sp.yBase + 0.015, sp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(s, 1, s);
    dummy.updateMatrix();
    imTreeShadows.setMatrixAt(i, dummy.matrix);

    if (sp.pit) {
      const pit = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.06, 1.65), pitMat);
      pit.position.set(sp.x, sp.yBase + 0.03, sp.z);
      pit.receiveShadow = true;
      staticBatch.add(pit);
    }
  });
  imTrunks.instanceMatrix.needsUpdate = true;
  imLobe1.instanceMatrix.needsUpdate = true;
  imLobe2.instanceMatrix.needsUpdate = true;
  imLobe3.instanceMatrix.needsUpdate = true;
  imTreeShadows.instanceMatrix.needsUpdate = true;
  if (imLobe1.instanceColor) imLobe1.instanceColor.needsUpdate = true;
  if (imLobe2.instanceColor) imLobe2.instanceColor.needsUpdate = true;
  if (imLobe3.instanceColor) imLobe3.instanceColor.needsUpdate = true;
  root.add(imTrunks, imLobe1, imLobe2, imLobe3, imTreeShadows);

  // =========================================================================
  // 4. OVERHEAD UTILITY POLES + SAGGING CATENARY WIRES (Court, Wet Market & Food Street!)
  // =========================================================================
  const wireRuns: Array<Array<[number, number]>> = [
    // Framing B5 Basketball Court
    [[-40.5, -36.5], [-21.5, -36.5], [-2.5, -36.5], [-2.5, -8.5], [-21.5, -8.5], [-40.5, -8.5], [-40.5, -36.5]],
    // B4 Market & Street-Shop Alley
    [[-142, 13], [-115, 13], [-88, 13], [-62, 13]],
    // B6 Chengdu Food Street Alley
    [[64, -3], [92, -3], [118, -3], [142, -3]],
  ];
  for (const run of wireRuns) {
    const tops: THREE.Vector3[] = [];
    for (let i = 0; i < run.length; i++) {
      const [px, pz] = run[i];
      const isLoopEnd = i === run.length - 1 && run[0][0] === px && run[0][1] === pz;
      const poleH = 8.4;
      if (!isLoopEnd) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, poleH, 8), metalDark);
        pole.position.set(px, GY + poleH / 2, pz);
        pole.castShadow = true;
        staticBatch.add(pole);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.12, 0.12), metalDark);
        bar.position.set(px, GY + poleH - 0.65, pz);
        staticBatch.add(bar);
      }
      tops.push(new THREE.Vector3(px, GY + poleH - 0.65, pz));
    }
    for (let i = 0; i < tops.length - 1; i++) {
      const pA = tops[i];
      const pB = tops[i + 1];
      const dist = pA.distanceTo(pB);
      const dir = new THREE.Vector3().subVectors(pB, pA).normalize();
      const side = new THREE.Vector3(-dir.z, 0, dir.x);
      for (const off of [-0.58, 0, 0.58]) {
        const s = pA.clone().addScaledVector(side, off);
        const e = pB.clone().addScaledVector(side, off);
        const mid = s.clone().lerp(e, 0.5);
        mid.y -= Math.min(1.75, dist * 0.055) + Math.abs(off) * 0.14;
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(s, mid, e), 12, 0.024, 4, false), wireMat);
        staticBatch.add(tube);
      }
    }
  }

  // =========================================================================
  // 5. CURVED STREETLAMPS + WARM NIGHT POOLS + 6 STRATEGIC NIGHT POINT LIGHTS
  // =========================================================================
  const lampBulbsRaw = new THREE.Group();
  const lampPoolsRaw = new THREE.Group();
  const addStreetLamp = (lx: number, lz: number, rotY: number) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.0, 8), metalDark);
    pole.position.set(lx, GY + 3.0, lz);
    pole.castShadow = true;
    staticBatch.add(pole);
    const dx = Math.sin(rotY);
    const dz = Math.cos(rotY);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.65), metalDark);
    arm.position.set(lx + dx * 0.78, GY + 5.95, lz + dz * 0.78);
    arm.rotation.y = rotY;
    staticBatch.add(arm);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.64), metalDark);
    head.position.set(lx + dx * 1.55, GY + 5.94, lz + dz * 1.55);
    head.rotation.y = rotY;
    staticBatch.add(head);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.54), lampBulbMat);
    bulb.position.set(lx + dx * 1.55, GY + 5.82, lz + dz * 1.55);
    bulb.rotation.y = rotY;
    lampBulbsRaw.add(bulb);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(12.5, 12.5), lampPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(lx + dx * 1.9, 0.08, lz + dz * 1.9);
    lampPoolsRaw.add(pool);
  };
  for (let d = -126; d <= 126; d += 36) {
    if (isClearOfCross(d)) {
      addStreetLamp(-59.0, d, Math.PI / 2);
      addStreetLamp(45.0, d, Math.PI / 2);
      addStreetLamp(d, -59.0, 0);
      addStreetLamp(d, 45.0, 0);
    }
  }
  for (const [cx, , cz] of courtLampPositions) {
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(14.5, 14.5), lampPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(cx, 0.235, cz);
    lampPoolsRaw.add(pool);
  }
  root.add(mergeGroupByMaterial(lampBulbsRaw));
  root.add(mergeGroupByMaterial(lampPoolsRaw));

  // 6 Hero Night PointLights (0 intensity in daytime, cozy warm glow at dusk/night!)
  const nightPointLights: THREE.PointLight[] = [];
  for (const [x, y, z, dist, col] of [
    [-21.5, 8.5, -22.5, 48, '#ffbe66'], // B5 Basketball Court
    [6.0, 9.0, -80.0, 52, '#ffca7a'], // B2 Mall & Cinema Square
    [88.0, 9.0, -98.0, 48, '#ffd28a'], // B3 Concert Hall Plaza
    [-110.0, 8.0, 13.0, 44, '#ffbd66'], // B4 Market & Street Shops
    [88.0, 7.5, -10.0, 48, '#ff7742'], // B6 Hotpot & Food Street
    [-104.0, 8.5, -76.0, 46, '#ffd28a'], // B1 Office Plaza
  ] as Array<[number, number, number, number, string]>) {
    const pl = new THREE.PointLight(col, 0, dist, 1.35);
    pl.position.set(x, y, z);
    root.add(pl);
    nightPointLights.push(pl);
  }

  // =========================================================================
  // 6. DIAGONAL RAIN STREAKS & EXPANDING PUDDLE RIPPLES (300m Coverage!)
  // =========================================================================
  const rainCount = 1650;
  const rainPositions = new Float32Array(rainCount * 6);
  const rainSeeds: Array<{ x: number; y: number; z: number; speed: number }> = [];
  for (let i = 0; i < rainCount; i++) {
    rainSeeds.push({
      x: (Math.random() - 0.5) * 304,
      y: Math.random() * 58,
      z: (Math.random() - 0.5) * 304,
      speed: 28 + Math.random() * 16,
    });
  }
  const rainGeo = trackGeo(new THREE.BufferGeometry());
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = trackMat(new THREE.LineBasicMaterial({ color: '#dceeff', transparent: true, opacity: 0.56 }));
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.visible = false;
  root.add(rainLines);

  const rippleGroup = new THREE.Group();
  const rippleGeo = trackGeo(new THREE.RingGeometry(0.18, 0.25, 16));
  rippleGeo.rotateX(-Math.PI / 2);
  const ripples: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; speed: number }> = [];
  for (let i = 0; i < 28; i++) {
    const rMat = trackMat(new THREE.MeshBasicMaterial({ color: '#e0f0ff', transparent: true, opacity: 0, depthWrite: false }));
    const m = new THREE.Mesh(rippleGeo, rMat);
    const sp = puddleSpots[i % Math.max(1, puddleSpots.length)] ?? { x: -20, z: -22, rx: 3, rz: 3 };
    m.position.set(
      sp.x + (Math.random() - 0.5) * sp.rx * 1.4,
      sp.x > -42 && sp.x < 0 && sp.z > -38 && sp.z < -8 ? 0.232 : 0.065,
      sp.z + (Math.random() - 0.5) * sp.rz * 1.4,
    );
    rippleGroup.add(m);
    ripples.push({ mesh: m, mat: rMat, phase: Math.random(), speed: 0.65 + Math.random() * 0.5 });
  }
  rippleGroup.visible = false;
  root.add(rippleGroup);

  let isRaining = false;
  root.add(mergeGroupByMaterial(staticBatch));

  return {
    group: root,
    update: (elapsed: number, dt: number) => {
      // 1. Update 15s Fixed-Cycle Traffic Lights (12s Green + 3s Yellow per axis)
      const sig = getSignalStates(elapsed);
      const lensGlow = 2.6;
      matNsRed.emissiveIntensity = sig.ns === 'red' ? lensGlow : 0.0;
      matNsYel.emissiveIntensity = sig.ns === 'yellow' ? lensGlow : 0.0;
      matNsGrn.emissiveIntensity = sig.ns === 'green' ? lensGlow : 0.0;
      matEwRed.emissiveIntensity = sig.ew === 'red' ? lensGlow : 0.0;
      matEwYel.emissiveIntensity = sig.ew === 'yellow' ? lensGlow : 0.0;
      matEwGrn.emissiveIntensity = sig.ew === 'green' ? lensGlow : 0.0;

      // 2. Ordered Traffic & Queue-Following AI + EV Bus 3s Bus-Stop Halts
      const LOOP_SPAN = 288; // [-144 .. +144]
      for (const mv of movingVehicles) {
        let targetSpeed = mv.maxSpeed;
        const axisLight = mv.axis === 'x' ? sig.ew : sig.ns;

        // (a) Check approaching intersection stop lines (±52) when signal is Red or Yellow
        if (axisLight !== 'green') {
          for (const ic of ROAD_CENTERS) {
            const stopLine = ic - mv.dir * (10.8 + mv.length * 0.5);
            const distToStop = (stopLine - mv.pos) * mv.dir;
            if (distToStop >= -0.3 && distToStop < 18.0) {
              const allowed = Math.max(0, (distToStop - 0.35) * 0.85);
              targetSpeed = Math.min(targetSpeed, allowed);
            }
          }
        }

        // (b) Check headway distance to vehicle ahead in exact same lane (wrap-aware!)
        for (const other of movingVehicles) {
          if (other === mv) continue;
          if (other.axis !== mv.axis || other.roadCenter !== mv.roadCenter || other.dir !== mv.dir) continue;
          let gap = (other.pos - mv.pos) * mv.dir;
          if (gap < 0) gap += LOOP_SPAN;
          const minCenterDist = (mv.length + other.length) * 0.5 + 3.2;
          if (gap < minCenterDist + 14.0) {
            const safeSpeed = Math.max(0, (gap - minCenterDist) * 0.9);
            targetSpeed = Math.min(targetSpeed, safeSpeed);
          }
        }

        // (c) EV Bus 3-second stop at Glass Bus Shelters
        if (mv.isBus) {
          if (mv.busCooldown > 0) mv.busCooldown -= dt;
          if (mv.busDwellTimer > 0) {
            mv.busDwellTimer -= dt;
            targetSpeed = 0;
          } else if (mv.busCooldown <= 0) {
            for (const bs of BUS_STOP_ANCHORS) {
              if (bs.axis === mv.axis && bs.roadCenter === mv.roadCenter && bs.dir === mv.dir) {
                const dStop = (bs.pos - mv.pos) * mv.dir;
                if (dStop >= -0.6 && dStop < 9.0) {
                  if (dStop < 0.7) {
                    mv.busDwellTimer = 3.0;
                    mv.busCooldown = 14.0;
                    targetSpeed = 0;
                  } else {
                    targetSpeed = Math.min(targetSpeed, dStop * 1.15);
                  }
                }
              }
            }
          }
        }

        // Smooth acceleration & braking
        const accel = targetSpeed < mv.curSpeed ? 14.0 : 5.5;
        mv.curSpeed += (targetSpeed - mv.curSpeed) * Math.min(1, dt * accel);
        if (mv.curSpeed < 0.04) mv.curSpeed = 0;

        mv.pos += mv.dir * mv.curSpeed * dt;
        if (mv.pos > 144) mv.pos -= LOOP_SPAN;
        if (mv.pos < -144) mv.pos += LOOP_SPAN;
        if (mv.axis === 'x') {
          mv.group.position.set(mv.pos, 0.04, mv.roadCenter + mv.laneOffset);
        } else {
          mv.group.position.set(mv.roadCenter + mv.laneOffset, 0.04, mv.pos);
        }
      }

      // 3. Articulated Citizens (stopping cleanly at crosswalk curb on Pedestrian Red!)
      for (const c of citizens) {
        const curA = c.waypoints[c.segIdx];
        const curB = c.waypoints[(c.segIdx + 1) % c.waypoints.length];
        const segDx = curB[0] - curA[0];
        const segDz = curB[1] - curA[1];
        const segLen = Math.max(0.5, Math.hypot(segDx, segDz));
        const px = curA[0] + segDx * c.t;
        const pz = curA[1] + segDz * c.t;

        // Check if citizen is right at a road curb about to enter a crosswalk on a Red pedestrian signal
        let waitingAtSignal = false;
        const movingAlongX = Math.abs(segDx) > Math.abs(segDz);
        const dirSign = movingAlongX ? Math.sign(segDx) : Math.sign(segDz);
        const coord = movingAlongX ? px : pz;
        const pedGreen = movingAlongX ? sig.ew === 'green' : sig.ns === 'green';
        if (!pedGreen) {
          for (const rc of ROAD_CENTERS) {
            // Curb edge is at rc ± 6.6m; wait cleanly on sidewalk between 6.6m and 8.2m before stepping onto asphalt!
            const curb = rc - dirSign * 6.9;
            const distToCurb = (curb - coord) * dirSign;
            if (distToCurb >= -0.25 && distToCurb <= 1.25) {
              waitingAtSignal = true;
              break;
            }
          }
        }

        if (!waitingAtSignal) {
          c.t += (c.speed * dt) / segLen;
          if (c.t >= 1) {
            c.t -= 1;
            c.segIdx = (c.segIdx + 1) % c.waypoints.length;
          }
        }

        const nA = c.waypoints[c.segIdx];
        const nB = c.waypoints[(c.segIdx + 1) % c.waypoints.length];
        const nx = nA[0] + (nB[0] - nA[0]) * c.t;
        const nz = nA[1] + (nB[1] - nA[1]) * c.t;
        c.group.position.set(nx, c.baseY, nz);
        c.group.rotation.y = Math.atan2(nB[0] - nA[0], nB[1] - nA[1]);

        if (waitingAtSignal) {
          c.leftLeg.rotation.x *= 0.85;
          c.rightLeg.rotation.x *= 0.85;
          c.leftArm.rotation.x *= 0.85;
          c.rightArm.rotation.x = isRaining ? -0.42 : c.rightArm.rotation.x * 0.85;
        } else {
          const freq = c.speed > 2.2 ? 9.5 : 6.4;
          const swing = Math.sin(elapsed * freq + c.phase) * (c.speed > 2.2 ? 0.72 : 0.52);
          c.leftLeg.rotation.x = swing;
          c.rightLeg.rotation.x = -swing;
          c.leftArm.rotation.x = -swing * 0.75;
          c.rightArm.rotation.x = isRaining ? -0.42 : swing * 0.75;
        }
      }

      if (isRaining) {
        const attr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        for (let i = 0; i < rainCount; i++) {
          const s = rainSeeds[i];
          s.y -= s.speed * dt;
          s.x -= s.speed * 0.16 * dt;
          if (s.y < 0) {
            s.y = 54 + Math.random() * 6;
            s.x = (Math.random() - 0.5) * 304;
          }
          const o = i * 6;
          arr[o] = s.x;
          arr[o + 1] = s.y;
          arr[o + 2] = s.z;
          arr[o + 3] = s.x + 0.5;
          arr[o + 4] = s.y + 2.4;
          arr[o + 5] = s.z;
        }
        attr.needsUpdate = true;
        for (const r of ripples) {
          r.phase = (r.phase + dt * r.speed) % 1;
          const sc = 0.5 + r.phase * 4.4;
          r.mesh.scale.set(sc, 1, sc);
          r.mat.opacity = (1 - r.phase) * 0.56;
        }
      }
    },
    applyAtmosphere: (preset: DioramaLightingPreset, weather: DioramaWeather) => {
      isRaining = weather === 'rain';
      rainLines.visible = isRaining;
      rippleGroup.visible = isRaining;
      for (const c of citizens) c.umbrella.visible = isRaining;

      lampBulbMat.emissiveIntensity = preset.lampGlow * 3.4;
      lampPoolMat.opacity = Math.min(0.86, preset.lampGlow * 0.72);
      headLightMat.emissiveIntensity = 0.2 + preset.lampGlow * 2.5;
      tailLightMat.emissiveIntensity = 0.25 + preset.lampGlow * 2.3;
      carGlassMat.envMapIntensity = preset.glassEnvIntensity;
      for (const pl of nightPointLights) pl.intensity = preset.lampGlow * 28;
    },
    dispose: () => {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
        }
      });
      for (const g of ownedGeoms) g.dispose();
      for (const m of ownedMaterials) m.dispose();
    },
  };
}
