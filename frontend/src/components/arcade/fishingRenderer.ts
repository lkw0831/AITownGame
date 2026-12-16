import type { DioramaTimeOfDay, DioramaWeather } from '../../diorama/dioramaPalette.js';

export const LAKE_W = 960;
export const LAKE_H = 560;
export const HORIZON_Y = 205;
export const WATER_TOP_Y = 212;
export const PIER_EDGE_X = 210;

export type FishingPhase = 'idle' | 'charging' | 'casting' | 'waiting' | 'nibble' | 'bite' | 'fighting' | 'caught' | 'missed';
export type FishBehavior = 'calm' | 'sprint' | 'jump';

export interface FishShadow {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number; // 14..38
  phase: number;
  attracted: boolean;
}

export interface WaterRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
}

export interface SplashDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface FishingSceneState {
  timeOfDay: DioramaTimeOfDay;
  weather: DioramaWeather;
  elapsed: number;
  phase: FishingPhase;
  castPower: number; // 0..1
  bobberX: number;
  bobberY: number;
  bobberSubmerge: number; // 0..1
  bobberSplashY: number; // for flying cast arc
  rodBend: number; // 0..1
  tension: number; // 0..1
  fishDistance: number; // 0..1 (0 = landed at pier, 1 = escaped)
  fishBehavior: FishBehavior;
  fishJumpHeight: number; // 0..1 when leaping out of water
  fishBodyColor: string;
  shadows: FishShadow[];
  ripples: WaterRipple[];
  drops: SplashDrop[];
  shake: number;
  callout: { text: string; color: string; life: number; maxLife: number } | null;
}

const LAKE_THEMES: Record<
  DioramaTimeOfDay,
  {
    skyTop: string;
    skyBot: string;
    hills: string;
    waterTop: string;
    waterMid: string;
    waterDeep: string;
    shimmer: string;
    night: boolean;
  }
> = {
  dawn: {
    skyTop: '#4338ca',
    skyBot: '#fed7aa',
    hills: '#3f4968',
    waterTop: '#64748b',
    waterMid: '#2a5a68',
    waterDeep: '#163646',
    shimmer: 'rgba(253, 186, 116, 0.35)',
    night: false,
  },
  day: {
    skyTop: '#1d4ed8',
    skyBot: '#bae6fd',
    hills: '#3f6257',
    waterTop: '#2b8a8d',
    waterMid: '#155e6e',
    waterDeep: '#0d3b4c',
    shimmer: 'rgba(255, 255, 255, 0.28)',
    night: false,
  },
  dusk: {
    skyTop: '#1e1b4b',
    skyBot: '#fb923c',
    hills: '#312540',
    waterTop: '#6b475d',
    waterMid: '#263859',
    waterDeep: '#141e38',
    shimmer: 'rgba(251, 146, 60, 0.42)',
    night: true,
  },
  night: {
    skyTop: '#070b1a',
    skyBot: '#1e293b',
    hills: '#0f172a',
    waterTop: '#13273b',
    waterMid: '#0c1c2e',
    waterDeep: '#06101c',
    shimmer: 'rgba(250, 204, 21, 0.25)',
    night: true,
  },
};

const LOTUS_PADS = [
  { x: 520, y: 274, r: 22, flower: true },
  { x: 562, y: 286, r: 17, flower: false },
  { x: 696, y: 258, r: 25, flower: true },
  { x: 742, y: 276, r: 18, flower: false },
  { x: 814, y: 312, r: 26, flower: true },
  { x: 856, y: 332, r: 19, flower: false },
  { x: 618, y: 468, r: 24, flower: false },
  { x: 785, y: 454, r: 28, flower: true },
];

export function renderFishingScene(ctx: CanvasRenderingContext2D, s: FishingSceneState): void {
  const th = LAKE_THEMES[s.timeOfDay];
  ctx.save();
  if (s.shake > 0.01) {
    const m = s.shake * 6;
    ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
  }

  // 1. Sky backdrop
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_TOP_Y);
  sky.addColorStop(0, th.skyTop);
  sky.addColorStop(1, th.skyBot);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, LAKE_W, WATER_TOP_Y + 6);

  // Sun / Moon reflection anchor
  const orbX = s.timeOfDay === 'dusk' ? 680 : s.timeOfDay === 'night' ? 740 : 620;
  const orbY = s.timeOfDay === 'day' ? 76 : 112;
  if (s.timeOfDay === 'night') {
    ctx.fillStyle = 'rgba(254, 249, 195, 0.7)';
    for (let i = 0; i < 28; i++) {
      const sx = (i * 173 + 29) % LAKE_W;
      const sy = (i * 59 + 14) % 138;
      ctx.globalAlpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(s.elapsed * 2 + i));
      ctx.beginPath();
      ctx.arc(sx, sy, i % 3 === 0 ? 1.6 : 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(orbX, orbY, 20, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const glow = ctx.createRadialGradient(orbX, orbY, 8, orbX, orbY, 105);
    glow.addColorStop(0, 'rgba(255, 250, 224, 0.92)');
    glow.addColorStop(0.4, 'rgba(253, 186, 116, 0.35)');
    glow.addColorStop(1, 'rgba(253, 186, 116, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(orbX, orbY, 105, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Far Park Shore, Chengdu Lakeside Pavilion & Weeping Willows
  ctx.fillStyle = th.hills;
  ctx.beginPath();
  ctx.moveTo(0, WATER_TOP_Y);
  ctx.quadraticCurveTo(180, 154, 380, 178);
  ctx.quadraticCurveTo(610, 142, 820, 176);
  ctx.quadraticCurveTo(910, 164, LAKE_W, 182);
  ctx.lineTo(LAKE_W, WATER_TOP_Y + 6);
  ctx.closePath();
  ctx.fill();

  // Traditional Chinese lakeside pavilion silhouette on far bank
  drawPavilion(ctx, 785, WATER_TOP_Y - 10, th.night);

  // Far bank glowing amber lanterns
  for (const lx of [305, 455, 625, 875]) {
    ctx.fillStyle = '#334155';
    ctx.fillRect(lx - 1.5, WATER_TOP_Y - 36, 3, 36);
    if (th.night) {
      const lg = ctx.createRadialGradient(lx, WATER_TOP_Y - 36, 2, lx, WATER_TOP_Y - 36, 24);
      lg.addColorStop(0, 'rgba(253, 224, 71, 0.92)');
      lg.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lx, WATER_TOP_Y - 36, 24, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = th.night ? '#fef08a' : '#fbbf24';
    ctx.beginPath();
    ctx.arc(lx, WATER_TOP_Y - 36, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Swaying willow trees on far left/right banks
  drawWillow(ctx, 258, WATER_TOP_Y + 2, 1.0, s.elapsed, th.night);
  drawWillow(ctx, 515, WATER_TOP_Y + 4, 0.78, s.elapsed + 1.2, th.night);
  drawWillow(ctx, 910, WATER_TOP_Y + 2, 1.15, s.elapsed + 2.1, th.night);

  // 3. Layered Lake Water with Depth Gradient & Sun/Lantern Shimmer
  const water = ctx.createLinearGradient(0, WATER_TOP_Y, 0, LAKE_H);
  water.addColorStop(0, th.waterTop);
  water.addColorStop(0.42, th.waterMid);
  water.addColorStop(1, th.waterDeep);
  ctx.fillStyle = water;
  ctx.fillRect(0, WATER_TOP_Y, LAKE_W, LAKE_H - WATER_TOP_Y);

  // Animated shimmer ribbons under sun/moon
  ctx.fillStyle = th.shimmer;
  for (let i = 0; i < 14; i++) {
    const ry = WATER_TOP_Y + 12 + i * 20;
    const rw = Math.max(22, 105 - i * 4) + Math.sin(s.elapsed * 2.4 + i) * 18;
    const rx = orbX + Math.sin(s.elapsed * 1.7 + i * 0.9) * 16;
    ctx.globalAlpha = Math.max(0.08, 0.42 - i * 0.025);
    ctx.beginPath();
    ctx.roundRect(rx - rw / 2, ry, rw, 3.2, 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Gentle horizontal wave lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 12; i++) {
    const wy = WATER_TOP_Y + 28 + i * 27;
    const wx = ((i * 191 + s.elapsed * (14 + (i % 3) * 5)) % (LAKE_W + 160)) - 80;
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.quadraticCurveTo(wx + 42, wy - 3, wx + 84, wy);
    ctx.stroke();
  }

  // 4. Underwater Swimming Fish Shadows (cast near them for higher big-fish chance!)
  for (const sh of s.shadows) {
    const ang = Math.atan2(sh.vy, sh.vx);
    const tailWag = Math.sin(s.elapsed * 6.5 + sh.phase) * 0.28;
    ctx.save();
    ctx.translate(sh.x, sh.y);
    ctx.rotate(ang);
    ctx.fillStyle = sh.attracted ? 'rgba(15, 23, 42, 0.46)' : 'rgba(6, 20, 32, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0, 0, sh.size, sh.size * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    // Tail fin
    ctx.beginPath();
    ctx.moveTo(-sh.size * 0.85, 0);
    ctx.lineTo(-sh.size * 1.4, -sh.size * (0.34 + tailWag));
    ctx.lineTo(-sh.size * 1.4, sh.size * (0.34 - tailWag));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 5. Floating Lotus Pads & Pink Blossoms (Deep-Water Hotspots!)
  for (let i = 0; i < LOTUS_PADS.length; i++) {
    const lp = LOTUS_PADS[i];
    const bobY = Math.sin(s.elapsed * 1.6 + i) * 2;
    ctx.save();
    ctx.translate(lp.x, lp.y + bobY);
    ctx.fillStyle = th.night ? '#14532d' : '#15803d';
    ctx.beginPath();
    ctx.ellipse(0, 0, lp.r, lp.r * 0.56, 0, 0.25, Math.PI * 1.92);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (lp.flower) {
      ctx.fillStyle = '#f9a8d4';
      for (let p = 0; p < 5; p++) {
        ctx.beginPath();
        ctx.ellipse(Math.cos(p * 1.25) * 4, -4 + Math.sin(p * 1.25) * 2, 6, 3.2, p * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(0, -4, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 6. Expanding Water Ripples
  for (const r of s.ripples) {
    ctx.strokeStyle = r.color;
    ctx.globalAlpha = Math.max(0, r.alpha);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(r.x, r.y, r.radius, r.radius * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 7. Cast Aim Target Preview (during charging)
  if (s.phase === 'charging') {
    const targetX = 310 + s.castPower * 540;
    const targetY = 395 - s.castPower * 110;
    const pulse = 0.85 + Math.sin(s.elapsed * 9) * 0.15;
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.ellipse(targetX, targetY, 26 * pulse, 12 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 8. Foreground B9 Wooden Boardwalk Deck & Angler + Flexing Rod
  const rodTip = drawPierAndAngler(ctx, s, th.night);

  // 9. Fishing Line, Bobber, or Active Fighting Fish
  const hasLineInWater =
    s.phase === 'casting' ||
    s.phase === 'waiting' ||
    s.phase === 'nibble' ||
    s.phase === 'bite' ||
    s.phase === 'fighting';

  if (hasLineInWater) {
    const lineEndX = s.bobberX;
    const lineEndY = s.phase === 'casting' ? s.bobberSplashY : s.bobberY + s.bobberSubmerge * 12;

    // Catenary / Taut Fishing Line
    ctx.strokeStyle =
      s.phase === 'fighting' && s.tension > 0.78
        ? '#f87171'
        : s.phase === 'fighting'
          ? 'rgba(254, 240, 138, 0.85)'
          : 'rgba(226, 232, 240, 0.65)';
    ctx.lineWidth = s.phase === 'fighting' ? 1.8 : 1.25;
    const sag = s.phase === 'fighting' ? (1 - s.tension) * 28 : 34;
    const midX = (rodTip.x + lineEndX) * 0.5;
    const midY = (rodTip.y + lineEndY) * 0.5 + sag;
    ctx.beginPath();
    ctx.moveTo(rodTip.x, rodTip.y);
    ctx.quadraticCurveTo(midX, midY, lineEndX, lineEndY);
    ctx.stroke();

    if (s.phase === 'fighting') {
      drawFightingFish(ctx, s);
    } else {
      // Classic Red-White Bobber
      const by = lineEndY + Math.sin(s.elapsed * 3.8) * (s.phase === 'nibble' ? 5 : 2);
      ctx.save();
      ctx.translate(lineEndX, by);
      // Glowing antenna tip (visible at night too!)
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(0, 6);
      ctx.stroke();
      // Red upper dome
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(0, -4, 6.5, Math.PI, Math.PI * 2);
      ctx.fill();
      // White lower half
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(0, -4, 6.5, 0, Math.PI);
      ctx.fill();
      if (s.phase === 'bite') {
        // Urgent golden exclamation glow on FULL BITE!
        ctx.font = '900 28px "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.lineWidth = 5;
        ctx.strokeText('! 黑漂快提竿 !', 0, -28);
        ctx.fillStyle = '#fde047';
        ctx.fillText('! 黑漂快提竿 !', 0, -28);
      }
      ctx.restore();
    }
  }

  // 10. Water Splash Droplets
  for (const d of s.drops) {
    ctx.globalAlpha = Math.max(0, d.life / d.maxLife);
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 11. Live Rain Streaks synced with diorama weather
  if (s.weather === 'rain') {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < 65; i++) {
      const rx = ((i * 83 + s.elapsed * 110) % (LAKE_W + 80)) - 40;
      const ry = ((i * 107 + s.elapsed * 520) % (LAKE_H + 30)) - 20;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 5, ry + 18);
    }
    ctx.stroke();
  }

  // 12. Fighting Tension & Reel-In Duel HUD (drawn cleanly on canvas for 60fps zero-lag readability)
  if (s.phase === 'fighting') {
    drawFightingHud(ctx, s);
  }

  // 13. Floating Callout
  if (s.callout && s.callout.life > 0) {
    const a = Math.min(1, (s.callout.life / s.callout.maxLife) * 1.8);
    const dy = (1 - s.callout.life / s.callout.maxLife) * 32;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = '900 26px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeText(s.callout.text, LAKE_W * 0.54, 152 - dy);
    ctx.fillStyle = s.callout.color;
    ctx.fillText(s.callout.text, LAKE_W * 0.54, 152 - dy);
    ctx.restore();
  }

  ctx.restore();
}

function drawPavilion(ctx: CanvasRenderingContext2D, x: number, y: number, night: boolean): void {
  ctx.save();
  ctx.fillStyle = night ? '#1e293b' : '#475569';
  ctx.fillRect(x - 28, y - 30, 5, 30);
  ctx.fillRect(x + 23, y - 30, 5, 30);
  // Curved pagoda roof
  ctx.fillStyle = night ? '#312e81' : '#7c2d12';
  ctx.beginPath();
  ctx.moveTo(x - 42, y - 28);
  ctx.quadraticCurveTo(x, y - 54, x + 42, y - 28);
  ctx.lineTo(x + 30, y - 25);
  ctx.lineTo(x - 30, y - 25);
  ctx.closePath();
  ctx.fill();
  if (night) {
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(x, y - 16, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawWillow(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, elapsed: number, night: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.strokeStyle = night ? '#1e293b' : '#4a3728';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-8, -36, 4, -72);
  ctx.stroke();

  ctx.strokeStyle = night ? 'rgba(22, 101, 52, 0.72)' : 'rgba(34, 139, 76, 0.78)';
  ctx.lineWidth = 2.4;
  for (let i = -4; i <= 4; i++) {
    const sway = Math.sin(elapsed * 1.8 + i * 0.7) * 6;
    ctx.beginPath();
    ctx.moveTo(4 + i * 7, -68 + Math.abs(i) * 3);
    ctx.quadraticCurveTo(4 + i * 9 + sway, -34, 4 + i * 11 + sway * 1.4, -6);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPierAndAngler(ctx: CanvasRenderingContext2D, s: FishingSceneState, night: boolean): { x: number; y: number } {
  // Timber boardwalk platform on left foreground
  const deckGrad = ctx.createLinearGradient(0, 355, 0, LAKE_H);
  deckGrad.addColorStop(0, night ? '#452818' : '#854d27');
  deckGrad.addColorStop(1, night ? '#27160c' : '#573118');
  ctx.fillStyle = deckGrad;
  ctx.beginPath();
  ctx.moveTo(0, 358);
  ctx.lineTo(PIER_EDGE_X, 376);
  ctx.lineTo(PIER_EDGE_X - 24, LAKE_H);
  ctx.lineTo(0, LAKE_H);
  ctx.closePath();
  ctx.fill();

  // Plank seams
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.lineWidth = 2;
  for (let py = 380; py < LAKE_H; py += 24) {
    ctx.beginPath();
    ctx.moveTo(0, py - 8);
    ctx.lineTo(PIER_EDGE_X - (py - 376) * 0.12, py);
    ctx.stroke();
  }

  // Wooden deck handrail posts
  ctx.fillStyle = night ? '#5c3620' : '#9a5b32';
  ctx.fillRect(168, 326, 12, 62);
  ctx.fillRect(28, 314, 12, 60);
  ctx.strokeStyle = night ? '#78472a' : '#b46f40';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 324);
  ctx.lineTo(182, 338);
  ctx.stroke();

  // Cozy straw-hat Chengdu angler silhouette sitting on folding stool
  const ax = 118;
  const ay = 392;
  // Stool
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(ax - 16, ay + 12);
  ctx.lineTo(ax - 8, ay + 42);
  ctx.moveTo(ax + 12, ay + 12);
  ctx.lineTo(ax + 16, ay + 42);
  ctx.stroke();
  // Jacket
  ctx.fillStyle = '#0f766e';
  ctx.beginPath();
  ctx.roundRect(ax - 18, ay - 36, 36, 48, 10);
  ctx.fill();
  // Head + Bamboo Fishing Hat (斗笠)
  ctx.fillStyle = '#fed7aa';
  ctx.beginPath();
  ctx.arc(ax + 2, ay - 48, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d97706';
  ctx.beginPath();
  ctx.moveTo(ax - 24, ay - 52);
  ctx.lineTo(ax + 2, ay - 70);
  ctx.lineTo(ax + 28, ay - 52);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#fde68a';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Flexing Bamboo/Carbon Fishing Rod!
  const handleX = ax + 20;
  const handleY = ay - 16;
  const pullBack = s.phase === 'charging' ? s.castPower * 38 : 0;
  const bendPx = s.rodBend * 85;
  const tipX = handleX + 185 - pullBack - bendPx * 0.25;
  const tipY = handleY - 125 + bendPx;
  const ctrlX = handleX + 115 - pullBack * 0.5;
  const ctrlY = handleY - 110 - bendPx * 0.12;

  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(handleX, handleY);
  ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
  ctx.stroke();
  // Rod tip accent
  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.arc(tipX, tipY, 3, 0, Math.PI * 2);
  ctx.fill();

  return { x: tipX, y: tipY };
}

function drawFightingFish(ctx: CanvasRenderingContext2D, s: FishingSceneState): void {
  const x = s.bobberX;
  const y = s.bobberY - s.fishJumpHeight * 74;
  const thrash = Math.sin(s.elapsed * 22) * 0.35;

  // Turbulent water wake under fighting fish
  ctx.strokeStyle = s.fishBehavior === 'sprint' ? 'rgba(248, 113, 113, 0.72)' : 'rgba(224, 242, 254, 0.65)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(x, s.bobberY + 4, 28 + Math.sin(s.elapsed * 16) * 6, 10, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((s.fishBehavior === 'jump' ? -0.45 : 0) + thrash);
  ctx.fillStyle = s.fishBodyColor;
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.lineTo(38, -11);
  ctx.lineTo(35, 11);
  ctx.closePath();
  ctx.fill();
  // Gleaming eye
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(-14, -3, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(-14.5, -3, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFightingHud(ctx: CanvasRenderingContext2D, s: FishingSceneState): void {
  const bx = LAKE_W * 0.5 - 190;
  const by = LAKE_H - 96;
  const bw = 380;

  ctx.save();
  ctx.fillStyle = 'rgba(10, 15, 30, 0.86)';
  ctx.strokeStyle = s.fishBehavior === 'sprint' ? 'rgba(248, 113, 113, 0.75)' : 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(bx - 16, by - 18, bw + 32, 82, 16);
  ctx.fill();
  ctx.stroke();

  // Status banner
  ctx.font = 'bold 12px "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = s.fishBehavior === 'sprint' ? '#fca5a5' : s.fishBehavior === 'jump' ? '#fde047' : '#7dd3fc';
  const stateLabel =
    s.fishBehavior === 'sprint'
      ? '⚡ 大鱼发力冲刺！快松手泄力防切线'
      : s.fishBehavior === 'jump'
        ? '🌊 鱼跃出水面洗鳃！稳住节奏'
        : '🎣 鱼喘息中！按住左键 / 空格快速收线';
  ctx.fillText(stateLabel, bx, by - 1);

  // Tension Bar
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.roundRect(bx, by + 10, bw, 16, 8);
  ctx.fill();
  // Safe green-gold zone indicator
  const tGrad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
  tGrad.addColorStop(0, '#38bdf8');
  tGrad.addColorStop(0.55, '#22c55e');
  tGrad.addColorStop(0.78, '#f59e0b');
  tGrad.addColorStop(1, '#ef4444');
  ctx.fillStyle = tGrad;
  ctx.beginPath();
  ctx.roundRect(bx, by + 10, Math.max(8, bw * s.tension), 16, 8);
  ctx.fill();

  ctx.font = 'bold 10px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = s.tension > 0.8 ? '#fca5a5' : '#e2e8f0';
  ctx.fillText(`张力 ${Math.round(s.tension * 100)}%`, bx + bw, by - 1);

  // Reel-in Progress Bar (Shore <- Fish)
  const progress = Math.max(0, Math.min(1, 1 - s.fishDistance));
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.roundRect(bx, by + 38, bw, 12, 6);
  ctx.fill();
  ctx.fillStyle = '#34d399';
  ctx.beginPath();
  ctx.roundRect(bx, by + 38, Math.max(8, bw * progress), 12, 6);
  ctx.fill();
  ctx.font = 'bold 11px "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#a7f3d0';
  ctx.fillText(`收竿进度 ${Math.round(progress * 100)}%`, bx, by + 35);
  ctx.restore();
}
