import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Crosshair,
  Eye,
  Heart,
  MousePointerClick,
  Package,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type {
  DroneHudSnapshot,
  DroneMode,
  DroneSkyPreset,
} from '../../diorama/DroneController.js';
import { ArcadeTopScoreStrip, SettlementCashBadge } from './arcadeOverlayUi';

interface DroneStageApi {
  startDroneMode: (onHud: (hud: DroneHudSnapshot) => void) => void;
  stopDroneMode: () => void;
  setDroneMode: (mode: DroneMode) => void;
  startDroneRun: (mode: DroneMode) => void;
  toggleDronePause: () => void;
  setDroneSkyPreset: (preset: DroneSkyPreset) => void;
  toggleDroneCameraView: () => void;
  requestDroneMouseControl: () => void;
}

interface DroneArcadeOverlayProps {
  token: string;
  stage: DroneStageApi | null;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const SKY_PRESETS: Array<{ id: DroneSkyPreset; label: string }> = [
  { id: 'day', label: '蔚蓝晴空' },
  { id: 'dusk', label: '落日晚霞' },
  { id: 'night', label: '赛博夜景' },
  { id: 'rain', label: '细雨霓虹' },
];

const INITIAL_HUD: DroneHudSnapshot = {
  mode: 'ring_rush',
  phase: 'ready',
  skyPreset: 'day',
  cameraView: 'third',
  pointerLocked: false,
  score: 0,
  timeLeftSec: 28,
  durationSec: 0,
  speedKmh: 0,
  speedRatio: 0,
  altitudeM: 10,
  pitchDeg: 0,
  rollDeg: 0,
  turboPct: 100,
  hull: 3,
  maxHull: 3,
  combo: 1,
  maxCombo: 1,
  lap: 1,
  ringsPassed: 0,
  bullseyeCount: 0,
  ringIndexInLap: 1,
  totalRingsPerLap: 20,
  dropsHit: 0,
  targetName: 'B5 口袋公园起飞门',
  targetDistM: 15,
  targetBearingDeg: 0,
  targetScreen: { x: 0.5, y: 0.45, onScreen: true, edgeAngleDeg: 0, altDeltaM: 0 },
  dropLocked: false,
  dropCooldownSec: 0,
  proximityLabel: '',
  boundaryWarn: false,
  callout: null,
  endReason: '',
};

export function DroneArcadeOverlay({
  token,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: DroneArcadeOverlayProps) {
  const [hud, setHud] = useState<DroneHudSnapshot>(INITIAL_HUD);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [settlement, setSettlement] = useState<{
    earnedCash: number;
    isNewRecord: boolean;
    personalBest: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittedRef = useRef(false);
  const lastActivityRef = useRef('');

  useEffect(() => {
    if (!stage) return;
    stage.startDroneMode((nextHud) => setHud(nextHud));
    return () => {
      stage.stopDroneMode();
    };
  }, [stage]);

  useEffect(() => {
    fetchArcadeLeaderboard(token, 'drone', hud.mode)
      .then((res) => setLeaderboard(res.leaderboard))
      .catch(() => {});
  }, [token, hud.mode]);

  useEffect(() => {
    if (hud.phase !== 'running') return;
    const label =
      hud.mode === 'ring_rush'
        ? `正在社区上空飞穿越机 · 穿环第 ${hud.lap} 圈`
        : `正在社区上空开穿越机空投 · 命中 ${hud.dropsHit} 单`;
    if (label !== lastActivityRef.current) {
      lastActivityRef.current = label;
      onActivityUpdate(label, hud.bullseyeCount);
    }
  }, [hud.phase, hud.mode, hud.lap, hud.dropsHit, hud.bullseyeCount, onActivityUpdate]);

  useEffect(() => {
    if (hud.phase !== 'gameover') {
      submittedRef.current = false;
      return;
    }
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);

    const metricLabel =
      hud.mode === 'ring_rush'
        ? `${hud.ringsPassed}环 · 第${hud.lap}圈 · 穿心${hud.bullseyeCount}`
        : `命中${hud.dropsHit}单 · 红心${hud.bullseyeCount}`;
    const highlightSummary =
      hud.mode === 'ring_rush'
        ? `在社区上空开穿越机穿过了 ${hud.ringsPassed} 个能量环（第${hud.lap}圈，${hud.score.toLocaleString()} 分）`
        : `开穿越机高空空投精准送达 ${hud.dropsHit} 单屋顶补给（${hud.score.toLocaleString()} 分）`;

    submitArcadeResult(token, {
      venueId: 'drone',
      modeKey: hud.mode,
      score: hud.score,
      metricLabel,
      durationSec: Math.max(1, hud.durationSec),
      streak: hud.bullseyeCount,
      highlightSummary,
    })
      .then((res) => {
        setLeaderboard(res.leaderboard);
        setSettlement({
          earnedCash: res.earnedCash,
          isNewRecord: res.isNewRecord,
          personalBest: res.personalBest,
        });
        onPocketCashChange(res.pocketCash);
        if (res.isNewRecord) {
          onToast(`🏆 刷新社区穿越机纪录！${hud.score.toLocaleString()} 分 (+¥${res.earnedCash})`);
        }
      })
      .catch(() => {
        setSettlement({ earnedCash: 0, isNewRecord: false, personalBest: hud.score });
      })
      .finally(() => setSubmitting(false));
  }, [
    hud.phase,
    hud.mode,
    hud.score,
    hud.ringsPassed,
    hud.lap,
    hud.dropsHit,
    hud.bullseyeCount,
    hud.durationSec,
    token,
    onPocketCashChange,
    onToast,
  ]);

  const handleStart = (mode: DroneMode = hud.mode) => {
    setSettlement(null);
    submittedRef.current = false;
    lastActivityRef.current = '';
    stage?.startDroneRun(mode);
  };

  const bearingArrow =
    hud.targetBearingDeg < -25 ? '◀' : hud.targetBearingDeg > 25 ? '▶' : '▲';
  const lowTime = hud.phase === 'running' && hud.timeLeftSec <= 8;
  const speedVignette =
    hud.phase === 'running' ? Math.max(0, Math.min(0.6, (hud.speedRatio - 0.25) * 0.75)) : 0;

  return (
    <div className="fixed inset-0 z-40 pointer-events-none select-none overflow-hidden">
      {/* Dynamic speed radial edge glow during dive / turbo */}
      {speedVignette > 0.02 && (
        <div
          className="absolute inset-0 transition-opacity duration-150"
          style={{
            opacity: speedVignette,
            background:
              'radial-gradient(ellipse at center, transparent 56%, rgba(34, 211, 238, 0.28) 100%)',
          }}
        />
      )}

      {/* Boundary soft-return alert */}
      {hud.phase === 'running' && hud.boundaryWarn && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-amber-950/90 border border-amber-400/70 text-amber-200 text-xs font-black tracking-wide shadow-xl animate-pulse">
          📡 接近社区边界 · 信号减弱自动拉回航向
        </div>
      )}

      {/* ── ACE-COMBAT 3D SCREEN-SPACE TARGET LOCK-ON RETICLE (IMPOSSIBLE TO LOSE THE RING OR ROOFTOP!) ── */}
      {(hud.phase === 'running' || hud.phase === 'ready') && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none transition-[left,top] duration-75"
          style={{
            left: `${(hud.targetScreen.x * 100).toFixed(2)}%`,
            top: `${(hud.targetScreen.y * 100).toFixed(2)}%`,
          }}
        >
          {hud.targetScreen.onScreen ? (
            <div className="flex flex-col items-center gap-1">
              <div
                className={`w-12 h-12 rounded-xl border-2 rotate-45 flex items-center justify-center shadow-lg ${
                  hud.mode === 'airdrop'
                    ? 'border-emerald-300 bg-emerald-400/10 shadow-emerald-400/40'
                    : 'border-amber-300 bg-cyan-400/10 shadow-cyan-400/50 animate-pulse'
                }`}
              >
                <div className="w-2 h-2 rounded-full bg-amber-300" />
              </div>
              <div className="px-2.5 py-0.5 rounded-full bg-slate-950/85 border border-amber-300/70 text-[11px] font-black text-amber-200 whitespace-nowrap shadow-xl">
                {hud.mode === 'ring_rush' ? '🎯 穿过此环' : '📦 空投靶心'} · {hud.targetDistM}m
                {hud.targetScreen.altDeltaM >= 6
                  ? ' · ↑按Space爬升'
                  : hud.targetScreen.altDeltaM <= -6
                    ? ' · ↓按Q下降'
                    : ''}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <div
                className="w-9 h-9 rounded-full bg-amber-400/95 text-slate-950 flex items-center justify-center font-black text-base shadow-xl shadow-amber-500/50 border-2 border-white"
                style={{ transform: `rotate(${hud.targetScreen.edgeAngleDeg}deg)` }}
              >
                ▲
              </div>
              <div className="px-2 py-0.5 rounded-full bg-slate-950/90 border border-amber-300 text-[10px] font-black text-amber-200 whitespace-nowrap shadow-lg">
                转向找目标 · {hud.targetDistM}m
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── AVIATION FPV HUD (Running only: lightweight cyan side tapes & center attitude cue) ── */}
      {hud.phase === 'running' && (
        <>
          {/* Center attitude & FPV crosshair */}
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-65">
            <div
              className="relative w-28 h-28 flex items-center justify-center transition-transform duration-75"
              style={{ transform: `rotate(${-hud.rollDeg * 0.6}deg)` }}
            >
              <div className="w-6 h-0.5 bg-cyan-300/80 -translate-x-5" />
              <div className="w-1.5 h-1.5 rounded-full border border-cyan-300" />
              <div className="w-6 h-0.5 bg-cyan-300/80 translate-x-5" />
            </div>
          </div>

          {/* Left Airspeed Tape */}
          <div className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 flex-col items-start gap-1 px-2.5 py-2 rounded-xl bg-slate-950/55 backdrop-blur-sm border border-cyan-400/30 text-cyan-200 font-mono">
            <span className="text-[9px] tracking-widest text-cyan-400/90">SPD</span>
            <span className="text-lg font-black tabular-nums leading-none">{hud.speedKmh}</span>
            <span className="text-[9px] text-slate-400">km/h</span>
          </div>

          {/* Right Altimeter Tape */}
          <div className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 flex-col items-end gap-1 px-2.5 py-2 rounded-xl bg-slate-950/55 backdrop-blur-sm border border-cyan-400/30 text-cyan-200 font-mono">
            <span className="text-[9px] tracking-widest text-cyan-400/90">ALT</span>
            <span className="text-lg font-black tabular-nums leading-none">{hud.altitudeM}</span>
            <span className="text-[9px] text-slate-400">m</span>
          </div>
        </>
      )}

      {/* ── TOP TELEMETRY BAR (Responsive, zero right-edge clipping) ── */}
      <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
        {/* Left: Score, Timer, Hull, Turbo */}
        <div className="flex flex-col gap-1.5 min-w-0">
          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-2xl bg-slate-950/75 backdrop-blur-md border border-cyan-400/25 shadow-xl text-white">
            <div className="shrink-0">
              <div className="text-[9px] uppercase tracking-wider text-cyan-300 font-bold">SCORE</div>
              <div className="text-xl font-black tabular-nums leading-none">
                {hud.score.toLocaleString()}
              </div>
            </div>
            <div className="h-6 w-px bg-white/15 shrink-0" />
            <div className="shrink-0">
              <div className="text-[9px] text-slate-400">倒计时</div>
              <div
                className={`text-base font-black tabular-nums leading-none ${
                  lowTime ? 'text-rose-400 animate-pulse' : 'text-amber-300'
                }`}
              >
                {hud.timeLeftSec.toFixed(1)}s
              </div>
            </div>
            <div className="h-6 w-px bg-white/15 shrink-0" />
            <div className="flex items-center gap-2 text-xs shrink-0">
              {hud.mode === 'ring_rush' ? (
                <div>
                  <div className="text-[9px] text-slate-400">第 {hud.lap} 圈</div>
                  <div className="font-bold tabular-nums text-cyan-200">
                    {hud.ringIndexInLap}/{hud.totalRingsPerLap} 环
                  </div>
                </div>
              ) : (
                <div>
                  <div className="text-[9px] text-slate-400">空投命中</div>
                  <div className="font-bold tabular-nums text-emerald-300">{hud.dropsHit} 单</div>
                </div>
              )}
            </div>
            {hud.combo > 1 && (
              <div className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-400 to-cyan-400 text-slate-950 text-xs font-black shrink-0">
                ×{hud.combo}
              </div>
            )}
          </div>

          {/* Hull durability + Turbo bar */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-950/70 border border-white/15">
              <Heart className="w-3 h-3 text-rose-400 fill-rose-400" />
              {Array.from({ length: hud.maxHull }).map((_, i) => (
                <span
                  key={i}
                  className={`w-4 h-1.5 rounded-full transition ${
                    i < hud.hull ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50' : 'bg-slate-700'
                  }`}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/70 border border-white/15">
              <Zap className="w-3 h-3 text-amber-300 fill-amber-300" />
              <div className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-amber-400 transition-all duration-75"
                  style={{ width: `${hud.turboPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: View toggle + Pause + Exit (always shrink-0) */}
        <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
          <button
            type="button"
            onClick={() => stage?.toggleDroneCameraView()}
            className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-cyan-400/30 text-cyan-200 text-xs font-semibold shadow-lg transition whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            {hud.cameraView === 'third' ? '跟拍 (V)' : 'FPV (V)'}
          </button>
          {(hud.phase === 'running' || hud.phase === 'paused') && (
            <button
              type="button"
              onClick={() => stage?.toggleDronePause()}
              className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-white/15 text-slate-100 text-xs font-semibold shadow-lg transition whitespace-nowrap"
            >
              {hud.phase === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {hud.phase === 'paused' ? '继续' : '暂停'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="退出高空穿越机"
            className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-rose-900/80 backdrop-blur-md border border-white/15 text-slate-200 hover:text-white text-xs font-semibold shadow-lg transition whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            返回
          </button>
        </div>
      </div>

      {/* Top-Center Live Target Bearing Beacon + Callout + Proximity */}
      {hud.phase === 'running' && (
        <div className="absolute top-16 sm:top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-950/78 backdrop-blur-md border border-cyan-400/45 text-xs font-bold text-cyan-100 shadow-xl whitespace-nowrap">
            <span className="text-amber-300">{bearingArrow}</span>
            <span>{hud.targetName}</span>
            <span className="text-cyan-300 tabular-nums">{hud.targetDistM} m</span>
          </div>

          {hud.proximityLabel && (
            <div className="px-3 py-0.5 rounded-full bg-cyan-950/85 border border-cyan-300/60 text-cyan-200 text-[11px] font-black shadow">
              ⚡ {hud.proximityLabel}
            </div>
          )}

          {hud.callout && (
            <div
              key={hud.callout.id}
              className={`px-4 py-1 rounded-full text-xs sm:text-sm font-black shadow-2xl border backdrop-blur-md animate-bounce whitespace-nowrap ${
                hud.callout.tone === 'gold'
                  ? 'bg-amber-950/88 border-amber-300/80 text-amber-200'
                  : hud.callout.tone === 'emerald'
                    ? 'bg-emerald-950/88 border-emerald-300/80 text-emerald-200'
                    : hud.callout.tone === 'rose'
                      ? 'bg-rose-950/88 border-rose-300/80 text-rose-200'
                      : 'bg-cyan-950/88 border-cyan-300/80 text-cyan-200'
              }`}
            >
              {hud.callout.text}
            </div>
          )}
        </div>
      )}

      {/* Bottom Live Control / Pointer-Lock / Airdrop Lock-On Prompt */}
      {hud.phase === 'running' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
          {hud.mode === 'airdrop' && (
            <div
              className={`px-4 py-1.5 rounded-full text-xs font-black border backdrop-blur-md shadow-xl transition ${
                hud.dropLocked
                  ? 'bg-amber-500/90 border-amber-200 text-slate-950 animate-pulse'
                  : 'bg-slate-950/75 border-cyan-400/40 text-cyan-200'
              }`}
            >
              {hud.dropLocked
                ? '🎯 靶心已锁定！按 左键 或 F 投掷补给箱'
                : hud.dropCooldownSec > 0
                  ? `补给箱装填中 ${hud.dropCooldownSec.toFixed(1)}s`
                  : '把青色地面落点环对准绿色靶心 · 左键 / F 甩投'}
            </div>
          )}

          {!hud.pointerLocked ? (
            <button
              type="button"
              onClick={() => stage?.requestDroneMouseControl()}
              className="pointer-events-auto flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-cyan-500/90 hover:bg-cyan-400 text-slate-950 text-xs font-black shadow-xl transition"
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              W前进 · A/D转向 · Space拉升 · Q下降 · Shift加速（点此可锁鼠标丝滑控俯冲）
            </button>
          ) : (
            hud.durationSec <= 8 && (
              <div className="px-4 py-1 rounded-full bg-slate-950/80 border border-cyan-400/40 text-xs text-slate-100 shadow-lg">
                {hud.mode === 'ring_rush' ? (
                  <>
                    沿着 <b className="text-cyan-300">发光光球</b> 飞进前方{' '}
                    <b className="text-amber-300">青金色大光环</b>！<b className="text-emerald-300">W</b> 前进 ·{' '}
                    <b className="text-cyan-300">A/D或鼠标</b> 转向 · <b className="text-amber-300">Space/Q</b> 升降
                  </>
                ) : (
                  <>
                    飞往 <b className="text-emerald-300">绿色光柱屋顶</b>，地面落点环变
                    <b className="text-amber-300">金色</b> 时按 <b className="text-amber-300">左键 / F</b> 投箱！
                  </>
                )}
              </div>
            )
          )}
        </div>
      )}

      {/* ── READY LAUNCH DOCK ── */}
      {hud.phase === 'ready' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(94vw,700px)] pointer-events-auto rounded-3xl bg-slate-950/84 backdrop-blur-xl border border-cyan-400/40 shadow-2xl p-4 text-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 text-[11px] font-bold">
                <Sparkles className="w-3 h-3" /> 100% 实景活态社区 · 0–90m 立体高空穿越
              </div>
              <h2 className="text-lg font-black text-white">🛸 蓉城穿越机 · 云端疾飞</h2>
            </div>

            <button
              type="button"
              onClick={() => handleStart(hud.mode)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 font-black text-sm shadow-lg shadow-cyan-500/30 transition transform active:scale-95"
            >
              <Zap className="w-4 h-4 fill-current" />
              立即起飞 (Space)
            </button>
          </div>

          {/* 2 Core Modes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => stage?.setDroneMode('ring_rush')}
              className={`text-left p-3 rounded-2xl border transition ${
                hud.mode === 'ring_rush'
                  ? 'bg-cyan-500/20 border-cyan-400 shadow-inner'
                  : 'bg-slate-900/75 border-slate-700/80 hover:border-slate-500'
              }`}
            >
              <div className="flex items-center gap-1.5 text-sm font-black text-white">
                <Target className="w-4 h-4 text-cyan-300" />
                🏁 无尽穿环竞速
              </div>
              <p className="text-[11px] text-slate-300 mt-1">
                20 环串联万象汇峡谷、B1 66m 螺旋俯瞰、双子塔俯冲与 B9 掠水！穿心 +5s 回满氮气，逐圈提速收环。
              </p>
            </button>

            <button
              type="button"
              onClick={() => stage?.setDroneMode('airdrop')}
              className={`text-left p-3 rounded-2xl border transition ${
                hud.mode === 'airdrop'
                  ? 'bg-emerald-500/20 border-emerald-400 shadow-inner'
                  : 'bg-slate-900/75 border-slate-700/80 hover:border-slate-500'
              }`}
            >
              <div className="flex items-center gap-1.5 text-sm font-black text-white">
                <Package className="w-4 h-4 text-emerald-300" />
                📦 90 秒屋顶精准空投
              </div>
              <p className="text-[11px] text-slate-300 mt-1">
                实时抛物线预测落点环，高空 35m+ 甩投享 2.5× 倍率，正中红心额外 +6 秒续时！
              </p>
            </button>
          </div>

          {/* Sky Preset + Controls + Top 1 */}
          <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400">天色：</span>
              {SKY_PRESETS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => stage?.setDroneSkyPreset(s.id)}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition ${
                    hud.skyPreset === s.id
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                      : 'bg-slate-900/70 border-slate-700/80 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => stage?.toggleDroneCameraView()}
                className="ml-1 flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-slate-900/80 border border-slate-700 text-amber-200 hover:border-amber-400"
              >
                <Camera className="w-3 h-3" />
                {hud.cameraView === 'third' ? '第三人称跟拍' : '纯 FPV 机头'}
              </button>
            </div>

            <ArcadeTopScoreStrip leader={leaderboard[0]} />
          </div>
        </div>
      )}

      {/* ── PAUSED MODAL ── */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm pointer-events-auto">
          <div className="w-80 rounded-3xl bg-slate-900/95 border border-cyan-400/35 shadow-2xl p-6 text-center space-y-4 text-white">
            <div className="text-lg font-black">⏸ 穿越机悬停暂停</div>
            <div className="text-xs text-slate-300">
              当前得分 <b className="text-cyan-300">{hud.score.toLocaleString()}</b> · 高度 {hud.altitudeM}m
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => stage?.toggleDronePause()}
                className="w-full py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black text-sm transition"
              >
                继续飞行
              </button>
              <button
                type="button"
                onClick={() => handleStart(hud.mode)}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition"
              >
                重新起飞
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2 rounded-xl bg-slate-800/70 hover:bg-rose-900/70 text-slate-300 font-semibold text-xs transition"
              >
                退出返回社区
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── GAME OVER RESULT & LEADERBOARD ── */}
      {hud.phase === 'gameover' && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm p-4 pointer-events-auto">
          <div className="w-[min(94vw,520px)] max-h-[88vh] overflow-y-auto rounded-3xl bg-slate-950/92 border border-cyan-400/40 shadow-2xl p-6 text-slate-100 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs text-cyan-300 font-semibold">{hud.endReason || '本局飞行结算'}</div>
                <h3 className="text-2xl font-black text-white mt-0.5">
                  {hud.score.toLocaleString()}{' '}
                  <span className="text-sm font-semibold text-cyan-300">分</span>
                </h3>
              </div>
              <SettlementCashBadge earnedCash={settlement?.earnedCash} />
            </div>

            {settlement?.isNewRecord && (
              <div className="px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500/25 to-cyan-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold">
                🏆 刷新社区穿越机新纪录！街坊们都抬头看见啦！
              </div>
            )}

            <div className="grid grid-cols-4 gap-2 text-center">
              {hud.mode === 'ring_rush' ? (
                <>
                  <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                    <div className="text-[10px] text-slate-400">穿环数</div>
                    <div className="text-sm font-black tabular-nums text-cyan-300">{hud.ringsPassed}</div>
                  </div>
                  <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                    <div className="text-[10px] text-slate-400">完成圈数</div>
                    <div className="text-sm font-black tabular-nums text-emerald-300">第 {hud.lap} 圈</div>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                    <div className="text-[10px] text-slate-400">空投命中</div>
                    <div className="text-sm font-black tabular-nums text-emerald-300">{hud.dropsHit} 单</div>
                  </div>
                  <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                    <div className="text-[10px] text-slate-400">耗时</div>
                    <div className="text-sm font-black tabular-nums text-white">{hud.durationSec}s</div>
                  </div>
                </>
              )}
              <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                <div className="text-[10px] text-slate-400">完美穿心/红心</div>
                <div className="text-sm font-black tabular-nums text-amber-300">🎯 {hud.bullseyeCount}</div>
              </div>
              <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                <div className="text-[10px] text-slate-400">最高连击</div>
                <div className="text-sm font-black tabular-nums text-sky-300">×{hud.maxCombo}</div>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                <span className="flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" />
                  {hud.mode === 'ring_rush' ? '无尽穿环竞速榜 Top 10' : '屋顶精准空投榜 Top 10'}
                </span>
                {submitting && <span className="text-[10px] text-slate-400 font-normal">正在结算…</span>}
              </div>
              {leaderboard.length === 0 ? (
                <div className="text-xs text-slate-400 py-2 text-center">暂无纪录，你就是社区王牌飞手！</div>
              ) : (
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  {leaderboard.map((row) => (
                    <div
                      key={`${row.rank}-${row.accountId}-${row.createdAt}`}
                      className="flex items-center justify-between text-xs px-2 py-1 rounded-lg bg-slate-950/60"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 text-center font-black ${
                            row.rank === 1
                              ? 'text-amber-300'
                              : row.rank === 2
                                ? 'text-slate-200'
                                : row.rank === 3
                                  ? 'text-orange-300'
                                  : 'text-slate-500'
                          }`}
                        >
                          #{row.rank}
                        </span>
                        <span className="truncate font-semibold text-slate-100">{row.displayName}</span>
                        <span className="text-[10px] text-slate-400 truncate">{row.metricLabel}</span>
                      </div>
                      <span className="font-black tabular-nums text-cyan-300 shrink-0 ml-2">
                        {row.score.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => handleStart(hud.mode)}
                className="flex-1 flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-slate-950 font-black text-sm shadow-lg transition"
              >
                <RotateCcw className="w-4 h-4" />
                再飞一局
              </button>
              <button
                type="button"
                onClick={() =>
                  handleStart(hud.mode === 'ring_rush' ? 'airdrop' : 'ring_rush')
                }
                className="px-4 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-cyan-200 font-bold text-xs transition flex items-center gap-1"
              >
                <Crosshair className="w-3.5 h-3.5" />
                {hud.mode === 'ring_rush' ? '切空投' : '切穿环'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-3 rounded-2xl bg-slate-800/80 hover:bg-rose-900/70 text-slate-200 font-semibold text-sm transition"
              >
                返回
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
