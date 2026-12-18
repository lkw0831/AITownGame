import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Coins,
  Flame,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry, ArcadeSubmitResponse } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type { BasketballHudSnapshot } from '../../diorama/BasketballController.js';
import type { ArcadeTimeMode } from '../../diorama/dioramaPalette.js';
import {
  VRM_STREETBALL_PLAYERS,
  type VrmStreetballPlayerId,
} from '../../engine/vrmFigure.js';
import {
  RIVALS,
  SPOTS,
  THREE_POINT_CONTEST_MAX_SCORE,
  THREE_POINT_RACKS,
  isDuelMode,
  type DuelMode,
  type StreetballMode,
} from '../../diorama/streetballSim.js';
import { ArcadeTimeSelector } from './arcadeOverlayUi';

interface BasketballStageApi {
  startBasketballMode: (opts: {
    displayName: string;
    onHudUpdate: (hud: BasketballHudSnapshot) => void;
    onActivityUpdate: (label: string, streak?: number) => void;
    onCloseRequest: () => void;
  }) => void;
  stopBasketballMode: () => void;
  startBasketballGame: (mode: StreetballMode, moneyRackIdx?: number) => void;
  setBasketballPlayerVrm: (id: VrmStreetballPlayerId) => void;
  setBasketballMoneyRack: (rackIdx: number) => void;
  previewBasketballMode: (mode: StreetballMode) => void;
  returnBasketballLobby: () => void;
  setBasketballSkyMode: (mode: ArcadeTimeMode) => void;
  toggleBasketballCamera: () => void;
  setBasketballMuted: (muted: boolean) => void;
}

interface BasketballArcadeOverlayProps {
  token: string;
  displayName: string;
  pocketCash: number;
  stage: BasketballStageApi | null;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const INITIAL_HUD: BasketballHudSnapshot = {
  phase: 'lobby',
  mode: 'shootout_60s',
  skyMode: 'community',
  cameraMode: 'side',
  playerVrmId: 'male',
  moneyRackIdx: 4,
  contestRackIdx: 0,
  contestBallInRack: 0,
  contestResults: [],
  contestMaxScore: THREE_POINT_CONTEST_MAX_SCORE,
  muted: false,
  score: 0,
  rivalScore: 0,
  timeLeft: 60,
  streak: 0,
  spotLabel: SPOTS[0].label,
  spotPoints: SPOTS[0].points,
  moneyball: false,
  onFire: false,
  duelRound: 1,
  duelTurn: 'player',
  playerDots: [null, null, null, null, null],
  rivalDots: [null, null, null, null, null],
  makes: 0,
  shotsTaken: 0,
  swishes: 0,
  maxStreak: 0,
  durationSec: 5,
  dragLine: null,
  callouts: [],
  shooterTag: null,
};

export function BasketballArcadeOverlay({
  token,
  displayName,
  pocketCash,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: BasketballArcadeOverlayProps) {
  const [hud, setHud] = useState<BasketballHudSnapshot>(INITIAL_HUD);
  const [boardMode, setBoardMode] = useState<StreetballMode>('shootout_60s');
  const [showBoard, setShowBoard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [personalBest, setPersonalBest] = useState(0);
  const [settlement, setSettlement] = useState<ArcadeSubmitResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittedRunRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onActivityRef = useRef(onActivityUpdate);
  onActivityRef.current = onActivityUpdate;

  useEffect(() => {
    if (!stage) return;
    stage.startBasketballMode({
      displayName,
      onHudUpdate: (next) => setHud(next),
      onActivityUpdate: (label, streak) => onActivityRef.current(label, streak),
      onCloseRequest: () => onCloseRef.current(),
    });
    return () => {
      stage.stopBasketballMode();
    };
  }, [displayName, stage]);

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
    void refreshLeaderboard(boardMode);
  }, [boardMode, refreshLeaderboard]);

  // Submit authoritative settlement once per finished match
  useEffect(() => {
    if (hud.phase !== 'finished') {
      submittedRunRef.current = false;
      return;
    }
    if (submittedRunRef.current) return;
    submittedRunRef.current = true;

    const isDuel = isDuelMode(hud.mode);
    const isContest = hud.mode === 'three_point_contest';
    const rival = isDuel ? RIVALS[hud.mode as DuelMode] : null;
    const playerWon = isDuel && hud.score > hud.rivalScore;
    const metricLabel = isDuel
      ? `${hud.score}:${hud.rivalScore} ${playerWon ? `胜${rival!.name}` : `负${rival!.name}`}`
      : isContest
        ? `${hud.score}/${hud.contestMaxScore}分 · ${hud.makes}/25中`
        : `${hud.score}分 · ${hud.makes}/${hud.shotsTaken}中`;
    const highlightSummary = isDuel
      ? `在街球斗牛赛以 ${hud.score}:${hud.rivalScore} 击败了${rival!.name}`
      : isContest
        ? `在 NBA 三分球大赛砍下 ${hud.score}/${hud.contestMaxScore} 分（空心 ${hud.swishes} 球）`
        : `在 60 秒三分狂潮轰下 ${hud.score} 分（最高 ${hud.maxStreak} 连中）`;

    setSubmitting(true);
    submitArcadeResult(token, {
      venueId: 'basketball',
      modeKey: hud.mode,
      score: hud.score,
      metricLabel,
      durationSec: Math.max(5, hud.durationSec),
      streak: hud.maxStreak,
      wonRival: playerWon ? rival!.name : undefined,
      highlightSummary,
    })
      .then((res) => {
        setSettlement(res);
        setLeaderboard(res.leaderboard);
        setPersonalBest(res.personalBest);
        onPocketCashChange(res.pocketCash);
        if (res.earnedCash > 0) {
          onToast(`🏀 街角球场结算：挣到烟火零花钱 +¥${res.earnedCash}！`);
        }
      })
      .catch((err) => {
        onToast(err instanceof Error ? err.message : '成绩结算失败');
      })
      .finally(() => {
        setSubmitting(false);
      });
  }, [hud, onPocketCashChange, onToast, token]);

  const handleStart = (targetMode: StreetballMode) => {
    setBoardMode(targetMode);
    setSettlement(null);
    setShowBoard(false);
    submittedRunRef.current = false;
    stage?.startBasketballGame(targetMode, hud.moneyRackIdx);
  };

  const isDuel = isDuelMode(hud.mode);
  const isContest = hud.mode === 'three_point_contest';
  const activeRival = isDuel ? RIVALS[hud.mode as DuelMode] : null;

  return (
    <div className="pointer-events-none fixed inset-0 z-40 select-none overflow-hidden">
      {/* Subtle golden On-Fire edge vignette */}
      {hud.onFire && hud.phase === 'playing' && (
        <div
          className="pointer-events-none absolute inset-0 animate-pulse"
          style={{
            boxShadow: 'inset 0 0 110px rgba(249, 115, 22, 0.36)',
          }}
        />
      )}

      {/* Screen-space slingshot drag indicator over 3D canvas */}
      {hud.dragLine && hud.phase === 'playing' && (
        <svg className="pointer-events-none absolute inset-0 w-full h-full">
          <line
            x1={hud.dragLine.x0}
            y1={hud.dragLine.y0}
            x2={hud.dragLine.x1}
            y2={hud.dragLine.y1}
            stroke="rgba(251, 191, 36, 0.72)"
            strokeWidth="2.5"
            strokeDasharray="6 6"
          />
          <circle cx={hud.dragLine.x0} cy={hud.dragLine.y0} r="5" fill="rgba(255, 251, 235, 0.65)" />
          <circle cx={hud.dragLine.x1} cy={hud.dragLine.y1} r="8" fill="rgba(251, 191, 36, 0.9)" />
        </svg>
      )}

      {/* Projected 3D Shooter Head Nameplate */}
      {hud.shooterTag && hud.phase === 'playing' && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full px-2.5 py-0.5 rounded-full bg-slate-950/82 backdrop-blur-sm border border-amber-500/40 text-[11px] font-bold shadow-lg whitespace-nowrap"
          style={{
            left: `${hud.shooterTag.xPct}%`,
            top: `${hud.shooterTag.yPct}%`,
            color: hud.shooterTag.isRival ? '#fca5a5' : '#fde68a',
          }}
        >
          {hud.shooterTag.label}
        </div>
      )}

      {/* Projected 3D Rim Floating Callouts */}
      {hud.callouts.map((c) => (
        <div
          key={c.id}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-center whitespace-nowrap px-3.5 py-1 rounded-2xl bg-slate-950/78 backdrop-blur-sm border border-white/15 shadow-2xl"
          style={{
            left: `${c.xPct}%`,
            top: `${c.yPct}%`,
            opacity: c.alpha,
          }}
        >
          <div
            className="text-xl sm:text-2xl font-black tracking-wide drop-shadow-[0_2px_6px_rgba(15,23,42,0.95)]"
            style={{ color: c.color }}
          >
            {c.text}
          </div>
          {c.sub && (
            <div className="text-xs font-extrabold text-amber-100">
              {c.sub}
            </div>
          )}
        </div>
      ))}

      {/* Top Frosted Gold Fullscreen HUD Bar */}
      <div className="pointer-events-auto absolute top-3 left-3 right-3 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-slate-950/78 backdrop-blur-md border border-amber-500/35 shadow-xl whitespace-nowrap shrink-0">
          <span className="text-base">🏀</span>
          <span className="font-bold text-amber-200 tracking-wide whitespace-nowrap">B5 街角篮球场</span>
          {hud.streak >= 3 && hud.phase === 'playing' && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-500/25 border border-orange-400 text-orange-200 font-bold animate-pulse whitespace-nowrap">
              <Flame className="w-3.5 h-3.5 text-orange-400 shrink-0" />
              {hud.onFire ? `手感火热 ×1.5 (${hud.streak}连)` : `${hud.streak} 连中`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-slate-950/78 backdrop-blur-md border border-amber-500/30 shadow-xl whitespace-nowrap shrink-0">
          <ArcadeTimeSelector
            value={hud.skyMode}
            onChange={(m) => stage?.setBasketballSkyMode(m)}
          />

          {/* Camera Mode Toggle (C) */}
          <button
            type="button"
            onClick={() => stage?.toggleBasketballCamera()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 transition whitespace-nowrap shrink-0"
            title="按 C 切换 3D 机位"
          >
            <Camera className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span className="hidden sm:inline">{hud.cameraMode === 'side' ? '侧视 3D' : '斜45°'}</span>
          </button>

          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/45 text-amber-200 font-semibold whitespace-nowrap shrink-0">
            <Coins className="w-3.5 h-3.5 text-amber-300 shrink-0" />¥{pocketCash}
          </span>

          <button
            type="button"
            onClick={() => setShowBoard((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition whitespace-nowrap shrink-0 ${
              showBoard
                ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="hidden sm:inline">社区榜</span>
          </button>

          <button
            type="button"
            onClick={() => stage?.setBasketballMuted(!hud.muted)}
            className="p-1.5 rounded-lg bg-slate-800/90 border border-slate-700 text-slate-300 hover:text-white shrink-0"
            title={hud.muted ? '开启球场音效' : '静音球场音效'}
          >
            {hud.muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-emerald-300" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-rose-900/75 border border-slate-700 hover:border-rose-500/60 text-slate-200 transition whitespace-nowrap shrink-0"
            title="ESC 返回街区"
          >
            <X className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">离开球场</span>
          </button>
        </div>
      </div>

      {/* Centered Live Scoreboard during Play */}
      {hud.phase === 'playing' && (
        <div className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-3 px-4 py-2 rounded-2xl bg-slate-950/78 backdrop-blur-md border border-amber-500/35 shadow-2xl text-xs">
            {isContest ? (
              <>
                <div className="text-center min-w-[74px]">
                  <div className="text-[10px] text-slate-400">三分大赛</div>
                  <div className="text-2xl font-black text-amber-300 leading-none font-mono">
                    {hud.score}
                    <span className="text-xs text-slate-400 font-semibold">/{hud.contestMaxScore}</span>
                  </div>
                </div>
                <div className="h-8 w-px bg-slate-700" />
                <div className="text-center min-w-[60px]">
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
                <div className="text-center min-w-[104px]">
                  <div className="text-[10px] text-slate-400">
                    第 {Math.min(5, hud.contestRackIdx + 1)}/5 架 · 第 {Math.min(5, hud.contestBallInRack + 1)}/5 球
                  </div>
                  <div className="font-bold text-amber-100">{hud.spotLabel}</div>
                  {hud.moneyball && <div className="text-[10px] text-amber-300 font-bold">★ 花球 2 分</div>}
                </div>
              </>
            ) : !isDuel ? (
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
                <div className="text-center min-w-[92px]">
                  <div className="text-[10px] text-slate-400">当前点位</div>
                  <div className="font-bold text-amber-100">
                    {hud.spotLabel} · {hud.spotPoints}分
                  </div>
                  {hud.moneyball && <div className="text-[10px] text-amber-300 font-bold">★ 金色花球 2×</div>}
                </div>
              </>
            ) : (
              <>
                <div className="text-right min-w-[92px]">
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
                <div className="px-3 py-1 rounded-xl bg-slate-900/90 border border-slate-700 text-center whitespace-nowrap">
                  <div className="text-[10px] text-slate-400">
                    {hud.duelRound > 5 ? '黄金加赛' : `第 ${hud.duelRound} / 5 轮`} · {hud.spotLabel} ({hud.spotPoints}分)
                  </div>
                  <div className="text-[11px] font-bold text-amber-200">
                    {hud.duelTurn === 'player' ? '轮到你出手' : `${activeRival?.name} 投篮中`}
                  </div>
                </div>
                <div className="text-left min-w-[92px]">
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

          {/* 5 Racks x 5 Balls Live Tracker Strip for NBA Three-Point Contest */}
          {isContest && hud.contestResults.length === 25 && (
            <div className="flex items-center gap-2 px-3 py-1 rounded-xl bg-slate-950/78 backdrop-blur-md border border-slate-700/80 shadow-lg whitespace-nowrap">
              <span className="text-[10px] text-slate-400 font-semibold hidden md:inline">25球进度</span>
              {THREE_POINT_RACKS.map((r, rIdx) => {
                const isCurrentRack = rIdx === hud.contestRackIdx;
                const isMoneyRack = rIdx === hud.moneyRackIdx;
                return (
                  <div
                    key={r.label}
                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded-lg border ${
                      isCurrentRack
                        ? 'bg-amber-500/20 border-amber-400/80'
                        : isMoneyRack
                          ? 'bg-amber-950/40 border-amber-500/35'
                          : 'border-transparent'
                    }`}
                  >
                    <span className={`text-[10px] font-semibold hidden sm:inline ${isMoneyRack ? 'text-amber-300' : 'text-slate-300'}`}>
                      {r.label === '弧顶正中' ? '弧顶' : r.label}
                      {isMoneyRack ? '★2分' : ''}
                    </span>
                    <div className="flex gap-0.5">
                      {[0, 1, 2, 3, 4].map((bIdx) => {
                        const st = hud.contestResults[rIdx * 5 + bIdx];
                        const cls =
                          st === 'money_hit'
                            ? 'bg-amber-300 ring-1 ring-amber-200'
                            : st === 'hit'
                              ? 'bg-emerald-400'
                              : st === 'miss'
                                ? 'bg-rose-500/70'
                                : st === 'money_pending'
                                  ? 'bg-amber-500/45 border border-amber-300/70'
                                  : 'bg-slate-700';
                        return <span key={bIdx} className={`w-2 h-2 rounded-full ${cls}`} />;
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Control Hint Pill — auto-hides after first shot */}
      {hud.phase === 'playing' && hud.shotsTaken === 0 && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-slate-950/80 backdrop-blur-md border border-slate-700/80 text-xs text-slate-200 whitespace-nowrap max-w-[94vw] truncate shadow-xl">
          <span className="text-amber-300 font-semibold">按住向后拖拽</span> 瞄准出手，或按住{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-200">Space</kbd> 蓄力 ·{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-200">C</kbd> 切机位
          {isContest ? ' · 普通 1 分 / 花球 2 分' : ' · 空心 +1 分'}
        </div>
      )}

      {/* Lobby Mode Selector floating directly over Live 3D Court Warmup */}
      {hud.phase === 'lobby' && (
        <div className="pointer-events-auto absolute inset-0 bg-slate-950/24 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl my-auto rounded-2xl bg-slate-950/84 backdrop-blur-md border border-amber-500/45 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.65)] space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-amber-200 tracking-wide">
                  🏀 成都烟火社区 · B5 街角篮球场 3D
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  全屏实景球场 · 拖拽拉弓或按住空格蓄力，全弧线 3D 跑位挣取「烟火零花钱」
                </p>
              </div>
              <div className="text-right text-xs text-slate-400 shrink-0">
                当前榜个人最佳
                <div className="text-base font-black text-amber-300 font-mono">{personalBest} 分</div>
              </div>
            </div>

            {/* VRM Character Selector (live preview on court!) */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-900/85 border border-slate-700/80">
              <span className="text-[11px] font-bold text-slate-300">上场球手形象</span>
              <div className="flex flex-wrap gap-1.5">
                {VRM_STREETBALL_PLAYERS.map((p) => {
                  const active = hud.playerVrmId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => stage?.setBasketballPlayerVrm(p.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                        active
                          ? 'bg-amber-500 text-slate-950 border-amber-300'
                          : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:border-amber-400/60'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Featured NBA Three-Point Contest Card with Live 3D Moneyball Rack Picker */}
            <div
              onMouseEnter={() => stage?.previewBasketballMode('three_point_contest')}
              className="p-4 rounded-xl bg-gradient-to-br from-amber-950/75 via-slate-900/92 to-slate-900/92 border border-amber-400/60 shadow-lg space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-black text-amber-200">
                    🏆 NBA 三分球大赛（5点 25球 · 70秒）
                  </span>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    绕三分线 5 个点依次投 25 球：普通球 1 分、彩色花球 2 分（满分 34 分）
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold shrink-0">
                  ¥8–¥55
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-bold text-amber-300 mr-1">★ 双倍得分点（该点5球全2分）：</span>
                  {THREE_POINT_RACKS.map((r, idx) => {
                    const chosen = hud.moneyRackIdx === idx;
                    return (
                      <button
                        key={r.label}
                        type="button"
                        onClick={() => {
                          stage?.previewBasketballMode('three_point_contest');
                          stage?.setBasketballMoneyRack(idx);
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${
                          chosen
                            ? 'bg-amber-400 text-slate-950 border-amber-200'
                            : 'bg-slate-800/90 text-slate-300 border-slate-700 hover:border-amber-400/60'
                        }`}
                      >
                        {r.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => handleStart('three_point_contest')}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition shrink-0"
                >
                  开始三分大赛 →
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onMouseEnter={() => stage?.previewBasketballMode('shootout_60s')}
                onClick={() => handleStart('shootout_60s')}
                className="group text-left p-3.5 rounded-xl bg-gradient-to-br from-orange-950/75 via-slate-900/90 to-slate-900/90 border border-orange-500/45 hover:border-amber-400 transition shadow-lg"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-orange-200 group-hover:text-amber-100">
                    ⏱️ 60 秒街球狂潮
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-300 text-[10px] font-bold">
                    ¥6–¥55
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
                  中投到超远 Logo 五点轮换 + 空心 +1 + 第 5 球花球 2× + 3 连中火焰 1.5×！
                </p>
                <div className="mt-2.5 text-[11px] font-bold text-amber-300">点击立刻开打 →</div>
              </button>

              <div className="p-3.5 rounded-xl bg-slate-900/88 border border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-sky-200">🔥 街坊球王 1v1 斗牛</span>
                  <span className="text-[10px] text-slate-400">5 轮回合 · 平分加赛</span>
                </div>
                <div className="space-y-1.5">
                  {(['duel_easy', 'duel_medium', 'duel_hard'] as const).map((k) => {
                    const r = RIVALS[k];
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => handleStart(k)}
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
      {hud.phase === 'finished' && (
        <div className="pointer-events-auto absolute inset-0 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-md my-auto rounded-2xl bg-slate-950/92 border border-amber-500/45 p-5 shadow-2xl space-y-4 text-center">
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
              <div className="p-2.5 rounded-xl bg-slate-800/85 border border-slate-700">
                <div className="text-[10px] text-slate-400">本局得分</div>
                <div className="text-xl font-black text-white font-mono">
                  {hud.score}
                  {isContest && <span className="text-xs text-slate-400">/{hud.contestMaxScore}</span>}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/45">
                <div className="text-[10px] text-amber-200">挣得零花钱</div>
                <div className="text-xl font-black text-amber-300 font-mono">
                  {submitting ? '...' : `+¥${settlement?.earnedCash ?? 0}`}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-800/85 border border-slate-700">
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
                onClick={() => handleStart(hud.mode)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                再来一局
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettlement(null);
                  stage?.returnBasketballLobby();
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
        <div className="pointer-events-auto absolute top-16 right-3 bottom-4 w-72 rounded-2xl bg-slate-950/90 backdrop-blur-md border border-amber-500/35 p-3 flex flex-col shadow-2xl">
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
                ['three_point_contest', '三分赛'],
                ['shootout_60s', '60s'],
                ['duel_easy', '初级'],
                ['duel_medium', '中级'],
                ['duel_hard', '大师'],
              ] as Array<[StreetballMode, string]>
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setBoardMode(k);
                  void refreshLeaderboard(k);
                }}
                className={`flex-1 py-1 rounded text-[10px] font-semibold transition ${
                  boardMode === k ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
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
  );
}
