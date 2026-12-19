import { useEffect, useRef, useState } from 'react';
import { Crosshair, Play, RotateCcw, Shield, Trophy, Volume2, VolumeX, X } from 'lucide-react';
import type { ArcadeLeaderboardEntry, ArcadeSubmitResponse } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api';
import type { BoutiqueDioramaStage } from '../../diorama/BoutiqueDioramaStage';
import {
  BREAKOUT_DIFFICULTIES,
  type BreakoutDifficultyId,
  type BreakoutHudSnapshot,
} from '../../diorama/BreakoutController';
import { ArcadeTimeSelector, ArcadeTopScoreStrip, SettlementCashBadge } from './arcadeOverlayUi';

interface BreakoutOverlayProps {
  token: string;
  stage: BoutiqueDioramaStage | null;
  onPocketCashChange: (cash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const COMPASS_MARKS: ReadonlyArray<{ deg: number; label: string }> = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: 225, label: 'SW' },
  { deg: 270, label: 'W' },
  { deg: 315, label: 'NW' },
];

export function BreakoutOverlay({
  token,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: BreakoutOverlayProps) {
  const [hud, setHud] = useState<BreakoutHudSnapshot | null>(null);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [personalBest, setPersonalBest] = useState(0);
  const [submitResult, setSubmitResult] = useState<ArcadeSubmitResponse | null>(null);
  const submittedRef = useRef(false);
  const lastPhaseRef = useRef<string>('ready');

  useEffect(() => {
    if (!stage) return;
    stage.startBreakoutMode((snap) => setHud(snap));
    return () => {
      stage.stopBreakoutMode();
    };
  }, [stage]);

  useEffect(() => {
    fetchArcadeLeaderboard(token, 'breakout', 'helipad_extract')
      .then((res) => {
        setLeaderboard(res.leaderboard);
        setPersonalBest(res.personalBest);
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!hud) return;
    if (hud.phase === 'playing' && lastPhaseRef.current !== 'playing') {
      submittedRef.current = false;
      setSubmitResult(null);
      onActivityUpdate('正在全城「社畜突围」冲向停机坪');
    }
    if ((hud.phase === 'victory' || hud.phase === 'failed') && !submittedRef.current) {
      submittedRef.current = true;
      const shouldSubmit = hud.phase === 'victory' || hud.elapsedSec >= 15;
      if (shouldSubmit) {
        const finalScore = hud.phase === 'victory' ? hud.score : Math.round(hud.score * 0.45);
        const label =
          hud.phase === 'victory'
            ? `[${hud.difficultyLabel}] ${fmtClock(hud.elapsedSec)} 撤离 · ${hud.kills}杀/${hud.headshots}爆头`
            : `[${hud.difficultyLabel}] 阵亡 · ${hud.kills}杀/${hud.headshots}爆头`;
        submitArcadeResult(token, {
          venueId: 'breakout',
          modeKey: 'helipad_extract',
          score: finalScore,
          metricLabel: label,
          durationSec: Math.max(1, Math.round(hud.elapsedSec)),
          streak: hud.maxStreak,
          highlightSummary:
            hud.phase === 'victory'
              ? `在社畜突围【${hud.difficultyLabel}】难度中 ${fmtClock(hud.elapsedSec)} 杀穿街区乘直升机撤离（${hud.kills}杀 · ${finalScore}分）`
              : undefined,
        })
          .then((res) => {
            if (res.ok) {
              setSubmitResult(res);
              setLeaderboard(res.leaderboard);
              setPersonalBest(res.personalBest);
              onPocketCashChange(res.pocketCash);
              if (res.isNewRecord) onToast('🏆 刷新「社畜突围」全服撤离纪录！');
            }
          })
          .catch(() => {});
      }
    }
    lastPhaseRef.current = hud.phase;
  }, [hud, token, onActivityUpdate, onPocketCashChange, onToast]);

  const handleStart = () => {
    setSubmitResult(null);
    submittedRef.current = false;
    stage?.startBreakoutRun(hud?.difficulty);
  };

  const handleSelectDifficulty = (id: BreakoutDifficultyId) => {
    stage?.setBreakoutDifficulty(id);
  };

  if (!hud) return null;

  const isPlaying = hud.phase === 'playing';
  const isScenicFlight = isPlaying && hud.stage === 'scenic_flight';
  const isCombatHud = isPlaying && !isScenicFlight;
  const lowHp = hud.hp <= 38;
  const urgentTime = hud.timeRemainingSec <= 45;
  const objOffsetPct = Math.max(-46, Math.min(46, (hud.objectiveBearingDeg / 90) * 46));
  const activeDiff = BREAKOUT_DIFFICULTIES.find((d) => d.id === hud.difficulty) ?? BREAKOUT_DIFFICULTIES[1];

  return (
    <div className="fixed inset-0 z-40 pointer-events-none select-none font-sans text-slate-100">
      {/* Low-HP & hit crimson screen-edge pulse */}
      {isCombatHud && (lowHp || hud.damageFlash > 0.05) && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-100"
          style={{
            opacity: Math.min(0.85, (lowHp ? (38 - hud.hp) / 55 : 0) + hud.damageFlash * 0.55),
            boxShadow: 'inset 0 0 110px 28px rgba(220, 38, 38, 0.85)',
          }}
        />
      )}

      {/* DMR Precision Optical Sniper Scope Overlay */}
      {isCombatHud && hud.dmrScoped && (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center">
          <div
            className="w-full h-full"
            style={{
              background:
                'radial-gradient(circle at center, transparent 0%, transparent 33%, rgba(2,6,23,0.96) 35.5%, rgba(2,6,23,0.99) 100%)',
            }}
          />
          <div className="fixed inset-x-0 top-1/2 h-[1px] bg-emerald-400/70" />
          <div className="fixed inset-y-0 left-1/2 w-[1px] bg-emerald-400/70" />
          <div className="fixed w-2 h-2 rounded-full bg-red-500 shadow-[0_0_8px_#ef4444]" />
        </div>
      )}

      {/* CINEMATIC VICTORY SCENIC FLIGHT HUD (Open Cabin Doorway Panorama Back to B9 Start) */}
      {isScenicFlight && (
        <>
          <div className="fixed top-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
            <div className="px-5 py-1.5 rounded-full bg-amber-950/85 border border-amber-400/70 backdrop-blur-md text-amber-100 text-xs font-black tracking-wide shadow-2xl">
              🚁 撤离成功 · 凯旋高空巡游返航中（{hud.difficultyBadge} · 战绩分 {hud.score.toLocaleString()} 已锁定）
            </div>
            <div className="text-[11px] text-slate-200/90 bg-slate-950/60 px-3 py-0.5 rounded-full backdrop-blur-sm">
              自由移动/按住左键拖动视角，俯瞰刚打完的 300m 成都烟火社区与高空赛道！
            </div>
          </div>
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2.5 pointer-events-auto">
            <div className="w-80 flex items-center justify-between text-[11px] font-bold text-slate-200 px-1">
              <span>B1 科创中心停机坪</span>
              <span className="text-amber-300 tabular-nums">返航进度 {hud.scenicFlightPct}%</span>
              <span>B9 东南角出发点</span>
            </div>
            <div className="w-80 h-2 rounded-full bg-slate-950/80 border border-amber-400/50 overflow-hidden shadow-lg">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 via-amber-300 to-emerald-400 transition-all duration-100"
                style={{ width: `${hud.scenicFlightPct}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => stage?.skipBreakoutScenicFlight()}
              className="px-4 py-1.5 rounded-xl bg-slate-950/85 hover:bg-slate-800 border border-slate-600/70 text-xs font-bold text-slate-200 shadow-lg"
            >
              按 [Space] 或点击跳过巡游 · 直接结算
            </button>
          </div>
        </>
      )}

      {/* ACTIVE PLAYING 3A MINIMALIST TACTICAL HUD */}
      {isCombatHud && (
        <>
          {/* Top Left: Compact Rotating Tactical Radar (56m scan: gunshot-exposed mercs, zombies, oil drums, car alarm) */}
          <div className="fixed top-3 left-3 flex flex-col items-center gap-1">
            <div className="relative w-28 h-28 rounded-full bg-slate-950/80 border border-slate-600/75 backdrop-blur-sm shadow-xl overflow-hidden">
              <svg viewBox="-60 -60 120 120" className="w-full h-full">
                {/* Range rings & crosshairs */}
                <circle cx="0" cy="0" r="54" fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth="1" />
                <circle cx="0" cy="0" r="32" fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth="0.8" strokeDasharray="3 3" />
                <line x1="-54" y1="0" x2="54" y2="0" stroke="rgba(148,163,184,0.12)" strokeWidth="0.8" />
                <line x1="0" y1="-54" x2="0" y2="54" stroke="rgba(148,163,184,0.12)" strokeWidth="0.8" />
                {/* Forward player FOV cone */}
                <path d="M 0 0 L -32 -46 A 56 56 0 0 1 32 -46 Z" fill="rgba(56,189,248,0.11)" />
                {/* Objective directional chevron pinned to radar rim */}
                <g transform={`rotate(${hud.objectiveBearingDeg})`}>
                  <polygon points="0,-54 -5,-45 5,-45" fill="#fbbf24" />
                </g>
                {/* Live tactical blips */}
                {hud.radarBlips.map((b, idx) => {
                  const cx = b.rx * 50;
                  const cy = b.rz * 50;
                  if (b.kind === 'alarm') {
                    return (
                      <g key={`al-${idx}`}>
                        <circle cx={cx} cy={cy} r="7" fill="none" stroke="#22d3ee" strokeWidth="1.6" opacity="0.9" />
                        <circle cx={cx} cy={cy} r="2.8" fill="#22d3ee" />
                      </g>
                    );
                  }
                  if (b.kind === 'drum') {
                    return <rect key={`dr-${idx}`} x={cx - 2.6} y={cy - 2.6} width="5.2" height="5.2" fill="#f97316" stroke="#fef08a" strokeWidth="0.8" />;
                  }
                  if (b.kind === 'merc') {
                    return <polygon key={`mc-${idx}`} points={`${cx},${cy - 4.2} ${cx + 3.6},${cy} ${cx},${cy + 4.2} ${cx - 3.6},${cy}`} fill="#ef4444" />;
                  }
                  return <circle key={`zb-${idx}`} cx={cx} cy={cy} r="2.7" fill="#a3e635" />;
                })}
                {/* Player center triangle */}
                <polygon points="0,-5.5 4.2,4.5 -4.2,4.5" fill="#ffffff" />
              </svg>
            </div>
            <div className="flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-slate-950/75 border border-slate-700/60 text-[10px] text-slate-300">
              <span><b className="text-red-400">◆</b>暗影</span>
              <span><b className="text-lime-400">●</b>古尸</span>
              <span><b className="text-orange-400">■</b>油桶</span>
              {hud.activeAlarmSec > 0 && <span className="text-cyan-300 font-bold animate-pulse">🚨{hud.activeAlarmSec}s</span>}
            </div>
          </div>

          {/* Top Center: Tactical Compass + Objective + Countdown */}
          <div className="fixed top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
            <div className="relative w-80 h-7 rounded-full bg-slate-950/75 border border-slate-700/70 backdrop-blur-sm overflow-hidden flex items-center justify-center">
              {COMPASS_MARKS.map((m) => {
                const diff = (((m.deg - hud.yawDeg) % 360) + 540) % 360 - 180;
                if (Math.abs(diff) > 85) return null;
                const xPct = 50 + (diff / 90) * 46;
                return (
                  <span
                    key={m.label}
                    className="absolute text-[10px] font-bold tracking-wider text-slate-300/80"
                    style={{ left: `${xPct}%`, transform: 'translateX(-50%)' }}
                  >
                    {m.label}
                  </span>
                );
              })}
              {/* Objective Diamond Marker */}
              <div
                className="absolute top-1/2 -translate-y-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black shadow"
                style={{ left: `${50 + objOffsetPct}%`, transform: 'translate(-50%, -50%)' }}
              >
                <span>◆</span>
                <span className="tabular-nums">{hud.objectiveDistM}m</span>
              </div>
            </div>

            <div className="flex items-center gap-3 px-4 py-1 rounded-full bg-slate-950/75 border border-slate-700/60 backdrop-blur-sm text-xs">
              <span
                className={`font-black tabular-nums tracking-wider ${
                  urgentTime ? 'text-red-400 animate-pulse' : 'text-amber-300'
                }`}
              >
                ⏱ {fmtClock(hud.timeRemainingSec)}
              </span>
              <span className="text-slate-500">|</span>
              <span className="font-semibold text-slate-100">{hud.objectiveLabel}</span>
            </div>

            {hud.stage === 'lift_ride' && (
              <div className="w-64 h-1.5 rounded-full bg-slate-900/90 overflow-hidden border border-cyan-400/50">
                <div className="h-full bg-cyan-400 transition-all duration-100" style={{ width: `${hud.liftProgressPct}%` }} />
              </div>
            )}
            {hud.stage === 'helipad_hold' && (
              <div className="flex flex-col items-center gap-1">
                <div className="w-64 h-1.5 rounded-full bg-slate-900/90 overflow-hidden border border-amber-400/60">
                  <div
                    className="h-full bg-amber-400 transition-all duration-100"
                    style={{ width: `${Math.round((1 - hud.heliHoldSec / 30) * 100)}%` }}
                  />
                </div>
                {hud.roofEnemiesRemaining > 0 && (
                  <div className="px-3 py-0.5 rounded-full bg-rose-950/90 border border-rose-400/75 text-rose-100 text-[11px] font-black animate-pulse">
                    天台剩余敌兵：{hud.roofEnemiesRemaining} 名（全部清空后直升机才敢降落！）
                  </div>
                )}
              </div>
            )}

            {hud.callout && (
              <div
                className={`mt-1 px-4 py-1.5 rounded-xl border text-xs font-bold shadow-lg backdrop-blur-md ${
                  hud.callout.tone === 'danger'
                    ? 'bg-red-950/85 border-red-400/70 text-red-100'
                    : hud.callout.tone === 'gold'
                      ? 'bg-amber-950/85 border-amber-400/70 text-amber-100'
                      : 'bg-sky-950/85 border-cyan-400/70 text-cyan-100'
                }`}
              >
                {hud.callout.text}
              </div>
            )}
          </div>

          {/* Top Right: Score + Difficulty Badge + Kill Feed + Live Perf Pill */}
          <div className="fixed top-3 right-3 flex flex-col items-end gap-1.5">
            <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-950/75 border border-slate-700/60 backdrop-blur-sm text-xs">
              <span
                className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-slate-900 border border-slate-600/80"
                style={{ color: activeDiff.accentHex }}
              >
                {hud.difficultyBadge} ×{hud.scoreMul}
              </span>
              {hud.onSkyway && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-cyan-950/90 border border-cyan-400/60 text-cyan-200">
                  ☁️ 高空赛道
                </span>
              )}
              <span className="font-black text-amber-300 tabular-nums">{hud.score.toLocaleString()} 分</span>
              <span className="text-slate-400 tabular-nums">
                击杀 <b className="text-white">{hud.kills}</b> · 爆头 <b className="text-rose-400">{hud.headshots}</b>
              </span>
              <span className="text-[10px] font-mono text-emerald-300/90 border-l border-slate-700 pl-2">
                {hud.fps} FPS · {hud.renderScale.toFixed(2)}x · {hud.drawCalls} DC
              </span>
            </div>
            <div className="flex flex-col items-end gap-1">
              {hud.killFeed.map((item) => (
                <div
                  key={item.id}
                  className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold backdrop-blur-sm ${
                    item.headshot
                      ? 'bg-rose-950/80 border border-rose-500/60 text-rose-200'
                      : 'bg-slate-950/75 border border-slate-700/60 text-slate-200'
                  }`}
                >
                  {item.text}
                </div>
              ))}
            </div>
          </div>

          {/* Center Crosshair + ADS Pinpoint Dot + Hitmarker + Directional Damage Arc */}
          <div className="fixed inset-0 flex items-center justify-center">
            {!hud.dmrScoped && !hud.ads && (
              <div className="relative">
                <div
                  className={`w-1.5 h-1.5 rounded-full shadow-[0_0_4px_#000] transition-colors ${
                    hud.aimingAtEnemy ? 'bg-rose-500 scale-125' : 'bg-white/95'
                  }`}
                />
                <div
                  className={`absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 shadow ${
                    hud.aimingAtEnemy ? 'bg-rose-400' : 'bg-white/90'
                  }`}
                  style={{ bottom: `${hud.crosshairSpreadPx}px` }}
                />
                <div
                  className={`absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 shadow ${
                    hud.aimingAtEnemy ? 'bg-rose-400' : 'bg-white/90'
                  }`}
                  style={{ top: `${hud.crosshairSpreadPx}px` }}
                />
                <div
                  className={`absolute top-1/2 -translate-y-1/2 h-[2px] w-2.5 shadow ${
                    hud.aimingAtEnemy ? 'bg-rose-400' : 'bg-white/90'
                  }`}
                  style={{ right: `${hud.crosshairSpreadPx}px` }}
                />
                <div
                  className={`absolute top-1/2 -translate-y-1/2 h-[2px] w-2.5 shadow ${
                    hud.aimingAtEnemy ? 'bg-rose-400' : 'bg-white/90'
                  }`}
                  style={{ left: `${hud.crosshairSpreadPx}px` }}
                />
              </div>
            )}
            {/* Crisp pinpoint center reticle during AR/SG ADS so exact bullet impact pixel is 100% clear */}
            {!hud.dmrScoped && hud.ads && (
              <div
                className={`w-1.5 h-1.5 rounded-full shadow-[0_0_6px_rgba(239,68,68,0.95)] ${
                  hud.aimingAtEnemy ? 'bg-amber-300 scale-125' : 'bg-red-500'
                }`}
              />
            )}

            {/* Hitmarker X */}
            {hud.hitMarkerKind !== 'none' && (
              <div
                key={hud.hitMarkerSeq}
                className={`absolute w-7 h-7 flex items-center justify-center ${
                  hud.hitMarkerKind === 'kill' || hud.hitMarkerKind === 'headshot'
                    ? 'text-rose-400 scale-125'
                    : hud.hitMarkerKind === 'shield'
                      ? 'text-cyan-300'
                      : 'text-white'
                }`}
              >
                <span className="text-xl font-black drop-shadow-[0_0_6px_rgba(0,0,0,0.9)]">✕</span>
              </div>
            )}

            {/* Directional Damage Arc */}
            {hud.damageDirDeg !== null && (
              <div
                className="absolute w-36 h-36 rounded-full border-t-[5px] border-red-500/90"
                style={{ transform: `rotate(${hud.damageDirDeg}deg)` }}
              />
            )}
          </div>

          {/* Context Prompt Pill (B1 Lift / Boarding) */}
          {hud.interactPrompt && (
            <div className="fixed bottom-28 left-1/2 -translate-x-1/2 px-5 py-2 rounded-2xl bg-cyan-950/90 border-2 border-cyan-400 text-cyan-100 text-sm font-black shadow-2xl animate-pulse">
              {hud.interactPrompt}
            </div>
          )}

          {/* Bottom Left: HP & Tactical Armor Bars */}
          <div className="fixed bottom-4 left-4 w-64 p-3 rounded-2xl bg-slate-950/75 border border-slate-700/60 backdrop-blur-sm space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Shield className="w-3.5 h-3.5" /> 战术护甲
              </span>
              <span className="tabular-nums text-cyan-200">
                {hud.armor}/{hud.maxArmor}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-all duration-100"
                style={{ width: `${(hud.armor / hud.maxArmor) * 100}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-bold pt-0.5">
              <span className={lowHp ? 'text-red-400' : 'text-emerald-300'}>生命值 HP</span>
              <span className={`tabular-nums text-sm font-black ${lowHp ? 'text-red-400' : 'text-white'}`}>
                {hud.hp}/{hud.maxHp}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  lowHp ? 'bg-gradient-to-r from-red-600 to-rose-400' : 'bg-gradient-to-r from-emerald-500 to-lime-300'
                }`}
                style={{ width: `${(hud.hp / hud.maxHp) * 100}%` }}
              />
            </div>
          </div>

          {/* Bottom Right: Magazine Counter + 3 Weapons + Frag Cooldown */}
          <div className="fixed bottom-4 right-4 p-3 rounded-2xl bg-slate-950/75 border border-slate-700/60 backdrop-blur-sm flex flex-col items-end gap-2 min-w-[230px]">
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-bold text-slate-300">{hud.weaponName}</span>
              <span className="text-3xl font-black tabular-nums tracking-tight text-white">
                {hud.reloading ? '换弹' : hud.magAmmo}
              </span>
              <span className="text-sm font-bold text-amber-400">/ ∞</span>
            </div>
            {hud.reloading && (
              <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-amber-400" style={{ width: `${Math.round(hud.reloadRatio * 100)}%` }} />
              </div>
            )}
            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              {(
                [
                  ['ar', '1 步枪'],
                  ['sg', '2 霰弹'],
                  ['dmr', '3 狙击'],
                ] as const
              ).map(([id, label]) => (
                <span
                  key={id}
                  className={`px-2 py-0.5 rounded-md border ${
                    hud.weapon === id
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-900/80 text-slate-400 border-slate-700'
                  }`}
                >
                  {label}
                </span>
              ))}
              <span
                className={`px-2 py-0.5 rounded-md border tabular-nums ${
                  hud.fragCooldown <= 0
                    ? 'bg-rose-500/25 text-rose-200 border-rose-400/60'
                    : 'bg-slate-900/80 text-slate-500 border-slate-700'
                }`}
              >
                G 雷{hud.fragCooldown > 0 ? ` ${Math.ceil(hud.fragCooldown)}s` : ''}
              </span>
            </div>
            <div className="text-[10px] text-slate-400">
              右键/F 开镜 · R 换弹 · H 车警引尸 · V 推击 · Ctrl/C 蹲伏 · Shift+C 滑铲 · ESC 暂停
            </div>
          </div>
        </>
      )}

      {/* READY BRIEFING MODAL */}
      {hud.phase === 'ready' && (
        <div className="fixed inset-0 pointer-events-auto flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-xl rounded-3xl bg-slate-950/92 border border-rose-500/50 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-300 text-[11px] font-bold mb-1.5">
                  <Crosshair className="w-3.5 h-3.5" /> 纯第一人称实景枪战 · 全城算力独占
                </div>
                <h2 className="text-2xl font-black tracking-tight text-white">🎯 社畜突围 · 玉林天台撤离</h2>
                <p className="text-xs text-slate-300 mt-1">
                  自 B9 东南角出发，可选街道巷战或踏上旁侧 <b>云霄入口</b> 走高空赛道压制；乘 B1 <b>天府观光电梯</b> 登顶清光全部天台残敌，直升机着陆后载你高空巡游返航！
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Six-Tier Difficulty Selector (Kindergarten -> Beast) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-200">选择突围难度（默认：小学生）</span>
                <span className="text-[11px] font-bold" style={{ color: activeDiff.accentHex }}>
                  {activeDiff.badge} · {activeDiff.tagline}
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {BREAKOUT_DIFFICULTIES.map((d) => {
                  const selected = d.id === hud.difficulty;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => handleSelectDifficulty(d.id)}
                      className={`px-2 py-2 rounded-xl border text-center transition-all ${
                        selected
                          ? 'bg-slate-800/95 shadow-lg scale-[1.03]'
                          : 'bg-slate-900/75 border-slate-800 hover:border-slate-600 text-slate-400'
                      }`}
                      style={selected ? { borderColor: d.accentHex, color: d.accentHex } : undefined}
                    >
                      <div className="text-xs font-black leading-tight">{d.badge}</div>
                      <div className="text-[10px] opacity-85 mt-0.5 tabular-nums">×{d.scoreMul}分</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                <div className="font-bold text-amber-300 mb-1">随身全装（无限备弹）</div>
                <div className="text-slate-300 space-y-0.5 text-[11px]">
                  <div><b>1</b> MK18 突击步枪（红点全息）</div>
                  <div><b>2</b> M870 霰弹枪（近战轰尸）</div>
                  <div><b>3</b> M110 狙击步枪（高倍光学镜）</div>
                  <div><b>G</b> 破片手雷 · <b>V</b> 枪托推击</div>
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                <div className="font-bold text-cyan-300 mb-1">操作手感与战术要点</div>
                <div className="text-slate-300 space-y-0.5 text-[11px]">
                  <div><b>WASD / Shift / Space</b> 冲刺跳跃</div>
                  <div><b>Ctrl 按住 / C 切换</b> 蹲伏 · <b>Shift+C</b> 滑铲</div>
                  <div><b>鼠标右键 / F 键</b> 开镜瞄准</div>
                  <div><b>爆头击杀</b>回满护甲，脱战 3 秒呼吸回血</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <ArcadeTimeSelector value={hud.skyMode} onChange={(m) => stage?.setBreakoutSkyMode(m)} />
              <div className="flex items-center gap-2">
                <ArcadeTopScoreStrip leader={leaderboard[0]} />
                <button
                  type="button"
                  onClick={() => stage?.setBreakoutMuted(!hud.muted)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                返回社区
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:brightness-110 text-white text-sm font-black shadow-lg flex items-center gap-2"
              >
                <Play className="w-4 h-4 fill-current" /> 锁定准星 · 开始突围
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAUSED MODAL (ESC / P) */}
      {hud.phase === 'paused' && (
        <div className="fixed inset-0 pointer-events-auto flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-3xl bg-slate-950/95 border border-slate-700 p-6 space-y-4 shadow-2xl">
            <h3 className="text-xl font-black text-white">⏸ 战局已暂停</h3>
            <p className="text-xs text-slate-400">
              当前目标：{hud.objectiveLabel}（距撤离目标 {hud.objectiveDistM}m · 剩余 {fmtClock(hud.timeRemainingSec)}）
            </p>
            <div className="flex items-center justify-between gap-2">
              <ArcadeTimeSelector value={hud.skyMode} onChange={(m) => stage?.setBreakoutSkyMode(m)} />
              <button
                type="button"
                onClick={() => stage?.setBreakoutMuted(!hud.muted)}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => stage?.toggleBreakoutPause()}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm"
              >
                继续突围（重新锁定鼠标）
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleStart}
                  className="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> 重新开局
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-2 rounded-xl bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-200 font-bold text-xs"
                >
                  撤退返回社区
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VICTORY / FAILED SETTLEMENT MODAL */}
      {(hud.phase === 'victory' || hud.phase === 'failed') && (
        <div className="fixed inset-0 pointer-events-auto flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-3xl bg-slate-950/95 border border-amber-400/50 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h2
                  className={`text-2xl font-black ${
                    hud.phase === 'victory' ? 'text-amber-300' : 'text-rose-400'
                  }`}
                >
                  {hud.phase === 'victory' ? '🚁 成功登机 · 下班撤离！' : '💀 突围失败'}
                </h2>
                <p className="text-xs text-slate-300 mt-1">
                  {hud.phase === 'victory'
                    ? `【${hud.difficultyBadge} · ×${hud.scoreMul}】用时 ${fmtClock(hud.elapsedSec)} 净空天台并乘直升机高空巡游返航！`
                    : `【${hud.difficultyBadge}】${hud.failReason ?? '未能抵达天府科创中心顶楼停机坪。'}`}
                </p>
              </div>
              <SettlementCashBadge earnedCash={submitResult?.earnedCash} />
            </div>

            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">总战绩分</div>
                <div className="text-lg font-black text-amber-300 tabular-nums">
                  {(hud.phase === 'victory' ? hud.score : Math.round(hud.score * 0.45)).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">总击杀</div>
                <div className="text-lg font-black text-white tabular-nums">{hud.kills}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">精准爆头</div>
                <div className="text-lg font-black text-rose-400 tabular-nums">{hud.headshots}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-[10px] text-slate-400">最高连杀</div>
                <div className="text-lg font-black text-cyan-300 tabular-nums">{hud.maxStreak}</div>
              </div>
            </div>

            {leaderboard.length > 0 && (
              <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                  <span className="flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5" /> 社畜突围 · 极限撤离榜
                  </span>
                  {personalBest > 0 && <span className="text-[11px] text-slate-400">个人最佳 {personalBest}</span>}
                </div>
                {leaderboard.slice(0, 5).map((row) => (
                  <div key={`${row.rank}-${row.accountId}`} className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 truncate">
                      #{row.rank} {row.displayName} <span className="text-slate-400">({row.metricLabel})</span>
                    </span>
                    <span className="font-bold text-amber-200 tabular-nums">{row.score.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <div className="flex items-center gap-1">
                {BREAKOUT_DIFFICULTIES.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => handleSelectDifficulty(d.id)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border ${
                      d.id === hud.difficulty
                        ? 'bg-slate-800 text-white'
                        : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                    style={d.id === hud.difficulty ? { borderColor: d.accentHex, color: d.accentHex } : undefined}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
                >
                  返回社区
                </button>
                <button
                  type="button"
                  onClick={handleStart}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 hover:brightness-110 text-white text-sm font-black flex items-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" /> 再战一局
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
