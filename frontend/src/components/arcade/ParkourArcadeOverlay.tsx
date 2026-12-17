import { useEffect, useRef, useState } from 'react';
import {
  Flame,
  Magnet,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type {
  ParkourHudSnapshot,
  ParkourSkyMode,
  VrmParkourRunnerId,
} from '../../diorama/ParkourController.js';
import { VRM_PARKOUR_RUNNERS } from '../../engine/vrmFigure.js';

interface ParkourStageApi {
  startParkourMode: (onHud: (hud: ParkourHudSnapshot) => void) => void;
  stopParkourMode: () => void;
  startParkourRun: () => void;
  toggleParkourPause: () => void;
  setParkourSkyMode: (mode: ParkourSkyMode) => void;
  setParkourRunner: (id: VrmParkourRunnerId) => void;
}

interface ParkourArcadeOverlayProps {
  token: string;
  stage: ParkourStageApi | null;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const SKY_OPTIONS: Array<{ id: ParkourSkyMode; label: string }> = [
  { id: 'cycle', label: '环城昼夜巡演' },
  { id: 'community', label: '跟随社区' },
  { id: 'night', label: '赛博夜景' },
  { id: 'dawn', label: '清晨暖阳' },
];

const INITIAL_HUD: ParkourHudSnapshot = {
  phase: 'ready',
  score: 0,
  distanceM: 0,
  coins: 0,
  lap: 1,
  streetName: '北大街 · 万象汇 / IMAX 影城',
  speedKmh: 53,
  speedRatio: 0,
  combo: 1,
  maxCombo: 1,
  nearMissCount: 0,
  durationSec: 0,
  stumbleWarn: false,
  skyMode: 'cycle',
  runnerId: 'shino',
  magnetSec: 0,
  boardSec: 0,
  boostSec: 0,
  callout: null,
  deathReason: '',
};

export function ParkourArcadeOverlay({
  token,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: ParkourArcadeOverlayProps) {
  const [hud, setHud] = useState<ParkourHudSnapshot>(INITIAL_HUD);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [settlement, setSettlement] = useState<{
    earnedCash: number;
    isNewRecord: boolean;
    personalBest: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittedRunRef = useRef(false);
  const lastActivityLapRef = useRef(0);

  // Mount live 3D parkour controller directly on BoutiqueDioramaStage
  useEffect(() => {
    if (!stage) return;
    stage.startParkourMode((nextHud) => {
      setHud(nextHud);
    });
    return () => {
      stage.stopParkourMode();
    };
  }, [stage]);

  // Load initial Top 10 community leaderboard
  useEffect(() => {
    fetchArcadeLeaderboard(token, 'parkour', 'endless_loop')
      .then((res) => setLeaderboard(res.leaderboard))
      .catch(() => {});
  }, [token]);

  // Broadcast lap progress to town presence
  useEffect(() => {
    if (hud.phase === 'running' && hud.lap !== lastActivityLapRef.current) {
      lastActivityLapRef.current = hud.lap;
      onActivityUpdate(`正在社区环城跑酷 · 第 ${hud.lap} 圈`, hud.maxCombo);
    }
  }, [hud.phase, hud.lap, hud.maxCombo, onActivityUpdate]);

  // Auto-settle on Game Over (server-authoritative Pocket Cash + Top 10)
  useEffect(() => {
    if (hud.phase !== 'gameover') {
      submittedRunRef.current = false;
      return;
    }
    if (submittedRunRef.current) return;
    submittedRunRef.current = true;
    setSubmitting(true);
    submitArcadeResult(token, {
      venueId: 'parkour',
      modeKey: 'endless_loop',
      score: hud.score,
      metricLabel: `${hud.distanceM}m · ${hud.coins}金 · 第${hud.lap}圈`,
      durationSec: Math.max(1, hud.durationSec),
      streak: hud.nearMissCount,
      highlightSummary: `在社区大道跑酷跑了 ${hud.distanceM} 米、吃了 ${hud.coins} 枚金币（${hud.score.toLocaleString()} 分）`,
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
          onToast(`🏆 打破社区跑酷纪录！${hud.score.toLocaleString()} 分 (+¥${res.earnedCash})`);
        }
      })
      .catch(() => {
        setSettlement({ earnedCash: 0, isNewRecord: false, personalBest: hud.score });
      })
      .finally(() => setSubmitting(false));
  }, [
    hud.phase,
    hud.score,
    hud.distanceM,
    hud.coins,
    hud.lap,
    hud.durationSec,
    hud.nearMissCount,
    token,
    onPocketCashChange,
    onToast,
  ]);

  const handleStart = () => {
    setSettlement(null);
    submittedRunRef.current = false;
    lastActivityLapRef.current = 0;
    stage?.startParkourRun();
  };

  const handleSkyChange = (mode: ParkourSkyMode) => {
    stage?.setParkourSkyMode(mode);
  };

  const speedLineOpacity =
    hud.phase === 'running' ? Math.max(0, Math.min(0.65, (hud.speedRatio - 0.15) * 0.75)) : 0;

  return (
    <div className="fixed inset-0 z-40 pointer-events-none select-none overflow-hidden">
      {/* Subtle radial edge speedlines at high speed / Red-Oil Boost */}
      {speedLineOpacity > 0.02 && (
        <div
          className="absolute inset-0 transition-opacity duration-200"
          style={{
            opacity: speedLineOpacity,
            background:
              hud.boostSec > 0
                ? 'radial-gradient(ellipse at center, transparent 52%, rgba(251, 113, 133, 0.32) 100%)'
                : 'radial-gradient(ellipse at center, transparent 58%, rgba(56, 189, 248, 0.22) 100%)',
          }}
        />
      )}

      {/* Stumble warning red vignette pulse */}
      {hud.phase === 'running' && hud.stumbleWarn && (
        <div
          className="absolute inset-0 animate-pulse"
          style={{
            boxShadow: 'inset 0 0 90px rgba(244, 63, 94, 0.55)',
          }}
        />
      )}

      {/* ── TOP HUD BAR (Responsive — never clips on narrow/square windows!) ── */}
      <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
        {/* Left: Live telemetry pill */}
        <div className="flex flex-col gap-1.5 min-w-0">
          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-2xl bg-slate-950/72 backdrop-blur-md border border-white/15 shadow-xl text-white">
            <div className="shrink-0">
              <div className="text-[10px] uppercase tracking-wider text-emerald-300/90 font-semibold">
                SCORE
              </div>
              <div className="text-xl font-black tabular-nums leading-none">
                {hud.score.toLocaleString()}
              </div>
            </div>
            <div className="h-6 w-px bg-white/15 shrink-0" />
            <div className="flex items-center gap-2.5 text-xs shrink-0">
              <div>
                <div className="text-[10px] text-slate-400">距离</div>
                <div className="font-bold tabular-nums text-slate-100">{hud.distanceM} m</div>
              </div>
              <div>
                <div className="text-[10px] text-amber-300/90">金币</div>
                <div className="font-bold tabular-nums text-amber-300">🪙 {hud.coins}</div>
              </div>
              <div className="hidden sm:block">
                <div className="text-[10px] text-sky-300/90">配速</div>
                <div className="font-bold tabular-nums text-sky-200">{hud.speedKmh} km/h</div>
              </div>
            </div>
            {hud.combo > 1 && (
              <div className="px-2 py-0.5 rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 text-slate-950 text-xs font-black shadow shrink-0">
                ×{hud.combo}
              </div>
            )}
          </div>

          <div className="inline-flex items-center gap-2 self-start px-2.5 py-1 rounded-full bg-slate-950/65 backdrop-blur-md border border-emerald-400/30 text-[11px] text-emerald-100 font-medium max-w-[65vw] truncate">
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-300 font-bold shrink-0">
              第 {hud.lap} 圈
            </span>
            <span className="truncate">{hud.streetName}</span>
          </div>
        </div>

        {/* Right: Minimal Pause & Exit controls (always shrink-0 & fully visible) */}
        <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
          {(hud.phase === 'running' || hud.phase === 'paused') && (
            <button
              type="button"
              onClick={() => stage?.toggleParkourPause()}
              className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-white/15 text-slate-100 text-xs font-semibold shadow-lg transition whitespace-nowrap"
            >
              {hud.phase === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {hud.phase === 'paused' ? '继续' : '暂停'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="退出街区跑酷"
            className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-rose-900/80 backdrop-blur-md border border-white/15 text-slate-200 hover:text-white text-xs font-semibold shadow-lg transition whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            返回
          </button>
        </div>
      </div>

      {/* Floating center power-up bars & near-miss callout (zero layout push on top buttons!) */}
      <div className="absolute top-20 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
        <div className="flex items-center gap-2">
          {hud.magnetSec > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-950/85 border border-sky-400/60 text-sky-200 text-xs font-bold shadow-lg whitespace-nowrap">
              <Magnet className="w-3.5 h-3.5 text-sky-300" />
              磁铁 {hud.magnetSec.toFixed(1)}s
            </div>
          )}
          {hud.boardSec > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-950/85 border border-emerald-400/60 text-emerald-200 text-xs font-bold shadow-lg whitespace-nowrap">
              <Shield className="w-3.5 h-3.5 text-emerald-300" />
              滑板护盾 {hud.boardSec.toFixed(1)}s
            </div>
          )}
          {hud.boostSec > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-950/85 border border-rose-400/70 text-rose-200 text-xs font-bold shadow-lg animate-pulse whitespace-nowrap">
              <Flame className="w-3.5 h-3.5 text-rose-300" />
              红油冲刺 {hud.boostSec.toFixed(1)}s
            </div>
          )}
        </div>

        {hud.callout && hud.phase === 'running' && (
          <div
            key={hud.callout.id}
            className={`px-4 py-1.5 rounded-full text-sm font-black tracking-wide shadow-2xl border backdrop-blur-md animate-bounce whitespace-nowrap ${
              hud.callout.tone === 'cyan'
                ? 'bg-cyan-950/85 border-cyan-300/70 text-cyan-200'
                : hud.callout.tone === 'emerald'
                  ? 'bg-emerald-950/85 border-emerald-300/70 text-emerald-200'
                  : hud.callout.tone === 'rose'
                    ? 'bg-rose-950/85 border-rose-300/70 text-rose-200'
                    : 'bg-amber-950/85 border-amber-300/70 text-amber-200'
            }`}
          >
            {hud.callout.text}
          </div>
        )}
      </div>

      {/* Subtle bottom control hint only during first 5 seconds of a run */}
      {hud.phase === 'running' && hud.durationSec <= 5 && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-slate-950/70 backdrop-blur-md border border-white/15 text-xs text-slate-200 shadow-lg">
          <span className="font-bold text-emerald-300">A / D</span> 变道 ·{' '}
          <span className="font-bold text-amber-300">Space / W</span> 跳跃 & 二段前空翻 ·{' '}
          <span className="font-bold text-sky-300">S / ↓</span> 滑铲 / 空中速降砸地
        </div>
      )}

      {/* ── READY LAUNCH DOCK (Compact bottom dock so VRM hero & 300m avenue shine!) ── */}
      {hud.phase === 'ready' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(94vw,680px)] pointer-events-auto rounded-3xl bg-slate-950/82 backdrop-blur-xl border border-emerald-400/35 shadow-2xl p-4 text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                <Sparkles className="w-3 h-3" /> 2,046m 蓉城大风车全图赛道 · 312m 超长直道
              </div>
              <h2 className="text-lg font-black tracking-tight text-white">
                🏃 蓉城街区跑酷 · 烟火疾行
              </h2>
              <p className="text-[11px] text-slate-300">
                <span className="text-emerald-300 font-semibold">A/D</span> 变道 ·{' '}
                <span className="text-amber-300 font-semibold">Space/W</span> 跳跃 & 二段前空翻 ·{' '}
                <span className="text-sky-300 font-semibold">S/↓</span> 滑铲 / 空中速降
              </p>
            </div>

            <button
              type="button"
              onClick={handleStart}
              className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-slate-950 font-black text-sm shadow-lg shadow-emerald-500/30 transition transform active:scale-95"
            >
              <Zap className="w-4 h-4 fill-current" />
              立即开跑 (Space)
            </button>
          </div>

          <div className="mt-3 pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400">角色：</span>
              {VRM_PARKOUR_RUNNERS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => stage?.setParkourRunner(r.id)}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition ${
                    hud.runnerId === r.id
                      ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                      : 'bg-slate-900/70 border-slate-700/80 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {r.label}
                </button>
              ))}
              <span className="text-[11px] text-slate-400 ml-2">天色：</span>
              {SKY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSkyChange(opt.id)}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition ${
                    hud.skyMode === opt.id
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900/70 border-slate-700/80 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {leaderboard.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-200/90">
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  榜首：{leaderboard[0].displayName} ·{' '}
                  <b className="tabular-nums">{leaderboard[0].score.toLocaleString()}</b> 分
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── PAUSED CARD ── */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/45 backdrop-blur-sm pointer-events-auto">
          <div className="w-80 rounded-3xl bg-slate-900/95 border border-white/15 shadow-2xl p-6 text-center space-y-4 text-white">
            <div className="text-lg font-black">⏸ 跑酷已暂停</div>
            <div className="text-xs text-slate-300">
              当前得分 <b className="text-emerald-300">{hud.score.toLocaleString()}</b> · {hud.distanceM}m
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => stage?.toggleParkourPause()}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm transition"
              >
                继续疾行
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition"
              >
                重新开跑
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
          <div className="w-[min(94vw,520px)] max-h-[88vh] overflow-y-auto rounded-3xl bg-slate-950/92 border border-emerald-400/35 shadow-2xl p-6 text-slate-100 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs text-rose-300 font-semibold">{hud.deathReason || '本局跑酷结束'}</div>
                <h3 className="text-2xl font-black text-white mt-0.5">
                  {hud.score.toLocaleString()} <span className="text-sm font-semibold text-emerald-300">分</span>
                </h3>
              </div>
              {settlement && settlement.earnedCash > 0 && (
                <div className="px-3 py-1.5 rounded-2xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-black">
                  +¥{settlement.earnedCash} 零花钱
                </div>
              )}
            </div>

            {settlement?.isNewRecord && (
              <div className="px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500/25 to-emerald-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold">
                🏆 刷新全社区跑酷新纪录！
              </div>
            )}

            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                <div className="text-[10px] text-slate-400">距离</div>
                <div className="text-sm font-black tabular-nums text-white">{hud.distanceM} m</div>
              </div>
              <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                <div className="text-[10px] text-slate-400">金币</div>
                <div className="text-sm font-black tabular-nums text-amber-300">🪙 {hud.coins}</div>
              </div>
              <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                <div className="text-[10px] text-slate-400">圈数</div>
                <div className="text-sm font-black tabular-nums text-emerald-300">第 {hud.lap} 圈</div>
              </div>
              <div className="rounded-2xl bg-slate-900/90 border border-white/10 p-2.5">
                <div className="text-[10px] text-slate-400">险避/连击</div>
                <div className="text-sm font-black tabular-nums text-cyan-300">
                  {hud.nearMissCount} / ×{hud.maxCombo}
                </div>
              </div>
            </div>

            {/* Community Top 10 */}
            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                <span className="flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" /> 社区环城跑酷榜 Top 10
                </span>
                {submitting && <span className="text-[10px] text-slate-400 font-normal">正在结算…</span>}
              </div>
              {leaderboard.length === 0 ? (
                <div className="text-xs text-slate-400 py-2 text-center">暂无纪录，你就是第一名！</div>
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
                      <span className="font-black tabular-nums text-emerald-300 shrink-0 ml-2">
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
                onClick={handleStart}
                className="flex-1 flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-slate-950 font-black text-sm shadow-lg transition"
              >
                <RotateCcw className="w-4 h-4" />
                再来一局
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm transition"
              >
                返回社区
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
