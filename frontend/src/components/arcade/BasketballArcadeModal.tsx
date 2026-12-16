import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Coins,
  Flame,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry, ArcadeSubmitResponse } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type { DioramaTimeOfDay, DioramaWeather } from '../../diorama/dioramaPalette.js';
import { StreetballAudio } from './streetballAudio.js';
import {
  BALL_R,
  BOARD_BOTTOM,
  BOARD_TOP,
  BOARD_X,
  COURT_H,
  COURT_W,
  GROUND_Y,
  RIM_LEFT_X,
  RIM_RIGHT_X,
  RIM_X,
  RIM_Y,
  renderStreetballScene,
  type FloatingCallout,
  type Particle,
} from './streetballRenderer.js';

type StreetballMode = 'shootout_60s' | 'duel_easy' | 'duel_medium' | 'duel_hard';
type GamePhase = 'lobby' | 'playing' | 'finished';

interface SpotSpec {
  label: string;
  x: number;
  points: number;
}

const SPOTS: SpotSpec[] = [
  { label: '近距中投', x: 515, points: 2 },
  { label: '罚球弧顶', x: 425, points: 2 },
  { label: '左翼三分', x: 325, points: 3 },
  { label: '弧顶三分', x: 245, points: 3 },
  { label: 'Logo 超远', x: 155, points: 4 },
];

const RIVALS: Record<
  Exclude<StreetballMode, 'shootout_60s'>,
  { name: string; title: string; jersey: string; accuracy: number; rewardWin: number; badge: string }
> = {
  duel_easy: {
    name: '稳健老陈',
    title: '老炮擦板流',
    jersey: '#059669',
    accuracy: 0.48,
    rewardWin: 18,
    badge: '初级',
  },
  duel_medium: {
    name: '街球小凯',
    title: '飘逸跳投王',
    jersey: '#2563eb',
    accuracy: 0.66,
    rewardWin: 32,
    badge: '中级',
  },
  duel_hard: {
    name: '球王老莫',
    title: 'B5 传奇射手',
    jersey: '#dc2626',
    accuracy: 0.82,
    rewardWin: 48,
    badge: '大师',
  },
};

const GRAVITY = 1080;
const WIND_ACCEL = 190;
const MAX_LAUNCH_SPEED = 1120;
const MIN_LAUNCH_SPEED = 520;

interface BasketballArcadeModalProps {
  token: string;
  displayName: string;
  pocketCash: number;
  timeOfDay: DioramaTimeOfDay;
  weather: DioramaWeather;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

interface SimState {
  phase: GamePhase;
  mode: StreetballMode;
  elapsed: number;
  startedAt: number;
  timeLeft: number;
  lastWholeSec: number;
  score: number;
  rivalScore: number;
  shotsTaken: number;
  makes: number;
  swishes: number;
  streak: number;
  maxStreak: number;
  spotIdx: number;
  wind: number;
  // Duel turn state
  duelRound: number; // 1..5, >5 sudden death
  duelTurn: 'player' | 'rival';
  playerRoundResults: Array<boolean | null>;
  rivalRoundResults: Array<boolean | null>;
  rivalWaitTimer: number;
  // Ball physics
  ballActive: boolean;
  ballX: number;
  ballY: number;
  ballVx: number;
  ballVy: number;
  ballRot: number;
  ballPrevY: number;
  ballMoneyball: boolean;
  ballOnFire: boolean;
  ballTouchedRim: boolean;
  ballTouchedBoard: boolean;
  ballScored: boolean;
  ballAge: number;
  ballTrail: Array<{ x: number; y: number }>;
  // Aiming (drag or spacebar)
  dragOrigin: { x: number; y: number } | null;
  dragCurrent: { x: number; y: number } | null;
  spaceHolding: boolean;
  spaceCharge: number; // 0..1 ping-pong
  spaceDir: 1 | -1;
  // Juice
  shooterJump: number;
  netSwing: number;
  netVel: number;
  netStretch: number;
  backboardFlash: number;
  crowdCheer: number;
  shake: number;
  particles: Particle[];
  callouts: FloatingCallout[];
}

function makeInitialSim(mode: StreetballMode): SimState {
  return {
    phase: 'lobby',
    mode,
    elapsed: 0,
    startedAt: 0,
    timeLeft: 60,
    lastWholeSec: 60,
    score: 0,
    rivalScore: 0,
    shotsTaken: 0,
    makes: 0,
    swishes: 0,
    streak: 0,
    maxStreak: 0,
    spotIdx: 1,
    wind: 0.12,
    duelRound: 1,
    duelTurn: 'player',
    playerRoundResults: [null, null, null, null, null],
    rivalRoundResults: [null, null, null, null, null],
    rivalWaitTimer: 0,
    ballActive: false,
    ballX: 425,
    ballY: GROUND_Y - 82,
    ballVx: 0,
    ballVy: 0,
    ballRot: 0,
    ballPrevY: GROUND_Y - 82,
    ballMoneyball: false,
    ballOnFire: false,
    ballTouchedRim: false,
    ballTouchedBoard: false,
    ballScored: false,
    ballAge: 0,
    ballTrail: [],
    dragOrigin: null,
    dragCurrent: null,
    spaceHolding: false,
    spaceCharge: 0,
    spaceDir: 1,
    shooterJump: 0,
    netSwing: 0,
    netVel: 0,
    netStretch: 0,
    backboardFlash: 0,
    crowdCheer: 0,
    shake: 0,
    particles: [],
    callouts: [],
  };
}

/** Computes an ideal parabolic launch velocity from (x0, y0) to (RIM_X, RIM_Y) given flight time T. */
function solveShotVelocity(x0: number, y0: number, wind: number, flightTime: number): { vx: number; vy: number } {
  const ax = wind * WIND_ACCEL;
  const vx = (RIM_X - x0 - 0.5 * ax * flightTime * flightTime) / flightTime;
  const vy = (RIM_Y - 6 - y0 - 0.5 * GRAVITY * flightTime * flightTime) / flightTime;
  return { vx, vy };
}

export function BasketballArcadeModal({
  token,
  displayName,
  pocketCash,
  timeOfDay,
  weather,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: BasketballArcadeModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<StreetballAudio | null>(null);
  const simRef = useRef<SimState>(makeInitialSim('shootout_60s'));
  const atmoRef = useRef({ timeOfDay, weather });
  atmoRef.current = { timeOfDay, weather };

  const [mode, setMode] = useState<StreetballMode>('shootout_60s');
  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [muted, setMuted] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [personalBest, setPersonalBest] = useState(0);
  const [settlement, setSettlement] = useState<ArcadeSubmitResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    rivalScore: 0,
    timeLeft: 60,
    streak: 0,
    wind: 0.12,
    spotLabel: SPOTS[1].label,
    spotPoints: SPOTS[1].points,
    moneyball: false,
    duelRound: 1,
    duelTurn: 'player' as 'player' | 'rival',
    playerDots: [null, null, null, null, null] as Array<boolean | null>,
    rivalDots: [null, null, null, null, null] as Array<boolean | null>,
    makes: 0,
    shotsTaken: 0,
    swishes: 0,
    maxStreak: 0,
  });

  useEffect(() => {
    audioRef.current = new StreetballAudio();
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const refreshLeaderboard = useCallback(
    async (targetMode: StreetballMode) => {
      try {
        const data = await fetchArcadeLeaderboard(token, 'basketball', targetMode);
        setLeaderboard(data.leaderboard);
        setPersonalBest(data.personalBest);
      } catch {
        // Non-blocking
      }
    },
    [token],
  );

  useEffect(() => {
    void refreshLeaderboard(mode);
  }, [mode, refreshLeaderboard]);

  const syncHud = useCallback(() => {
    const s = simRef.current;
    const spot = SPOTS[s.spotIdx];
    const nextIsMoney = s.mode === 'shootout_60s' && (s.shotsTaken + 1) % 5 === 0;
    setHud({
      score: s.score,
      rivalScore: s.rivalScore,
      timeLeft: Math.ceil(s.timeLeft),
      streak: s.streak,
      wind: s.wind,
      spotLabel: spot.label,
      spotPoints: spot.points,
      moneyball: nextIsMoney,
      duelRound: s.duelRound,
      duelTurn: s.duelTurn,
      playerDots: [...s.playerRoundResults],
      rivalDots: [...s.rivalRoundResults],
      makes: s.makes,
      shotsTaken: s.shotsTaken,
      swishes: s.swishes,
      maxStreak: s.maxStreak,
    });
  }, []);

  const spawnBurst = (x: number, y: number, color: string, count: number, kind: Particle['kind'] = 'spark') => {
    const s = simRef.current;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 240;
      s.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        size: kind === 'confetti' ? 7 : 4 + Math.random() * 4,
        color,
        kind,
      });
    }
  };

  const pushCallout = (text: string, color: string, x = RIM_X - 24, y = RIM_Y - 36, sub?: string) => {
    simRef.current.callouts.push({ text, sub, x, y, life: 1.15, maxLife: 1.15, color });
  };

  const finishGame = useCallback(async () => {
    const s = simRef.current;
    if (s.phase === 'finished') return;
    s.phase = 'finished';
    s.spaceHolding = false;
    s.dragOrigin = null;
    s.dragCurrent = null;
    setPhase('finished');
    audioRef.current?.playBuzzer();
    syncHud();

    const durationSec = Math.max(5, Math.round((Date.now() - s.startedAt) / 1000));
    const isDuel = s.mode !== 'shootout_60s';
    const rival = isDuel ? RIVALS[s.mode as Exclude<StreetballMode, 'shootout_60s'>] : null;
    const playerWon = isDuel && s.score > s.rivalScore;
    if (playerWon || (!isDuel && s.score >= 20)) {
      audioRef.current?.playCrowdCheer();
    }

    const metricLabel = isDuel
      ? `${s.score}:${s.rivalScore} ${playerWon ? `胜${rival!.name}` : `负${rival!.name}`}`
      : `${s.score}分 · ${s.makes}/${s.shotsTaken}中`;
    const highlightSummary = isDuel
      ? `在街球斗牛赛以 ${s.score}:${s.rivalScore} 击败了${rival!.name}`
      : `在 60 秒三分大赛轰下 ${s.score} 分（最高 ${s.maxStreak} 连中）`;

    setSubmitting(true);
    try {
      const res = await submitArcadeResult(token, {
        venueId: 'basketball',
        modeKey: s.mode,
        score: s.score,
        metricLabel,
        durationSec,
        streak: s.maxStreak,
        wonRival: playerWon ? rival!.name : undefined,
        highlightSummary,
      });
      setSettlement(res);
      setLeaderboard(res.leaderboard);
      setPersonalBest(res.personalBest);
      onPocketCashChange(res.pocketCash);
      if (res.earnedCash > 0) {
        onToast(`🏀 街角球场结算：挣到烟火零花钱 +¥${res.earnedCash}！`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '成绩结算失败');
    } finally {
      setSubmitting(false);
    }
  }, [onPocketCashChange, onToast, syncHud, token]);

  const startGame = useCallback(
    (targetMode: StreetballMode) => {
      const next = makeInitialSim(targetMode);
      next.phase = 'playing';
      next.startedAt = Date.now();
      next.spotIdx = targetMode === 'shootout_60s' ? 1 : 2;
      next.wind = Number(((Math.random() - 0.5) * 0.7).toFixed(2));
      simRef.current = next;
      setMode(targetMode);
      setPhase('playing');
      setSettlement(null);
      setShowBoard(false);
      syncHud();
      const label =
        targetMode === 'shootout_60s'
          ? '正在街角球场打 60 秒三分赛'
          : `正在和${RIVALS[targetMode].name} 1v1 斗牛`;
      onActivityUpdate(label, 0);
    },
    [onActivityUpdate, syncHud],
  );

  const launchBall = useCallback(
    (vx: number, vy: number, isRival: boolean) => {
      const s = simRef.current;
      if (s.ballActive || s.phase !== 'playing') return;
      const spot = SPOTS[s.spotIdx];
      const startX = spot.x + 24;
      const startY = GROUND_Y - 82;
      const isMoney = !isRival && s.mode === 'shootout_60s' && (s.shotsTaken + 1) % 5 === 0;
      const isOnFire = !isRival && s.streak >= 3;

      s.ballActive = true;
      s.ballX = startX;
      s.ballY = startY;
      s.ballPrevY = startY;
      s.ballVx = vx;
      s.ballVy = vy;
      s.ballRot = 0;
      s.ballMoneyball = isMoney;
      s.ballOnFire = isOnFire;
      s.ballTouchedRim = false;
      s.ballTouchedBoard = false;
      s.ballScored = false;
      s.ballAge = 0;
      s.ballTrail = [];
      s.shooterJump = 0.02;
      if (!isRival) {
        s.shotsTaken += 1;
      }
      audioRef.current?.playShoot();
      syncHud();
    },
    [syncHud],
  );

  // Convert drag vector into a physically clean launch velocity
  const computeDragVelocity = (origin: { x: number; y: number }, cur: { x: number; y: number }) => {
    // Pullback slingshot: dragging down-left shoots up-right toward the hoop
    let dx = origin.x - cur.x;
    let dy = origin.y - cur.y;
    // Also support intuitive forward flick if user drags up-right directly
    if (dx < -18 && dy < -18) {
      dx = -dx;
      dy = -dy;
    }
    const dist = Math.hypot(dx, dy);
    if (dist < 14) return null;
    const power = Math.min(1, dist / 215);
    const speed = MIN_LAUNCH_SPEED + power * (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED);
    let ang = Math.atan2(dy, dx);
    // Clamp launch angle into a playable upward-right arc (-80° .. -18°)
    ang = Math.max(-1.38, Math.min(-0.32, ang));
    return { vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed };
  };

  // Spacebar charge -> launch velocity (modulated by wind so player must time sweet spot)
  const computeSpaceVelocity = (charge: number, spotX: number, wind: number) => {
    const dist = RIM_X - (spotX + 24);
    const idealT = 0.84 + (dist / 650) * 0.32;
    const ideal = solveShotVelocity(spotX + 24, GROUND_Y - 82, 0, idealT);
    // Sweet spot shifts slightly with wind so reading wind genuinely rewards skill!
    const sweet = 0.62 - wind * 0.08;
    const scale = 0.72 + (charge / Math.max(0.25, sweet)) * 0.28;
    return { vx: ideal.vx * scale, vy: ideal.vy * (0.94 + charge * 0.1) };
  };

  const buildAimPreview = (vx: number, vy: number, spotX: number, wind: number) => {
    const pts: Array<{ x: number; y: number }> = [];
    const x0 = spotX + 24;
    const y0 = GROUND_Y - 82;
    const ax = wind * WIND_ACCEL;
    // Show first 36% of flight (~0.36s) so player builds real shooting touch!
    for (let i = 1; i <= 11; i++) {
      const t = i * 0.034;
      pts.push({
        x: x0 + vx * t + 0.5 * ax * t * t,
        y: y0 + vy * t + 0.5 * GRAVITY * t * t,
      });
    }
    return pts;
  };

  // Pointer handlers on canvas
  const toCanvasCoords = (clientX: number, clientY: number) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / r.width) * COURT_W,
      y: ((clientY - r.top) / r.height) * COURT_H,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = simRef.current;
    if (s.phase !== 'playing' || s.ballActive) return;
    if (s.mode !== 'shootout_60s' && s.duelTurn !== 'player') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toCanvasCoords(e.clientX, e.clientY);
    s.dragOrigin = pt;
    s.dragCurrent = pt;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = simRef.current;
    if (!s.dragOrigin) return;
    s.dragCurrent = toCanvasCoords(e.clientX, e.clientY);
  };

  const onPointerUp = () => {
    const s = simRef.current;
    if (!s.dragOrigin || !s.dragCurrent) return;
    const vel = computeDragVelocity(s.dragOrigin, s.dragCurrent);
    s.dragOrigin = null;
    s.dragCurrent = null;
    if (vel) launchBall(vel.vx, vel.vy, false);
  };

  // Keyboard controls (Spacebar charge shoot + ESC close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        const s = simRef.current;
        if (s.phase !== 'playing' || s.ballActive) return;
        if (s.mode !== 'shootout_60s' && s.duelTurn !== 'player') return;
        if (!s.spaceHolding) {
          s.spaceHolding = true;
          s.spaceCharge = 0.08;
          s.spaceDir = 1;
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        const s = simRef.current;
        if (!s.spaceHolding) return;
        s.spaceHolding = false;
        const vel = computeSpaceVelocity(s.spaceCharge, SPOTS[s.spotIdx].x, s.wind);
        s.spaceCharge = 0;
        launchBall(vel.vx, vel.vy, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [launchBall, onClose]);

  // Main 60fps fixed-substep simulation & Painterly Canvas loop
  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();

    const stepShotResolution = (s: SimState, made: boolean) => {
      const isDuel = s.mode !== 'shootout_60s';
      if (!isDuel) {
        if (!made) {
          s.streak = 0;
        }
        // Rotate spot & gently shift outdoor breeze every 2 shots
        if (s.shotsTaken % 2 === 0) {
          s.spotIdx = (s.spotIdx + 1) % SPOTS.length;
          s.wind = Number(Math.max(-0.85, Math.min(0.85, (Math.random() - 0.5) * 1.4)).toFixed(2));
        }
        syncHud();
        return;
      }

      // 1v1 Duel turn transition
      const roundIdx = Math.min(4, s.duelRound - 1);
      if (s.duelTurn === 'player') {
        if (s.duelRound <= 5) s.playerRoundResults[roundIdx] = made;
        if (!made) s.streak = 0;
        s.duelTurn = 'rival';
        s.rivalWaitTimer = 0.95;
      } else {
        if (s.duelRound <= 5) s.rivalRoundResults[roundIdx] = made;
        const finishedFive = s.duelRound >= 5;
        if (finishedFive && s.score !== s.rivalScore) {
          void finishGame();
          return;
        }
        s.duelRound += 1;
        s.duelTurn = 'player';
        s.spotIdx = (s.spotIdx + 1) % SPOTS.length;
        s.wind = Number(((Math.random() - 0.5) * 1.2).toFixed(2));
      }
      syncHud();
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const s = simRef.current;
      s.elapsed += dt;

      // Spacebar charge oscillation
      if (s.spaceHolding) {
        s.spaceCharge += dt * 1.45 * s.spaceDir;
        if (s.spaceCharge >= 1) {
          s.spaceCharge = 1;
          s.spaceDir = -1;
        } else if (s.spaceCharge <= 0.08) {
          s.spaceCharge = 0.08;
          s.spaceDir = 1;
        }
      }

      // 60s Shootout countdown
      if (s.phase === 'playing' && s.mode === 'shootout_60s') {
        s.timeLeft = Math.max(0, s.timeLeft - dt);
        const whole = Math.ceil(s.timeLeft);
        if (whole !== s.lastWholeSec) {
          s.lastWholeSec = whole;
          if (whole <= 5 && whole > 0) audioRef.current?.playTick(whole === 1);
          syncHud();
        }
        if (s.timeLeft <= 0 && !s.ballActive) {
          void finishGame();
        }
      }

      // Rival AI shot turn in 1v1 Duel
      if (s.phase === 'playing' && s.mode !== 'shootout_60s' && s.duelTurn === 'rival' && !s.ballActive) {
        s.rivalWaitTimer -= dt;
        if (s.rivalWaitTimer <= 0) {
          const rival = RIVALS[s.mode];
          const spot = SPOTS[s.spotIdx];
          const idealT = 0.92 + ((RIM_X - spot.x) / 680) * 0.28;
          const ideal = solveShotVelocity(spot.x + 24, GROUND_Y - 82, s.wind, idealT);
          const willMake = Math.random() < rival.accuracy;
          const jitterX = willMake ? (Math.random() - 0.5) * 16 : (Math.random() < 0.5 ? -1 : 1) * (46 + Math.random() * 44);
          const jitterY = willMake ? (Math.random() - 0.5) * 18 : (Math.random() - 0.5) * 45;
          launchBall(ideal.vx + jitterX, ideal.vy + jitterY, true);
        }
      }

      // Fixed sub-step ball physics (4x substeps for rock-solid rim collision)
      if (s.ballActive) {
        s.ballAge += dt;
        const sub = 4;
        const sdt = dt / sub;
        const ax = s.wind * WIND_ACCEL;

        for (let step = 0; step < sub; step++) {
          s.ballPrevY = s.ballY;
          s.ballVx += ax * sdt;
          s.ballVy += GRAVITY * sdt;
          s.ballX += s.ballVx * sdt;
          s.ballY += s.ballVy * sdt;
          s.ballRot += s.ballVx * 0.014 * sdt;

          // Backboard face collision
          if (
            s.ballX + BALL_R > BOARD_X &&
            s.ballX - BALL_R < BOARD_X + 14 &&
            s.ballY + BALL_R > BOARD_TOP &&
            s.ballY - BALL_R < BOARD_BOTTOM &&
            s.ballVx > 0
          ) {
            s.ballX = BOARD_X - BALL_R;
            s.ballVx = -s.ballVx * 0.62;
            s.ballVy *= 0.88;
            s.ballTouchedBoard = true;
            s.backboardFlash = 1;
            audioRef.current?.playBackboard(Math.abs(s.ballVx) / 420);
          }

          // Front & Back Rim Pin Circle Collisions
          for (const pinX of [RIM_LEFT_X, RIM_RIGHT_X]) {
            const dx = s.ballX - pinX;
            const dy = s.ballY - RIM_Y;
            const minD = BALL_R + 4;
            const d = Math.hypot(dx, dy);
            if (d > 0.001 && d < minD) {
              const nx = dx / d;
              const ny = dy / d;
              s.ballX = pinX + nx * minD;
              s.ballY = RIM_Y + ny * minD;
              const vn = s.ballVx * nx + s.ballVy * ny;
              if (vn < 0) {
                s.ballVx -= 1.62 * vn * nx;
                s.ballVy -= 1.62 * vn * ny;
                s.ballVx *= 0.86;
                s.ballVy *= 0.86;
                s.ballTouchedRim = true;
                s.shake = Math.max(s.shake, 0.25);
                audioRef.current?.playRimClank(Math.abs(vn) / 380);
              }
            }
          }

          // Clean scoring trigger: downward pass through rim plane
          if (
            !s.ballScored &&
            s.ballPrevY <= RIM_Y &&
            s.ballY > RIM_Y &&
            s.ballVy > 0 &&
            s.ballX > RIM_LEFT_X + 4 &&
            s.ballX < RIM_RIGHT_X - 4
          ) {
            s.ballScored = true;
            const isRival = s.mode !== 'shootout_60s' && s.duelTurn === 'rival';
            const spot = SPOTS[s.spotIdx];
            const isSwish = !s.ballTouchedRim && !s.ballTouchedBoard;
            const isBank = !s.ballTouchedRim && s.ballTouchedBoard;

            // Net whip & funnel slowdown
            s.ballVx *= 0.32;
            s.ballVy *= 0.65;
            s.netVel = (s.ballVx > 0 ? 1 : -1) * (isSwish ? 8.5 : 5.5);
            s.netStretch = isSwish ? 1 : 0.65;
            s.crowdCheer = 1;
            s.shake = isSwish ? 0.52 : 0.26;

            if (isRival) {
              s.rivalScore += spot.points;
              audioRef.current?.playScore();
              pushCallout(`对手命中 +${spot.points}`, '#fca5a5');
              spawnBurst(RIM_X, RIM_Y + 12, '#f87171', 14);
            } else {
              s.makes += 1;
              s.streak += 1;
              s.maxStreak = Math.max(s.maxStreak, s.streak);
              if (isSwish) s.swishes += 1;

              let pts = spot.points;
              if (isSwish) pts += 1;
              if (s.ballMoneyball) pts *= 2;
              if (s.ballOnFire) pts = Math.round(pts * 1.5);
              s.score += pts;

              if (isSwish) {
                audioRef.current?.playSwish(s.streak >= 3, s.ballMoneyball);
                pushCallout(
                  s.ballMoneyball ? `花球空心 +${pts}!` : `空心 SWISH +${pts}`,
                  s.streak >= 3 ? '#fb923c' : '#fde047',
                  RIM_X - 28,
                  RIM_Y - 38,
                  s.streak >= 3 ? `🔥 ${s.streak} 连中手感发烫` : isBank ? '打板得分' : undefined,
                );
                spawnBurst(RIM_X, RIM_Y + 8, '#fbbf24', 24, 'confetti');
                s.particles.push({
                  x: RIM_X,
                  y: RIM_Y + 10,
                  vx: 0,
                  vy: 0,
                  life: 0.45,
                  maxLife: 0.45,
                  size: 38,
                  color: s.streak >= 3 ? '#f97316' : '#fde047',
                  kind: 'ring',
                });
              } else {
                audioRef.current?.playScore();
                pushCallout(isBank ? `漂亮打板 +${pts}` : `命中 +${pts}`, '#86efac');
                spawnBurst(RIM_X, RIM_Y + 10, '#34d399', 14);
              }

              if (s.streak === 3) {
                onActivityUpdate(`球场 ${s.streak} 连中手感发烫 🔥`, s.streak);
              }
            }
            syncHud();
          }

          // Floor bounce
          if (s.ballY + BALL_R > GROUND_Y + 4) {
            s.ballY = GROUND_Y + 4 - BALL_R;
            if (Math.abs(s.ballVy) > 130) {
              s.ballVy = -s.ballVy * 0.56;
              s.ballVx *= 0.82;
              audioRef.current?.playBounce(Math.abs(s.ballVy) / 500);
            } else {
              s.ballVy = 0;
              s.ballVx *= 0.9;
            }
          }
        }

        s.ballTrail.push({ x: s.ballX, y: s.ballY });
        if (s.ballTrail.length > (s.ballOnFire ? 18 : 11)) s.ballTrail.shift();
        if (s.ballOnFire && Math.random() < 0.75) {
          s.particles.push({
            x: s.ballX + (Math.random() - 0.5) * 10,
            y: s.ballY + (Math.random() - 0.5) * 10,
            vx: -s.ballVx * 0.08 + (Math.random() - 0.5) * 35,
            vy: -30 - Math.random() * 55,
            life: 0.32,
            maxLife: 0.32,
            size: 6 + Math.random() * 4,
            color: Math.random() < 0.5 ? '#fb923c' : '#fde047',
            kind: 'flame',
          });
        }

        const outOfBounds = s.ballX > COURT_W + 40 || s.ballX < -40 || s.ballAge > 2.85;
        const settledOnFloor = s.ballAge > 0.75 && s.ballY > GROUND_Y - BALL_R - 4 && Math.abs(s.ballVy) < 90;
        const finishedMake = s.ballScored && s.ballY > RIM_Y + 135;

        if (outOfBounds || settledOnFloor || finishedMake) {
          const made = s.ballScored;
          s.ballActive = false;
          if (!made && !(s.mode !== 'shootout_60s' && s.duelTurn === 'rival')) {
            pushCallout(s.ballTouchedRim ? '差一点打铁' : '偏出篮筐', '#94a3b8', RIM_X - 30, RIM_Y - 24);
          }
          stepShotResolution(s, made);
        }
      }

      // Decay juice animations
      if (s.shooterJump > 0) {
        s.shooterJump = Math.min(1, s.shooterJump + dt * 2.8);
        if (s.shooterJump >= 1) s.shooterJump = 0;
      }
      // Spring net physics
      s.netVel += (-36 * s.netSwing - 5.5 * s.netVel) * dt;
      s.netSwing += s.netVel * dt;
      s.netStretch = Math.max(0, s.netStretch - dt * 2.2);
      s.backboardFlash = Math.max(0, s.backboardFlash - dt * 3.5);
      s.crowdCheer = Math.max(0, s.crowdCheer - dt * 0.85);
      s.shake = Math.max(0, s.shake - dt * 2.8);

      for (let i = s.particles.length - 1; i >= 0; i--) {
        const p = s.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          s.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.kind !== 'flame' && p.kind !== 'ring') p.vy += 420 * dt;
      }
      for (let i = s.callouts.length - 1; i >= 0; i--) {
        s.callouts[i].life -= dt;
        if (s.callouts[i].life <= 0) s.callouts.splice(i, 1);
      }

      // Render Canvas
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const tw = Math.round(COURT_W * dpr);
        const th = Math.round(COURT_H * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const spot = SPOTS[s.spotIdx];
        const isRivalTurn = s.mode !== 'shootout_60s' && s.duelTurn === 'rival';
        const rival = s.mode !== 'shootout_60s' ? RIVALS[s.mode] : null;

        let aimPreview: Array<{ x: number; y: number }> = [];
        let charge = 0;
        if (s.phase === 'playing' && !s.ballActive && !isRivalTurn) {
          if (s.dragOrigin && s.dragCurrent) {
            const vel = computeDragVelocity(s.dragOrigin, s.dragCurrent);
            if (vel) {
              aimPreview = buildAimPreview(vel.vx, vel.vy, spot.x, s.wind);
              charge = Math.min(1, Math.hypot(s.dragOrigin.x - s.dragCurrent.x, s.dragOrigin.y - s.dragCurrent.y) / 200);
            }
          } else if (s.spaceHolding) {
            const vel = computeSpaceVelocity(s.spaceCharge, spot.x, s.wind);
            aimPreview = buildAimPreview(vel.vx, vel.vy, spot.x, s.wind);
            charge = s.spaceCharge;
          }
        }

        renderStreetballScene(ctx, {
          timeOfDay: atmoRef.current.timeOfDay,
          weather: atmoRef.current.weather,
          elapsed: s.elapsed,
          wind: s.wind,
          shooterX: spot.x,
          shooterJump: s.shooterJump,
          shooterCharge: charge,
          shooterJersey: isRivalTurn && rival ? rival.jersey : '#ea580c',
          shooterLabel: isRivalTurn && rival ? rival.name : displayName.slice(0, 6),
          isRivalTurn,
          spotLabel: spot.label,
          spotPoints: spot.points,
          moneyball: !isRivalTurn && s.mode === 'shootout_60s' && (s.shotsTaken + 1) % 5 === 0,
          onFire: !isRivalTurn && s.streak >= 3,
          streak: s.streak,
          ball: {
            x: s.ballX,
            y: s.ballY,
            vx: s.ballVx,
            vy: s.ballVy,
            rot: s.ballRot,
            active: s.ballActive,
            moneyball: s.ballMoneyball,
            onFire: s.ballOnFire,
            trail: s.ballTrail,
          },
          aimPreview,
          dragOrigin: s.dragOrigin,
          dragCurrent: s.dragCurrent,
          netSwing: s.netSwing,
          netStretch: s.netStretch,
          backboardFlash: s.backboardFlash,
          crowdCheer: s.crowdCheer,
          shake: s.shake,
          particles: s.particles,
          callouts: s.callouts,
        });
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [displayName, finishGame, launchBall, onActivityUpdate, syncHud]);

  const isDuel = mode !== 'shootout_60s';
  const activeRival = isDuel ? RIVALS[mode] : null;
  const windDir = Math.abs(hud.wind) < 0.08 ? '微风平稳' : hud.wind > 0 ? `顺风 +${(hud.wind * 5).toFixed(1)}` : `逆风 ${(hud.wind * 5).toFixed(1)}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#060913] p-3 sm:p-5">
      <div className="relative w-full max-w-[1040px] rounded-2xl overflow-hidden bg-slate-950/95 border border-amber-500/40 shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col">
        {/* Top Frosted Gold HUD */}
        <div className="h-12 px-4 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 border-b border-amber-500/25 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-base">🏀</span>
            <span className="font-bold text-amber-200 tracking-wide">B5 街角篮球场</span>
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
              <Wind className="w-3 h-3 text-sky-300" />
              {windDir}
            </span>
            {hud.streak >= 3 && phase === 'playing' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-500/25 border border-orange-400 text-orange-200 font-bold animate-pulse">
                <Flame className="w-3.5 h-3.5 text-orange-400" />
                ON FIRE ×1.5 ({hud.streak}连)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/45 text-amber-200 font-semibold">
              <Coins className="w-3.5 h-3.5 text-amber-300" />¥{pocketCash}
            </span>
            <button
              type="button"
              onClick={() => setShowBoard((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition ${
                showBoard
                  ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>社区榜</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                if (audioRef.current) audioRef.current.muted = next;
              }}
              className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white"
              title={muted ? '开启球场音效' : '静音球场音效'}
            >
              {muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-emerald-300" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 hover:border-rose-500/60 text-slate-200 transition"
              title="ESC 返回街区"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">离开球场</span>
            </button>
          </div>
        </div>

        {/* Main Painterly Canvas Stage */}
        <div className="relative w-full aspect-[960/560] bg-slate-950 select-none overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="w-full h-full block touch-none cursor-crosshair"
          />

          {/* Live Scoreboard Overlay during Play */}
          {phase === 'playing' && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-3 px-4 py-2 rounded-2xl bg-slate-950/80 backdrop-blur-md border border-amber-500/35 shadow-xl text-xs">
              {!isDuel ? (
                <>
                  <div className="text-center min-w-[64px]">
                    <div className="text-[10px] text-slate-400">得分</div>
                    <div className="text-2xl font-black text-amber-300 leading-none font-mono">{hud.score}</div>
                  </div>
                  <div className="h-8 w-px bg-slate-700" />
                  <div className="text-center min-w-[64px]">
                    <div className="text-[10px] text-slate-400">倒计时</div>
                    <div
                      className={`text-2xl font-black leading-none font-mono ${
                        hud.timeLeft <= 10 ? 'text-rose-400 animate-pulse' : 'text-white'
                      }`}
                    >
                      {hud.timeLeft}s
                    </div>
                  </div>
                  <div className="h-8 w-px bg-slate-700" />
                  <div className="text-center min-w-[84px]">
                    <div className="text-[10px] text-slate-400">当前点位</div>
                    <div className="font-bold text-amber-100">
                      {hud.spotLabel} · {hud.spotPoints}分
                    </div>
                    {hud.moneyball && (
                      <div className="text-[10px] text-amber-300 font-bold">★ 金色花球 2×</div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-right min-w-[88px]">
                    <div className="text-[10px] text-amber-200 font-semibold">{displayName}</div>
                    <div className="text-2xl font-black text-amber-300 leading-none font-mono">{hud.score}</div>
                    <div className="flex justify-end gap-1 mt-1">
                      {hud.playerDots.map((d, i) => (
                        <span
                          key={i}
                          className={`w-2 h-2 rounded-full ${
                            d === true ? 'bg-emerald-400' : d === false ? 'bg-rose-500' : 'bg-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-center">
                    <div className="text-[10px] text-slate-400">
                      {hud.duelRound > 5 ? '黄金加赛' : `第 ${hud.duelRound} / 5 轮`}
                    </div>
                    <div className="text-[11px] font-bold text-amber-200">
                      {hud.duelTurn === 'player' ? '轮到你出手' : `${activeRival?.name} 投篮中`}
                    </div>
                  </div>
                  <div className="text-left min-w-[88px]">
                    <div className="text-[10px] text-rose-300 font-semibold">{activeRival?.name}</div>
                    <div className="text-2xl font-black text-rose-300 leading-none font-mono">{hud.rivalScore}</div>
                    <div className="flex gap-1 mt-1">
                      {hud.rivalDots.map((d, i) => (
                        <span
                          key={i}
                          className={`w-2 h-2 rounded-full ${
                            d === true ? 'bg-emerald-400' : d === false ? 'bg-rose-500' : 'bg-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Control Hint Pill — auto-hides after first shot so court stays unobstructed */}
          {phase === 'playing' && hud.shotsTaken === 0 && (
            <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-slate-950/82 border border-slate-700/80 text-[10px] sm:text-xs text-slate-300 whitespace-nowrap max-w-[94%] truncate">
              <span className="text-amber-300 font-semibold">按住向后拖拽</span> 瞄准出手，或按住{' '}
              <kbd className="px-1 rounded bg-slate-800 text-amber-200">Space</kbd> 蓄力 · 空心 +1 分
            </div>
          )}

          {/* Lobby Mode Selector Overlay */}
          {phase === 'lobby' && (
            <div className="absolute inset-0 bg-slate-950/72 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
              <div className="w-full max-w-2xl my-auto rounded-2xl bg-slate-900/95 border border-amber-500/40 p-3.5 sm:p-5 shadow-2xl space-y-3 sm:space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black text-amber-200 tracking-wide">
                      🏀 成都烟火社区 · B5 街角篮球场
                    </h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      拖拽拉弓瞄准或按住空格蓄力，结合风向与空心手感连击挣取「烟火零花钱」！
                    </p>
                  </div>
                  <div className="text-right text-xs text-slate-400 shrink-0">
                    当前模式个人最佳
                    <div className="text-base font-black text-amber-300 font-mono">{personalBest} 分</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* 60s Shootout Card */}
                  <button
                    type="button"
                    onClick={() => startGame('shootout_60s')}
                    className="group text-left p-4 rounded-xl bg-gradient-to-br from-orange-950/80 via-slate-900 to-slate-900 border border-orange-500/50 hover:border-amber-400 transition shadow-lg"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-black text-amber-200 group-hover:text-amber-100">
                        ⏱️ 60 秒街球三分大赛
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                        ¥6–¥55
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
                      5 点位动态轮换 + 室外微风 + 每第 5 球金色花球（2×）+ 3 连中进入 On Fire 火焰模式！
                    </p>
                    <div className="mt-3 text-[11px] font-bold text-amber-300">点击立刻开打 →</div>
                  </button>

                  {/* 1v1 Streetball Duel Card */}
                  <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-700 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-black text-sky-200">🔥 街坊球王 1v1 斗牛</span>
                      <span className="text-[10px] text-slate-400">5 轮回合制 · 平分加赛</span>
                    </div>
                    <div className="space-y-1.5">
                      {(['duel_easy', 'duel_medium', 'duel_hard'] as const).map((k) => {
                        const r = RIVALS[k];
                        return (
                          <button
                            key={k}
                            type="button"
                            onClick={() => startGame(k)}
                            className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 hover:border-amber-400/60 transition text-left"
                          >
                            <div>
                              <span className="text-xs font-bold text-white">{r.name}</span>
                              <span className="ml-1.5 text-[10px] text-slate-400">{r.title}</span>
                            </div>
                            <span className="text-[11px] font-bold text-amber-300">
                              {r.badge} · 胜 ¥{r.rewardWin}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Post-Game Settlement Overlay */}
          {phase === 'finished' && (
            <div className="absolute inset-0 bg-slate-950/74 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
              <div className="w-full max-w-md my-auto rounded-2xl bg-slate-900/95 border border-amber-500/45 p-3.5 sm:p-5 shadow-2xl space-y-3 sm:space-y-4 text-center">
                <div>
                  {isDuel ? (
                    <h3 className="text-xl font-black text-amber-200">
                      {hud.score > hud.rivalScore ? '🏆 斗牛大胜！' : '💪 惜败一筹'}
                    </h3>
                  ) : (
                    <h3 className="text-xl font-black text-amber-200">🏀 终场哨响！</h3>
                  )}
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isDuel
                      ? `${displayName} ${hud.score} : ${hud.rivalScore} ${activeRival?.name}`
                      : `命中 ${hud.makes} / ${hud.shotsTaken} · 空心 ${hud.swishes} 球 · 最高 ${hud.maxStreak} 连中`}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                    <div className="text-[10px] text-slate-400">本局得分</div>
                    <div className="text-xl font-black text-white font-mono">{hud.score}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/45">
                    <div className="text-[10px] text-amber-200">挣得零花钱</div>
                    <div className="text-xl font-black text-amber-300 font-mono">
                      {submitting ? '...' : `+¥${settlement?.earnedCash ?? 0}`}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                    <div className="text-[10px] text-slate-400">个人最佳</div>
                    <div className="text-xl font-black text-sky-300 font-mono">
                      {settlement?.personalBest ?? personalBest}
                    </div>
                  </div>
                </div>

                {settlement?.isNewRecord && (
                  <div className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-200 text-xs font-bold">
                    🎉 恭喜刷新全社区榜首新纪录！
                  </div>
                )}
                {settlement?.highlightBroadcasted && (
                  <div className="text-[11px] text-emerald-300">
                    📱 路过街坊已经把你的高光战绩发到「烟火街坊一家亲」大群了！
                  </div>
                )}

                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => startGame(mode)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    再来一局
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      simRef.current.phase = 'lobby';
                      setPhase('lobby');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold text-xs transition"
                  >
                    切换赛制
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs transition"
                  >
                    返回街区
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Sliding Community Leaderboard Panel */}
          {showBoard && (
            <div className="absolute top-3 right-3 bottom-3 w-72 rounded-xl bg-slate-950/92 backdrop-blur-md border border-amber-500/35 p-3 flex flex-col shadow-2xl">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <span className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  社区排行榜
                </span>
                <button
                  type="button"
                  onClick={() => setShowBoard(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex gap-1 my-2">
                {(
                  [
                    ['shootout_60s', '60s三分'],
                    ['duel_easy', '初级'],
                    ['duel_medium', '中级'],
                    ['duel_hard', '大师'],
                  ] as Array<[StreetballMode, string]>
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setMode(k);
                      void refreshLeaderboard(k);
                    }}
                    className={`flex-1 py-1 rounded text-[10px] font-semibold transition ${
                      mode === k ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5 text-xs">
                {leaderboard.length === 0 ? (
                  <div className="text-center text-slate-500 py-8 text-[11px]">
                    暂无记录，快来拿下社区榜首！
                  </div>
                ) : (
                  leaderboard.map((row) => (
                    <div
                      key={`${row.rank}_${row.accountId}`}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 text-center font-black font-mono ${
                            row.rank === 1
                              ? 'text-amber-300'
                              : row.rank === 2
                                ? 'text-slate-300'
                                : row.rank === 3
                                  ? 'text-orange-400'
                                  : 'text-slate-500'
                          }`}
                        >
                          {row.rank}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate">{row.displayName}</div>
                          <div className="text-[10px] text-slate-400 truncate">{row.metricLabel}</div>
                        </div>
                      </div>
                      <span className="font-black text-amber-300 font-mono shrink-0">{row.score}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
