import * as THREE from 'three';
import type { ArcadeTimeMode, DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import { StreetballAudio } from '../components/arcade/streetballAudio.js';
import {
  VRM_STREETBALL_PLAYERS,
  VrmFigure,
  type VrmBasketballPose,
  type VrmStreetballPlayerId,
} from '../engine/vrmFigure.js';
import {
  COURT_H,
  COURT_W,
  GROUND_Y,
  RIM_X,
  RIVALS,
  THREE_POINT_CONTEST_MAX_SCORE,
  THREE_POINT_RACKS,
  buildAimPreview,
  computeDragVelocity,
  computeSpaceVelocity,
  createInitialSim,
  getActiveSpot,
  isDuelMode,
  isNextBallMoneyball,
  launchSimBall,
  startSimGame,
  stepStreetballSim,
  type ContestBallStatus,
  type DuelMode,
  type StreetballCameraMode,
  type StreetballMode,
  type StreetballPhase,
  type StreetballSimState,
} from './streetballSim.js';
import {
  COURT_CZ,
  COURT_FLOOR_Y,
  HERO_BALL_R,
  HERO_RIM_X,
  HERO_RIM_Y,
  RIVAL_VRM_URLS,
  SIM_SCALE,
  createBallRack,
  createBasketballMesh,
  createCourtEffects,
  createHeroHoop,
  type BallRackHandle,
  type BasketballMeshHandle,
  type CourtEffectsHandle,
  type HeroHoopHandle,
} from './basketballAssets.js';

export interface BasketballProjectedCallout {
  id: number;
  text: string;
  sub?: string;
  xPct: number;
  yPct: number;
  alpha: number;
  color: string;
}

export interface BasketballHudSnapshot {
  phase: StreetballPhase;
  mode: StreetballMode;
  skyMode: ArcadeTimeMode;
  cameraMode: StreetballCameraMode;
  playerVrmId: VrmStreetballPlayerId;
  moneyRackIdx: number;
  contestRackIdx: number;
  contestBallInRack: number;
  contestResults: ContestBallStatus[];
  contestMaxScore: number;
  muted: boolean;
  score: number;
  rivalScore: number;
  timeLeft: number;
  streak: number;
  wind: number;
  spotLabel: string;
  spotPoints: number;
  moneyball: boolean;
  onFire: boolean;
  duelRound: number;
  duelTurn: 'player' | 'rival';
  playerDots: Array<boolean | null>;
  rivalDots: Array<boolean | null>;
  makes: number;
  shotsTaken: number;
  swishes: number;
  maxStreak: number;
  durationSec: number;
  dragLine: { x0: number; y0: number; x1: number; y1: number } | null;
  callouts: BasketballProjectedCallout[];
  shooterTag: { label: string; isRival: boolean; xPct: number; yPct: number } | null;
}

export interface BasketballControllerOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
  displayName: string;
  onHudUpdate: (hud: BasketballHudSnapshot) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
  getCommunityAtmosphere: () => { time: DioramaTimeOfDay; weather: DioramaWeather };
  onCloseRequest: () => void;
}

const LAUNCH_HAND_Y_OFFSET = 0.54;
const DUEL_MODES: readonly DuelMode[] = ['duel_easy', 'duel_medium', 'duel_hard'];

export class BasketballController {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly displayName: string;
  private readonly onHudUpdate: (hud: BasketballHudSnapshot) => void;
  private readonly onActivityUpdate: (label: string, streak?: number) => void;
  private readonly onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
  private readonly getCommunityAtmosphere: () => { time: DioramaTimeOfDay; weather: DioramaWeather };
  private readonly onCloseRequest: () => void;

  private readonly root = new THREE.Group();
  private readonly hoop: HeroHoopHandle;
  private readonly ballMesh: BasketballMeshHandle;
  private readonly effects: CourtEffectsHandle;
  private readonly racksGroup = new THREE.Group();
  private readonly ballRacks: BallRackHandle[] = [];
  private readonly audio: StreetballAudio;

  // High-detail VRM skeletal avatars
  private playerVrmId: VrmStreetballPlayerId = 'male';
  private playerVrm: VrmFigure | null = null;
  private playerVrmLoadToken = 0;
  private readonly rivalVrms: Partial<Record<DuelMode, VrmFigure>> = {};

  private sim: StreetballSimState = createInitialSim('shootout_60s', 4);
  private moneyRackIdx = 4;
  private skyMode: ArcadeTimeMode = 'community';
  private cameraMode: StreetballCameraMode = 'side';

  // Smooth visual motion state (decoupled from physics so transitions never lock input)
  private entryBlend = 0;
  private readonly entryStartPos = new THREE.Vector3();
  private readonly entryStartLook = new THREE.Vector3();
  private visualWingAngle = 0;
  private readonly playerVisualPos = new THREE.Vector3();
  private readonly rivalVisualPos = new THREE.Vector3();
  private readonly camCurrentPos = new THREE.Vector3();
  private readonly camCurrentLook = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpAimPts: Array<{ x: number; y: number; z: number }> = [];

  // Screen drag state (raw client coords for crisp overlay line)
  private dragPointerId: number | null = null;
  private dragScreenOrigin: { x: number; y: number } | null = null;
  private dragScreenCurrent: { x: number; y: number } | null = null;
  private hudEmitAccum = 0;
  private destroyed = false;

  constructor(opts: BasketballControllerOptions) {
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.domElement = opts.domElement;
    this.displayName = opts.displayName;
    this.onHudUpdate = opts.onHudUpdate;
    this.onActivityUpdate = opts.onActivityUpdate;
    this.onApplyAtmosphere = opts.onApplyAtmosphere;
    this.getCommunityAtmosphere = opts.getCommunityAtmosphere;
    this.onCloseRequest = opts.onCloseRequest;

    this.audio = new StreetballAudio();
    this.hoop = createHeroHoop();
    this.ballMesh = createBasketballMesh();
    this.effects = createCourtEffects();

    // Build 5 realistic 3D ball racks positioned along the 3-point arc for Three-Point Contest
    for (const rackSpot of THREE_POINT_RACKS) {
      const rack = createBallRack(this.ballMesh.matNormal, this.ballMesh.matMoney);
      const pos = this.mapPlaneToWorld(rackSpot.x, GROUND_Y, rackSpot.wingAngle, new THREE.Vector3());
      const cos = Math.cos(rackSpot.wingAngle);
      const sin = Math.sin(rackSpot.wingAngle);
      // Place rack cleanly beside the shooter's right-back side (along the arc, clear of shooting line)
      rack.group.position.set(pos.x - cos * 0.42 - sin * 0.85, COURT_FLOOR_Y, pos.z - sin * 0.42 + cos * 0.85);
      rack.group.rotation.y = Math.atan2(HERO_RIM_X - rack.group.position.x, COURT_CZ - rack.group.position.z);
      this.racksGroup.add(rack.group);
      this.ballRacks.push(rack);
    }
    this.racksGroup.visible = false;

    this.root.add(this.hoop.group, this.ballMesh.group, this.effects.group, this.racksGroup);
    this.scene.add(this.root);

    // Snapshot entry camera for smooth 0.45s glide into B5 court
    this.entryStartPos.copy(this.camera.position);
    this.camera.getWorldDirection(this.tmpVec);
    this.entryStartLook.copy(this.camera.position).addScaledVector(this.tmpVec, 14);

    // Initialize positions at default lobby spot
    const spot = getActiveSpot(this.sim);
    this.visualWingAngle = spot.wingAngle;
    this.mapPlaneToWorld(spot.x, GROUND_Y, spot.wingAngle, this.playerVisualPos);
    this.playerVisualPos.y = COURT_FLOOR_Y;
    this.computeRivalSidelinePos(spot.x, spot.wingAngle, this.rivalVisualPos);
    this.camCurrentPos.copy(this.entryStartPos);
    this.camCurrentLook.copy(this.entryStartLook);

    this.camera.fov = 43;
    this.camera.near = 0.25;
    this.camera.updateProjectionMatrix();

    // Load VRM player & preload 1v1 rival VRMs from local cache
    this.loadPlayerVrm(this.playerVrmId);
    this.preloadRivalVrms();

    this.bindInputs();
    this.emitHud();
  }

  private loadPlayerVrm(id: VrmStreetballPlayerId): void {
    const spec = VRM_STREETBALL_PLAYERS.find((p) => p.id === id) ?? VRM_STREETBALL_PLAYERS[0];
    const token = ++this.playerVrmLoadToken;
    VrmFigure.load(spec.url, 1.74)
      .then((fig) => {
        if (this.destroyed || token !== this.playerVrmLoadToken) {
          fig.dispose();
          return;
        }
        if (this.playerVrm) {
          this.root.remove(this.playerVrm.root);
          this.playerVrm.dispose();
        }
        this.playerVrm = fig;
        fig.root.position.copy(this.playerVisualPos);
        fig.root.rotation.y = Math.atan2(HERO_RIM_X - this.playerVisualPos.x, COURT_CZ - this.playerVisualPos.z);
        this.root.add(fig.root);
        fig.updateBasketball(0.016, { mode: this.sim.phase === 'lobby' ? 'dribble' : 'ready', elapsed: this.sim.elapsed });
      })
      .catch(() => {
        // Keep active gracefully if VRM fails to load
      });
  }

  private preloadRivalVrms(): void {
    for (const mode of DUEL_MODES) {
      const cfg = RIVAL_VRM_URLS[mode];
      VrmFigure.load(cfg.url, cfg.heightM)
        .then((fig) => {
          if (this.destroyed) {
            fig.dispose();
            return;
          }
          this.rivalVrms[mode] = fig;
          fig.root.visible = this.sim.phase !== 'lobby' && this.sim.mode === mode;
          fig.root.position.copy(this.rivalVisualPos);
          this.root.add(fig.root);
        })
        .catch(() => {
          // Ignore individual preload failures
        });
    }
  }

  /** Map 2D physics plane (x, y) at given wingAngle into B5 court 3D world space. */
  private mapPlaneToWorld(x2d: number, y2d: number, wingAngle: number, out: THREE.Vector3, launchBlendT = -1): THREE.Vector3 {
    const distFromRim = (RIM_X - x2d) * SIM_SCALE;
    const cos = Math.cos(wingAngle);
    const sin = Math.sin(wingAngle);
    const wx = HERO_RIM_X - distFromRim * cos;
    const wz = COURT_CZ - distFromRim * sin;
    let wy = COURT_FLOOR_Y + (GROUND_Y - y2d) * SIM_SCALE;
    if (launchBlendT >= 0) {
      wy += LAUNCH_HAND_Y_OFFSET * Math.exp(-launchBlendT * 13);
    }
    return out.set(wx, wy, wz);
  }

  private computeRivalSidelinePos(spotX: number, wingAngle: number, out: THREE.Vector3): THREE.Vector3 {
    const base = this.mapPlaneToWorld(spotX - 75, GROUND_Y, wingAngle, out);
    const cos = Math.cos(wingAngle);
    const sin = Math.sin(wingAngle);
    // Stand slightly behind and north of shooter, clamped inside court fence
    base.x = THREE.MathUtils.clamp(base.x + sin * 2.2, -37.5, -7.2);
    base.z = THREE.MathUtils.clamp(base.z - cos * 2.2, -33.2, -11.8);
    base.y = COURT_FLOOR_Y;
    return base;
  }

  /** Convert pointer drag in screen pixels into virtual 960x560 coordinates (viewport-height normalized). */
  private screenDeltaToVirtualDrag(
    origin: { x: number; y: number },
    cur: { x: number; y: number },
  ): { origin: { x: number; y: number }; cur: { x: number; y: number } } {
    const rect = this.domElement.getBoundingClientRect();
    const scale = COURT_H / Math.max(320, rect.height);
    return {
      origin: { x: COURT_W * 0.5, y: COURT_H * 0.5 },
      cur: {
        x: COURT_W * 0.5 + (cur.x - origin.x) * scale,
        y: COURT_H * 0.5 + (cur.y - origin.y) * scale,
      },
    };
  }

  private readonly onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (this.sim.phase !== 'playing' || this.sim.ballActive) return;
    if (isDuelMode(this.sim.mode) && this.sim.duelTurn !== 'player') return;
    this.dragPointerId = e.pointerId;
    try {
      this.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
    this.dragScreenOrigin = { x: e.clientX, y: e.clientY };
    this.dragScreenCurrent = { x: e.clientX, y: e.clientY };
    const virt = this.screenDeltaToVirtualDrag(this.dragScreenOrigin, this.dragScreenCurrent);
    this.sim.dragOrigin = virt.origin;
    this.sim.dragCurrent = virt.cur;
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    if (this.dragPointerId !== e.pointerId || !this.dragScreenOrigin) return;
    this.dragScreenCurrent = { x: e.clientX, y: e.clientY };
    const virt = this.screenDeltaToVirtualDrag(this.dragScreenOrigin, this.dragScreenCurrent);
    this.sim.dragOrigin = virt.origin;
    this.sim.dragCurrent = virt.cur;
  };

  private readonly onPointerUp = (e: PointerEvent) => {
    if (this.dragPointerId !== e.pointerId) return;
    this.dragPointerId = null;
    const origin = this.sim.dragOrigin;
    const cur = this.sim.dragCurrent;
    this.sim.dragOrigin = null;
    this.sim.dragCurrent = null;
    this.dragScreenOrigin = null;
    this.dragScreenCurrent = null;
    if (!origin || !cur) return;
    const vel = computeDragVelocity(origin, cur);
    if (vel) {
      const events: ReturnType<typeof stepStreetballSim> = [];
      if (launchSimBall(this.sim, vel.vx, vel.vy, false, events)) {
        this.handleSimEvents(events);
        this.emitHud();
      }
    }
  };

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.onCloseRequest();
      return;
    }
    if (e.code === 'KeyC' && !e.repeat) {
      this.toggleCameraMode();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.sim.phase !== 'playing' || this.sim.ballActive) return;
      if (isDuelMode(this.sim.mode) && this.sim.duelTurn !== 'player') return;
      if (!this.sim.spaceHolding) {
        this.sim.spaceHolding = true;
        this.sim.spaceCharge = 0.08;
        this.sim.spaceDir = 1;
      }
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') {
      if (!this.sim.spaceHolding) return;
      this.sim.spaceHolding = false;
      const spot = getActiveSpot(this.sim);
      const vel = computeSpaceVelocity(this.sim.spaceCharge, spot.x, this.sim.wind);
      this.sim.spaceCharge = 0;
      const events: ReturnType<typeof stepStreetballSim> = [];
      if (launchSimBall(this.sim, vel.vx, vel.vy, false, events)) {
        this.handleSimEvents(events);
        this.emitHud();
      }
    }
  };

  private bindInputs(): void {
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private unbindInputs(): void {
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  setPlayerVrm(id: VrmStreetballPlayerId): void {
    if (this.playerVrmId === id && this.playerVrm) return;
    this.playerVrmId = id;
    this.loadPlayerVrm(id);
    this.emitHud();
  }

  setMoneyRack(rackIdx: number): void {
    this.moneyRackIdx = Math.max(0, Math.min(4, Math.floor(rackIdx)));
    if (this.sim.phase === 'lobby') {
      this.sim = createInitialSim(this.sim.mode, this.moneyRackIdx);
    }
    this.emitHud();
  }

  previewLobbyMode(mode: StreetballMode): void {
    if (this.sim.phase !== 'lobby') return;
    this.sim = createInitialSim(mode, this.moneyRackIdx);
    this.emitHud();
  }

  startGame(mode: StreetballMode, moneyRackIdx = this.moneyRackIdx): void {
    this.moneyRackIdx = Math.max(0, Math.min(4, Math.floor(moneyRackIdx)));
    this.sim = startSimGame(mode, this.moneyRackIdx);
    this.dragPointerId = null;
    this.dragScreenOrigin = null;
    this.dragScreenCurrent = null;

    for (const [k, vrm] of Object.entries(this.rivalVrms)) {
      if (vrm) vrm.root.visible = k === mode;
    }

    const spot = getActiveSpot(this.sim);
    if (isDuelMode(mode)) {
      this.computeRivalSidelinePos(spot.x, spot.wingAngle, this.rivalVisualPos);
      const r = this.rivalVrms[mode];
      if (r) r.root.position.copy(this.rivalVisualPos);
    }

    const label =
      mode === 'three_point_contest'
        ? '正在街角球场打 NBA 三分球大赛'
        : mode === 'shootout_60s'
          ? '正在街角球场打 60 秒三分狂潮'
          : `正在和${RIVALS[mode].name} 1v1 斗牛`;
    this.onActivityUpdate(label, 0);
    this.emitHud();
  }

  returnToLobby(): void {
    this.sim = createInitialSim(this.sim.mode, this.moneyRackIdx);
    for (const vrm of Object.values(this.rivalVrms)) {
      if (vrm) vrm.root.visible = false;
    }
    this.emitHud();
  }

  setSkyMode(mode: ArcadeTimeMode): void {
    this.skyMode = mode;
    if (mode === 'community') {
      const c = this.getCommunityAtmosphere();
      this.onApplyAtmosphere(c.time, c.weather);
    } else {
      this.onApplyAtmosphere(mode, 'clear');
    }
    this.emitHud();
  }

  toggleCameraMode(): void {
    this.cameraMode = this.cameraMode === 'side' ? 'oblique' : 'side';
    this.emitHud();
  }

  setMuted(muted: boolean): void {
    this.audio.muted = muted;
    this.emitHud();
  }

  getCrowdCheer(): number {
    return this.sim.crowdCheer;
  }

  private handleSimEvents(events: ReturnType<typeof stepStreetballSim>): void {
    for (const ev of events) {
      switch (ev.kind) {
        case 'shoot':
          this.audio.playShoot();
          break;
        case 'backboard':
          this.audio.playBackboard(ev.intensity ?? 0.6);
          break;
        case 'rim':
          this.audio.playRimClank(ev.intensity ?? 0.6);
          break;
        case 'swish':
          this.audio.playSwish(Boolean(ev.onFire), Boolean(ev.moneyball));
          break;
        case 'score':
          this.audio.playScore();
          break;
        case 'bounce':
          this.audio.playBounce(ev.intensity ?? 0.5);
          break;
        case 'tick':
          this.audio.playTick(Boolean(ev.isFinalTick));
          break;
        case 'buzzer':
          this.audio.playBuzzer();
          break;
        case 'cheer':
          this.audio.playCrowdCheer();
          break;
        case 'streak3':
          this.onActivityUpdate(`球场 ${ev.streak ?? 3} 连中手感发烫`, ev.streak);
          break;
        case 'finished':
        case 'miss':
          break;
      }
    }
  }

  private syncContestRacks(): void {
    const s = this.sim;
    const showRacks = s.mode === 'three_point_contest';
    this.racksGroup.visible = showRacks;
    if (!showRacks) return;

    for (let i = 0; i < this.ballRacks.length; i++) {
      let remaining: number;
      if (s.phase === 'lobby') {
        remaining = 5;
      } else if (i < s.contestRackIdx) {
        remaining = 0;
      } else if (i > s.contestRackIdx) {
        remaining = 5;
      } else {
        // Active rack: subtract balls already resolved PLUS the 1 ball currently held or in flight
        const inHandOrAir = s.phase === 'playing' ? 1 : 0;
        remaining = Math.max(0, 5 - s.contestBallInRack - inHandOrAir);
      }
      this.ballRacks[i].syncBalls(remaining, i === this.moneyRackIdx, s.phase === 'playing' && i === s.contestRackIdx);
    }
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    if (this.destroyed) return;
    const clampedDt = Math.min(0.04, Math.max(0.001, dt));
    const events = stepStreetballSim(this.sim, clampedDt);
    if (events.length > 0) this.handleSimEvents(events);

    const s = this.sim;
    const spot = getActiveSpot(s);
    const isDuel = isDuelMode(s.mode);
    const isRivalTurn = isDuel && s.duelTurn === 'rival';
    const activeRival = isDuel ? (this.rivalVrms[s.mode as DuelMode] ?? null) : null;

    // 1. Smooth wing-angle orbit around hoop
    const targetWing = s.ballActive ? s.ballWingAngle : spot.wingAngle;
    const wingLerp = Math.min(1, clampedDt * 8.5);
    this.visualWingAngle += (targetWing - this.visualWingAngle) * wingLerp;

    // 2. Player & Duel Rival positioning + VRM basketball skeletal animation
    const spotWorld = this.mapPlaneToWorld(spot.x, GROUND_Y, spot.wingAngle, this.tmpVec);
    spotWorld.y = COURT_FLOOR_Y;
    const sidelineWorld = this.computeRivalSidelinePos(spot.x, spot.wingAngle, this.tmpVec2);

    const playerTarget = isRivalTurn ? sidelineWorld : spotWorld;
    const rivalTarget = isRivalTurn ? spotWorld : sidelineWorld;
    const moveK = Math.min(1, clampedDt * 8.2);
    const playerMoveDist = this.playerVisualPos.distanceTo(playerTarget);
    this.playerVisualPos.lerp(playerTarget, moveK);

    const faceHoopYaw = (pos: THREE.Vector3) => Math.atan2(HERO_RIM_X - pos.x, COURT_CZ - pos.z);

    // Compute aiming preview & charge intensity
    let charge = 0;
    this.tmpAimPts.length = 0;
    if (s.phase === 'playing' && !s.ballActive && !isRivalTurn) {
      let vel: { vx: number; vy: number } | null = null;
      if (s.dragOrigin && s.dragCurrent) {
        vel = computeDragVelocity(s.dragOrigin, s.dragCurrent);
        if (vel) {
          charge = Math.min(1, Math.hypot(s.dragOrigin.x - s.dragCurrent.x, s.dragOrigin.y - s.dragCurrent.y) / 200);
        }
      } else if (s.spaceHolding) {
        vel = computeSpaceVelocity(s.spaceCharge, spot.x, s.wind);
        charge = s.spaceCharge;
      }
      if (vel) {
        const pts2d = buildAimPreview(vel.vx, vel.vy, spot.x, s.wind);
        for (const p of pts2d) {
          const w = this.mapPlaneToWorld(p.x, p.y, spot.wingAngle, new THREE.Vector3(), p.t);
          this.tmpAimPts.push({ x: w.x, y: w.y, z: w.z });
        }
      }
    }

    if (this.playerVrm) {
      this.playerVrm.root.position.copy(this.playerVisualPos);
      this.playerVrm.root.rotation.y =
        playerMoveDist > 0.28
          ? Math.atan2(playerTarget.x - this.playerVisualPos.x, playerTarget.z - this.playerVisualPos.z)
          : faceHoopYaw(this.playerVisualPos);

      let playerPose: VrmBasketballPose;
      if (s.phase === 'lobby') {
        playerPose = { mode: 'dribble', elapsed };
      } else if (!isRivalTurn) {
        if (playerMoveDist > 0.35 && !s.ballActive && charge <= 0.01) {
          playerPose = { mode: 'jog', elapsed };
        } else if (s.shooterJump > 0.01) {
          playerPose = { mode: 'jump', elapsed, jumpT: s.shooterJump };
        } else if (s.ballActive) {
          playerPose = { mode: 'followThrough', elapsed };
        } else if (s.shooterCelebrate > 0.05 && !s.ballActive) {
          playerPose = { mode: 'celebrate', elapsed, celebrateT: s.shooterCelebrate };
        } else if (charge > 0.01) {
          playerPose = { mode: 'charge', elapsed, charge };
        } else {
          playerPose = { mode: 'ready', elapsed };
        }
      } else if (playerMoveDist > 0.35) {
        playerPose = { mode: 'jog', elapsed };
      } else {
        playerPose = { mode: 'watch', elapsed, cheer: 0 };
      }
      this.playerVrm.updateBasketball(clampedDt, playerPose);
    }

    if (activeRival) {
      const rivalMoveDist = this.rivalVisualPos.distanceTo(rivalTarget);
      this.rivalVisualPos.lerp(rivalTarget, moveK);
      activeRival.root.position.copy(this.rivalVisualPos);
      activeRival.root.rotation.y =
        rivalMoveDist > 0.28
          ? Math.atan2(rivalTarget.x - this.rivalVisualPos.x, rivalTarget.z - this.rivalVisualPos.z)
          : faceHoopYaw(this.rivalVisualPos);

      let rivalPose: VrmBasketballPose;
      if (isRivalTurn) {
        if (rivalMoveDist > 0.35 && !s.ballActive) {
          rivalPose = { mode: 'jog', elapsed };
        } else if (s.shooterJump > 0.01) {
          rivalPose = { mode: 'jump', elapsed, jumpT: s.shooterJump };
        } else if (s.ballActive) {
          rivalPose = { mode: 'followThrough', elapsed };
        } else if (!s.ballActive && s.rivalWaitTimer > 0 && s.rivalWaitTimer < 0.45) {
          rivalPose = { mode: 'charge', elapsed, charge: 1 - s.rivalWaitTimer / 0.45 };
        } else {
          rivalPose = { mode: 'ready', elapsed };
        }
      } else if (rivalMoveDist > 0.35) {
        rivalPose = { mode: 'jog', elapsed };
      } else {
        rivalPose = { mode: 'watch', elapsed, cheer: s.crowdCheer * 0.4 };
      }
      activeRival.updateBasketball(clampedDt, rivalPose);
    }

    // 3. 3D Basketball skin, flight/hand position & 3-Point Contest ball racks
    const nextIsMoney = !isRivalTurn && isNextBallMoneyball(s);
    const isOnFire = !isRivalTurn && s.mode !== 'three_point_contest' && s.streak >= 3;
    const activeSkin = s.ballActive
      ? s.ballMoneyball
        ? 'moneyball'
        : s.ballOnFire
          ? 'fire'
          : 'normal'
      : nextIsMoney
        ? 'moneyball'
        : isOnFire
          ? 'fire'
          : 'normal';
    this.ballMesh.setSkin(activeSkin);

    const activeVrm = isRivalTurn && activeRival ? activeRival : this.playerVrm;
    if (s.ballActive) {
      const bw = this.mapPlaneToWorld(s.ballX, s.ballY, s.ballWingAngle, this.tmpVec, s.ballAge);
      bw.y = Math.max(COURT_FLOOR_Y + HERO_BALL_R, bw.y);
      this.ballMesh.setWorldPos(bw.x, bw.y, bw.z, s.ballRot, s.ballWingAngle);
    } else if (activeVrm) {
      const holdMode = s.phase === 'lobby' ? 'dribble' : 'shoot';
      const holdPos = activeVrm.getBasketballHandPos(this.tmpVec, holdMode, elapsed);
      this.ballMesh.setWorldPos(holdPos.x, holdPos.y, holdPos.z, elapsed * (holdMode === 'dribble' ? 5 : 0.4), spot.wingAngle);
    } else {
      const fallback = this.mapPlaneToWorld(spot.x + 24, GROUND_Y - 82, spot.wingAngle, this.tmpVec, 0);
      this.ballMesh.setWorldPos(fallback.x, fallback.y, fallback.z, 0, spot.wingAngle);
    }

    this.syncContestRacks();

    // 4. Hero Hoop, Aim Beads & Night Floodlight
    this.hoop.update({
      netSwing: s.netSwing,
      netStretch: s.netStretch,
      rimFlexX: s.rimFlexX,
      rimFlexY: s.rimFlexY,
      backboardFlash: s.backboardFlash,
      onFire: isOnFire,
      elapsed,
    });
    this.effects.updateAimPreview(this.tmpAimPts, activeSkin);
    this.effects.updateFloodlights(nightFactor);

    // 5. Full-Arc Anti-Occlusion Camera Choreography (Q7):
    //    - North side & top-of-key (wingAngle >= 0): perpendicular side broadcast strictly inside court
    //    - South side (wingAngle < 0): smoothly deflect camera orbit west of backboard (x <= -7.6) and
    //      inside south fence (z <= -11.15) so shooter stays on LEFT, rim stays on RIGHT, zero occlusion!
    this.entryBlend = Math.min(1, this.entryBlend + clampedDt / 0.45);
    const smoothEntry = 1 - Math.pow(1 - this.entryBlend, 3);

    const cos = Math.cos(this.visualWingAngle);
    const sin = Math.sin(this.visualWingAngle);
    const halfDist = ((RIM_X - spot.x) * SIM_SCALE) * 0.5;
    const midX = HERO_RIM_X - halfDist * cos;
    const midZ = COURT_CZ - halfDist * sin;

    const baseDist = THREE.MathUtils.clamp(10.0 + halfDist * 0.68, 10.8, 12.8);
    const desiredCamPos = this.tmpVec;
    const desiredLook = this.tmpVec2;

    if (this.cameraMode === 'side') {
      if (this.visualWingAngle >= 0) {
        // North side to top-of-key: pure side-broadcast sweeping cleanly across mid-court
        const sideX = -sin * baseDist - cos * 1.25;
        const sideZ = cos * baseDist - sin * 1.25;
        desiredCamPos.set(
          THREE.MathUtils.clamp(midX + sideX, -36.5, -7.6),
          3.0 + Math.abs(this.visualWingAngle) * 0.14,
          THREE.MathUtils.clamp(midZ + sideZ, -33.2, -11.15),
        );
      } else {
        // South wing & South corner: hold behind-right of shooter inside court & west of backboard
        const southFrac = THREE.MathUtils.clamp(-this.visualWingAngle / 1.11, 0, 1);
        const camX = THREE.MathUtils.lerp(midX - 1.25, -8.75, southFrac);
        const camZ = THREE.MathUtils.lerp(Math.min(-11.2, midZ + baseDist), -11.1, southFrac);
        desiredCamPos.set(Math.min(-7.8, camX), 3.05 + southFrac * 0.22, Math.min(-11.1, camZ));
      }
      desiredLook.set(midX + cos * 0.55, 2.66, midZ + sin * 0.55);
    } else {
      // Oblique streetball camera behind shooter's right-south shoulder, strictly inside court fence
      const obDist = baseDist * 0.92;
      const obAngle = Math.max(-0.18, this.visualWingAngle + 0.58);
      const ox = -Math.sin(obAngle) * obDist - cos * 2.1;
      const oz = Math.cos(obAngle) * obDist - sin * 2.1;
      desiredCamPos.set(
        THREE.MathUtils.clamp(midX + ox, -36.5, -7.6),
        3.25,
        THREE.MathUtils.clamp(midZ + oz, -33.2, -11.15),
      );
      desiredLook.set(HERO_RIM_X - cos * 1.4, 2.75, COURT_CZ - sin * 1.4);
    }

    // Subtle 15% flight pan toward hoop while ball is airborne
    if (s.ballActive) {
      const flightFrac = THREE.MathUtils.clamp((s.ballX - spot.x) / Math.max(120, RIM_X - spot.x), 0, 1);
      desiredLook.x += (HERO_RIM_X - desiredLook.x) * 0.16 * flightFrac;
      desiredLook.y += (HERO_RIM_Y - desiredLook.y) * 0.12 * flightFrac;
      desiredLook.z += (COURT_CZ - desiredLook.z) * 0.16 * flightFrac;
    }

    if (this.entryBlend < 1) {
      this.camCurrentPos.lerpVectors(this.entryStartPos, desiredCamPos, smoothEntry);
      this.camCurrentLook.lerpVectors(this.entryStartLook, desiredLook, smoothEntry);
    } else {
      const camLerp = Math.min(1, clampedDt * 8.2);
      this.camCurrentPos.lerp(desiredCamPos, camLerp);
      this.camCurrentLook.lerp(desiredLook, camLerp);
    }

    this.camera.position.copy(this.camCurrentPos);
    if (s.shake > 0.01) {
      const mag = s.shake * 0.1;
      this.camera.position.x += (Math.random() - 0.5) * mag;
      this.camera.position.y += (Math.random() - 0.5) * mag;
    }
    this.camera.lookAt(this.camCurrentLook);

    // Spacebar 3D arc charge gauge beside shooter
    const showChargeArc = s.phase === 'playing' && !s.ballActive && !isRivalTurn && s.spaceHolding;
    this.effects.updateChargeArc(
      this.playerVisualPos.x - cos * 0.72,
      COURT_FLOOR_Y + 1.55,
      this.playerVisualPos.z - sin * 0.72,
      this.camera.position,
      s.spaceCharge,
      showChargeArc,
    );

    this.hudEmitAccum += clampedDt;
    const needsFastHud =
      events.length > 0 || this.dragScreenOrigin !== null || s.callouts.length > 0 || s.spaceHolding;
    if (needsFastHud || this.hudEmitAccum >= 0.08) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private projectToPct(worldPos: THREE.Vector3): { xPct: number; yPct: number } | null {
    const p = worldPos.clone().project(this.camera);
    if (p.z > 1) return null;
    return {
      xPct: (p.x * 0.5 + 0.5) * 100,
      yPct: (-p.y * 0.5 + 0.5) * 100,
    };
  }

  private emitHud(): void {
    const s = this.sim;
    const spot = getActiveSpot(s);
    const isDuel = isDuelMode(s.mode);
    const isRivalTurn = isDuel && s.duelTurn === 'rival';
    const rival = isDuel ? RIVALS[s.mode as DuelMode] : null;
    const nextIsMoney = !isRivalTurn && isNextBallMoneyball(s);

    const callouts: BasketballProjectedCallout[] = [];
    for (const c of s.callouts) {
      const progress = 1 - c.life / c.maxLife;
      const wp = this.mapPlaneToWorld(c.x, c.y, this.visualWingAngle, new THREE.Vector3());
      wp.y += 0.25 + progress * 0.85;
      const proj = this.projectToPct(wp);
      if (!proj) continue;
      callouts.push({
        id: c.id,
        text: c.text,
        sub: c.sub,
        xPct: proj.xPct,
        yPct: proj.yPct,
        alpha: Math.min(1, (c.life / c.maxLife) * 1.6),
        color: c.color,
      });
    }

    const activePos = isRivalTurn ? this.rivalVisualPos : this.playerVisualPos;
    const tagProj = this.projectToPct(new THREE.Vector3(activePos.x, COURT_FLOOR_Y - 0.08, activePos.z));
    const shooterTag = tagProj
      ? {
          label: isRivalTurn && rival ? rival.name : this.displayName.slice(0, 8),
          isRival: isRivalTurn,
          xPct: tagProj.xPct,
          yPct: tagProj.yPct,
        }
      : null;

    const dragLine =
      this.dragScreenOrigin && this.dragScreenCurrent
        ? {
            x0: this.dragScreenOrigin.x,
            y0: this.dragScreenOrigin.y,
            x1: this.dragScreenCurrent.x,
            y1: this.dragScreenCurrent.y,
          }
        : null;

    this.onHudUpdate({
      phase: s.phase,
      mode: s.mode,
      skyMode: this.skyMode,
      cameraMode: this.cameraMode,
      playerVrmId: this.playerVrmId,
      moneyRackIdx: this.moneyRackIdx,
      contestRackIdx: s.contestRackIdx,
      contestBallInRack: s.contestBallInRack,
      contestResults: [...s.contestResults],
      contestMaxScore: THREE_POINT_CONTEST_MAX_SCORE,
      muted: this.audio.muted,
      score: s.score,
      rivalScore: s.rivalScore,
      timeLeft: Math.ceil(s.timeLeft),
      streak: s.streak,
      wind: s.wind,
      spotLabel: spot.label,
      spotPoints: spot.points,
      moneyball: nextIsMoney,
      onFire: !isRivalTurn && s.mode !== 'three_point_contest' && s.streak >= 3,
      duelRound: s.duelRound,
      duelTurn: s.duelTurn,
      playerDots: [...s.playerRoundResults],
      rivalDots: [...s.rivalRoundResults],
      makes: s.makes,
      shotsTaken: s.shotsTaken,
      swishes: s.swishes,
      maxStreak: s.maxStreak,
      durationSec: s.startedAt > 0 ? Math.max(5, Math.round((Date.now() - s.startedAt) / 1000)) : 5,
      dragLine,
      callouts,
      shooterTag,
    });
  }

  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unbindInputs();
    this.audio.dispose();
    this.scene.remove(this.root);
    this.hoop.dispose();
    this.ballMesh.dispose();
    this.effects.dispose();
    for (const rack of this.ballRacks) rack.dispose();
    this.playerVrm?.dispose();
    for (const r of Object.values(this.rivalVrms)) r?.dispose();
  }
}
