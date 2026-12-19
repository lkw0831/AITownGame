import * as THREE from 'three';
import type {
  PlayerPosture,
  ResidentActionPose,
  ResidentAppearance,
  ResidentGestureKind,
  ResidentGestureState,
  ResidentMoodCue,
} from '@aitown/shared';
import {
  addBlobShadow,
  buildHumanFigure,
  specForPlayer,
  specForResident,
  type HumanFigure,
} from './humanFigure.js';
import { VRM_RESIDENT_MODELS, VrmFigure } from './vrmFigure.js';

interface LabelMeta {
  baseW: number;
  baseH: number;
  /** 相对头顶的偏移，底边高度 = 身高 + offset */
  offset: number;
  lift: number;
}

const LABEL_MAIN_FONT = '700 34px "PingFang SC", "Microsoft YaHei", sans-serif';
const LABEL_SUB_FONT = '600 22px "PingFang SC", "Microsoft YaHei", sans-serif';

/** 画布宽度随文字自适应，文字尽量占满药丸，避免「药丸很宽、字很小」 */
function drawRoundedLabel(
  text: string,
  opts: { bg: string; border: string; textColor: string; subText?: string | null },
): { tex: THREE.CanvasTexture; aspect: number } {
  const main = text.slice(0, 14);
  const sub = opts.subText ? opts.subText.slice(0, 14) : null;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = LABEL_MAIN_FONT;
  const mainW = ctx.measureText(main).width;
  ctx.font = LABEL_SUB_FONT;
  const subW = sub ? ctx.measureText(sub).width : 0;
  c.width = Math.ceil(Math.max(mainW, subW) + 44);
  c.height = sub ? 88 : 60;

  ctx.fillStyle = opts.bg;
  ctx.beginPath();
  ctx.roundRect(5, 5, c.width - 10, c.height - 10, 18);
  ctx.fill();
  ctx.strokeStyle = opts.border;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = opts.textColor;
  ctx.font = LABEL_MAIN_FONT;
  ctx.fillText(main, c.width / 2, sub ? 31 : c.height / 2 + 1);
  if (sub) {
    ctx.fillStyle = '#fde68a';
    ctx.font = LABEL_SUB_FONT;
    ctx.fillText(sub, c.width / 2, 62);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, aspect: c.width / c.height };
}

function drawChatBubble(text: string): { tex: THREE.CanvasTexture; aspect: number } {
  const clean = text.trim();
  const lines: string[] = [];
  for (let i = 0; i < clean.length && lines.length < 3; i += 19) {
    let chunk = clean.slice(i, i + 19);
    if (lines.length === 2 && i + 19 < clean.length) {
      chunk = `${chunk.slice(0, 18)}…`;
    }
    lines.push(chunk);
  }
  const c = document.createElement('canvas');
  c.width = 520;
  c.height = lines.length >= 3 ? 156 : 124;
  const ctx = c.getContext('2d')!;
  const boxH = c.height - 30;
  ctx.fillStyle = 'rgba(255, 252, 245, 0.96)';
  ctx.beginPath();
  ctx.roundRect(12, 8, c.width - 24, boxH, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(c.width / 2 - 14, 8 + boxH);
  ctx.lineTo(c.width / 2, 8 + boxH + 18);
  ctx.lineTo(c.width / 2 + 14, 8 + boxH);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.font = '600 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lineGap = 32;
  const firstY = 8 + boxH / 2 - ((lines.length - 1) * lineGap) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, c.width / 2, firstY + idx * lineGap);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, aspect: c.width / c.height };
}

function disposePropGroup(group: THREE.Object3D | null): void {
  if (!group) return;
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    geos.add(obj.geometry);
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of list) mats.add(m);
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

interface ParkourAvatarPose {
  mode: 'idle' | 'run' | 'jump' | 'fall' | 'flip' | 'slide' | 'surf' | 'stumble';
  /** Normalized ground speed factor (1.0 ≈ 15 m/s). */
  speedRatio: number;
  /** Lateral body bank in radians (positive leans right). */
  bankRad: number;
  /** 0..1 progress for double-jump 360° front flip. */
  flipProgress: number;
  /** Volume-preserving vertical squash/stretch (1.0 neutral, 0.84 landing, 1.12 takeoff). */
  squashY: number;
  /** Exact yaw facing along the street in radians. */
  yawRad: number;
}

/**
 * 程序化 3D 成都人 / AI 街坊（1.74m 基准，7 头身），模型与材质全部来自 `humanFigure.ts`：
 * - 街坊按 `residentId` 查造型表，化身与远程玩家按 seed 变化
 * - 暖琥珀名牌给 AI 街坊，冷色名牌给真人玩家
 * - 360° 平滑转身、行走/奔跑步态、真实 3D 坐姿、肘关节、眨眼与情绪表情
 * - 0 秒「…」思考气泡 + 6 秒头顶对话气泡（绝不是内心 OS）
 * - `VRM_RESIDENT_MODELS` 里的街坊加载完成后换成 VRM 二次元模型，接口与行为不变
 */
export class Avatar3D {
  readonly root = new THREE.Group();

  private readonly figure: HumanFigure;
  private vrm: VrmFigure | null = null;
  private disposed = false;
  private heightM: number;
  private isResident: boolean;
  private phoneGroup: THREE.Group | null = null;
  private scooterGroup: THREE.Group | null = null;
  private helmetGroup: THREE.Group | null = null;
  private scooterFrontWheel: THREE.Mesh | null = null;
  private scooterRearWheel: THREE.Mesh | null = null;
  private actionPose: ResidentActionPose = null;
  private moodCue: ResidentMoodCue = null;
  private vehicle: 'delivery_scooter' | null = null;
  private gestureKind: ResidentGestureKind | null = null;
  private gestureSeq = 0;
  private gestureElapsed = 0;
  private readonly gestureDuration = 1.45;

  private nameplateSprite: THREE.Sprite | null = null;
  private bubbleSprite: THREE.Sprite | null = null;
  private bubbleExpiresAt = 0;
  private thinkingSprite: THREE.Sprite | null = null;
  private labelScale = 1;

  private yawRad = 0;
  private targetYawRad = 0;
  private walkPhase = 0;
  private idlePhase = 0;
  private seated = false;
  private posture: PlayerPosture = 'stand';
  private blinkT = 2;
  private blinkHold = 0;
  private parkourPose: ParkourAvatarPose | null = null;

  constructor(options?: {
    outfitHex?: number;
    displayName?: string;
    isResident?: boolean;
    appearance?: ResidentAppearance;
    residentId?: string;
    seed?: number;
  }) {
    this.root.name = options?.isResident ? 'resident_3d' : 'avatar_3d';
    this.isResident = Boolean(options?.isResident);
    const spec = options?.residentId
      ? specForResident(options.residentId, options.appearance)
      : specForPlayer(options?.outfitHex ?? 0x4b5843, options?.seed ?? 0);
    this.figure = buildHumanFigure(spec);
    this.heightM = this.figure.heightM;
    this.root.add(this.figure.root);
    this.buildPhone();
    if (options?.displayName) {
      this.setNameplate(options.displayName, null);
    }

    const modelUrl = options?.residentId ? VRM_RESIDENT_MODELS[options.residentId] : undefined;
    if (modelUrl) {
      void VrmFigure.load(modelUrl, spec.heightScale * 1.74)
        .then((vrm) => {
          if (this.disposed) {
            vrm.dispose();
            return;
          }
          this.root.remove(this.figure.root);
          this.figure.dispose();
          this.vrm = vrm;
          this.heightM = vrm.heightM;
          addBlobShadow(vrm.root);
          this.root.add(vrm.root);
          this.retargetLabels();
        })
        .catch((err: unknown) => {
          console.warn('[avatar3d] VRM 加载失败，沿用程序化人物', err);
        });
    }
  }

  setOutfitHex(hex: number): void {
    this.figure.topMat.color.setHex(hex);
  }

  setNameplate(displayName: string, statusText: string | null): void {
    if (this.nameplateSprite) {
      this.nameplateSprite.material.map?.dispose();
      this.nameplateSprite.material.dispose();
      this.root.remove(this.nameplateSprite);
      this.nameplateSprite = null;
    }
    if (!displayName) return;
    const { tex, aspect } = drawRoundedLabel(displayName, {
      bg: this.isResident ? 'rgba(42, 28, 16, 0.84)' : 'rgba(15, 23, 42, 0.82)',
      border: this.isResident
        ? 'rgba(245, 158, 11, 0.88)'
        : statusText
          ? 'rgba(56, 189, 248, 0.85)'
          : 'rgba(148, 163, 184, 0.6)',
      textColor: this.isResident ? '#fef3c7' : '#f8fafc',
      subText: statusText,
    });
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }),
    );
    this.nameplateSprite = sprite;
    this.mountLabelSprite(sprite, statusText ? 0.62 : 0.46, aspect, 0.3, 200, 0);
  }

  /** 登记头顶文字精灵：记下基础尺寸，之后按 labelScale 等比放大且底边不动 */
  private mountLabelSprite(
    sprite: THREE.Sprite,
    height: number,
    aspect: number,
    offset: number,
    renderOrder: number,
    lift: number,
  ): void {
    sprite.userData.label = { baseW: height * aspect, baseH: height, offset, lift } satisfies LabelMeta;
    sprite.renderOrder = renderOrder;
    this.applyLabelScale(sprite);
    this.root.add(sprite);
  }

  private applyLabelScale(sprite: THREE.Sprite): void {
    const meta = sprite.userData.label as LabelMeta | undefined;
    if (!meta) return;
    const k = this.labelScale;
    sprite.scale.set(meta.baseW * k, meta.baseH * k, 1);
    sprite.position.y =
      this.heightM + meta.offset + (meta.baseH * (k - 1)) / 2 + meta.lift * (k - 1);
  }

  /** 换成 VRM 后身高变了，头顶文字要跟着挪 */
  private retargetLabels(): void {
    for (const sprite of [this.nameplateSprite, this.thinkingSprite, this.bubbleSprite]) {
      if (sprite) this.applyLabelScale(sprite);
    }
  }

  /** 相机越远头顶文字越大，保证拉远后名字和气泡依然读得清；VRM 在远处同时关掉弹簧骨、表情与描边 */
  setViewDistance(distM: number): void {
    const k = Math.min(5, Math.max(1, distM / 24));
    if (Math.abs(k - this.labelScale) >= 0.02) {
      this.labelScale = k;
      for (const sprite of [this.nameplateSprite, this.thinkingSprite, this.bubbleSprite]) {
        if (sprite) this.applyLabelScale(sprite);
      }
    }
    if (this.vrm) {
      // 远景 1.7m 人物仅数像素高：95m 外保留头顶铭牌定位并隐去高 DC 网格体，20m 外关描边与弹簧骨
      const showBody = distM <= 95;
      this.vrm.root.visible = showBody;
      if (showBody) this.vrm.setDetail(distM > 20 ? 'lite' : 'full');
    }
  }

  setThinking(thinking: boolean): void {
    if (thinking && !this.thinkingSprite) {
      const { tex, aspect } = drawChatBubble('…');
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }),
      );
      this.thinkingSprite = sprite;
      this.mountLabelSprite(sprite, 0.72, aspect * 0.55, 1.1, 215, this.nameplateLift());
    } else if (!thinking && this.thinkingSprite) {
      this.thinkingSprite.material.map?.dispose();
      this.thinkingSprite.material.dispose();
      this.root.remove(this.thinkingSprite);
      this.thinkingSprite = null;
    }
  }

  showChatBubble(text: string, durationMs = 6500): void {
    this.setThinking(false);
    if (this.bubbleSprite) {
      this.bubbleSprite.material.map?.dispose();
      this.bubbleSprite.material.dispose();
      this.root.remove(this.bubbleSprite);
      this.bubbleSprite = null;
    }
    const { tex, aspect } = drawChatBubble(text);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }),
    );
    this.bubbleSprite = sprite;
    this.mountLabelSprite(sprite, 1.06, aspect, 1.18, 220, this.nameplateLift());
    this.bubbleExpiresAt = performance.now() + durationMs;
  }

  /** 名牌放大后气泡要跟着上抬，避免互相遮挡 */
  private nameplateLift(): number {
    return (this.nameplateSprite?.userData.label as LabelMeta | undefined)?.baseH ?? 0.46;
  }

  setSeated(seated: boolean, seatYawRad?: number): void {
    this.seated = seated;
    if (seated && seatYawRad !== undefined) {
      this.targetYawRad = seatYawRad;
    }
  }

  setPosture(posture: PlayerPosture): void {
    this.posture = posture;
  }

  setActionPose(pose: ResidentActionPose): void {
    this.actionPose = pose;
    if (this.phoneGroup) {
      this.phoneGroup.visible = pose === 'phone';
    }
  }

  /** Trigger transient procedural gesture animation (`nod` / `wave` / `shake`) on new monotonic seq. */
  setGesture(gesture: ResidentGestureState | null | undefined): void {
    if (!gesture || gesture.seq === this.gestureSeq) return;
    this.gestureSeq = gesture.seq;
    this.gestureKind = gesture.kind;
    this.gestureElapsed = 0;
  }

  setMoodCue(cue: ResidentMoodCue): void {
    this.moodCue = cue;
  }

  setVehicle(vehicle: 'delivery_scooter' | null): void {
    if (this.vehicle === vehicle) return;
    this.vehicle = vehicle;
    if (vehicle === 'delivery_scooter') {
      if (!this.scooterGroup) this.buildDeliveryScooter();
      if (!this.helmetGroup) this.buildSafetyHelmet();
    }
    if (this.scooterGroup) this.scooterGroup.visible = vehicle === 'delivery_scooter';
    if (this.helmetGroup) this.helmetGroup.visible = vehicle === 'delivery_scooter';
  }

  private buildSafetyHelmet(): void {
    const helmet = new THREE.Group();
    const shellMat = new THREE.MeshPhysicalMaterial({ color: 0xfacc15, roughness: 0.35, clearcoat: 0.4 });
    const visorMat = new THREE.MeshPhysicalMaterial({ color: 0x1e293b, roughness: 0.2, clearcoat: 0.6 });
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.148, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
      shellMat,
    );
    shell.position.set(0, 0.2, -0.004);
    shell.rotation.x = -0.3;
    shell.castShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.055, 0.08), visorMat);
    visor.position.set(0, 0.185, 0.112);
    helmet.add(shell, visor);
    this.figure.skull.add(helmet);
    this.helmetGroup = helmet;
  }

  private buildDeliveryScooter(): void {
    const scooter = new THREE.Group();
    const cast = (m: THREE.Mesh) => {
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };
    const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0xf59e0b, roughness: 0.42, clearcoat: 0.5 });
    const boxMat = new THREE.MeshPhysicalMaterial({ color: 0xfacc15, roughness: 0.45, clearcoat: 0.3 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.72 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfde047,
      emissiveIntensity: 0.75,
    });

    const wheelGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.09, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const frontWheel = cast(new THREE.Mesh(wheelGeo, tireMat));
    frontWheel.position.set(0, 0.19, 0.56);
    const rearWheel = cast(new THREE.Mesh(wheelGeo, tireMat));
    rearWheel.position.set(0, 0.19, -0.5);
    this.scooterFrontWheel = frontWheel;
    this.scooterRearWheel = rearWheel;

    const deck = cast(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.92), darkMat));
    deck.position.set(0, 0.24, 0.02);

    const frontShield = cast(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.58, 0.14), bodyMat));
    frontShield.position.set(0, 0.56, 0.46);
    frontShield.rotation.x = -0.18;

    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.05), lampMat);
    headlight.position.set(0, 0.74, 0.54);

    const stem = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.48, 10), darkMat));
    stem.position.set(0, 0.84, 0.42);
    const handlebar = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.56, 10), darkMat));
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 1.02, 0.39);

    const seatBase = cast(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.46), bodyMat));
    seatBase.position.set(0, 0.44, -0.14);
    const saddle = cast(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.46), darkMat));
    saddle.position.set(0, 0.59, -0.12);

    // 标志性的小镇外卖保温箱
    const foodBox = cast(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.42), boxMat));
    foodBox.position.set(0, 0.78, -0.56);
    const boxStripe = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.07, 0.43), stripeMat);
    boxStripe.position.set(0, 0.84, -0.56);
    const boxLid = cast(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.44), darkMat));
    boxLid.position.set(0, 1.0, -0.56);

    scooter.add(
      frontWheel,
      rearWheel,
      deck,
      frontShield,
      headlight,
      stem,
      handlebar,
      seatBase,
      saddle,
      foodBox,
      boxStripe,
      boxLid,
    );
    this.root.add(scooter);
    this.scooterGroup = scooter;
  }

  private buildPhone(): void {
    const phone = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.145, 0.014),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 }),
    );
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.072, 0.128),
      new THREE.MeshBasicMaterial({ color: 0xcffafe }),
    );
    screen.position.set(0, 0, -0.008);
    screen.rotation.y = Math.PI;
    phone.add(body, screen);
    phone.position.set(0, -0.02, 0.06);
    phone.rotation.set(0.35, -0.25, 0);
    phone.visible = false;
    this.figure.rightHand.add(phone);
    this.phoneGroup = phone;
  }

  isSeated(): boolean {
    return this.seated;
  }

  getYawRad(): number {
    return this.yawRad;
  }

  setTargetYawRad(rad: number): void {
    this.targetYawRad = rad;
  }

  setMoveDirection(du: number, dw: number): void {
    if (Math.hypot(du, dw) < 1e-4) return;
    this.targetYawRad = Math.atan2(du, dw);
  }

  setNameplateVisible(visible: boolean): void {
    if (this.nameplateSprite) this.nameplateSprite.visible = visible;
  }

  setParkourPose(pose: ParkourAvatarPose | null): void {
    this.parkourPose = pose;
    if (!pose) {
      this.figure.root.scale.set(1, 1, 1);
      this.figure.root.rotation.z = 0;
    }
  }

  /** 眨眼 + 眉毛/嘴随情绪变化 */
  private updateFace(dt: number): void {
    const f = this.figure;
    this.blinkT -= dt;
    if (this.blinkT <= 0) {
      this.blinkT = 2.4 + Math.random() * 3.2;
      this.blinkHold = 0.11;
    }
    if (this.blinkHold > 0) this.blinkHold -= dt;
    const lid = this.blinkHold > 0 ? 1 : 0.02;
    f.eyelids.scale.y += (lid - f.eyelids.scale.y) * Math.min(1, dt * 30);

    const mood = this.moodCue;
    const tilt =
      mood === 'angry' || mood === 'annoyed'
        ? 0.32
        : mood === 'upset' || mood === 'exhausted'
          ? -0.26
          : mood === 'happy'
            ? -0.06
            : 0;
    const mouthW = mood === 'happy' ? 1.35 : mood === 'upset' ? 0.75 : 1;
    const mouthH = mood === 'happy' ? 1.6 : mood === 'angry' ? 0.7 : 1;
    const k = Math.min(1, dt * 8);
    f.browL.rotation.z += (-tilt - f.browL.rotation.z) * k;
    f.browR.rotation.z += (tilt - f.browR.rotation.z) * k;
    f.mouth.scale.x += (mouthW - f.mouth.scale.x) * k;
    f.mouth.scale.y += (mouthH - f.mouth.scale.y) * k;
  }

  update(dt: number, moving: boolean, sprinting: boolean): void {
    if (this.bubbleSprite && performance.now() >= this.bubbleExpiresAt) {
      this.bubbleSprite.material.map?.dispose();
      this.bubbleSprite.material.dispose();
      this.root.remove(this.bubbleSprite);
      this.bubbleSprite = null;
    }

    let delta = this.targetYawRad - this.yawRad;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const yawRate = this.vehicle === 'delivery_scooter' ? 8.5 : 14;
    this.yawRad += delta * Math.min(1, dt * yawRate);
    if (this.scooterGroup) this.scooterGroup.rotation.y = this.yawRad;

    let activeGesture: ResidentGestureKind | null = null;
    let gestureNorm = 0;
    let gestureEnv = 0;
    if (this.gestureKind) {
      this.gestureElapsed += dt;
      if (this.gestureElapsed >= this.gestureDuration) {
        this.gestureKind = null;
      } else {
        activeGesture = this.gestureKind;
        gestureNorm = this.gestureElapsed / this.gestureDuration;
        gestureEnv = Math.sin(Math.PI * gestureNorm);
      }
    }

    if (this.vrm) {
      const vrm = this.vrm;
      const shakeYaw =
        activeGesture === 'shake'
          ? Math.sin(gestureNorm * Math.PI * 4) * 0.14 * gestureEnv
          : 0;
      vrm.root.rotation.y = this.yawRad + shakeYaw;
      vrm.root.rotation.x =
        activeGesture === 'nod'
          ? Math.max(0, Math.sin(gestureNorm * Math.PI * 3)) * 0.09 * gestureEnv
          : 0;
      vrm.root.rotation.z =
        activeGesture === 'wave'
          ? Math.sin(gestureNorm * Math.PI * 4) * 0.06 * gestureEnv
          : 0;
      vrm.update(dt, {
        moving,
        sprinting,
        seated: this.seated,
        actionPose: this.actionPose,
        moodCue: this.moodCue,
        vehicle: this.vehicle,
        posture: this.posture,
      });
      // 手机与头盔不再挂在骨骼上，改为逐帧跟随手、头的位置
      if (this.phoneGroup) {
        if (this.phoneGroup.parent !== vrm.root) vrm.root.add(this.phoneGroup);
        vrm.bonePosition('rightHand', this.phoneGroup.position);
      }
      if (this.helmetGroup) {
        if (this.helmetGroup.parent !== vrm.root) vrm.root.add(this.helmetGroup);
        vrm.bonePosition('head', this.helmetGroup.position);
        this.helmetGroup.position.y = this.heightM - 0.17;
      }
      return;
    }

    const f = this.figure;
    if (this.parkourPose) {
      const p = this.parkourPose;
      this.yawRad = p.yawRad;
      this.targetYawRad = p.yawRad;
      f.root.rotation.y = p.yawRad;
      f.root.rotation.z = -p.bankRad;
      const sy = Math.max(0.75, Math.min(1.25, p.squashY));
      const sxz = 1 / Math.sqrt(sy);
      f.root.scale.set(sxz, sy, sxz);

      this.idlePhase += dt;
      const lerp = Math.min(1, dt * 20);
      const hipY = f.hipY;
      const ease = (obj: THREE.Object3D, axis: 'x' | 'y' | 'z', target: number) => {
        obj.rotation[axis] += (target - obj.rotation[axis]) * lerp;
      };

      if (p.mode === 'slide') {
        f.body.position.y += (hipY - 0.56 - f.body.position.y) * lerp;
        f.body.position.z += (-0.12 - f.body.position.z) * lerp;
        ease(f.body, 'x', -0.95);
        ease(f.body, 'z', 0.14);
        ease(f.leftLeg, 'x', -1.28);
        ease(f.leftKnee, 'x', 0.16);
        ease(f.rightLeg, 'x', -0.35);
        ease(f.rightKnee, 'x', 1.65);
        ease(f.leftArm, 'x', 0.65);
        ease(f.rightArm, 'x', -0.82);
        ease(f.rightArm, 'z', 0.28);
        ease(f.leftElbow, 'x', -0.45);
        ease(f.rightElbow, 'x', -0.65);
        ease(f.head, 'x', 0.72);
        ease(f.head, 'y', 0);
      } else if (p.mode === 'flip') {
        f.body.position.y += (hipY + 0.08 - f.body.position.y) * lerp;
        f.body.position.z += (0 - f.body.position.z) * lerp;
        f.body.rotation.x = p.flipProgress * Math.PI * 2;
        ease(f.body, 'z', 0);
        ease(f.leftLeg, 'x', -1.42);
        ease(f.rightLeg, 'x', -1.22);
        ease(f.leftKnee, 'x', 1.65);
        ease(f.rightKnee, 'x', 1.55);
        ease(f.leftArm, 'x', -1.15);
        ease(f.rightArm, 'x', -1.15);
        ease(f.rightArm, 'z', 0);
        ease(f.leftElbow, 'x', -1.35);
        ease(f.rightElbow, 'x', -1.35);
        ease(f.head, 'x', 0.45);
        ease(f.head, 'y', 0);
      } else if (p.mode === 'jump' || p.mode === 'fall') {
        const rising = p.mode === 'jump';
        f.body.position.y += (hipY + (rising ? 0.05 : -0.02) - f.body.position.y) * lerp;
        f.body.position.z += (0 - f.body.position.z) * lerp;
        ease(f.body, 'x', rising ? 0.18 : 0.26);
        ease(f.body, 'z', 0);
        ease(f.leftLeg, 'x', rising ? -1.05 : -0.48);
        ease(f.leftKnee, 'x', rising ? 1.32 : 0.62);
        ease(f.rightLeg, 'x', rising ? 0.48 : 0.25);
        ease(f.rightKnee, 'x', rising ? 0.42 : 0.75);
        ease(f.leftArm, 'x', rising ? -1.65 : -1.15);
        ease(f.rightArm, 'x', rising ? -1.25 : -0.95);
        ease(f.rightArm, 'z', rising ? -0.35 : -0.5);
        ease(f.leftElbow, 'x', -0.75);
        ease(f.rightElbow, 'x', -0.75);
        ease(f.head, 'x', rising ? -0.1 : 0.12);
        ease(f.head, 'y', 0);
      } else if (p.mode === 'surf') {
        const sway = Math.sin(this.idlePhase * 7.5) * 0.08;
        f.body.position.y += (hipY - 0.06 + Math.sin(this.idlePhase * 9) * 0.025 - f.body.position.y) * lerp;
        f.body.position.z += (0 - f.body.position.z) * lerp;
        ease(f.body, 'x', 0.14);
        ease(f.body, 'z', sway);
        ease(f.leftLeg, 'x', -0.35);
        ease(f.rightLeg, 'x', 0.35);
        ease(f.leftKnee, 'x', 0.48);
        ease(f.rightKnee, 'x', 0.48);
        ease(f.leftArm, 'x', -0.45);
        ease(f.rightArm, 'x', 0.35);
        ease(f.rightArm, 'z', -0.68);
        ease(f.leftElbow, 'x', -0.55);
        ease(f.rightElbow, 'x', -0.45);
        ease(f.head, 'x', -0.04);
        ease(f.head, 'y', 0);
      } else if (p.mode === 'stumble') {
        const wob = Math.sin(this.idlePhase * 28) * 0.28;
        f.body.position.y += (hipY - 0.08 - f.body.position.y) * lerp;
        ease(f.body, 'x', -0.22);
        ease(f.body, 'z', wob);
        ease(f.leftArm, 'x', -1.1);
        ease(f.rightArm, 'x', -1.1);
        ease(f.rightArm, 'z', -0.55);
        ease(f.head, 'x', -0.15);
      } else if (p.mode === 'run') {
        const freq = 11.5 + p.speedRatio * 4.2;
        const stride = 0.86;
        const armSwing = 0.94;
        this.walkPhase += dt * freq;
        const s = Math.sin(this.walkPhase);
        f.leftLeg.rotation.x = s * stride;
        f.rightLeg.rotation.x = -s * stride;
        f.leftKnee.rotation.x = Math.max(0, -Math.cos(this.walkPhase)) * 1.05;
        f.rightKnee.rotation.x = Math.max(0, Math.cos(this.walkPhase)) * 1.05;
        f.leftArm.rotation.x = -s * armSwing;
        f.rightArm.rotation.x = s * armSwing;
        ease(f.rightArm, 'z', 0);
        ease(f.leftElbow, 'x', -(1.05 + Math.max(0, -s) * 0.38));
        ease(f.rightElbow, 'x', -(1.05 + Math.max(0, s) * 0.38));
        f.body.position.y = hipY + Math.abs(Math.cos(this.walkPhase)) * 0.072;
        f.body.position.z += (0 - f.body.position.z) * lerp;
        ease(f.body, 'x', 0.22 + p.speedRatio * 0.05);
        ease(f.body, 'z', 0);
        ease(f.head, 'x', -0.12);
        ease(f.head, 'y', 0);
      } else {
        // Athletic ready crouch idle at the starting line
        f.body.position.y += (hipY - 0.08 + Math.sin(this.idlePhase * 3.2) * 0.014 - f.body.position.y) * lerp;
        f.body.position.z += (0 - f.body.position.z) * lerp;
        ease(f.body, 'x', 0.16);
        ease(f.body, 'z', 0);
        ease(f.leftLeg, 'x', -0.32);
        ease(f.rightLeg, 'x', 0.28);
        ease(f.leftKnee, 'x', 0.42);
        ease(f.rightKnee, 'x', 0.38);
        ease(f.leftArm, 'x', -0.58);
        ease(f.rightArm, 'x', 0.45);
        ease(f.rightArm, 'z', 0);
        ease(f.leftElbow, 'x', -1.05);
        ease(f.rightElbow, 'x', -0.95);
        ease(f.head, 'x', -0.1);
        ease(f.head, 'y', 0);
      }
      this.updateFace(dt);
      return;
    }

    f.root.rotation.y = this.yawRad;

    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 12);
    const hipY = f.hipY;
    const lean = f.stoopRad;
    const ease = (obj: THREE.Object3D, axis: 'x' | 'y' | 'z', target: number) => {
      obj.rotation[axis] += (target - obj.rotation[axis]) * lerp;
    };

    if (this.vehicle === 'delivery_scooter') {
      f.body.position.y += (hipY - 0.2 - f.body.position.y) * lerp;
      f.body.position.z += (-0.08 - f.body.position.z) * lerp;
      ease(f.body, 'x', 0.14 + lean);
      f.body.rotation.z *= 1 - lerp;
      for (const leg of [f.leftLeg, f.rightLeg]) ease(leg, 'x', -1.18);
      for (const knee of [f.leftKnee, f.rightKnee]) ease(knee, 'x', 1.15);
      for (const arm of [f.leftArm, f.rightArm]) ease(arm, 'x', -1.12);
      for (const elbow of [f.leftElbow, f.rightElbow]) ease(elbow, 'x', -0.35);
      ease(f.head, 'x', -0.04 - lean * 0.5);
      if (this.scooterGroup) {
        this.scooterGroup.position.y = moving ? Math.sin(this.idlePhase * 24) * 0.004 : 0;
      }
      if (moving) {
        if (this.scooterFrontWheel) this.scooterFrontWheel.rotation.x += dt * 11;
        if (this.scooterRearWheel) this.scooterRearWheel.rotation.x += dt * 11;
      }
      this.updateFace(dt);
      return;
    }

    f.body.position.z += (0 - f.body.position.z) * lerp;

    if (this.seated) {
      f.body.position.y += (hipY - 0.32 - f.body.position.y) * lerp;
      ease(f.body, 'x', -0.06 + lean);
      for (const leg of [f.leftLeg, f.rightLeg]) ease(leg, 'x', -1.45);
      for (const knee of [f.leftKnee, f.rightKnee]) ease(knee, 'x', 1.42);
      const phone = this.actionPose === 'phone';
      const think = this.actionPose === 'think';
      const waving = activeGesture === 'wave' && !phone;
      ease(f.leftArm, 'x', phone ? -0.5 : -0.42);
      ease(f.rightArm, 'x', phone ? -0.5 : waving ? -2.35 * gestureEnv - 0.42 * (1 - gestureEnv) : think ? -0.55 : -0.42);
      ease(f.rightArm, 'z', waving ? -(0.35 + Math.sin(gestureNorm * Math.PI * 6) * 0.28) * gestureEnv : 0);
      ease(f.leftElbow, 'x', phone ? -1.3 : -0.75);
      ease(f.rightElbow, 'x', phone ? -1.5 : waving ? -0.65 * gestureEnv - 0.75 * (1 - gestureEnv) : think ? -2.1 : -0.75);
      const nodDelta =
        activeGesture === 'nod' ? Math.max(0, Math.sin(gestureNorm * Math.PI * 3)) * 0.34 * gestureEnv : 0;
      const shakeYaw =
        activeGesture === 'shake' ? Math.sin(gestureNorm * Math.PI * 4) * 0.42 * gestureEnv : 0;
      ease(f.head, 'x', (phone ? 0.34 : think ? -0.1 : lean * 0.6) + nodDelta);
      ease(f.head, 'y', shakeYaw);
      this.updateFace(dt);
      return;
    }

    if (this.posture === 'slide') {
      f.body.position.y += (hipY - 0.56 - f.body.position.y) * lerp;
      f.body.position.z += (-0.12 - f.body.position.z) * lerp;
      ease(f.body, 'x', -0.95);
      ease(f.body, 'z', 0.14);
      ease(f.leftLeg, 'x', -1.28);
      ease(f.leftKnee, 'x', 0.16);
      ease(f.rightLeg, 'x', -0.35);
      ease(f.rightKnee, 'x', 1.65);
      ease(f.leftArm, 'x', 0.65);
      ease(f.rightArm, 'x', -0.82);
      ease(f.rightArm, 'z', 0.28);
      ease(f.leftElbow, 'x', -0.45);
      ease(f.rightElbow, 'x', -0.65);
      ease(f.head, 'x', 0.72);
      ease(f.head, 'y', 0);
      this.updateFace(dt);
      return;
    }

    if (this.posture === 'jump' || this.posture === 'fall') {
      const rising = this.posture === 'jump';
      f.body.position.y += (hipY + (rising ? 0.05 : -0.02) - f.body.position.y) * lerp;
      ease(f.body, 'x', rising ? 0.18 : 0.26);
      ease(f.body, 'z', 0);
      ease(f.leftLeg, 'x', rising ? -1.05 : -0.48);
      ease(f.leftKnee, 'x', rising ? 1.32 : 0.62);
      ease(f.rightLeg, 'x', rising ? 0.48 : 0.25);
      ease(f.rightKnee, 'x', rising ? 0.42 : 0.75);
      ease(f.leftArm, 'x', rising ? -1.65 : -1.15);
      ease(f.rightArm, 'x', rising ? -1.25 : -0.95);
      ease(f.rightArm, 'z', rising ? -0.35 : -0.5);
      ease(f.leftElbow, 'x', -0.75);
      ease(f.rightElbow, 'x', -0.75);
      ease(f.head, 'x', rising ? -0.1 : 0.12);
      ease(f.head, 'y', 0);
      this.updateFace(dt);
      return;
    }

    if (this.posture === 'crouch') {
      f.body.position.y += (hipY - 0.38 - f.body.position.y) * lerp;
      ease(f.body, 'x', 0.28 + lean);
      ease(f.body, 'z', 0);
      if (moving) {
        this.walkPhase += dt * 6.4;
        const s = Math.sin(this.walkPhase);
        const c = Math.cos(this.walkPhase);
        f.leftLeg.rotation.x = -0.78 + s * 0.34;
        f.rightLeg.rotation.x = -0.78 - s * 0.34;
        f.leftKnee.rotation.x = 1.25 + Math.max(0, -c) * 0.25;
        f.rightKnee.rotation.x = 1.25 + Math.max(0, c) * 0.25;
        f.leftArm.rotation.x = -0.22 - s * 0.28;
        f.rightArm.rotation.x = -0.22 + s * 0.28;
      } else {
        ease(f.leftLeg, 'x', -0.85);
        ease(f.rightLeg, 'x', -0.75);
        ease(f.leftKnee, 'x', 1.32);
        ease(f.rightKnee, 'x', 1.28);
        ease(f.leftArm, 'x', -0.22);
        ease(f.rightArm, 'x', -0.22);
      }
      ease(f.rightArm, 'z', 0);
      ease(f.leftElbow, 'x', -0.55);
      ease(f.rightElbow, 'x', -0.55);
      ease(f.head, 'x', -0.14);
      ease(f.head, 'y', 0);
      this.updateFace(dt);
      return;
    }

    if (moving) {
      const limping = this.moodCue === 'injured';
      const angry = this.moodCue === 'angry';
      const freq = limping ? 5.2 : sprinting ? 11.2 : angry ? 8.8 : 7.6;
      const stride = limping ? 0.3 : sprinting ? 0.68 : 0.46;
      const armSwing = limping ? 0.25 : sprinting ? 0.72 : angry ? 0.58 : 0.42;
      this.walkPhase += dt * freq;

      const s = Math.sin(this.walkPhase);
      f.leftLeg.rotation.x = s * stride;
      f.rightLeg.rotation.x = -s * stride * (limping ? 0.55 : 1);
      f.leftKnee.rotation.x = Math.max(0, -Math.cos(this.walkPhase)) * (sprinting ? 0.75 : 0.45);
      f.rightKnee.rotation.x = Math.max(0, Math.cos(this.walkPhase)) * (limping ? 0.22 : sprinting ? 0.75 : 0.45);
      f.leftArm.rotation.x = -s * armSwing;
      f.rightArm.rotation.x = s * armSwing;
      ease(f.rightArm, 'z', 0);
      const bend = sprinting ? 0.85 : 0.32;
      ease(f.leftElbow, 'x', -(bend + Math.max(0, -s) * 0.3));
      ease(f.rightElbow, 'x', -(bend + Math.max(0, s) * 0.3));
      const headBias = this.moodCue === 'upset' || this.moodCue === 'exhausted' ? 0.2 : 0;
      ease(f.head, 'x', headBias + lean * 0.6);
      ease(f.head, 'y', 0);
      f.body.position.y =
        hipY +
        (limping ? Math.max(0, s) * 0.045 : Math.abs(Math.cos(this.walkPhase)) * (sprinting ? 0.055 : 0.032));
      f.body.rotation.x = (sprinting ? 0.14 : angry ? 0.1 : 0.05) + lean;
      f.body.rotation.z = limping ? s * 0.08 : 0;
    } else {
      f.leftLeg.rotation.x *= 1 - lerp;
      f.rightLeg.rotation.x *= 1 - lerp;
      f.leftKnee.rotation.x *= 1 - lerp;
      f.rightKnee.rotation.x *= 1 - lerp;
      const phone = this.actionPose === 'phone';
      const think = this.actionPose === 'think';
      const waving = activeGesture === 'wave' && !phone;
      ease(f.leftArm, 'x', phone ? -0.4 : 0);
      ease(f.rightArm, 'x', phone ? -0.45 : waving ? -2.45 * gestureEnv : think ? -0.55 : 0);
      ease(f.rightArm, 'z', waving ? -(0.35 + Math.sin(gestureNorm * Math.PI * 6) * 0.28) * gestureEnv : 0);
      ease(f.leftElbow, 'x', phone ? -1.2 : -0.14);
      ease(f.rightElbow, 'x', phone ? -1.55 : waving ? -0.65 * gestureEnv - 0.14 * (1 - gestureEnv) : think ? -2.1 : -0.14);
      const moodHeadPitch =
        this.moodCue === 'upset' || this.moodCue === 'exhausted'
          ? 0.24
          : this.moodCue === 'angry'
            ? -0.06
            : 0;
      const nodDelta =
        activeGesture === 'nod' ? Math.max(0, Math.sin(gestureNorm * Math.PI * 3)) * 0.36 * gestureEnv : 0;
      const shakeYaw =
        activeGesture === 'shake' ? Math.sin(gestureNorm * Math.PI * 4) * 0.44 * gestureEnv : 0;
      ease(
        f.head,
        'x',
        (phone ? 0.36 : think ? -0.08 + Math.sin(this.idlePhase * 3.5) * 0.05 : moodHeadPitch + lean * 0.6) + nodDelta,
      );
      ease(f.head, 'y', shakeYaw);
      const bowExtra = activeGesture === 'nod' ? 0.06 * gestureEnv : 0;
      f.body.rotation.x += (lean + bowExtra - f.body.rotation.x) * lerp;
      f.body.rotation.z += (Math.sin(this.idlePhase * 0.7) * 0.012 - f.body.rotation.z) * lerp;
      const idleAmp = this.moodCue === 'happy' ? 0.016 : 0.008;
      f.body.position.y += (hipY + Math.sin(this.idlePhase * 2.2) * idleAmp - f.body.position.y) * lerp;
    }
    this.updateFace(dt);
  }

  dispose(): void {
    this.disposed = true;
    for (const sprite of [this.nameplateSprite, this.bubbleSprite, this.thinkingSprite]) {
      if (sprite) {
        sprite.material.map?.dispose();
        sprite.material.dispose();
      }
    }
    disposePropGroup(this.phoneGroup);
    disposePropGroup(this.helmetGroup);
    disposePropGroup(this.scooterGroup);
    if (this.vrm) this.vrm.dispose();
    else this.figure.dispose();
  }
}
