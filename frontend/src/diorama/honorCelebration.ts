import * as THREE from 'three';
import {
  HONOR_BOARD_SLOTS,
  type HonorChampionSlot,
  type HonorWorldState,
  type RecordCelebrationEvent,
} from '@aitown/shared';
import { ArcadeSfxBase, createNoiseBuffer } from '../components/arcade/arcadeAudioBase';

/** World-space position of the B2 MixC crown LED screen center & plaza interaction zone. */
export const HONOR_BILLBOARD_WORLD = { x: -16, y: 16.25, z: -88.58, w: 31.6, h: 10.9 } as const;
export const HONOR_PLAZA_INTERACT_WORLD = { x: -16, z: -84.5, radiusM: 12.5 } as const;

// Exact 1:1 square-pixel canvas ratio matching 31.6×10.9m billboard (2.899:1)
const BILLBOARD_W = 1536;
const BILLBOARD_H = 530;

// High-altitude multi-pattern radiant fireworks (2 InstancedMesh Draw Calls when active, 0 when idle)
const SPARK_POOL = 1500;
const FLASH_POOL = 18;
const LAUNCH_SITES: ReadonlyArray<{ x: number; z: number; spreadX: number; spreadZ: number }> = [
  { x: -14.5, z: 24.0, spreadX: 9.5, spreadZ: 8.0 }, // B5 Pocket Park circular fountain
  { x: -24.0, z: -18.0, spreadX: 5.5, spreadZ: 5.0 }, // B5 West promenade framing MixC billboard
  { x: -6.0, z: -18.0, spreadX: 5.5, spreadZ: 5.0 }, // B5 East promenade framing MixC billboard
];

interface FireworkPalette {
  outer: string;
  inner: string;
  sparkle: string;
}

const FIREWORK_PALETTES: readonly FireworkPalette[] = [
  { outer: '#ff2a55', inner: '#ffd166', sparkle: '#fff7d6' }, // 蓉城红金
  { outer: '#00f0ff', inner: '#ff3df0', sparkle: '#e0faff' }, // 赛博霓虹
  { outer: '#10f5a0', inner: '#fbbf24', sparkle: '#d1fae5' }, // 翠玉流金
  { outer: '#a855f7', inner: '#fb7185', sparkle: '#fef3c7' }, // 紫罗兰星云
  { outer: '#ff6b00', inner: '#fde047', sparkle: '#ffedd5' }, // 烈日橘焰
  { outer: '#38bdf8', inner: '#818cf8', sparkle: '#f8fafc' }, // 湛蓝银河
];

type FireworkPattern =
  | 'double_peony'
  | 'golden_willow'
  | 'saturn_ring'
  | 'chrysanthemum_crackle'
  | 'crossette_cluster'
  | 'heart_bloom';

const PATTERN_SEQUENCE: readonly FireworkPattern[] = [
  'double_peony',
  'golden_willow',
  'saturn_ring',
  'chrysanthemum_crackle',
  'crossette_cluster',
  'heart_bloom',
];

type ParticleKind = 'rocket' | 'bomblet' | 'star' | 'trail';

interface FireworkParticle {
  alive: boolean;
  kind: ParticleKind;
  pattern: FireworkPattern;
  paletteIdx: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  gravity: number;
  drag: number;
  baseScale: number;
  stretchFactor: number;
  strobe: boolean;
  shedTrail: boolean;
  trailTimer: number;
  color: THREE.Color;
  endColor: THREE.Color;
}

interface BurstFlash {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  maxScale: number;
  color: THREE.Color;
}

class CelebrationSfx extends ArcadeSfxBase {
  private noiseBuf: AudioBuffer | null = null;
  private lastBurstAt = 0;

  playRecordFanfare(): void {
    const ctx = this.ensure();
    if (!ctx || ctx.state !== 'running') return;
    if (!this.noiseBuf) this.noiseBuf = createNoiseBuffer(ctx, 0.7);

    // Celebratory pentatonic chime fanfare
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.tone(
        freq,
        freq,
        idx === notes.length - 1 ? 0.58 : 0.16,
        idx === notes.length - 1 ? 0.085 : 0.06,
        'triangle',
        idx * 0.085,
      );
    });
  }

  playShellBurst(isFinale = false): void {
    const ctx = this.ensure();
    if (!ctx || ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastBurstAt < 380) return;
    this.lastBurstAt = nowMs;
    if (!this.noiseBuf) this.noiseBuf = createNoiseBuffer(ctx, 0.7);

    const t0 = ctx.currentTime;
    // Deep warm boom + bright airy crackle
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isFinale ? 780 : 560, t0);
    filter.frequency.exponentialRampToValueAtTime(115, t0 + 0.52);
    const gain = ctx.createGain();
    const peak = isFinale ? 0.095 : 0.072;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.58);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + 0.62);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

export class HonorCelebrationSystem {
  readonly group = new THREE.Group();
  readonly billboardHitMesh: THREE.Mesh;

  private readonly billboardCanvas: HTMLCanvasElement;
  private readonly billboardCtx: CanvasRenderingContext2D;
  private readonly billboardTex: THREE.CanvasTexture;
  private readonly billboardMat: THREE.MeshBasicMaterial;
  private readonly billboardGeo: THREE.PlaneGeometry;

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkGeo: THREE.OctahedronGeometry;
  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly particles: FireworkParticle[] = [];
  private particleCursor = 0;

  private readonly flashMesh: THREE.InstancedMesh;
  private readonly flashGeo: THREE.IcosahedronGeometry;
  private readonly flashMat: THREE.MeshBasicMaterial;
  private readonly flashes: BurstFlash[] = [];

  private readonly dummyObj = new THREE.Object3D();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();

  private fireworkSpawnAccum = 0;
  private shellSeq = 0;

  private readonly sfx = new CelebrationSfx();
  private slots: HonorChampionSlot[] = HONOR_BOARD_SLOTS.map((s) => ({
    slotId: s.id,
    champion: null,
    top3: [],
  }));
  private activeCelebration: RecordCelebrationEvent | null = null;
  private serverClockOffsetMs = 0;
  private lastBillboardDrawMs = 0;
  private marqueeOffsetPx = 0;
  private soundEnabled = true;

  constructor() {
    this.group.name = 'CommunityHonorCelebrationSystem';

    // 1. B2 MixC Giant Crown LED Billboard — strictly 1 Dynamic CanvasTexture = 1 Draw Call
    this.billboardCanvas = document.createElement('canvas');
    this.billboardCanvas.width = BILLBOARD_W;
    this.billboardCanvas.height = BILLBOARD_H;
    this.billboardCtx = this.billboardCanvas.getContext('2d')!;
    this.billboardTex = new THREE.CanvasTexture(this.billboardCanvas);
    this.billboardTex.colorSpace = THREE.SRGBColorSpace;
    this.billboardTex.anisotropy = 16;
    this.billboardMat = new THREE.MeshBasicMaterial({
      map: this.billboardTex,
      toneMapped: false,
    });
    this.billboardGeo = new THREE.PlaneGeometry(HONOR_BILLBOARD_WORLD.w, HONOR_BILLBOARD_WORLD.h);
    this.billboardHitMesh = new THREE.Mesh(this.billboardGeo, this.billboardMat);
    this.billboardHitMesh.position.set(
      HONOR_BILLBOARD_WORLD.x,
      HONOR_BILLBOARD_WORLD.y,
      HONOR_BILLBOARD_WORLD.z,
    );
    this.billboardHitMesh.userData = { honorBillboard: true };
    this.group.add(this.billboardHitMesh);

    // 2. Fine Velocity-Stretched Additive Fireworks Pool — 1 Draw Call (0 when idle)
    this.sparkGeo = new THREE.OctahedronGeometry(0.115, 0);
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, this.sparkMat, SPARK_POOL);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.visible = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < SPARK_POOL; i++) {
      this.sparkMesh.setMatrixAt(i, zeroMat);
      this.sparkMesh.setColorAt(i, white);
      this.particles.push({
        alive: false,
        kind: 'star',
        pattern: 'double_peony',
        paletteIdx: 0,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        gravity: 6.5,
        drag: 0.96,
        baseScale: 1,
        stretchFactor: 1,
        strobe: false,
        shedTrail: false,
        trailTimer: 0,
        color: new THREE.Color('#ffd166'),
        endColor: new THREE.Color('#ff2a55'),
      });
    }
    this.group.add(this.sparkMesh);

    // 3. Soft Luminous Detonation Flash Halos — 1 Draw Call (0 when idle)
    this.flashGeo = new THREE.IcosahedronGeometry(1.0, 1);
    this.flashMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.flashMesh = new THREE.InstancedMesh(this.flashGeo, this.flashMat, FLASH_POOL);
    this.flashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flashMesh.frustumCulled = false;
    this.flashMesh.visible = false;
    for (let i = 0; i < FLASH_POOL; i++) {
      this.flashMesh.setMatrixAt(i, zeroMat);
      this.flashMesh.setColorAt(i, white);
      this.flashes.push({
        alive: false,
        x: 0,
        y: -100,
        z: 0,
        age: 0,
        life: 0.35,
        maxScale: 5.5,
        color: new THREE.Color('#fde047'),
      });
    }
    this.group.add(this.flashMesh);

    this.redrawBillboard(Date.now());
  }

  private nowServerMs(): number {
    return Date.now() + this.serverClockOffsetMs;
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
  }

  hydrateWorldState(state: HonorWorldState): void {
    this.serverClockOffsetMs = state.serverNowMs - Date.now();
    this.slots = state.slots;
    this.activeCelebration = state.activeCelebration;
    this.redrawBillboard(this.nowServerMs());
  }

  syncBoardSlots(slots: HonorChampionSlot[]): void {
    this.slots = slots;
    this.redrawBillboard(this.nowServerMs());
  }

  triggerCelebration(event: RecordCelebrationEvent, serverNowMs: number): void {
    this.serverClockOffsetMs = serverNowMs - Date.now();
    this.activeCelebration = event;
    this.fireworkSpawnAccum = 1.2; // immediately fire opening 3-shell salute
    this.redrawBillboard(this.nowServerMs());
    if (this.soundEnabled) {
      this.sfx.playRecordFanfare();
    }
  }

  update(dt: number, elapsed: number): void {
    const nowMs = this.nowServerMs();

    // 1. Expire celebration once billboard window ends
    if (this.activeCelebration && nowMs - this.activeCelebration.startedAt >= this.activeCelebration.billboardDurationMs) {
      this.activeCelebration = null;
      this.redrawBillboard(nowMs);
    }

    // 2. Redraw LED billboard at throttled cadence (~10Hz in celebration, ~5Hz in marquee)
    const isCelebrating = this.activeCelebration !== null;
    const redrawIntervalMs = isCelebrating ? 100 : 200;
    this.marqueeOffsetPx += dt * 78;
    if (nowMs - this.lastBillboardDrawMs >= redrawIntervalMs) {
      this.lastBillboardDrawMs = nowMs;
      this.redrawBillboard(nowMs);
    }

    // 3. Choreographed High-Altitude Sky Fireworks (with Grand Finale barrage in final 5 seconds)
    if (this.activeCelebration) {
      const celAgeMs = nowMs - this.activeCelebration.startedAt;
      const fwDurMs = this.activeCelebration.fireworksDurationMs;
      if (celAgeMs >= 0 && celAgeMs < fwDurMs) {
        const isFinale = celAgeMs >= fwDurMs - 5_000;
        const cadence = isFinale ? 0.48 : 0.88;
        this.fireworkSpawnAccum += dt;
        if (this.fireworkSpawnAccum >= cadence) {
          this.fireworkSpawnAccum = 0;
          if (isFinale) {
            this.launchFireworkShell(true);
            this.launchFireworkShell(true);
          } else {
            this.launchFireworkShell(false);
            if (Math.random() < 0.55) this.launchFireworkShell(false);
          }
        }
      }
    }
    this.updateFireworks(dt, elapsed);
  }

  private allocParticle(): FireworkParticle | null {
    const len = this.particles.length;
    for (let n = 0; n < len; n++) {
      const idx = (this.particleCursor + n) % len;
      if (!this.particles[idx].alive) {
        this.particleCursor = (idx + 1) % len;
        return this.particles[idx];
      }
    }
    return null;
  }

  private spawnFlash(x: number, y: number, z: number, hex: string, maxScale: number): void {
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i];
      if (!f.alive) {
        f.alive = true;
        f.x = x;
        f.y = y;
        f.z = z;
        f.age = 0;
        f.life = 0.34;
        f.maxScale = maxScale;
        f.color.set(hex);
        return;
      }
    }
  }

  private launchFireworkShell(isFinale: boolean): void {
    const p = this.allocParticle();
    if (!p) return;
    const site = LAUNCH_SITES[this.shellSeq % LAUNCH_SITES.length];
    const pattern = PATTERN_SEQUENCE[this.shellSeq % PATTERN_SEQUENCE.length];
    const paletteIdx = (this.shellSeq + Math.floor(Math.random() * 2)) % FIREWORK_PALETTES.length;
    this.shellSeq++;

    const ox = (Math.random() - 0.5) * 2 * site.spreadX;
    const oz = (Math.random() - 0.5) * 2 * site.spreadZ;
    // Towering burst altitude: y = 30m..48m (soaring high above the 22m MixC LED crown!)
    const ascendLife = 1.05 + Math.random() * 0.4;
    const vy = (isFinale ? 36 : 33) + Math.random() * 11;

    p.alive = true;
    p.kind = 'rocket';
    p.pattern = pattern;
    p.paletteIdx = paletteIdx;
    p.x = site.x + ox;
    p.y = 2.2;
    p.z = site.z + oz;
    p.vx = (Math.random() - 0.5) * 3.8;
    p.vy = vy;
    p.vz = (Math.random() - 0.5) * 3.8;
    p.age = 0;
    p.life = ascendLife;
    p.gravity = 7.4;
    p.drag = 0.994;
    p.baseScale = 1.7;
    p.stretchFactor = 3.2;
    p.strobe = false;
    p.shedTrail = true;
    p.trailTimer = 0;
    p.color.set('#fff7d6');
    p.endColor.set('#f59e0b');
  }

  private spawnTrailSpark(x: number, y: number, z: number, colorHex: string, scale = 0.62, life = 0.42): void {
    const t = this.allocParticle();
    if (!t) return;
    t.alive = true;
    t.kind = 'trail';
    t.pattern = 'double_peony';
    t.paletteIdx = 0;
    t.x = x + (Math.random() - 0.5) * 0.25;
    t.y = y + (Math.random() - 0.5) * 0.25;
    t.z = z + (Math.random() - 0.5) * 0.25;
    t.vx = (Math.random() - 0.5) * 1.4;
    t.vy = -0.6 + (Math.random() - 0.5) * 1.2;
    t.vz = (Math.random() - 0.5) * 1.4;
    t.age = 0;
    t.life = life + Math.random() * 0.18;
    t.gravity = 2.6;
    t.drag = 0.92;
    t.baseScale = scale;
    t.stretchFactor = 1.2;
    t.strobe = true;
    t.shedTrail = false;
    t.trailTimer = 0;
    t.color.set(colorHex);
    t.endColor.set('#f97316');
  }

  private spawnStar(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    gravity: number;
    drag: number;
    scale: number;
    stretch: number;
    strobe: boolean;
    shedTrail: boolean;
    colorHex: string;
    endColorHex: string;
  }): void {
    const p = this.allocParticle();
    if (!p) return;
    p.alive = true;
    p.kind = 'star';
    p.pattern = 'double_peony';
    p.paletteIdx = 0;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx;
    p.vy = opts.vy;
    p.vz = opts.vz;
    p.age = 0;
    p.life = opts.life;
    p.gravity = opts.gravity;
    p.drag = opts.drag;
    p.baseScale = opts.scale;
    p.stretchFactor = opts.stretch;
    p.strobe = opts.strobe;
    p.shedTrail = opts.shedTrail;
    p.trailTimer = Math.random() * 0.06;
    p.color.set(opts.colorHex);
    p.endColor.set(opts.endColorHex);
  }

  private detonateShell(rocket: FireworkParticle): void {
    const { x, y, z, pattern, paletteIdx } = rocket;
    const pal = FIREWORK_PALETTES[paletteIdx % FIREWORK_PALETTES.length];
    const isFinale =
      this.activeCelebration !== null &&
      this.nowServerMs() - this.activeCelebration.startedAt >= this.activeCelebration.fireworksDurationMs - 5_000;

    this.spawnFlash(x, y, z, pal.sparkle, pattern === 'golden_willow' ? 7.2 : 6.0);
    if (this.soundEnabled) {
      this.sfx.playShellBurst(isFinale);
    }

    if (pattern === 'double_peony') {
      // Dense outer jewel sphere (72 fine streaks) + bright contrasting inner core (30)
      for (let i = 0; i < 72; i++) {
        const u = Math.random();
        const v = Math.random();
        const theta = u * Math.PI * 2;
        const phi = Math.acos(2 * v - 1);
        const speed = 13.5 + Math.random() * 4.2;
        this.spawnStar({
          x,
          y,
          z,
          vx: Math.sin(phi) * Math.cos(theta) * speed,
          vy: Math.cos(phi) * speed + 1.5,
          vz: Math.sin(phi) * Math.sin(theta) * speed,
          life: 1.55 + Math.random() * 0.55,
          gravity: 5.2,
          drag: 0.962,
          scale: 0.95 + Math.random() * 0.45,
          stretch: 3.4,
          strobe: i % 4 === 0,
          shedTrail: i % 5 === 0,
          colorHex: pal.outer,
          endColorHex: pal.sparkle,
        });
      }
      for (let i = 0; i < 30; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const speed = 6.2 + Math.random() * 2.8;
        this.spawnStar({
          x,
          y,
          z,
          vx: Math.sin(phi) * Math.cos(theta) * speed,
          vy: Math.cos(phi) * speed + 1.2,
          vz: Math.sin(phi) * Math.sin(theta) * speed,
          life: 1.25 + Math.random() * 0.45,
          gravity: 4.5,
          drag: 0.96,
          scale: 1.15,
          stretch: 2.2,
          strobe: true,
          shedTrail: false,
          colorHex: pal.sparkle,
          endColorHex: pal.inner,
        });
      }
      return;
    }

    if (pattern === 'golden_willow') {
      // Long-hanging weeping willow canopy of shimmering champagne gold strands
      for (let i = 0; i < 68; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const speed = 9.5 + Math.random() * 6.5;
        this.spawnStar({
          x,
          y,
          z,
          vx: Math.sin(phi) * Math.cos(theta) * speed,
          vy: Math.cos(phi) * speed * 0.85 + 2.8,
          vz: Math.sin(phi) * Math.sin(theta) * speed,
          life: 2.35 + Math.random() * 0.85,
          gravity: 6.4,
          drag: 0.952,
          scale: 0.9 + Math.random() * 0.35,
          stretch: 4.2,
          strobe: true,
          shedTrail: i % 3 === 0,
          colorHex: '#fff7d6',
          endColorHex: '#f59e0b',
        });
      }
      return;
    }

    if (pattern === 'saturn_ring') {
      // Crisp tilted glowing ring + contrasting central star globe
      const tiltX = (Math.random() - 0.5) * 1.1;
      const tiltZ = (Math.random() - 0.5) * 1.1;
      const euler = new THREE.Euler(tiltX, Math.random() * Math.PI, tiltZ);
      for (let i = 0; i < 52; i++) {
        const a = (i / 52) * Math.PI * 2;
        const speed = 15.0 + (Math.random() - 0.5) * 1.2;
        this.tmpDir.set(Math.cos(a) * speed, 0, Math.sin(a) * speed).applyEuler(euler);
        this.spawnStar({
          x,
          y,
          z,
          vx: this.tmpDir.x,
          vy: this.tmpDir.y + 1.5,
          vz: this.tmpDir.z,
          life: 1.65 + Math.random() * 0.35,
          gravity: 4.2,
          drag: 0.965,
          scale: 1.05,
          stretch: 3.1,
          strobe: i % 3 === 0,
          shedTrail: i % 6 === 0,
          colorHex: pal.inner,
          endColorHex: pal.sparkle,
        });
      }
      for (let i = 0; i < 30; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const speed = 7.5 + Math.random() * 2.5;
        this.spawnStar({
          x,
          y,
          z,
          vx: Math.sin(phi) * Math.cos(theta) * speed,
          vy: Math.cos(phi) * speed + 1.5,
          vz: Math.sin(phi) * Math.sin(theta) * speed,
          life: 1.45 + Math.random() * 0.4,
          gravity: 4.8,
          drag: 0.96,
          scale: 1.0,
          stretch: 2.2,
          strobe: false,
          shedTrail: false,
          colorHex: pal.outer,
          endColorHex: pal.sparkle,
        });
      }
      return;
    }

    if (pattern === 'chrysanthemum_crackle') {
      // High-velocity wide starburst that glitters & crackles as it expands
      for (let i = 0; i < 76; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const speed = 15.5 + Math.random() * 5.0;
        this.spawnStar({
          x,
          y,
          z,
          vx: Math.sin(phi) * Math.cos(theta) * speed,
          vy: Math.cos(phi) * speed + 1.8,
          vz: Math.sin(phi) * Math.sin(theta) * speed,
          life: 1.7 + Math.random() * 0.65,
          gravity: 5.0,
          drag: 0.958,
          scale: 0.95 + Math.random() * 0.45,
          stretch: 3.8,
          strobe: true,
          shedTrail: i % 4 === 0,
          colorHex: i % 2 === 0 ? pal.outer : pal.inner,
          endColorHex: '#ffffff',
        });
      }
      return;
    }

    if (pattern === 'crossette_cluster') {
      // 8 bright sub-bomblets burst outward and each splits into a secondary glitter flower!
      for (let i = 0; i < 8; i++) {
        const p = this.allocParticle();
        if (!p) break;
        const a = (i / 8) * Math.PI * 2 + Math.random() * 0.2;
        const elev = (i % 2 === 0 ? 0.32 : -0.22) + (Math.random() - 0.5) * 0.2;
        const speed = 13.5 + Math.random() * 2.5;
        p.alive = true;
        p.kind = 'bomblet';
        p.pattern = pattern;
        p.paletteIdx = (paletteIdx + (i % 2)) % FIREWORK_PALETTES.length;
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = Math.cos(a) * Math.cos(elev) * speed;
        p.vy = Math.sin(elev) * speed + 3.2;
        p.vz = Math.sin(a) * Math.cos(elev) * speed;
        p.age = 0;
        p.life = 0.42 + Math.random() * 0.14;
        p.gravity = 4.6;
        p.drag = 0.975;
        p.baseScale = 1.65;
        p.stretchFactor = 2.6;
        p.strobe = false;
        p.shedTrail = true;
        p.trailTimer = 0;
        p.color.set(pal.sparkle);
        p.endColor.set(pal.outer);
      }
      return;
    }

    // heart_bloom: Radiant 3D parametric heart facing the B5/B2 plaza camera
    const yaw = (Math.random() - 0.5) * 0.55;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (let i = 0; i < 56; i++) {
      const t = (i / 56) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(t), 3) * 0.82;
      const hy = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.82;
      this.spawnStar({
        x,
        y,
        z,
        vx: hx * cosY,
        vy: hy + 2.2,
        vz: -hx * sinY,
        life: 1.85 + Math.random() * 0.4,
        gravity: 3.6,
        drag: 0.962,
        scale: 1.15,
        stretch: 2.3,
        strobe: i % 3 === 0,
        shedTrail: i % 5 === 0,
        colorHex: '#ff3b7f',
        endColorHex: '#fde047',
      });
    }
    for (let i = 0; i < 18; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 5.5 + Math.random() * 3.0;
      this.spawnStar({
        x,
        y,
        z,
        vx: Math.sin(phi) * Math.cos(theta) * speed,
        vy: Math.cos(phi) * speed + 1.5,
        vz: Math.sin(phi) * Math.sin(theta) * speed,
        life: 1.4 + Math.random() * 0.4,
        gravity: 4.0,
        drag: 0.96,
        scale: 0.9,
        stretch: 1.8,
        strobe: true,
        shedTrail: false,
        colorHex: '#fef08a',
        endColorHex: '#fb7185',
      });
    }
  }

  private detonateBomblet(b: FireworkParticle): void {
    const pal = FIREWORK_PALETTES[b.paletteIdx % FIREWORK_PALETTES.length];
    this.spawnFlash(b.x, b.y, b.z, pal.sparkle, 3.0);
    for (let i = 0; i < 14; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 6.5 + Math.random() * 4.5;
      this.spawnStar({
        x: b.x,
        y: b.y,
        z: b.z,
        vx: Math.sin(phi) * Math.cos(theta) * speed,
        vy: Math.cos(phi) * speed + 0.8,
        vz: Math.sin(phi) * Math.sin(theta) * speed,
        life: 0.95 + Math.random() * 0.45,
        gravity: 5.5,
        drag: 0.952,
        scale: 0.85,
        stretch: 2.6,
        strobe: true,
        shedTrail: false,
        colorHex: pal.outer,
        endColorHex: pal.sparkle,
      });
    }
  }

  private updateFireworks(dt: number, elapsed: number): void {
    const step = Math.min(dt, 0.05);
    const frameDragPow = step * 60;
    let anySpark = false;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.alive) {
        this.tmpMat.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }

      p.age += step;
      if (p.age >= p.life) {
        p.alive = false;
        if (p.kind === 'rocket') {
          this.detonateShell(p);
        } else if (p.kind === 'bomblet') {
          this.detonateBomblet(p);
        }
        this.tmpMat.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }

      anySpark = true;
      const dragMul = Math.pow(p.drag, frameDragPow);
      p.vx *= dragMul;
      p.vz *= dragMul;
      p.vy = p.vy * dragMul - p.gravity * step;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.z += p.vz * step;

      if (p.shedTrail) {
        p.trailTimer -= step;
        if (p.trailTimer <= 0) {
          p.trailTimer = p.kind === 'rocket' ? 0.03 : 0.085;
          this.spawnTrailSpark(
            p.x,
            p.y,
            p.z,
            p.kind === 'rocket' ? '#fde68a' : '#fef3c7',
            p.kind === 'rocket' ? 0.72 : 0.45,
            p.kind === 'rocket' ? 0.36 : 0.28,
          );
        }
      }

      const t = p.age / p.life;
      const fade = p.kind === 'rocket' || p.kind === 'bomblet' ? 1 : Math.max(0.02, 1 - t * t);
      const twinkle =
        p.strobe && t > 0.38
          ? 0.35 + 0.85 * Math.max(0, Math.sin(elapsed * 28 + i * 3.7))
          : 1;
      const s = p.baseScale * fade * twinkle;

      // Align fine octahedron spark along its velocity vector for silky comet streaks
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      this.tmpPos.set(p.x, p.y, p.z);
      if (speed > 0.4) {
        this.tmpDir.set(p.vx / speed, p.vy / speed, p.vz / speed);
        this.tmpQuat.setFromUnitVectors(this.upVec, this.tmpDir);
        const stretch = 1 + Math.min(p.stretchFactor, speed * 0.16);
        this.tmpScale.set(s * 0.85, s * stretch, s * 0.85);
      } else {
        this.tmpQuat.identity();
        this.tmpScale.setScalar(s);
      }
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMat);

      this.tmpColor.copy(p.color).lerp(p.endColor, Math.min(1, t * 1.15));
      if (p.strobe && t > 0.5 && twinkle > 0.95) {
        this.tmpColor.setRGB(
          Math.min(1, this.tmpColor.r + 0.45),
          Math.min(1, this.tmpColor.g + 0.45),
          Math.min(1, this.tmpColor.b + 0.45),
        );
      }
      this.sparkMesh.setColorAt(i, this.tmpColor);
    }

    this.sparkMesh.visible = anySpark;
    if (anySpark) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // Update transient detonation flash halos
    let anyFlash = false;
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i];
      if (!f.alive) {
        this.dummyObj.position.set(0, -100, 0);
        this.dummyObj.scale.setScalar(0);
        this.dummyObj.updateMatrix();
        this.flashMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }
      f.age += step;
      if (f.age >= f.life) {
        f.alive = false;
        this.dummyObj.position.set(0, -100, 0);
        this.dummyObj.scale.setScalar(0);
        this.dummyObj.updateMatrix();
        this.flashMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }
      anyFlash = true;
      const t = f.age / f.life;
      const scale = f.maxScale * Math.sin(t * Math.PI);
      this.dummyObj.position.set(f.x, f.y, f.z);
      this.dummyObj.scale.setScalar(Math.max(0.05, scale));
      this.dummyObj.updateMatrix();
      this.flashMesh.setMatrixAt(i, this.dummyObj.matrix);
      this.tmpColor.copy(f.color).multiplyScalar(Math.max(0.05, 1 - t));
      this.flashMesh.setColorAt(i, this.tmpColor);
    }
    this.flashMesh.visible = anyFlash;
    if (anyFlash) {
      this.flashMesh.instanceMatrix.needsUpdate = true;
      if (this.flashMesh.instanceColor) this.flashMesh.instanceColor.needsUpdate = true;
    }
  }

  private redrawBillboard(nowMs: number): void {
    const ctx = this.billboardCtx;
    if (this.activeCelebration) {
      this.drawCelebrationScreen(ctx, this.activeCelebration, nowMs);
    } else {
      this.drawRegularRotationScreen(ctx, nowMs);
    }
    this.billboardTex.needsUpdate = true;
  }

  private drawCelebrationScreen(
    ctx: CanvasRenderingContext2D,
    ev: RecordCelebrationEvent,
    nowMs: number,
  ): void {
    const elapsedSec = Math.max(0, (nowMs - ev.startedAt) / 1000);
    const totalSec = ev.billboardDurationMs / 1000;
    const progress = Math.min(1, elapsedSec / totalSec);
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 7.5);

    const grad = ctx.createRadialGradient(
      BILLBOARD_W / 2,
      BILLBOARD_H * 0.45,
      60,
      BILLBOARD_W / 2,
      BILLBOARD_H / 2,
      900,
    );
    grad.addColorStop(0, '#b91c1c');
    grad.addColorStop(0.55, '#7f1d1d');
    grad.addColorStop(1, '#290a0a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, BILLBOARD_W, BILLBOARD_H);

    for (let i = 0; i < 42; i++) {
      const seed = i * 97.3;
      const sx = ((seed * 18.7 + elapsedSec * (60 + (i % 5) * 20)) % (BILLBOARD_W + 60)) - 30;
      const sy = ((seed * 9.5 + elapsedSec * (78 + (i % 4) * 24)) % (BILLBOARD_H + 40)) - 20;
      ctx.fillStyle = i % 3 === 0 ? '#fef08a' : i % 3 === 1 ? '#fbbf24' : '#fb7185';
      ctx.globalAlpha = 0.55 + 0.35 * Math.sin(elapsedSec * 6 + i);
      ctx.fillRect(sx, sy, i % 2 === 0 ? 14 : 10, 8);
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = pulse > 0.5 ? '#fde047' : '#f59e0b';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, BILLBOARD_W - 28, BILLBOARD_H - 28);
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.5)';
    ctx.lineWidth = 3;
    ctx.strokeRect(30, 30, BILLBOARD_W - 60, BILLBOARD_H - 60);

    drawRoundedRect(ctx, 250, 42, BILLBOARD_W - 500, 66, 33);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 38px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#450a0a';
    ctx.fillText('🎊 全城号外 · 刷新社区历史最高纪录！ 🎊', BILLBOARD_W / 2, 76);

    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 16;
    ctx.font = '900 92px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fef9c3';
    const heroLine = truncateText(ctx, `🏆 ${ev.displayName} 🏆`, BILLBOARD_W - 160);
    ctx.fillText(heroLine, BILLBOARD_W / 2, 198);

    drawRoundedRect(ctx, 150, 272, BILLBOARD_W - 300, 102, 24);
    ctx.fillStyle = 'rgba(24, 9, 9, 0.74)';
    ctx.fill();
    ctx.strokeStyle = ev.accentHex;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.font = '800 52px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fde047';
    const scoreLine = truncateText(
      ctx,
      `${ev.icon} ${ev.slotTitle}   ·   ${ev.metricLabel}`,
      BILLBOARD_W - 350,
    );
    ctx.fillText(scoreLine, BILLBOARD_W / 2, 324);

    const subText =
      ev.prevChampionName && ev.prevChampionName !== ev.displayName
        ? `力克原榜首【${ev.prevChampionName}】，强势登顶玉林社区历史第一！`
        : ev.prevChampionName === ev.displayName
          ? '自我超越再创巅峰，稳坐社区历史榜首宝座！'
          : '首登社区历史榜首，树立全新玉林街区标杆！';
    ctx.font = '700 34px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fecaca';
    ctx.fillText(truncateText(ctx, subText, BILLBOARD_W - 140), BILLBOARD_W / 2, 424);

    const barX = 92;
    const barY = 474;
    const barW = BILLBOARD_W - 184;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(barX, barY, barW, 16);
    ctx.fillStyle = '#fde047';
    ctx.fillRect(barX, barY, barW * (1 - progress), 16);
  }

  private drawRegularRotationScreen(ctx: CanvasRenderingContext2D, nowMs: number): void {
    const bg = ctx.createLinearGradient(0, 0, 0, BILLBOARD_H);
    bg.addColorStop(0, '#0b1120');
    bg.addColorStop(0.55, '#111827');
    bg.addColorStop(1, '#1e1b2e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, BILLBOARD_W, BILLBOARD_H);

    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let y = 0; y < BILLBOARD_H; y += 8) {
      ctx.fillRect(0, y, BILLBOARD_W, 2);
    }

    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, BILLBOARD_W - 16, BILLBOARD_H - 16);

    const hdrGrad = ctx.createLinearGradient(0, 0, BILLBOARD_W, 0);
    hdrGrad.addColorStop(0, '#1e293b');
    hdrGrad.addColorStop(0.5, '#78350f');
    hdrGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = hdrGrad;
    ctx.fillRect(14, 14, BILLBOARD_W - 28, 74);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '900 40px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fde68a';
    ctx.fillText('★ 成都·玉林社区 荣耀巨幕 · 全城历史榜首', 38, 51);

    const totalPages = Math.ceil(HONOR_BOARD_SLOTS.length / 3);
    const pageIdx = Math.floor(nowMs / 6500) % totalPages;
    ctx.textAlign = 'right';
    ctx.font = '700 26px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('点击巨幕查看完整总榜', BILLBOARD_W - 166, 51);
    for (let p = 0; p < totalPages; p++) {
      ctx.beginPath();
      ctx.arc(BILLBOARD_W - 128 + p * 30, 51, p === pageIdx ? 8 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = p === pageIdx ? '#fbbf24' : '#475569';
      ctx.fill();
    }

    const slotMap = new Map(this.slots.map((s) => [s.slotId, s]));
    const pageSpecs = HONOR_BOARD_SLOTS.slice(pageIdx * 3, pageIdx * 3 + 3);
    const cardCount = pageSpecs.length;
    const gap = 26;
    const padX = 34;
    const cardW = (BILLBOARD_W - padX * 2 - gap * (cardCount - 1)) / cardCount;
    const cardY = 106;
    const cardH = 328;

    pageSpecs.forEach((spec, i) => {
      const cx = padX + i * (cardW + gap);
      const standing = slotMap.get(spec.id);
      const champ = standing?.champion ?? null;

      drawRoundedRect(ctx, cx, cardY, cardW, cardH, 22);
      ctx.fillStyle = champ ? 'rgba(30, 41, 59, 0.92)' : 'rgba(15, 23, 42, 0.85)';
      ctx.fill();
      ctx.strokeStyle = champ ? spec.accentHex : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = champ ? 4 : 2.5;
      ctx.stroke();

      drawRoundedRect(ctx, cx + 20, cardY + 16, cardW - 40, 8, 4);
      ctx.fillStyle = spec.accentHex;
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.font = '800 34px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(truncateText(ctx, `${spec.icon} ${spec.shortTitle}`, cardW - 44), cx + 24, cardY + 66);

      ctx.font = '700 23px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(spec.venueName, cx + 24, cardY + 106);

      if (champ) {
        ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
        ctx.fillStyle = '#fbbf24';
        ctx.fillText('👑 当前历史榜首', cx + 24, cardY + 154);

        ctx.font = '900 50px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
        ctx.fillStyle = '#fef9c3';
        ctx.fillText(truncateText(ctx, champ.displayName, cardW - 48), cx + 24, cardY + 212);

        drawRoundedRect(ctx, cx + 22, cardY + 250, cardW - 44, 58, 14);
        ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
        ctx.fill();
        ctx.font = '800 34px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
        ctx.fillStyle = '#fde047';
        ctx.textAlign = 'center';
        ctx.fillText(truncateText(ctx, champ.metricLabel, cardW - 64), cx + cardW / 2, cardY + 280);
      } else {
        ctx.textAlign = 'center';
        ctx.font = '800 42px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('✨ 虚位以待 ✨', cx + cardW / 2, cardY + 202);

        ctx.font = '700 25px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('快来刷榜，赢全城高空绚烂礼花秀！', cx + cardW / 2, cardY + 264);
      }
    });

    ctx.fillStyle = '#7f1d1d';
    ctx.fillRect(14, BILLBOARD_H - 74, BILLBOARD_W - 28, 60);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(14, BILLBOARD_H - 78, BILLBOARD_W - 28, 4);

    const tickerParts: string[] = [];
    for (const spec of HONOR_BOARD_SLOTS) {
      const champ = slotMap.get(spec.id)?.champion;
      if (champ) {
        tickerParts.push(`${spec.icon} ${spec.shortTitle}：${champ.displayName}（${champ.metricLabel}）`);
      }
    }
    const tickerText =
      tickerParts.length > 0
        ? `🏆 玉林荣耀实况：  ${tickerParts.join('   ★   ')}   ★   刷新任意核心榜首即触发万象汇喜报插播与全城高空绚烂礼花秀！      `
        : '✨ 成都·玉林社区 11 大竞技荣耀榜全面开放！前往各场馆刷新全服纪录，即刻触发万象汇巨幕喜报与高空绚烂礼花秀！      ';

    ctx.save();
    ctx.beginPath();
    ctx.rect(22, BILLBOARD_H - 74, BILLBOARD_W - 44, 60);
    ctx.clip();
    ctx.font = '800 32px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fef08a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const textW = Math.max(600, ctx.measureText(tickerText).width);
    const x0 = 22 - ((this.marqueeOffsetPx * 1.5) % textW);
    ctx.fillText(tickerText, x0, BILLBOARD_H - 44);
    ctx.fillText(tickerText, x0 + textW, BILLBOARD_H - 44);
    ctx.restore();
  }

  dispose(): void {
    this.billboardGeo.dispose();
    this.billboardMat.dispose();
    this.billboardTex.dispose();
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.flashGeo.dispose();
    this.flashMat.dispose();
    this.sfx.dispose();
  }
}
