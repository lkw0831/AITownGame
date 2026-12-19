import * as THREE from 'three';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  createMoviePosterTexture,
  createSignTexture,
  disposeThreeGroup,
  mergeGroupByMaterial,
} from './dioramaPalette';
import { SIDEWALK_Y } from './dioramaInfrastructure';

export interface ShopLightAnchor {
  x: number;
  z: number;
  span: number;
}

export interface BlocksHandle {
  group: THREE.Group;
  shopLightAnchors: ShopLightAnchor[];
  update: (elapsed: number) => void;
  applyAtmosphere: (preset: DioramaLightingPreset) => void;
  setBreakoutCulling: (px: number, pz: number, fwdX: number, fwdZ: number, highAlt: boolean) => void;
  resetBreakoutCulling: () => void;
  setClearcoatEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

const GY = SIDEWALK_Y;

type RoofStyle = 'stepped_parapet' | 'pitched_eaves' | 'monopitch_modern' | 'terrace_balcony';
type InteriorKind = 'barber' | 'baby' | 'bakery' | 'food' | 'hardware' | 'print' | 'pharmacy' | 'retail';

function createBarberPoleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8f6f2';
  ctx.fillRect(0, 0, 64, 128);
  ctx.lineWidth = 10;
  for (let i = -128; i < 256; i += 32) {
    ctx.strokeStyle = '#d6332c';
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(64, i + 44);
    ctx.stroke();
    ctx.strokeStyle = '#2d68b8';
    ctx.beginPath();
    ctx.moveTo(0, i + 16);
    ctx.lineTo(64, i + 60);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCircularPlaqueTexture(char: string, bg: string, fg: string, border: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(80, 80, 74, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = '700 84px "PingFang SC", "Microsoft YaHei", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(char, 80, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildAllCityBlocks(textures: DioramaTextureSet): BlocksHandle {
  const root = new THREE.Group();
  root.name = 'AllCityBlocksB1toB8';

  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const signMaterials: THREE.MeshStandardMaterial[] = [];
  const spinningObjects: THREE.Object3D[] = [];

  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };
  const makeStucco = (color: string, roughness = 0.85) =>
    trackMat(new THREE.MeshStandardMaterial({ color, map: textures.stucco, roughness, metalness: 0.02 }));

  // ── Shared Architectural Palette Materials ──
  const matCafeWall = makeStucco(DIORAMA_COLORS.cafeWall);
  const matHotpotWall = makeStucco(DIORAMA_COLORS.hotpotWall);
  const matCinemaStone = makeStucco(DIORAMA_COLORS.cinemaStone, 0.82);
  const matCinemaAccent = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.cinemaAccent, roughness: 0.62, metalness: 0.25 }));
  const matMallWall = makeStucco(DIORAMA_COLORS.mallWall, 0.78);
  const matMallGold = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.mallGold, roughness: 0.4, metalness: 0.45 }));
  const matConcertStone = makeStucco(DIORAMA_COLORS.concertStone, 0.8);
  const matConcertRoof = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.concertRoof, roughness: 0.52, metalness: 0.18 }));
  const matOfficeFrame = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.officeFrame, roughness: 0.45, metalness: 0.38 }));
  const matMarketRoof = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.marketRoof, roughness: 0.62, metalness: 0.25 }));
  const matAptSand = makeStucco(DIORAMA_COLORS.aptSandstone);
  const matAptTerra = makeStucco(DIORAMA_COLORS.aptTerracotta);
  const matAptSage = makeStucco(DIORAMA_COLORS.aptSage);
  const matAptCream = makeStucco(DIORAMA_COLORS.aptWarmCream);
  const matConvWall = makeStucco(DIORAMA_COLORS.convWall);
  const matTeaWall = makeStucco(DIORAMA_COLORS.teahouseWall);
  const matTutorYellow = makeStucco(DIORAMA_COLORS.tutorYellow, 0.76);
  const matSuperGreen = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.superGreen, roughness: 0.58, metalness: 0.1 }));
  const matHardwareBlue = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.hardwareBlue, roughness: 0.58, metalness: 0.15 }));
  const matBabyPink = makeStucco(DIORAMA_COLORS.babyPink, 0.82);
  const matLotteryRed = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.lotteryRed, roughness: 0.55 }));
  const matPawnBrick = makeStucco(DIORAMA_COLORS.pawnBrick, 0.9);
  const matStonePlinth = makeStucco('#8c857b', 0.88);
  const matConcreteTrim = makeStucco('#ded7cb', 0.82);
  const matRoofSlate = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.roofDarkSlate, roughness: 0.7, metalness: 0.15 }));
  const matRoofHotpot = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.hotpotRoof, roughness: 0.66, metalness: 0.2 }));
  const matRoofTileRed = trackMat(new THREE.MeshStandardMaterial({ color: '#9c4c3a', roughness: 0.72, metalness: 0.08 }));
  const matWood = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.cafeWood, map: textures.wood, roughness: 0.78 }));
  const matDarkTimber = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.hotpotTimber, map: textures.wood, roughness: 0.76 }));
  const matFrame = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.windowFrame, roughness: 0.45, metalness: 0.48 }));
  const matIron = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.balconyIron, roughness: 0.46, metalness: 0.55 }));
  const matAwningRed = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.cafeAwningStripe, roughness: 0.82 }));
  const matAwningCream = trackMat(new THREE.MeshStandardMaterial({ color: '#f3ebd9', roughness: 0.84 }));
  const matAwningGreen = trackMat(new THREE.MeshStandardMaterial({ color: '#567a58', roughness: 0.82 }));
  const matAwningOrange = trackMat(new THREE.MeshStandardMaterial({ color: '#d98841', roughness: 0.82 }));
  const matPlanterGreen = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.foliageMid, roughness: 0.88, flatShading: true }));
  const matBrick = makeStucco('#995b49', 0.88);
  const matConvBlue = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.convAccent, roughness: 0.5, metalness: 0.2 }));
  const matVendCoral = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.vendingCoral, roughness: 0.42, metalness: 0.2 }));
  const matVendBlue = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.vendingBlue, roughness: 0.42, metalness: 0.2 }));
  const matAcUnit = trackMat(new THREE.MeshStandardMaterial({ color: '#d4d0c8', roughness: 0.62, metalness: 0.15 }));
  const matSteel = trackMat(new THREE.MeshStandardMaterial({ color: '#bfc7d1', roughness: 0.32, metalness: 0.75 }));
  const matWaterFeature = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.pondWater, roughness: 0.08, metalness: 0.55 }));

  // ── Interior & Lively Merchandise Materials (bright, crisp & visible inside hollow 1F shops!) ──
  const matInteriorFloor = trackMat(new THREE.MeshStandardMaterial({ color: '#e6dccb', map: textures.wood, roughness: 0.68 }));
  const matInteriorWall = trackMat(new THREE.MeshStandardMaterial({ color: '#f7f0e4', emissive: '#ffdfab', emissiveIntensity: 0.22, roughness: 0.78 }));
  const matCeilingGlow = trackMat(new THREE.MeshStandardMaterial({ color: '#fffcf2', emissive: '#ffebba', emissiveIntensity: 1.05, roughness: 0.25 }));
  const matCurtain = trackMat(new THREE.MeshStandardMaterial({ color: '#efe7d8', emissive: '#ffe1ad', emissiveIntensity: 0.18, roughness: 0.88 }));
  const matMirror = trackMat(new THREE.MeshPhysicalMaterial({ color: '#cde6fa', roughness: 0.04, metalness: 0.85, clearcoat: 1.0, envMapIntensity: 2.2 }));
  const matGoodsRed = trackMat(new THREE.MeshStandardMaterial({ color: '#de5b4e', roughness: 0.58 }));
  const matGoodsBlue = trackMat(new THREE.MeshStandardMaterial({ color: '#4d92cc', roughness: 0.58 }));
  const matGoodsYellow = trackMat(new THREE.MeshStandardMaterial({ color: '#f0c44d', roughness: 0.58 }));
  const matGoodsGreen = trackMat(new THREE.MeshStandardMaterial({ color: '#61ad72', roughness: 0.58 }));
  const matGoodsPink = trackMat(new THREE.MeshStandardMaterial({ color: '#ed91ab', roughness: 0.58 }));
  const matGoodsWhite = trackMat(new THREE.MeshStandardMaterial({ color: '#f7f4ee', roughness: 0.62 }));
  const matSkin = trackMat(new THREE.MeshStandardMaterial({ color: '#f0cba9', roughness: 0.72 }));
  const matHairDark = trackMat(new THREE.MeshStandardMaterial({ color: '#2b2421', roughness: 0.82 }));

  // ── Ultra-Clear Diagonal-Sheen Reflective Glass Materials (See-through + Crisp Glare!) ──
  const matOfficeGlass = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#5a94c2',
      map: textures.glassSheen,
      emissive: '#ffd285',
      emissiveIntensity: 0.12,
      roughness: 0.04,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.6,
    }),
  );
  const matWindowRoomWarm = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f2dcb8',
      emissive: '#ffc973',
      emissiveIntensity: 0.42,
      roughness: 0.76,
    }),
  );
  const matWindowRoomSoft = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#dce8f2',
      emissive: '#ffe4b5',
      emissiveIntensity: 0.25,
      roughness: 0.76,
    }),
  );
  const matWindowGlassPane = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#d8f0ff',
      map: textures.glassSheen,
      transparent: true,
      opacity: 0.52,
      roughness: 0.04,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.6,
      depthWrite: false,
    }),
  );
  const matStorefrontGlass = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#e0f4ff',
      map: textures.glassSheen,
      transparent: true,
      opacity: 0.34,
      roughness: 0.03,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.6,
      depthWrite: false,
    }),
  );

  const matLanternGlow = trackMat(new THREE.MeshStandardMaterial({ color: '#d42219', emissive: '#ff361c', emissiveIntensity: 0, roughness: 0.42 }));
  const matStringBulb = trackMat(new THREE.MeshStandardMaterial({ color: '#fff3d1', emissive: '#ffc76e', emissiveIntensity: 0, roughness: 0.28 }));
  const matVendScreen = trackMat(new THREE.MeshStandardMaterial({ color: '#e8f3fa', emissive: '#bfe3ff', emissiveIntensity: 0, roughness: 0.2 }));
  const matNeonPink = trackMat(new THREE.MeshStandardMaterial({ color: '#f06a9b', emissive: '#ff5291', emissiveIntensity: 0, roughness: 0.3 }));
  const matNeonCyan = trackMat(new THREE.MeshStandardMaterial({ color: '#5cc8e6', emissive: '#47c8f0', emissiveIntensity: 0, roughness: 0.3 }));
  const matContourGlow = trackMat(new THREE.MeshStandardMaterial({ color: '#d4c094', emissive: '#ffd078', emissiveIntensity: 0, roughness: 0.35, metalness: 0.2 }));
  const matShopStripGlow = trackMat(new THREE.MeshStandardMaterial({ color: '#ebe4d6', emissive: '#ffd280', emissiveIntensity: 0, roughness: 0.28 }));
  const aoMat = trackMat(new THREE.MeshBasicMaterial({ map: textures.contactShadow, transparent: true, opacity: 0.42, depthWrite: false }));
  const blockSectors: Array<{ holder: THREE.Group; cx: number; cz: number; r: number; isLandmark: boolean }> = [];
  const shopInteriors: Array<{ group: THREE.Group; cx: number; cz: number }> = [];
  const shopLightAnchors: ShopLightAnchor[] = [];
  const clearcoatMats = [matMirror, matOfficeGlass, matWindowGlassPane, matStorefrontGlass];

  let curRaw = new THREE.Group();
  let curAo = new THREE.Group();
  let curGlass = new THREE.Group();
  let curPass = new THREE.Group();
  let winCounter = 0;

  const beginBlock = (name: string) => {
    curRaw = new THREE.Group();
    curRaw.name = name;
    curAo = new THREE.Group();
    curGlass = new THREE.Group();
    curPass = new THREE.Group();
  };
  const endBlock = () => {
    const holder = new THREE.Group();
    holder.name = curRaw.name;
    holder.add(mergeGroupByMaterial(curRaw));
    if (curAo.children.length > 0) holder.add(mergeGroupByMaterial(curAo));
    if (curGlass.children.length > 0) holder.add(mergeGroupByMaterial(curGlass));
    while (curPass.children.length > 0) holder.add(curPass.children[0]);
    const box = new THREE.Box3().setFromObject(holder);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    blockSectors.push({
      holder,
      cx: center.x,
      cz: center.z,
      r: Math.hypot(size.x, size.z) * 0.5,
      isLandmark: holder.name === 'Block_B1_OfficeDistrict',
    });
    root.add(holder);
  };

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    cast = true,
    recv = true,
    rotY = 0,
    rotX = 0,
    rotZ = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rotY) m.rotation.y = rotY;
    if (rotX) m.rotation.x = rotX;
    if (rotZ) m.rotation.z = rotZ;
    m.castShadow = cast;
    m.receiveShadow = recv;
    curRaw.add(m);
    return m;
  };

  const addGlassSheet = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material = matStorefrontGlass) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    curGlass.add(m);
  };

  const addContactAO = (cx: number, cz: number, w: number, d: number) => {
    const ao = new THREE.Mesh(new THREE.PlaneGeometry(w + 3.4, d + 3.4), aoMat);
    ao.rotation.x = -Math.PI / 2;
    ao.position.set(cx, GY + 0.014, cz);
    curAo.add(ao);
    // Crisp tight perimeter shadow skirt right along building wall bases for grounded FPS contact AO
    const tightAo = new THREE.Mesh(new THREE.PlaneGeometry(w + 1.15, d + 1.15), aoMat);
    tightAo.rotation.x = -Math.PI / 2;
    tightAo.position.set(cx, GY + 0.017, cz);
    curAo.add(tightAo);
  };

  const addContourRing = (cx: number, y: number, cz: number, w: number, d: number) => {
    const t = 0.16;
    const h = 0.2;
    addBox(w + t, h, t, cx, y, cz + d / 2 + t * 0.5, matContourGlow, false, false);
    addBox(w + t, h, t, cx, y, cz - d / 2 - t * 0.5, matContourGlow, false, false);
    addBox(t, h, d + t, cx + w / 2 + t * 0.5, y, cz, matContourGlow, false, false);
    addBox(t, h, d + t, cx - w / 2 - t * 0.5, y, cz, matContourGlow, false, false);
  };

  /**
   * Architectural 3D Recessed See-Through Window:
   * - Deep 24cm outer jamb/lintel/sill frame catching sunlight & shadows
   * - Illuminated interior room depth + twin soft fabric curtains visible inside!
   * - Outer clearcoat diagonal-sheen transparent glass catching sky glare!
   */
  const addWindow = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    facing: 'N' | 'S' | 'E' | 'W',
    litBias = 0.88,
  ) => {
    winCounter++;
    const roll = ((winCounter * 37) % 100) / 100;
    const roomMat = roll < Math.max(0.86, litBias) ? matWindowRoomWarm : matWindowRoomSoft;
    const isZ = facing === 'N' || facing === 'S';
    const s = facing === 'S' || facing === 'E' ? 1 : -1;

    if (isZ) {
      // Top projecting stone lintel + bottom projecting stone sill + recessed dark casing
      addBox(w + 0.42, 0.16, 0.34, cx, cy + h / 2 + 0.14, cz + s * 0.14, matConcreteTrim);
      addBox(w + 0.46, 0.16, 0.38, cx, cy - h / 2 - 0.14, cz + s * 0.16, matConcreteTrim);
      addBox(0.14, h + 0.14, 0.24, cx - w / 2 - 0.06, cy, cz + s * 0.10, matFrame);
      addBox(0.14, h + 0.14, 0.24, cx + w / 2 + 0.06, cy, cz + s * 0.10, matFrame);
      // Center mullion cross bar
      addBox(0.06, h, 0.08, cx, cy, cz + s * 0.15, matFrame, false, false);
      // Warm illuminated interior room backdrop + twin side curtains
      addBox(w, h, 0.04, cx, cy, cz + s * 0.03, roomMat, false, false);
      addBox(w * 0.22, h * 0.92, 0.05, cx - w * 0.36, cy, cz + s * 0.08, matCurtain, false, false);
      addBox(w * 0.22, h * 0.92, 0.05, cx + w * 0.36, cy, cz + s * 0.08, matCurtain, false, false);
      // Outer crisp diagonal-sheen transparent glass pane!
      addGlassSheet(w, h, 0.03, cx, cy, cz + s * 0.175, matWindowGlassPane);
    } else {
      addBox(0.34, 0.16, w + 0.42, cx + s * 0.14, cy + h / 2 + 0.14, cz, matConcreteTrim);
      addBox(0.38, 0.16, w + 0.46, cx + s * 0.16, cy - h / 2 - 0.14, cz, matConcreteTrim);
      addBox(0.24, h + 0.14, 0.14, cx + s * 0.10, cy, cz - w / 2 - 0.06, matFrame);
      addBox(0.24, h + 0.14, 0.14, cx + s * 0.10, cy, cz + w / 2 + 0.06, matFrame);
      addBox(0.08, h, 0.06, cx + s * 0.15, cy, cz, matFrame, false, false);
      addBox(0.04, h, w, cx + s * 0.03, cy, cz, roomMat, false, false);
      addBox(0.05, h * 0.92, w * 0.22, cx + s * 0.08, cy, cz - w * 0.36, matCurtain, false, false);
      addBox(0.05, h * 0.92, w * 0.22, cx + s * 0.08, cy, cz + w * 0.36, matCurtain, false, false);
      addGlassSheet(0.03, h, w, cx + s * 0.175, cy, cz, matWindowGlassPane);
    }
  };

  /** Add a compact stylized indoor person (shopkeeper / barber / diner / customer) merged cleanly into the block! */
  const addIndoorPerson = (
    x: number,
    yBase: number,
    z: number,
    shirtMat: THREE.Material,
    seated = false,
  ) => {
    const legH = seated ? 0.42 : 0.72;
    addBox(0.28, legH, 0.22, x, yBase + legH / 2, z, matFrame, false, false);
    const torsoY = yBase + legH + 0.28;
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.28, 4, 8), shirtMat);
    torso.position.set(x, torsoY, z);
    curRaw.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), matSkin);
    head.position.set(x, torsoY + 0.36, z);
    curRaw.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58), matHairDark);
    hair.position.set(x, torsoY + 0.38, z);
    curRaw.add(hair);
  };

  /** Add rooftop mechanical life (AC condenser units, vent ducts, skylight hatch) so roofs NEVER look like bare cubes! */
  const addRoofDetails = (cx: number, roofY: number, cz: number, w: number, d: number, seed: number) => {
    const ox = ((seed % 3) - 1) * (w * 0.2);
    const oz = (((seed * 7) % 3) - 1) * (d * 0.18);
    // Twin AC condenser units + metal duct pipe
    addBox(1.5, 1.05, 0.95, cx + ox, roofY + 0.55, cz + oz, matAcUnit);
    addBox(1.5, 1.05, 0.95, cx + ox + 1.85, roofY + 0.55, cz + oz, matAcUnit);
    addBox(2.6, 0.36, 0.36, cx + ox + 0.9, roofY + 0.22, cz + oz - 0.8, matSteel);
    // Roof access penthouse / vent box
    addBox(2.8, 1.45, 2.2, cx - ox * 0.8, roofY + 0.72, cz - oz * 0.8, matConcreteTrim);
    addBox(3.0, 0.18, 2.4, cx - ox * 0.8, roofY + 1.5, cz - oz * 0.8, matRoofSlate);
  };

  const addSignboard = (
    title: string,
    subtitle: string,
    bgColor: string,
    textColor: string,
    borderColor: string,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    rotY: number,
  ) => {
    // Architectural thick metal signbox backing + twin top spotlight arms!
    const isEastWest = Math.abs(Math.sin(rotY)) > 0.7;
    addBox(isEastWest ? 0.26 : w + 0.22, h + 0.2, isEastWest ? w + 0.22 : 0.26, x, y, z, matFrame);

    const tex = createSignTexture(title, subtitle, bgColor, textColor, borderColor, w / Math.max(0.2, h));
    ownedTextures.push(tex);
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: '#ffe9c7',
        emissiveIntensity: 0.24,
        roughness: 0.42,
      }),
    );
    signMaterials.push(mat);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.28), mat);
    panel.position.set(x, y, z);
    panel.rotation.y = rotY;
    panel.castShadow = true;
    curPass.add(panel);
  };

  const addStripedAwning = (
    cx: number,
    y: number,
    cz: number,
    length: number,
    depth: number,
    facing: 'N' | 'S' | 'E' | 'W',
    stripeColorMat: THREE.Material = matAwningRed,
  ) => {
    const stripes = Math.max(4, Math.round(length / 0.72));
    const sw = length / stripes;
    const isZ = facing === 'N' || facing === 'S';
    const sign = facing === 'S' || facing === 'E' ? 1 : -1;
    const tilt = 0.36;
    for (let i = 0; i < stripes; i++) {
      const m = i % 2 === 0 ? stripeColorMat : matAwningCream;
      const offset = -length / 2 + (i + 0.5) * sw;
      if (isZ) {
        addBox(sw - 0.01, 0.07, depth, cx + offset, y, cz + sign * (depth * 0.45), m, true, true, 0, sign * tilt, 0);
      } else {
        addBox(depth, 0.07, sw - 0.01, cx + sign * (depth * 0.45), y, cz + offset, m, true, true, 0, 0, -sign * tilt);
      }
    }
  };

  const addBalcony = (
    cx: number,
    y: number,
    cz: number,
    w: number,
    proj: number,
    facing: 'N' | 'S' | 'E' | 'W',
  ) => {
    const isZ = facing === 'N' || facing === 'S';
    const s = facing === 'S' || facing === 'E' ? 1 : -1;
    const bx = isZ ? cx : cx + s * (proj / 2);
    const bz = isZ ? cz + s * (proj / 2) : cz;
    addBox(isZ ? w : proj, 0.18, isZ ? proj : w, bx, y, bz, matConcreteTrim);
    const railY = y + 0.92;
    if (isZ) {
      addBox(w, 0.06, 0.06, cx, railY, cz + s * (proj - 0.06), matIron);
      const posts = Math.max(3, Math.round(w / 0.8));
      for (let i = 0; i <= posts; i++) {
        addBox(0.04, 0.84, 0.04, cx - w / 2 + 0.06 + ((w - 0.12) * i) / posts, y + 0.48, cz + s * (proj - 0.06), matIron, false, false);
      }
      addBox(w * 0.4, 0.34, 0.32, cx + 0.2, y + 0.35, cz + s * (proj - 0.28), matPlanterGreen);
    } else {
      addBox(0.06, 0.06, w, cx + s * (proj - 0.06), railY, cz, matIron);
      const posts = Math.max(3, Math.round(w / 0.8));
      for (let i = 0; i <= posts; i++) {
        addBox(0.04, 0.84, 0.04, cx + s * (proj - 0.06), y + 0.48, cz - w / 2 + 0.06 + ((w - 0.12) * i) / posts, matIron, false, false);
      }
      addBox(0.32, 0.34, w * 0.4, cx + s * (proj - 0.28), y + 0.35, cz - 0.2, matPlanterGreen);
    }
  };

  /**
   * REBUILT HOLLOW-INTERIOR ARCHITECTURAL STREET SHOP:
   * - True hollowed-out 1F room (4.2m deep) with bright tiled floor, ceiling light strips, open doorway & crystal-clear glass
   * - Industry-specific indoor merchandise, counters, tables & visible shopkeepers/customers!
   * - 4 distinct roof silhouettes + corner pilasters + stone plinth + cornice ledges + 2F balconies/ACs + outdoor A-frame menu board!
   */
  let shopSeq = 0;
  const buildStreetShop = (opts: {
    cx: number;
    cz: number;
    w: number;
    d: number;
    h2: number;
    wallMat: THREE.Material;
    accentMat: THREE.Material;
    awningMat: THREE.Material;
    facing: 'N' | 'S' | 'E' | 'W';
    title: string;
    subtitle: string;
    signBg: string;
    signFg: string;
    signBorder: string;
    roofStyle: RoofStyle;
    interior: InteriorKind;
  }) => {
    shopSeq++;
    const { cx, cz, w, d, h2, wallMat, accentMat, awningMat, facing, roofStyle, interior } = opts;
    addContactAO(cx, cz, w + 1.8, d + 1.8);

    const h1 = 4.05;
    const totalH = h1 + h2;
    const isZ = facing === 'N' || facing === 'S';
    const s = facing === 'S' || facing === 'E' ? 1 : -1;
    const faceLen = isZ ? w : d;
    const depthSpan = isZ ? d : w;
    const rotY = facing === 'S' ? 0 : facing === 'N' ? Math.PI : facing === 'E' ? Math.PI / 2 : -Math.PI / 2;

    // 1. TRUE HOLLOW 1F SHOP ROOM (Open front, 4.4m visible interior depth!)
    const roomDepth = Math.min(depthSpan - 1.4, 5.2);
    const backWallT = depthSpan - roomDepth;
    const fx = isZ ? cx : cx + s * (w / 2);
    const fz = isZ ? cz + s * (d / 2) : cz;

    // Bright interior floor + bright warm glowing ceiling light panels
    addBox(w - 0.4, 0.14, d - 0.4, cx, GY + 0.07, cz, matInteriorFloor, false, true);
    if (isZ) {
      // Solid rear service core + left & right structural side walls + corner stone pilasters
      addBox(w, h1, backWallT, cx, GY + h1 / 2, cz - s * (d / 2 - backWallT / 2), wallMat);
      addBox(w - 1.4, h1 - 0.3, 0.12, cx, GY + h1 / 2, fz - s * (roomDepth - 0.08), matInteriorWall, false, true);
      addBox(0.7, h1, roomDepth, cx - w / 2 + 0.35, GY + h1 / 2, fz - s * (roomDepth / 2), wallMat);
      addBox(0.7, h1, roomDepth, cx + w / 2 - 0.35, GY + h1 / 2, fz - s * (roomDepth / 2), wallMat);
      // Glowing indoor ceiling light strips illuminating goods & people!
      addBox(w - 2.6, 0.1, 0.7, cx, GY + h1 - 0.18, fz - s * 1.4, matCeilingGlow, false, false);
      addBox(w - 2.6, 0.1, 0.7, cx, GY + h1 - 0.18, fz - s * 3.1, matCeilingGlow, false, false);
      // Corner pilasters & stone base plinth
      for (const sx of [-w / 2, w / 2]) {
        addBox(0.85, totalH + 0.3, 0.85, cx + sx, GY + totalH / 2, fz - s * 0.15, matConcreteTrim);
        addBox(0.85, totalH + 0.3, 0.85, cx + sx, GY + totalH / 2, cz - s * (d / 2 - 0.15), matConcreteTrim);
      }
      // Open doorway center gap (2.4m wide!) + flanking ultra-clear diagonal-sheen display glass!
      const sideGlassW = Math.max(1.8, (w - 4.4) / 2);
      const leftGx = cx - 1.2 - sideGlassW / 2;
      const rightGx = cx + 1.2 + sideGlassW / 2;
      addBox(sideGlassW, 0.55, 0.32, leftGx, GY + 0.28, fz - s * 0.16, matStonePlinth);
      addBox(sideGlassW, 0.55, 0.32, rightGx, GY + 0.28, fz - s * 0.16, matStonePlinth);
      addGlassSheet(sideGlassW, 2.95, 0.06, leftGx, GY + 2.02, fz - s * 0.12);
      addGlassSheet(sideGlassW, 2.95, 0.06, rightGx, GY + 2.02, fz - s * 0.12);
      // Door frame + mullions
      addBox(0.14, 3.45, 0.24, cx - 1.2, GY + 1.78, fz - s * 0.12, matFrame);
      addBox(0.14, 3.45, 0.24, cx + 1.2, GY + 1.78, fz - s * 0.12, matFrame);
      addBox(w - 1.2, 0.22, 0.28, cx, GY + 3.55, fz - s * 0.12, matFrame);
    } else {
      addBox(backWallT, h1, d, cx - s * (w / 2 - backWallT / 2), GY + h1 / 2, cz, wallMat);
      addBox(0.12, h1 - 0.3, d - 1.4, fx - s * (roomDepth - 0.08), GY + h1 / 2, cz, matInteriorWall, false, true);
      addBox(roomDepth, h1, 0.7, fx - s * (roomDepth / 2), GY + h1 / 2, cz - d / 2 + 0.35, wallMat);
      addBox(roomDepth, h1, 0.7, fx - s * (roomDepth / 2), GY + h1 / 2, cz + d / 2 - 0.35, wallMat);
      addBox(0.7, 0.1, d - 2.6, fx - s * 1.4, GY + h1 - 0.18, cz, matCeilingGlow, false, false);
      addBox(0.7, 0.1, d - 2.6, fx - s * 3.1, GY + h1 - 0.18, cz, matCeilingGlow, false, false);
      for (const sz of [-d / 2, d / 2]) {
        addBox(0.85, totalH + 0.3, 0.85, fx - s * 0.15, GY + totalH / 2, cz + sz, matConcreteTrim);
        addBox(0.85, totalH + 0.3, 0.85, cx - s * (w / 2 - 0.15), GY + totalH / 2, cz + sz, matConcreteTrim);
      }
      const sideGlassW = Math.max(1.8, (d - 4.4) / 2);
      const leftGz = cz - 1.2 - sideGlassW / 2;
      const rightGz = cz + 1.2 + sideGlassW / 2;
      addBox(0.32, 0.55, sideGlassW, fx - s * 0.16, GY + 0.28, leftGz, matStonePlinth);
      addBox(0.32, 0.55, sideGlassW, fx - s * 0.16, GY + 0.28, rightGz, matStonePlinth);
      addGlassSheet(0.06, 2.95, sideGlassW, fx - s * 0.12, GY + 2.02, leftGz);
      addGlassSheet(0.06, 2.95, sideGlassW, fx - s * 0.12, GY + 2.02, rightGz);
      addBox(0.24, 3.45, 0.14, fx - s * 0.12, GY + 1.78, cz - 1.2, matFrame);
      addBox(0.24, 3.45, 0.14, fx - s * 0.12, GY + 1.78, cz + 1.2, matFrame);
      addBox(0.28, 0.22, d - 1.2, fx - s * 0.12, GY + 3.55, cz, matFrame);
    }

    // Doorframe threshold grounded contact AO strip (shared aoMat -> 0 extra Draw Calls)
    const doorAo = new THREE.Mesh(new THREE.PlaneGeometry(isZ ? 3.2 : 1.7, isZ ? 1.7 : 3.2), aoMat);
    doorAo.rotation.x = -Math.PI / 2;
    doorAo.position.set(isZ ? cx : fx + s * 0.2, GY + 0.02, isZ ? fz + s * 0.2 : cz);
    curAo.add(doorAo);

    // 2. BESPOKE 1F INTERIOR MERCHANDISE, COUNTERS & PEOPLE (Split into cullable layer for >45m FPS savings!)
    const prevRaw = curRaw;
    const prevGlass = curGlass;
    const shopInteriorRaw = new THREE.Group();
    const shopInteriorGlass = new THREE.Group();
    curRaw = shopInteriorRaw;
    curGlass = shopInteriorGlass;

    const placeInRoom = (along: number, depthIn: number): [number, number] =>
      isZ ? [cx + along, fz - s * depthIn] : [fx - s * depthIn, cz + along];
    const spanHalf = Math.max(2.5, faceLen / 2 - 2.0);
    const goodsCycle = [matGoodsRed, matGoodsBlue, matGoodsYellow, matGoodsGreen, matGoodsPink];

    // Cashier / service counter toward back wall + staff member behind it!
    const [cntX, cntZ] = placeInRoom(-spanHalf * 0.42, Math.min(roomDepth - 1.3, 3.2));
    addBox(isZ ? 3.2 : 0.9, 1.05, isZ ? 0.9 : 3.2, cntX, GY + 0.65, cntZ, matWood);
    const [stfX, stfZ] = placeInRoom(-spanHalf * 0.42, Math.min(roomDepth - 0.65, 3.9));
    addIndoorPerson(stfX, GY + 0.14, stfZ, goodsCycle[shopSeq % goodsCycle.length], false);

    if (interior === 'barber') {
      // Wall mirrors + 3 red leather swivel chairs + barber & seated client!
      for (const a of [-spanHalf * 0.55, 0, spanHalf * 0.55]) {
        const [mx, mz] = placeInRoom(a, Math.min(roomDepth - 0.25, 4.3));
        addBox(isZ ? 1.4 : 0.1, 1.8, isZ ? 0.1 : 1.4, mx, GY + 1.85, mz, matMirror, false, false);
        const [chX, chZ] = placeInRoom(a, Math.min(roomDepth - 1.5, 2.7));
        addBox(0.75, 0.55, 0.75, chX, GY + 0.45, chZ, matGoodsRed);
        addBox(0.75, 0.55, 0.18, chX, GY + 0.85, chZ, matGoodsRed);
      }
      const [custX, custZ] = placeInRoom(spanHalf * 0.55, Math.min(roomDepth - 1.5, 2.7));
      addIndoorPerson(custX, GY + 0.3, custZ, matGoodsBlue, true);
      const [barbX, barbZ] = placeInRoom(spanHalf * 0.35, 1.8);
      addIndoorPerson(barbX, GY + 0.14, barbZ, matGoodsWhite, false);
    } else if (interior === 'baby' || interior === 'pharmacy' || interior === 'hardware') {
      // Bright stocked merchandise shelves lined with colorful product boxes + browsing shopper!
      const shelfCols = interior === 'pharmacy' ? [matGoodsGreen, matGoodsWhite, matGoodsBlue] : goodsCycle;
      for (let i = 0; i < 3; i++) {
        const along = -spanHalf * 0.6 + i * (spanHalf * 0.6);
        const [shX, shZ] = placeInRoom(along, 1.75);
        addBox(isZ ? 2.4 : 0.65, 1.85, isZ ? 0.65 : 2.4, shX, GY + 1.05, shZ, matGoodsWhite);
        for (let k = -1; k <= 1; k++) {
          const [gx, gz] = placeInRoom(along + k * 0.65, 1.75);
          addBox(0.45, 0.36, 0.45, gx, GY + 1.55, gz, shelfCols[(i + k + 3) % shelfCols.length], false, false);
          addBox(0.45, 0.36, 0.45, gx, GY + 2.08, gz, shelfCols[(i + k + 4) % shelfCols.length], false, false);
        }
      }
      const [cusX, cusZ] = placeInRoom(spanHalf * 0.45, 1.15);
      addIndoorPerson(cusX, GY + 0.14, cusZ, matGoodsPink, false);
    } else if (interior === 'bakery') {
      // Glowing glass pastry counter + colorful miniature cakes + browsing customer!
      for (const a of [-spanHalf * 0.45, spanHalf * 0.45]) {
        const [dx, dz] = placeInRoom(a, 1.55);
        addBox(isZ ? 3.2 : 1.0, 0.95, isZ ? 1.0 : 3.2, dx, GY + 0.6, dz, matWood);
        addGlassSheet(isZ ? 3.1 : 0.95, 0.72, isZ ? 0.95 : 3.1, dx, GY + 1.4, dz);
        for (let k = -1; k <= 1; k++) {
          const [kx, kz] = placeInRoom(a + k * 0.85, 1.55);
          const ck = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.32, 8), goodsCycle[(k + 3) % goodsCycle.length]);
          ck.position.set(kx, GY + 1.24, kz);
          curRaw.add(ck);
        }
      }
      const [cusX, cusZ] = placeInRoom(0.4, 1.2);
      addIndoorPerson(cusX, GY + 0.14, cusZ, matGoodsYellow, false);
    } else if (interior === 'food') {
      // Steaming stainless steel soup cauldron counter + indoor dining tables & seated diners!
      const [potX, potZ] = placeInRoom(-spanHalf * 0.42, Math.min(roomDepth - 1.3, 3.0));
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.42, 0.48, 10), matSteel);
      pot.position.set(potX, GY + 1.38, potZ);
      curRaw.add(pot);
      for (const a of [0.1, spanHalf * 0.58]) {
        const [tx, tz] = placeInRoom(a, 1.65);
        addBox(1.4, 0.1, 1.4, tx, GY + 0.84, tz, matWood);
        addBox(0.18, 0.72, 0.18, tx, GY + 0.46, tz, matIron);
        const [dx, dz] = placeInRoom(a + 0.65, 1.65);
        addIndoorPerson(dx, GY + 0.18, dz, goodsCycle[(shopSeq + 2) % goodsCycle.length], true);
      }
    } else {
      // Print / Retail / Lottery / Pawn / Pet / Books / Express: display shelves + counter + customer
      const [shX, shZ] = placeInRoom(spanHalf * 0.48, 1.9);
      addBox(isZ ? 2.8 : 0.85, 1.65, isZ ? 0.85 : 2.8, shX, GY + 0.95, shZ, interior === 'print' ? matAcUnit : matWood);
      addBox(isZ ? 2.2 : 0.5, 0.45, isZ ? 0.5 : 2.2, shX, GY + 1.95, shZ, goodsCycle[shopSeq % goodsCycle.length], false, false);
      const [cusX, cusZ] = placeInRoom(0.2, 1.45);
      addIndoorPerson(cusX, GY + 0.14, cusZ, goodsCycle[(shopSeq + 1) % goodsCycle.length], false);
    }

    // Restore block exterior batch targets and mount merged interior layer into cullable list
    curRaw = prevRaw;
    curGlass = prevGlass;
    const interiorHolder = new THREE.Group();
    if (shopInteriorRaw.children.length > 0) interiorHolder.add(mergeGroupByMaterial(shopInteriorRaw));
    if (shopInteriorGlass.children.length > 0) interiorHolder.add(mergeGroupByMaterial(shopInteriorGlass));
    curPass.add(interiorHolder);
    shopInteriors.push({ group: interiorHolder, cx, cz });

    // Outdoor street-life A-frame wooden menu/promo board beside entrance!
    const [afX, afZ] = isZ ? [cx + 2.0, fz + s * 1.15] : [fx + s * 1.15, cz + 2.0];
    addBox(0.68, 1.05, 0.08, afX, GY + 0.54, afZ, matWood, true, true, rotY, 0.18, 0);
    addBox(0.68, 1.05, 0.08, afX + (isZ ? 0 : -s * 0.25), GY + 0.54, afZ + (isZ ? -s * 0.25 : 0), matWood, true, true, rotY, -0.18, 0);

    // 3. 2F UPPER VOLUME + ARCHITECTURAL CORNICE + 4 DISTINCT ROOF SILHOUETTES (NO MORE FLAT CUBES!)
    const y2Center = GY + h1 + h2 / 2;
    const isTerrace = roofStyle === 'terrace_balcony';
    if (isTerrace) {
      // Stepped-back 2F volume leaving a lively front balcony terrace with wood pergola & railing!
      const setBack = 2.6;
      if (isZ) {
        addBox(w, h2, d - setBack, cx, y2Center, cz - s * (setBack / 2), wallMat);
        addBox(w, 0.95, 0.14, cx, GY + h1 + 0.65, fz - s * 0.22, matIron);
        for (let px = -w / 2 + 1.5; px <= w / 2 - 1.5; px += 2.6) {
          addBox(0.14, 2.5, 0.14, cx + px, GY + h1 + 1.35, fz - s * 0.35, matWood);
        }
        addBox(w - 1.8, 0.16, 2.2, cx, GY + h1 + 2.62, fz - s * 1.25, matWood);
      } else {
        addBox(w - setBack, h2, d, cx - s * (setBack / 2), y2Center, cz, wallMat);
        addBox(0.14, 0.95, d, fx - s * 0.22, GY + h1 + 0.65, cz, matIron);
        for (let pz = -d / 2 + 1.5; pz <= d / 2 - 1.5; pz += 2.6) {
          addBox(0.14, 2.5, 0.14, fx - s * 0.35, GY + h1 + 1.35, cz + pz, matWood);
        }
        addBox(2.2, 0.16, d - 1.8, fx - s * 1.25, GY + h1 + 2.62, cz, matWood);
      }
      addBox(w + 0.3, 0.28, d - (isZ ? setBack : 0) + 0.3, cx - (isZ ? 0 : s * (setBack / 2)), GY + totalH + 0.14, cz - (isZ ? s * (setBack / 2) : 0), matRoofSlate);
    } else {
      addBox(w, h2, d, cx, y2Center, cz, wallMat);
    }

    // Projecting 1F/2F cornice belt & accent band
    addBox(w + 0.65, 0.38, d + 0.65, cx, GY + h1 + 0.12, cz, matConcreteTrim);
    addBox(w + 0.42, 0.45, d + 0.42, cx, GY + h1 + 0.48, cz, accentMat);

    // 4 Architectural Roof Silhouettes + Mechanical Roof Props!
    if (roofStyle === 'pitched_eaves') {
      const tileMat = shopSeq % 2 === 0 ? matRoofHotpot : matRoofTileRed;
      const slopeAng = 0.38;
      if (isZ) {
        addBox(w + 1.6, 0.26, d * 0.64, cx, GY + totalH + 1.25, cz + d * 0.26, tileMat, true, true, 0, slopeAng, 0);
        addBox(w + 1.6, 0.26, d * 0.64, cx, GY + totalH + 1.25, cz - d * 0.26, tileMat, true, true, 0, -slopeAng, 0);
        addBox(w + 1.8, 0.34, 0.42, cx, GY + totalH + 2.48, cz, tileMat);
      } else {
        addBox(w * 0.64, 0.26, d + 1.6, cx + w * 0.26, GY + totalH + 1.25, cz, tileMat, true, true, 0, 0, -slopeAng);
        addBox(w * 0.64, 0.26, d + 1.6, cx - w * 0.26, GY + totalH + 1.25, cz, tileMat, true, true, 0, 0, slopeAng);
        addBox(0.42, 0.34, d + 1.8, cx, GY + totalH + 2.48, cz, tileMat);
      }
      addBox(0.95, 1.8, 0.95, cx + w * 0.22, GY + totalH + 2.1, cz - d * 0.18, matBrick);
    } else if (roofStyle === 'stepped_parapet') {
      // Crisp stepped European/Chengdu parapet wall with raised center pediment & roof AC/vent units!
      addBox(w + 0.55, 0.85, 0.5, cx, GY + totalH + 0.42, cz + d / 2, wallMat);
      addBox(w + 0.55, 0.85, 0.5, cx, GY + totalH + 0.42, cz - d / 2, wallMat);
      addBox(0.5, 0.85, d + 0.55, cx + w / 2, GY + totalH + 0.42, cz, wallMat);
      addBox(0.5, 0.85, d + 0.55, cx - w / 2, GY + totalH + 0.42, cz, wallMat);
      addBox(w + 0.82, 0.22, d + 0.82, cx, GY + totalH + 0.86, cz, matConcreteTrim);
      // Raised stepped center crown on front facade
      if (isZ) {
        addBox(w * 0.46, 0.95, 0.58, cx, GY + totalH + 1.28, fz, wallMat);
        addBox(w * 0.50, 0.2, 0.72, cx, GY + totalH + 1.82, fz, matConcreteTrim);
      } else {
        addBox(0.58, 0.95, d * 0.46, fx, GY + totalH + 1.28, cz, wallMat);
        addBox(0.72, 0.2, d * 0.50, fx, GY + totalH + 1.82, cz, matConcreteTrim);
      }
      addRoofDetails(cx, GY + totalH, cz, w, d, shopSeq);
    } else if (roofStyle === 'monopitch_modern') {
      // Angled cantilevered modern shed roof with wide timber-clad eaves!
      addBox(w + 1.6, 0.34, d + 1.6, cx, GY + totalH + 0.85, cz, matRoofSlate, true, true, 0, isZ ? -s * 0.14 : 0, isZ ? 0 : s * 0.14);
      addBox(w + 1.2, 0.16, d + 1.2, cx, GY + totalH + 0.65, cz, matWood, true, true, 0, isZ ? -s * 0.14 : 0, isZ ? 0 : s * 0.14);
      addRoofDetails(cx, GY + totalH + 0.7, cz, w * 0.7, d * 0.7, shopSeq + 3);
    } else {
      addRoofDetails(cx - (isZ ? 0 : s * 1.3), GY + totalH + 0.15, cz - (isZ ? s * 1.3 : 0), w * 0.7, d * 0.7, shopSeq + 5);
    }

    // Striped awning + under-awning warm shopfront LED strip + 2F see-through recessed windows
    addStripedAwning(fx + (isZ ? 0 : s * 0.12), GY + 3.65, fz + (isZ ? s * 0.12 : 0), faceLen - 1.8, 1.75, facing, awningMat);
    if (isZ) {
      addBox(faceLen - 2.0, 0.12, 0.16, cx, GY + 3.45, fz + s * 0.42, matShopStripGlow, false, false);
      shopLightAnchors.push({ x: cx, z: fz + s * 2.2, span: Math.min(faceLen + 1.5, 16) });
    } else {
      addBox(0.16, 0.12, faceLen - 2.0, fx + s * 0.42, GY + 3.45, cz, matShopStripGlow, false, false);
      shopLightAnchors.push({ x: fx + s * 2.2, z: cz, span: Math.min(faceLen + 1.5, 16) });
    }

    const wCount = Math.max(2, Math.floor((faceLen - 3) / 4.2));
    const winFaceCoord = isTerrace ? (isZ ? fz - s * 2.6 : fx - s * 2.6) : isZ ? fz : fx;
    for (let i = 0; i < wCount; i++) {
      const off = -((wCount - 1) * 3.8) / 2 + i * 3.8;
      if (isZ) {
        addWindow(cx + off, GY + h1 + h2 * 0.52, winFaceCoord, 2.2, 1.75, facing, 0.82);
      } else {
        addWindow(winFaceCoord, GY + h1 + h2 * 0.52, cz + off, 2.2, 1.75, facing, 0.82);
      }
    }
    if (!isTerrace && shopSeq % 2 === 0) {
      addBalcony(isZ ? cx : fx, GY + h1 + 0.35, isZ ? fz : cz, Math.min(faceLen * 0.42, 6.2), 1.15, facing);
    }

    // Backlit thick signbox + side projecting blade sign (竖向刀牌)!
    const signW = Math.min(faceLen - 2.4, 7.6);
    addSignboard(
      opts.title,
      opts.subtitle,
      opts.signBg,
      opts.signFg,
      opts.signBorder,
      signW,
      1.35,
      fx + (isZ ? 0 : s * 0.36),
      GY + 4.45,
      fz + (isZ ? s * 0.36 : 0),
      rotY,
    );
    // Projecting vertical blade sign on corner
    const bladeX = isZ ? cx + w / 2 - 0.35 : fx + s * 0.85;
    const bladeZ = isZ ? fz + s * 0.85 : cz + d / 2 - 0.35;
    addBox(isZ ? 0.14 : 1.1, 2.3, isZ ? 1.1 : 0.14, bladeX, GY + 5.8, bladeZ, accentMat);
  };

  // =========================================================================
  // BLOCK B1 (NW: x -146..-62, z -146..-62) — 12F 写字楼 + 图文打印 + 轻食小吃 + 雕塑广场
  // =========================================================================
  beginBlock('Block_B1_OfficeDistrict');
  (() => {
    const tx = -119;
    const tz = -117;
    addContactAO(tx, tz, 44, 42);
    // Hollow bright double-height glass office lobby!
    addBox(42, 10.5, 38, tx, GY + 5.25, tz, matOfficeFrame);
    addBox(36, 6.2, 39.0, tx, GY + 3.6, tz, matInteriorWall, false, false);
    addGlassSheet(37, 6.6, 39.4, tx, GY + 3.6, tz, matStorefrontGlass);
    addIndoorPerson(tx - 6, GY + 0.14, tz + 19.6, matGoodsBlue, false);
    addIndoorPerson(tx + 5, GY + 0.14, tz + 19.6, matGoodsRed, false);
    addBox(16.0, 0.48, 5.2, tx, GY + 5.6, tz + 21.2, matCinemaAccent);
    addBox(15.2, 0.12, 0.16, tx, GY + 5.34, tz + 23.6, matShopStripGlow, false, false);
    shopLightAnchors.push({ x: tx, z: tz + 22.8, span: 15 });
    addSignboard('天府科创中心 · TOWER', '5A 现代写字楼 / 共享办公', '#1b2c3d', '#f2f7fc', '#5fa8db', 11.0, 1.8, tx, GY + 6.9, tz + 19.3, 0);

    const mainH = 38.5;
    addBox(28, mainH, 26, tx - 5, GY + mainH / 2, tz - 3, matOfficeGlass);
    for (let fy = 12; fy <= mainH; fy += 3.2) {
      addBox(28.6, 0.42, 26.6, tx - 5, GY + fy, tz - 3, matOfficeFrame);
    }
    for (let fx = -13; fx <= 13; fx += 3.25) {
      addBox(0.28, mainH - 10, 26.8, tx - 5 + fx, GY + mainH / 2 + 5, tz - 3, matOfficeFrame);
    }
    for (let fz = -12; fz <= 12; fz += 3.25) {
      addBox(28.8, mainH - 10, 0.28, tx - 5, GY + mainH / 2 + 5, tz - 3 + fz, matOfficeFrame);
    }
    addBox(14, 26.0, 22, tx + 14, GY + 13.0, tz + 4, matOfficeGlass);
    for (let fy = 12; fy <= 26; fy += 3.2) {
      addBox(14.6, 0.42, 22.6, tx + 14, GY + fy, tz + 4, matOfficeFrame);
    }
    addBox(29.0, 1.4, 27.0, tx - 5, GY + mainH + 0.7, tz - 3, matOfficeFrame);
    addContourRing(tx - 5, GY + mainH + 1.38, tz - 3, 29.0, 27.0);
    addContourRing(tx + 14, GY + 26.25, tz + 4, 14.5, 22.5);
    addContourRing(tx, GY + 10.65, tz, 42.2, 38.2);
    const heliPad = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 7.2, 0.4, 20), matRoofSlate);
    heliPad.position.set(tx - 5, GY + mainH + 1.5, tz - 3);
    heliPad.receiveShadow = true;
    curRaw.add(heliPad);
    addBox(1.0, 0.08, 6.2, tx - 7.4, GY + mainH + 1.74, tz - 3, matAwningCream, false, false);
    addBox(1.0, 0.08, 6.2, tx - 2.6, GY + mainH + 1.74, tz - 3, matAwningCream, false, false);
    addBox(5.6, 0.08, 1.0, tx - 5, GY + mainH + 1.74, tz - 3, matAwningCream, false, false);

    buildStreetShop({
      cx: -77, cz: -128, w: 24, d: 18, h2: 3.4,
      wallMat: matConvWall, accentMat: matHardwareBlue, awningMat: matHardwareBlue, facing: 'E',
      title: '极速图文打印', subtitle: '高清彩打 · 工程蓝图 · 标书装订',
      signBg: '#1c3e63', signFg: '#ffffff', signBorder: '#69b4f0',
      roofStyle: 'monopitch_modern', interior: 'print',
    });
    buildStreetShop({
      cx: -77, cz: -104, w: 24, d: 18, h2: 3.4,
      wallMat: matCafeWall, accentMat: matAwningOrange, awningMat: matAwningOrange, facing: 'E',
      title: '轻食能量 · 快捷小吃', subtitle: '沙拉三明治 · 现磨美式',
      signBg: '#4d3221', signFg: '#fcedd2', signBorder: '#e39a54',
      roofStyle: 'terrace_balcony', interior: 'food',
    });

    addBox(24, 0.25, 12, -104, GY + 0.14, -76, matStonePlinth);
    const pool = new THREE.Mesh(new THREE.BoxGeometry(22, 0.12, 10), matWaterFeature);
    pool.position.set(-104, GY + 0.28, -76);
    curPass.add(pool);
    const sc1 = new THREE.Mesh(new THREE.OctahedronGeometry(2.8, 0), matMallGold);
    sc1.scale.set(0.7, 1.8, 0.7);
    sc1.position.set(-104, GY + 4.2, -76);
    sc1.rotation.set(0.3, 0.6, 0.2);
    sc1.castShadow = true;
    curRaw.add(sc1);
  })();
  endBlock();

  // =========================================================================
  // BLOCK B2 (N: x -44..+44, z -146..-62) — 4F 万象汇商场 + 太平洋 IMAX 电影院 + 法式蛋糕店
  // =========================================================================
  beginBlock('Block_B2_MallAndCinema');
  (() => {
    const mx = -16;
    const mz = -114;
    addContactAO(mx, mz, 52, 52);
    addBox(50, 14.5, 48, mx, GY + 7.25, mz, matMallWall);
    addBox(44, 6.4, 38, mx, GY + 17.7, mz - 3, matMallWall);
    for (const fy of [5.0, 9.6, 14.5]) {
      addBox(50.8, 0.48, 48.8, mx, GY + fy, mz, matMallGold);
    }
    addContourRing(mx, GY + 14.8, mz, 50.8, 48.8);
    addContourRing(mx, GY + 20.95, mz - 3, 44.2, 38.2);
    shopLightAnchors.push({ x: mx + 6, z: mz + 28.5, span: 16 });
    shopLightAnchors.push({ x: mx - 14.5, z: mz + 26.2, span: 13 });
    // Panoramic illuminated reflective display windows on Mall wings!
    for (const [wy, wh] of [[2.5, 3.6], [7.3, 3.0], [12.0, 3.0]]) {
      addBox(16.0, wh, 0.12, mx - 14.5, GY + wy, mz + 24.06, matWindowRoomWarm, false, false);
      addGlassSheet(16.0, wh, 0.08, mx - 14.5, GY + wy, mz + 24.16, matWindowGlassPane);
      addBox(8.5, wh, 0.12, mx + 18.2, GY + wy, mz + 24.06, matWindowRoomWarm, false, false);
      addGlassSheet(8.5, wh, 0.08, mx + 18.2, GY + wy, mz + 24.16, matWindowGlassPane);
      addBox(0.24, wh, 38.0, mx - 25.08, GY + wy, mz, matOfficeGlass, false, false);
    }
    for (let rx = -22; rx <= -6; rx += 4.0) addBox(0.22, 14.2, 0.34, mx + rx, GY + 7.2, mz + 24.18, matFrame);
    for (let rz = -18; rz <= 18; rz += 4.5) addBox(0.34, 14.2, 0.22, mx - 25.18, GY + 7.2, mz + rz, matFrame);

    // 2F curved glass entrance atrium neatly capped below the cantilevered LED crown (y=9.6m, zero clipping!)
    const atrGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 11.5, 9.2, 18, 1, false, -Math.PI * 0.38, Math.PI * 0.76),
      matStorefrontGlass,
    );
    atrGlass.position.set(mx + 6, GY + 4.7, mz + 16);
    curPass.add(atrGlass);
    for (let a = -0.34; a <= 0.35; a += 0.17) {
      const ang = a * Math.PI;
      addBox(0.24, 9.4, 0.24, mx + 6 + Math.sin(ang) * 11.6, GY + 4.7, mz + 16 + Math.cos(ang) * 11.6, matFrame);
    }
    const atrMidDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(10.6, 10.6, 0.36, 16, 1, false, -Math.PI * 0.36, Math.PI * 0.72),
      matInteriorWall,
    );
    atrMidDeck.position.set(mx + 6, GY + 4.8, mz + 16);
    curRaw.add(atrMidDeck);
    const atrRoofCap = new THREE.Mesh(
      new THREE.CylinderGeometry(11.8, 11.8, 0.42, 18, 1, false, -Math.PI * 0.39, Math.PI * 0.78),
      matMallGold,
    );
    atrRoofCap.position.set(mx + 6, GY + 9.45, mz + 16);
    curRaw.add(atrRoofCap);
    addBox(1.8, 0.35, 9.2, mx + 6, GY + 4.8, mz + 21, matCinemaAccent, true, true, 0, 0.52, 0);

    // 成都春熙/太古里风：万象汇南立面冠顶香槟金悬挑巨幕架构 (y=10.5..22.0m 越过前方蛋糕坊, 承托 31.6×10.9m 荣耀巨幕)
    const billY = 16.25;
    const billZ = mz + 24.65; // -89.35
    addBox(34.6, 12.6, 1.3, mx, billY, billZ, matMallGold);
    addBox(32.6, 11.4, 0.45, mx, billY, billZ + 0.52, matCinemaAccent);
    // Sweeping cantilevered lower soffit deck & structural truss ribs
    addBox(36.2, 0.65, 2.4, mx, billY - 6.35, billZ + 0.35, matMallGold);
    addBox(36.2, 0.55, 2.0, mx, billY + 6.35, billZ + 0.25, matMallGold);
    for (const sx of [-13.5, -4.5, 4.5, 13.5]) {
      addBox(0.55, 1.8, 2.2, mx + sx, billY - 7.1, billZ - 0.35, matFrame);
    }
    // Twin vertical architectural light fins & warm neon edge trims flanking the giant screen
    for (const side of [-1, 1]) {
      addBox(0.95, 13.4, 1.8, mx + side * 17.4, billY, billZ + 0.25, matCinemaAccent);
      addBox(0.24, 12.6, 0.24, mx + side * 17.95, billY, billZ + 1.05, matNeonCyan, false, false);
    }
    addBox(34.0, 0.18, 0.22, mx, billY - 6.08, billZ + 1.52, matNeonPink, false, false);
    addBox(34.0, 0.18, 0.22, mx, billY + 6.08, billZ + 1.25, matNeonCyan, false, false);
    // Elevated MixC crown signboard above the Honor Billboard (stately 18.0×2.6m with exact 1:1 pixel ratio)
    for (const px of [-7.0, 7.0]) {
      addBox(0.36, 2.2, 0.36, mx + px, billY + 7.45, billZ + 0.35, matFrame);
    }
    addBox(19.0, 3.0, 0.55, mx, billY + 8.2, billZ + 0.35, matCinemaAccent);
    addSignboard('锦城万象汇 · 蓉城荣耀之眼', 'MIXC · COMMUNITY HONOR BILLBOARD', '#1d2433', '#fce7b8', '#e5b869', 18.0, 2.6, mx, billY + 8.2, billZ + 0.68, 0);
    for (let cx = -30; cx <= -6; cx += 6) addBox(3.8, 2.2, 3.8, cx, GY + 22.0, mz - 14, matAcUnit);

    // 太平洋 IMAX 电影院
    const cx = 28;
    const cz = -114;
    addContactAO(cx, cz, 28, 50);
    addBox(26, 15.5, 46, cx, GY + 7.75, cz, matCinemaStone);
    addBox(26.8, 0.55, 46.8, cx, GY + 15.65, cz, matCinemaAccent);
    addContourRing(cx, GY + 15.96, cz, 26.8, 46.8);
    shopLightAnchors.push({ x: cx, z: cz + 25.6, span: 16 });
    for (let sz = -130; sz <= -98; sz += 10) addBox(20, 2.4, 7.2, cx, GY + 16.8, sz, matCinemaAccent, true, true, 0, 0.24, 0);
    addBox(22, 0.65, 4.2, cx, GY + 5.2, cz + 24.8, matCinemaAccent);
    addBox(21.4, 0.14, 0.14, cx, GY + 5.55, cz + 26.85, matNeonCyan, false, false);
    addBox(21.4, 0.14, 0.14, cx, GY + 4.85, cz + 26.85, matNeonPink, false, false);
    addSignboard('太平洋 IMAX 影城', '巨幕电影 · 杜比全景声', '#1a2233', '#f7e5b7', '#e6a04c', 12.5, 2.1, cx, GY + 7.2, cz + 23.35, 0);
    const posterXs = [cx - 8.4, cx - 2.8, cx + 2.8, cx + 8.4];
    posterXs.forEach((px, pIdx) => {
      addBox(3.4, 4.0, 0.28, px, GY + 2.4, cz + 23.1, matFrame);
      const pTex = createMoviePosterTexture(pIdx);
      ownedTextures.push(pTex);
      const pMat = trackMat(
        new THREE.MeshPhysicalMaterial({
          map: pTex, emissiveMap: pTex, emissive: '#ffffff', emissiveIntensity: 0.28,
          roughness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.04,
        }),
      );
      signMaterials.push(pMat);
      const poster = new THREE.Mesh(new THREE.BoxGeometry(2.9, 3.55, 0.1), pMat);
      poster.position.set(px, GY + 2.4, cz + 23.24);
      curPass.add(poster);
    });

    // 法式精致蛋糕烘焙坊 (Hollow 1F bakery + glowing glass cake counter + baker + stepped parapet!)
    buildStreetShop({
      cx: -24, cz: -72, w: 32, d: 14, h2: 3.4,
      wallMat: matCafeWall, accentMat: matAwningGreen, awningMat: matAwningGreen, facing: 'S',
      title: '甜心法式蛋糕坊', subtitle: '手工慕斯 · 生日定制蛋糕',
      signBg: '#2e4736', signFg: '#fcedd2', signBorder: '#c9a362',
      roofStyle: 'stepped_parapet', interior: 'bakery',
    });
  })();
  endBlock();

  // =========================================================================
  // BLOCK B3 (NE: x +62..+146, z -146..-62) — 雕塑现代音乐厅 + 竹韵茶社 + 书店花店
  // =========================================================================
  beginBlock('Block_B3_ConcertCulturalPlaza');
  (() => {
    const hx = 88;
    const hz = -117;
    addContactAO(hx, hz, 50, 44);
    addBox(50, 1.4, 44, hx, GY + 0.7, hz, matStonePlinth);
    const rPoolL = new THREE.Mesh(new THREE.BoxGeometry(14, 0.14, 6), matWaterFeature);
    rPoolL.position.set(hx - 15, GY + 1.45, hz + 18);
    const rPoolR = new THREE.Mesh(new THREE.BoxGeometry(14, 0.14, 6), matWaterFeature);
    rPoolR.position.set(hx + 15, GY + 1.45, hz + 18);
    curPass.add(rPoolL, rPoolR);

    addBox(36, 13.5, 28, hx, GY + 8.1, hz - 2, matWindowRoomWarm);
    addGlassSheet(40, 13.0, 32, hx, GY + 7.9, hz - 2, matStorefrontGlass);

    for (let cx = -19; cx <= 19; cx += 3.8) {
      addBox(0.75, 14.5, 1.1, hx + cx, GY + 8.6, hz + 14.5, matConcertStone);
      addBox(0.75, 14.5, 1.1, hx + cx, GY + 8.6, hz - 18.5, matConcertStone);
    }
    for (let cz = -16; cz <= 12; cz += 4.0) {
      addBox(1.1, 14.5, 0.75, hx - 20.5, GY + 8.6, hz + cz, matConcertStone);
      addBox(1.1, 14.5, 0.75, hx + 20.5, GY + 8.6, hz + cz, matConcertStone);
    }

    const wingShape = new THREE.Shape();
    wingShape.moveTo(-26, 0);
    wingShape.lineTo(-14, 6.2);
    wingShape.lineTo(0, 3.0);
    wingShape.lineTo(14, 6.8);
    wingShape.lineTo(26, 0.5);
    wingShape.lineTo(26, -1.2);
    wingShape.lineTo(14, 4.6);
    wingShape.lineTo(0, 1.2);
    wingShape.lineTo(-14, 4.2);
    wingShape.lineTo(-26, -1.5);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 38, bevelEnabled: false });
    wingGeo.translate(hx, GY + 15.8, hz - 21);
    const wingMesh = new THREE.Mesh(wingGeo, matConcertRoof);
    wingMesh.castShadow = true;
    wingMesh.receiveShadow = true;
    curRaw.add(wingMesh);
    addSignboard('蓉城现代音乐厅', 'SYMPHONY CONCERT HALL', '#232c38', '#f9e6ba', '#cfa057', 12.0, 2.0, hx, GY + 15.2, hz + 15.65, 0);
    addContourRing(hx, GY + 15.65, hz - 2, 41.2, 33.4);
    shopLightAnchors.push({ x: hx, z: hz + 19.5, span: 15 });

    // 竹韵木构盖碗茶社 (Open front tea veranda + seated tea drinkers!)
    const tx = 133;
    const tz = -118;
    addContactAO(tx, tz, 20, 36);
    addBox(18, 0.4, 34, tx, GY + 0.2, tz, matStonePlinth);
    addBox(14, 4.0, 16, tx, GY + 2.4, tz - 7, matTeaWall);
    addBox(11, 3.0, 0.14, tx, GY + 2.0, tz + 1.05, matWindowRoomWarm, false, false);
    addGlassSheet(11, 3.0, 0.06, tx, GY + 2.0, tz + 1.15);
    addBox(17.5, 0.42, 23.5, tx, GY + 4.65, tz - 5, matRoofHotpot);
    addBox(16.5, 0.2, 22.5, tx, GY + 4.38, tz - 5, matWood);
    for (let i = -3; i <= 3; i++) addBox(13.5, 0.14, 0.16, tx, GY + 3.9, tz + 9.5 + i * 1.1, matWood);
    // Tea tables & guests sipping tea under pergola
    for (const [gx, gz] of [[tx - 3.5, tz + 8.5], [tx + 3.5, tz + 8.5], [tx, tz + 12.5]]) {
      addBox(1.4, 0.1, 1.4, gx, GY + 1.05, gz, matWood);
      addIndoorPerson(gx - 0.8, GY + 0.45, gz, matGoodsGreen, true);
      addIndoorPerson(gx + 0.8, GY + 0.45, gz, matGoodsYellow, true);
    }
    addSignboard('竹韵茶社', '盖碗清茶 · 慢生活', '#293829', '#f2ead9', '#8ca67c', 5.8, 1.25, tx, GY + 5.1, tz + 6.95, 0);
    addBox(12.6, 0.12, 0.14, tx, GY + 4.3, tz + 6.9, matShopStripGlow, false, false);
    shopLightAnchors.push({ x: tx, z: tz + 10.5, span: 13 });

    buildStreetShop({
      cx: 92, cz: -74, w: 44, d: 16, h2: 4.5,
      wallMat: matAptCream, accentMat: matBrick, awningMat: matAwningGreen, facing: 'S',
      title: '知行独立书店 · 黑胶', subtitle: '人文社科 · 独立杂志 · 咖啡阅览',
      signBg: '#364535', signFg: '#f5ecd9', signBorder: '#b89b65',
      roofStyle: 'terrace_balcony', interior: 'retail',
    });

    // Clear-glass greenhouse flower shop with bright colorful blooms & florist inside!
    const fx = 128;
    const fz = -74;
    addContactAO(fx, fz, 24, 16);
    addBox(22, 0.8, 14, fx, GY + 0.4, fz, matBrick);
    addBox(20, 0.12, 12, fx, GY + 0.84, fz, matInteriorFloor, false, true);
    addGlassSheet(21.5, 4.2, 13.5, fx, GY + 3.0, fz);
    addBox(22.4, 0.25, 14.4, fx, GY + 5.2, fz, matIron);
    addIndoorPerson(fx, GY + 0.85, fz - 1.5, matGoodsGreen, false);
    addSignboard('四季阳光花店', '鲜切花束 · 绿植盆栽', '#354f3c', '#fff4e6', '#e0a5b0', 7.2, 1.3, fx, GY + 4.6, fz + 7.2, 0);
    addBox(19.0, 0.12, 0.16, fx, GY + 4.95, fz + 7.1, matShopStripGlow, false, false);
    shopLightAnchors.push({ x: fx, z: fz + 8.8, span: 13 });
    for (const [bx, col] of [[121, '#e6788e'], [124, '#f0cb54'], [127, '#b58cd9'], [130, '#e6788e'], [133, '#f0cb54']] as Array<[number, string]>) {
      const fMat = trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.85, flatShading: true }));
      addBox(0.85, 0.65, 0.85, bx, GY + 0.34, fz + 8.0, matWood);
      const fl = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), fMat);
      fl.position.set(bx, GY + 0.95, fz + 8.0);
      curRaw.add(fl);
      const flIn = new THREE.Mesh(new THREE.DodecahedronGeometry(0.5, 0), fMat);
      flIn.position.set(bx, GY + 1.5, fz + 1.5);
      curRaw.add(flIn);
    }
  })();
  endBlock();

  // =========================================================================
  // BLOCK B4 (W: x -146..-62, z -42..+42) — 拱顶农贸市场 + 5 间不同屋顶轮廓的镂空内景沿街铺
  // =========================================================================
  beginBlock('Block_B4_WetMarketAndStreetShops');
  (() => {
    const wx = -115;
    const wz = -15;
    addContactAO(wx, wz, 56, 44);
    addBox(54, 0.45, 42, wx, GY + 0.22, wz, matStonePlinth);
    addContourRing(wx, GY + 5.95, wz, 54.4, 42.4);
    shopLightAnchors.push({ x: wx - 12, z: wz + 22.8, span: 14 });
    shopLightAnchors.push({ x: wx + 12, z: wz + 22.8, span: 14 });
    for (let sx = -25; sx <= 25; sx += 10) {
      addBox(0.55, 6.2, 0.55, wx + sx, GY + 3.4, wz - 20, matIron);
      addBox(0.55, 6.2, 0.55, wx + sx, GY + 3.4, wz + 20, matIron);
    }
    const stallColors = [matGoodsRed, matGoodsGreen, matGoodsYellow, matGoodsBlue];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const sx = wx - 16 + c * 11;
        const sz = wz - 11 + r * 11;
        addBox(7.2, 1.05, 3.2, sx, GY + 0.95, sz, matWood);
        addBox(6.8, 0.42, 2.8, sx, GY + 1.65, sz, stallColors[(r + c) % stallColors.length]);
        if ((r + c) % 2 === 0) addIndoorPerson(sx, GY + 0.45, sz - 2.1, stallColors[(r + c + 1) % 4], false);
      }
    }
    const archGeo = new THREE.CylinderGeometry(22.5, 22.5, 56, 20, 1, false, 0, Math.PI);
    archGeo.rotateZ(Math.PI / 2);
    archGeo.scale(1, 0.28, 1);
    const archRoof = new THREE.Mesh(archGeo, matMarketRoof);
    archRoof.position.set(wx, GY + 6.4, wz);
    archRoof.castShadow = true;
    archRoof.receiveShadow = true;
    curRaw.add(archRoof);
    addBox(48, 1.5, 4.6, wx, GY + 12.6, wz, matRoofSlate);
    addSignboard('成都综合农贸市场', '鲜蔬瓜果 · 肉禽水产 · 烟火市集', '#245238', '#fff5d6', '#79c287', 14.0, 2.2, wx, GY + 7.2, wz + 21.35, 0);
    addSignboard('成都农贸市场', 'FRESH WET MARKET', '#245238', '#fff5d6', '#79c287', 12.0, 2.0, wx + 27.35, GY + 7.2, wz, Math.PI / 2);

    // 5 Adjacent Street Shops — EVERY ONE with a DIFFERENT roof silhouette & true hollow interior!!
    buildStreetShop({
      cx: -73, cz: -28, w: 18, d: 18, h2: 3.4,
      wallMat: matAptCream, accentMat: matCinemaAccent, awningMat: matAwningRed, facing: 'E',
      title: '老街理发店', subtitle: '精剪烫染 · 经典手艺',
      signBg: '#233245', signFg: '#ffffff', signBorder: '#d9483b',
      roofStyle: 'pitched_eaves', interior: 'barber',
    });
    const bpTex = createBarberPoleTexture();
    ownedTextures.push(bpTex);
    const bpMat = trackMat(new THREE.MeshStandardMaterial({ map: bpTex, emissiveMap: bpTex, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.25 }));
    signMaterials.push(bpMat);
    const barberPole = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.9, 14), bpMat);
    barberPole.position.set(-63.2, GY + 1.85, -21.5);
    barberPole.castShadow = true;
    curPass.add(barberPole);
    spinningObjects.push(barberPole);
    addBox(0.55, 0.14, 0.55, -63.2, GY + 2.86, -21.5, matIron);
    addBox(0.55, 0.14, 0.55, -63.2, GY + 0.84, -21.5, matIron);

    buildStreetShop({
      cx: -73, cz: -4, w: 18, d: 18, h2: 3.6,
      wallMat: matBabyPink, accentMat: matAwningCream, awningMat: matBabyPink, facing: 'E',
      title: '暖心母婴生活馆', subtitle: '奶粉辅食 · 童装玩具',
      signBg: '#d47a8b', signFg: '#fff9fa', signBorder: '#f7d7de',
      roofStyle: 'stepped_parapet', interior: 'baby',
    });

    buildStreetShop({
      cx: -131, cz: 29, w: 24, d: 20, h2: 3.4,
      wallMat: matConvWall, accentMat: matHardwareBlue, awningMat: matHardwareBlue, facing: 'S',
      title: '老张五金建材', subtitle: '水电管件 · 电动工具 · 日杂',
      signBg: '#1c4d85', signFg: '#ffffff', signBorder: '#8ac0f5',
      roofStyle: 'monopitch_modern', interior: 'hardware',
    });
    addBox(0.1, 2.2, 0.7, -123, GY + 1.05, 40.3, matAcUnit, true, true, 0, 0, 0.22);
    addBox(0.1, 2.2, 0.7, -122.2, GY + 1.05, 40.3, matAcUnit, true, true, 0, 0, -0.22);
    for (const bx of [-136, -134.8, -133.6]) {
      const bkt = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.55, 10), matHardwareBlue);
      bkt.position.set(bx, GY + 0.28, 40.2);
      bkt.castShadow = true;
      curRaw.add(bkt);
    }

    buildStreetShop({
      cx: -103, cz: 29, w: 22, d: 20, h2: 3.4,
      wallMat: matAptCream, accentMat: matLotteryRed, awningMat: matLotteryRed, facing: 'S',
      title: '中国福利彩票 · 体彩', subtitle: '双色球 · 大乐透 · 刮刮乐',
      signBg: '#c92a22', signFg: '#ffe45e', signBorder: '#ffd43b',
      roofStyle: 'terrace_balcony', interior: 'retail',
    });

    buildStreetShop({
      cx: -76, cz: 29, w: 22, d: 20, h2: 3.6,
      wallMat: matPawnBrick, accentMat: matDarkTimber, awningMat: matDarkTimber, facing: 'S',
      title: '聚宝斋 · 典当行', subtitle: '名表黄金 · 玉石古玩',
      signBg: '#2e1d16', signFg: '#f5d27a', signBorder: '#c9973e',
      roofStyle: 'pitched_eaves', interior: 'retail',
    });
    const dangTex = createCircularPlaqueTexture('当', '#421a14', '#f7d377', '#d9a441');
    ownedTextures.push(dangTex);
    const dangMat = trackMat(new THREE.MeshStandardMaterial({ map: dangTex, emissiveMap: dangTex, emissive: '#ffcf70', emissiveIntensity: 0, roughness: 0.35 }));
    signMaterials.push(dangMat);
    const dangDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.16, 20), [matDarkTimber, dangMat, dangMat]);
    dangDisc.rotation.x = Math.PI / 2;
    dangDisc.position.set(-64.2, GY + 4.8, 37.5);
    dangDisc.castShadow = true;
    curPass.add(dangDisc);
    addBox(1.8, 0.12, 0.12, -65.0, GY + 4.8, 37.5, matIron);
  })();
  endBlock();

  // =========================================================================
  // BLOCK B5 (Center: x -42..+42, z -42..+42) — 真镂空 45° 街角咖啡 + 真镂空 24H 便利店
  // =========================================================================
  beginBlock('Block_B5_CenterCafeAndConv');
  (() => {
    // 1. TRUE HOLLOW 45° Chamfered Corner Café & Bakery (Barista, coffee machine, tables & guests clearly visible!)
    const cx = 26;
    const cz = -22;
    const w = 24;
    const d = 22;
    addContactAO(cx, cz, w + 2, d + 2);
    addBox(w - 0.5, 0.14, d - 0.5, cx, GY + 0.07, cz, matInteriorFloor, false, true);
    addBox(0.7, 4.2, d, cx - w / 2 + 0.35, GY + 2.1, cz, matCafeWall);
    addBox(w, 4.2, 0.7, cx, GY + 2.1, cz - d / 2 + 0.35, matCafeWall);
    addBox(w - 1.5, 3.8, 0.12, cx, GY + 2.0, cz - d / 2 + 0.8, matInteriorWall, false, true);
    addBox(0.12, 3.8, d - 1.5, cx - w / 2 + 0.8, GY + 2.0, cz, matInteriorWall, false, true);
    addBox(w - 4.0, 0.1, 0.8, cx, GY + 3.95, cz - 2.0, matCeilingGlow, false, false);
    addBox(w - 4.0, 0.1, 0.8, cx, GY + 3.95, cz + 4.5, matCeilingGlow, false, false);

    // Espresso bar counter + coffee machine + barista + 3 indoor cafe tables with seated guests!
    addBox(7.8, 1.15, 1.4, cx - 2.5, GY + 0.65, cz - 4.5, matWood);
    addBox(1.2, 0.75, 0.8, cx - 4.0, GY + 1.55, cz - 4.5, matSteel);
    addIndoorPerson(cx - 2.2, GY + 0.14, cz - 6.0, matGoodsGreen, false);
    for (let i = -1; i <= 1; i++) {
      const lamp = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.38, 10), matStringBulb);
      lamp.position.set(cx - 2.5 + i * 2.4, GY + 3.1, cz - 4.5);
      curRaw.add(lamp);
    }
    for (const [tx, tz, col] of [[cx - 5, cz + 4.5, matGoodsRed], [cx + 2, cz + 4.5, matGoodsBlue], [cx + 5, cz - 2.5, matGoodsYellow]] as Array<[number, number, THREE.Material]>) {
      addBox(1.5, 0.1, 1.5, tx, GY + 0.82, tz, matWood);
      addIndoorPerson(tx - 0.8, GY + 0.2, tz, col, true);
    }

    // Low wood wainscoting + crystal-clear diagonal-sheen wraparound glass + open chamfered doorway!
    addBox(w - 4.0, 0.82, 0.36, cx - 2.0, GY + 0.42, cz + d / 2 - 0.2, matWood);
    addBox(0.36, 0.82, d - 4.0, cx + w / 2 - 0.2, GY + 0.42, cz - 2.0, matWood);
    addGlassSheet(w - 4.2, 2.95, 0.06, cx - 2.0, GY + 2.32, cz + d / 2 - 0.18);
    addGlassSheet(0.06, 2.95, d - 4.2, cx + w / 2 - 0.18, GY + 2.32, cz - 2.0);
    for (let mx = -9; mx <= 7; mx += 2.6) addBox(0.11, 3.0, 0.18, cx + mx, GY + 2.35, cz + d / 2 - 0.2, matFrame);
    for (let mz = -8; mz <= 6; mz += 2.6) addBox(0.18, 3.0, 0.11, cx + w / 2 - 0.2, GY + 2.35, cz + mz, matFrame);
    // Open 45° chamfered corner portal
    addBox(0.24, 3.4, 0.24, cx + w / 2 - 2.7, GY + 1.85, cz + d / 2 - 0.3, matDarkTimber);
    addBox(0.24, 3.4, 0.24, cx + w / 2 - 0.3, GY + 1.85, cz + d / 2 - 2.7, matDarkTimber);

    // Cornice + Striped Awnings + Signboards
    addBox(w + 0.6, 0.42, d + 0.6, cx, GY + 4.25, cz, matConcreteTrim);
    addStripedAwning(cx - 1.5, GY + 3.7, cz + d / 2 + 0.12, 17.5, 2.0, 'S', matAwningRed);
    addStripedAwning(cx + w / 2 + 0.12, GY + 3.7, cz - 1.5, 15.5, 2.0, 'E', matAwningRed);
    addBox(17.0, 0.12, 0.16, cx - 1.5, GY + 3.45, cz + d / 2 + 0.5, matShopStripGlow, false, false);
    addBox(0.16, 0.12, 15.0, cx + w / 2 + 0.5, GY + 3.45, cz - 1.5, matShopStripGlow, false, false);
    addContourRing(cx - 4.2, GY + 8.48, cz - 3.8, 15.2, 14.2);
    shopLightAnchors.push({ x: cx - 1.5, z: cz + d / 2 + 2.4, span: 14 });
    shopLightAnchors.push({ x: cx + w / 2 + 2.4, z: cz - 1.5, span: 13 });
    addSignboard('CORNER CAFE · 云朵咖啡', '手冲咖啡 / 现烤可颂', '#382a23', '#f7e5c6', '#c98e55', 6.8, 1.35, cx - 2.0, GY + 5.05, cz + d / 2 + 0.32, 0);
    addSignboard('云朵咖啡烘焙', 'ARTISAN BAKERY', '#382a23', '#f7e5c6', '#c98e55', 6.0, 1.35, cx + w / 2 + 0.32, GY + 5.05, cz - 1.5, Math.PI / 2);

    // 2F Stepped Studio with Pitched Gable Accent + Open Wooden Pergola Terrace
    addBox(14.5, 3.8, 13.5, cx - 4.2, GY + 6.3, cz - 3.8, matCafeWall);
    addBox(15.2, 0.36, 14.2, cx - 4.2, GY + 8.32, cz - 3.8, matRoofSlate);
    addRoofDetails(cx - 4.2, GY + 8.5, cz - 3.8, 10, 9, 11);
    addWindow(cx - 7.5, GY + 6.3, cz + 2.95, 2.8, 1.9, 'S', 0.9);
    addWindow(cx - 1.5, GY + 6.3, cz + 2.95, 2.8, 1.9, 'S', 0.9);
    addWindow(cx + 3.05, GY + 6.3, cz - 4.0, 3.0, 1.9, 'E', 0.9);
    for (let i = -2; i <= 2; i++) {
      addBox(7.2, 0.14, 0.16, cx + 6.5, GY + 7.4, cz + 4.5 + i * 1.25, matWood);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), matStringBulb);
      b.position.set(cx + 6.5 + (i % 2 === 0 ? -1.8 : 1.8), GY + 7.15, cz + 4.5 + i * 1.1);
      curRaw.add(b);
    }
    for (const [px, pz] of [[cx + 3.2, cz + 1.8], [cx + 9.8, cz + 1.8], [cx + 3.2, cz + 7.2], [cx + 9.8, cz + 7.2]]) {
      addBox(0.2, 3.0, 0.2, px, GY + 5.9, pz, matWood);
    }
    for (const [tx, tz, pMat] of [
      [cx - 5.5, cz + d / 2 + 3.2, matAwningCream],
      [cx + 1.5, cz + d / 2 + 3.2, matAwningGreen],
      [cx + w / 2 + 3.2, cz - 1.5, matAwningCream],
    ] as Array<[number, number, THREE.Material]>) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.7, 8), matIron);
      pole.position.set(tx, GY + 1.35, tz);
      pole.castShadow = true;
      curRaw.add(pole);
      const can = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.65, 8), pMat);
      can.position.set(tx, GY + 2.75, tz);
      can.castShadow = true;
      curRaw.add(can);
      const tbl = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.08, 12), matWood);
      tbl.position.set(tx, GY + 0.82, tz);
      curRaw.add(tbl);
    }

    // 2. TRUE HOLLOW 24H 邻里便利店 (Bright shelves stacked with colorful drinks/snacks + clerk & shoppers!)
    const sx = 29.5;
    const sz = 24.5;
    addContactAO(sx, sz, 22, 28);
    addBox(21.0, 0.14, 26.5, sx, GY + 0.07, sz, matInteriorFloor, false, true);
    addBox(0.7, 4.2, 26.5, sx + 10.2, GY + 2.1, sz, matConvWall);
    addBox(21.0, 4.2, 0.7, sx, GY + 2.1, sz + 13.0, matConvWall);
    addBox(16.0, 0.1, 20.0, sx, GY + 3.95, sz, matCeilingGlow, false, false);
    // Stocked grocery aisles with colorful goods + cashier + shoppers!
    const aisleCols = [matGoodsRed, matGoodsBlue, matGoodsYellow, matGoodsGreen];
    for (let i = 0; i < 4; i++) {
      const gz = sz - 7.5 + i * 4.8;
      addBox(8.0, 1.75, 0.85, sx + 1.5, GY + 0.95, gz, matGoodsWhite);
      addBox(7.4, 0.42, 0.92, sx + 1.5, GY + 1.45, gz, aisleCols[i], false, false);
      addBox(7.4, 0.38, 0.92, sx + 1.5, GY + 1.98, gz, aisleCols[(i + 1) % 4], false, false);
    }
    addIndoorPerson(sx - 5.5, GY + 0.14, sz - 4.0, matGoodsBlue, false);
    addIndoorPerson(sx - 4.0, GY + 0.14, sz + 4.0, matGoodsPink, false);
    // Clear wraparound glass facing West Park & North Alley
    addGlassSheet(0.06, 3.3, 21.0, sx - 10.2, GY + 2.0, sz + 1.5);
    addGlassSheet(16.5, 3.3, 0.06, sx + 1.5, GY + 2.0, sz - 13.0);
    addBox(22.2, 0.62, 28.0, sx - 0.3, GY + 4.35, sz - 0.3, matConvBlue);
    addBox(0.16, 0.12, 21.0, sx - 11.1, GY + 3.96, sz, matShopStripGlow, false, false);
    addBox(16.0, 0.12, 0.16, sx, GY + 3.96, sz - 14.1, matShopStripGlow, false, false);
    shopLightAnchors.push({ x: sx - 12.6, z: sz, span: 14 });
    shopLightAnchors.push({ x: sx, z: sz - 15.6, span: 13 });
    addBox(18.0, 3.8, 20.0, sx + 0.8, GY + 6.5, sz + 1.5, matConvWall);
    addBox(18.8, 0.32, 21.0, sx + 0.8, GY + 8.9, sz + 1.5, matRoofSlate, true, true, 0, 0, -0.16);
    addWindow(sx - 8.2, GY + 6.5, sz - 3.5, 4.2, 1.9, 'W', 0.9);
    addWindow(sx - 8.2, GY + 6.5, sz + 5.5, 4.2, 1.9, 'W', 0.9);
    addSignboard('24H 邻里便利', 'FRESH MART · 冷饮关东煮', '#1f3e59', '#f5f8fa', '#69b3e7', 7.6, 1.35, sx - 11.48, GY + 4.55, sz - 1.5, -Math.PI / 2);
    addSignboard('24H 便利店', 'OPEN ALL NIGHT', '#1f3e59', '#f5f8fa', '#69b3e7', 6.4, 1.35, sx, GY + 4.55, sz - 14.38, Math.PI);
    for (const [vz, bm] of [[sz - 6.8, matVendCoral], [sz - 4.8, matVendBlue]] as Array<[number, THREE.Material]>) {
      addBox(1.1, 2.2, 1.5, sx - 10.8, GY + 1.1, vz, bm);
      addBox(0.12, 1.25, 1.15, sx - 11.35, GY + 1.32, vz, matVendScreen, false, false);
    }
  })();
  endBlock();

  // =========================================================================
  // BLOCK B6 (E: x +62..+146, z -42..+42) — 老火锅 + 宜宾燃面 + 跷脚牛肉 + 小吃集 + 大型超市
  // =========================================================================
  beginBlock('Block_B6_ChengduFoodStreetAndSupermarket');
  (() => {
    const hx = 81;
    const hz = -23;
    const hw = 28;
    const hd = 22;
    addContactAO(hx, hz, hw + 3, hd + 3);
    addBox(hw + 1.4, 0.58, hd + 1.4, hx, GY + 0.29, hz, matStonePlinth);
    for (let i = 0; i < 3; i++) addBox(7.0, 0.18, 0.6, hx, GY + 0.09 + i * 0.18, hz + hd / 2 + 1.5 - i * 0.48, matStonePlinth);
    addBox(hw, 4.4, hd, hx, GY + 2.8, hz, matHotpotWall);
    for (const px of [-13.5, -5.5, 5.5, 13.5]) addBox(0.42, 4.5, 0.42, hx + px, GY + 2.85, hz + hd / 2 + 0.08, matDarkTimber);
    addBox(5.6, 3.6, 0.24, hx, GY + 2.4, hz + hd / 2 + 0.1, matDarkTimber);
    addBox(4.8, 3.1, 0.12, hx, GY + 2.2, hz + hd / 2 + 0.16, matWindowRoomWarm, false, false);
    addGlassSheet(4.8, 3.1, 0.06, hx, GY + 2.2, hz + hd / 2 + 0.24);
    addWindow(hx - 9.2, GY + 2.6, hz + hd / 2, 4.2, 2.4, 'S', 1.0);
    addWindow(hx + 9.2, GY + 2.6, hz + hd / 2, 4.2, 2.4, 'S', 1.0);
    addWindow(hx - hw / 2, GY + 2.6, hz - 5, 4.2, 2.4, 'W', 1.0);
    addWindow(hx - hw / 2, GY + 2.6, hz + 5, 4.2, 2.4, 'W', 1.0);
    addBox(hw + 2.8, 0.32, hd + 2.8, hx, GY + 5.15, hz, matRoofHotpot);
    addBox(hw - 3.0, 4.0, hd - 3.0, hx, GY + 7.3, hz, matHotpotWall);
    addBox(hw + 0.8, 1.0, 0.16, hx, GY + 5.75, hz + hd / 2 + 0.4, matDarkTimber);
    addWindow(hx - 6.2, GY + 7.3, hz + (hd - 3) / 2, 4.4, 2.2, 'S', 0.95);
    addWindow(hx + 6.2, GY + 7.3, hz + (hd - 3) / 2, 4.4, 2.2, 'S', 0.95);
    const w2 = hw - 3.0;
    const d2 = hd - 3.0;
    const roofY = GY + 9.4;
    addBox(w2 + 3.4, 0.3, d2 * 0.65, hx, roofY + 1.8, hz + d2 * 0.28, matRoofHotpot, true, true, 0, 0.4, 0);
    addBox(w2 + 3.4, 0.3, d2 * 0.65, hx, roofY + 1.8, hz - d2 * 0.28, matRoofHotpot, true, true, 0, -0.4, 0);
    addBox(w2 + 3.8, 0.48, 0.56, hx, roofY + 3.7, hz, matRoofHotpot);
    for (let lx = -10.5; lx <= 10.5; lx += 3.5) {
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), matLanternGlow);
      body.scale.set(0.95, 1.22, 0.95);
      body.position.set(hx + lx, GY + 4.15, hz + hd / 2 + 1.0);
      curRaw.add(body);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 8), matDarkTimber);
      cap.position.set(hx + lx, GY + 4.65, hz + hd / 2 + 1.0);
      curRaw.add(cap);
    }
    addSignboard('老成都火锅', '重庆牛油老灶 · 深夜食堂', '#4a1814', '#f9df9e', '#d69c4f', 8.4, 1.75, hx, GY + 6.1, hz + hd / 2 + 0.65, 0);
    addContourRing(hx, GY + 5.26, hz, hw + 2.6, hd + 2.6);
    shopLightAnchors.push({ x: hx, z: hz + hd / 2 + 2.6, span: 15 });
    shopLightAnchors.push({ x: hx - hw / 2 - 2.4, z: hz, span: 13 });

    buildStreetShop({
      cx: 112, cz: -23, w: 18, d: 24, h2: 3.4,
      wallMat: matAptCream, accentMat: matWood, awningMat: matAwningOrange, facing: 'S',
      title: '正宗宜宾燃面', subtitle: '芽菜花生 · 干拌麻辣',
      signBg: '#4f2c14', signFg: '#ffe4a8', signBorder: '#e09b46',
      roofStyle: 'pitched_eaves', interior: 'food',
    });
    for (const tx of [107.5, 112, 116.5]) {
      addBox(1.4, 0.1, 1.4, tx, GY + 0.78, -9.2, matWood);
      addIndoorPerson(tx - 0.85, GY + 0.18, -9.2, matGoodsBlue, true);
    }

    buildStreetShop({
      cx: 135, cz: -23, w: 18, d: 24, h2: 3.4,
      wallMat: matHotpotWall, accentMat: matDarkTimber, awningMat: matAwningRed, facing: 'S',
      title: '乐山跷脚牛肉', subtitle: '百年药膳汤锅 · 鲜切脆毛肚',
      signBg: '#5c1e16', signFg: '#fae3a5', signBorder: '#d99f4c',
      roofStyle: 'stepped_parapet', interior: 'food',
    });

    const snacks: Array<{ cz: number; title: string; sub: string; bg: string; awn: THREE.Material; wall: THREE.Material; roof: RoofStyle }> = [
      { cz: 10, title: '冰粉糖水铺', sub: '手搓红糖冰粉 · 凉虾', bg: '#6e3226', awn: matAwningRed, wall: matCafeWall, roof: 'monopitch_modern' },
      { cz: 22, title: '军屯老锅盔', sub: '现烤酥脆牛肉锅盔', bg: '#5e3c1b', awn: matAwningOrange, wall: matAptSand, roof: 'pitched_eaves' },
      { cz: 34, title: '成都冷锅串串', sub: '藤椒红油 · 一签一味', bg: '#2e4a32', awn: matAwningGreen, wall: matAptCream, roof: 'terrace_balcony' },
    ];
    for (const sn of snacks) {
      buildStreetShop({
        cx: 81, cz: sn.cz, w: 28, d: 10.5, h2: 3.2,
        wallMat: sn.wall, accentMat: sn.awn, awningMat: sn.awn, facing: 'W',
        title: sn.title, subtitle: sn.sub, signBg: sn.bg, signFg: '#fff4de', signBorder: '#e0b469',
        roofStyle: sn.roof, interior: 'food',
      });
    }

    // 惠民大型生鲜超市 (Hollow bright front aisles + produce racks + shoppers!)
    const smx = 123.5;
    const smz = 21.5;
    addContactAO(smx, smz, 40, 34);
    addBox(38, 0.14, 32, smx, GY + 0.07, smz, matInteriorFloor, false, true);
    addBox(38, 8.8, 22, smx, GY + 4.4, smz + 5, matConvWall);
    addBox(38, 4.4, 10, smx, GY + 6.6, smz - 11, matConvWall);
    addBox(0.8, 4.4, 10, smx - 18.6, GY + 2.2, smz - 11, matConvWall);
    addBox(0.8, 4.4, 10, smx + 18.6, GY + 2.2, smz - 11, matConvWall);
    addBox(32, 0.12, 6, smx, GY + 4.25, smz - 11, matCeilingGlow, false, false);
    for (let ax = -12; ax <= 12; ax += 6) {
      addBox(2.8, 1.5, 5.2, smx + ax, GY + 0.85, smz - 10.5, matGoodsWhite);
      addBox(2.6, 0.4, 4.8, smx + ax, GY + 1.75, smz - 10.5, ax % 12 === 0 ? matGoodsGreen : matGoodsYellow);
    }
    addIndoorPerson(smx - 6, GY + 0.14, smz - 13.5, matGoodsGreen, false);
    addIndoorPerson(smx + 5, GY + 0.14, smz - 13.5, matGoodsRed, false);
    addGlassSheet(34, 4.2, 0.08, smx, GY + 2.2, smz - 16.0);
    addBox(38.8, 1.6, 32.8, smx, GY + 8.8, smz, matSuperGreen);
    addRoofDetails(smx, GY + 9.6, smz, 26, 18, 21);
    addBox(26, 0.45, 3.6, smx, GY + 4.7, smz - 17.6, matSuperGreen);
    addBox(24.8, 0.12, 0.16, smx, GY + 4.44, smz - 18.8, matShopStripGlow, false, false);
    addContourRing(smx, GY + 9.58, smz, 38.8, 32.8);
    shopLightAnchors.push({ x: smx - 7, z: smz - 19.2, span: 14 });
    shopLightAnchors.push({ x: smx + 7, z: smz - 19.2, span: 14 });
    addSignboard('惠民大型生鲜超市', 'FRESH SUPERMARKET · 每日平价直供', '#245c36', '#ffffff', '#8de0a4', 15.0, 2.2, smx, GY + 8.8, smz - 16.58, Math.PI);
    addSignboard('惠民生鲜超市', '蔬果 · 烘焙 · 日用百货', '#245c36', '#ffffff', '#8de0a4', 12.0, 2.0, smx - 19.58, GY + 8.8, smz, -Math.PI / 2);
    addGlassSheet(6.8, 2.4, 2.8, smx + 12.5, GY + 1.2, smz - 18.2);
    addBox(7.2, 0.16, 3.2, smx + 12.5, GY + 2.45, smz - 18.2, matSuperGreen);
  })();
  endBlock();

  // =========================================================================
  // BLOCK B7 (SW: x -146..-62, z +62..+146) — 4F 教培机构 + 文具打印/亲子蛋糕 + 5F 退台公寓
  // =========================================================================
  beginBlock('Block_B7_TutoringAndSteppedApt');
  (() => {
    const ex = -126;
    const ez = 82;
    addContactAO(ex, ez, 32, 34);
    addBox(30, 14.2, 32, ex, GY + 7.1, ez, matConvWall);
    addBox(30.8, 0.65, 32.8, ex, GY + 14.3, ez, matTutorYellow);
    addContourRing(ex, GY + 14.66, ez, 30.8, 32.8);
    addBox(30.8, 0.5, 32.8, ex, GY + 4.4, ez, matTutorYellow);
    addRoofDetails(ex, GY + 14.6, ez, 20, 20, 29);
    addBox(12.0, 0.42, 3.4, ex + 16.5, GY + 4.2, ez, matTutorYellow);
    addBox(0.16, 0.12, 11.4, ex + 17.8, GY + 3.96, ez, matShopStripGlow, false, false);
    shopLightAnchors.push({ x: ex + 18.0, z: ez, span: 12 });
    for (let f = 0; f < 4; f++) {
      const fy = GY + 2.2 + f * 3.3;
      addWindow(ex - 7.5, fy, ez - 16, 6.2, 1.9, 'N', 0.9);
      addWindow(ex + 7.5, fy, ez - 16, 6.2, 1.9, 'N', 0.9);
      addWindow(ex + 15, fy, ez - 7.5, 6.2, 1.9, 'E', 0.9);
      addWindow(ex + 15, fy, ez + 7.5, 6.2, 1.9, 'E', 0.9);
      addWindow(ex - 15, fy, ez - 7.5, 5.6, 1.9, 'W', 0.88);
      addWindow(ex - 15, fy, ez + 7.5, 5.6, 1.9, 'W', 0.88);
      if (f >= 1) {
        addWindow(ex - 7.5, fy, ez + 16, 5.6, 1.9, 'S', 0.88);
        addWindow(ex + 7.5, fy, ez + 16, 5.6, 1.9, 'S', 0.88);
      }
    }
    addSignboard('启明星综合教培中心', '编程 · 美术 · 乐器 · 素养课堂', '#2c4159', '#ffe885', '#f0c446', 11.5, 2.0, ex, GY + 15.2, ez - 16.58, Math.PI);
    addSignboard('启明星教培', '素质教育中心', '#2c4159', '#ffe885', '#f0c446', 9.0, 1.8, ex + 15.58, GY + 5.6, ez, Math.PI / 2);

    buildStreetShop({
      cx: -126, cz: 114, w: 28, d: 14, h2: 3.2,
      wallMat: matAptCream, accentMat: matHardwareBlue, awningMat: matHardwareBlue, facing: 'E',
      title: '晨光文具 · 自助打印', subtitle: '教辅资料 · 彩印塑封',
      signBg: '#234c78', signFg: '#ffffff', signBorder: '#79b8f2',
      roofStyle: 'stepped_parapet', interior: 'print',
    });
    buildStreetShop({
      cx: -126, cz: 133, w: 28, d: 14, h2: 3.2,
      wallMat: matBabyPink, accentMat: matAwningOrange, awningMat: matAwningOrange, facing: 'E',
      title: '哆啦亲子蛋糕屋', subtitle: '手工布丁 · 亲子烘焙 DIY',
      signBg: '#6e342d', signFg: '#ffedd6', signBorder: '#f0b36e',
      roofStyle: 'pitched_eaves', interior: 'bakery',
    });

    const ax = -82;
    const az = 102;
    addContactAO(ax, az, 34, 72);
    addBox(30, 17.0, 38, ax, GY + 8.5, az - 16, matAptSand);
    addBox(30.8, 0.55, 38.8, ax, GY + 17.15, az - 16, matConcreteTrim);
    addContourRing(ax, GY + 17.46, az - 16, 30.8, 38.8);
    addRoofDetails(ax, GY + 17.4, az - 16, 20, 24, 31);
    addBox(28, 10.6, 34, ax, GY + 5.3, az + 20, matAptCream);
    addContourRing(ax, GY + 10.72, az + 20, 28.4, 34.4);
    addBox(24, 0.45, 26, ax, GY + 10.9, az + 20, matPlanterGreen);
    for (let i = -3; i <= 3; i++) addBox(14, 0.16, 0.18, ax, GY + 13.6, az + 18 + i * 2.2, matWood);
    for (const [px, pz] of [[ax - 6.5, az + 11.5], [ax + 6.5, az + 11.5], [ax - 6.5, az + 24.5], [ax + 6.5, az + 24.5]]) {
      addBox(0.24, 2.8, 0.24, px, GY + 12.2, pz, matWood);
    }
    for (let f = 0; f < 5; f++) {
      const fy = GY + 2.4 + f * 3.15;
      for (const wz of [-28, -18, -8]) {
        addWindow(ax + 15, fy, az + wz, 3.0, 1.75, 'E', 0.9);
        addWindow(ax - 15, fy, az + wz, 3.0, 1.75, 'W', 0.88);
      }
      addWindow(ax - 7, fy, az - 35, 3.6, 1.75, 'N', 0.9);
      addWindow(ax + 7, fy, az - 35, 3.6, 1.75, 'N', 0.9);
      if (f >= 1) addBalcony(ax + 15, fy - 0.95, az + (f % 2 === 0 ? -28 : -8), 5.2, 1.35, 'E');
    }
    for (let f = 0; f < 3; f++) {
      const fy = GY + 2.4 + f * 3.15;
      for (const wz of [10, 20, 30]) {
        addWindow(ax + 14, fy, az + wz, 3.2, 1.75, 'E', 0.9);
        addWindow(ax - 14, fy, az + wz, 3.2, 1.75, 'W', 0.88);
      }
      if (f === 1) addBalcony(ax + 14, fy - 0.95, az + 20, 6.2, 1.35, 'E');
    }
    const stZ = az + 37.9;
    for (let f = 0; f < 3; f++) {
      const sy = GY + 1.6 + f * 3.15;
      addBox(5.2, 0.18, 1.5, ax, sy + 1.5, stZ, matIron);
      addBox(5.2, 0.08, 0.08, ax, sy + 2.45, stZ + 0.7, matIron);
      addBox(4.8, 0.22, 1.2, ax, sy, stZ, matIron, true, true, 0, 0, f % 2 === 0 ? 0.48 : -0.48);
    }
  })();
  endBlock();

  // =========================================================================
  // BLOCK B8 (S: x -44..+44, z +62..+146) — 7F 院落双子楼 + 3.5F 老虎窗洋房 + 4 间镂空底商
  // =========================================================================
  beginBlock('Block_B8_CourtyardResidencesAndShops');
  (() => {
    const tx = -22;
    const tz = 86;
    addContactAO(tx, tz, 38, 44);
    addBox(20, 23.5, 22, tx - 8, GY + 11.75, tz - 8, matAptSage);
    for (let fx = -7; fx <= 7; fx += 3.5) addBox(0.32, 22.8, 22.6, tx - 8 + fx, GY + 11.75, tz - 8, matConcreteTrim);
    addBox(20.6, 0.55, 22.6, tx - 8, GY + 23.75, tz - 8, matRoofSlate);
    addContourRing(tx - 8, GY + 24.06, tz - 8, 20.6, 22.6);
    addBox(10, 3.2, 10, tx - 10, GY + 25.5, tz - 10, matAptCream);
    addBox(10.6, 0.35, 10.6, tx - 10, GY + 27.2, tz - 10, matRoofSlate);
    addWindow(tx - 10, GY + 25.5, tz - 5, 6.2, 2.0, 'S', 0.92);
    addBox(22, 13.5, 24, tx + 7, GY + 6.75, tz + 8, matAptCream);
    addContourRing(tx + 7, GY + 13.68, tz + 8, 22.2, 24.2);
    addBox(19, 0.36, 20, tx + 7, GY + 13.7, tz + 8, matPlanterGreen);
    for (let f = 0; f < 7; f++) {
      const fy = GY + 2.4 + f * 3.1;
      addWindow(tx - 12, fy, tz - 19, 3.2, 1.75, 'N', 0.9);
      addWindow(tx - 4, fy, tz - 19, 3.2, 1.75, 'N', 0.9);
      addWindow(tx - 18, fy, tz - 13, 3.2, 1.75, 'W', 0.88);
      addWindow(tx - 18, fy, tz - 3, 3.2, 1.75, 'W', 0.88);
      if (f >= 4) {
        addWindow(tx - 12, fy, tz + 3, 3.2, 1.75, 'S', 0.9);
        addWindow(tx - 4, fy, tz + 3, 3.2, 1.75, 'S', 0.9);
        addWindow(tx + 2, fy, tz - 13, 3.2, 1.75, 'E', 0.88);
      }
      if (f >= 2 && f % 2 === 0) addBalcony(tx - 8, fy - 0.9, tz - 19, 5.4, 1.3, 'N');
    }
    for (let f = 0; f < 4; f++) {
      const fy = GY + 2.4 + f * 3.1;
      addWindow(tx + 3, fy, tz - 4, 3.6, 1.75, 'N', 0.9);
      addWindow(tx + 12, fy, tz - 4, 3.6, 1.75, 'N', 0.9);
      addWindow(tx + 3, fy, tz + 20, 3.6, 1.75, 'S', 0.9);
      addWindow(tx + 12, fy, tz + 20, 3.6, 1.75, 'S', 0.9);
      addWindow(tx + 18, fy, tz + 3, 3.2, 1.75, 'E', 0.88);
      addWindow(tx + 18, fy, tz + 13, 3.2, 1.75, 'E', 0.88);
      if (f === 1 || f === 3) addBalcony(tx + 7.5, fy - 0.9, tz - 4, 5.8, 1.3, 'N');
    }

    const buildGable = (gx: number, gz: number, gw: number, gd: number, wallMat: THREE.Material) => {
      addContactAO(gx, gz, gw + 2, gd + 2);
      addBox(gw + 0.3, 0.9, gd + 0.3, gx, GY + 0.45, gz, matStonePlinth);
      addBox(gw, 7.0, gd, gx, GY + 4.4, gz, wallMat);
      const eaveY = GY + 7.9;
      const ridgeH = 4.4;
      const halfD = gd / 2;
      const slopeLen = Math.hypot(halfD + 0.9, ridgeH);
      const slopeAng = Math.atan2(ridgeH, halfD + 0.9);
      addBox(gw + 1.4, 0.26, slopeLen, gx, eaveY + ridgeH * 0.46, gz + halfD * 0.52, matRoofSlate, true, true, 0, slopeAng, 0);
      addBox(gw + 1.4, 0.26, slopeLen, gx, eaveY + ridgeH * 0.46, gz - halfD * 0.52, matRoofSlate, true, true, 0, -slopeAng, 0);
      const sh = new THREE.Shape();
      sh.moveTo(-halfD, 0);
      sh.lineTo(0, ridgeH);
      sh.lineTo(halfD, 0);
      sh.closePath();
      const gGeo = new THREE.ExtrudeGeometry(sh, { depth: gw, bevelEnabled: false });
      gGeo.rotateY(Math.PI / 2);
      gGeo.translate(gx - gw / 2, eaveY, gz);
      const gm = new THREE.Mesh(gGeo, wallMat);
      gm.castShadow = true;
      gm.receiveShadow = true;
      curRaw.add(gm);
      for (const dx of [-gw * 0.24, gw * 0.24]) {
        addBox(2.4, 2.0, 2.2, gx + dx, eaveY + ridgeH * 0.36, gz - halfD * 0.48, wallMat);
        addBox(2.7, 0.22, 2.5, gx + dx, eaveY + ridgeH * 0.36 + 1.05, gz - halfD * 0.48 - 0.1, matRoofSlate);
        addWindow(gx + dx, eaveY + ridgeH * 0.36 + 0.05, gz - halfD * 0.48 - 1.1, 1.4, 1.25, 'N', 0.95);
      }
      addBox(1.15, 2.5, 1.15, gx + gw * 0.32, eaveY + ridgeH * 0.72, gz + 1.5, matBrick);
      for (let f = 0; f < 2; f++) {
        for (const wx of [-gw * 0.28, 0, gw * 0.28]) {
          addWindow(gx + wx, GY + 2.6 + f * 3.2, gz - halfD, 2.0, 1.7, 'N', 0.9);
          addWindow(gx + wx, GY + 2.6 + f * 3.2, gz + halfD, 2.0, 1.7, 'S', 0.9);
        }
      }
      addContourRing(gx, eaveY - 0.08, gz, gw + 0.3, gd + 0.3);
    };
    buildGable(23, 75, 34, 14, matAptTerra);
    buildGable(23, 98, 34, 14, matAptCream);

    const b8Shops: Array<{ cx: number; title: string; sub: string; bg: string; awn: THREE.Material; wall: THREE.Material; roof: RoofStyle; interior: InteriorKind }> = [
      { cx: -32, title: '惠民大药房', sub: '24H 医药 · 医保定点', bg: '#1e5c3a', awn: matSuperGreen, wall: matConvWall, roof: 'stepped_parapet', interior: 'pharmacy' },
      { cx: -11, title: '萌宠生活馆', sub: '洗护美容 · 猫粮狗粮', bg: '#6e3b1c', awn: matAwningOrange, wall: matCafeWall, roof: 'pitched_eaves', interior: 'retail' },
      { cx: 11, title: '洁净干洗店', sub: '高端洗护 · 奢品保养', bg: '#1e4b6e', awn: matHardwareBlue, wall: matAptCream, roof: 'monopitch_modern', interior: 'retail' },
      { cx: 32, title: '幸福快递驿站', sub: '代收寄件 · 社区团购', bg: '#263954', awn: matCinemaAccent, wall: matAptSand, roof: 'terrace_balcony', interior: 'retail' },
    ];
    for (const sh of b8Shops) {
      buildStreetShop({
        cx: sh.cx, cz: 130, w: 19, d: 18, h2: 3.2,
        wallMat: sh.wall, accentMat: sh.awn, awningMat: sh.awn, facing: 'S',
        title: sh.title, subtitle: sh.sub, signBg: sh.bg, signFg: '#ffffff', signBorder: '#e6c57a',
        roofStyle: sh.roof, interior: sh.interior,
      });
    }
  })();
  endBlock();

  return {
    group: root,
    shopLightAnchors,
    update: (elapsed: number) => {
      for (const obj of spinningObjects) {
        obj.rotation.y = elapsed * 2.2;
      }
    },
    applyAtmosphere: (preset: DioramaLightingPreset) => {
      const litNight = preset.lampGlow > 0.01 || preset.windowGlow > 0.01;
      // Daytime: 100% of artificial lights OFF; Dusk/Night: bright warm windows, shops & architectural contours
      matWindowRoomWarm.emissiveIntensity = litNight ? preset.windowGlow * 2.15 : 0;
      matWindowRoomSoft.emissiveIntensity = litNight ? preset.windowGlow * 1.65 : 0;
      matInteriorWall.emissiveIntensity = litNight ? preset.interiorGlow * 0.95 : 0;
      matCeilingGlow.emissiveIntensity = litNight ? preset.interiorGlow * 1.85 : 0;
      matCurtain.emissiveIntensity = litNight ? preset.windowGlow * 0.55 : 0;
      matOfficeGlass.emissiveIntensity = litNight ? preset.windowGlow * 1.45 : 0;
      matOfficeGlass.envMapIntensity = preset.glassEnvIntensity;
      matWindowGlassPane.envMapIntensity = preset.glassEnvIntensity;
      matStorefrontGlass.envMapIntensity = preset.glassEnvIntensity;
      // Let warm interior light shine clearly through window panes at night while keeping daytime sky reflection
      matWindowGlassPane.opacity = preset.windowGlow > 0.3 ? 0.22 : 0.52;
      matStorefrontGlass.opacity = preset.windowGlow > 0.3 ? 0.16 : 0.34;
      matLanternGlow.emissiveIntensity = litNight ? preset.lampGlow * 1.95 : 0;
      matStringBulb.emissiveIntensity = litNight ? preset.lampGlow * 2.9 : 0;
      matVendScreen.emissiveIntensity = litNight ? preset.lampGlow * 2.0 : 0;
      matNeonCyan.emissiveIntensity = litNight ? preset.lampGlow * 2.4 : 0;
      matNeonPink.emissiveIntensity = litNight ? preset.lampGlow * 2.4 : 0;
      matContourGlow.emissiveIntensity = litNight ? preset.lampGlow * 2.1 : 0;
      matShopStripGlow.emissiveIntensity = litNight ? preset.lampGlow * 2.55 : 0;
      const signGlow = litNight ? preset.lampGlow * 1.55 : 0;
      for (const sm of signMaterials) {
        sm.emissiveIntensity = signGlow;
      }
    },
    setBreakoutCulling: (px: number, pz: number, fwdX: number, fwdZ: number, highAlt: boolean) => {
      for (const b of blockSectors) {
        if (highAlt || b.isLandmark) {
          b.holder.visible = true;
          continue;
        }
        const dx = b.cx - px;
        const dz = b.cz - pz;
        const dist = Math.hypot(dx, dz);
        const dot = dx * fwdX + dz * fwdZ;
        // Keep nearby blocks (within radius+38m) or blocks in front hemisphere within 175m
        b.holder.visible = dist < b.r + 38 || (dist < 175 + b.r && dot > -(b.r + 24));
      }
      const interiorR2 = 45 * 45;
      for (const sh of shopInteriors) {
        if (highAlt) {
          sh.group.visible = false;
          continue;
        }
        const dx = sh.cx - px;
        const dz = sh.cz - pz;
        sh.group.visible = dx * dx + dz * dz < interiorR2;
      }
    },
    resetBreakoutCulling: () => {
      for (const b of blockSectors) b.holder.visible = true;
      for (const sh of shopInteriors) sh.group.visible = true;
    },
    setClearcoatEnabled: (enabled: boolean) => {
      const val = enabled ? 1.0 : 0.0;
      for (const m of clearcoatMats) {
        if (m.clearcoat !== val) {
          m.clearcoat = val;
          m.needsUpdate = true;
        }
      }
    },
    dispose: () => disposeThreeGroup(root, ownedMaterials, ownedTextures),
  };
}
