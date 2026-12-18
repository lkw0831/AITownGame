import * as THREE from 'three';
import {
  HONOR_BOARD_SLOTS,
  type HonorChampionSlot,
  type HonorWorldState,
  type RecordCelebrationEvent,
} from '@aitown/shared';
import { ArcadeSfxBase, createNoiseBuffer } from '../components/arcade/arcadeAudioBase';

/** World-space position of the B2 MixC crown LED screen center & B5 fountain fireworks center. */
export const HONOR_BILLBOARD_WORLD = { x: -16, y: 16.25, z: -88.58, w: 31.6, h: 10.9 } as const;
export const HONOR_PLAZA_INTERACT_WORLD = { x: -16, z: -84.5, radiusM: 12.5 } as const;
const FOUNTAIN_CENTER = { x: -14.5, z: 24.0 } as const;

// Exact 1:1 square-pixel canvas ratios matching 31.6×10.9m billboard (2.899:1) and 14.5×2.9m banner (5.0:1)
const BILLBOARD_W = 1536;
const BILLBOARD_H = 530;
const BANNER_W = 1280;
const BANNER_H = 256;
const FIREWORK_POOL = 280;
const FIREWORK_COLORS = ['#fbbf24', '#fb7185', '#22d3ee', '#34d399', '#c084fc', '#fb923c', '#fde047'] as const;

class CelebrationSfx extends ArcadeSfxBase {
  private noiseBuf: AudioBuffer | null = null;

  playRecordCelebration(): void {
    const ctx = this.ensure();
    if (!ctx || ctx.state !== 'running') return;
    if (!this.noiseBuf) this.noiseBuf = createNoiseBuffer(ctx, 0.55);

    const now = ctx.currentTime;
    // Short celebratory pentatonic fanfare
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.tone(
        freq,
        freq,
        idx === notes.length - 1 ? 0.55 : 0.16,
        idx === notes.length - 1 ? 0.09 : 0.065,
        'triangle',
        idx * 0.085,
      );
    });

    // 3 soft firework pops spaced naturally over 2.6 seconds
    [0.35, 1.25, 2.25].forEach((delay, idx) => {
      const t0 = now + delay;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf!;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(620 + idx * 180, t0);
      filter.frequency.exponentialRampToValueAtTime(160, t0 + 0.42);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.085, t0 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.48);
      src.connect(filter).connect(gain).connect(ctx.destination);
      src.start(t0);
      src.stop(t0 + 0.5);
    });
  }
}

interface FireworkParticle {
  alive: boolean;
  isRocket: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
  color: THREE.Color;
}

interface ActiveDroneVisual {
  event: RecordCelebrationEvent;
  group: THREE.Group;
  rotors: THREE.Group[];
  bannerGeo: THREE.PlaneGeometry;
  bannerBasePos: Float32Array;
  bannerTex: THREE.CanvasTexture;
  bannerMat: THREE.MeshBasicMaterial;
  strobeMat: THREE.MeshBasicMaterial;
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

/** Deterministic closed clockwise stadium loop around B5 & all 4 avenues (stays clear of B1 39m tower). */
function samplePatrolOrbit(phaseRad: number, out: THREE.Vector3): void {
  // Superellipse-like rounded rectangle centered at (0, -10), spanning x:[-58, 58], z:[-66, 46]
  const c = Math.cos(phaseRad);
  const s = Math.sin(phaseRad);
  const rx = 58;
  const rz = 56;
  const n = 0.72; // <1 rounds rectangle corners cleanly
  out.x = Math.sign(c) * Math.pow(Math.abs(c), n) * rx;
  out.z = -10 + Math.sign(s) * Math.pow(Math.abs(s), n) * rz;
}

export class HonorCelebrationSystem {
  readonly group = new THREE.Group();
  readonly billboardHitMesh: THREE.Mesh;

  private readonly billboardCanvas: HTMLCanvasElement;
  private readonly billboardCtx: CanvasRenderingContext2D;
  private readonly billboardTex: THREE.CanvasTexture;
  private readonly billboardMat: THREE.MeshBasicMaterial;
  private readonly billboardGeo: THREE.PlaneGeometry;

  private readonly fireworkMesh: THREE.InstancedMesh;
  private readonly fireworkGeo: THREE.IcosahedronGeometry;
  private readonly fireworkMat: THREE.MeshBasicMaterial;
  private readonly particles: FireworkParticle[] = [];
  private readonly dummyObj = new THREE.Object3D();
  private fireworkSpawnAccum = 0;

  private readonly droneRoot = new THREE.Group();
  private readonly sharedDroneGeos: THREE.BufferGeometry[] = [];
  private readonly sharedDroneMats: THREE.Material[] = [];
  private readonly droneBodyGeo: THREE.ExtrudeGeometry;
  private readonly droneArmGeo: THREE.CylinderGeometry;
  private readonly droneDuctGeo: THREE.TorusGeometry;
  private readonly droneBladeGeo: THREE.BoxGeometry;
  private readonly droneBlurGeo: THREE.CircleGeometry;
  private readonly droneCableGeo: THREE.CylinderGeometry;
  private readonly droneStrobeGeo: THREE.SphereGeometry;
  private readonly droneCarbonMat: THREE.MeshStandardMaterial;
  private readonly droneGoldMat: THREE.MeshStandardMaterial;
  private readonly dronePropMat: THREE.MeshBasicMaterial;
  private readonly droneCableMat: THREE.MeshBasicMaterial;
  private readonly drones = new Map<string, ActiveDroneVisual>();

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
  private liveStageHidden = false;
  private soundEnabled = true;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpNext = new THREE.Vector3();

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

    // 2. B5 Fountain Plaza Fireworks — 1 InstancedMesh Draw Call (0 Draw Calls when idle)
    this.fireworkGeo = new THREE.IcosahedronGeometry(0.24, 0);
    this.fireworkMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    this.fireworkMesh = new THREE.InstancedMesh(this.fireworkGeo, this.fireworkMat, FIREWORK_POOL);
    this.fireworkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fireworkMesh.frustumCulled = false;
    this.fireworkMesh.visible = false;
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < FIREWORK_POOL; i++) {
      this.fireworkMesh.setMatrixAt(i, zeroMat);
      this.fireworkMesh.setColorAt(i, white);
      this.particles.push({
        alive: false,
        isRocket: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        scale: 1,
        color: new THREE.Color('#fbbf24'),
      });
    }
    this.group.add(this.fireworkMesh);

    // 3. Shared geometry/material pool for up to 2 Banner Patrol Drones
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(0, 0.95);
    bodyShape.quadraticCurveTo(0.48, 0.72, 0.42, -0.3);
    bodyShape.quadraticCurveTo(0.32, -0.86, 0, -0.92);
    bodyShape.quadraticCurveTo(-0.32, -0.86, -0.42, -0.3);
    bodyShape.quadraticCurveTo(-0.48, 0.72, 0, 0.95);
    this.droneBodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.28,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.07,
      bevelSegments: 2,
    });
    this.droneBodyGeo.rotateX(Math.PI / 2);
    this.droneBodyGeo.translate(0, 0.14, 0);

    this.droneArmGeo = new THREE.CylinderGeometry(0.055, 0.065, 1.25, 7);
    this.droneArmGeo.rotateZ(Math.PI / 2);
    this.droneDuctGeo = new THREE.TorusGeometry(0.48, 0.075, 8, 18);
    this.droneDuctGeo.rotateX(Math.PI / 2);
    this.droneBladeGeo = new THREE.BoxGeometry(0.82, 0.022, 0.095);
    this.droneBlurGeo = new THREE.CircleGeometry(0.42, 14);
    this.droneBlurGeo.rotateX(-Math.PI / 2);
    this.droneCableGeo = new THREE.CylinderGeometry(0.024, 0.024, 3.0, 5);
    this.droneCableGeo.rotateX(Math.PI / 2);
    this.droneStrobeGeo = new THREE.SphereGeometry(0.14, 8, 8);
    this.sharedDroneGeos.push(
      this.droneBodyGeo,
      this.droneArmGeo,
      this.droneDuctGeo,
      this.droneBladeGeo,
      this.droneBlurGeo,
      this.droneCableGeo,
      this.droneStrobeGeo,
    );

    this.droneCarbonMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.65 });
    this.droneGoldMat = new THREE.MeshStandardMaterial({
      color: '#fbbf24',
      emissive: '#d97706',
      emissiveIntensity: 0.65,
      roughness: 0.25,
      metalness: 0.45,
    });
    this.dronePropMat = new THREE.MeshBasicMaterial({
      color: '#fde68a',
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.droneCableMat = new THREE.MeshBasicMaterial({ color: '#fcd34d', toneMapped: false });
    this.sharedDroneMats.push(this.droneCarbonMat, this.droneGoldMat, this.dronePropMat, this.droneCableMat);

    this.droneRoot.name = 'BannerPatrolDrones';
    this.group.add(this.droneRoot);

    this.redrawBillboard(Date.now());
  }

  private nowServerMs(): number {
    return Date.now() + this.serverClockOffsetMs;
  }

  setLiveStageHidden(hidden: boolean): void {
    this.liveStageHidden = hidden;
    this.droneRoot.visible = !hidden;
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
  }

  hydrateWorldState(state: HonorWorldState): void {
    this.serverClockOffsetMs = state.serverNowMs - Date.now();
    this.slots = state.slots;
    this.activeCelebration = state.activeCelebration;
    this.syncActiveDrones(state.activeDrones);
    this.redrawBillboard(this.nowServerMs());
  }

  syncBoardSlots(slots: HonorChampionSlot[]): void {
    this.slots = slots;
    this.redrawBillboard(this.nowServerMs());
  }

  triggerCelebration(
    event: RecordCelebrationEvent,
    activeDrones: RecordCelebrationEvent[],
    serverNowMs: number,
  ): void {
    this.serverClockOffsetMs = serverNowMs - Date.now();
    this.activeCelebration = event;
    this.fireworkSpawnAccum = 1.2; // immediately launch opening volley
    this.syncActiveDrones(activeDrones);
    this.redrawBillboard(this.nowServerMs());
    if (this.soundEnabled && !this.liveStageHidden) {
      this.sfx.playRecordCelebration();
    }
  }

  private syncActiveDrones(events: RecordCelebrationEvent[]): void {
    const keepIds = new Set(events.map((e) => e.id));
    for (const [id, vis] of this.drones) {
      if (!keepIds.has(id)) {
        this.disposeDroneVisual(vis);
        this.drones.delete(id);
      }
    }
    for (const ev of events) {
      if (!this.drones.has(ev.id)) {
        const vis = this.createDroneVisual(ev);
        this.drones.set(ev.id, vis);
        this.droneRoot.add(vis.group);
      }
    }
    this.droneRoot.visible = !this.liveStageHidden;
  }

  private createDroneVisual(event: RecordCelebrationEvent): ActiveDroneVisual {
    const group = new THREE.Group();

    const body = new THREE.Mesh(this.droneBodyGeo, this.droneGoldMat);
    group.add(body);

    const strobeMat = new THREE.MeshBasicMaterial({ color: '#fef08a', toneMapped: false });
    const noseStrobe = new THREE.Mesh(this.droneStrobeGeo, strobeMat);
    noseStrobe.position.set(0, 0.08, 0.98);
    group.add(noseStrobe);

    const rotors: THREE.Group[] = [];
    const mounts: Array<[number, number]> = [
      [-0.82, 0.68],
      [0.82, 0.68],
      [-0.82, -0.68],
      [0.82, -0.68],
    ];
    for (const [mx, mz] of mounts) {
      const arm = new THREE.Mesh(this.droneArmGeo, this.droneCarbonMat);
      arm.position.set(mx * 0.5, -0.02, mz * 0.5);
      arm.rotation.y = Math.atan2(-mz, mx);
      const duct = new THREE.Mesh(this.droneDuctGeo, this.droneCarbonMat);
      duct.position.set(mx, 0.04, mz);
      group.add(arm, duct);

      const rotor = new THREE.Group();
      rotor.position.set(mx, 0.07, mz);
      const b1 = new THREE.Mesh(this.droneBladeGeo, this.droneCarbonMat);
      const b2 = new THREE.Mesh(this.droneBladeGeo, this.droneCarbonMat);
      b2.rotation.y = Math.PI / 2;
      const blur = new THREE.Mesh(this.droneBlurGeo, this.dronePropMat);
      blur.position.y = 0.02;
      rotor.add(b1, b2, blur);
      group.add(rotor);
      rotors.push(rotor);
    }

    // Twin glowing tow cables behind drone (-Z)
    for (const dy of [-0.65, 0.65]) {
      const cable = new THREE.Mesh(this.droneCableGeo, this.droneCableMat);
      cable.position.set(0, dy * 0.32, -2.25);
      cable.rotation.x = -dy * 0.16;
      group.add(cable);
    }

    // Double-sided glowing red-gold celebratory banner trailing along -Z
    const bannerCanvas = document.createElement('canvas');
    bannerCanvas.width = BANNER_W;
    bannerCanvas.height = BANNER_H;
    const bctx = bannerCanvas.getContext('2d')!;
    const bgGrad = bctx.createLinearGradient(0, 0, BANNER_W, BANNER_H);
    bgGrad.addColorStop(0, '#991b1b');
    bgGrad.addColorStop(0.5, '#dc2626');
    bgGrad.addColorStop(1, '#b45309');
    bctx.fillStyle = bgGrad;
    bctx.fillRect(0, 0, BANNER_W, BANNER_H);

    // Ornate double gold trim border
    bctx.strokeStyle = '#fde047';
    bctx.lineWidth = 8;
    bctx.strokeRect(8, 8, BANNER_W - 16, BANNER_H - 16);
    bctx.strokeStyle = 'rgba(254, 240, 138, 0.55)';
    bctx.lineWidth = 2;
    bctx.strokeRect(18, 18, BANNER_W - 36, BANNER_H - 36);

    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    bctx.shadowBlur = 10;
    bctx.font = '900 68px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    bctx.fillStyle = '#fef9c3';
    const headline = truncateText(
      bctx,
      `🎉 恭喜【${event.displayName}】刷新「${event.shortTitle}」纪录！`,
      BANNER_W - 96,
    );
    bctx.fillText(headline, BANNER_W / 2, 98);

    bctx.font = '800 48px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    bctx.fillStyle = '#fde047';
    const subline = truncateText(
      bctx,
      `${event.icon} 历史最佳：${event.metricLabel}   ·   成都玉林社区荣耀巡游 🏆`,
      BANNER_W - 96,
    );
    bctx.fillText(subline, BANNER_W / 2, 180);

    const bannerTex = new THREE.CanvasTexture(bannerCanvas);
    bannerTex.colorSpace = THREE.SRGBColorSpace;
    bannerTex.anisotropy = 8;
    const bannerMat = new THREE.MeshBasicMaterial({
      map: bannerTex,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    // Width = 14.5m along local -Z (vertical banner facing sideways so both sides read clearly from ground)
    const bannerGeo = new THREE.PlaneGeometry(14.5, 2.9, 14, 1);
    bannerGeo.rotateY(Math.PI / 2);
    bannerGeo.translate(0, 0, -10.9);
    const bannerBasePos = new Float32Array(bannerGeo.attributes.position.array as Float32Array);
    const bannerMesh = new THREE.Mesh(bannerGeo, bannerMat);
    group.add(bannerMesh);

    return {
      event,
      group,
      rotors,
      bannerGeo,
      bannerBasePos,
      bannerTex,
      bannerMat,
      strobeMat,
    };
  }

  private disposeDroneVisual(vis: ActiveDroneVisual): void {
    this.droneRoot.remove(vis.group);
    vis.bannerGeo.dispose();
    vis.bannerTex.dispose();
    vis.bannerMat.dispose();
    vis.strobeMat.dispose();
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

    // 3. B5 Fountain Plaza Fireworks
    const fireworksActive =
      this.activeCelebration !== null &&
      nowMs - this.activeCelebration.startedAt < this.activeCelebration.fireworksDurationMs;
    if (fireworksActive) {
      this.fireworkSpawnAccum += dt;
      if (this.fireworkSpawnAccum >= 0.95) {
        this.fireworkSpawnAccum = 0;
        this.launchFireworkRocket();
        if (Math.random() < 0.45) this.launchFireworkRocket();
      }
    }
    this.updateFireworks(dt);

    // 4. Deterministic High-Altitude Banner Patrol Drones
    if (this.drones.size > 0) {
      for (const [id, vis] of this.drones) {
        const ageMs = nowMs - vis.event.startedAt;
        if (ageMs >= vis.event.droneDurationMs) {
          this.disposeDroneVisual(vis);
          this.drones.delete(id);
          continue;
        }
        const ageSec = Math.max(0, ageMs / 1000);
        const durSec = vis.event.droneDurationMs / 1000;
        // 2 full clockwise laps over 60s; lane 1 starts opposite phase so 2 drones stay separated
        const basePhase = vis.event.droneLane === 1 ? Math.PI : -Math.PI * 0.5;
        const phase = basePhase + (ageSec / durSec) * Math.PI * 4;
        samplePatrolOrbit(phase, this.tmpPos);
        samplePatrolOrbit(phase + 0.04, this.tmpNext);

        const cruiseY = vis.event.droneLane === 1 ? 33.5 : 28.0;
        let y = cruiseY + Math.sin(elapsed * 2.1 + vis.event.droneLane * 1.7) * 0.55;
        let scale = 1.0;
        if (ageSec < 3.5) {
          const t = ageSec / 3.5;
          const ease = 1 - Math.pow(1 - t, 3);
          y = 14 + (cruiseY - 14) * ease;
          scale = 0.25 + 0.75 * ease;
        } else if (ageSec > durSec - 4.5) {
          const t = (ageSec - (durSec - 4.5)) / 4.5;
          y = cruiseY + t * t * 30;
          scale = Math.max(0.05, 1 - t);
        }

        vis.group.position.set(this.tmpPos.x, y, this.tmpPos.z);
        vis.group.scale.setScalar(scale);
        const yaw = Math.atan2(this.tmpNext.x - this.tmpPos.x, this.tmpNext.z - this.tmpPos.z);
        vis.group.rotation.set(0.06, yaw, 0);

        for (let r = 0; r < vis.rotors.length; r++) {
          vis.rotors[r].rotation.y += dt * (r % 2 === 0 ? 34 : -34);
        }
        const strobePulse = Math.sin(elapsed * 10 + vis.event.droneLane) > 0;
        vis.strobeMat.color.set(strobePulse ? '#fef08a' : '#ef4444');

        // Gentle cloth flutter wave on banner vertices (leading edge anchored near z=-3.65, tail at -18.15)
        if (!this.liveStageHidden) {
          const posAttr = vis.bannerGeo.attributes.position as THREE.BufferAttribute;
          const arr = posAttr.array as Float32Array;
          const base = vis.bannerBasePos;
          for (let i = 0; i < posAttr.count; i++) {
            const bi = i * 3;
            const distFromLead = Math.max(0, -3.65 - base[bi + 2]);
            const amp = Math.min(0.68, distFromLead * 0.045);
            arr[bi] = base[bi] + Math.sin(elapsed * 5.8 - distFromLead * 0.62) * amp;
          }
          posAttr.needsUpdate = true;
        }
      }
    }
  }

  private allocParticle(): FireworkParticle | null {
    for (let i = 0; i < this.particles.length; i++) {
      if (!this.particles[i].alive) return this.particles[i];
    }
    return null;
  }

  private launchFireworkRocket(): void {
    const p = this.allocParticle();
    if (!p) return;
    const ang = Math.random() * Math.PI * 2;
    const rad = 2.0 + Math.random() * 5.8;
    p.alive = true;
    p.isRocket = true;
    p.x = FOUNTAIN_CENTER.x + Math.cos(ang) * rad;
    p.y = 2.2;
    p.z = FOUNTAIN_CENTER.z + Math.sin(ang) * rad;
    p.vx = (Math.random() - 0.5) * 2.2;
    p.vy = 16.5 + Math.random() * 6.5;
    p.vz = (Math.random() - 0.5) * 2.2;
    p.age = 0;
    p.life = 0.78 + Math.random() * 0.34;
    p.scale = 1.45;
    p.color.set('#fef08a');
  }

  private burstFirework(x: number, y: number, z: number): void {
    const primary = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
    const secondary = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
    const count = 26;
    for (let i = 0; i < count; i++) {
      const p = this.allocParticle();
      if (!p) break;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 5.5 + Math.random() * 7.5;
      p.alive = true;
      p.isRocket = false;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.sin(phi) * Math.cos(theta) * speed;
      p.vy = Math.cos(phi) * speed + 1.8;
      p.vz = Math.sin(phi) * Math.sin(theta) * speed;
      p.age = 0;
      p.life = 1.15 + Math.random() * 0.65;
      p.scale = 1.1 + Math.random() * 0.9;
      p.color.set(i % 3 === 0 ? secondary : primary);
    }
  }

  private updateFireworks(dt: number): void {
    let anyAlive = false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.alive) {
        this.dummyObj.position.set(0, -100, 0);
        this.dummyObj.scale.setScalar(0);
        this.dummyObj.updateMatrix();
        this.fireworkMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        if (p.isRocket) {
          this.burstFirework(p.x, p.y, p.z);
        }
        this.dummyObj.position.set(0, -100, 0);
        this.dummyObj.scale.setScalar(0);
        this.dummyObj.updateMatrix();
        this.fireworkMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }
      anyAlive = true;
      const gravity = p.isRocket ? 4.5 : 6.8;
      const drag = p.isRocket ? 0.992 : 0.965;
      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * drag - gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.age / p.life;
      const s = p.isRocket ? p.scale : p.scale * (1 - t * t);
      this.dummyObj.position.set(p.x, p.y, p.z);
      this.dummyObj.scale.setScalar(Math.max(0.01, s));
      this.dummyObj.updateMatrix();
      this.fireworkMesh.setMatrixAt(i, this.dummyObj.matrix);
      this.fireworkMesh.setColorAt(i, p.color);
    }

    this.fireworkMesh.visible = anyAlive;
    if (anyAlive) {
      this.fireworkMesh.instanceMatrix.needsUpdate = true;
      if (this.fireworkMesh.instanceColor) this.fireworkMesh.instanceColor.needsUpdate = true;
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

    // Rich crimson-gold radial backdrop
    const grad = ctx.createRadialGradient(BILLBOARD_W / 2, BILLBOARD_H * 0.45, 60, BILLBOARD_W / 2, BILLBOARD_H / 2, 900);
    grad.addColorStop(0, '#b91c1c');
    grad.addColorStop(0.55, '#7f1d1d');
    grad.addColorStop(1, '#290a0a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, BILLBOARD_W, BILLBOARD_H);

    // Animated golden confetti sparkles on the LED matrix
    for (let i = 0; i < 42; i++) {
      const seed = i * 97.3;
      const sx = ((seed * 18.7 + elapsedSec * (60 + (i % 5) * 20)) % (BILLBOARD_W + 60)) - 30;
      const sy = ((seed * 9.5 + elapsedSec * (78 + (i % 4) * 24)) % (BILLBOARD_H + 40)) - 20;
      ctx.fillStyle = i % 3 === 0 ? '#fef08a' : i % 3 === 1 ? '#fbbf24' : '#fb7185';
      ctx.globalAlpha = 0.55 + 0.35 * Math.sin(elapsedSec * 6 + i);
      ctx.fillRect(sx, sy, i % 2 === 0 ? 14 : 10, 8);
    }
    ctx.globalAlpha = 1;

    // Pulsing double gold frame
    ctx.strokeStyle = pulse > 0.5 ? '#fde047' : '#f59e0b';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, BILLBOARD_W - 28, BILLBOARD_H - 28);
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.5)';
    ctx.lineWidth = 3;
    ctx.strokeRect(30, 30, BILLBOARD_W - 60, BILLBOARD_H - 60);

    // Top festive ribbon
    drawRoundedRect(ctx, 250, 42, BILLBOARD_W - 500, 66, 33);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 38px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#450a0a';
    ctx.fillText('🎊 全城号外 · 刷新社区历史最高纪录！ 🎊', BILLBOARD_W / 2, 76);

    // Main Hero Champion + Score
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 16;
    ctx.font = '900 92px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fef9c3';
    const heroLine = truncateText(ctx, `🏆 ${ev.displayName} 🏆`, BILLBOARD_W - 160);
    ctx.fillText(heroLine, BILLBOARD_W / 2, 198);

    // Slot badge + Giant score pill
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

    // Narrative subtitle
    const subText =
      ev.prevChampionName && ev.prevChampionName !== ev.displayName
        ? `力克原榜首【${ev.prevChampionName}】，强势登顶玉林社区历史第一！`
        : ev.prevChampionName === ev.displayName
          ? '自我超越再创巅峰，稳坐社区历史榜首宝座！'
          : '首登社区历史榜首，树立全新玉林街区标杆！';
    ctx.font = '700 34px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#fecaca';
    ctx.fillText(truncateText(ctx, subText, BILLBOARD_W - 140), BILLBOARD_W / 2, 424);

    // Countdown progress bar at bottom
    const barX = 92;
    const barY = 474;
    const barW = BILLBOARD_W - 184;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(barX, barY, barW, 16);
    ctx.fillStyle = '#fde047';
    ctx.fillRect(barX, barY, barW * (1 - progress), 16);
  }

  private drawRegularRotationScreen(ctx: CanvasRenderingContext2D, nowMs: number): void {
    // Deep cyber-obsidian backdrop
    const bg = ctx.createLinearGradient(0, 0, 0, BILLBOARD_H);
    bg.addColorStop(0, '#0b1120');
    bg.addColorStop(0.55, '#111827');
    bg.addColorStop(1, '#1e1b2e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, BILLBOARD_W, BILLBOARD_H);

    // Subtle LED scanlines
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let y = 0; y < BILLBOARD_H; y += 8) {
      ctx.fillRect(0, y, BILLBOARD_W, 2);
    }

    // Outer gold accent border
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 7;
    ctx.strokeRect(8, 8, BILLBOARD_W - 16, BILLBOARD_H - 16);

    // Top Header Bar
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

    // Page indicator dots (4 pages covering 11 slots: 3+3+3+2)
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

    // 3 Spotlight Cards for the active page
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

      // Top color accent strip
      drawRoundedRect(ctx, cx + 20, cardY + 16, cardW - 40, 8, 4);
      ctx.fillStyle = spec.accentHex;
      ctx.fill();

      // Venue + slot title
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
        ctx.fillText('快来刷榜，赢全城礼花与无人机巡游！', cx + cardW / 2, cardY + 264);
      }
    });

    // Bottom scrolling red-gold marquee ticker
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
        ? `🏆 玉林荣耀实况：  ${tickerParts.join('   ★   ')}   ★   刷新任意核心榜首即触发万象汇喜报插播、广场礼花与高空横幅无人机巡游！      `
        : '✨ 成都·玉林社区 11 大竞技荣耀榜全面开放！前往各场馆刷新全服纪录，即刻触发万象汇巨幕喜报、B5 广场礼花与高空横幅无人机绕城巡游！      ';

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
    for (const vis of this.drones.values()) {
      this.disposeDroneVisual(vis);
    }
    this.drones.clear();
    this.billboardGeo.dispose();
    this.billboardMat.dispose();
    this.billboardTex.dispose();
    this.fireworkGeo.dispose();
    this.fireworkMat.dispose();
    this.sharedDroneGeos.forEach((g) => g.dispose());
    this.sharedDroneMats.forEach((m) => m.dispose());
    this.sfx.dispose();
  }
}
