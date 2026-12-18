import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Coins,
  Flame,
  Music,
  Play,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry, ArcadeSubmitResponse, ArcadeVenueId } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type { ArcadeTimeMode, DioramaTimeOfDay, DioramaWeather } from '../../diorama/dioramaPalette.js';
import { ArcadeTimeSelector } from './arcadeOverlayUi';
import { RhythmAudioEngine } from './rhythmAudio.js';
import {
  buildChart,
  getTrackDurationSec,
  getTracksByTheme,
  type ChartNote,
  type RhythmDifficulty,
  type RhythmTheme,
  type RhythmTrackSpec,
} from './rhythmCharts.js';
import {
  HIGHWAY_W,
  HIGHWAY_X,
  LANE_COLORS,
  LANE_W,
  STAGE_H,
  STAGE_W,
  renderRhythmScene,
  type RhythmBurst,
} from './rhythmRenderer.js';

type RhythmPhase = 'lobby' | 'playing' | 'finished';

const DIFF_LABELS: Record<RhythmDifficulty, { label: string; color: string; stars: string }> = {
  easy: { label: '轻松', color: 'text-emerald-300', stars: '★☆☆' },
  normal: { label: '标准', color: 'text-amber-300', stars: '★★☆' },
  hard: { label: '达人', color: 'text-rose-300', stars: '★★★' },
};

const KEY_TO_LANE: Record<string, 0 | 1 | 2 | 3> = {
  d: 0,
  f: 1,
  j: 2,
  k: 3,
};

function computeGrade(score: number, accuracy: number): { rank: 'S' | 'A' | 'B' | 'C'; color: string } {
  if (score >= 880_000 && accuracy >= 92) return { rank: 'S', color: '#fde047' };
  if (score >= 700_000 && accuracy >= 80) return { rank: 'A', color: '#38bdf8' };
  if (score >= 480_000) return { rank: 'B', color: '#34d399' };
  return { rank: 'C', color: '#cbd5e1' };
}

interface RhythmArcadeModalProps {
  venueId: Extract<ArcadeVenueId, 'rhythm_plaza' | 'rhythm_concert'>;
  token: string;
  pocketCash: number;
  timeOfDay: DioramaTimeOfDay;
  weather: DioramaWeather;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

interface PlaySim {
  phase: RhythmPhase;
  elapsed: number;
  track: RhythmTrackSpec;
  difficulty: RhythmDifficulty;
  durationSec: number;
  notes: ChartNote[];
  totalNotes: number;
  scoreFloat: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  fever: number;
  feverActive: boolean;
  lanePressed: [boolean, boolean, boolean, boolean];
  laneFlash: [number, number, number, number];
  bursts: RhythmBurst[];
  judgment: { text: string; color: string; life: number } | null;
}

export function RhythmArcadeModal({
  venueId,
  token,
  pocketCash,
  timeOfDay,
  weather,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: RhythmArcadeModalProps) {
  const theme: RhythmTheme = venueId === 'rhythm_plaza' ? 'plaza' : 'concert';
  const tracks = useMemo(() => getTracksByTheme(theme), [theme]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<RhythmAudioEngine | null>(null);
  const [timeMode, setTimeMode] = useState<ArcadeTimeMode>('community');
  const effectiveTime: DioramaTimeOfDay = timeMode === 'community' ? timeOfDay : timeMode;
  const atmoRef = useRef({ timeOfDay: effectiveTime, weather });
  atmoRef.current = { timeOfDay: effectiveTime, weather };

  const [selectedTrack, setSelectedTrack] = useState<RhythmTrackSpec>(tracks[0]);
  const [difficulty, setDifficulty] = useState<RhythmDifficulty>('normal');
  const [phase, setPhase] = useState<RhythmPhase>('lobby');
  const [muted, setMuted] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [personalBest, setPersonalBest] = useState(0);
  const [settlement, setSettlement] = useState<ArcadeSubmitResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    combo: 0,
    maxCombo: 0,
    accuracy: 100,
    progress: 0,
    perfect: 0,
    great: 0,
    good: 0,
    miss: 0,
    feverActive: false,
  });

  const simRef = useRef<PlaySim>({
    phase: 'lobby',
    elapsed: 0,
    track: tracks[0],
    difficulty: 'normal',
    durationSec: getTrackDurationSec(tracks[0]),
    notes: [],
    totalNotes: 1,
    scoreFloat: 0,
    combo: 0,
    maxCombo: 0,
    perfect: 0,
    great: 0,
    good: 0,
    miss: 0,
    fever: 0,
    feverActive: false,
    lanePressed: [false, false, false, false],
    laneFlash: [0, 0, 0, 0],
    bursts: [],
    judgment: null,
  });

  useEffect(() => {
    audioRef.current = new RhythmAudioEngine();
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const modeKeyFor = (trackId: string, diff: RhythmDifficulty) => `${trackId}_${diff}`;

  const refreshBoard = useCallback(
    async (trackId: string, diff: RhythmDifficulty) => {
      try {
        const data = await fetchArcadeLeaderboard(token, 'rhythm', modeKeyFor(trackId, diff));
        setLeaderboard(data.leaderboard);
        setPersonalBest(data.personalBest);
      } catch {
        // Non-blocking
      }
    },
    [token],
  );

  useEffect(() => {
    void refreshBoard(selectedTrack.id, difficulty);
  }, [selectedTrack.id, difficulty, refreshBoard]);

  const computeAccuracy = (s: PlaySim) => {
    const done = s.perfect + s.great + s.good + s.miss;
    if (done === 0) return 100;
    return Math.round(((s.perfect + s.great * 0.72 + s.good * 0.35) / done) * 1000) / 10;
  };

  const syncHud = useCallback((songTimeSec = 0) => {
    const s = simRef.current;
    setHud({
      score: Math.min(1_000_000, Math.round(s.scoreFloat)),
      combo: s.combo,
      maxCombo: s.maxCombo,
      accuracy: computeAccuracy(s),
      progress: Math.max(0, Math.min(1, songTimeSec / Math.max(1, s.durationSec))),
      perfect: s.perfect,
      great: s.great,
      good: s.good,
      miss: s.miss,
      feverActive: s.feverActive,
    });
  }, []);

  const finishSong = useCallback(async () => {
    const s = simRef.current;
    if (s.phase === 'finished') return;
    s.phase = 'finished';
    audioRef.current?.stopSong();
    setPhase('finished');
    syncHud(s.durationSec);

    const finalScore = Math.min(1_000_000, Math.round(s.scoreFloat));
    const acc = computeAccuracy(s);
    const { rank } = computeGrade(finalScore, acc);
    const fc = s.miss === 0 && s.totalNotes > 0;
    const metricLabel = `${rank}级 · ${acc}%${fc ? ' 全连FC' : ''}`;
    const highlightSummary = `在「${s.track.title}」(${DIFF_LABELS[s.difficulty].label})打出 ${rank} 级 ${finalScore.toLocaleString()} 分${fc ? '全连！' : ''}`;

    setSubmitting(true);
    try {
      const res = await submitArcadeResult(token, {
        venueId,
        modeKey: modeKeyFor(s.track.id, s.difficulty),
        score: finalScore,
        metricLabel,
        durationSec: Math.round(s.durationSec),
        streak: s.maxCombo,
        highlightSummary,
      });
      setSettlement(res);
      setLeaderboard(res.leaderboard);
      setPersonalBest(res.personalBest);
      onPocketCashChange(res.pocketCash);
      onToast(`🎵 蓉城节拍结算 (${rank}级)：挣到烟火零花钱 +¥${res.earnedCash}！`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '成绩结算失败');
    } finally {
      setSubmitting(false);
    }
  }, [onPocketCashChange, onToast, syncHud, token, venueId]);

  const startSong = useCallback(
    (track: RhythmTrackSpec, diff: RhythmDifficulty) => {
      const chart = buildChart(track, diff);
      const dur = getTrackDurationSec(track);
      simRef.current = {
        phase: 'playing',
        elapsed: 0,
        track,
        difficulty: diff,
        durationSec: dur,
        notes: chart,
        totalNotes: Math.max(1, chart.length),
        scoreFloat: 0,
        combo: 0,
        maxCombo: 0,
        perfect: 0,
        great: 0,
        good: 0,
        miss: 0,
        fever: 0,
        feverActive: false,
        lanePressed: [false, false, false, false],
        laneFlash: [0, 0, 0, 0],
        bursts: [],
        judgment: null,
      };
      setSelectedTrack(track);
      setDifficulty(diff);
      setSettlement(null);
      setShowBoard(false);
      setPhase('playing');
      audioRef.current?.startSong(track);
      syncHud(0);
      onActivityUpdate(`正在演奏《${track.title}》`, 0);
    },
    [onActivityUpdate, syncHud],
  );

  const registerLanePress = useCallback(
    (lane: 0 | 1 | 2 | 3) => {
      const s = simRef.current;
      s.lanePressed[lane] = true;
      s.laneFlash[lane] = 1;
      if (s.phase !== 'playing') return;

      const nowSec = audioRef.current?.getSongTimeSec() ?? 0;
      // Find closest unjudged note in this lane within 165ms
      let best: ChartNote | null = null;
      let bestAbs = 0.165;
      for (const n of s.notes) {
        if (n.judged || n.lane !== lane) continue;
        const abs = Math.abs(n.timeSec - nowSec);
        if (abs < bestAbs) {
          bestAbs = abs;
          best = n;
        }
      }
      if (!best) return;

      best.judged = true;
      if (best.kind === 'hold') best.holding = true;

      const unitScore = 1_000_000 / s.totalNotes;
      const feverMul = s.feverActive ? 1.25 : 1.0;

      if (bestAbs <= 0.058) {
        s.perfect += 1;
        s.combo += 1;
        s.scoreFloat += unitScore * 1.0 * feverMul;
        s.fever = Math.min(1, s.fever + (s.feverActive ? 0 : 0.055));
        s.judgment = { text: 'PERFECT', color: '#fde047', life: 0.48 };
        audioRef.current?.playHitSfx('perfect');
        s.bursts.push({ lane, life: 0.34, maxLife: 0.34, color: '#fde047' });
      } else if (bestAbs <= 0.108) {
        s.great += 1;
        s.combo += 1;
        s.scoreFloat += unitScore * 0.75 * feverMul;
        s.fever = Math.min(1, s.fever + (s.feverActive ? 0 : 0.035));
        s.judgment = { text: 'GREAT', color: '#38bdf8', life: 0.45 };
        audioRef.current?.playHitSfx('great');
        s.bursts.push({ lane, life: 0.3, maxLife: 0.3, color: LANE_COLORS[lane] });
      } else {
        s.good += 1;
        s.combo += 1;
        s.scoreFloat += unitScore * 0.42 * feverMul;
        s.judgment = { text: 'GOOD', color: '#34d399', life: 0.42 };
        audioRef.current?.playHitSfx('good');
        s.bursts.push({ lane, life: 0.25, maxLife: 0.25, color: '#34d399' });
      }

      s.maxCombo = Math.max(s.maxCombo, s.combo);
      if (!s.feverActive && s.fever >= 1) {
        s.feverActive = true;
        onActivityUpdate(`《${s.track.title}》FEVER 狂热 ${s.combo} 连击！`, s.combo);
      }
      syncHud(nowSec);
    },
    [onActivityUpdate, syncHud],
  );

  const registerLaneRelease = useCallback((lane: 0 | 1 | 2 | 3) => {
    const s = simRef.current;
    s.lanePressed[lane] = false;
    const nowSec = audioRef.current?.getSongTimeSec() ?? 0;
    for (const n of s.notes) {
      if (n.lane === lane && n.holding && !n.holdCompleted) {
        n.holding = false;
        n.holdCompleted = true;
        // Forgiving release window: releasing within 180ms of tail counts as full hold!
        if (nowSec + 0.18 >= n.endTimeSec) {
          s.bursts.push({ lane, life: 0.3, maxLife: 0.3, color: '#fde047' });
        }
      }
    }
  }, []);

  // Keyboard D / F / J / K + ESC
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        audioRef.current?.stopSong();
        onClose();
        return;
      }
      if (e.repeat) return;
      const lane = KEY_TO_LANE[e.key.toLowerCase()];
      if (lane !== undefined) {
        e.preventDefault();
        registerLanePress(lane);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const lane = KEY_TO_LANE[e.key.toLowerCase()];
      if (lane !== undefined) {
        registerLaneRelease(lane);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [onClose, registerLanePress, registerLaneRelease]);

  // 60fps Audio-Synced Rhythm Loop
  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();
    let hudTick = 0;

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const s = simRef.current;
      s.elapsed += dt;
      const songTimeSec = s.phase === 'playing' ? (audioRef.current?.getSongTimeSec() ?? 0) : 0;

      if (s.phase === 'playing') {
        // Auto-miss expired unjudged notes & finish completed hold notes
        for (const n of s.notes) {
          if (!n.judged && songTimeSec - n.timeSec > 0.165) {
            n.judged = true;
            n.holdCompleted = true;
            s.miss += 1;
            s.combo = 0;
            s.fever = Math.max(0, s.fever - 0.12);
            s.judgment = { text: 'MISS', color: '#f87171', life: 0.42 };
            audioRef.current?.playHitSfx('miss');
          } else if (n.holding && songTimeSec >= n.endTimeSec) {
            n.holding = false;
            n.holdCompleted = true;
            s.scoreFloat += (1_000_000 / s.totalNotes) * 0.2;
            s.bursts.push({ lane: n.lane, life: 0.32, maxLife: 0.32, color: '#fde047' });
          }
        }

        // Drain Fever bar smoothly while active
        if (s.feverActive) {
          s.fever = Math.max(0, s.fever - dt * 0.13);
          if (s.fever <= 0) s.feverActive = false;
        }

        hudTick += dt;
        if (hudTick >= 0.12) {
          hudTick = 0;
          syncHud(songTimeSec);
        }

        if (songTimeSec >= s.durationSec + 0.45) {
          void finishSong();
        }
      }

      // Decay flashes, bursts & judgment
      for (let i = 0; i < 4; i++) {
        s.laneFlash[i] = Math.max(0, s.laneFlash[i] - dt * 4.5);
      }
      for (let i = s.bursts.length - 1; i >= 0; i--) {
        s.bursts[i].life -= dt;
        if (s.bursts[i].life <= 0) s.bursts.splice(i, 1);
      }
      if (s.judgment) {
        s.judgment.life -= dt;
        if (s.judgment.life <= 0) s.judgment = null;
      }

      // Render Canvas
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const tw = Math.round(STAGE_W * dpr);
        const th = Math.round(STAGE_H * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderRhythmScene(ctx, {
          theme,
          timeOfDay: atmoRef.current.timeOfDay,
          weather: atmoRef.current.weather,
          elapsed: s.elapsed,
          songTimeSec,
          bpm: s.track.bpm,
          notes: s.notes,
          lanePressed: s.lanePressed,
          laneFlash: s.laneFlash,
          bursts: s.bursts,
          combo: s.combo,
          fever: s.fever,
          feverActive: s.feverActive,
          judgment: s.judgment,
        });
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [finishSong, syncHud, theme]);

  // Direct pointer/touch lane hits on canvas
  const laneFromPointer = (clientX: number): 0 | 1 | 2 | 3 | null => {
    const c = canvasRef.current;
    if (!c) return null;
    const r = c.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * STAGE_W;
    if (x < HIGHWAY_X || x > HIGHWAY_X + HIGHWAY_W) return null;
    const idx = Math.floor((x - HIGHWAY_X) / LANE_W);
    return Math.max(0, Math.min(3, idx)) as 0 | 1 | 2 | 3;
  };
  const pointerLanes = useRef(new Map<number, 0 | 1 | 2 | 3>());

  const grade = computeGrade(hud.score, hud.accuracy);
  const titleText = theme === 'plaza' ? '💃 B5 口袋公园 · 夜市坝坝舞' : '🎵 B3 音乐厅 · 蓉城民谣夜';
  const borderClass = theme === 'plaza' ? 'border-pink-500/45' : 'border-purple-500/45';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070614] p-3 sm:p-5">
      <div className={`relative w-full max-w-[1040px] rounded-2xl overflow-hidden bg-slate-950 border ${borderClass} shadow-[0_24px_80px_rgba(0,0,0,0.85)] flex flex-col`}>
        {/* Top Frosted Music Stage HUD */}
        <div className="h-12 px-3 sm:px-4 bg-gradient-to-r from-slate-950 via-purple-950/50 to-slate-950 border-b border-white/10 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Music className={`w-4 h-4 shrink-0 ${theme === 'plaza' ? 'text-pink-400' : 'text-purple-400'}`} />
            <span className="font-bold text-amber-100 tracking-wide truncate">{titleText}</span>
            {phase === 'playing' && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-800/90 border border-slate-700 text-slate-200 whitespace-nowrap shrink-0">
                《{selectedTrack.title}》 · {DIFF_LABELS[difficulty].label}
              </span>
            )}
            {hud.feverActive && phase === 'playing' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/25 border border-amber-400 text-amber-200 font-bold animate-pulse whitespace-nowrap shrink-0">
                <Flame className="w-3.5 h-3.5" />
                FEVER ×1.25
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
                  ? 'bg-purple-500/25 border-purple-400 text-purple-100'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>单曲榜</span>
            </button>
            <button
              type="button"
              aria-label={muted ? '开启音乐' : '静音音乐'}
              onClick={() => {
                const next = !muted;
                setMuted(next);
                audioRef.current?.setMuted(next);
              }}
              className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white"
            >
              {muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-emerald-300" />}
            </button>
            <button
              type="button"
              aria-label="退出舞台"
              onClick={() => {
                audioRef.current?.stopSong();
                onClose();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 hover:border-rose-500/60 text-slate-200 whitespace-nowrap transition"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">退出舞台</span>
            </button>
          </div>
        </div>

        {/* Main 4-Lane Rhythm Canvas Stage */}
        <div className="relative w-full aspect-[960/560] bg-slate-950 select-none overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={(e) => {
              const lane = laneFromPointer(e.clientX);
              if (lane !== null) {
                pointerLanes.current.set(e.pointerId, lane);
                e.currentTarget.setPointerCapture(e.pointerId);
                registerLanePress(lane);
              }
            }}
            onPointerUp={(e) => {
              const lane = pointerLanes.current.get(e.pointerId);
              if (lane !== undefined) {
                pointerLanes.current.delete(e.pointerId);
                registerLaneRelease(lane);
              }
            }}
            onPointerCancel={(e) => {
              const lane = pointerLanes.current.get(e.pointerId);
              if (lane !== undefined) {
                pointerLanes.current.delete(e.pointerId);
                registerLaneRelease(lane);
              }
            }}
            className="w-full h-full block touch-none cursor-pointer"
          />

          {/* Live Score & Progress Overlay while Playing — tucked cleanly into left wing clear of lanterns & highway */}
          {phase === 'playing' && (
            <>
              <div className="pointer-events-none absolute top-0 left-0 right-0 h-1 bg-slate-900">
                <div
                  className="h-full bg-gradient-to-r from-pink-500 via-amber-400 to-sky-400 transition-all duration-100"
                  style={{ width: `${Math.round(hud.progress * 100)}%` }}
                />
              </div>
              <div className="pointer-events-none absolute top-16 sm:top-24 left-2 sm:left-3 px-2.5 py-1.5 rounded-xl bg-slate-950/82 border border-white/10 text-[10px] sm:text-xs space-y-0.5 max-w-[24%]">
                <div className="text-[9px] sm:text-[10px] text-slate-400">当前得分</div>
                <div className="text-sm sm:text-xl font-black text-white font-mono tracking-tight">
                  {hud.score.toLocaleString()}
                </div>
                <div className="text-[10px] sm:text-[11px] text-sky-300 font-mono">精准 {hud.accuracy.toFixed(1)}%</div>
                <div className="hidden sm:block pt-0.5 text-[10px] text-slate-400">
                  按键 <kbd className="px-1 rounded bg-slate-800 text-rose-300">D</kbd>{' '}
                  <kbd className="px-1 rounded bg-slate-800 text-amber-300">F</kbd>{' '}
                  <kbd className="px-1 rounded bg-slate-800 text-sky-300">J</kbd>{' '}
                  <kbd className="px-1 rounded bg-slate-800 text-purple-300">K</kbd>
                </div>
              </div>
            </>
          )}

          {/* Track & Difficulty Picker Lobby */}
          {phase === 'lobby' && (
            <div className="absolute inset-0 bg-slate-950/75 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
              <div className="w-full max-w-2xl my-auto rounded-2xl bg-slate-900/95 border border-white/15 p-3.5 sm:p-5 shadow-2xl space-y-2.5 sm:space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black text-amber-100">{titleText}</h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      选一首成都原创合成编曲，用 <kbd className="px-1 rounded bg-slate-800 text-amber-200">D F J K</kbd> 或鼠标踩准节拍，挣取「烟火零花钱」！
                    </p>
                  </div>
                  <div className="text-right text-xs text-slate-400 shrink-0">
                    当前谱面个人最佳
                    <div className="text-base font-black text-amber-300 font-mono">
                      {personalBest.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* 3 Tracks */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {tracks.map((tr) => {
                    const active = tr.id === selectedTrack.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => setSelectedTrack(tr)}
                        className={`text-left p-3.5 rounded-xl border transition ${
                          active
                            ? 'bg-gradient-to-br from-purple-950/90 to-slate-900 border-amber-400 shadow-lg'
                            : 'bg-slate-800/75 border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span>{tr.bpm} BPM</span>
                          <span style={{ color: tr.accentColor }}>● 原创合成</span>
                        </div>
                        <div className="text-sm font-black text-white mt-1">{tr.title}</div>
                        <div className="text-[11px] text-slate-300 mt-0.5">{tr.subtitle}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Difficulty Selector + Start CTA */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2">
                    {(['easy', 'normal', 'hard'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDifficulty(d)}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                          difficulty === d
                            ? 'bg-amber-500 text-slate-950 border-amber-300'
                            : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        {DIFF_LABELS[d].label} <span className="opacity-80">{DIFF_LABELS[d].stars}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => startSong(selectedTrack, difficulty)}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-amber-500 hover:from-pink-400 hover:to-amber-400 text-slate-950 font-black text-sm shadow-lg transition"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    开始演出
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Post-Song Rank & Cash Settlement Overlay */}
          {phase === 'finished' && (
            <div className="absolute inset-0 bg-slate-950/75 flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
              <div className="w-full max-w-md my-auto rounded-2xl bg-slate-900/95 border border-amber-400/45 p-3.5 sm:p-5 shadow-2xl text-center space-y-3 sm:space-y-4">
                <div className="flex items-center justify-center gap-4">
                  <div
                    className="text-6xl font-black font-mono leading-none"
                    style={{ color: grade.color, textShadow: `0 0 24px ${grade.color}88` }}
                  >
                    {grade.rank}
                  </div>
                  <div className="text-left">
                    <div className="text-base font-black text-white">《{selectedTrack.title}》</div>
                    <div className="text-xs text-slate-400">
                      {DIFF_LABELS[difficulty].label} · 精准度 {hud.accuracy.toFixed(1)}% · 最高 {hud.maxCombo} 连击
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5 text-[11px]">
                  <div className="p-1.5 rounded-lg bg-slate-800/80 text-amber-300 font-bold">P {hud.perfect}</div>
                  <div className="p-1.5 rounded-lg bg-slate-800/80 text-sky-300 font-bold">G {hud.great}</div>
                  <div className="p-1.5 rounded-lg bg-slate-800/80 text-emerald-300 font-bold">OK {hud.good}</div>
                  <div className="p-1.5 rounded-lg bg-slate-800/80 text-rose-400 font-bold">M {hud.miss}</div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                    <div className="text-[10px] text-slate-400">最终得分</div>
                    <div className="text-base font-black text-white font-mono">{hud.score.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/45">
                    <div className="text-[10px] text-amber-200">挣得零花钱</div>
                    <div className="text-base font-black text-amber-300 font-mono">
                      {submitting ? '...' : `+¥${settlement?.earnedCash ?? 0}`}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-800/80 border border-slate-700">
                    <div className="text-[10px] text-slate-400">个人最佳</div>
                    <div className="text-base font-black text-sky-300 font-mono">
                      {(settlement?.personalBest ?? personalBest).toLocaleString()}
                    </div>
                  </div>
                </div>

                {settlement?.isNewRecord && (
                  <div className="px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-200 text-xs font-bold">
                    🎉 恭喜拿下本曲全社区榜首新纪录！
                  </div>
                )}

                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => startSong(selectedTrack, difficulty)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    再演一遍
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      simRef.current.phase = 'lobby';
                      setPhase('lobby');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold text-xs transition"
                  >
                    切换曲目
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      audioRef.current?.stopSong();
                      onClose();
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs transition"
                  >
                    返回街区
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Sliding Song Community Leaderboard */}
          {showBoard && (
            <div className="absolute top-3 right-3 bottom-3 w-72 rounded-xl bg-slate-950/94 border border-purple-500/40 p-3 flex flex-col shadow-2xl">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <span className="text-xs font-bold text-amber-200 flex items-center gap-1.5 truncate">
                  <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  《{selectedTrack.title}》榜
                </span>
                <button type="button" onClick={() => setShowBoard(false)} className="text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-1.5 mt-2 pr-0.5 text-xs">
                {leaderboard.length === 0 ? (
                  <div className="text-center text-slate-500 py-8 text-[11px]">
                    暂无记录，快来冲击 S 级榜首！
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
                      <span className="font-black text-purple-300 font-mono shrink-0">
                        {row.score.toLocaleString()}
                      </span>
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
