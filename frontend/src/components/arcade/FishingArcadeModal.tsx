import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CloudRain,
  Coins,
  Fish,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry, ArcadeSubmitResponse } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type { ArcadeTimeMode, DioramaTimeOfDay, DioramaWeather } from '../../diorama/dioramaPalette.js';
import { ArcadeTimeSelector } from './arcadeOverlayUi';
import { FishingAudio } from './fishingAudio.js';
import {
  LAKE_H,
  LAKE_W,
  renderFishingScene,
  type FishBehavior,
  type FishShadow,
  type FishingPhase,
  type SplashDrop,
  type WaterRipple,
} from './fishingRenderer.js';

interface CatchSpecies {
  id: string;
  name: string;
  emoji: string;
  rarityTier: 0 | 1 | 2 | 3 | 4; // 0=奇趣空军, 1=普通, 2=精品, 3=稀世, 4=传说
  rarityLabel: string;
  rarityColor: string;
  bodyColor: string;
  minG: number;
  maxG: number;
  stamina: number; // higher = takes more reeling
  aggression: number; // higher = sprints more often & spikes tension faster
  flavor: string;
}

const CATCH_POOL: CatchSpecies[] = [
  { id: 'shoe', name: '老解放鞋', emoji: '👟', rarityTier: 0, rarityLabel: '空军彩蛋', rarityColor: '#94a3b8', bodyColor: '#4d7c0f', minG: 420, maxG: 680, stamina: 0.55, aggression: 0.15, flavor: '沉甸甸还带点水草，岸边大爷都要笑翻咯！' },
  { id: 'bell', name: '生锈共享单车铃', emoji: '🔔', rarityTier: 0, rarityLabel: '空军彩蛋', rarityColor: '#94a3b8', bodyColor: '#64748b', minG: 180, maxG: 310, stamina: 0.45, aggression: 0.12, flavor: '叮铃铃——看来有位街坊骑车拐弯太急了。' },
  { id: 'brick', name: '半块老青砖', emoji: '🧱', rarityTier: 0, rarityLabel: '空军彩蛋', rarityColor: '#94a3b8', bodyColor: '#78716c', minG: 880, maxG: 1350, stamina: 0.65, aggression: 0.1, flavor: '死沉死沉还以为中大货了，结果是块成都老青砖！' },
  { id: 'crucian', name: '银白野生鲫鱼', emoji: '🐟', rarityTier: 1, rarityLabel: '常见', rarityColor: '#cbd5e1', bodyColor: '#cbd5e1', minG: 320, maxG: 950, stamina: 0.8, aggression: 0.42, flavor: '炖一锅奶白萝卜丝鲫鱼汤，巴适得板！' },
  { id: 'dace', name: '滨水白条', emoji: '🐟', rarityTier: 1, rarityLabel: '常见', rarityColor: '#cbd5e1', bodyColor: '#94a3b8', minG: 160, maxG: 420, stamina: 0.65, aggression: 0.5, flavor: '油炸酥脆，下酒极品！' },
  { id: 'crayfish', name: '鲜红小龙虾', emoji: '🦞', rarityTier: 1, rarityLabel: '常见', rarityColor: '#cbd5e1', bodyColor: '#dc2626', minG: 260, maxG: 650, stamina: 0.72, aggression: 0.45, flavor: '钳子挥得凶得很，蒜蓉十三香安排起！' },
  { id: 'huanglading', name: '野生黄辣丁', emoji: '🐠', rarityTier: 2, rarityLabel: '精品', rarityColor: '#38bdf8', bodyColor: '#eab308', minG: 650, maxG: 1850, stamina: 1.05, aggression: 0.62, flavor: '成都冷锅鱼头牌选手，肉嫩刺少！' },
  { id: 'grass_carp', name: '青背大草鱼', emoji: '🐟', rarityTier: 2, rarityLabel: '精品', rarityColor: '#38bdf8', bodyColor: '#16a34a', minG: 1600, maxG: 4200, stamina: 1.25, aggression: 0.68, flavor: '拉力十足，一尾够煮两大盆水煮鱼！' },
  { id: 'mandarin', name: '斑纹胖桂鱼', emoji: '🐡', rarityTier: 2, rarityLabel: '精品', rarityColor: '#38bdf8', bodyColor: '#f59e0b', minG: 1100, maxG: 2900, stamina: 1.18, aggression: 0.72, flavor: '清蒸浇葱油，鲜得眉毛都要掉下来。' },
  { id: 'red_carp', name: '巨型红尾鲤', emoji: '🎏', rarityTier: 3, rarityLabel: '稀世', rarityColor: '#c084fc', bodyColor: '#ea580c', minG: 3600, maxG: 8600, stamina: 1.5, aggression: 0.84, flavor: '多次冲刺洗鳃差点切线，真是湖中猛将！' },
  { id: 'culter', name: '翡翠大翘嘴', emoji: '🐟', rarityTier: 3, rarityLabel: '稀世', rarityColor: '#c084fc', bodyColor: '#10b981', minG: 2800, maxG: 6800, stamina: 1.42, aggression: 0.9, flavor: '爆发力惊人，水花炸得像放鞭炮一样！' },
  { id: 'golden_koi', name: '蓉城金鳞锦鲤王', emoji: '👑', rarityTier: 4, rarityLabel: '传说鱼王', rarityColor: '#facc15', bodyColor: '#facc15', minG: 6800, maxG: 16800, stamina: 1.78, aggression: 0.96, flavor: '金光闪闪的滨水湖传说鱼王，好运拉满全社区！' },
];

function rollCatch(deepWaterBonus: boolean, rainBonus: boolean): { species: CatchSpecies; weightG: number } {
  const boost = (deepWaterBonus ? 0.14 : 0) + (rainBonus ? 0.12 : 0);
  const r = Math.random();
  let tier: CatchSpecies['rarityTier'] = 1;
  if (r < 0.05 + boost * 0.25) tier = 4;
  else if (r < 0.18 + boost * 0.55) tier = 3;
  else if (r < 0.48 + boost * 0.4) tier = 2;
  else if (r < 0.86) tier = 1;
  else tier = 0;

  const pool = CATCH_POOL.filter((c) => c.rarityTier === tier);
  const species = pool[Math.floor(Math.random() * pool.length)];
  const skew = Math.pow(Math.random(), 0.78);
  const weightG = Math.round(species.minG + (species.maxG - species.minG) * skew);
  return { species, weightG };
}

function formatWeight(g: number): string {
  return g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${g} g`;
}

function makeShadows(): FishShadow[] {
  return Array.from({ length: 6 }, (_, i) => ({
    id: i,
    x: 340 + Math.random() * 520,
    y: 258 + Math.random() * 235,
    vx: (Math.random() < 0.5 ? -1 : 1) * (16 + Math.random() * 22),
    vy: (Math.random() - 0.5) * 8,
    size: 15 + (i % 3) * 8 + Math.random() * 4,
    phase: Math.random() * Math.PI * 2,
    attracted: false,
  }));
}

interface FishingArcadeModalProps {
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

interface FishSim {
  elapsed: number;
  phase: FishingPhase;
  holding: boolean;
  castPower: number;
  castDir: 1 | -1;
  castProgress: number;
  castTargetX: number;
  castTargetY: number;
  deepSpotBonus: boolean;
  bobberX: number;
  bobberY: number;
  bobberSubmerge: number;
  bobberSplashY: number;
  rodBend: number;
  waitTimer: number;
  nibblesLeft: number;
  biteTimer: number;
  biteElapsed: number;
  // Active hooked fish
  activeCatch: { species: CatchSpecies; weightG: number } | null;
  startedFightAt: number;
  tension: number;
  overTensionTime: number;
  fishDistance: number;
  fishBehavior: FishBehavior;
  behaviorTimer: number;
  fishJumpHeight: number;
  // Visual fx
  shadows: FishShadow[];
  ripples: WaterRipple[];
  drops: SplashDrop[];
  shake: number;
  callout: { text: string; color: string; life: number; maxLife: number } | null;
}

function createInitialFishSim(): FishSim {
  return {
    elapsed: 0,
    phase: 'idle',
    holding: false,
    castPower: 0.15,
    castDir: 1,
    castProgress: 0,
    castTargetX: 540,
    castTargetY: 340,
    deepSpotBonus: false,
    bobberX: 540,
    bobberY: 340,
    bobberSubmerge: 0,
    bobberSplashY: 340,
    rodBend: 0,
    waitTimer: 0,
    nibblesLeft: 0,
    biteTimer: 0,
    biteElapsed: 0,
    activeCatch: null,
    startedFightAt: 0,
    tension: 0.25,
    overTensionTime: 0,
    fishDistance: 0.65,
    fishBehavior: 'calm',
    behaviorTimer: 1.5,
    fishJumpHeight: 0,
    shadows: makeShadows(),
    ripples: [],
    drops: [],
    shake: 0,
    callout: null,
  };
}

export function FishingArcadeModal({
  token,
  pocketCash,
  timeOfDay,
  weather,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: FishingArcadeModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<FishingAudio | null>(null);
  const simRef = useRef<FishSim>(createInitialFishSim());
  const [timeMode, setTimeMode] = useState<ArcadeTimeMode>('community');
  const effectiveTime: DioramaTimeOfDay = timeMode === 'community' ? timeOfDay : timeMode;
  const atmoRef = useRef({ timeOfDay: effectiveTime, weather });
  atmoRef.current = { timeOfDay: effectiveTime, weather };

  const [uiPhase, setUiPhase] = useState<FishingPhase>('idle');
  const [muted, setMuted] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [personalBest, setPersonalBest] = useState(0);
  const [sessionCount, setSessionCount] = useState(0);
  const [sessionCash, setSessionCash] = useState(0);
  const [lastCatch, setLastCatch] = useState<{
    species: CatchSpecies;
    weightG: number;
    settlement: ArcadeSubmitResponse | null;
  } | null>(null);
  const [missReason, setMissReason] = useState<string>('');

  useEffect(() => {
    audioRef.current = new FishingAudio();
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const refreshBoard = useCallback(async () => {
    try {
      const data = await fetchArcadeLeaderboard(token, 'fishing', 'catch_weight');
      setLeaderboard(data.leaderboard);
      setPersonalBest(data.personalBest);
    } catch {
      // Non-blocking
    }
  }, [token]);

  useEffect(() => {
    void refreshBoard();
  }, [refreshBoard]);

  const setPhase = useCallback((p: FishingPhase) => {
    simRef.current.phase = p;
    setUiPhase(p);
  }, []);

  const addRipple = (x: number, y: number, maxRadius = 36, color = 'rgba(224, 242, 254, 0.7)') => {
    simRef.current.ripples.push({ x, y, radius: 4, maxRadius, alpha: 0.78, color });
  };

  const addSplash = (x: number, y: number, count: number, color = '#e0f2fe') => {
    for (let i = 0; i < count; i++) {
      simRef.current.drops.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 180,
        vy: -90 - Math.random() * 190,
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
        size: 2.5 + Math.random() * 3,
        color,
      });
    }
  };

  const showCallout = (text: string, color: string) => {
    simRef.current.callout = { text, color, life: 1.35, maxLife: 1.35 };
  };

  const settleCatch = useCallback(
    async (species: CatchSpecies, weightG: number, durationSec: number) => {
      setLastCatch({ species, weightG, settlement: null });
      audioRef.current?.playCatch(species.rarityTier);
      setSessionCount((c) => c + 1);
      onActivityUpdate(`刚在湖畔钓起 ${species.name} (${formatWeight(weightG)})`, species.rarityTier);

      try {
        const res = await submitArcadeResult(token, {
          venueId: 'fishing',
          modeKey: 'catch_weight',
          score: species.rarityTier === 0 ? 0 : weightG,
          metricLabel: `${species.name} · ${formatWeight(weightG)}`,
          durationSec: Math.max(3, durationSec),
          streak: species.rarityTier,
          highlightSummary:
            species.rarityTier === 0
              ? `在滨水湖甩半天竿，结果拉上来一个「${species.name}」哈哈哈`
              : `在滨水栈道硬生生遛上来一条 ${formatWeight(weightG)} 的「${species.name}」`,
        });
        setLastCatch({ species, weightG, settlement: res });
        setLeaderboard(res.leaderboard);
        setPersonalBest(res.personalBest);
        setSessionCash((c) => c + res.earnedCash);
        onPocketCashChange(res.pocketCash);
        onToast(`🎣 渔获变现：${species.name}（${formatWeight(weightG)}）+¥${res.earnedCash}`);
      } catch (err) {
        onToast(err instanceof Error ? err.message : '渔获结算失败');
      }
    },
    [onActivityUpdate, onPocketCashChange, onToast, token],
  );

  const resetToIdle = useCallback(() => {
    const s = simRef.current;
    s.holding = false;
    s.rodBend = 0;
    s.activeCatch = null;
    setLastCatch(null);
    setMissReason('');
    setPhase('idle');
  }, [setPhase]);

  const handleActionDown = useCallback(() => {
    const s = simRef.current;
    if (s.phase === 'caught' || s.phase === 'missed') {
      resetToIdle();
      return;
    }
    if (s.phase === 'idle') {
      s.holding = true;
      s.castPower = 0.12;
      s.castDir = 1;
      setPhase('charging');
      return;
    }
    if (s.phase === 'waiting' || s.phase === 'nibble') {
      // Pulled too early!
      audioRef.current?.playSplash(false);
      setMissReason('提竿太早了！鱼刚试探一下就被惊跑了，等「黑漂猛沉」再提！');
      showCallout('提早惊鱼!', '#94a3b8');
      setPhase('missed');
      return;
    }
    if (s.phase === 'bite') {
      // Hook set!
      const perfect = s.biteElapsed <= 0.45;
      const rolled = rollCatch(s.deepSpotBonus, atmoRef.current.weather === 'rain');
      s.activeCatch = rolled;
      s.startedFightAt = Date.now();
      s.tension = perfect ? 0.24 : 0.36;
      s.overTensionTime = 0;
      s.fishDistance = perfect ? 0.5 : 0.66;
      s.fishBehavior = 'calm';
      s.behaviorTimer = 1.2 + Math.random() * 0.9;
      s.fishJumpHeight = 0;
      s.holding = true;
      s.shake = perfect ? 0.45 : 0.25;
      audioRef.current?.playHookSet(perfect);
      addSplash(s.bobberX, s.bobberY, 16);
      showCallout(perfect ? '⚡ 完美刺鱼 PERFECT!' : '🎣 中鱼！开始遛鱼', perfect ? '#fde047' : '#7dd3fc');
      setPhase('fighting');
      return;
    }
    if (s.phase === 'fighting') {
      s.holding = true;
    }
  }, [resetToIdle, setPhase]);

  const handleActionUp = useCallback(() => {
    const s = simRef.current;
    if (s.phase === 'charging') {
      s.holding = false;
      s.castProgress = 0;
      s.castTargetX = 310 + s.castPower * 540;
      s.castTargetY = 395 - s.castPower * 110;
      // Near a fish shadow or deep lotus zone boosts rare fish chance!
      const nearShadow = s.shadows.some((sh) => Math.hypot(sh.x - s.castTargetX, sh.y - s.castTargetY) < 75);
      s.deepSpotBonus = s.castPower > 0.58 || nearShadow;
      if (nearShadow) {
        for (const sh of s.shadows) {
          sh.attracted = Math.hypot(sh.x - s.castTargetX, sh.y - s.castTargetY) < 95;
        }
      }
      audioRef.current?.playCast();
      setPhase('casting');
      return;
    }
    if (s.phase === 'fighting') {
      s.holding = false;
    }
  }, [setPhase]);

  // Keyboard bindings (Spacebar + ESC)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        handleActionDown();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleActionUp();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleActionDown, handleActionUp, onClose]);

  // 60fps Fishing Simulation & Painterly Lake Canvas Loop
  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const s = simRef.current;
      s.elapsed += dt;

      // Rain random surface ripples
      if (atmoRef.current.weather === 'rain' && Math.random() < dt * 16) {
        addRipple(240 + Math.random() * 690, 226 + Math.random() * 310, 14 + Math.random() * 14, 'rgba(186, 230, 253, 0.45)');
      }

      // Update underwater swimming fish shadows
      for (const sh of s.shadows) {
        if (sh.attracted && (s.phase === 'waiting' || s.phase === 'nibble' || s.phase === 'bite')) {
          const dx = s.bobberX - sh.x;
          const dy = s.bobberY - sh.y;
          const d = Math.hypot(dx, dy);
          if (d > 26) {
            sh.vx += ((dx / d) * 32 - sh.vx) * dt * 2;
            sh.vy += ((dy / d) * 20 - sh.vy) * dt * 2;
          }
        }
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt;
        if (sh.x < 280 || sh.x > 895) sh.vx = -sh.vx;
        if (sh.y < 245 || sh.y > 510) sh.vy = -sh.vy;
      }

      // Phase State Machine
      if (s.phase === 'charging') {
        s.castPower += dt * 1.15 * s.castDir;
        if (s.castPower >= 1) {
          s.castPower = 1;
          s.castDir = -1;
        } else if (s.castPower <= 0.1) {
          s.castPower = 0.1;
          s.castDir = 1;
        }
        s.rodBend = s.castPower * 0.25;
      } else if (s.phase === 'casting') {
        s.castProgress = Math.min(1, s.castProgress + dt * 2.4);
        const u = s.castProgress;
        s.bobberX = 290 + (s.castTargetX - 290) * u;
        s.bobberY = s.castTargetY;
        s.bobberSplashY = 230 + (s.castTargetY - 230) * u - Math.sin(u * Math.PI) * 145;
        s.rodBend = Math.max(0, (1 - u) * 0.35);
        if (u >= 1) {
          s.bobberSubmerge = 0;
          s.nibblesLeft = 1 + Math.floor(Math.random() * 3);
          s.waitTimer = 1.2 + Math.random() * 1.8;
          audioRef.current?.playSplash(false);
          addRipple(s.bobberX, s.bobberY, 44);
          addSplash(s.bobberX, s.bobberY, 8);
          if (s.deepSpotBonus) showCallout('✨ 落点精准！大鱼靠近中', '#fde68a');
          setPhase('waiting');
        }
      } else if (s.phase === 'waiting') {
        s.rodBend += (0.04 - s.rodBend) * dt * 5;
        s.bobberSubmerge += (0 - s.bobberSubmerge) * dt * 6;
        s.waitTimer -= dt;
        if (s.waitTimer <= 0) {
          if (s.nibblesLeft > 0) {
            s.nibblesLeft -= 1;
            s.waitTimer = 0.85 + Math.random() * 1.1;
            s.bobberSubmerge = 0.35;
            audioRef.current?.playNibble();
            addRipple(s.bobberX, s.bobberY, 26);
            setPhase('nibble');
          } else {
            s.bobberSubmerge = 1;
            s.biteTimer = 1.25;
            s.biteElapsed = 0;
            audioRef.current?.playBite();
            addRipple(s.bobberX, s.bobberY, 64, 'rgba(253, 224, 71, 0.85)');
            addSplash(s.bobberX, s.bobberY, 12);
            setPhase('bite');
          }
        }
      } else if (s.phase === 'nibble') {
        s.bobberSubmerge += (0.15 - s.bobberSubmerge) * dt * 5;
        s.waitTimer -= dt;
        if (s.waitTimer <= 0) {
          s.waitTimer = 0.7 + Math.random() * 1.0;
          setPhase('waiting');
        }
      } else if (s.phase === 'bite') {
        s.biteElapsed += dt;
        s.biteTimer -= dt;
        s.bobberSubmerge = 0.85 + Math.sin(s.elapsed * 26) * 0.15;
        s.rodBend = 0.3;
        if (s.biteTimer <= 0) {
          setMissReason('错过黑漂窗口！鱼把饵叼走溜掉了。');
          showCallout('鱼跑掉了...', '#94a3b8');
          setPhase('missed');
        }
      } else if (s.phase === 'fighting' && s.activeCatch) {
        const sp = s.activeCatch.species;
        s.behaviorTimer -= dt;
        if (s.behaviorTimer <= 0) {
          const r = Math.random();
          if (r < 0.25 + sp.aggression * 0.32) {
            s.fishBehavior = 'sprint';
            s.behaviorTimer = 1.1 + Math.random() * 0.9;
            audioRef.current?.playSplash(false);
          } else if (r < 0.4 + sp.aggression * 0.42 && sp.rarityTier >= 2) {
            s.fishBehavior = 'jump';
            s.behaviorTimer = 0.85;
            audioRef.current?.playSplash(true);
            addSplash(s.bobberX, s.bobberY, 18);
          } else {
            s.fishBehavior = 'calm';
            s.behaviorTimer = 1.4 + Math.random() * 1.1;
          }
        }

        // Fish jump arc
        if (s.fishBehavior === 'jump') {
          s.fishJumpHeight = Math.sin(Math.min(1, Math.max(0, 1 - s.behaviorTimer / 0.85)) * Math.PI);
        } else {
          s.fishJumpHeight = Math.max(0, s.fishJumpHeight - dt * 4);
        }

        // Tension & Distance Duel Physics
        const sprintMul = s.fishBehavior === 'sprint' ? 1.85 : s.fishBehavior === 'jump' ? 1.15 : 0.75;
        if (s.holding) {
          // Reeling in: pulls fish closer, increases tension faster when fish sprints!
          const tensionGain = (0.34 + sp.aggression * 0.28) * sprintMul;
          s.tension = Math.min(1, s.tension + tensionGain * dt);
          const pullSpeed = (s.fishBehavior === 'sprint' ? 0.08 : 0.26) / sp.stamina;
          s.fishDistance = Math.max(0, s.fishDistance - pullSpeed * dt);
          audioRef.current?.playReelTick(s.tension);
        } else {
          // Releasing drag: tension drops swiftly, fish drifts away slightly (more during sprint)
          s.tension = Math.max(0.05, s.tension - 0.58 * dt);
          const escapeSpeed = (s.fishBehavior === 'sprint' ? 0.14 : 0.045) * (0.7 + sp.aggression * 0.4);
          s.fishDistance = Math.min(1.02, s.fishDistance + escapeSpeed * dt);
        }

        // Bobber / fish visual position moves smoothly toward the wooden deck!
        const targetX = 275 + s.fishDistance * 575 + Math.sin(s.elapsed * (s.fishBehavior === 'sprint' ? 11 : 4.5)) * 22;
        const targetY = 390 - s.fishDistance * 75 + Math.cos(s.elapsed * 5.2) * 14;
        s.bobberX += (targetX - s.bobberX) * Math.min(1, dt * 8);
        s.bobberY += (targetY - s.bobberY) * Math.min(1, dt * 8);
        s.rodBend = 0.28 + s.tension * 0.72;

        if (Math.random() < dt * (s.fishBehavior === 'sprint' ? 14 : 5)) {
          addRipple(s.bobberX, s.bobberY, 32, s.fishBehavior === 'sprint' ? 'rgba(248, 113, 113, 0.55)' : 'rgba(224, 242, 254, 0.5)');
        }

        if (s.tension >= 0.96) {
          s.overTensionTime += dt;
          s.shake = Math.max(s.shake, 0.35);
          if (s.overTensionTime >= 0.65) {
            audioRef.current?.playLineSnap();
            setMissReason('鱼线拉得太紧切线了！大鱼发红冲刺时要及时松手泄力！');
            showCallout('💥 切线跑鱼!', '#f87171');
            setPhase('missed');
          }
        } else {
          s.overTensionTime = Math.max(0, s.overTensionTime - dt * 1.5);
        }

        if (s.fishDistance >= 1) {
          audioRef.current?.playSplash(true);
          setMissReason('松线太久，大鱼游进深水区脱钩跑掉了！');
          showCallout('脱钩逃跑...', '#94a3b8');
          setPhase('missed');
        } else if (s.fishDistance <= 0.01) {
          const { species, weightG } = s.activeCatch;
          const dur = Math.round((Date.now() - s.startedFightAt) / 1000) + 3;
          addSplash(s.bobberX, s.bobberY, 24, species.rarityTier >= 4 ? '#fde047' : '#e0f2fe');
          s.shake = 0.45;
          setPhase('caught');
          void settleCatch(species, weightG, dur);
        }
      }

      // Decay particles & callout
      s.shake = Math.max(0, s.shake - dt * 2.5);
      for (let i = s.ripples.length - 1; i >= 0; i--) {
        const r = s.ripples[i];
        r.radius += dt * 36;
        r.alpha -= dt * 0.85;
        if (r.alpha <= 0 || r.radius >= r.maxRadius) s.ripples.splice(i, 1);
      }
      for (let i = s.drops.length - 1; i >= 0; i--) {
        const d = s.drops[i];
        d.life -= dt;
        if (d.life <= 0) {
          s.drops.splice(i, 1);
          continue;
        }
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.vy += 460 * dt;
      }
      if (s.callout) {
        s.callout.life -= dt;
        if (s.callout.life <= 0) s.callout = null;
      }

      // Render Painterly Lakeside Canvas
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const tw = Math.round(LAKE_W * dpr);
        const th = Math.round(LAKE_H * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderFishingScene(ctx, {
          timeOfDay: atmoRef.current.timeOfDay,
          weather: atmoRef.current.weather,
          elapsed: s.elapsed,
          phase: s.phase,
          castPower: s.castPower,
          bobberX: s.bobberX,
          bobberY: s.bobberY,
          bobberSubmerge: s.bobberSubmerge,
          bobberSplashY: s.bobberSplashY,
          rodBend: s.rodBend,
          tension: s.tension,
          fishDistance: s.fishDistance,
          fishBehavior: s.fishBehavior,
          fishJumpHeight: s.fishJumpHeight,
          fishBodyColor: s.activeCatch?.species.bodyColor ?? '#38bdf8',
          shadows: s.shadows,
          ripples: s.ripples,
          drops: s.drops,
          shake: s.shake,
          callout: s.callout,
        });
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [setPhase, settleCatch]);

  const hintText =
    uiPhase === 'idle'
      ? '按住画面或 Space 键蓄力抛竿（尽量抛进游动鱼影或远岸莲叶区！）'
      : uiPhase === 'charging'
        ? '松手即可将浮漂抛向金圈落点'
        : uiPhase === 'waiting' || uiPhase === 'nibble'
          ? '稳住别急！轻点只是鱼在试探，等「黑漂猛沉」瞬间再点提竿'
          : uiPhase === 'bite'
            ? '⚡ 就是现在！立刻点击画面或按 Space 刺鱼！'
            : uiPhase === 'fighting'
              ? '按住收线 · 鱼发红冲刺时及时松手泄力防切线'
              : '点击画面或按 Space 继续下一竿';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040c16] p-3 sm:p-5">
      <div className="relative w-full max-w-[1040px] rounded-2xl overflow-hidden bg-slate-950 border border-sky-500/40 shadow-[0_24px_80px_rgba(0,0,0,0.8)] flex flex-col">
        {/* Top Frosted Lakeside HUD */}
        <div className="h-12 px-3 sm:px-4 bg-gradient-to-r from-slate-950 via-sky-950/60 to-slate-950 border-b border-sky-500/25 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base shrink-0">🎣</span>
            <span className="font-bold text-sky-200 tracking-wide truncate">B9 滨水木栈道 · 成都钓鱼佬</span>
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/90 border border-slate-700 text-slate-300 whitespace-nowrap shrink-0">
              <Fish className="w-3 h-3 text-emerald-300" />
              本趟 {sessionCount} 尾 · +¥{sessionCash}
            </span>
            {weather === 'rain' && (
              <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/50 text-sky-200 font-semibold whitespace-nowrap shrink-0">
                <CloudRain className="w-3 h-3" />
                雨天稀世率 UP
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <ArcadeTimeSelector value={timeMode} onChange={setTimeMode} />
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/45 text-amber-200 font-semibold whitespace-nowrap">
              <Coins className="w-3.5 h-3.5 text-amber-300" />¥{pocketCash}
            </span>
            <button
              type="button"
              onClick={() => setShowBoard((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border whitespace-nowrap transition ${
                showBoard
                  ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>鱼王榜</span>
            </button>
            <button
              type="button"
              aria-label={muted ? '开启音效' : '关闭音效'}
              onClick={() => {
                const next = !muted;
                setMuted(next);
                if (audioRef.current) audioRef.current.muted = next;
              }}
              className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white"
            >
              {muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-emerald-300" />}
            </button>
            <button
              type="button"
              aria-label="收竿离开"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 hover:border-rose-500/60 text-slate-200 whitespace-nowrap transition"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">收竿离开</span>
            </button>
          </div>
        </div>

        {/* Main Painterly Lakeside Canvas */}
        <div className="relative w-full aspect-[960/560] bg-slate-950 select-none overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              handleActionDown();
            }}
            onPointerUp={handleActionUp}
            onPointerCancel={handleActionUp}
            className="w-full h-full block touch-none cursor-pointer"
          />

          {/* Bottom Guidance Pill */}
          {uiPhase !== 'fighting' && uiPhase !== 'caught' && uiPhase !== 'missed' && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-slate-950/80 border border-sky-500/35 text-xs text-sky-100 shadow-xl whitespace-nowrap">
              {hintText}
            </div>
          )}

          {/* Catch Result Showcase Overlay */}
          {uiPhase === 'caught' && lastCatch && (
            <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
              <div className="w-full max-w-md my-auto rounded-2xl bg-slate-900/95 border border-sky-400/50 p-3.5 sm:p-5 shadow-2xl text-center space-y-2.5 sm:space-y-3.5">
                <div className="text-3xl sm:text-5xl leading-none">{lastCatch.species.emoji}</div>
                <div>
                  <span
                    className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border mb-1"
                    style={{
                      color: lastCatch.species.rarityColor,
                      borderColor: lastCatch.species.rarityColor,
                      background: 'rgba(15,23,42,0.7)',
                    }}
                  >
                    {lastCatch.species.rarityLabel}
                  </span>
                  <h3 className="text-xl font-black text-white">{lastCatch.species.name}</h3>
                  <p className="text-xs text-slate-300 mt-1">{lastCatch.species.flavor}</p>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                    <div className="text-[10px] text-slate-400">单尾重量</div>
                    <div className="text-base font-black text-sky-300 font-mono">
                      {formatWeight(lastCatch.weightG)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/45">
                    <div className="text-[10px] text-amber-200">现场变现</div>
                    <div className="text-base font-black text-amber-300 font-mono">
                      {lastCatch.settlement ? `+¥${lastCatch.settlement.earnedCash}` : '...'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                    <div className="text-[10px] text-slate-400">个人最重</div>
                    <div className="text-base font-black text-emerald-300 font-mono">
                      {formatWeight(lastCatch.settlement?.personalBest ?? personalBest)}
                    </div>
                  </div>
                </div>

                {lastCatch.settlement?.isNewRecord && (
                  <div className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-200 text-xs font-bold">
                    🏆 刷新 B9 滨水湖「单尾最重鱼王」纪录！
                  </div>
                )}

                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={resetToIdle}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    继续甩竿 (Space)
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs transition"
                  >
                    收竿回街区
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Miss / Line Snap Overlay */}
          {uiPhase === 'missed' && (
            <div className="absolute inset-0 bg-slate-950/55 flex items-center justify-center p-4">
              <div className="w-full max-w-sm rounded-2xl bg-slate-900/95 border border-slate-700 p-5 text-center space-y-3 shadow-2xl">
                <div className="text-3xl">💦</div>
                <h3 className="text-base font-black text-slate-100">这一竿跑空了</h3>
                <p className="text-xs text-slate-300 leading-relaxed">{missReason}</p>
                <button
                  type="button"
                  onClick={resetToIdle}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  重新甩竿 (Space)
                </button>
              </div>
            </div>
          )}

          {/* Community Heaviest Fish Leaderboard */}
          {showBoard && (
            <div className="absolute top-3 right-3 bottom-3 w-72 rounded-xl bg-slate-950/94 border border-sky-500/35 p-3 flex flex-col shadow-2xl">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <span className="text-xs font-bold text-sky-200 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  滨水鱼王重量榜
                </span>
                <button type="button" onClick={() => setShowBoard(false)} className="text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-1.5 mt-2 pr-0.5 text-xs">
                {leaderboard.length === 0 ? (
                  <div className="text-center text-slate-500 py-8 text-[11px]">
                    暂无记录，快来钓起第一尾大鱼！
                  </div>
                ) : (
                  leaderboard.map((row) => (
                    <div
                      key={`${row.rank}_${row.accountId}`}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 text-center font-black font-mono text-amber-300">{row.rank}</span>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate">{row.displayName}</div>
                          <div className="text-[10px] text-slate-400 truncate">{row.metricLabel}</div>
                        </div>
                      </div>
                      <span className="font-black text-sky-300 font-mono shrink-0">{formatWeight(row.score)}</span>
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
