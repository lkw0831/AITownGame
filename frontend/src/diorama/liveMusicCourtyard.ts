import * as THREE from 'three';
import {
  LIVE_MUSIC_STAGE,
  type LiveStageRadioState,
  type LiveVocalRole,
} from '@aitown/shared';
import { VrmFigure, VRM_MODELS } from '../engine/vrmFigure';
import {
  type DioramaLightingPreset,
  createSignTexture,
  disposeThreeGroup,
  mergeGroupByMaterial,
} from './dioramaPalette';
import { SIDEWALK_Y } from './dioramaInfrastructure';

const GY = SIDEWALK_Y;
const SINGER_UPDATE_DIST_SQ = 95 * 95;

const COURTYARD_SEATS: ReadonlyArray<readonly [number, number]> = [
  [-121, 118.5],
  [-121, 123.5],
  [-121, 128.5],
  [-116.5, 118.5],
  [-116.5, 123.5],
  [-116.5, 128.5],
];

function createAcousticGuitarMesh(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#c87c3c', roughness: 0.45, metalness: 0.08 });
  const backMat = new THREE.MeshStandardMaterial({ color: '#7a4522', roughness: 0.55 });
  const neckMat = new THREE.MeshStandardMaterial({ color: '#3b2618', roughness: 0.6 });
  const holeMat = new THREE.MeshBasicMaterial({ color: '#1b110a' });

  const lowerBout = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.085, 12), bodyMat);
  lowerBout.rotation.x = Math.PI / 2;
  lowerBout.position.set(0, -0.08, 0);
  const upperBout = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.085, 12), bodyMat);
  upperBout.rotation.x = Math.PI / 2;
  upperBout.position.set(0, 0.08, 0);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.052, 12), holeMat);
  hole.position.set(0, 0.02, 0.046);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.44, 0.03), neckMat);
  neck.position.set(0, 0.36, 0.01);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.12, 0.026), backMat);
  head.position.set(0, 0.61, 0.01);
  g.add(lowerBout, upperBout, hole, neck, head);
  return g;
}

function createMicStandMesh(metalMat: THREE.Material, headMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.04, 12), metalMat);
  base.position.y = 0.02;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 1.38, 8), metalMat);
  pole.position.y = 0.71;
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 6), metalMat);
  boom.position.set(-0.08, 1.42, 0);
  boom.rotation.z = 0.52;
  const micHead = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), headMat);
  micHead.position.set(-0.22, 1.49, 0);
  g.add(base, pole, boom, micHead);
  return g;
}

function drawNowPlayingCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: LiveStageRadioState | null,
): void {
  ctx.clearRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#1d1626');
  grad.addColorStop(0.5, '#2b1e36');
  grad.addColorStop(1, '#1d1626');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#f5b864';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  const track = state?.currentTrack ?? null;
  const vocalLabel =
    track?.vocal === 'male' ? '男主唱 LIVE' : track?.vocal === 'female' ? '女主唱 LIVE' : '男女合唱 LIVE';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (track) {
    ctx.fillStyle = '#ffd584';
    ctx.font = '700 42px "PingFang SC", "Microsoft YaHei", sans-serif';
    const headline = track.artist ? `♪ ${track.title} — ${track.artist}` : `♪ ${track.title}`;
    ctx.fillText(headline.slice(0, 28), w / 2, h * 0.41);

    ctx.fillStyle = '#f3a6c8';
    ctx.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`拾光音乐小院 · ${vocalLabel} · 共 ${state?.trackCount ?? 0} 首随机连唱`, w / 2, h * 0.77);
  } else {
    ctx.fillStyle = '#ffe1a8';
    ctx.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('♪ 拾光音乐小院 · 现场双人驻唱', w / 2, h * 0.42);
    ctx.fillStyle = '#b9c6db';
    ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('待接入 OpenList 音乐目录（/music）即可全城同步开唱', w / 2, h * 0.77);
  }
}

/**
 * 拾光音乐小院 (Starlight Music Courtyard) — B7 SW semi-open live music landmark
 * with dual VRM resident singers, glowing now-playing marquee, warm festoon lights & 6 courtyard benches.
 */
export class LiveMusicCourtyard {
  readonly group = new THREE.Group();
  private readonly ownedMats: THREE.Material[] = [];
  private readonly ownedTexs: THREE.Texture[] = [];

  private readonly marqueeCanvas: HTMLCanvasElement;
  private readonly marqueeCtx: CanvasRenderingContext2D;
  private readonly marqueeTex: THREE.CanvasTexture;
  private readonly marqueeMat: THREE.MeshStandardMaterial;
  private readonly glowMats: THREE.MeshStandardMaterial[] = [];
  private readonly coneMat: THREE.MeshBasicMaterial;
  private readonly stageLight: THREE.PointLight;
  private readonly speakerCones: THREE.Mesh[] = [];

  private maleVrm: VrmFigure | null = null;
  private femaleVrm: VrmFigure | null = null;
  private readonly maleSlot = new THREE.Group();
  private readonly femaleSlot = new THREE.Group();
  private readonly guitarGroup: THREE.Group;

  private musicState: LiveStageRadioState | null = null;
  private lastMarqueeKey = '';
  private disposed = false;

  constructor() {
    this.group.name = 'StarlightMusicCourtyard_B7SW';
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.ownedMats.push(m);
      return m;
    };
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      this.ownedTexs.push(t);
      return t;
    };

    const staticBatch = new THREE.Group();
    const { minX, maxX, minZ, maxZ } = LIVE_MUSIC_STAGE.courtyardBounds;
    const cw = maxX - minX; // 29m
    const cd = maxZ - minZ; // 34m
    const cx = (minX + maxX) / 2; // -126
    const cz = (minZ + maxZ) / 2; // 123.5

    // Shared materials
    const stoneFloorMat = trackMat(new THREE.MeshStandardMaterial({ color: '#585c63', roughness: 0.9, metalness: 0.04 }));
    const deckWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#8f5d38', roughness: 0.78, metalness: 0.04 }));
    const darkWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4c3222', roughness: 0.74, metalness: 0.06 }));
    const wallCreamMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ddd4c4', roughness: 0.86 }));
    const metalDarkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#272c35', roughness: 0.45, metalness: 0.65 }));
    const roofTimberMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6b4228', roughness: 0.72, metalness: 0.08 }));
    const plantGreenMat = trackMat(new THREE.MeshStandardMaterial({ color: '#457644', roughness: 0.88 }));
    const micHeadMat = trackMat(new THREE.MeshStandardMaterial({ color: '#d0d6df', roughness: 0.3, metalness: 0.8 }));
    const neonAmberMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffd285',
        emissive: '#ffb84d',
        emissiveIntensity: 0.9,
        roughness: 0.35,
      }),
    );
    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fff4d6',
        emissive: '#ffbd59',
        emissiveIntensity: 1.1,
        roughness: 0.25,
      }),
    );
    const barCounterMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3b2b24', roughness: 0.62 }));
    this.glowMats.push(neonAmberMat, bulbMat);

    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rotY = 0,
    ) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      if (rotY) m.rotation.y = rotY;
      staticBatch.add(m);
      return m;
    };

    // 1. Courtyard stone patio + inner warm wooden listening floor
    addBox(cw, 0.06, cd, cx, GY + 0.03, cz, stoneFloorMat);
    addBox(17.5, 0.025, 22.0, -122.0, GY + 0.065, 123.5, deckWoodMat);

    // 2. Perimeter low walls & wooden slat fences (matching collider openings: east z=118.5..128.5, south x=-125..-117)
    // West backdrop wall (2.4m high)
    addBox(0.7, 2.35, cd, -140.0, GY + 1.18, cz, wallCreamMat);
    addBox(0.85, 0.16, cd + 0.2, -140.0, GY + 2.4, cz, darkWoodMat);
    // North low wall (1.35m)
    addBox(cw - 1.0, 1.25, 0.55, -125.5, GY + 0.63, 106.9, wallCreamMat);
    addBox(cw - 0.8, 0.14, 0.72, -125.5, GY + 1.32, 106.9, darkWoodMat);
    // South low walls (left & right of 8m side gate x=-125..-117)
    addBox(14.5, 1.25, 0.55, -132.25, GY + 0.63, 140.1, wallCreamMat);
    addBox(14.6, 0.14, 0.72, -132.25, GY + 1.32, 140.1, darkWoodMat);
    addBox(5.5, 1.25, 0.55, -114.25, GY + 0.63, 140.1, wallCreamMat);
    addBox(5.6, 0.14, 0.72, -114.25, GY + 1.32, 140.1, darkWoodMat);
    // East low walls (north & south of 10m main entrance z=118.5..128.5)
    addBox(0.55, 1.25, 11.2, -111.9, GY + 0.63, 112.9, wallCreamMat);
    addBox(0.72, 0.14, 11.3, -111.9, GY + 1.32, 112.9, darkWoodMat);
    addBox(0.55, 1.25, 11.2, -111.9, GY + 0.63, 134.1, wallCreamMat);
    addBox(0.72, 0.14, 11.3, -111.9, GY + 1.32, 134.1, darkWoodMat);

    // Decorative shrub planter boxes along low walls
    for (const pz of [110.5, 115.2, 131.8, 136.5]) {
      addBox(0.7, 0.45, 3.2, -112.7, GY + 0.28, pz, darkWoodMat);
      addBox(0.55, 0.42, 2.9, -112.7, GY + 0.65, pz, plantGreenMat);
    }

    // 3. East Main Entrance Archway (spans z = 118.5..128.5, height 4.6m)
    addBox(0.45, 4.5, 0.45, -111.9, GY + 2.25, 118.6, darkWoodMat);
    addBox(0.45, 4.5, 0.45, -111.9, GY + 2.25, 128.4, darkWoodMat);
    addBox(0.65, 0.42, 10.6, -111.9, GY + 4.45, 123.5, darkWoodMat);
    addBox(0.14, 0.12, 9.6, -111.55, GY + 4.2, 123.5, neonAmberMat);

    const gateTex = trackTex(
      createSignTexture('拾光音乐小院 · LIVE', '每日全天候男女双人驻唱 · 免费入座听歌', '#261c2e', '#ffe099', '#f2b866'),
    );
    const gateSignMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: gateTex,
        emissiveMap: gateTex,
        emissive: '#ffffff',
        emissiveIntensity: 0.45,
        roughness: 0.4,
      }),
    );
    this.glowMats.push(gateSignMat);
    const gateSign = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.25, 7.6), gateSignMat);
    gateSign.position.set(-111.5, GY + 5.15, 123.5);
    this.group.add(gateSign);

    // 4. West Raised Timber Live Stage (x: -139.2..-131.0, z: 116.5..130.5, top y = 0.85m)
    const stageH = LIVE_MUSIC_STAGE.stageCenter.y - GY; // 0.69m
    addBox(8.2, stageH, 14.0, -135.1, GY + stageH / 2, 123.5, deckWoodMat);
    // Glowing golden stage edge trim
    addBox(0.12, 0.1, 13.9, -130.98, LIVE_MUSIC_STAGE.stageCenter.y - 0.08, 123.5, neonAmberMat);
    // Stage backdrop walnut slat wall + canopy roof (total height ~5.7m, safe under SW Sky Coaster at y=21m)
    addBox(0.45, 4.3, 13.6, -138.8, LIVE_MUSIC_STAGE.stageCenter.y + 2.15, 123.5, darkWoodMat);
    for (let i = -6; i <= 6; i++) {
      addBox(0.16, 4.1, 0.24, -138.5, LIVE_MUSIC_STAGE.stageCenter.y + 2.1, 123.5 + i * 0.98, deckWoodMat);
    }
    // 4 steel/wood canopy pillars
    for (const [px, pz] of [[-138.7, 116.9], [-138.7, 130.1], [-131.4, 116.9], [-131.4, 130.1]]) {
      addBox(0.28, 4.7, 0.28, px, LIVE_MUSIC_STAGE.stageCenter.y + 2.35, pz, metalDarkMat);
    }
    // Sloped canopy roof
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.22, 14.6), roofTimberMat);
    canopy.position.set(-135.0, LIVE_MUSIC_STAGE.stageCenter.y + 4.78, 123.5);
    canopy.rotation.z = -0.05;
    staticBatch.add(canopy);
    // Roof front light bar
    addBox(0.14, 0.12, 13.2, -130.9, LIVE_MUSIC_STAGE.stageCenter.y + 4.46, 123.5, neonAmberMat);

    // Stage Left & Right PA Speaker Towers
    for (const sz of [118.0, 129.0]) {
      addBox(0.95, 2.2, 0.95, -132.4, LIVE_MUSIC_STAGE.stageCenter.y + 1.1, sz, metalDarkMat);
      for (const cy of [0.65, 1.55]) {
        const cone = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.22, 0.08, 12),
          trackMat(new THREE.MeshStandardMaterial({ color: '#1b1f26', roughness: 0.6 })),
        );
        cone.rotation.z = Math.PI / 2;
        cone.position.set(-131.9, LIVE_MUSIC_STAGE.stageCenter.y + cy, sz);
        this.group.add(cone);
        this.speakerCones.push(cone);
      }
    }

    // 5. Dynamic Glowing Now-Playing Marquee Board above Stage Front (facing East +X)
    this.marqueeCanvas = document.createElement('canvas');
    this.marqueeCanvas.width = 1024;
    this.marqueeCanvas.height = 192;
    this.marqueeCtx = this.marqueeCanvas.getContext('2d')!;
    drawNowPlayingCanvas(this.marqueeCtx, 1024, 192, null);
    this.marqueeTex = trackTex(new THREE.CanvasTexture(this.marqueeCanvas));
    this.marqueeTex.colorSpace = THREE.SRGBColorSpace;
    this.marqueeMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: this.marqueeTex,
        emissiveMap: this.marqueeTex,
        emissive: '#ffffff',
        emissiveIntensity: 0.55,
        roughness: 0.3,
      }),
    );
    const marqueeBox = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.25, 7.6), this.marqueeMat);
    marqueeBox.position.set(-130.85, LIVE_MUSIC_STAGE.stageCenter.y + 5.25, 123.5);
    this.group.add(marqueeBox);

    // Soft additive spotlight cones from stage canopy onto singers (zero shadow cost)
    this.coneMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffd68f',
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    for (const sz of [LIVE_MUSIC_STAGE.maleSinger.z, LIVE_MUSIC_STAGE.femaleSinger.z]) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.75, 4.2, 16, 1, true), this.coneMat);
      cone.position.set(-133.7, LIVE_MUSIC_STAGE.stageCenter.y + 2.3, sz);
      cone.rotation.z = -0.16;
      this.group.add(cone);
    }

    // 6. North Music Courtyard Tea/Craft Bar Counter (x: -136..-121, z: 107.2..110.2)
    addBox(14.6, 1.1, 2.4, -128.5, GY + 0.55, 108.8, barCounterMat);
    addBox(14.9, 0.1, 2.7, -128.5, GY + 1.14, 108.8, deckWoodMat);
    // Bar canopy & 3 warm hanging lanterns
    addBox(15.2, 0.16, 3.2, -128.5, GY + 3.15, 108.9, darkWoodMat);
    for (const bx of [-135.5, -121.5]) {
      addBox(0.2, 3.1, 0.2, bx, GY + 1.55, 110.0, metalDarkMat);
    }
    for (const lx of [-132.5, -128.5, -124.5]) {
      addBox(0.04, 0.55, 0.04, lx, GY + 2.82, 109.5, metalDarkMat);
      addBox(0.3, 0.26, 0.3, lx, GY + 2.45, 109.5, bulbMat);
    }

    // 7. 6 Warm Wooden Courtyard Benches (facing West toward stage, aligned to seat_courtyard_1..6)
    for (const [sx, sz] of COURTYARD_SEATS) {
      // Bench slightly offset behind sit point so seated avatar rests naturally on cushion
      const bx = sx + 0.28;
      addBox(0.58, 0.09, 2.2, bx, GY + 0.46, sz, deckWoodMat);
      addBox(0.08, 0.44, 2.2, bx + 0.26, GY + 0.72, sz, darkWoodMat);
      addBox(0.08, 0.44, 0.08, bx - 0.18, GY + 0.22, sz - 0.85, metalDarkMat);
      addBox(0.08, 0.44, 0.08, bx - 0.18, GY + 0.22, sz + 0.85, metalDarkMat);
      addBox(0.08, 0.44, 0.08, bx + 0.22, GY + 0.22, sz - 0.85, metalDarkMat);
      addBox(0.08, 0.44, 0.08, bx + 0.22, GY + 0.22, sz + 0.85, metalDarkMat);
    }

    // 8. Overhead Warm Courtyard Festoon String Lights (3 diagonal runs from stage roof to east archway)
    const stringRuns: Array<[[number, number, number], [number, number, number]]> = [
      [[-131.0, LIVE_MUSIC_STAGE.stageCenter.y + 4.4, 117.2], [-112.0, GY + 4.3, 118.8]],
      [[-131.0, LIVE_MUSIC_STAGE.stageCenter.y + 4.4, 123.5], [-112.0, GY + 4.3, 123.5]],
      [[-131.0, LIVE_MUSIC_STAGE.stageCenter.y + 4.4, 129.8], [-112.0, GY + 4.3, 128.2]],
    ];
    for (const [p0, p1] of stringRuns) {
      const steps = 9;
      for (let i = 1; i < steps; i++) {
        const u = i / steps;
        const sag = Math.sin(u * Math.PI) * 0.65;
        const x = p0[0] + (p1[0] - p0[0]) * u;
        const y = p0[1] + (p1[1] - p0[1]) * u - sag;
        const z = p0[2] + (p1[2] - p0[2]) * u;
        addBox(0.14, 0.16, 0.14, x, y, z, bulbMat);
      }
    }

    // Merge all static architectural meshes by material (collapses ~100 boxes into ~10 draw calls!)
    this.group.add(mergeGroupByMaterial(staticBatch));

    // 9. Stage Microphone Stands (in front of male & female singers)
    const maleMic = createMicStandMesh(metalDarkMat, micHeadMat);
    maleMic.position.set(LIVE_MUSIC_STAGE.maleSinger.x + 0.62, LIVE_MUSIC_STAGE.maleSinger.y, LIVE_MUSIC_STAGE.maleSinger.z);
    const femaleMic = createMicStandMesh(metalDarkMat, micHeadMat);
    femaleMic.position.set(LIVE_MUSIC_STAGE.femaleSinger.x + 0.62, LIVE_MUSIC_STAGE.femaleSinger.y, LIVE_MUSIC_STAGE.femaleSinger.z);
    this.group.add(maleMic, femaleMic);

    // 10. Single warm stage PointLight (auto-scales with nightFactor; 0 cost in daytime)
    this.stageLight = new THREE.PointLight('#ffca7a', 0, 28, 1.5);
    this.stageLight.position.set(-131.5, LIVE_MUSIC_STAGE.stageCenter.y + 3.6, 123.5);
    this.group.add(this.stageLight);

    // 11. Dual VRM Live Singers (Male + Female)
    this.maleSlot.position.set(
      LIVE_MUSIC_STAGE.maleSinger.x,
      LIVE_MUSIC_STAGE.maleSinger.y,
      LIVE_MUSIC_STAGE.maleSinger.z,
    );
    this.maleSlot.rotation.y = LIVE_MUSIC_STAGE.maleSinger.yaw;

    this.guitarGroup = createAcousticGuitarMesh();
    this.guitarGroup.position.set(0.02, 1.02, 0.24);
    this.guitarGroup.rotation.set(0.08, 0.1, -0.78);
    this.maleSlot.add(this.guitarGroup);

    this.femaleSlot.position.set(
      LIVE_MUSIC_STAGE.femaleSinger.x,
      LIVE_MUSIC_STAGE.femaleSinger.y,
      LIVE_MUSIC_STAGE.femaleSinger.z,
    );
    this.femaleSlot.rotation.y = LIVE_MUSIC_STAGE.femaleSinger.yaw;
    this.group.add(this.maleSlot, this.femaleSlot);

    void VrmFigure.load(VRM_MODELS.hairSampleMale, 1.78).then((fig) => {
      if (this.disposed) {
        fig.dispose();
        return;
      }
      this.maleVrm = fig;
      this.maleSlot.add(fig.root);
    });
    void VrmFigure.load(VRM_MODELS.sendagayaShino, 1.65).then((fig) => {
      if (this.disposed) {
        fig.dispose();
        return;
      }
      this.femaleVrm = fig;
      this.femaleSlot.add(fig.root);
    });
  }

  setMusicState(state: LiveStageRadioState | null): void {
    this.musicState = state;
    const key = `${state?.currentTrack?.id ?? 'none'}|${state?.trackCount ?? 0}`;
    if (key !== this.lastMarqueeKey) {
      this.lastMarqueeKey = key;
      drawNowPlayingCanvas(this.marqueeCtx, this.marqueeCanvas.width, this.marqueeCanvas.height, state);
      this.marqueeTex.needsUpdate = true;
    }
  }

  applyAtmosphere(preset: DioramaLightingPreset): void {
    const night = preset.lampGlow; // 0 in daytime, ~1 at dusk/night
    for (const m of this.glowMats) {
      m.emissiveIntensity = 0.35 + night * 0.95;
    }
    this.marqueeMat.emissiveIntensity = 0.42 + night * 0.78;
    this.coneMat.opacity = 0.03 + night * 0.14;
    this.stageLight.intensity = night > 0.05 ? 3.4 * night : 0;
  }

  update(dt: number, elapsed: number, viewerX: number, viewerZ: number, audioEnergy: number): void {
    const dx = viewerX - LIVE_MUSIC_STAGE.stageCenter.x;
    const dz = viewerZ - LIVE_MUSIC_STAGE.stageCenter.z;
    if (dx * dx + dz * dz > SINGER_UPDATE_DIST_SQ) return;

    const isPlaying = Boolean(this.musicState?.currentTrack);
    const vocal: LiveVocalRole = this.musicState?.currentTrack?.vocal ?? 'duet';
    const maleRole = vocal === 'female' ? 'guitar' : 'lead';
    const femaleRole = vocal === 'male' ? 'harmony' : 'lead';
    this.guitarGroup.visible = maleRole === 'guitar' || vocal === 'duet';

    if (this.maleVrm) {
      this.maleVrm.updateLiveSinging(dt, elapsed, maleRole, 0.0, audioEnergy, isPlaying);
    }
    if (this.femaleVrm) {
      this.femaleVrm.updateLiveSinging(dt, elapsed, femaleRole, 1.85, audioEnergy, isPlaying);
    }

    // Subtle speaker bass pulse
    const pulse = isPlaying ? 1 + Math.min(0.12, audioEnergy * 0.18 + Math.abs(Math.sin(elapsed * 9.2)) * 0.04) : 1;
    for (const cone of this.speakerCones) {
      cone.scale.set(1, pulse, pulse);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.maleVrm?.dispose();
    this.femaleVrm?.dispose();
    disposeThreeGroup(this.group);
    for (const m of this.ownedMats) m.dispose();
    for (const t of this.ownedTexs) t.dispose();
  }
}
