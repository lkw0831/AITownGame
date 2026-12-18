import * as THREE from 'three';
import type { DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import { StreetballAudio } from '../components/arcade/streetballAudio.js';
import {
  COURT_H,
  COURT_W,
  GROUND_Y,
  RIM_X,
  RIVALS,
  SPOTS,
  buildAimPreview,
  computeDragVelocity,
  computeSpaceVelocity,
  createInitialSim,
  launchSimBall,
  startSimGame,
  stepStreetballSim,
  type DuelMode,
  type StreetballCameraMode,
  type StreetballMode,
  type StreetballPhase,
  type StreetballSimState,
  type StreetballSkyMode,
} from './streetballSim.js';
import {
  COURT_CZ,
  COURT_FLOOR_Y,
  HERO_BALL_R,
  HERO_RIM_X,
  HERO_RIM_Y,
  SIM_SCALE,
  createBasketballMesh,
  createCourtEffects,
  createHeroHoop,
  createStreetballPlayer,
  type BasketballMeshHandle,
  type CourtEffectsHandle,
  type HeroHoopHandle,
  type StreetballPlayerHandle,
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
  skyMode: StreetballSkyMode;
  cameraMode: StreetballCameraMode;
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

const LAUNCH_HAND_Y_OFFSET = 0.56;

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
  private readonly playerAvatar: StreetballPlayerHandle;
  private readonly rivalAvatars: Record<DuelMode, StreetballPlayerHandle>;
  private readonly audio: StreetballAudio;

  private sim: StreetballSimState = createInitialSim('shootout_60s');
  private skyMode: StreetballSkyMode = 'community';
  private cameraMode: StreetballCameraMode = 'side';

  // Smooth visual motion state (decoupled from physics so 60s transitions never lock input!)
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
  private readonly tmpTrailPts: Array<{ x: number; y: number; z: number }> = [];

  // Screen drag state (in raw client coords for crisp overlay line)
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
    this.playerAvatar = createStreetballPlayer('player');
    this.rivalAvatars = {
      duel_easy: createStreetballPlayer('duel_easy'),
      duel_medium: createStreetballPlayer('duel_medium'),
      duel_hard: createStreetballPlayer('duel_hard'),
    };

    this.root.add(this.hoop.group, this.ballMesh.group, this.effects.group, this.playerAvatar.root);
    for (const r of Object.values(this.rivalAvatars)) {
      r.root.visible = false;
      this.root.add(r.root);
    }
    this.scene.add(this.root);

    // Snapshot entry camera for smooth 0.45s glide into B5 court
    this.entryStartPos.copy(this.camera.position);
    this.camera.getWorldDirection(this.tmpVec);
    this.entryStartLook.copy(this.camera.position).addScaledVector(this.tmpVec, 14);

    // Initialize positions at default lobby spot
    const spot = SPOTS[this.sim.spotIdx];
    this.visualWingAngle = spot.wingAngle;
    this.mapPlaneToWorld(spot.x, GROUND_Y, spot.wingAngle, this.playerVisualPos);
    this.playerVisualPos.y = COURT_FLOOR_Y;
    this.playerAvatar.root.position.copy(this.playerVisualPos);
    this.computeRivalSidelinePos(spot.x, spot.wingAngle, this.rivalVisualPos);
    this.camCurrentPos.copy(this.entryStartPos);
    this.camCurrentLook.copy(this.entryStartLook);

    this.camera.fov = 38;
    this.camera.near = 0.25;
    this.camera.updateProjectionMatrix();

    this.bindInputs();
    this.emitHud();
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
      // Smoothly lift initial release from 2D waist-height anchor up to 3D shooter fingertips without altering rim/floor physics!
      wy += LAUNCH_HAND_Y_OFFSET * Math.exp(-launchBlendT * 13);
    }
    return out.set(wx, wy, wz);
  }

  private computeRivalSidelinePos(spotX: number, wingAngle: number, out: THREE.Vector3): THREE.Vector3 {
    // Waiting duel opponent stands cleanly to the north-back side of the shooter, visible in camera frame!
    const base = this.mapPlaneToWorld(spotX - 75, GROUND_Y, wingAngle, out);
    const cos = Math.cos(wingAngle);
    const sin = Math.sin(wingAngle);
    base.x += sin * 2.4;
    base.z -= cos * 2.4;
    base.y = COURT_FLOOR_Y;
    return base;
  }

  /** Convert pointer drag in screen pixels into virtual 960x560 coordinates (viewport-height normalized so feel is identical on any monitor!). */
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
    if (this.sim.mode !== 'shootout_60s' && this.sim.duelTurn !== 'player') return;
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
      if (this.sim.mode !== 'shootout_60s' && this.sim.duelTurn !== 'player') return;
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
      const vel = computeSpaceVelocity(this.sim.spaceCharge, SPOTS[this.sim.spotIdx].x, this.sim.wind);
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

  startGame(mode: StreetballMode): void {
    this.sim = startSimGame(mode);
    this.dragPointerId = null;
    this.dragScreenOrigin = null;
    this.dragScreenCurrent = null;

    // Show/hide duel rival
    for (const [k, avatar] of Object.entries(this.rivalAvatars)) {
      avatar.root.visible = k === mode;
    }

    const spot = SPOTS[this.sim.spotIdx];
    if (mode !== 'shootout_60s') {
      this.computeRivalSidelinePos(spot.x, spot.wingAngle, this.rivalVisualPos);
      this.rivalAvatars[mode].root.position.copy(this.rivalVisualPos);
    }

    const label =
      mode === 'shootout_60s'
        ? '正在街角球场打 60 秒三分赛'
        : `正在和${RIVALS[mode].name} 1v1 斗牛`;
    this.onActivityUpdate(label, 0);
    this.emitHud();
  }

  returnToLobby(): void {
    this.sim = createInitialSim(this.sim.mode);
    for (const avatar of Object.values(this.rivalAvatars)) avatar.root.visible = false;
    this.emitHud();
  }

  setSkyMode(mode: StreetballSkyMode): void {
    this.skyMode = mode;
    if (mode === 'community') {
      const c = this.getCommunityAtmosphere();
      this.onApplyAtmosphere(c.time, c.weather);
    } else if (mode === 'dusk') {
      this.onApplyAtmosphere('dusk', 'clear');
    } else {
      this.onApplyAtmosphere('night', 'clear');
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
          this.effects.spawnBurst(HERO_RIM_X, HERO_RIM_Y + 0.08, COURT_CZ, 0xfbbf24, 24, 'confetti');
          this.effects.triggerSwishRing(ev.onFire ? 0xf97316 : 0xfde047);
          break;
        case 'score':
          this.audio.playScore();
          this.effects.spawnBurst(
            HERO_RIM_X,
            HERO_RIM_Y + 0.06,
            COURT_CZ,
            ev.isRival ? 0xf87171 : 0x34d399,
            14,
            'spark',
          );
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
          this.onActivityUpdate(`球场 ${ev.streak ?? 3} 连中手感发烫 🔥`, ev.streak);
          break;
        case 'finished':
        case 'miss':
          break;
      }
    }
  }

  update(dt: number, elapsed: number, nightFactor: number): void {
    if (this.destroyed) return;
    const clampedDt = Math.min(0.04, Math.max(0.001, dt));
    const events = stepStreetballSim(this.sim, clampedDt);
    if (events.length > 0) this.handleSimEvents(events);

    const s = this.sim;
    const spot = SPOTS[s.spotIdx];
    const isDuel = s.mode !== 'shootout_60s';
    const isRivalTurn = isDuel && s.duelTurn === 'rival';
    const activeRival = isDuel ? this.rivalAvatars[s.mode as DuelMode] : null;

    // 1. Smooth wing-angle orbit (~0.3s, never blocks input!)
    const targetWing = s.ballActive ? s.ballWingAngle : spot.wingAngle;
    const wingLerp = Math.min(1, clampedDt * 9.5);
    this.visualWingAngle += (targetWing - this.visualWingAngle) * wingLerp;

    // 2. Player & Duel Rival positioning + jump-shot/dribble/jog animation
    const spotWorld = this.mapPlaneToWorld(spot.x, GROUND_Y, spot.wingAngle, this.tmpVec);
    spotWorld.y = COURT_FLOOR_Y;
    const sidelineWorld = this.computeRivalSidelinePos(spot.x, spot.wingAngle, this.tmpVec2);

    const playerTarget = isRivalTurn ? sidelineWorld : spotWorld;
    const rivalTarget = isRivalTurn ? spotWorld : sidelineWorld;
    const moveK = Math.min(1, clampedDt * 8.5);
    const playerMoveDist = this.playerVisualPos.distanceTo(playerTarget);
    this.playerVisualPos.lerp(playerTarget, moveK);
    this.playerAvatar.root.position.copy(this.playerVisualPos);

    // Face hoop (or jog direction while swapping)
    const faceHoopYaw = (pos: THREE.Vector3) => Math.atan2(HERO_RIM_X - pos.x, COURT_CZ - pos.z);
    if (playerMoveDist > 0.28) {
      this.playerAvatar.root.rotation.y = Math.atan2(
        playerTarget.x - this.playerVisualPos.x,
        playerTarget.z - this.playerVisualPos.z,
      );
    } else {
      this.playerAvatar.root.rotation.y = faceHoopYaw(this.playerVisualPos);
    }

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

    const activeShooter = isRivalTurn && activeRival ? activeRival : this.playerAvatar;
    if (s.phase === 'lobby') {
      this.playerAvatar.setPose('dribble', { elapsed });
    } else if (!isRivalTurn) {
      if (playerMoveDist > 0.35 && !s.ballActive && charge <= 0.01) {
        this.playerAvatar.setPose('jog', { elapsed });
      } else if (s.shooterJump > 0.01) {
        this.playerAvatar.setPose('jump', { elapsed, jumpT: s.shooterJump });
      } else if (s.shooterCelebrate > 0.05 && !s.ballActive) {
        this.playerAvatar.setPose('celebrate', { elapsed, celebrateT: s.shooterCelebrate });
      } else if (charge > 0.01) {
        this.playerAvatar.setPose('charge', { elapsed, charge });
      } else {
        this.playerAvatar.setPose('ready', { elapsed });
      }
    } else {
      if (playerMoveDist > 0.35) {
        this.playerAvatar.setPose('jog', { elapsed });
      } else {
        this.playerAvatar.setPose('watch', { elapsed, cheer: 0 });
      }
    }

    if (activeRival) {
      const rivalMoveDist = this.rivalVisualPos.distanceTo(rivalTarget);
      this.rivalVisualPos.lerp(rivalTarget, moveK);
      activeRival.root.position.copy(this.rivalVisualPos);
      if (rivalMoveDist > 0.28) {
        activeRival.root.rotation.y = Math.atan2(
          rivalTarget.x - this.rivalVisualPos.x,
          rivalTarget.z - this.rivalVisualPos.z,
        );
      } else {
        activeRival.root.rotation.y = faceHoopYaw(this.rivalVisualPos);
      }

      if (isRivalTurn) {
        if (rivalMoveDist > 0.35 && !s.ballActive) {
          activeRival.setPose('jog', { elapsed });
        } else if (s.shooterJump > 0.01) {
          activeRival.setPose('jump', { elapsed, jumpT: s.shooterJump });
        } else if (!s.ballActive && s.rivalWaitTimer > 0 && s.rivalWaitTimer < 0.45) {
          activeRival.setPose('charge', { elapsed, charge: 1 - s.rivalWaitTimer / 0.45 });
        } else {
          activeRival.setPose('ready', { elapsed });
        }
      } else if (rivalMoveDist > 0.35) {
        activeRival.setPose('jog', { elapsed });
      } else {
        activeRival.setPose('watch', { elapsed, cheer: s.crowdCheer * 0.4 });
      }
    }

    // 3. 3D Basketball skin, flight position, trail & On-Fire flame puffs
    const nextIsMoney = !isRivalTurn && s.mode === 'shootout_60s' && (s.shotsTaken + 1) % 5 === 0;
    const isOnFire = !isRivalTurn && s.streak >= 3;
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

    if (s.ballActive) {
      const bw = this.mapPlaneToWorld(s.ballX, s.ballY, s.ballWingAngle, this.tmpVec, s.ballAge);
      bw.y = Math.max(COURT_FLOOR_Y + HERO_BALL_R, bw.y);
      this.ballMesh.setWorldPos(bw.x, bw.y, bw.z, s.ballRot, s.ballWingAngle);

      if (s.ballOnFire && Math.random() < 0.72) {
        this.effects.spawnBurst(bw.x, bw.y, bw.z, Math.random() < 0.5 ? 0xfb923c : 0xfde047, 1, 'flame');
      }

      this.tmpTrailPts.length = 0;
      const trailLen = s.ballTrail.length;
      for (let i = 0; i < trailLen; i++) {
        const tp = s.ballTrail[i];
        const ageEst = Math.max(0, s.ballAge - (trailLen - 1 - i) * 0.016);
        const tw = this.mapPlaneToWorld(tp.x, tp.y, s.ballWingAngle, new THREE.Vector3(), ageEst);
        this.tmpTrailPts.push({ x: tw.x, y: tw.y, z: tw.z });
      }
      this.effects.updateTrail(this.tmpTrailPts, activeSkin);
    } else {
      const holdMode = s.phase === 'lobby' ? 'dribble' : 'shoot';
      const holdPos = activeShooter.getBallHoldWorldPos(this.tmpVec, holdMode, elapsed);
      this.ballMesh.setWorldPos(holdPos.x, holdPos.y, holdPos.z, elapsed * (holdMode === 'dribble' ? 5 : 0.4), spot.wingAngle);
      this.effects.updateTrail([], activeSkin);
    }

    // 4. Hero Hoop, Aim Beads, Spot Ring, Wind Ribbons, Floodlights & Particles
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
    this.effects.updateSpotRing(spotWorld.x, spotWorld.z, activeSkin, elapsed, s.phase !== 'finished');
    this.effects.updateWindRibbons(s.wind, clampedDt, elapsed);
    this.effects.updateFloodlights(nightFactor);
    this.effects.stepParticles(clampedDt);

    // 5. Camera choreography:
    //    - 0.45s smooth entry glide from community view into B5 court
    //    - Aiming phase: strictly rock-solid (zero drift!)
    //    - Ball flight: gentle 15% pan toward hoop + subtle swish micro-shake (no slow-mo!)
    //    - 'C' key toggles classic side broadcast 3D <-> oblique 45° streetball angle
    this.entryBlend = Math.min(1, this.entryBlend + clampedDt / 0.45);
    const smoothEntry = 1 - Math.pow(1 - this.entryBlend, 3);

    const cos = Math.cos(this.visualWingAngle);
    const sin = Math.sin(this.visualWingAngle);
    const halfDist = ((RIM_X - spot.x) * SIM_SCALE) * 0.5;
    const midX = HERO_RIM_X - halfDist * cos;
    const midZ = COURT_CZ - halfDist * sin;

    // Camera distance scales gently with shot distance so shooter + hoop always frame cleanly
    const baseDist = THREE.MathUtils.clamp(9.4 + halfDist * 0.62, 10.2, 12.1);
    const desiredCamPos = this.tmpVec;
    const desiredLook = this.tmpVec2;

    if (this.cameraMode === 'side') {
      // Classic broadcast side 3D (~9° slight rear-south perspective for rich depth, clear of south fence z=-10.5)
      const sideX = -sin * baseDist - cos * 1.45;
      const sideZ = cos * baseDist - sin * 1.45;
      desiredCamPos.set(midX + sideX, 2.75, Math.min(-11.2, midZ + sideZ));
      desiredLook.set(midX + cos * 0.55, 2.28, midZ + sin * 0.55);
    } else {
      // Oblique 45° streetball camera behind shooter's right-south shoulder
      const obDist = baseDist * 0.94;
      const obAngle = this.visualWingAngle + 0.64; // ~37° oblique swing toward rear-south
      const ox = -Math.sin(obAngle) * obDist - Math.cos(this.visualWingAngle) * 2.2;
      const oz = Math.cos(obAngle) * obDist - Math.sin(this.visualWingAngle) * 2.2;
      desiredCamPos.set(midX + ox, 3.05, Math.min(-11.1, midZ + oz));
      desiredLook.set(HERO_RIM_X - cos * 1.6, 2.45, COURT_CZ - sin * 1.6);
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
      const camLerp = Math.min(1, clampedDt * 8.5);
      this.camCurrentPos.lerp(desiredCamPos, camLerp);
      this.camCurrentLook.lerp(desiredLook, camLerp);
    }

    this.camera.position.copy(this.camCurrentPos);
    if (s.shake > 0.01) {
      const mag = s.shake * 0.11;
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

    // Emit HUD snapshot at ~30Hz (or immediately on events/dragging/callouts)
    this.hudEmitAccum += clampedDt;
    const needsFastHud =
      events.length > 0 ||
      this.dragScreenOrigin !== null ||
      s.callouts.length > 0 ||
      s.spaceHolding;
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
    const spot = SPOTS[s.spotIdx];
    const isDuel = s.mode !== 'shootout_60s';
    const isRivalTurn = isDuel && s.duelTurn === 'rival';
    const rival = isDuel ? RIVALS[s.mode as DuelMode] : null;
    const nextIsMoney = !isRivalTurn && s.mode === 'shootout_60s' && (s.shotsTaken + 1) % 5 === 0;

    // Project floating callouts from 3D rim space to crisp screen percentages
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

    // Project active shooter name tag cleanly beneath their feet
    const activePos = isRivalTurn ? this.rivalVisualPos : this.playerVisualPos;
    const tagProj = this.projectToPct(new THREE.Vector3(activePos.x, COURT_FLOOR_Y - 0.08, activePos.z));
    const shooterTag = tagProj
      ? {
          label: isRivalTurn && rival ? `${rival.name} #${rival.number}` : `${this.displayName.slice(0, 6)} #23`,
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
      muted: this.audio.muted,
      score: s.score,
      rivalScore: s.rivalScore,
      timeLeft: Math.ceil(s.timeLeft),
      streak: s.streak,
      wind: s.wind,
      spotLabel: spot.label,
      spotPoints: spot.points,
      moneyball: nextIsMoney,
      onFire: !isRivalTurn && s.streak >= 3,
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
    this.playerAvatar.dispose();
    for (const r of Object.values(this.rivalAvatars)) r.dispose();
  }
}
