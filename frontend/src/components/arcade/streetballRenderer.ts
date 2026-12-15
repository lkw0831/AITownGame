import type { DioramaTimeOfDay, DioramaWeather } from '../../diorama/dioramaPalette.js';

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

export interface BallRenderState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  active: boolean;
  moneyball: boolean;
  onFire: boolean;
  trail: Array<{ x: number; y: number }>;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'spark' | 'confetti' | 'flame' | 'ring';
}

export interface FloatingCallout {
  text: string;
  sub?: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface NetNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface StreetballSceneState {
  timeOfDay: DioramaTimeOfDay;
  weather: DioramaWeather;
  elapsed: number;
  wind: number; // -1..1
  shooterX: number;
  shooterJump: number; // 0..1
  shooterCharge: number; // 0..1
  shooterJersey: string;
  shooterLabel: string;
  isRivalTurn: boolean;
  spotLabel: string;
  spotPoints: number;
  moneyball: boolean;
  onFire: boolean;
  streak: number;
  ball: BallRenderState;
  aimPreview: Array<{ x: number; y: number }>;
  dragOrigin: { x: number; y: number } | null;
  dragCurrent: { x: number; y: number } | null;
  netSwing: number; // -1..1
  netStretch: number; // 0..1
  backboardFlash: number; // 0..1
  crowdCheer: number; // 0..1
  shake: number; // 0..1
  particles: Particle[];
  callouts: FloatingCallout[];
}

const SKY_THEMES: Record<
  DioramaTimeOfDay,
  { top: string; mid: string; horizon: string; building: string; buildingLit: string; ground: string; court: string; accent: string; night: boolean }
> = {
  dawn: {
    top: '#312e81',
    mid: '#c084fc',
    horizon: '#fdba74',
    building: '#3b3256',
    buildingLit: '#fef08a',
    ground: '#29253a',
    court: '#9a4f36',
    accent: '#fb923c',
    night: false,
  },
  day: {
    top: '#1d4ed8',
    mid: '#60a5fa',
    horizon: '#fde68a',
    building: '#475569',
    buildingLit: '#fffbeb',
    ground: '#334155',
    court: '#b4533c',
    accent: '#f59e0b',
    night: false,
  },
  dusk: {
    top: '#1e1b4b',
    mid: '#9d174d',
    horizon: '#fb923c',
    building: '#27203d',
    buildingLit: '#fde047',
    ground: '#1f1b2e',
    court: '#8c3f32',
    accent: '#f97316',
    night: true,
  },
  night: {
    top: '#090d1f',
    mid: '#172554',
    horizon: '#312e81',
    building: '#111827',
    buildingLit: '#facc15',
    ground: '#0f172a',
    court: '#6e3429',
    accent: '#f59e0b',
    night: true,
  },
};

const BUILDINGS = [
  { x: 18, w: 86, h: 168, roof: 'flat' },
  { x: 112, w: 112, h: 132, roof: 'gable' },
  { x: 236, w: 94, h: 186, roof: 'flat' },
  { x: 342, w: 124, h: 142, roof: 'gable' },
  { x: 478, w: 88, h: 164, roof: 'flat' },
  { x: 578, w: 118, h: 128, roof: 'gable' },
  { x: 708, w: 102, h: 174, roof: 'flat' },
  { x: 822, w: 128, h: 152, roof: 'gable' },
];

const SPECTATORS = [
  { x: 96, h: 42, color: '#f59e0b', phase: 0.4 },
  { x: 142, h: 46, color: '#38bdf8', phase: 1.7 },
  { x: 188, h: 39, color: '#fb7185', phase: 2.9 },
  { x: 644, h: 44, color: '#34d399', phase: 0.9 },
  { x: 690, h: 41, color: '#f472b6', phase: 2.2 },
];

export function renderStreetballScene(ctx: CanvasRenderingContext2D, s: StreetballSceneState): void {
  const theme = SKY_THEMES[s.timeOfDay];
  ctx.save();

  if (s.shake > 0.01) {
    const mag = s.shake * 7;
    ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
  }

  // 1. Painterly Sky Gradient
  const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  sky.addColorStop(0, theme.top);
  sky.addColorStop(0.56, theme.mid);
  sky.addColorStop(1, theme.horizon);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, COURT_W, COURT_H);

  // Sun or Crescent Moon + Stars
  if (s.timeOfDay === 'night') {
    ctx.fillStyle = 'rgba(255, 251, 235, 0.72)';
    for (let i = 0; i < 34; i++) {
      const sx = (i * 197 + 41) % COURT_W;
      const sy = (i * 83 + 19) % 190;
      const twinkle = 0.5 + 0.5 * Math.sin(s.elapsed * 2.2 + i);
      ctx.globalAlpha = 0.3 + twinkle * 0.6;
      ctx.beginPath();
      ctx.arc(sx, sy, (i % 3 === 0 ? 1.8 : 1.1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(146, 86, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.top;
    ctx.beginPath();
    ctx.arc(155, 80, 20, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const sunX = s.timeOfDay === 'dawn' ? 168 : s.timeOfDay === 'dusk' ? 700 : 240;
    const sunY = s.timeOfDay === 'day' ? 88 : 158;
    const glow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 115);
    glow.addColorStop(0, 'rgba(255, 247, 214, 0.92)');
    glow.addColorStop(0.35, 'rgba(253, 186, 116, 0.36)');
    glow.addColorStop(1, 'rgba(253, 186, 116, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 115, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft drifting clouds
  ctx.fillStyle = theme.night ? 'rgba(148, 163, 184, 0.12)' : 'rgba(255, 250, 240, 0.24)';
  for (let i = 0; i < 4; i++) {
    const cx = ((i * 270 + s.elapsed * (10 + s.wind * 18)) % (COURT_W + 220)) - 110;
    const cy = 62 + (i % 2) * 34;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 62, 16, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 34, cy - 6, 42, 14, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Distant Chengdu Neighborhood Skyline + Warm Lit Windows
  const skylineY = GROUND_Y - 38;
  for (let i = 0; i < BUILDINGS.length; i++) {
    const b = BUILDINGS[i];
    ctx.fillStyle = theme.building;
    ctx.fillRect(b.x, skylineY - b.h, b.w, b.h + 40);
    if (b.roof === 'gable') {
      ctx.beginPath();
      ctx.moveTo(b.x - 4, skylineY - b.h);
      ctx.lineTo(b.x + b.w / 2, skylineY - b.h - 22);
      ctx.lineTo(b.x + b.w + 4, skylineY - b.h);
      ctx.closePath();
      ctx.fill();
    }
    const cols = Math.max(2, Math.floor((b.w - 18) / 22));
    const rows = Math.max(3, Math.floor((b.h - 22) / 24));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lit = ((i * 7 + r * 5 + c * 3) % 5) !== 0;
        if (!theme.night && (r + c) % 3 !== 0) continue;
        ctx.fillStyle = lit ? theme.buildingLit : 'rgba(15, 23, 42, 0.38)';
        ctx.globalAlpha = theme.night ? (lit ? 0.72 : 0.3) : 0.25;
        ctx.fillRect(b.x + 11 + c * 22, skylineY - b.h + 14 + r * 24, 11, 13);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Distant warm neon Chengdu shop signs
  drawShopSign(ctx, 134, skylineY - 34, '老成都火锅', '#dc2626', '#fef3c7', theme.night);
  drawShopSign(ctx, 368, skylineY - 30, '云朵咖啡', '#0284c7', '#e0f2fe', theme.night);
  drawShopSign(ctx, 594, skylineY - 32, '竹韵茶社', '#059669', '#ecfdf5', theme.night);

  // Swaying Golden Ginkgo & Plane Trees (visually reflect wind!)
  const sway = Math.sin(s.elapsed * (1.9 + Math.abs(s.wind) * 2.2)) * (4 + Math.abs(s.wind) * 9) + s.wind * 11;
  drawGinkgoTree(ctx, 62, skylineY + 12, 46, sway, theme.night);
  drawGinkgoTree(ctx, 294, skylineY + 14, 38, sway * 0.85, theme.night);
  drawGinkgoTree(ctx, 534, skylineY + 16, 44, sway * 1.1, theme.night);
  drawGinkgoTree(ctx, 916, skylineY + 10, 50, sway * 0.9, theme.night);

  // Court Floodlights + Warm Cones at Dusk/Night
  drawFloodlight(ctx, 224, GROUND_Y - 26, theme.night);
  drawFloodlight(ctx, 738, GROUND_Y - 26, theme.night);

  // Chain-link court fence silhouette
  ctx.strokeStyle = theme.night ? 'rgba(148, 163, 184, 0.16)' : 'rgba(30, 41, 59, 0.18)';
  ctx.lineWidth = 1;
  const fenceTop = GROUND_Y - 98;
  ctx.beginPath();
  ctx.moveTo(0, fenceTop);
  ctx.lineTo(COURT_W, fenceTop);
  for (let x = 0; x < COURT_W; x += 28) {
    ctx.moveTo(x, fenceTop);
    ctx.lineTo(x + 28, GROUND_Y - 20);
    ctx.moveTo(x + 28, fenceTop);
    ctx.lineTo(x, GROUND_Y - 20);
  }
  ctx.stroke();

  // Animated sideline neighborhood spectators
  for (const sp of SPECTATORS) {
    const hop = s.crowdCheer > 0 ? Math.abs(Math.sin(s.elapsed * 14 + sp.phase)) * 14 * s.crowdCheer : Math.sin(s.elapsed * 2.2 + sp.phase) * 1.5;
    const baseY = GROUND_Y - 22 - hop;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.beginPath();
    ctx.roundRect(sp.x - 10, baseY - sp.h + 12, 20, sp.h - 10, 6);
    ctx.fill();
    ctx.fillStyle = sp.color;
    ctx.globalAlpha = 0.82;
    ctx.beginPath();
    ctx.roundRect(sp.x - 9, baseY - sp.h + 14, 18, sp.h * 0.48, 5);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.arc(sp.x, baseY - sp.h + 7, 7, 0, Math.PI * 2);
    ctx.fill();
    if (s.crowdCheer > 0.15) {
      ctx.strokeStyle = '#fed7aa';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sp.x - 8, baseY - sp.h + 20);
      ctx.lineTo(sp.x - 16, baseY - sp.h + 4);
      ctx.moveTo(sp.x + 8, baseY - sp.h + 20);
      ctx.lineTo(sp.x + 16, baseY - sp.h + 4);
      ctx.stroke();
    }
  }

  // 3. Perspective Chengdu Streetball Court Floor
  const floorGrad = ctx.createLinearGradient(0, GROUND_Y - 24, 0, COURT_H);
  floorGrad.addColorStop(0, theme.ground);
  floorGrad.addColorStop(0.18, theme.court);
  floorGrad.addColorStop(1, '#451a14');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, GROUND_Y - 24, COURT_W, COURT_H - (GROUND_Y - 24));

  // Painted teal free-throw key & crisp white FIBA lines
  ctx.fillStyle = theme.night ? 'rgba(15, 118, 110, 0.58)' : 'rgba(13, 148, 136, 0.65)';
  ctx.beginPath();
  ctx.moveTo(570, GROUND_Y - 12);
  ctx.lineTo(860, GROUND_Y - 12);
  ctx.lineTo(905, COURT_H);
  ctx.lineTo(525, COURT_H);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 251, 235, 0.72)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y - 12);
  ctx.lineTo(COURT_W, GROUND_Y - 12);
  ctx.moveTo(570, GROUND_Y - 12);
  ctx.lineTo(525, COURT_H);
  ctx.moveTo(860, GROUND_Y - 12);
  ctx.lineTo(905, COURT_H);
  ctx.stroke();

  // 3-point arc marker on floor
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(785, GROUND_Y + 34, 415, 42, 0, Math.PI * 0.95, Math.PI * 1.48);
  ctx.stroke();

  // Rain puddles / reflections on court floor when weather is puddles/rain
  if (s.weather === 'puddles' || s.weather === 'rain') {
    ctx.fillStyle = theme.night ? 'rgba(125, 211, 252, 0.16)' : 'rgba(186, 230, 253, 0.24)';
    ctx.beginPath();
    ctx.ellipse(270, GROUND_Y + 36, 95, 13, 0, 0, Math.PI * 2);
    ctx.ellipse(620, GROUND_Y + 46, 118, 15, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Spot marker glow under shooter
  const spotGlow = ctx.createRadialGradient(s.shooterX, GROUND_Y + 6, 4, s.shooterX, GROUND_Y + 6, 48);
  spotGlow.addColorStop(0, s.moneyball ? 'rgba(250, 204, 21, 0.55)' : 'rgba(249, 115, 22, 0.45)');
  spotGlow.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = spotGlow;
  ctx.beginPath();
  ctx.ellipse(s.shooterX, GROUND_Y + 6, 48, 12, 0, 0, Math.PI * 2);
  ctx.fill();

  // 4. Stanchion, Tempered Glass Backboard & Back Rim
  drawHoopStructure(ctx, s, 'back');

  // 5. Shooter Avatar
  drawShooter(ctx, s);

  // 6. Drag-Aim Preview Arc & Slingshot Handle
  if (!s.isRivalTurn && s.aimPreview.length > 1) {
    for (let i = 0; i < s.aimPreview.length; i++) {
      const p = s.aimPreview[i];
      const frac = 1 - i / s.aimPreview.length;
      ctx.fillStyle = s.onFire
        ? `rgba(251, 146, 60, ${0.22 + frac * 0.68})`
        : s.moneyball
          ? `rgba(250, 204, 21, ${0.22 + frac * 0.68})`
          : `rgba(255, 251, 235, ${0.18 + frac * 0.66})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2 + frac * 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (s.dragOrigin && s.dragCurrent) {
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(s.dragOrigin.x, s.dragOrigin.y);
    ctx.lineTo(s.dragCurrent.x, s.dragCurrent.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.85)';
    ctx.beginPath();
    ctx.arc(s.dragCurrent.x, s.dragCurrent.y, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Ball Trail & Basketball
  if (s.ball.active) {
    drawBall(ctx, s.ball);
  }

  // 8. Front Rim & Soft-Body Mesh Net (layered in front of the ball for crisp 3D depth!)
  drawHoopStructure(ctx, s, 'front');

  // 9. Particles (sparks, swish flames, confetti, rings)
  for (const p of s.particles) {
    const a = Math.max(0, p.life / p.maxLife);
    ctx.save();
    ctx.globalAlpha = a;
    if (p.kind === 'ring') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3 * a;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1.8 - a), 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'confetti') {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.life * 10);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + a * 0.7), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 10. Rain streaks synced with diorama weather
  if (s.weather === 'rain') {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.36)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < 65; i++) {
      const rx = ((i * 79 + s.elapsed * (120 + s.wind * 140)) % (COURT_W + 100)) - 50;
      const ry = ((i * 113 + s.elapsed * 540) % (GROUND_Y + 40)) - 20;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 4 + s.wind * 8, ry + 18);
    }
    ctx.stroke();
  }

  // 11. Floating Callouts (SWISH, ON FIRE, +3)
  for (const c of s.callouts) {
    const a = Math.min(1, (c.life / c.maxLife) * 1.6);
    const dy = (1 - c.life / c.maxLife) * 44;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = '900 28px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeText(c.text, c.x, c.y - dy);
    ctx.fillStyle = c.color;
    ctx.fillText(c.text, c.x, c.y - dy);
    if (c.sub) {
      ctx.font = '700 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.strokeText(c.sub, c.x, c.y - dy + 22);
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(c.sub, c.x, c.y - dy + 22);
    }
    ctx.restore();
  }

  // On Fire subtle golden vignette pulse
  if (s.onFire) {
    const pulse = 0.14 + Math.sin(s.elapsed * 8) * 0.05;
    const vig = ctx.createRadialGradient(COURT_W / 2, COURT_H / 2, 260, COURT_W / 2, COURT_H / 2, 560);
    vig.addColorStop(0, 'rgba(249, 115, 22, 0)');
    vig.addColorStop(1, `rgba(249, 115, 22, ${pulse})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, COURT_W, COURT_H);
  }

  ctx.restore();
}

function drawShopSign(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  bg: string,
  fg: string,
  night: boolean,
): void {
  ctx.save();
  ctx.globalAlpha = night ? 0.92 : 0.7;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, 74, 20, 4);
  ctx.fill();
  ctx.font = 'bold 10px "PingFang SC", sans-serif';
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 37, y + 10.5);
  ctx.restore();
}

function drawGinkgoTree(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  sway: number,
  night: boolean,
): void {
  ctx.fillStyle = night ? '#1f2937' : '#574231';
  ctx.fillRect(x - 5, y - radius * 1.4, 10, radius * 1.4);
  ctx.fillStyle = night ? '#713f12' : '#d97706';
  ctx.beginPath();
  ctx.arc(x + sway * 0.7, y - radius * 1.55, radius * 0.82, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = night ? '#854d0e' : '#f59e0b';
  ctx.beginPath();
  ctx.arc(x + sway - radius * 0.35, y - radius * 1.35, radius * 0.56, 0, Math.PI * 2);
  ctx.arc(x + sway + radius * 0.36, y - radius * 1.3, radius * 0.52, 0, Math.PI * 2);
  ctx.fill();
}

function drawFloodlight(ctx: CanvasRenderingContext2D, x: number, baseY: number, night: boolean): void {
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x, baseY);
  ctx.lineTo(x, 66);
  ctx.stroke();
  ctx.fillStyle = '#334155';
  ctx.fillRect(x - 16, 58, 32, 12);
  if (night) {
    ctx.fillStyle = '#fef9c3';
    ctx.fillRect(x - 13, 62, 26, 6);
    const cone = ctx.createLinearGradient(x, 68, x, baseY);
    cone.addColorStop(0, 'rgba(254, 240, 138, 0.24)');
    cone.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(x - 14, 68);
    ctx.lineTo(x + 14, 68);
    ctx.lineTo(x + 130, baseY);
    ctx.lineTo(x - 130, baseY);
    ctx.closePath();
    ctx.fill();
  }
}

function drawHoopStructure(ctx: CanvasRenderingContext2D, s: StreetballSceneState, layer: 'back' | 'front'): void {
  if (layer === 'back') {
    // Heavy steel stanchion post & angled neck
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(886, GROUND_Y + 4);
    ctx.lineTo(886, 174);
    ctx.lineTo(BOARD_X + 6, 198);
    ctx.stroke();

    // Base pad
    ctx.fillStyle = '#ea580c';
    ctx.beginPath();
    ctx.roundRect(871, GROUND_Y - 58, 30, 66, 6);
    ctx.fill();

    // Tempered glass backboard
    ctx.fillStyle =
      s.backboardFlash > 0.05
        ? `rgba(254, 243, 199, ${0.42 + s.backboardFlash * 0.4})`
        : 'rgba(226, 232, 240, 0.34)';
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(BOARD_X, BOARD_TOP, 12, BOARD_BOTTOM - BOARD_TOP, 3);
    ctx.fill();
    ctx.stroke();

    // Orange target square on backboard edge
    ctx.fillStyle = '#f97316';
    ctx.fillRect(BOARD_X - 1, 178, 5, 42);

    // Back bracket & back arc of rim
    ctx.strokeStyle = '#c2410c';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(RIM_RIGHT_X, RIM_Y);
    ctx.lineTo(BOARD_X, RIM_Y);
    ctx.stroke();

    ctx.strokeStyle = '#b91c1c';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(RIM_X, RIM_Y, RIM_HALF_W, 5, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
    return;
  }

  // Front layer: animated soft-body mesh net + front orange rim lip
  const netH = 54 + s.netStretch * 16;
  const swayPx = s.netSwing * 14;
  const topLeft = RIM_LEFT_X + 3;
  const topRight = RIM_RIGHT_X - 3;
  const botLeft = RIM_X - 16 + swayPx;
  const botRight = RIM_X + 16 + swayPx;
  const botY = RIM_Y + netH;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 251, 235, 0.88)';
  ctx.lineWidth = 1.9;
  const strands = 6;
  for (let i = 0; i <= strands; i++) {
    const t = i / strands;
    const tx = topLeft + (topRight - topLeft) * t;
    const bx = botLeft + (botRight - botLeft) * t;
    const mx = (tx + bx) / 2 + swayPx * 0.35;
    const my = RIM_Y + netH * 0.55;
    ctx.beginPath();
    ctx.moveTo(tx, RIM_Y + 2);
    ctx.quadraticCurveTo(mx, my, bx, botY);
    ctx.stroke();
  }
  // Diamond cross weave
  for (let row = 1; row <= 3; row++) {
    const rt = row / 4;
    const y = RIM_Y + netH * rt;
    const lx = topLeft + (botLeft - topLeft) * rt + swayPx * rt * 0.3;
    const rx = topRight + (botRight - topRight) * rt + swayPx * rt * 0.3;
    ctx.beginPath();
    ctx.moveTo(lx, y);
    ctx.lineTo(rx, y);
    ctx.stroke();
  }
  ctx.restore();

  // Front bright rim lip (on fire glows amber-gold!)
  ctx.strokeStyle = s.onFire ? '#fbbf24' : '#f97316';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(RIM_LEFT_X, RIM_Y);
  ctx.lineTo(RIM_RIGHT_X, RIM_Y);
  ctx.stroke();
}

function drawShooter(ctx: CanvasRenderingContext2D, s: StreetballSceneState): void {
  const x = s.shooterX;
  const jumpPx = Math.sin(s.shooterJump * Math.PI) * 34;
  const crouch = s.shooterCharge * 9;
  const feetY = GROUND_Y + 4 - jumpPx;

  // Ground contact shadow
  ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
  ctx.beginPath();
  ctx.ellipse(x, GROUND_Y + 6, 22 - jumpPx * 0.25, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  const hipY = feetY - 36 + crouch;
  const shoulderY = hipY - 34;
  const headY = shoulderY - 14;

  // Legs
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 6, hipY);
  ctx.lineTo(x - 10, feetY - 4);
  ctx.moveTo(x + 6, hipY);
  ctx.lineTo(x + 12, feetY - 4);
  ctx.stroke();

  // Sneakers
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(x - 15, feetY - 6, 13, 6);
  ctx.fillRect(x + 7, feetY - 6, 14, 6);

  // Jersey torso
  ctx.fillStyle = s.shooterJersey;
  ctx.beginPath();
  ctx.roundRect(x - 13, shoulderY, 26, 38, 7);
  ctx.fill();
  ctx.fillStyle = '#fef3c7';
  ctx.font = '900 13px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(s.isRivalTurn ? '99' : '23', x, shoulderY + 24);

  // Head
  ctx.fillStyle = '#fed7aa';
  ctx.beginPath();
  ctx.arc(x + 1, headY, 12, 0, Math.PI * 2);
  ctx.fill();
  // Headband
  ctx.fillStyle = s.isRivalTurn ? '#ef4444' : '#f59e0b';
  ctx.fillRect(x - 10, headY - 7, 22, 4);

  // Shooting arm (raises high on release!)
  const armAngle = s.shooterJump > 0.05 ? -1.15 : -0.35 - s.shooterCharge * 0.55;
  const handX = x + 6 + Math.cos(armAngle) * 28;
  const handY = shoulderY + 8 + Math.sin(armAngle) * 28;
  ctx.strokeStyle = '#fed7aa';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x + 6, shoulderY + 8);
  ctx.lineTo(handX, handY);
  ctx.stroke();

  // Hold ball in shooter's hand before release
  if (!s.ball.active) {
    drawBall(ctx, {
      x: handX + 7,
      y: handY - 6,
      vx: 0,
      vy: 0,
      rot: 0,
      active: true,
      moneyball: s.moneyball,
      onFire: s.onFire,
      trail: [],
    });
  }

  // Name & Spot badge underneath
  ctx.font = '700 12px "PingFang SC", sans-serif';
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.beginPath();
  ctx.roundRect(x - 48, GROUND_Y + 18, 96, 22, 11);
  ctx.fill();
  ctx.fillStyle = s.isRivalTurn ? '#fca5a5' : '#fde68a';
  ctx.textAlign = 'center';
  ctx.fillText(s.shooterLabel, x, GROUND_Y + 33);
}

function drawBall(ctx: CanvasRenderingContext2D, b: BallRenderState): void {
  // Motion / Flame Trail
  for (let i = 0; i < b.trail.length; i++) {
    const pt = b.trail[i];
    const frac = (i + 1) / b.trail.length;
    ctx.fillStyle = b.onFire
      ? `rgba(251, 146, 60, ${frac * 0.45})`
      : b.moneyball
        ? `rgba(250, 204, 21, ${frac * 0.34})`
        : `rgba(249, 115, 22, ${frac * 0.18})`;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, BALL_R * (0.35 + frac * 0.58), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.rot);

  // Sphere gradient
  const grad = ctx.createRadialGradient(-5, -5, 2, 0, 0, BALL_R);
  if (b.moneyball) {
    grad.addColorStop(0, '#fef08a');
    grad.addColorStop(0.55, '#f59e0b');
    grad.addColorStop(1, '#b91c1c');
  } else if (b.onFire) {
    grad.addColorStop(0, '#fef9c3');
    grad.addColorStop(0.5, '#fb923c');
    grad.addColorStop(1, '#c2410c');
  } else {
    grad.addColorStop(0, '#fdba74');
    grad.addColorStop(0.55, '#ea580c');
    grad.addColorStop(1, '#7c2d12');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, BALL_R, 0, Math.PI * 2);
  ctx.fill();

  // Crisp leather seams
  ctx.strokeStyle = b.moneyball ? 'rgba(120, 53, 15, 0.72)' : 'rgba(28, 25, 23, 0.68)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, BALL_R - 0.8, 0, Math.PI * 2);
  ctx.moveTo(-BALL_R, 0);
  ctx.lineTo(BALL_R, 0);
  ctx.moveTo(0, -BALL_R);
  ctx.lineTo(0, BALL_R);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(-BALL_R * 0.78, 0, BALL_R * 0.78, -0.85, 0.85);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(BALL_R * 0.78, 0, BALL_R * 0.78, Math.PI - 0.85, Math.PI + 0.85);
  ctx.stroke();
  ctx.restore();
}
