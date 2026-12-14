import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';
import type { ResidentActionPose, ResidentMoodCue } from '@aitown/shared';

/** 试点：先用现成 CC0 的 VRM 二次元模型替换这几位街坊，其余街坊仍是程序化人物 */
export const VRM_RESIDENT_MODELS: Record<string, string> = {
  res_lin_xiaoyu: '/assets/models/vrm/Sendagaya_Shino.vrm',
  res_tang_tang: '/assets/models/vrm/HairSample_Female.vrm',
  res_chen_hao: '/assets/models/vrm/HairSample_Male.vrm',
  res_wu_xiaobao: '/assets/models/vrm/Sakurada_Fumiriya.vrm',
};

export interface VrmPoseState {
  moving: boolean;
  sprinting: boolean;
  seated: boolean;
  actionPose: ResidentActionPose;
  moodCue: ResidentMoodCue;
  vehicle: 'delivery_scooter' | null;
}

const DRIVEN_BONES: VRMHumanBoneName[] = [
  'spine',
  'head',
  'leftUpperArm',
  'rightUpperArm',
  'leftLowerArm',
  'rightLowerArm',
  'leftUpperLeg',
  'rightUpperLeg',
  'leftLowerLeg',
  'rightLowerLeg',
];

/** 手臂自然下垂的幅度：T-pose 为 0，垂直向下约 1.45 */
const ARM_DOWN = 1.32;
/** 坐着时手臂贴近身体，前臂搭在腿上 */
const ARM_DOWN_SEATED = 1.45;
/** 坐姿 / 骑行时的髋部高度，与程序化人物对齐 */
const SEATED_HIP_Y = 0.54;
const RIDING_HIP_Y = 0.66;

/**
 * VRM 二次元人物：模型自带 MToon 材质、表情与骨骼，步态 / 坐姿 / 看手机全部驱动归一化骨骼。
 * 归一化骨骼在 T-pose 下与世界轴对齐，但 VRM0 场景整体绕 Y 转了 180°，
 * 所以绕 X / Z 的旋转方向要按 `axisSign` 翻转，绕 Y 的不变。
 * 下面所有角度都按「人物面朝 +Z」的世界语义书写：绕 X 负值 = 肢体前摆 / 正值 = 头低头。
 */
export class VrmFigure {
  readonly root = new THREE.Group();
  /** 实际身高（米），缩放到目标身高后 */
  readonly heightM: number;

  private readonly vrm: VRM;
  private readonly bones = new Map<VRMHumanBoneName, THREE.Object3D>();
  private readonly rawBones = new Map<VRMHumanBoneName, THREE.Object3D>();
  private readonly axisSign: number;
  private readonly baseY: number;
  private readonly hipY: number;
  private walkPhase = 0;
  private idlePhase = 0;
  private blinkT = 2;
  private blinkHold = 0;
  private dropY = 0;

  private constructor(vrm: VRM, targetHeightM: number) {
    this.vrm = vrm;
    const humanoid = vrm.humanoid;
    if (!humanoid) throw new Error('VRM 缺少 humanoid');
    for (const name of DRIVEN_BONES) {
      const node = humanoid.getNormalizedBoneNode(name);
      if (node) this.bones.set(name, node);
    }
    for (const name of ['hips', 'head', 'rightHand'] as VRMHumanBoneName[]) {
      const node = humanoid.getRawBoneNode(name);
      if (node) this.rawBones.set(name, node);
    }
    this.axisSign = Math.abs(vrm.scene.rotation.y) > 1 ? -1 : 1;

    vrm.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      // MToon 的薄壳（头发、裙摆）接收阴影会出条纹
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
    });

    vrm.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(vrm.scene);
    const nativeHeight = box.max.y - box.min.y;
    const k = targetHeightM / nativeHeight;
    vrm.scene.scale.setScalar(k);
    this.baseY = -box.min.y * k;
    vrm.scene.position.y = this.baseY;
    vrm.scene.updateMatrixWorld(true);
    this.heightM = nativeHeight * k;
    this.hipY = this.rawBones.get('hips')?.getWorldPosition(new THREE.Vector3()).y ?? this.heightM * 0.53;

    this.root.add(vrm.scene);
  }

  static async load(url: string, targetHeightM: number): Promise<VrmFigure> {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) throw new Error(`不是 VRM：${url}`);
    VRMUtils.rotateVRM0(vrm);
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    return new VrmFigure(vrm, targetHeightM);
  }

  /** 取原始骨骼在 figure 根节点坐标系下的位置（头盔、手机跟随用） */
  bonePosition(name: VRMHumanBoneName, out: THREE.Vector3): THREE.Vector3 {
    const node = this.rawBones.get(name);
    if (!node) return out.set(0, this.heightM, 0);
    node.getWorldPosition(out);
    return this.root.worldToLocal(out);
  }

  update(dt: number, state: VrmPoseState): void {
    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 12);
    const target = (axis: 'x' | 'y' | 'z', value: number) => (axis === 'y' ? value : value * this.axisSign);
    const ease = (name: VRMHumanBoneName, axis: 'x' | 'y' | 'z', value: number) => {
      const node = this.bones.get(name);
      if (!node) return;
      const v = target(axis, value);
      node.rotation[axis] += (v - node.rotation[axis]) * lerp;
    };
    const snap = (name: VRMHumanBoneName, axis: 'x' | 'y' | 'z', value: number) => {
      const node = this.bones.get(name);
      if (node) node.rotation[axis] = target(axis, value);
    };

    ease('leftUpperArm', 'z', -(state.seated ? ARM_DOWN_SEATED : ARM_DOWN));
    ease('rightUpperArm', 'z', state.seated ? ARM_DOWN_SEATED : ARM_DOWN);

    const phone = state.actionPose === 'phone';
    const think = state.actionPose === 'think';
    const mood = state.moodCue;
    const downHead = mood === 'upset' || mood === 'exhausted' ? 0.2 : 0;
    /** 相对站立时下沉多少 */
    let drop = 0;

    if (state.vehicle === 'delivery_scooter') {
      drop = this.hipY - RIDING_HIP_Y;
      for (const side of ['left', 'right'] as const) {
        ease(`${side}UpperLeg`, 'x', -1.18);
        ease(`${side}LowerLeg`, 'x', 1.15);
        ease(`${side}UpperArm`, 'x', -1.12);
      }
      ease('leftLowerArm', 'y', -0.35);
      ease('rightLowerArm', 'y', 0.35);
      ease('spine', 'x', 0.14);
      ease('head', 'x', -0.04);
    } else if (state.seated) {
      drop = this.hipY - SEATED_HIP_Y;
      for (const side of ['left', 'right'] as const) {
        ease(`${side}UpperLeg`, 'x', -1.45);
        ease(`${side}LowerLeg`, 'x', 1.42);
      }
      ease('leftUpperArm', 'x', phone ? -0.5 : -0.3);
      ease('rightUpperArm', 'x', phone ? -0.5 : think ? -0.55 : -0.3);
      ease('leftLowerArm', 'y', phone ? -1.3 : -1.0);
      ease('rightLowerArm', 'y', phone ? 1.5 : think ? 2.1 : 1.0);
      ease('spine', 'x', -0.06);
      ease('head', 'x', phone ? 0.34 : think ? -0.1 : 0);
    } else if (state.moving) {
      const limping = mood === 'injured';
      const angry = mood === 'angry';
      const freq = limping ? 5.2 : state.sprinting ? 11.2 : angry ? 8.8 : 7.6;
      const stride = limping ? 0.3 : state.sprinting ? 0.68 : 0.46;
      const armSwing = limping ? 0.25 : state.sprinting ? 0.72 : angry ? 0.58 : 0.42;
      this.walkPhase += dt * freq;
      const s = Math.sin(this.walkPhase);
      const c = Math.cos(this.walkPhase);

      snap('leftUpperLeg', 'x', s * stride);
      snap('rightUpperLeg', 'x', -s * stride * (limping ? 0.55 : 1));
      snap('leftLowerLeg', 'x', Math.max(0, -c) * (state.sprinting ? 0.75 : 0.45));
      snap('rightLowerLeg', 'x', Math.max(0, c) * (limping ? 0.22 : state.sprinting ? 0.75 : 0.45));
      snap('leftUpperArm', 'x', -s * armSwing);
      snap('rightUpperArm', 'x', s * armSwing);
      const bend = state.sprinting ? 0.85 : 0.32;
      ease('leftLowerArm', 'y', -(bend + Math.max(0, -s) * 0.3));
      ease('rightLowerArm', 'y', bend + Math.max(0, s) * 0.3);
      ease('spine', 'x', state.sprinting ? 0.14 : angry ? 0.1 : 0.05);
      ease('head', 'x', downHead);
      drop = -Math.abs(c) * (state.sprinting ? 0.055 : 0.032);
    } else {
      for (const name of ['leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg'] as const) {
        ease(name, 'x', 0);
      }
      ease('leftUpperArm', 'x', phone ? -0.4 : 0);
      ease('rightUpperArm', 'x', phone ? -0.45 : think ? -0.55 : 0);
      ease('leftLowerArm', 'y', phone ? -1.2 : -0.14);
      ease('rightLowerArm', 'y', phone ? 1.55 : think ? 2.1 : 0.14);
      ease('spine', 'x', Math.sin(this.idlePhase * 0.7) * 0.012);
      ease(
        'head',
        'x',
        phone
          ? 0.36
          : think
            ? -0.08 + Math.sin(this.idlePhase * 3.5) * 0.05
            : downHead + (mood === 'angry' ? -0.06 : 0),
      );
      drop = -Math.sin(this.idlePhase * 2.2) * (mood === 'happy' ? 0.016 : 0.008);
    }

    this.dropY += (drop - this.dropY) * lerp;
    this.vrm.scene.position.y = this.baseY - this.dropY;
    this.updateFace(dt, mood);
    this.vrm.update(dt);
  }

  private updateFace(dt: number, mood: ResidentMoodCue): void {
    this.blinkT -= dt;
    if (this.blinkT <= 0) {
      this.blinkT = 2.4 + Math.random() * 3.2;
      this.blinkHold = 0.11;
    }
    if (this.blinkHold > 0) this.blinkHold -= dt;
    this.setExpression('blink', this.blinkHold > 0 ? 1 : 0, Math.min(1, dt * 30));
    this.setExpression('happy', mood === 'happy' ? 0.7 : 0, Math.min(1, dt * 8));
    this.setExpression('angry', mood === 'angry' || mood === 'annoyed' ? 0.7 : 0, Math.min(1, dt * 8));
    this.setExpression('sad', mood === 'upset' || mood === 'exhausted' ? 0.7 : 0, Math.min(1, dt * 8));
  }

  private setExpression(name: string, target: number, lerp: number): void {
    const manager = this.vrm.expressionManager;
    if (!manager?.getExpression(name)) return;
    const next = manager.getValue(name) ?? 0;
    manager.setValue(name, next + (target - next) * lerp);
  }

  dispose(): void {
    VRMUtils.deepDispose(this.vrm.scene);
  }
}
