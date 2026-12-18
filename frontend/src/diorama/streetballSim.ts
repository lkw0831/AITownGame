export type StreetballMode =
  | 'shootout_60s'
  | 'three_point_contest'
  | 'duel_easy'
  | 'duel_medium'
  | 'duel_hard';
export type DuelMode = 'duel_easy' | 'duel_medium' | 'duel_hard';
export type StreetballPhase = 'lobby' | 'playing' | 'finished';
export type StreetballCameraMode = 'side' | 'oblique';
export type ContestBallStatus = 'pending' | 'money_pending' | 'hit' | 'money_hit' | 'miss';

export function isDuelMode(mode: StreetballMode): mode is DuelMode {
  return mode === 'duel_easy' || mode === 'duel_medium' || mode === 'duel_hard';
}

export const THREE_POINT_CONTEST_DURATION = 70;
export const THREE_POINT_CONTEST_MAX_SCORE = 34;

export const COURT_W = 960;
export const COURT_H = 560;
export const GROUND_Y = 472;
export const RIM_X = 784;
export const RIM_Y = 216;
export const RIM_HALF_W = 28;
export const RIM_LEFT_X = RIM_X - RIM_HALF_W;
export const RIM_RIGHT_X = RIM_X + RIM_HALF_W;
export const BOARD_X = 824;
export const BOARD_TOP = 122;
export const BOARD_BOTTOM = 244;
export const BALL_R = 16;

export const GRAVITY = 1080;
export const WIND_ACCEL = 190;
export const MAX_LAUNCH_SPEED = 1120;
export const MIN_LAUNCH_SPEED = 520;

export interface SpotSpec {
  label: string;
  x: number;
  points: number;
  /** Horizontal wing angle around east hoop in radians (positive = north side z < cz, negative = south side z > cz). */
  wingAngle: number;
}

export const SPOTS: readonly SpotSpec[] = [
  { label: '近距中投', x: 515, points: 2, wingAngle: 0.38 },
  { label: '罚球弧顶', x: 425, points: 2, wingAngle: 0 },
  { label: '北翼三分', x: 305, points: 3, wingAngle: 0.64 },
  { label: '南翼三分', x: 268, points: 3, wingAngle: -0.56 },
  { label: 'Logo 超远', x: 168, points: 4, wingAngle: 0.22 },
];

/** NBA Three-Point Contest: 5 full-arc racks (North Corner -> North Wing -> Top -> South Wing -> South Corner). */
export const THREE_POINT_RACKS: readonly SpotSpec[] = [
  { label: '北底角', x: 268, points: 1, wingAngle: 1.13 },
  { label: '北侧 45°', x: 256, points: 1, wingAngle: 0.59 },
  { label: '弧顶三分', x: 245, points: 1, wingAngle: 0 },
  { label: '南侧 45°', x: 256, points: 1, wingAngle: -0.56 },
  { label: '南底角', x: 268, points: 1, wingAngle: -1.08 },
];

export function getActiveSpots(mode: StreetballMode): readonly SpotSpec[] {
  return mode === 'three_point_contest' ? THREE_POINT_RACKS : SPOTS;
}

export function getActiveSpot(s: StreetballSimState): SpotSpec {
  const spots = getActiveSpots(s.mode);
  return spots[s.spotIdx] ?? spots[0];
}

export function isNextBallMoneyball(s: StreetballSimState): boolean {
  if (s.mode === 'three_point_contest') {
    return s.contestRackIdx === s.moneyRackIdx || s.contestBallInRack === 4;
  }
  if (s.mode === 'shootout_60s') {
    return (s.shotsTaken + 1) % 5 === 0;
  }
  return false;
}

export interface RivalSpec {
  name: string;
  title: string;
  jersey: string;
  jerseyHex: number;
  trimHex: number;
  shortsHex: number;
  number: string;
  accuracy: number;
  rewardWin: number;
  badge: string;
}

export const RIVALS: Record<DuelMode, RivalSpec> = {
  duel_easy: {
    name: '稳健老陈',
    title: '老炮擦板流',
    jersey: '#059669',
    jerseyHex: 0x059669,
    trimHex: 0xfef3c7,
    shortsHex: 0x064e3b,
    number: '11',
    accuracy: 0.48,
    rewardWin: 18,
    badge: '初级',
  },
  duel_medium: {
    name: '街球小凯',
    title: '飘逸跳投王',
    jersey: '#2563eb',
    jerseyHex: 0x2563eb,
    trimHex: 0x38bdf8,
    shortsHex: 0x1e3a8a,
    number: '7',
    accuracy: 0.66,
    rewardWin: 32,
    badge: '中级',
  },
  duel_hard: {
    name: '球王老莫',
    title: 'B5 传奇射手',
    jersey: '#dc2626',
    jerseyHex: 0xdc2626,
    trimHex: 0xfbbf24,
    shortsHex: 0x1c1917,
    number: '99',
    accuracy: 0.82,
    rewardWin: 48,
    badge: '大师',
  },
};

export interface StreetballCallout {
  id: number;
  text: string;
  sub?: string;
  /** 2D plane coordinates (mapped to 3D world & projected to screen). */
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface StreetballSimEvent {
  kind:
    | 'shoot'
    | 'backboard'
    | 'rim'
    | 'swish'
    | 'score'
    | 'bounce'
    | 'tick'
    | 'buzzer'
    | 'cheer'
    | 'miss'
    | 'streak3'
    | 'finished';
  intensity?: number;
  onFire?: boolean;
  moneyball?: boolean;
  isFinalTick?: boolean;
  isRival?: boolean;
  points?: number;
  rimPinX?: number;
  rimImpactVx?: number;
  rimImpactVy?: number;
  streak?: number;
}

export interface StreetballSimState {
  phase: StreetballPhase;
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
  // Three-Point Contest state (5 racks x 5 balls = 25 balls, 1 player-chosen full moneyball rack)
  moneyRackIdx: number;
  contestRackIdx: number;
  contestBallInRack: number;
  contestResults: ContestBallStatus[];
  // Duel turn state
  duelRound: number; // 1..5, >5 sudden death
  duelTurn: 'player' | 'rival';
  playerRoundResults: Array<boolean | null>;
  rivalRoundResults: Array<boolean | null>;
  rivalWaitTimer: number;
  // Ball physics (exact 2D shooting plane coordinates)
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
  ballWingAngle: number;
  // Aiming (drag or spacebar)
  dragOrigin: { x: number; y: number } | null;
  dragCurrent: { x: number; y: number } | null;
  spaceHolding: boolean;
  spaceCharge: number; // 0.08..1 ping-pong
  spaceDir: 1 | -1;
  // Juice
  shooterJump: number;
  shooterCelebrate: number;
  netSwing: number;
  netVel: number;
  netStretch: number;
  rimFlexX: number;
  rimFlexY: number;
  rimFlexVelX: number;
  rimFlexVelY: number;
  backboardFlash: number;
  crowdCheer: number;
  shake: number;
  nextCalloutId: number;
  callouts: StreetballCallout[];
}

function buildInitialContestResults(moneyRackIdx: number): ContestBallStatus[] {
  const out: ContestBallStatus[] = [];
  for (let rack = 0; rack < 5; rack++) {
    for (let b = 0; b < 5; b++) {
      out.push(rack === moneyRackIdx || b === 4 ? 'money_pending' : 'pending');
    }
  }
  return out;
}

export function createInitialSim(mode: StreetballMode, moneyRackIdx = 4): StreetballSimState {
  const clampedMoneyRack = Math.max(0, Math.min(4, Math.floor(moneyRackIdx)));
  const isContest = mode === 'three_point_contest';
  const duration = isContest ? THREE_POINT_CONTEST_DURATION : 60;
  return {
    phase: 'lobby',
    mode,
    elapsed: 0,
    startedAt: 0,
    timeLeft: duration,
    lastWholeSec: duration,
    score: 0,
    rivalScore: 0,
    shotsTaken: 0,
    makes: 0,
    swishes: 0,
    streak: 0,
    maxStreak: 0,
    spotIdx: isContest ? 0 : 1,
    wind: 0.12,
    moneyRackIdx: clampedMoneyRack,
    contestRackIdx: 0,
    contestBallInRack: 0,
    contestResults: buildInitialContestResults(clampedMoneyRack),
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
    ballWingAngle: 0,
    dragOrigin: null,
    dragCurrent: null,
    spaceHolding: false,
    spaceCharge: 0,
    spaceDir: 1,
    shooterJump: 0,
    shooterCelebrate: 0,
    netSwing: 0,
    netVel: 0,
    netStretch: 0,
    rimFlexX: 0,
    rimFlexY: 0,
    rimFlexVelX: 0,
    rimFlexVelY: 0,
    backboardFlash: 0,
    crowdCheer: 0,
    shake: 0,
    nextCalloutId: 1,
    callouts: [],
  };
}

/** Ideal parabolic launch velocity from (x0, y0) to (RIM_X, RIM_Y) given flight time T. */
export function solveShotVelocity(
  x0: number,
  y0: number,
  wind: number,
  flightTime: number,
): { vx: number; vy: number } {
  const ax = wind * WIND_ACCEL;
  const vx = (RIM_X - x0 - 0.5 * ax * flightTime * flightTime) / flightTime;
  const vy = (RIM_Y - 6 - y0 - 0.5 * GRAVITY * flightTime * flightTime) / flightTime;
  return { vx, vy };
}

/** Convert normalized drag vector (in 960x560 virtual pixels) into launch velocity. */
export function computeDragVelocity(
  origin: { x: number; y: number },
  cur: { x: number; y: number },
): { vx: number; vy: number } | null {
  let dx = origin.x - cur.x;
  let dy = origin.y - cur.y;
  if (dx < -18 && dy < -18) {
    dx = -dx;
    dy = -dy;
  }
  const dist = Math.hypot(dx, dy);
  if (dist < 14) return null;
  const power = Math.min(1, dist / 215);
  const speed = MIN_LAUNCH_SPEED + power * (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED);
  let ang = Math.atan2(dy, dx);
  ang = Math.max(-1.38, Math.min(-0.32, ang));
  return { vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed };
}

/** Spacebar charge -> launch velocity (wind shifts sweet spot so reading wind rewards skill). */
export function computeSpaceVelocity(
  charge: number,
  spotX: number,
  wind: number,
): { vx: number; vy: number } {
  const dist = RIM_X - (spotX + 24);
  const idealT = 0.84 + (dist / 650) * 0.32;
  const ideal = solveShotVelocity(spotX + 24, GROUND_Y - 82, 0, idealT);
  const sweet = 0.62 - wind * 0.08;
  const scale = 0.72 + (charge / Math.max(0.25, sweet)) * 0.28;
  return { vx: ideal.vx * scale, vy: ideal.vy * (0.94 + charge * 0.1) };
}

export function buildAimPreview(
  vx: number,
  vy: number,
  spotX: number,
  wind: number,
): Array<{ x: number; y: number; t: number }> {
  const pts: Array<{ x: number; y: number; t: number }> = [];
  const x0 = spotX + 24;
  const y0 = GROUND_Y - 82;
  const ax = wind * WIND_ACCEL;
  for (let i = 1; i <= 11; i++) {
    const t = i * 0.034;
    pts.push({
      x: x0 + vx * t + 0.5 * ax * t * t,
      y: y0 + vy * t + 0.5 * GRAVITY * t * t,
      t,
    });
  }
  return pts;
}

export function startSimGame(mode: StreetballMode, moneyRackIdx = 4): StreetballSimState {
  const next = createInitialSim(mode, moneyRackIdx);
  next.phase = 'playing';
  next.startedAt = Date.now();
  next.spotIdx = mode === 'three_point_contest' ? 0 : mode === 'shootout_60s' ? 1 : 2;
  next.wind = Number(((Math.random() - 0.5) * (mode === 'three_point_contest' ? 0.55 : 0.7)).toFixed(2));
  return next;
}

export function pushCallout(
  s: StreetballSimState,
  text: string,
  color: string,
  x = RIM_X - 24,
  y = RIM_Y - 36,
  sub?: string,
): void {
  s.callouts.push({
    id: s.nextCalloutId++,
    text,
    sub,
    x,
    y,
    life: 1.15,
    maxLife: 1.15,
    color,
  });
}

export function launchSimBall(
  s: StreetballSimState,
  vx: number,
  vy: number,
  isRival: boolean,
  events: StreetballSimEvent[],
): boolean {
  if (s.ballActive || s.phase !== 'playing') return false;
  const spot = getActiveSpot(s);
  const startX = spot.x + 24;
  const startY = GROUND_Y - 82;
  const isMoney = !isRival && isNextBallMoneyball(s);
  const isOnFire = !isRival && s.mode !== 'three_point_contest' && s.streak >= 3;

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
  s.ballWingAngle = spot.wingAngle;
  s.shooterJump = 0.02;
  if (!isRival) {
    s.shotsTaken += 1;
  }
  events.push({ kind: 'shoot' });
  return true;
}

function finishSimGame(s: StreetballSimState, events: StreetballSimEvent[]): void {
  if (s.phase === 'finished') return;
  s.phase = 'finished';
  s.spaceHolding = false;
  s.dragOrigin = null;
  s.dragCurrent = null;
  events.push({ kind: 'buzzer' });
  const isDuel = isDuelMode(s.mode);
  const playerWon = isDuel && s.score > s.rivalScore;
  if (playerWon || (!isDuel && s.score >= (s.mode === 'three_point_contest' ? 18 : 20))) {
    events.push({ kind: 'cheer' });
  }
  events.push({ kind: 'finished' });
}

function resolveShot(s: StreetballSimState, made: boolean, events: StreetballSimEvent[]): void {
  if (s.mode === 'three_point_contest') {
    if (!made) s.streak = 0;
    const flatIdx = s.contestRackIdx * 5 + s.contestBallInRack;
    if (flatIdx >= 0 && flatIdx < s.contestResults.length) {
      s.contestResults[flatIdx] = made ? (s.ballMoneyball ? 'money_hit' : 'hit') : 'miss';
    }
    s.contestBallInRack += 1;
    if (s.contestBallInRack >= 5) {
      s.contestBallInRack = 0;
      s.contestRackIdx += 1;
      if (s.contestRackIdx >= THREE_POINT_RACKS.length) {
        finishSimGame(s, events);
        return;
      }
      s.spotIdx = s.contestRackIdx;
      s.wind = Number(Math.max(-0.7, Math.min(0.7, (Math.random() - 0.5) * 1.1)).toFixed(2));
    }
    if (s.timeLeft <= 0) {
      finishSimGame(s, events);
    }
    return;
  }

  const isDuel = isDuelMode(s.mode);
  if (!isDuel) {
    if (!made) s.streak = 0;
    if (s.shotsTaken % 2 === 0) {
      s.spotIdx = (s.spotIdx + 1) % SPOTS.length;
      s.wind = Number(Math.max(-0.85, Math.min(0.85, (Math.random() - 0.5) * 1.4)).toFixed(2));
    }
    return;
  }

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
      finishSimGame(s, events);
      return;
    }
    s.duelRound += 1;
    s.duelTurn = 'player';
    s.spotIdx = (s.spotIdx + 1) % SPOTS.length;
    s.wind = Number(((Math.random() - 0.5) * 1.2).toFixed(2));
  }
}

/** Step simulation by dt seconds (returns audio/visual events emitted this frame). */
export function stepStreetballSim(s: StreetballSimState, dt: number): StreetballSimEvent[] {
  const events: StreetballSimEvent[] = [];
  s.elapsed += dt;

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

  if (s.phase === 'playing' && (s.mode === 'shootout_60s' || s.mode === 'three_point_contest')) {
    s.timeLeft = Math.max(0, s.timeLeft - dt);
    const whole = Math.ceil(s.timeLeft);
    if (whole !== s.lastWholeSec) {
      s.lastWholeSec = whole;
      if (whole <= 5 && whole > 0) events.push({ kind: 'tick', isFinalTick: whole === 1 });
    }
    if (s.timeLeft <= 0 && !s.ballActive) {
      finishSimGame(s, events);
    }
  }

  if (s.phase === 'playing' && isDuelMode(s.mode) && s.duelTurn === 'rival' && !s.ballActive) {
    s.rivalWaitTimer -= dt;
    if (s.rivalWaitTimer <= 0) {
      const rival = RIVALS[s.mode];
      const spot = getActiveSpot(s);
      const idealT = 0.92 + ((RIM_X - spot.x) / 680) * 0.28;
      const ideal = solveShotVelocity(spot.x + 24, GROUND_Y - 82, s.wind, idealT);
      const willMake = Math.random() < rival.accuracy;
      const jitterX = willMake
        ? (Math.random() - 0.5) * 16
        : (Math.random() < 0.5 ? -1 : 1) * (46 + Math.random() * 44);
      const jitterY = willMake ? (Math.random() - 0.5) * 18 : (Math.random() - 0.5) * 45;
      launchSimBall(s, ideal.vx + jitterX, ideal.vy + jitterY, true, events);
    }
  }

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
        events.push({ kind: 'backboard', intensity: Math.abs(s.ballVx) / 420 });
      }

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
            const impact = Math.abs(vn) / 380;
            s.ballVx -= 1.62 * vn * nx;
            s.ballVy -= 1.62 * vn * ny;
            s.ballVx *= 0.86;
            s.ballVy *= 0.86;
            s.ballTouchedRim = true;
            s.shake = Math.max(s.shake, 0.25);
            s.rimFlexVelX += -nx * Math.min(2.4, impact * 1.4);
            s.rimFlexVelY += -ny * Math.min(2.4, impact * 1.4);
            events.push({
              kind: 'rim',
              intensity: impact,
              rimPinX: pinX,
              rimImpactVx: s.ballVx,
              rimImpactVy: s.ballVy,
            });
          }
        }
      }

      if (
        !s.ballScored &&
        s.ballPrevY <= RIM_Y &&
        s.ballY > RIM_Y &&
        s.ballVy > 0 &&
        s.ballX > RIM_LEFT_X + 4 &&
        s.ballX < RIM_RIGHT_X - 4
      ) {
        s.ballScored = true;
        const isRival = isDuelMode(s.mode) && s.duelTurn === 'rival';
        const spot = getActiveSpot(s);
        const isSwish = !s.ballTouchedRim && !s.ballTouchedBoard;
        const isBank = !s.ballTouchedRim && s.ballTouchedBoard;

        s.ballVx *= 0.32;
        s.ballVy *= 0.65;
        s.netVel = (s.ballVx > 0 ? 1 : -1) * (isSwish ? 8.5 : 5.5);
        s.netStretch = isSwish ? 1 : 0.65;
        s.crowdCheer = 1;
        s.shooterCelebrate = 1;
        s.shake = isSwish ? 0.52 : 0.26;

        if (isRival) {
          s.rivalScore += spot.points;
          pushCallout(s, `对手命中 +${spot.points}`, '#fca5a5');
          events.push({ kind: 'score', isRival: true, points: spot.points });
        } else {
          s.makes += 1;
          s.streak += 1;
          s.maxStreak = Math.max(s.maxStreak, s.streak);
          if (isSwish) s.swishes += 1;

          let pts: number;
          if (s.mode === 'three_point_contest') {
            // Strict NBA 3-Point Contest scoring: 1pt normal, 2pt moneyball (max 34)
            pts = s.ballMoneyball ? 2 : 1;
          } else {
            pts = spot.points;
            if (isSwish) pts += 1;
            if (s.ballMoneyball) pts *= 2;
            if (s.ballOnFire) pts = Math.round(pts * 1.5);
          }
          s.score += pts;

          if (isSwish) {
            pushCallout(
              s,
              s.ballMoneyball ? `花球空心 +${pts}!` : `空心 SWISH +${pts}`,
              s.ballMoneyball ? '#fde047' : s.streak >= 3 ? '#fb923c' : '#fde047',
              RIM_X - 28,
              RIM_Y - 38,
              s.streak >= 3 ? `${s.streak} 连中` : undefined,
            );
            events.push({
              kind: 'swish',
              isRival: false,
              points: pts,
              onFire: s.mode !== 'three_point_contest' && s.streak >= 3,
              moneyball: s.ballMoneyball,
            });
          } else {
            pushCallout(
              s,
              s.ballMoneyball ? `花球命中 +${pts}` : isBank ? `漂亮打板 +${pts}` : `命中 +${pts}`,
              s.ballMoneyball ? '#fde047' : '#86efac',
            );
            events.push({ kind: 'score', isRival: false, points: pts });
          }

          if (s.streak === 3) {
            events.push({ kind: 'streak3', streak: s.streak });
          }
        }
      }

      if (s.ballY + BALL_R > GROUND_Y + 4) {
        s.ballY = GROUND_Y + 4 - BALL_R;
        if (Math.abs(s.ballVy) > 130) {
          s.ballVy = -s.ballVy * 0.56;
          s.ballVx *= 0.82;
          events.push({ kind: 'bounce', intensity: Math.abs(s.ballVy) / 500 });
        } else {
          s.ballVy = 0;
          s.ballVx *= 0.9;
        }
      }
    }

    const outOfBounds = s.ballX > COURT_W + 40 || s.ballX < -40 || s.ballAge > 2.85;
    const settledOnFloor = s.ballAge > 0.75 && s.ballY > GROUND_Y - BALL_R - 4 && Math.abs(s.ballVy) < 90;
    const finishedMake = s.ballScored && s.ballY > RIM_Y + 135;

    if (outOfBounds || settledOnFloor || finishedMake) {
      const made = s.ballScored;
      s.ballActive = false;
      if (!made && !(isDuelMode(s.mode) && s.duelTurn === 'rival')) {
        pushCallout(s, s.ballTouchedRim ? '差一点打铁' : '偏出篮筐', '#94a3b8', RIM_X - 30, RIM_Y - 24);
        events.push({ kind: 'miss' });
      }
      resolveShot(s, made, events);
    }
  }

  // Decay juice & spring animations
  if (s.shooterJump > 0) {
    s.shooterJump = Math.min(1, s.shooterJump + dt * 2.8);
    if (s.shooterJump >= 1) s.shooterJump = 0;
  }
  s.shooterCelebrate = Math.max(0, s.shooterCelebrate - dt * 1.35);

  s.netVel += (-36 * s.netSwing - 5.5 * s.netVel) * dt;
  s.netSwing += s.netVel * dt;
  s.netStretch = Math.max(0, s.netStretch - dt * 2.2);

  s.rimFlexVelX += (-140 * s.rimFlexX - 14 * s.rimFlexVelX) * dt;
  s.rimFlexVelY += (-140 * s.rimFlexY - 14 * s.rimFlexVelY) * dt;
  s.rimFlexX += s.rimFlexVelX * dt;
  s.rimFlexY += s.rimFlexVelY * dt;

  s.backboardFlash = Math.max(0, s.backboardFlash - dt * 3.5);
  s.crowdCheer = Math.max(0, s.crowdCheer - dt * 0.85);
  s.shake = Math.max(0, s.shake - dt * 2.8);

  for (let i = s.callouts.length - 1; i >= 0; i--) {
    s.callouts[i].life -= dt;
    if (s.callouts[i].life <= 0) s.callouts.splice(i, 1);
  }

  return events;
}
