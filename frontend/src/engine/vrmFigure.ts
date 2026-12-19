import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import {
  VRM,
  VRMExpression,
  VRMExpressionManager,
  VRMExpressionMorphTargetBind,
  VRMHumanoid,
  VRMLoaderPlugin,
  VRMSpringBoneCollider,
  VRMSpringBoneColliderShapeSphere,
  VRMSpringBoneJoint,
  VRMSpringBoneManager,
  VRMUtils,
  type VRMHumanBoneName,
  type VRMHumanBones,
  type VRMSpringBoneColliderGroup,
} from '@pixiv/three-vrm';
import type { PlayerPosture, ResidentActionPose, ResidentMoodCue } from '@aitown/shared';

const VRM_DIR = '/assets/models/vrm/';

/** 9 个 CC0（VRM 0.0）二次元模型，20 位街坊与沙盘路人全部复用这 9 个 */
export const VRM_MODELS = {
  darknessShibu: `${VRM_DIR}Darkness_Shibu.vrm`,
  hairSampleFemale: `${VRM_DIR}HairSample_Female.vrm`,
  hairSampleMale: `${VRM_DIR}HairSample_Male.vrm`,
  sakuradaFumiriya: `${VRM_DIR}Sakurada_Fumiriya.vrm`,
  sendagayaShibu: `${VRM_DIR}Sendagaya_Shibu.vrm`,
  sendagayaShino: `${VRM_DIR}Sendagaya_Shino.vrm`,
  victoriaRubin: `${VRM_DIR}Victoria_Rubin.vrm`,
  vita: `${VRM_DIR}Vita.vrm`,
  vivi: `${VRM_DIR}Vivi.vrm`,
} as const;

/** 街坊 → 模型：按性别与年龄气质分配，同一模型被多位街坊共用（几何与贴图共享） */
export const VRM_RESIDENT_MODELS: Record<string, string> = {
  res_zhang_niangniang: VRM_MODELS.sendagayaShibu,
  res_wang_laoban: VRM_MODELS.hairSampleMale,
  res_li_daifu: VRM_MODELS.hairSampleMale,
  res_zhou_pianjing: VRM_MODELS.hairSampleMale,
  res_lin_xiaoyu: VRM_MODELS.sendagayaShino,
  res_chen_hao: VRM_MODELS.hairSampleMale,
  res_zhao_jie: VRM_MODELS.hairSampleFemale,
  res_liu_daye: VRM_MODELS.hairSampleMale,
  res_sun_ting: VRM_MODELS.darknessShibu,
  res_wu_xiaobao: VRM_MODELS.sakuradaFumiriya,
  res_lele: VRM_MODELS.hairSampleMale,
  res_lu_fei: VRM_MODELS.sakuradaFumiriya,
  res_liao_laoban: VRM_MODELS.hairSampleMale,
  res_lao_tan: VRM_MODELS.hairSampleMale,
  res_zhao_xiaoman: VRM_MODELS.vivi,
  res_tang_tang: VRM_MODELS.hairSampleFemale,
  res_shen_wei: VRM_MODELS.vita,
  res_he_laoshi: VRM_MODELS.victoriaRubin,
  res_chen_erjie: VRM_MODELS.hairSampleFemale,
  res_wu_popo: VRM_MODELS.sendagayaShibu,
};

/** 沙盘路人的模型池：按性别轮流取，避免一条街上全是同一张脸 */
export const VRM_PASSERBY_MODELS = {
  male: [VRM_MODELS.hairSampleMale, VRM_MODELS.sakuradaFumiriya],
  female: [
    VRM_MODELS.sendagayaShino,
    VRM_MODELS.sendagayaShibu,
    VRM_MODELS.hairSampleFemale,
    VRM_MODELS.darknessShibu,
    VRM_MODELS.victoriaRubin,
    VRM_MODELS.vivi,
    VRM_MODELS.vita,
  ],
} as const;

/** 跑酷可选高精度 3D VRM 角色（共享缓存、单蒙皮网格、零额外网络等待） */
export const VRM_PARKOUR_RUNNERS = [
  { id: 'shino', label: '活力少女', url: VRM_MODELS.sendagayaShino },
  { id: 'male', label: '街头少年', url: VRM_MODELS.hairSampleMale },
  { id: 'dark', label: '暗夜酷客', url: VRM_MODELS.darknessShibu },
] as const;

export type VrmParkourRunnerId = (typeof VRM_PARKOUR_RUNNERS)[number]['id'];

export type VrmKartDriverId = VrmParkourRunnerId;

/** 街角篮球可选高精度 3D VRM 角色（共享缓存、零新增包体） */
export const VRM_STREETBALL_PLAYERS = [
  { id: 'male', label: '街头少年', url: VRM_MODELS.hairSampleMale },
  { id: 'shino', label: '活力少女', url: VRM_MODELS.sendagayaShino },
  { id: 'dark', label: '暗夜酷客', url: VRM_MODELS.darknessShibu },
  { id: 'fumiriya', label: '清雅学姐', url: VRM_MODELS.sakuradaFumiriya },
] as const;

export type VrmStreetballPlayerId = (typeof VRM_STREETBALL_PLAYERS)[number]['id'];

export interface VrmBasketballPose {
  mode: 'dribble' | 'ready' | 'charge' | 'jump' | 'followThrough' | 'celebrate' | 'jog' | 'watch';
  elapsed: number;
  charge?: number;
  jumpT?: number;
  celebrateT?: number;
  cheer?: number;
}

export interface VrmKartPose {
  steer: number; // [-1, 1] 左负右正
  driftDir: -1 | 0 | 1;
  boosting: boolean;
  celebrate: boolean;
}

export interface VrmParkourPose {
  mode: 'idle' | 'run' | 'jump' | 'fall' | 'flip' | 'slide' | 'surf' | 'stumble';
  speedRatio: number;
  bankRad: number;
  flipProgress: number;
  squashY: number;
  yawRad: number;
}

interface VrmPoseState {
  moving: boolean;
  sprinting: boolean;
  seated: boolean;
  actionPose: ResidentActionPose;
  moodCue: ResidentMoodCue;
  vehicle: 'delivery_scooter' | null;
  posture?: PlayerPosture;
  /** 篮球起跳投篮时双臂上举 */
  armsUp?: boolean;
}

/** full：弹簧骨（头发裙摆）+ 表情；lite：只驱动骨骼，远处用 */
type VrmDetail = 'full' | 'lite';

interface VrmAsset {
  /** 模板实例：只用来克隆，不进场景 */
  template: VRM;
  /** 模板原始身高与脚底偏移（缩放前） */
  nativeHeight: number;
  minY: number;
}

const assetCache = new Map<string, Promise<VrmAsset>>();

/** 同一模型只下载解析一次，之后的实例都从模板克隆（几何、材质、贴图全部共享） */
function loadVrmAsset(url: string): Promise<VrmAsset> {
  const cached = assetCache.get(url);
  if (cached) return cached;
  const task = (async (): Promise<VrmAsset> => {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) throw new Error(`不是 VRM：${url}`);
    VRMUtils.rotateVRM0(vrm);
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineMorphs(vrm);
    VRMUtils.combineSkeletons(gltf.scene);
    vrm.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(vrm.scene);
    return { template: vrm, nativeHeight: box.max.y - box.min.y, minY: box.min.y };
  })();
  assetCache.set(url, task);
  task.catch(() => assetCache.delete(url));
  return task;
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

/** 远处降级时顶替描边材质的空材质（visible=false，three 会跳过该材质组） */
const HIDDEN_MATERIAL = new THREE.MeshBasicMaterial({ visible: false });

/**
 * VRM 二次元人物：模型自带 MToon 材质、表情与骨骼，步态 / 坐姿 / 看手机全部驱动归一化骨骼。
 * 归一化骨骼在 T-pose 下与世界轴对齐，但 VRM0 场景整体绕 Y 转了 180°，
 * 所以绕 X / Z 的旋转方向要按 `axisSign` 翻转，绕 Y 的不变。
 * 下面所有角度都按「人物面朝 +Z」的世界语义书写：绕 X 负值 = 肢体前摆 / 正值 = 头低头。
 */
export class VrmFigure {
  readonly root = new THREE.Group();
  /** 独立姿态容器（永远以单位旋转起步，绝不篡改 VRM0 原始 scene.rotation） */
  private readonly poseGroup = new THREE.Group();
  /** 实际身高（米），缩放到目标身高后 */
  readonly heightM: number;

  private readonly vrm: VRM;
  private readonly humanoid: VRMHumanoid;
  private readonly expressionManager: VRMExpressionManager | undefined;
  private readonly bones = new Map<VRMHumanBoneName, THREE.Object3D>();
  private readonly rawBones = new Map<VRMHumanBoneName, THREE.Object3D>();
  private readonly axisSign: number;
  private readonly baseY: number;
  private readonly hipY: number;
  private detail: VrmDetail = 'full';
  private walkPhase = 0;
  private idlePhase = 0;
  private blinkT = 2;
  private blinkHold = 0;
  private dropY = 0;

  static async load(url: string, targetHeightM: number): Promise<VrmFigure> {
    return new VrmFigure(await loadVrmAsset(url), targetHeightM);
  }

  private constructor(asset: VrmAsset, targetHeightM: number) {
    const tpl = asset.template;
    const scene = cloneSkinned(tpl.scene) as THREE.Group;

    // 模板节点 → 实例节点（SkeletonUtils.clone 保持树结构，逐层配对即可）
    const cloned = new Map<THREE.Object3D, THREE.Object3D>();
    const source = new Map<THREE.Object3D, THREE.Object3D>();
    const pair = (a: THREE.Object3D, b: THREE.Object3D): void => {
      cloned.set(a, b);
      source.set(b, a);
      // 弹簧骨中心节点挂着 Matrix4InverseCache 实例，JSON 克隆后变成空壳，必须清掉让它重建
      delete b.userData.inverseCacheProxy;
      for (let i = 0; i < a.children.length; i++) pair(a.children[i], b.children[i]);
    };
    pair(tpl.scene, scene);

    // 克隆出来的归一化骨骼根节点和表情节点都是空壳，丢掉后按实例重建
    for (const expr of tpl.expressionManager?.expressions ?? []) {
      cloned.get(expr)?.parent?.remove(cloned.get(expr)!);
    }
    const staleRig = cloned.get(tpl.humanoid.normalizedHumanBonesRoot);
    staleRig?.parent?.remove(staleRig);

    // 同一份骨架只保留一个实例，否则每个网格各更新一次骨骼贴图
    const skeletonOf = new Map<THREE.Skeleton, THREE.Skeleton>();
    scene.traverse((obj) => {
      const mesh = obj as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const srcSkeleton = (source.get(mesh) as THREE.SkinnedMesh | undefined)?.skeleton;
      if (!srcSkeleton) return;
      const shared = skeletonOf.get(srcSkeleton);
      if (shared) mesh.bind(shared, mesh.bindMatrix);
      else skeletonOf.set(srcSkeleton, mesh.skeleton);
    });

    scene.updateMatrixWorld(true);
    const humanBones = {} as VRMHumanBones;
    for (const [name, bone] of Object.entries(tpl.humanoid.humanBones)) {
      const node = cloned.get(bone.node);
      if (node) humanBones[name as VRMHumanBoneName] = { node };
    }
    const humanoid = new VRMHumanoid(humanBones);
    scene.add(humanoid.normalizedHumanBonesRoot);

    let expressionManager: VRMExpressionManager | undefined;
    if (tpl.expressionManager) {
      expressionManager = new VRMExpressionManager();
      for (const srcExpr of tpl.expressionManager.expressions) {
        const expr = new VRMExpression(srcExpr.expressionName);
        expr.isBinary = srcExpr.isBinary;
        expr.overrideBlink = srcExpr.overrideBlink;
        expr.overrideLookAt = srcExpr.overrideLookAt;
        expr.overrideMouth = srcExpr.overrideMouth;
        for (const bind of srcExpr.binds) {
          if (bind instanceof VRMExpressionMorphTargetBind) {
            const primitives = bind.primitives
              .map((prim) => cloned.get(prim))
              .filter((prim): prim is THREE.Mesh => !!prim);
            if (primitives.length === bind.primitives.length) {
              expr.addBind(
                new VRMExpressionMorphTargetBind({ primitives, index: bind.index, weight: bind.weight }),
              );
            }
          } else {
            // 材质类绑定直接复用：材质在所有实例间共享
            expr.addBind(bind);
          }
        }
        expressionManager.registerExpression(expr);
      }
      expressionManager.blinkExpressionNames = [...tpl.expressionManager.blinkExpressionNames];
      expressionManager.lookAtExpressionNames = [...tpl.expressionManager.lookAtExpressionNames];
      expressionManager.mouthExpressionNames = [...tpl.expressionManager.mouthExpressionNames];
    }

    const k = targetHeightM / asset.nativeHeight;
    scene.scale.setScalar(k);
    scene.position.y = -asset.minY * k;
    scene.updateMatrixWorld(true);
    this.heightM = asset.nativeHeight * k;

    let springBoneManager: VRMSpringBoneManager | undefined;
    if (tpl.springBoneManager) {
      const manager = new VRMSpringBoneManager();
      // 碰撞体是 Object3D 子节点，克隆后丢了 shape，按模板重建并挂回克隆出来的骨骼
      const colliders = new Map<VRMSpringBoneCollider, VRMSpringBoneCollider>();
      const cloneCollider = (src: VRMSpringBoneCollider): VRMSpringBoneCollider | undefined => {
        const hit = colliders.get(src);
        if (hit) return hit;
        cloned.get(src)?.parent?.remove(cloned.get(src)!);
        const parent = src.parent ? cloned.get(src.parent) : undefined;
        const shape = src.shape as VRMSpringBoneColliderShapeSphere;
        if (!parent || !shape) return undefined;
        const next = new VRMSpringBoneCollider(
          new VRMSpringBoneColliderShapeSphere({
            radius: shape.radius,
            offset: shape.offset?.clone(),
            inside: shape.inside,
          }),
        );
        next.position.copy(src.position);
        next.quaternion.copy(src.quaternion);
        next.scale.copy(src.scale);
        parent.add(next);
        colliders.set(src, next);
        return next;
      };
      const groups = new Map<VRMSpringBoneColliderGroup, VRMSpringBoneColliderGroup>();
      for (const joint of tpl.springBoneManager.joints) {
        const bone = cloned.get(joint.bone);
        if (!bone) continue;
        const child = joint.child ? (cloned.get(joint.child) ?? null) : null;
        const colliderGroups = joint.colliderGroups.map((group) => {
          let next = groups.get(group);
          if (!next) {
            next = {
              name: group.name,
              colliders: group.colliders
                .map(cloneCollider)
                .filter((col): col is VRMSpringBoneCollider => !!col),
            };
            groups.set(group, next);
          }
          return next;
        });
        const nextJoint = new VRMSpringBoneJoint(bone, child, { ...joint.settings }, colliderGroups);
        if (joint.center) nextJoint.center = cloned.get(joint.center) ?? null;
        manager.addJoint(nextJoint);
      }
      manager.setInitState();
      springBoneManager = manager;
    }

    this.vrm = new VRM({
      scene,
      meta: tpl.meta,
      humanoid,
      expressionManager,
      springBoneManager,
      materials: tpl.materials,
    });
    this.humanoid = humanoid;
    this.expressionManager = expressionManager;
    this.axisSign = Math.abs(scene.rotation.y) > 1 ? -1 : 1;

    scene.traverse((obj) => {
      const mesh = obj as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      // 动态角色不写入阴影贴图（否则贴图必须高频重渲染），与程序化人物一致
      mesh.castShadow = false;
      // MToon 的薄壳（头发、裙摆）接收阴影会出条纹
      mesh.receiveShadow = false;
      // 视锥外整只跳过（骨骼贴图也不用更新）；包围球按静止姿态算，抬臂/坐下/弹簧骨会超出，所以放大一圈
      mesh.computeBoundingSphere();
      if (mesh.boundingSphere) mesh.boundingSphere.radius *= 1.7;
      mesh.frustumCulled = true;
      // MToon 给带描边的网格挂了 [表面, 描边] 两个材质组，降级时要用
      if (Array.isArray(mesh.material)) mesh.userData.fullMaterial = mesh.material;
    });

    for (const name of DRIVEN_BONES) {
      const node = humanoid.getNormalizedBoneNode(name);
      if (node) this.bones.set(name, node);
    }
    for (const name of ['hips', 'head', 'rightHand'] as VRMHumanBoneName[]) {
      const node = humanoid.getRawBoneNode(name);
      if (node) this.rawBones.set(name, node);
    }
    this.baseY = scene.position.y;
    this.hipY =
      this.rawBones.get('hips')?.getWorldPosition(new THREE.Vector3()).y ?? this.heightM * 0.53;

    this.poseGroup.add(scene);
    this.root.add(this.poseGroup);
  }

  /** 取原始骨骼在 figure 根节点坐标系下的位置（头盔、手机跟随用） */
  bonePosition(name: VRMHumanBoneName, out: THREE.Vector3): THREE.Vector3 {
    const node = this.rawBones.get(name);
    if (!node) return out.set(0, this.heightM, 0);
    node.getWorldPosition(out);
    return this.root.worldToLocal(out);
  }

  /** 远处降级：关掉弹簧骨、表情与描边，只保留骨骼姿态 */
  setDetail(detail: VrmDetail): void {
    if (detail === this.detail) return;
    if (detail === 'full') this.vrm.springBoneManager?.reset();
    this.detail = detail;
    this.vrm.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const full = mesh.userData.fullMaterial as THREE.Material[] | undefined;
      if (!full) return;
      // 描边是同一网格上的第二个材质组，远处换成不可见材质就少一半 draw call
      mesh.material = detail === 'full' ? full : [full[0], HIDDEN_MATERIAL];
    });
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
    let bodyPitchX = 0;
    const posture = state.posture ?? 'stand';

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
    } else if (posture === 'slide') {
      drop = 0.56;
      bodyPitchX = -0.82;
      ease('spine', 'x', -0.25);
      ease('head', 'x', 0.65);
      ease('leftUpperLeg', 'x', -1.25);
      ease('leftLowerLeg', 'x', 0.14);
      ease('rightUpperLeg', 'x', -0.32);
      ease('rightLowerLeg', 'x', 1.55);
      ease('leftUpperArm', 'z', -0.85);
      ease('rightUpperArm', 'z', 0.85);
      ease('leftUpperArm', 'x', 0.55);
      ease('rightUpperArm', 'x', -0.78);
      ease('leftLowerArm', 'y', -0.45);
      ease('rightLowerArm', 'y', 0.65);
    } else if (posture === 'jump' || posture === 'fall') {
      const rising = posture === 'jump';
      drop = rising ? -0.05 : 0.02;
      ease('spine', 'x', rising ? 0.18 : 0.24);
      ease('head', 'x', rising ? -0.12 : 0.12);
      ease('leftUpperLeg', 'x', rising ? -1.08 : -0.48);
      ease('leftLowerLeg', 'x', rising ? 1.32 : 0.62);
      ease('rightUpperLeg', 'x', rising ? 0.45 : 0.24);
      ease('rightLowerLeg', 'x', rising ? 0.42 : 0.72);
      ease('leftUpperArm', 'z', rising ? -0.72 : -0.58);
      ease('rightUpperArm', 'z', rising ? 0.72 : 0.58);
      ease('leftUpperArm', 'x', rising ? -1.45 : -0.95);
      ease('rightUpperArm', 'x', rising ? -1.15 : -0.82);
      ease('leftLowerArm', 'y', -0.75);
      ease('rightLowerArm', 'y', 0.75);
    } else if (posture === 'crouch') {
      drop = 0.42;
      ease('spine', 'x', 0.28);
      ease('head', 'x', -0.14);
      if (state.moving) {
        this.walkPhase += dt * 6.4;
        const s = Math.sin(this.walkPhase);
        const c = Math.cos(this.walkPhase);
        snap('leftUpperLeg', 'x', -0.78 + s * 0.34);
        snap('rightUpperLeg', 'x', -0.78 - s * 0.34);
        snap('leftLowerLeg', 'x', 1.25 + Math.max(0, -c) * 0.25);
        snap('rightLowerLeg', 'x', 1.25 + Math.max(0, c) * 0.25);
        snap('leftUpperArm', 'x', -0.25 - s * 0.28);
        snap('rightUpperArm', 'x', -0.25 + s * 0.28);
      } else {
        ease('leftUpperLeg', 'x', -0.85);
        ease('rightUpperLeg', 'x', -0.75);
        ease('leftLowerLeg', 'x', 1.32);
        ease('rightLowerLeg', 'x', 1.28);
        ease('leftUpperArm', 'x', -0.22);
        ease('rightUpperArm', 'x', -0.22);
      }
      ease('leftLowerArm', 'y', -0.55);
      ease('rightLowerArm', 'y', 0.55);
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

    if (state.armsUp) {
      ease('leftUpperArm', 'x', -2.2);
      ease('rightUpperArm', 'x', -2.5);
    }

    this.dropY += (drop - this.dropY) * lerp;
    const pivotY = 0.84;
    if (Math.abs(bodyPitchX) > 0.001) {
      this.poseGroup.rotation.x += (bodyPitchX - this.poseGroup.rotation.x) * Math.min(1, dt * 18);
      this.poseGroup.position.y = pivotY * (1 - Math.cos(this.poseGroup.rotation.x));
      this.poseGroup.position.z = -pivotY * Math.sin(this.poseGroup.rotation.x);
    } else {
      this.poseGroup.rotation.x += (0 - this.poseGroup.rotation.x) * lerp;
      this.poseGroup.position.y += (0 - this.poseGroup.position.y) * lerp;
      this.poseGroup.position.z += (0 - this.poseGroup.position.z) * lerp;
    }
    this.vrm.scene.position.y = this.baseY - this.dropY;

    if (this.detail === 'full') {
      this.updateFace(dt, mood);
      this.vrm.update(dt);
    } else {
      this.humanoid.update();
      this.expressionManager?.update();
    }
  }

  /** 高精度 VRM 跑酷骨骼驱动：冲刺步频、屈膝跃起、360° 前空翻、低姿滑铲、滑板冲浪与弹性形变 */
  updateParkour(dt: number, pose: VrmParkourPose): void {
    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 18);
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

    // Root orientation, banking lean, volume-preserving squash & stretch
    this.root.rotation.y = pose.yawRad;
    this.root.rotation.z = -pose.bankRad;
    const sy = Math.max(0.76, Math.min(1.22, pose.squashY));
    const sxz = 1 / Math.sqrt(sy);
    this.root.scale.set(sxz, sy, sxz);

    let drop = 0;
    let bodyPitchX = 0;

    if (pose.mode === 'slide') {
      drop = 0.56;
      bodyPitchX = -0.82;
      ease('spine', 'x', -0.25);
      ease('head', 'x', 0.65);
      ease('leftUpperLeg', 'x', -1.25);
      ease('leftLowerLeg', 'x', 0.14);
      ease('rightUpperLeg', 'x', -0.32);
      ease('rightLowerLeg', 'x', 1.55);
      ease('leftUpperArm', 'z', -0.85);
      ease('rightUpperArm', 'z', 0.85);
      ease('leftUpperArm', 'x', 0.55);
      ease('rightUpperArm', 'x', -0.78);
      ease('leftLowerArm', 'y', -0.45);
      ease('rightLowerArm', 'y', 0.65);
    } else if (pose.mode === 'flip') {
      drop = -0.08;
      bodyPitchX = pose.flipProgress * Math.PI * 2;
      ease('spine', 'x', 0.42);
      ease('head', 'x', 0.35);
      ease('leftUpperLeg', 'x', -1.42);
      ease('rightUpperLeg', 'x', -1.22);
      ease('leftLowerLeg', 'x', 1.65);
      ease('rightLowerLeg', 'x', 1.55);
      ease('leftUpperArm', 'z', -1.1);
      ease('rightUpperArm', 'z', 1.1);
      ease('leftUpperArm', 'x', -1.15);
      ease('rightUpperArm', 'x', -1.15);
      ease('leftLowerArm', 'y', -1.2);
      ease('rightLowerArm', 'y', 1.2);
    } else if (pose.mode === 'jump' || pose.mode === 'fall') {
      const rising = pose.mode === 'jump';
      drop = rising ? -0.05 : 0.02;
      ease('spine', 'x', rising ? 0.18 : 0.24);
      ease('head', 'x', rising ? -0.12 : 0.12);
      ease('leftUpperLeg', 'x', rising ? -1.08 : -0.48);
      ease('leftLowerLeg', 'x', rising ? 1.32 : 0.62);
      ease('rightUpperLeg', 'x', rising ? 0.45 : 0.24);
      ease('rightLowerLeg', 'x', rising ? 0.42 : 0.72);
      ease('leftUpperArm', 'z', rising ? -0.72 : -0.58);
      ease('rightUpperArm', 'z', rising ? 0.72 : 0.58);
      ease('leftUpperArm', 'x', rising ? -1.45 : -0.95);
      ease('rightUpperArm', 'x', rising ? -1.15 : -0.82);
      ease('leftLowerArm', 'y', -0.75);
      ease('rightLowerArm', 'y', 0.75);
    } else if (pose.mode === 'surf') {
      drop = 0.08 - Math.sin(this.idlePhase * 9) * 0.02;
      ease('spine', 'x', 0.14);
      ease('head', 'x', -0.06);
      ease('leftUpperLeg', 'x', -0.38);
      ease('rightUpperLeg', 'x', 0.35);
      ease('leftLowerLeg', 'x', 0.48);
      ease('rightLowerLeg', 'x', 0.48);
      ease('leftUpperArm', 'z', -0.52);
      ease('rightUpperArm', 'z', 0.52);
      ease('leftUpperArm', 'x', -0.25);
      ease('rightUpperArm', 'x', 0.25);
      ease('leftLowerArm', 'y', -0.45);
      ease('rightLowerArm', 'y', 0.45);
    } else if (pose.mode === 'stumble') {
      drop = 0.08;
      ease('spine', 'x', -0.22);
      ease('head', 'x', -0.14);
      ease('leftUpperArm', 'z', -0.6);
      ease('rightUpperArm', 'z', 0.6);
      ease('leftUpperArm', 'x', -0.95);
      ease('rightUpperArm', 'x', -0.95);
    } else if (pose.mode === 'run') {
      const freq = 11.4 + pose.speedRatio * 4.2;
      const stride = 0.88;
      const armSwing = 0.92;
      this.walkPhase += dt * freq;
      const s = Math.sin(this.walkPhase);
      const c = Math.cos(this.walkPhase);
      snap('leftUpperLeg', 'x', s * stride);
      snap('rightUpperLeg', 'x', -s * stride);
      snap('leftLowerLeg', 'x', Math.max(0, -c) * 1.05);
      snap('rightLowerLeg', 'x', Math.max(0, c) * 1.05);
      snap('leftUpperArm', 'x', -s * armSwing);
      snap('rightUpperArm', 'x', s * armSwing);
      ease('leftUpperArm', 'z', -1.24);
      ease('rightUpperArm', 'z', 1.24);
      ease('leftLowerArm', 'y', -(1.0 + Math.max(0, -s) * 0.38));
      ease('rightLowerArm', 'y', 1.0 + Math.max(0, s) * 0.38);
      ease('spine', 'x', 0.2 + pose.speedRatio * 0.05);
      ease('head', 'x', -0.14);
      drop = -Math.abs(c) * 0.068;
    } else {
      // Athletic ready stance at starting line
      drop = 0.07 - Math.sin(this.idlePhase * 3.0) * 0.015;
      ease('spine', 'x', 0.14);
      ease('head', 'x', -0.1);
      ease('leftUpperLeg', 'x', -0.32);
      ease('rightUpperLeg', 'x', 0.28);
      ease('leftLowerLeg', 'x', 0.42);
      ease('rightLowerLeg', 'x', 0.38);
      ease('leftUpperArm', 'z', -1.22);
      ease('rightUpperArm', 'z', 1.22);
      ease('leftUpperArm', 'x', -0.52);
      ease('rightUpperArm', 'x', 0.42);
      ease('leftLowerArm', 'y', -0.95);
      ease('rightLowerArm', 'y', 0.9);
    }

    this.dropY += (drop - this.dropY) * lerp;
    // Rotate the clean identity poseGroup around waist center — NEVER touch vrm.scene.rotation!
    const pivotY = 0.84;
    if (Math.abs(bodyPitchX) > 0.001) {
      this.poseGroup.rotation.x = bodyPitchX;
      this.poseGroup.position.y = -this.dropY + pivotY * (1 - Math.cos(bodyPitchX));
      this.poseGroup.position.z = -pivotY * Math.sin(bodyPitchX);
    } else {
      this.poseGroup.rotation.x += (0 - this.poseGroup.rotation.x) * lerp;
      this.poseGroup.position.y = -this.dropY;
      this.poseGroup.position.z += (0 - this.poseGroup.position.z) * lerp;
    }

    this.updateFace(dt, pose.mode === 'stumble' ? 'upset' : 'happy');
    this.vrm.update(dt);
  }

  /** VRM 卡丁车坐姿驾驶：严禁触碰 vrm.scene.rotation，所有压弯/落座偏移作用于 poseGroup 与归一化骨骼 */
  updateKart(dt: number, pose: VrmKartPose): void {
    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 16);
    const target = (axis: 'x' | 'y' | 'z', value: number) => (axis === 'y' ? value : value * this.axisSign);
    const ease = (name: VRMHumanBoneName, axis: 'x' | 'y' | 'z', value: number) => {
      const node = this.bones.get(name);
      if (!node) return;
      const v = target(axis, value);
      node.rotation[axis] += (v - node.rotation[axis]) * lerp;
    };

    const steer = Math.max(-1, Math.min(1, pose.steer));
    const leanInput = pose.driftDir !== 0 ? pose.driftDir * 0.85 + steer * 0.25 : steer * 0.7;

    // 坐姿双腿：大腿前抬、小腿微屈踩踏板
    ease('leftUpperLeg', 'x', -1.35);
    ease('rightUpperLeg', 'x', -1.35);
    ease('leftLowerLeg', 'x', 0.72);
    ease('rightLowerLeg', 'x', 0.72);

    // 躯干与头部：过弯向弯心压弯、加速前倾贴低风阻、头部微偏看弯道
    ease('spine', 'x', pose.boosting ? 0.24 : 0.12);
    ease('spine', 'z', leanInput * 0.16);
    ease('head', 'x', pose.boosting ? -0.14 : -0.05);
    ease('head', 'y', -leanInput * 0.28);

    // 双臂：双手握方向盘，冲线夺冠高举右臂欢呼
    ease('leftUpperArm', 'z', -1.16);
    ease('leftUpperArm', 'x', -1.08 + steer * 0.14);
    ease('leftLowerArm', 'y', -0.42);
    if (pose.celebrate) {
      ease('rightUpperArm', 'z', 0.45 + Math.sin(this.idlePhase * 12) * 0.2);
      ease('rightUpperArm', 'x', -2.45);
      ease('rightLowerArm', 'y', 0.18);
    } else {
      ease('rightUpperArm', 'z', 1.16);
      ease('rightUpperArm', 'x', -1.08 - steer * 0.14);
      ease('rightLowerArm', 'y', 0.42);
    }

    // 落座到桶椅座面（poseGroup.position.y 抵消站立髋部高度，脚落在鼻锥踏板区）
    this.vrm.scene.position.y = this.baseY;
    this.poseGroup.position.set(0, -(this.hipY - 0.12), 0);
    // 朝 +Z 时绕 Z 正转朝右侧(-X)压弯
    const targetRoll = leanInput * 0.14;
    const targetPitch = pose.boosting ? 0.08 : 0;
    this.poseGroup.rotation.z += (targetRoll - this.poseGroup.rotation.z) * lerp;
    this.poseGroup.rotation.x += (targetPitch - this.poseGroup.rotation.x) * lerp;
    this.poseGroup.rotation.y = 0;

    this.updateFace(dt, pose.celebrate || pose.boosting ? 'happy' : null);
    this.vrm.update(dt);
  }

  /** VRM 街角篮球写实骨骼驱动：运球、屈膝蓄力、起跳出手、压腕目送、换点慢跑与进球庆祝 */
  updateBasketball(dt: number, pose: VrmBasketballPose): void {
    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 16);
    const target = (axis: 'x' | 'y' | 'z', value: number) => (axis === 'y' ? value : value * this.axisSign);
    const ease = (name: VRMHumanBoneName, axis: 'x' | 'y' | 'z', value: number) => {
      const node = this.bones.get(name);
      if (!node) return;
      const v = target(axis, value);
      node.rotation[axis] += (v - node.rotation[axis]) * lerp;
    };

    let drop = 0;
    let jumpLift = 0;
    let mood: ResidentMoodCue = null;

    if (pose.mode === 'jog') {
      this.walkPhase += dt * 11.2;
      const s = Math.sin(this.walkPhase);
      const c = Math.cos(this.walkPhase);
      ease('leftUpperLeg', 'x', s * 0.62);
      ease('rightUpperLeg', 'x', -s * 0.62);
      ease('leftLowerLeg', 'x', Math.max(0, -c) * 0.78);
      ease('rightLowerLeg', 'x', Math.max(0, c) * 0.78);
      ease('leftUpperArm', 'z', -1.24);
      ease('rightUpperArm', 'z', 1.24);
      ease('leftUpperArm', 'x', -s * 0.62);
      ease('rightUpperArm', 'x', s * 0.62);
      ease('leftLowerArm', 'y', -0.95);
      ease('rightLowerArm', 'y', 0.95);
      ease('spine', 'x', 0.14);
      ease('head', 'x', -0.06);
      drop = -Math.abs(c) * 0.04;
    } else if (pose.mode === 'watch') {
      const cheer = pose.cheer ?? 0;
      const bob = Math.sin(pose.elapsed * 2.8) * 0.012;
      ease('leftUpperLeg', 'x', -0.1);
      ease('rightUpperLeg', 'x', 0.08);
      ease('leftLowerLeg', 'x', 0.16);
      ease('rightLowerLeg', 'x', 0.14);
      ease('spine', 'x', 0.04);
      ease('head', 'x', -0.12);
      if (cheer > 0.1) {
        mood = 'happy';
        const wave = Math.sin(pose.elapsed * 14) * 0.25;
        ease('leftUpperArm', 'z', -0.55);
        ease('rightUpperArm', 'z', 0.55);
        ease('leftUpperArm', 'x', -2.35 + wave);
        ease('rightUpperArm', 'x', -2.35 - wave);
        ease('leftLowerArm', 'y', -0.22);
        ease('rightLowerArm', 'y', 0.22);
        jumpLift = Math.abs(Math.sin(pose.elapsed * 9)) * 0.14 * cheer;
      } else {
        ease('leftUpperArm', 'z', -1.28);
        ease('rightUpperArm', 'z', 1.28);
        ease('leftUpperArm', 'x', -0.08);
        ease('rightUpperArm', 'x', -0.08);
        ease('leftLowerArm', 'y', -0.28);
        ease('rightLowerArm', 'y', 0.28);
      }
      drop = bob;
    } else if (pose.mode === 'dribble') {
      const bounce = Math.abs(Math.sin(pose.elapsed * 5.2));
      const crouch = 0.24 + (1 - bounce) * 0.1;
      drop = 0.08 + (1 - bounce) * 0.04;
      ease('spine', 'x', 0.22);
      ease('head', 'x', -0.16);
      ease('leftUpperLeg', 'x', -crouch - 0.12);
      ease('rightUpperLeg', 'x', -crouch + 0.14);
      ease('leftLowerLeg', 'x', crouch * 1.45);
      ease('rightLowerLeg', 'x', crouch * 1.35);
      ease('rightUpperArm', 'z', 1.05);
      ease('rightUpperArm', 'x', -0.62 - bounce * 0.35);
      ease('rightLowerArm', 'y', 0.65 + bounce * 0.35);
      ease('leftUpperArm', 'z', -1.14);
      ease('leftUpperArm', 'x', -0.45);
      ease('leftLowerArm', 'y', -0.62);
    } else if (pose.mode === 'charge') {
      const ch = Math.max(0, Math.min(1, pose.charge ?? 0));
      drop = 0.06 + ch * 0.14;
      ease('spine', 'x', 0.18 + ch * 0.1);
      ease('head', 'x', -0.22 - ch * 0.08);
      ease('leftUpperLeg', 'x', -0.26 - ch * 0.34);
      ease('rightUpperLeg', 'x', -0.18 - ch * 0.32);
      ease('leftLowerLeg', 'x', 0.42 + ch * 0.52);
      ease('rightLowerLeg', 'x', 0.36 + ch * 0.48);
      // Lift shooting pocket cleanly up toward forehead as charge builds
      ease('rightUpperArm', 'z', 1.02 - ch * 0.24);
      ease('rightUpperArm', 'x', -1.28 - ch * 0.72);
      ease('rightLowerArm', 'y', 1.05 - ch * 0.15);
      ease('leftUpperArm', 'z', -1.04 + ch * 0.2);
      ease('leftUpperArm', 'x', -1.2 - ch * 0.64);
      ease('leftLowerArm', 'y', -1.02 + ch * 0.12);
    } else if (pose.mode === 'jump') {
      const jt = Math.max(0, Math.min(1, pose.jumpT ?? 0));
      jumpLift = Math.sin(jt * Math.PI) * 0.44;
      ease('spine', 'x', -0.06);
      ease('head', 'x', -0.28);
      ease('leftUpperLeg', 'x', 0.12);
      ease('rightUpperLeg', 'x', 0.16);
      ease('leftLowerLeg', 'x', 0.22);
      ease('rightLowerLeg', 'x', 0.18);
      // Full high jump-shot extension
      ease('rightUpperArm', 'z', 0.56);
      ease('rightUpperArm', 'x', -2.52);
      ease('rightLowerArm', 'y', 0.18);
      ease('leftUpperArm', 'z', -0.78);
      ease('leftUpperArm', 'x', -1.92);
      ease('leftLowerArm', 'y', -0.58);
    } else if (pose.mode === 'followThrough') {
      // Landed cleanly while holding shooting arm high watching the arc
      drop = 0.03;
      ease('spine', 'x', 0.04);
      ease('head', 'x', -0.26);
      ease('leftUpperLeg', 'x', -0.14);
      ease('rightUpperLeg', 'x', 0.08);
      ease('leftLowerLeg', 'x', 0.24);
      ease('rightLowerLeg', 'x', 0.18);
      ease('rightUpperArm', 'z', 0.64);
      ease('rightUpperArm', 'x', -2.38);
      ease('rightLowerArm', 'y', 0.22);
      ease('leftUpperArm', 'z', -1.02);
      ease('leftUpperArm', 'x', -1.12);
      ease('leftLowerArm', 'y', -0.56);
    } else if (pose.mode === 'celebrate') {
      const ct = Math.max(0, Math.min(1, pose.celebrateT ?? 0));
      mood = 'happy';
      jumpLift = Math.abs(Math.sin(ct * Math.PI * 2.5)) * 0.22;
      ease('spine', 'x', -0.08);
      ease('head', 'x', -0.14);
      ease('leftUpperLeg', 'x', -0.14);
      ease('rightUpperLeg', 'x', 0.14);
      ease('leftLowerLeg', 'x', 0.22);
      ease('rightLowerLeg', 'x', 0.22);
      ease('rightUpperArm', 'z', 0.42);
      ease('rightUpperArm', 'x', -2.45 + Math.sin(pose.elapsed * 16) * 0.22);
      ease('rightLowerArm', 'y', 0.3);
      ease('leftUpperArm', 'z', -0.42);
      ease('leftUpperArm', 'x', -2.25 - Math.sin(pose.elapsed * 16) * 0.22);
      ease('leftLowerArm', 'y', -0.3);
    } else {
      // 'ready' — athletic triple-threat shooting pocket holding basketball in front of chest
      const sway = Math.sin(pose.elapsed * 2.4) * 0.015;
      drop = 0.05 + sway;
      ease('spine', 'x', 0.14);
      ease('head', 'x', -0.2);
      ease('leftUpperLeg', 'x', -0.22);
      ease('rightUpperLeg', 'x', -0.12);
      ease('leftLowerLeg', 'x', 0.34);
      ease('rightLowerLeg', 'x', 0.26);
      ease('rightUpperArm', 'z', 1.06);
      ease('rightUpperArm', 'x', -1.24);
      ease('rightLowerArm', 'y', 1.04);
      ease('leftUpperArm', 'z', -1.06);
      ease('leftUpperArm', 'x', -1.16);
      ease('leftLowerArm', 'y', -1.04);
    }

    this.dropY += (drop - this.dropY) * lerp;
    this.vrm.scene.position.y = this.baseY;
    this.poseGroup.position.set(0, -this.dropY + jumpLift, 0);
    this.poseGroup.rotation.set(0, 0, 0);
    this.root.scale.set(1, 1, 1);

    this.updateFace(dt, mood);
    this.vrm.update(dt);
  }

  /** VRM 驻场歌手演出姿态：主唱 / 吉他伴奏 / 律动和声 + 真实口型开合（aa/ih/ou/oh） */
  updateLiveSinging(
    dt: number,
    elapsed: number,
    role: 'lead' | 'harmony' | 'guitar',
    phaseOffset: number,
    audioEnergy: number,
    isPlaying: boolean,
  ): void {
    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 10);
    const target = (axis: 'x' | 'y' | 'z', value: number) => (axis === 'y' ? value : value * this.axisSign);
    const ease = (name: VRMHumanBoneName, axis: 'x' | 'y' | 'z', value: number) => {
      const node = this.bones.get(name);
      if (!node) return;
      const v = target(axis, value);
      node.rotation[axis] += (v - node.rotation[axis]) * lerp;
    };

    const t = elapsed + phaseOffset;
    const beat = Math.sin(t * 2.6);
    const slow = Math.sin(t * 1.15);
    const swayZ = beat * (role === 'lead' ? 0.055 : 0.042);

    // 站姿稳重带微律动
    ease('leftUpperLeg', 'x', -0.05 + beat * 0.02);
    ease('rightUpperLeg', 'x', 0.06 - beat * 0.02);
    ease('leftLowerLeg', 'x', 0.08);
    ease('rightLowerLeg', 'x', 0.08);
    ease('spine', 'x', role === 'lead' ? 0.05 + Math.sin(t * 2.1) * 0.03 : 0.03);
    ease('spine', 'z', swayZ);
    ease('head', 'x', -0.04 + Math.sin(t * 3.1) * 0.04);
    ease('head', 'y', slow * 0.14);
    ease('head', 'z', -swayZ * 0.7);

    if (role === 'guitar') {
      // 双手抱吉他扫弦
      const strum = Math.sin(t * 8.4) * 0.22;
      ease('leftUpperArm', 'z', -0.95);
      ease('leftUpperArm', 'x', -0.78);
      ease('leftLowerArm', 'y', -0.82);
      ease('rightUpperArm', 'z', 1.05);
      ease('rightUpperArm', 'x', -0.68 + strum * 0.35);
      ease('rightLowerArm', 'y', 0.85 + strum);
    } else if (role === 'lead') {
      // 右手靠近立麦轻扶，左手随旋律优雅抬放
      const gesture = 0.5 + 0.5 * Math.sin(t * 1.45);
      ease('rightUpperArm', 'z', 1.05);
      ease('rightUpperArm', 'x', -0.92 + Math.sin(t * 2.6) * 0.05);
      ease('rightLowerArm', 'y', 0.92);
      ease('leftUpperArm', 'z', -1.16 + gesture * 0.32);
      ease('leftUpperArm', 'x', -0.22 - gesture * 0.52);
      ease('leftLowerArm', 'y', -0.42 - gesture * 0.38);
    } else {
      // 和声轻晃打拍子
      const clap = Math.max(0, Math.sin(t * 0.45) - 0.55) > 0;
      if (clap) {
        const beatClap = Math.abs(Math.sin(t * 5.2)) * 0.18;
        ease('leftUpperArm', 'z', -1.08);
        ease('rightUpperArm', 'z', 1.08);
        ease('leftUpperArm', 'x', -0.68);
        ease('rightUpperArm', 'x', -0.68);
        ease('leftLowerArm', 'y', -0.72 - beatClap);
        ease('rightLowerArm', 'y', 0.72 + beatClap);
      } else {
        ease('leftUpperArm', 'z', -1.26);
        ease('rightUpperArm', 'z', 1.26);
        ease('leftUpperArm', 'x', -0.14 + beat * 0.08);
        ease('rightUpperArm', 'x', -0.14 - beat * 0.08);
        ease('leftLowerArm', 'y', -0.35);
        ease('rightLowerArm', 'y', 0.35);
      }
    }

    this.vrm.scene.position.y = this.baseY;
    this.poseGroup.position.set(0, -Math.abs(beat) * 0.014, 0);
    this.poseGroup.rotation.set(0, 0, 0);

    // 真实口型开合（结合音频实时能量与呼吸节律，避免机械重复）
    this.updateFace(dt, 'happy');
    const mouthLerp = Math.min(1, dt * 16);
    const vocalActive = isPlaying && (role === 'lead' || (Math.sin(t * 0.7) > 0.35));
    const energy = vocalActive
      ? Math.min(1, Math.max(0.18, audioEnergy * 1.35 + 0.28 * Math.abs(Math.sin(t * 6.2))))
      : 0;
    const phraseGate = vocalActive ? (Math.sin(t * 1.1) > -0.65 ? 1 : 0.1) : 0;
    const amp = energy * phraseGate * (role === 'lead' ? 0.72 : 0.32);
    const vowelMix = 0.5 + 0.5 * Math.sin(t * 3.7);
    this.setExpression('aa', amp * (0.45 + 0.55 * vowelMix), mouthLerp);
    this.setExpression('ih', amp * (0.38 * (1 - vowelMix)), mouthLerp);
    this.setExpression('ou', amp * (0.32 * Math.max(0, Math.cos(t * 4.3))), mouthLerp);
    this.setExpression('oh', amp * (0.28 * Math.max(0, Math.sin(t * 2.9))), mouthLerp);
    this.vrm.update(dt);
  }

  /** VRM 围观听众驻足听歌姿态：轻晃点头 + 间歇轻拍打节奏 */
  updateAudienceListen(dt: number, elapsed: number, phaseOffset: number): void {
    this.idlePhase += dt;
    const lerp = Math.min(1, dt * 10);
    const target = (axis: 'x' | 'y' | 'z', value: number) => (axis === 'y' ? value : value * this.axisSign);
    const ease = (name: VRMHumanBoneName, axis: 'x' | 'y' | 'z', value: number) => {
      const node = this.bones.get(name);
      if (!node) return;
      const v = target(axis, value);
      node.rotation[axis] += (v - node.rotation[axis]) * lerp;
    };

    const t = elapsed + phaseOffset;
    const sway = Math.sin(t * 2.3);
    const nodding = Math.sin(t * 4.6) * 0.055;
    const clapping = Math.sin(t * 0.32) > 0.62;

    ease('leftUpperLeg', 'x', -0.04);
    ease('rightUpperLeg', 'x', 0.04);
    ease('leftLowerLeg', 'x', 0.06);
    ease('rightLowerLeg', 'x', 0.06);
    ease('spine', 'x', 0.03);
    ease('spine', 'z', sway * 0.038);
    ease('head', 'x', -0.08 + nodding);
    ease('head', 'y', Math.sin(t * 0.85) * 0.09);

    if (clapping) {
      const beat = Math.abs(Math.sin(t * 5.0)) * 0.2;
      ease('leftUpperArm', 'z', -1.06);
      ease('rightUpperArm', 'z', 1.06);
      ease('leftUpperArm', 'x', -0.66);
      ease('rightUpperArm', 'x', -0.66);
      ease('leftLowerArm', 'y', -0.74 - beat);
      ease('rightLowerArm', 'y', 0.74 + beat);
    } else {
      ease('leftUpperArm', 'z', -1.3);
      ease('rightUpperArm', 'z', 1.3);
      ease('leftUpperArm', 'x', -0.06 + sway * 0.04);
      ease('rightUpperArm', 'x', -0.06 - sway * 0.04);
      ease('leftLowerArm', 'y', -0.24);
      ease('rightLowerArm', 'y', 0.24);
    }

    this.vrm.scene.position.y = this.baseY;
    this.poseGroup.position.set(0, -Math.abs(sway) * 0.008, 0);
    this.poseGroup.rotation.set(0, 0, 0);
    this.updateFace(dt, clapping ? 'happy' : null);
    this.vrm.update(dt);
  }

  /** 读取真实手部骨骼世界坐标，用于把篮球稳稳贴合在 VRM 角色手掌之间 */
  getBasketballHandPos(out: THREE.Vector3, mode: 'dribble' | 'shoot', elapsed: number): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    const rHand = this.humanoid.getRawBoneNode('rightHand');
    const lHand = this.humanoid.getRawBoneNode('leftHand');
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion);

    if (mode === 'dribble') {
      const bounce = Math.abs(Math.sin(elapsed * 5.2));
      if (rHand) {
        rHand.getWorldPosition(out);
        out.y = this.root.position.y + 0.15 + bounce * 0.72;
        out.addScaledVector(forward, 0.08);
        return out;
      }
    } else if (rHand && lHand) {
      const tmpL = new THREE.Vector3();
      rHand.getWorldPosition(out);
      lHand.getWorldPosition(tmpL);
      out.lerp(tmpL, 0.45);
      out.addScaledVector(forward, 0.08);
      out.y += 0.05;
      return out;
    }
    return out.set(
      this.root.position.x + forward.x * 0.36,
      this.root.position.y + (mode === 'dribble' ? 0.15 + Math.abs(Math.sin(elapsed * 5.2)) * 0.72 : 1.18),
      this.root.position.z + forward.z * 0.36,
    );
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
    const manager = this.expressionManager;
    if (!manager?.getExpression(name)) return;
    const next = manager.getValue(name) ?? 0;
    manager.setValue(name, next + (target - next) * lerp);
  }

  /** 只释放实例独占的骨架贴图；几何、材质、贴图属于共享资产，不能在这里销毁 */
  dispose(): void {
    this.vrm.scene.traverse((obj) => {
      const mesh = obj as THREE.SkinnedMesh;
      if (mesh.isSkinnedMesh) mesh.skeleton.dispose();
    });
  }
}
