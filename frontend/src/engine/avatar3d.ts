import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const AVATAR_MODEL_URL = '/assets/models/avatar_man.glb';
const TARGET_HEIGHT_M = 1.74;

/**
 * True 3D articulated Chengdu protagonist (`1.74m` tall) with 360-degree smooth facing,
 * physically authentic alternating leg/arm walk & sprint cycles, real-time 3D cast shadows,
 * AND automatic seamless hot-upgrade to `/assets/models/avatar_man.glb` (Mixamo/Tripo3D skeletal animations)
 * the moment the user drops `avatar_man.glb` into `frontend/public/assets/models/`.
 */
export class Avatar3D {
  readonly root = new THREE.Group();

  // Built-in articulated 3D fallback figure (zero 2D sticker sliding!)
  private proceduralRoot = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private leftLegPivot = new THREE.Group();
  private rightLegPivot = new THREE.Group();
  private leftKneePivot = new THREE.Group();
  private rightKneePivot = new THREE.Group();
  private leftArmPivot = new THREE.Group();
  private rightArmPivot = new THREE.Group();

  // Loaded external GLB skeletal avatar (auto-replaces procedural figure when present!)
  private glbRoot: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private idleAction: THREE.AnimationAction | null = null;
  private walkAction: THREE.AnimationAction | null = null;
  private runAction: THREE.AnimationAction | null = null;
  private activeMode: 'idle' | 'walk' | 'run' = 'idle';

  private yawRad = 0;
  private targetYawRad = 0;
  private walkPhase = 0;
  private idlePhase = 0;

  constructor(availableModels?: ReadonlySet<string>) {
    this.root.name = 'protagonist_avatar_3d';
    this.buildArticulatedFigure();
    this.root.add(this.proceduralRoot);
    if (!availableModels || availableModels.has(AVATAR_MODEL_URL)) {
      void this.tryLoadExternalGlb();
    }
  }

  /** Called once `/api/models` resolves so avatar hot-upgrades with zero 404s. */
  loadIfAvailable(availableModels: ReadonlySet<string>): void {
    if (!this.glbRoot && availableModels.has(AVATAR_MODEL_URL)) {
      void this.tryLoadExternalGlb();
    }
  }

  private buildArticulatedFigure(): void {
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0x4b5843, roughness: 0.78 }); // Olive jacket
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x7b8085, roughness: 0.85 }); // Grey tee
    const jeansMat = new THREE.MeshStandardMaterial({ color: 0x35393f, roughness: 0.82 }); // Dark grey slim jeans
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1e2126, roughness: 0.65 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b899, roughness: 0.68 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x191a1d, roughness: 0.75 });

    const cast = (m: THREE.Mesh) => {
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    // Hips & Pelvis at Y = 0.88m
    this.bodyPivot.position.set(0, 0.88, 0);
    this.proceduralRoot.add(this.bodyPivot);

    const pelvis = cast(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.2), jeansMat));
    this.bodyPivot.add(pelvis);

    // Torso (olive zip jacket + exposed front grey t-shirt strip)
    const torso = cast(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.5, 0.22), jacketMat));
    torso.position.set(0, 0.3, 0);
    this.bodyPivot.add(torso);

    const teeStrip = cast(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.44, 0.23), shirtMat));
    teeStrip.position.set(0, 0.31, 0.005);
    this.bodyPivot.add(teeStrip);

    // Collar + Neck + Head + Hair
    const neck = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.09, 10), skinMat));
    neck.position.set(0, 0.59, 0);
    this.bodyPivot.add(neck);

    const head = cast(new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), skinMat));
    head.scale.set(0.92, 1.06, 0.96);
    head.position.set(0, 0.72, 0.01);
    this.bodyPivot.add(head);

    const hair = cast(new THREE.Mesh(new THREE.SphereGeometry(0.122, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat));
    hair.scale.set(0.96, 1.06, 1.0);
    hair.position.set(0, 0.735, -0.005);
    this.bodyPivot.add(hair);

    // Articulated Legs (hip -> thigh -> knee -> shin -> sneaker)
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

    // Articulated Arms (shoulder -> sleeve -> hand)
    const buildArm = (side: -1 | 1, shoulderPivot: THREE.Group) => {
      shoulderPivot.position.set(side * 0.23, 0.51, 0);
      this.bodyPivot.add(shoulderPivot);

      const arm = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.048, 0.52, 10), jacketMat));
      arm.position.set(0, -0.25, 0);
      shoulderPivot.add(arm);

      const hand = cast(new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), skinMat));
      hand.position.set(0, -0.54, 0);
      shoulderPivot.add(hand);
    };
    buildArm(-1, this.leftArmPivot);
    buildArm(1, this.rightArmPivot);
  }

  private async tryLoadExternalGlb(): Promise<void> {
    try {
      // Quiet HEAD probe so browser console stays 100% clean until user uploads avatar_man.glb
      const probe = await fetch(AVATAR_MODEL_URL, { method: 'HEAD' });
      const contentType = probe.headers.get('content-type') ?? '';
      if (!probe.ok || contentType.includes('text/html')) return;

      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(AVATAR_MODEL_URL);
      const model = gltf.scene;

      // Normalize pivot to bottom-center (Y = 0) and exact 1.74m height
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const scale = TARGET_HEIGHT_M / Math.max(0.01, size.y);
      model.scale.setScalar(scale);
      model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });

      const wrapper = new THREE.Group();
      wrapper.add(model);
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

  /** Smoothly turn toward a 3D ground velocity vector `(du, dw)` (in meters/sec). */
  setMoveDirection(du: number, dw: number): void {
    if (Math.hypot(du, dw) < 1e-4) return;
    // In Three.js (+X=u, +Z=w), forward (+Z) is yaw = 0; atan2(du, dw) faces exact travel direction!
    this.targetYawRad = Math.atan2(du, dw);
  }

  update(dt: number, moving: boolean, sprinting: boolean): void {
    // Shortest-arc smooth angular interpolation
    let delta = this.targetYawRad - this.yawRad;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.yawRad += delta * Math.min(1, dt * 14);
    this.root.rotation.y = this.yawRad;

    if (this.glbRoot && this.mixer) {
      const nextMode: 'idle' | 'walk' | 'run' = !moving ? 'idle' : sprinting ? 'run' : 'walk';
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

    // Built-in 3D articulated gait: real opposing leg/knee/arm biomechanics!
    this.idlePhase += dt;
    if (moving) {
      const freq = sprinting ? 11.2 : 7.6;
      const stride = sprinting ? 0.68 : 0.46;
      const armSwing = sprinting ? 0.72 : 0.42;
      this.walkPhase += dt * freq;

      const s = Math.sin(this.walkPhase);
      this.leftLegPivot.rotation.x = s * stride;
      this.rightLegPivot.rotation.x = -s * stride;
      // Natural knee bend during back-swing lift
      this.leftKneePivot.rotation.x = Math.max(0, -Math.cos(this.walkPhase)) * (sprinting ? 0.75 : 0.45);
      this.rightKneePivot.rotation.x = Math.max(0, Math.cos(this.walkPhase)) * (sprinting ? 0.75 : 0.45);
      // Opposing natural arm swing
      this.leftArmPivot.rotation.x = -s * armSwing;
      this.rightArmPivot.rotation.x = s * armSwing;
      // Subtle gait rise & forward torso lean
      this.bodyPivot.position.y = 0.88 + Math.abs(Math.cos(this.walkPhase)) * (sprinting ? 0.055 : 0.032);
      this.bodyPivot.rotation.x = sprinting ? 0.14 : 0.05;
    } else {
      const damp = Math.min(1, dt * 12);
      this.leftLegPivot.rotation.x *= 1 - damp;
      this.rightLegPivot.rotation.x *= 1 - damp;
      this.leftKneePivot.rotation.x *= 1 - damp;
      this.rightKneePivot.rotation.x *= 1 - damp;
      this.leftArmPivot.rotation.x *= 1 - damp;
      this.rightArmPivot.rotation.x *= 1 - damp;
      this.bodyPivot.rotation.x *= 1 - damp;
      this.bodyPivot.position.y = 0.88 + Math.sin(this.idlePhase * 2.2) * 0.008;
    }
  }
}
