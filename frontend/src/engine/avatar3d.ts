import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ResidentActionPose, ResidentAppearance, ResidentMoodCue } from '@aitown/shared';

const AVATAR_MODEL_URL = '/assets/models/avatar_man.glb';
const SCOOTER_MODEL_URL = '/assets/models/delivery_scooter.glb';
const TARGET_HEIGHT_M = 1.74;

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const TMP_Q1 = new THREE.Quaternion();
const TMP_Q2 = new THREE.Quaternion();
const TMP_Q3 = new THREE.Quaternion();

interface RigBone {
  bone: THREE.Object3D;
  restLocal: THREE.Quaternion;
  parentRestChar: THREE.Quaternion;
  parentRestCharInv: THREE.Quaternion;
}

interface MixamoRig {
  hips: RigBone | null;
  spine: RigBone | null;
  head: RigBone | null;
  leftArm: RigBone | null;
  leftForeArm: RigBone | null;
  rightArm: RigBone | null;
  rightForeArm: RigBone | null;
  leftUpLeg: RigBone | null;
  leftLeg: RigBone | null;
  rightUpLeg: RigBone | null;
  rightLeg: RigBone | null;
}

interface LabelMeta {
  baseW: number;
  baseH: number;
  baseY: number;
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

/**
 * True 3D articulated Chengdu human / AI Resident (`1.74m` baseline) with:
 * - Differentiated height, hairstyle (short / bun / long), hair & clothing colors for residents
 * - Warm amber nameplate for AI residents vs cool dark nameplate for human players
 * - 360-degree smooth facing, alternating walk/sprint gait, genuine 3D seated pose
 * - 0-second "…" thinking bubble + 6-second overhead spoken speech bubble (NEVER inner OS)
 */
export class Avatar3D {
  readonly root = new THREE.Group();

  private proceduralRoot = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private leftLegPivot = new THREE.Group();
  private rightLegPivot = new THREE.Group();
  private leftKneePivot = new THREE.Group();
  private rightKneePivot = new THREE.Group();
  private leftArmPivot = new THREE.Group();
  private rightArmPivot = new THREE.Group();
  private headPivot = new THREE.Group();
  private phoneGroup: THREE.Group | null = null;
  private scooterGroup: THREE.Group | null = null;
  private helmetGroup: THREE.Group | null = null;
  private scooterFrontWheel: THREE.Mesh | null = null;
  private scooterRearWheel: THREE.Mesh | null = null;
  private scooterGlbRequested = false;
  private availableModels?: ReadonlySet<string>;
  private jacketMat: THREE.MeshStandardMaterial;
  private isResident: boolean;
  private actionPose: ResidentActionPose = null;
  private moodCue: ResidentMoodCue = null;
  private vehicle: 'delivery_scooter' | null = null;

  private nameplateSprite: THREE.Sprite | null = null;
  private bubbleSprite: THREE.Sprite | null = null;
  private bubbleExpiresAt = 0;
  private thinkingSprite: THREE.Sprite | null = null;
  private labelScale = 1;

  private glbRoot: THREE.Group | null = null;
  private glbRequested = false;
  private customModelUrl: string | null = null;
  private heightScale = 1;
  private rig: MixamoRig | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private idleAction: THREE.AnimationAction | null = null;
  private walkAction: THREE.AnimationAction | null = null;
  private runAction: THREE.AnimationAction | null = null;
  private activeMode: 'idle' | 'walk' | 'run' = 'idle';

  private yawRad = 0;
  private targetYawRad = 0;
  private walkPhase = 0;
  private idlePhase = 0;
  private seated = false;

  constructor(
    availableModels?: ReadonlySet<string>,
    options?: {
      outfitHex?: number;
      displayName?: string;
      isResident?: boolean;
      appearance?: ResidentAppearance;
      modelUrl?: string;
    },
  ) {
    this.root.name = options?.isResident ? 'resident_3d' : 'avatar_3d';
    this.isResident = Boolean(options?.isResident);
    this.availableModels = availableModels;
    this.customModelUrl = options?.modelUrl ?? null;
    this.heightScale = options?.appearance?.heightScale ?? 1;
    const topColor = options?.appearance?.topHex ?? options?.outfitHex ?? 0x4b5843;
    this.jacketMat = new THREE.MeshStandardMaterial({
      color: topColor,
      roughness: 0.78,
    });
    this.buildArticulatedFigure(options?.appearance);
    if (this.heightScale !== 1) {
      this.proceduralRoot.scale.setScalar(this.heightScale);
    }
    this.root.add(this.proceduralRoot);
    if (options?.displayName) {
      this.setNameplate(options.displayName, null);
    }
    if (availableModels) {
      this.loadIfAvailable(availableModels);
    }
  }

  loadIfAvailable(availableModels: ReadonlySet<string>): void {
    this.availableModels = availableModels;
    if (this.glbRequested || this.glbRoot) return;
    const targetUrl = this.isResident ? this.customModelUrl : (this.customModelUrl ?? AVATAR_MODEL_URL);
    if (targetUrl && availableModels.has(targetUrl)) {
      this.glbRequested = true;
      void this.tryLoadExternalGlb(targetUrl);
    }
  }

  setOutfitHex(hex: number): void {
    this.jacketMat.color.setHex(hex);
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
    this.mountLabelSprite(sprite, statusText ? 0.62 : 0.46, aspect, 2.02, 200, 0);
  }

  /** 登记头顶文字精灵：记下基础尺寸，之后按 labelScale 等比放大且底边不动 */
  private mountLabelSprite(
    sprite: THREE.Sprite,
    height: number,
    aspect: number,
    baseY: number,
    renderOrder: number,
    lift: number,
  ): void {
    sprite.userData.label = { baseW: height * aspect, baseH: height, baseY, lift } satisfies LabelMeta;
    sprite.renderOrder = renderOrder;
    this.applyLabelScale(sprite);
    this.root.add(sprite);
  }

  private applyLabelScale(sprite: THREE.Sprite): void {
    const meta = sprite.userData.label as LabelMeta | undefined;
    if (!meta) return;
    const k = this.labelScale;
    sprite.scale.set(meta.baseW * k, meta.baseH * k, 1);
    sprite.position.y = meta.baseY + (meta.baseH * (k - 1)) / 2 + meta.lift * (k - 1);
  }

  /** 相机越远头顶文字越大，保证拉远后名字和气泡依然读得清 */
  setViewDistance(distM: number): void {
    const k = Math.min(5, Math.max(1, distM / 24));
    if (Math.abs(k - this.labelScale) < 0.02) return;
    this.labelScale = k;
    for (const sprite of [this.nameplateSprite, this.thinkingSprite, this.bubbleSprite]) {
      if (sprite) this.applyLabelScale(sprite);
    }
  }

  setThinking(thinking: boolean): void {
    if (thinking && !this.thinkingSprite) {
      const { tex, aspect } = drawChatBubble('…');
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }),
      );
      this.thinkingSprite = sprite;
      this.mountLabelSprite(sprite, 0.72, aspect * 0.55, 2.82, 215, this.nameplateLift());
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
    this.mountLabelSprite(sprite, 1.06, aspect, 2.9, 220, this.nameplateLift());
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

  setActionPose(pose: ResidentActionPose): void {
    this.actionPose = pose;
    if (this.phoneGroup) {
      this.phoneGroup.visible = pose === 'phone';
    }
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
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.1 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2, metalness: 0.3 });
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65),
      shellMat,
    );
    shell.position.set(0, 0.155, 0.005);
    shell.castShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.055, 0.08), visorMat);
    visor.position.set(0, 0.14, 0.105);
    helmet.add(shell, visor);
    this.headPivot.add(helmet);
    this.helmetGroup = helmet;
  }

  private buildDeliveryScooter(): void {
    const scooter = new THREE.Group();
    const cast = (m: THREE.Mesh) => {
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.42, metalness: 0.15 });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.72 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfde047,
      emissiveIntensity: 0.75,
    });

    const wheelGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.09, 14);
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

    const stem = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.48, 8), darkMat));
    stem.position.set(0, 0.84, 0.42);
    const handlebar = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.56, 8), darkMat));
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 1.02, 0.39);

    const seatBase = cast(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.46), bodyMat));
    seatBase.position.set(0, 0.44, -0.14);
    const saddle = cast(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.46), darkMat));
    saddle.position.set(0, 0.59, -0.12);

    // Iconic insulated yellow Town Delivery tail box behind rider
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

    if (!this.scooterGlbRequested && this.availableModels?.has(SCOOTER_MODEL_URL)) {
      this.scooterGlbRequested = true;
      void this.tryLoadScooterGlb(scooter);
    }
  }

  private async tryLoadScooterGlb(container: THREE.Group): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(SCOOTER_MODEL_URL);
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const scale = 1.55 / Math.max(size.z, size.x, 0.1);
      model.scale.setScalar(scale);
      model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      container.clear();
      this.scooterFrontWheel = null;
      this.scooterRearWheel = null;
      container.add(model);
    } catch {
      // Keep procedural scooter smoothly on load failure
    }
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

  private buildArticulatedFigure(appearance?: ResidentAppearance): void {
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x8b9096, roughness: 0.85 });
    const jeansMat = new THREE.MeshStandardMaterial({
      color: appearance?.bottomHex ?? 0x35393f,
      roughness: 0.82,
    });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1e2126, roughness: 0.65 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe7bfa1, roughness: 0.68 });
    const hairMat = new THREE.MeshStandardMaterial({
      color: appearance?.hairHex ?? 0x191a1d,
      roughness: 0.75,
    });

    const cast = (m: THREE.Mesh) => {
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    this.bodyPivot.position.set(0, 0.88, 0);
    this.proceduralRoot.add(this.bodyPivot);

    const pelvis = cast(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.2), jeansMat));
    this.bodyPivot.add(pelvis);

    const torso = cast(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.5, 0.22), this.jacketMat));
    torso.position.set(0, 0.3, 0);
    this.bodyPivot.add(torso);

    const teeStrip = cast(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.44, 0.23), shirtMat));
    teeStrip.position.set(0, 0.31, 0.005);
    this.bodyPivot.add(teeStrip);

    this.headPivot.position.set(0, 0.59, 0);
    this.bodyPivot.add(this.headPivot);

    const neck = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.09, 10), skinMat));
    this.headPivot.add(neck);

    const head = cast(new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), skinMat));
    head.scale.set(0.92, 1.06, 0.96);
    head.position.set(0, 0.13, 0.01);
    this.headPivot.add(head);

    const hair = cast(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.124, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
        hairMat,
      ),
    );
    hair.scale.set(0.96, 1.06, 1.0);
    hair.position.set(0, 0.145, -0.005);
    this.headPivot.add(hair);

    if (appearance?.hairStyle === 'bun') {
      const bun = cast(new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 10), hairMat));
      bun.position.set(0, 0.19, -0.11);
      this.headPivot.add(bun);
    } else if (appearance?.hairStyle === 'long') {
      const backHair = cast(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.1), hairMat));
      backHair.position.set(0, 0.05, -0.075);
      this.headPivot.add(backHair);
    }

    const buildLeg = (side: -1 | 1, hipPivot: THREE.Group, kneePivot: THREE.Group) => {
      hipPivot.position.set(side * 0.095, -0.04, 0);
      this.bodyPivot.add(hipPivot);

      const thigh = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.062, 0.42, 10), jeansMat));
      thigh.position.set(0, -0.21, 0);
      hipPivot.add(thigh);

      kneePivot.position.set(0, -0.42, 0);
      hipPivot.add(kneePivot);

      const shin = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.36, 10), jeansMat));
      shin.position.set(0, -0.18, 0);
      kneePivot.add(shin);

      const shoe = cast(new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.075, 0.22), shoeMat));
      shoe.position.set(0, -0.38, 0.04);
      kneePivot.add(shoe);
    };
    buildLeg(-1, this.leftLegPivot, this.leftKneePivot);
    buildLeg(1, this.rightLegPivot, this.rightKneePivot);

    const buildArm = (side: -1 | 1, shoulderPivot: THREE.Group) => {
      shoulderPivot.position.set(side * 0.23, 0.51, 0);
      this.bodyPivot.add(shoulderPivot);

      const arm = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.048, 0.52, 10), this.jacketMat));
      arm.position.set(0, -0.25, 0);
      shoulderPivot.add(arm);

      const hand = cast(new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), skinMat));
      hand.position.set(0, -0.54, 0);
      shoulderPivot.add(hand);
    };
    buildArm(-1, this.leftArmPivot);
    buildArm(1, this.rightArmPivot);

    // Tiny smartphone held in right hand when checking live info (`actionPose === 'phone'`)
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
    phone.position.set(-0.07, -0.52, 0.05);
    phone.rotation.set(0.35, -0.25, 0);
    phone.visible = false;
    this.rightArmPivot.add(phone);
    this.phoneGroup = phone;
  }

  private async tryLoadExternalGlb(modelUrl: string): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(modelUrl);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      // Auto-straighten whole-body forward/backward lean from single-image 3D reconstruction
      // (aligns Head directly above ankle midpoint before bounding-box & Mixamo rest-pose capture)
      if (gltf.animations.length === 0) {
        const findByRe = (re: RegExp): THREE.Object3D | null => {
          let hit: THREE.Object3D | null = null;
          model.traverse((obj) => {
            if (!hit && re.test(obj.name)) hit = obj;
          });
          return hit;
        };
        const headBone = findByRe(/head$/i);
        const lFootBone = findByRe(/leftfoot$/i);
        const rFootBone = findByRe(/rightfoot$/i);
        if (headBone && (lFootBone || rFootBone)) {
          const hp = new THREE.Vector3();
          const fp = new THREE.Vector3();
          headBone.getWorldPosition(hp);
          if (lFootBone && rFootBone) {
            const lp = new THREE.Vector3();
            const rp = new THREE.Vector3();
            lFootBone.getWorldPosition(lp);
            rFootBone.getWorldPosition(rp);
            fp.addVectors(lp, rp).multiplyScalar(0.5);
          } else {
            (lFootBone ?? rFootBone)!.getWorldPosition(fp);
          }
          const dy = hp.y - fp.y;
          const dz = hp.z - fp.z;
          if (dy > 0.2) {
            const leanRad = Math.atan2(dz, dy);
            if (Math.abs(leanRad) > 0.02 && Math.abs(leanRad) < 0.35) {
              model.rotation.x -= leanRad;
              model.updateMatrixWorld(true);
            }
          }
        }
      }

      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const scale = (TARGET_HEIGHT_M * this.heightScale) / Math.max(0.01, size.y);
      model.scale.setScalar(scale);
      model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
            mesh.frustumCulled = false;
          }
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial) {
              if (m.map) {
                m.map.anisotropy = 16;
                m.map.needsUpdate = true;
              }
              // Counter daytime sunlight washout & strip noisy roughness maps so facial features stay crisp & photo-true
              if (this.isResident) {
                m.color.setRGB(0.84, 0.84, 0.84);
                m.roughnessMap = null;
                m.metalnessMap = null;
                m.metalness = 0.0;
                m.roughness = 0.9;
                m.envMapIntensity = 0.12;
                m.needsUpdate = true;
              }
            }
          }
        }
      });

      const wrapper = new THREE.Group();
      wrapper.add(model);
      wrapper.updateMatrixWorld(true);
      if (gltf.animations.length === 0) {
        this.rig = this.extractMixamoRig(wrapper, model);
        if (this.rig) {
          this.updateRigPose(1, false, false);
        }
      }

      wrapper.rotation.y = this.yawRad;
      this.glbRoot = wrapper;
      this.root.add(wrapper);
      this.proceduralRoot.visible = false;

      if (gltf.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(model);
        const byName = (re: RegExp) => gltf.animations.find((c) => re.test(c.name));
        const idleClip = byName(/idle|stand|breath/i) ?? gltf.animations[0];
        const walkClip = byName(/walk|stride/i) ?? gltf.animations[Math.min(1, gltf.animations.length - 1)];
        const runClip = byName(/run|sprint|jog/i) ?? walkClip;

        this.idleAction = this.mixer.clipAction(idleClip);
        this.walkAction = this.mixer.clipAction(walkClip);
        this.runAction = this.mixer.clipAction(runClip);
        this.idleAction.play();
      }
    } catch {
      // Fall back cleanly to built-in 3D articulated figure
    }
  }

  private extractMixamoRig(wrapper: THREE.Group, model: THREE.Object3D): MixamoRig | null {
    const bones: THREE.Object3D[] = [];
    model.traverse((obj) => {
      if ((obj as THREE.Bone).isBone || /mixamorig/i.test(obj.name)) {
        bones.push(obj);
      }
    });
    if (bones.length === 0) return null;

    const wrapperQuatInv = new THREE.Quaternion();
    wrapper.getWorldQuaternion(wrapperQuatInv).invert();

    const findBone = (re: RegExp): RigBone | null => {
      const bone = bones.find((b) => re.test(b.name));
      if (!bone || !bone.parent) return null;
      const parentRestChar = new THREE.Quaternion();
      bone.parent.getWorldQuaternion(parentRestChar);
      parentRestChar.premultiply(wrapperQuatInv);
      return {
        bone,
        restLocal: bone.quaternion.clone(),
        parentRestChar,
        parentRestCharInv: parentRestChar.clone().invert(),
      };
    };

    const rig: MixamoRig = {
      hips: findBone(/hips$/i),
      spine: findBone(/spine1?$/i),
      head: findBone(/head$/i),
      leftArm: findBone(/leftarm$/i),
      leftForeArm: findBone(/leftforearm$/i),
      rightArm: findBone(/rightarm$/i),
      rightForeArm: findBone(/rightforearm$/i),
      leftUpLeg: findBone(/leftupleg$/i),
      leftLeg: findBone(/leftleg$/i),
      rightUpLeg: findBone(/rightupleg$/i),
      rightLeg: findBone(/rightleg$/i),
    };
    return rig.leftArm || rig.leftUpLeg ? rig : null;
  }

  private applyCharRot(rb: RigBone | null, deltaCharQuat: THREE.Quaternion, slerpAlpha: number): void {
    if (!rb) return;
    TMP_Q1.copy(rb.parentRestCharInv)
      .multiply(deltaCharQuat)
      .multiply(rb.parentRestChar)
      .multiply(rb.restLocal);
    if (slerpAlpha >= 1) {
      rb.bone.quaternion.copy(TMP_Q1);
    } else {
      rb.bone.quaternion.slerp(TMP_Q1, slerpAlpha);
    }
  }

  private updateRigPose(lerp: number, moving: boolean, sprinting: boolean): void {
    const rig = this.rig;
    if (!rig || !this.glbRoot) return;

    const setAxis = (rb: RigBone | null, axis: THREE.Vector3, angle: number) => {
      this.applyCharRot(rb, TMP_Q2.setFromAxisAngle(axis, angle), lerp);
    };
    const setArm = (rb: RigBone | null, side: -1 | 1, dropRad: number, swingFwdRad: number) => {
      // side = -1 (LeftArm, +X at rest -> -Z drops down), side = +1 (RightArm, -X at rest -> +Z drops down)
      TMP_Q2.setFromAxisAngle(AXIS_X, -swingFwdRad);
      TMP_Q3.setFromAxisAngle(AXIS_Z, side * dropRad);
      TMP_Q2.multiply(TMP_Q3);
      this.applyCharRot(rb, TMP_Q2, lerp);
    };

    // Whole-body lean is already auto-straightened at load; keep a subtle poised chin lift
    const headRestLift = -0.04;

    if (this.vehicle === 'delivery_scooter') {
      this.glbRoot.position.y += (-0.16 - this.glbRoot.position.y) * lerp;
      setAxis(rig.spine, AXIS_X, 0.14);
      setAxis(rig.head, AXIS_X, headRestLift - 0.05);
      setAxis(rig.leftUpLeg, AXIS_X, -1.12);
      setAxis(rig.rightUpLeg, AXIS_X, -1.12);
      setAxis(rig.leftLeg, AXIS_X, 1.08);
      setAxis(rig.rightLeg, AXIS_X, 1.08);
      setArm(rig.leftArm, -1, 1.02, 1.02);
      setArm(rig.rightArm, 1, 1.02, 1.02);
      setAxis(rig.leftForeArm, AXIS_Y, -0.25);
      setAxis(rig.rightForeArm, AXIS_Y, 0.25);
      return;
    }

    if (this.seated) {
      this.glbRoot.position.y += (-0.34 - this.glbRoot.position.y) * lerp;
      setAxis(rig.spine, AXIS_X, -0.04);
      setAxis(rig.leftUpLeg, AXIS_X, -1.4);
      setAxis(rig.rightUpLeg, AXIS_X, -1.4);
      setAxis(rig.leftLeg, AXIS_X, 1.35);
      setAxis(rig.rightLeg, AXIS_X, 1.35);
      const lSwing = this.actionPose === 'phone' ? 0.62 : 0.26;
      const rSwing = this.actionPose === 'phone' ? 0.8 : this.actionPose === 'think' ? 1.1 : 0.26;
      setArm(rig.leftArm, -1, 1.42, lSwing);
      setArm(rig.rightArm, 1, 1.42, rSwing);
      setAxis(rig.leftForeArm, AXIS_Y, this.actionPose === 'phone' ? -0.95 : -0.82);
      setAxis(rig.rightForeArm, AXIS_Y, this.actionPose === 'phone' ? 1.05 : 0.82);
      const headPitch =
        headRestLift + (this.actionPose === 'phone' ? 0.3 : this.actionPose === 'think' ? -0.08 : 0);
      setAxis(rig.head, AXIS_X, headPitch);
      return;
    }

    if (moving) {
      const limping = this.moodCue === 'injured';
      const angry = this.moodCue === 'angry';
      const stride = limping ? 0.28 : sprinting ? 0.62 : 0.42;
      const armSwing = limping ? 0.22 : sprinting ? 0.65 : angry ? 0.52 : 0.38;
      const s = Math.sin(this.walkPhase);
      const c = Math.cos(this.walkPhase);
      const kneeAmp = sprinting ? 0.72 : 0.42;

      setAxis(rig.leftUpLeg, AXIS_X, -s * stride);
      setAxis(rig.rightUpLeg, AXIS_X, s * stride * (limping ? 0.55 : 1));
      setAxis(rig.leftLeg, AXIS_X, Math.max(0, -c) * kneeAmp);
      setAxis(rig.rightLeg, AXIS_X, Math.max(0, c) * (limping ? 0.22 : kneeAmp));

      setArm(rig.leftArm, -1, 1.35, -s * armSwing);
      setArm(rig.rightArm, 1, 1.35, s * armSwing);
      setAxis(rig.leftForeArm, AXIS_Y, -(0.24 + Math.max(0, -s) * 0.35));
      setAxis(rig.rightForeArm, AXIS_Y, 0.24 + Math.max(0, s) * 0.35);

      const spineLean = sprinting ? 0.12 : angry ? 0.08 : 0.04;
      setAxis(rig.spine, AXIS_X, spineLean);
      const headBias = this.moodCue === 'upset' || this.moodCue === 'exhausted' ? 0.18 : 0;
      setAxis(rig.head, AXIS_X, headRestLift + headBias);
      const bob = limping ? Math.max(0, s) * 0.04 : Math.abs(c) * (sprinting ? 0.045 : 0.025);
      this.glbRoot.position.y += (bob - this.glbRoot.position.y) * lerp;
      return;
    }

    // Idle standing with natural relaxed arm drop and subtle breathing
    const breath = Math.sin(this.idlePhase * 2.1);
    setAxis(rig.leftUpLeg, AXIS_X, 0);
    setAxis(rig.rightUpLeg, AXIS_X, 0);
    setAxis(rig.leftLeg, AXIS_X, 0);
    setAxis(rig.rightLeg, AXIS_X, 0);

    const lSwing = this.actionPose === 'phone' ? 0.58 : 0.03;
    const rSwing = this.actionPose === 'phone' ? 0.78 : this.actionPose === 'think' ? 1.15 : 0.03;
    setArm(rig.leftArm, -1, 1.38 - breath * 0.015, lSwing);
    setArm(rig.rightArm, 1, 1.38 - breath * 0.015, rSwing);
    setAxis(rig.leftForeArm, AXIS_Y, this.actionPose === 'phone' ? -0.95 : -0.18);
    setAxis(rig.rightForeArm, AXIS_Y, this.actionPose === 'phone' ? 1.05 : this.actionPose === 'think' ? 1.15 : 0.18);

    setAxis(rig.spine, AXIS_X, breath * 0.015);
    const moodHeadPitch =
      this.moodCue === 'upset' || this.moodCue === 'exhausted'
        ? 0.22
        : this.moodCue === 'angry'
          ? -0.06
          : 0;
    const targetHeadPitch =
      headRestLift +
      (this.actionPose === 'phone'
        ? 0.34
        : this.actionPose === 'think'
          ? -0.08 + Math.sin(this.idlePhase * 3.5) * 0.05
          : moodHeadPitch);
    setAxis(rig.head, AXIS_X, targetHeadPitch);
    const idleAmp = this.moodCue === 'happy' ? 0.014 : 0.005;
    this.glbRoot.position.y += (breath * idleAmp - this.glbRoot.position.y) * lerp;
  }

  setMoveDirection(du: number, dw: number): void {
    if (Math.hypot(du, dw) < 1e-4) return;
    this.targetYawRad = Math.atan2(du, dw);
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
    this.proceduralRoot.rotation.y = this.yawRad;
    if (this.scooterGroup) {
      this.scooterGroup.rotation.y = this.yawRad;
    }
    if (this.glbRoot) {
      this.glbRoot.rotation.y = this.yawRad;
      if (!this.rig) {
        this.glbRoot.position.y = this.seated ? -0.32 : 0;
      }
    }

    if (this.glbRoot && this.mixer) {
      const nextMode: 'idle' | 'walk' | 'run' =
        this.seated || !moving ? 'idle' : sprinting ? 'run' : 'walk';
      if (nextMode !== this.activeMode) {
        const prev =
          this.activeMode === 'idle'
            ? this.idleAction
            : this.activeMode === 'walk'
              ? this.walkAction
              : this.runAction;
        const next =
          nextMode === 'idle'
            ? this.idleAction
            : nextMode === 'walk'
              ? this.walkAction
              : this.runAction;
        if (next && next !== prev) {
          next.reset().fadeIn(0.16).play();
          prev?.fadeOut(0.16);
        }
        this.activeMode = nextMode;
      }
      this.mixer.update(dt);
      return;
    }

    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 12);

    if (this.glbRoot && this.rig) {
      if (moving && !this.seated && this.vehicle !== 'delivery_scooter') {
        const limping = this.moodCue === 'injured';
        const angry = this.moodCue === 'angry';
        const freq = limping ? 5.2 : sprinting ? 11.2 : angry ? 8.8 : 7.6;
        this.walkPhase += dt * freq;
      }
      this.updateRigPose(lerp, moving, sprinting);
      if (this.vehicle === 'delivery_scooter') {
        if (this.scooterGroup) {
          this.scooterGroup.position.y = moving ? Math.sin(this.idlePhase * 24) * 0.004 : 0;
        }
        if (moving) {
          if (this.scooterFrontWheel) this.scooterFrontWheel.rotation.x += dt * 11;
          if (this.scooterRearWheel) this.scooterRearWheel.rotation.x += dt * 11;
        }
      }
      return;
    }

    if (this.vehicle === 'delivery_scooter') {
      this.bodyPivot.position.y += (0.68 - this.bodyPivot.position.y) * lerp;
      this.bodyPivot.position.z += (-0.08 - this.bodyPivot.position.z) * lerp;
      this.bodyPivot.rotation.x += (0.14 - this.bodyPivot.rotation.x) * lerp;
      this.bodyPivot.rotation.z *= 1 - lerp;
      this.leftLegPivot.rotation.x += (-1.18 - this.leftLegPivot.rotation.x) * lerp;
      this.rightLegPivot.rotation.x += (-1.18 - this.rightLegPivot.rotation.x) * lerp;
      this.leftKneePivot.rotation.x += (1.15 - this.leftKneePivot.rotation.x) * lerp;
      this.rightKneePivot.rotation.x += (1.15 - this.rightKneePivot.rotation.x) * lerp;
      this.leftArmPivot.rotation.x += (-1.12 - this.leftArmPivot.rotation.x) * lerp;
      this.rightArmPivot.rotation.x += (-1.12 - this.rightArmPivot.rotation.x) * lerp;
      this.headPivot.rotation.x += (-0.04 - this.headPivot.rotation.x) * lerp;
      if (this.scooterGroup) {
        this.scooterGroup.position.y = moving ? Math.sin(this.idlePhase * 24) * 0.004 : 0;
      }
      if (moving) {
        if (this.scooterFrontWheel) this.scooterFrontWheel.rotation.x += dt * 11;
        if (this.scooterRearWheel) this.scooterRearWheel.rotation.x += dt * 11;
      }
      return;
    }

    this.bodyPivot.position.z += (0 - this.bodyPivot.position.z) * lerp;

    if (this.seated) {
      this.bodyPivot.position.y += (0.56 - this.bodyPivot.position.y) * lerp;
      this.bodyPivot.rotation.x += (-0.06 - this.bodyPivot.rotation.x) * lerp;
      this.leftLegPivot.rotation.x += (-1.45 - this.leftLegPivot.rotation.x) * lerp;
      this.rightLegPivot.rotation.x += (-1.45 - this.rightLegPivot.rotation.x) * lerp;
      this.leftKneePivot.rotation.x += (1.42 - this.leftKneePivot.rotation.x) * lerp;
      this.rightKneePivot.rotation.x += (1.42 - this.rightKneePivot.rotation.x) * lerp;
      const targetLeftArm = this.actionPose === 'phone' ? -0.82 : -0.42;
      const targetRightArm =
        this.actionPose === 'phone' ? -1.08 : this.actionPose === 'think' ? -1.62 : -0.42;
      const targetHeadPitch =
        this.actionPose === 'phone' ? 0.34 : this.actionPose === 'think' ? -0.1 : 0;
      this.leftArmPivot.rotation.x += (targetLeftArm - this.leftArmPivot.rotation.x) * lerp;
      this.rightArmPivot.rotation.x += (targetRightArm - this.rightArmPivot.rotation.x) * lerp;
      this.headPivot.rotation.x += (targetHeadPitch - this.headPivot.rotation.x) * lerp;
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
      this.leftLegPivot.rotation.x = s * stride;
      this.rightLegPivot.rotation.x = -s * stride * (limping ? 0.55 : 1);
      this.leftKneePivot.rotation.x = Math.max(0, -Math.cos(this.walkPhase)) * (sprinting ? 0.75 : 0.45);
      this.rightKneePivot.rotation.x = Math.max(0, Math.cos(this.walkPhase)) * (limping ? 0.22 : sprinting ? 0.75 : 0.45);
      this.leftArmPivot.rotation.x = -s * armSwing;
      this.rightArmPivot.rotation.x = s * armSwing;
      const headBias = this.moodCue === 'upset' || this.moodCue === 'exhausted' ? 0.2 : 0;
      this.headPivot.rotation.x += (headBias - this.headPivot.rotation.x) * lerp;
      this.bodyPivot.position.y =
        0.88 +
        (limping ? Math.max(0, s) * 0.045 : Math.abs(Math.cos(this.walkPhase)) * (sprinting ? 0.055 : 0.032));
      this.bodyPivot.rotation.x = sprinting ? 0.14 : angry ? 0.1 : 0.05;
      this.bodyPivot.rotation.z = limping ? s * 0.08 : 0;
    } else {
      this.leftLegPivot.rotation.x *= 1 - lerp;
      this.rightLegPivot.rotation.x *= 1 - lerp;
      this.leftKneePivot.rotation.x *= 1 - lerp;
      this.rightKneePivot.rotation.x *= 1 - lerp;
      this.bodyPivot.rotation.z *= 1 - lerp;
      const targetLeftArm = this.actionPose === 'phone' ? -0.78 : 0;
      const targetRightArm =
        this.actionPose === 'phone' ? -1.05 : this.actionPose === 'think' ? -1.65 : 0;
      const moodHeadPitch =
        this.moodCue === 'upset' || this.moodCue === 'exhausted'
          ? 0.24
          : this.moodCue === 'angry'
            ? -0.06
            : 0;
      const targetHeadPitch =
        this.actionPose === 'phone'
          ? 0.36
          : this.actionPose === 'think'
            ? -0.08 + Math.sin(this.idlePhase * 3.5) * 0.05
            : moodHeadPitch;
      this.leftArmPivot.rotation.x += (targetLeftArm - this.leftArmPivot.rotation.x) * lerp;
      this.rightArmPivot.rotation.x += (targetRightArm - this.rightArmPivot.rotation.x) * lerp;
      this.headPivot.rotation.x += (targetHeadPitch - this.headPivot.rotation.x) * lerp;
      this.bodyPivot.rotation.x *= 1 - lerp;
      const idleAmp = this.moodCue === 'happy' ? 0.016 : 0.008;
      this.bodyPivot.position.y += (0.88 + Math.sin(this.idlePhase * 2.2) * idleAmp - this.bodyPivot.position.y) * lerp;
    }
  }

  dispose(): void {
    if (this.nameplateSprite) {
      this.nameplateSprite.material.map?.dispose();
      this.nameplateSprite.material.dispose();
    }
    if (this.bubbleSprite) {
      this.bubbleSprite.material.map?.dispose();
      this.bubbleSprite.material.dispose();
    }
    if (this.thinkingSprite) {
      this.thinkingSprite.material.map?.dispose();
      this.thinkingSprite.material.dispose();
    }
  }
}
