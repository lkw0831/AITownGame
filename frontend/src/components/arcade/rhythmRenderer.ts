import type { DioramaTimeOfDay, DioramaWeather } from '../../diorama/dioramaPalette.js';
import type { ChartNote, RhythmTheme } from './rhythmCharts.js';

export const STAGE_W = 960;
export const STAGE_H = 560;
export const HIGHWAY_W = 432;
export const HIGHWAY_X = (STAGE_W - HIGHWAY_W) / 2;
export const LANE_W = HIGHWAY_W / 4;
const JUDGE_Y = 468;
const APPROACH_SEC = 1.45; // time for a note to travel from top to judgment bar

export const LANE_COLORS = ['#fb7185', '#fbbf24', '#38bdf8', '#c084fc'] as const;
const LANE_KEYS = ['D', 'F', 'J', 'K'] as const;

export interface RhythmBurst {
  lane: number;
  life: number;
  maxLife: number;
  color: string;
}

interface RhythmSceneState {
  theme: RhythmTheme;
  timeOfDay: DioramaTimeOfDay;
  weather: DioramaWeather;
  elapsed: number;
  songTimeSec: number;
  bpm: number;
  notes: ChartNote[];
  lanePressed: [boolean, boolean, boolean, boolean];
  laneFlash: [number, number, number, number];
  bursts: RhythmBurst[];
  combo: number;
  fever: number; // 0..1
  feverActive: boolean;
  judgment: { text: string; color: string; life: number } | null;
}

const DANMAKU_LINES = [
  '今夜锦江晚风好温柔 ✨',
  '和街坊们一起听民谣太巴适咯',
  '成都的夜晚永远有烟火气 🎸',
  '愿幸福巷所有街坊岁岁平安',
  '这首弹得稳得很！全场荧光棒举起来',
];

export function renderRhythmScene(ctx: CanvasRenderingContext2D, s: RhythmSceneState): void {
  const beatPhase = ((s.songTimeSec * s.bpm) / 60) % 1;
  const beatPulse = Math.pow(Math.max(0, 1 - beatPhase * 2.2), 2);

  ctx.save();

  // 1. Rich Dual-Theme Chengdu Backdrop
  if (s.theme === 'plaza') {
    drawPlazaDanceBackdrop(ctx, s, beatPulse);
  } else {
    drawConcertFolkBackdrop(ctx, s, beatPulse);
  }

  // Live rain overlay if diorama weather is rain
  if (s.weather === 'rain') {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.24)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = 0; i < 55; i++) {
      const rx = ((i * 89 + s.elapsed * 90) % (STAGE_W + 60)) - 30;
      const ry = ((i * 103 + s.elapsed * 500) % (STAGE_H + 30)) - 15;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 4, ry + 16);
    }
    ctx.stroke();
  }

  // 2. Center Obsidian 4-Lane Rhythm Highway (high contrast so notes pop crisply!)
  const hwGrad = ctx.createLinearGradient(0, 0, 0, STAGE_H);
  hwGrad.addColorStop(0, 'rgba(7, 10, 22, 0.94)');
  hwGrad.addColorStop(1, 'rgba(12, 18, 34, 0.97)');
  ctx.fillStyle = hwGrad;
  ctx.fillRect(HIGHWAY_X, 0, HIGHWAY_W, STAGE_H);

  // Outer neon rails (blazing gold/magenta during FEVER!)
  const railColor = s.feverActive
    ? `hsl(${(s.elapsed * 180) % 360}, 95%, 65%)`
    : s.theme === 'plaza'
      ? '#f43f5e'
      : '#38bdf8';
  ctx.strokeStyle = railColor;
  ctx.lineWidth = s.feverActive ? 4.5 : 3;
  ctx.beginPath();
  ctx.moveTo(HIGHWAY_X, 0);
  ctx.lineTo(HIGHWAY_X, STAGE_H);
  ctx.moveTo(HIGHWAY_X + HIGHWAY_W, 0);
  ctx.lineTo(HIGHWAY_X + HIGHWAY_W, STAGE_H);
  ctx.stroke();

  // Subtle lane dividers & active key light beams
  for (let lane = 0; lane < 4; lane++) {
    const lx = HIGHWAY_X + lane * LANE_W;
    if (lane > 0) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, STAGE_H);
      ctx.stroke();
    }
    const flash = Math.max(s.laneFlash[lane], s.lanePressed[lane] ? 0.55 : 0);
    if (flash > 0.01) {
      const beam = ctx.createLinearGradient(0, JUDGE_Y, 0, 120);
      beam.addColorStop(0, `${LANE_COLORS[lane]}77`);
      beam.addColorStop(1, `${LANE_COLORS[lane]}00`);
      ctx.fillStyle = beam;
      ctx.globalAlpha = flash;
      ctx.fillRect(lx + 2, 120, LANE_W - 4, JUDGE_Y - 120);
      ctx.globalAlpha = 1;
    }
  }

  // Scrolling beat grid lines
  const beatSec = 60 / s.bpm;
  const firstBeat = Math.floor(s.songTimeSec / beatSec);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  for (let b = firstBeat; b < firstBeat + 10; b++) {
    const bt = b * beatSec;
    const dt = bt - s.songTimeSec;
    if (dt < -0.1 || dt > APPROACH_SEC) continue;
    const y = JUDGE_Y * (1 - dt / APPROACH_SEC);
    ctx.beginPath();
    ctx.moveTo(HIGHWAY_X + 4, y);
    ctx.lineTo(HIGHWAY_X + HIGHWAY_W - 4, y);
    ctx.stroke();
  }

  // 3. Judgment Receptor Bar & Interactive Lane Keycaps (D / F / J / K)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(HIGHWAY_X, JUDGE_Y - 14, HIGHWAY_W, 28);
  ctx.strokeStyle = s.feverActive ? '#fde047' : 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(HIGHWAY_X, JUDGE_Y);
  ctx.lineTo(HIGHWAY_X + HIGHWAY_W, JUDGE_Y);
  ctx.stroke();

  for (let lane = 0; lane < 4; lane++) {
    const cx = HIGHWAY_X + lane * LANE_W + LANE_W / 2;
    const pressed = s.lanePressed[lane];
    ctx.fillStyle = pressed ? LANE_COLORS[lane] : 'rgba(30, 41, 59, 0.9)';
    ctx.strokeStyle = LANE_COLORS[lane];
    ctx.lineWidth = pressed ? 3 : 2;
    ctx.beginPath();
    ctx.roundRect(cx - 34, JUDGE_Y + 20, 68, 50, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = '900 20px ui-monospace, monospace';
    ctx.fillStyle = pressed ? '#0f172a' : '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(LANE_KEYS[lane], cx, JUDGE_Y + 46);
  }

  // 4. Falling Notes & Hold Ribbon Sliders
  for (const note of s.notes) {
    if (note.judged && note.kind === 'tap') continue;
    if (note.holdCompleted) continue;

    const headDt = note.timeSec - s.songTimeSec;
    const tailDt = note.endTimeSec - s.songTimeSec;
    if (headDt > APPROACH_SEC + 0.05 || tailDt < -0.25) continue;

    const laneX = HIGHWAY_X + note.lane * LANE_W;
    const headY = note.holding ? JUDGE_Y : JUDGE_Y * (1 - headDt / APPROACH_SEC);
    const tailY = JUDGE_Y * (1 - tailDt / APPROACH_SEC);
    const color = LANE_COLORS[note.lane];

    if (note.kind === 'hold' && tailY < headY) {
      const clampedTail = Math.max(0, tailY);
      const grad = ctx.createLinearGradient(0, clampedTail, 0, headY);
      grad.addColorStop(0, `${color}55`);
      grad.addColorStop(1, `${color}dd`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(laneX + 24, clampedTail, LANE_W - 48, Math.max(6, headY - clampedTail), 8);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    if (!note.judged || note.holding) {
      // Crisp glowing capsule note
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(laneX + 10, headY - 11, LANE_W - 20, 22, 9);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.roundRect(laneX + 18, headY - 6, LANE_W - 36, 6, 3);
      ctx.fill();
    }
  }

  // 5. Hit Burst Rings on Judgment Line
  for (const b of s.bursts) {
    const a = Math.max(0, b.life / b.maxLife);
    const cx = HIGHWAY_X + b.lane * LANE_W + LANE_W / 2;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 4 * a;
    ctx.beginPath();
    ctx.arc(cx, JUDGE_Y, 18 + (1 - a) * 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 6. Combo & Judgment Callout in Highway Upper Center
  if (s.combo >= 3) {
    const scale = 1 + beatPulse * 0.1;
    ctx.save();
    ctx.translate(STAGE_W / 2, 165);
    ctx.scale(scale, scale);
    ctx.font = '900 46px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.lineWidth = 6;
    ctx.strokeText(String(s.combo), 0, 0);
    ctx.fillStyle = s.feverActive ? '#fde047' : '#ffffff';
    ctx.fillText(String(s.combo), 0, 0);
    ctx.font = '800 12px "PingFang SC", sans-serif';
    ctx.fillStyle = s.feverActive ? '#fbbf24' : '#94a3b8';
    ctx.fillText(s.feverActive ? '🔥 FEVER COMBO ×1.25' : 'COMBO', 0, 20);
    ctx.restore();
  }

  if (s.judgment && s.judgment.life > 0) {
    const a = Math.min(1, s.judgment.life * 3.2);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = '900 28px ui-monospace, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.lineWidth = 5;
    ctx.strokeText(s.judgment.text, STAGE_W / 2, 355 - (0.5 - s.judgment.life) * 28);
    ctx.fillStyle = s.judgment.color;
    ctx.fillText(s.judgment.text, STAGE_W / 2, 355 - (0.5 - s.judgment.life) * 28);
    ctx.restore();
  }

  // 7. Vertical Fever Gauge on right side of Highway
  const fx = HIGHWAY_X + HIGHWAY_W + 14;
  const fy = 150;
  const fh = 290;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.strokeStyle = s.feverActive ? '#fde047' : 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(fx, fy, 14, fh, 7);
  ctx.fill();
  ctx.stroke();

  const fillH = Math.max(4, fh * s.fever);
  const fGrad = ctx.createLinearGradient(0, fy + fh, 0, fy);
  fGrad.addColorStop(0, '#38bdf8');
  fGrad.addColorStop(0.6, '#ec4899');
  fGrad.addColorStop(1, '#fde047');
  ctx.fillStyle = fGrad;
  ctx.beginPath();
  ctx.roundRect(fx + 2, fy + fh - fillH + 2, 10, Math.max(2, fillH - 4), 5);
  ctx.fill();

  ctx.restore();
}

const PLAZA_SKY_STOPS: Record<DioramaTimeOfDay, [string, string, string]> = {
  dawn: ['#312e81', '#fb923c', '#431407'],
  day: ['#0284c7', '#7dd3fc', '#92400e'],
  dusk: ['#4c1d95', '#ea580c', '#292524'],
  night: ['#1b0b28', '#4a1238', '#1c1917'],
};

const CONCERT_SKY_STOPS: Record<DioramaTimeOfDay, { stops: [string, string, string]; starAlpha: number; rayColor: string }> = {
  dawn: { stops: ['#1e3a8a', '#c084fc', '#9a3412'], starAlpha: 0.2, rayColor: 'rgba(253, 186, 116, 0.26)' },
  day: { stops: ['#0369a1', '#38bdf8', '#1e3a8a'], starAlpha: 0, rayColor: 'rgba(254, 249, 195, 0.26)' },
  dusk: { stops: ['#1e1b4b', '#9d174d', '#9a3412'], starAlpha: 0.45, rayColor: 'rgba(251, 146, 60, 0.28)' },
  night: { stops: ['#070b1e', '#1e1b4b', '#0f172a'], starAlpha: 1, rayColor: 'rgba(56, 189, 248, 0.22)' },
};

function drawPlazaDanceBackdrop(ctx: CanvasRenderingContext2D, s: RhythmSceneState, pulse: number): void {
  const [c0, c1, c2] = PLAZA_SKY_STOPS[s.timeOfDay];
  const bg = ctx.createLinearGradient(0, 0, 0, STAGE_H);
  bg.addColorStop(0, c0);
  bg.addColorStop(0.55, c1);
  bg.addColorStop(1, c2);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  // Pulsing warm spotlights on both wings
  for (const sx of [135, STAGE_W - 135]) {
    const g = ctx.createRadialGradient(sx, 260, 18, sx, 260, 170 + pulse * 35);
    g.addColorStop(0, s.feverActive ? 'rgba(253, 224, 71, 0.38)' : 'rgba(244, 63, 94, 0.28)');
    g.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, 260, 200, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hanging red & gold Chengdu night-market lanterns swaying across both wings!
  for (let side = 0; side < 2; side++) {
    const startX = side === 0 ? 14 : STAGE_W - 252;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(startX, 42);
    ctx.quadraticCurveTo(startX + 120, 74, startX + 238, 42);
    ctx.stroke();

    for (let i = 0; i < 4; i++) {
      const lx = startX + 30 + i * 58;
      const ly = 56 + Math.sin((i / 3) * Math.PI) * 14;
      const sway = Math.sin(s.elapsed * 2.4 + i) * 5;
      const glowR = 22 + pulse * 10;
      const lg = ctx.createRadialGradient(lx + sway, ly + 18, 4, lx + sway, ly + 18, glowR);
      lg.addColorStop(0, 'rgba(254, 240, 138, 0.85)');
      lg.addColorStop(0.5, 'rgba(239, 68, 68, 0.45)');
      lg.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx + sway, ly + 18, glowR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.ellipse(lx + sway, ly + 18, 12, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(lx + sway - 5, ly + 3, 10, 3);
      ctx.fillRect(lx + sway - 5, ly + 31, 10, 3);
    }
  }

  // Animated Dancing Neighborhood Aunties & Uncles on both wings (syncing to BPM!)
  const dancers = [
    { x: 75, y: 470, color: '#fb7185', phase: 0 },
    { x: 155, y: 455, color: '#fbbf24', phase: 0.5 },
    { x: 222, y: 482, color: '#34d399', phase: 1.0 },
    { x: 742, y: 482, color: '#38bdf8', phase: 0.3 },
    { x: 810, y: 455, color: '#f472b6', phase: 0.8 },
    { x: 886, y: 470, color: '#f59e0b', phase: 1.3 },
  ];
  const groove = Math.sin((s.songTimeSec * s.bpm * Math.PI) / 60);
  const energy = s.feverActive ? 1.5 : 1;

  for (const d of dancers) {
    const hop = Math.abs(groove) * 14 * energy;
    const tilt = Math.sin((s.songTimeSec * s.bpm * Math.PI) / 120 + d.phase) * 0.2;
    ctx.save();
    ctx.translate(d.x, d.y - hop);
    ctx.rotate(tilt);
    // Body
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.roundRect(-14, -64, 28, 42, 9);
    ctx.fill();
    // Head
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.arc(0, -78, 12, 0, Math.PI * 2);
    ctx.fill();
    // Dancing arms holding silk fans!
    const armWave = Math.sin((s.songTimeSec * s.bpm * Math.PI) / 60 + d.phase) * 18;
    ctx.strokeStyle = '#fed7aa';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-12, -52);
    ctx.lineTo(-32, -68 + armWave);
    ctx.moveTo(12, -52);
    ctx.lineTo(32, -68 - armWave);
    ctx.stroke();
    // Silk fan arc
    ctx.fillStyle = '#fda4af';
    ctx.beginPath();
    ctx.arc(34, -70 - armWave, 11, -1.2, 0.8);
    ctx.lineTo(34, -70 - armWave);
    ctx.fill();
    ctx.restore();
  }
}

function drawConcertFolkBackdrop(ctx: CanvasRenderingContext2D, s: RhythmSceneState, pulse: number): void {
  const theme = CONCERT_SKY_STOPS[s.timeOfDay];
  const bg = ctx.createLinearGradient(0, 0, 0, STAGE_H);
  bg.addColorStop(0, theme.stops[0]);
  bg.addColorStop(0.58, theme.stops[1]);
  bg.addColorStop(1, theme.stops[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  // Twinkling starry sky (scales smoothly with time of day)
  if (theme.starAlpha > 0) {
    ctx.fillStyle = '#fef9c3';
    for (let i = 0; i < 42; i++) {
      const sx = (i * 193 + 27) % STAGE_W;
      const sy = (i * 71 + 18) % 280;
      ctx.globalAlpha = theme.starAlpha * (0.25 + 0.65 * (0.5 + 0.5 * Math.sin(s.elapsed * 2.2 + i)));
      ctx.beginPath();
      ctx.arc(sx, sy, i % 4 === 0 ? 1.8 : 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Sweeping Concert Hall Spotlights on both wings
  for (let side = 0; side < 2; side++) {
    const bx = side === 0 ? 90 : STAGE_W - 90;
    const sway = Math.sin(s.elapsed * 0.9 + side * 2) * 55;
    const cone = ctx.createLinearGradient(bx, 0, bx + sway, STAGE_H);
    cone.addColorStop(0, s.feverActive ? 'rgba(192, 132, 252, 0.34)' : theme.rayColor);
    cone.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(bx - 16, 0);
    ctx.lineTo(bx + 16, 0);
    ctx.lineTo(bx + 135 + sway, STAGE_H);
    ctx.lineTo(bx - 135 + sway, STAGE_H);
    ctx.closePath();
    ctx.fill();
  }

  // Soft poetic Chengdu night-sky danmaku drifting across the wings
  ctx.font = '600 13px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  for (let i = 0; i < DANMAKU_LINES.length; i++) {
    const line = DANMAKU_LINES[i];
    const x = STAGE_W - (((s.elapsed * (32 + i * 6) + i * 240) % (STAGE_W + 340)) - 40);
    const y = 78 + i * 36;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(224, 242, 254, 0.55)' : 'rgba(245, 208, 254, 0.55)';
    ctx.fillText(line, x, y);
  }

  // Subtle glowing Chengdu Concert Hall arched glass skyline on both lower wings
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.beginPath();
  ctx.moveTo(0, 445);
  ctx.quadraticCurveTo(125, 348, 255, 445);
  ctx.lineTo(255, STAGE_H);
  ctx.lineTo(0, STAGE_H);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(STAGE_W - 255, 445);
  ctx.quadraticCurveTo(STAGE_W - 125, 348, STAGE_W, 445);
  ctx.lineTo(STAGE_W, STAGE_H);
  ctx.lineTo(STAGE_W - 255, STAGE_H);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = s.feverActive ? 'rgba(192, 132, 252, 0.55)' : 'rgba(56, 189, 248, 0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(8, 442);
  ctx.quadraticCurveTo(125, 354, 248, 442);
  ctx.moveTo(STAGE_W - 248, 442);
  ctx.quadraticCurveTo(STAGE_W - 125, 354, STAGE_W - 8, 442);
  ctx.stroke();

  // Swaying Audience Glowsticks along both lower wings
  const wave = Math.sin((s.songTimeSec * s.bpm * Math.PI) / 60);
  const stickCols = ['#38bdf8', '#c084fc', '#fde047', '#f472b6'];
  for (let i = 0; i < 12; i++) {
    const isLeft = i < 6;
    const x = isLeft ? 28 + i * 38 : STAGE_W - 220 + (i - 6) * 38;
    const y = 510 + (i % 2) * 14;
    const ang = wave * 0.48 + (i % 3) * 0.1;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.strokeStyle = stickCols[i % stickCols.length];
    ctx.lineWidth = 4.5 + pulse * 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -36);
    ctx.stroke();
    ctx.restore();
  }
}
