import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Flame,
  Flag,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { KART_SCORE_BASE_MS, type ArcadeLeaderboardEntry } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type {
  KartHudSnapshot,
  KartPresetId,
  KartSkyMode,
  VrmKartDriverId,
} from '../../diorama/KartController.js';
import { KART_PINWHEEL_WAYPOINTS, KART_PRESETS } from '../../diorama/kartPhysics.js';
import { VRM_PARKOUR_RUNNERS } from '../../engine/vrmFigure.js';
import { ArcadeTopScoreStrip, SettlementCashBadge } from './arcadeOverlayUi';

interface KartStageApi {
  startKartMode: (onHud: (hud: KartHudSnapshot) => void) => void;
  stopKartMode: () => void;
  startKartRace: () => void;
  toggleKartPause: () => void;
  setKartPreset: (presetId: KartPresetId) => void;
  setKartDriver: (driverId: VrmKartDriverId) => void;
  setKartSkyMode: (mode: KartSkyMode) => void;
  setKartAutoThrottle: (enabled: boolean) => void;
  setKartMuted: (muted: boolean) => void;
  toggleKartCameraView: () => void;
  resetKartPosition: () => void;
}

interface KartArcadeOverlayProps {
  token: string;
  stage: KartStageApi | null;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const SKY_OPTIONS: Array<{ id: KartSkyMode; label: string }> = [
  { id: 'day', label: '蔚蓝晴空' },
  { id: 'dusk', label: '橘紫黄昏' },
  { id: 'night', label: '赛博夜景' },
  { id: 'community', label: '跟随社区' },
];

function fmtKartTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const mins = Math.floor(safe / 60_000);
  const secs = Math.floor((safe % 60_000) / 1000);
  const cs = Math.floor((safe % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function scoreToLapTimeMs(score: number): number {
  return Math.max(38_000, KART_SCORE_BASE_MS - score);
}

const INITIAL_HUD: KartHudSnapshot = {
  phase: 'ready',
  countdownNum: 3,
  place: 3,
  elapsedMs: 0,
  finishTimeMs: 0,
  progressRatio: 0,
  streetName: '北大街 · 万象汇 / IMAX 影城',
  speedKmh: 0,
  drifting: false,
  driftTier: 0,
  driftChargeRatio: 0,
  nitroCharges: 0,
  nitroGauge: 0,
  nitroActive: false,
  wrongWay: false,
  callout: null,
  presetId: 'crimson',
  driverId: 'shino',
  skyMode: 'day',
  autoThrottle: false,
  muted: false,
  cameraView: 'standard',
  radarPoints: [],
  standings: [],
};

// 预计算大风车赛道 SVG 多边形路径（将世界 [-166..166] 映射到 [8..104]）
const RADAR_SIZE = 112;
const mapRadarCoord = (v: number) => 8 + ((v + 166) / 332) * (RADAR_SIZE - 16);
const PINWHEEL_SVG_POINTS = KART_PINWHEEL_WAYPOINTS.map(
  (p) => `${mapRadarCoord(p.x).toFixed(1)},${mapRadarCoord(p.z).toFixed(1)}`,
).join(' ');

export function KartArcadeOverlay({
  token,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: KartArcadeOverlayProps) {
  const [hud, setHud] = useState<KartHudSnapshot>(INITIAL_HUD);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [settlement, setSettlement] = useState<{
    earnedCash: number;
    isNewRecord: boolean;
    personalBest: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittedRunRef = useRef(false);
  const sentRunningActivityRef = useRef(false);

  useEffect(() => {
    if (!stage) return;
    stage.startKartMode((nextHud) => setHud(nextHud));
    return () => {
      stage.stopKartMode();
    };
  }, [stage]);

  useEffect(() => {
    fetchArcadeLeaderboard(token, 'kart', 'pinwheel_1lap')
      .then((res) => setLeaderboard(res.leaderboard))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (hud.phase === 'running' && !sentRunningActivityRef.current) {
      sentRunningActivityRef.current = true;
      onActivityUpdate('正在大风车赛道飙卡丁车');
    } else if (hud.phase === 'ready') {
      sentRunningActivityRef.current = false;
    }
  }, [hud.phase, onActivityUpdate]);

  useEffect(() => {
    if (hud.phase !== 'finished') {
      submittedRunRef.current = false;
      return;
    }
    if (submittedRunRef.current) return;
    submittedRunRef.current = true;
    setSubmitting(true);

    const finishMs = Math.max(38_000, hud.finishTimeMs);
    const encodedScore = Math.max(100, KART_SCORE_BASE_MS - finishMs);
    const timeStr = fmtKartTime(finishMs);

    submitArcadeResult(token, {
      venueId: 'kart',
      modeKey: 'pinwheel_1lap',
      score: encodedScore,
      metricLabel: `${timeStr} · 第${hud.place}名`,
      durationSec: Math.max(38, Math.round(finishMs / 1000)),
      streak: 4 - hud.place,
      wonRival: hud.place === 1 ? '蓉城漂移王' : undefined,
      highlightSummary: `在蓉城卡丁车大风车赛道跑出 ${timeStr}（第 ${hud.place} 名）`,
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
          onToast(`🏆 打破社区卡丁车单圈纪录！${timeStr} (+¥${res.earnedCash})`);
        }
      })
      .catch(() => {
        setSettlement({ earnedCash: 0, isNewRecord: false, personalBest: encodedScore });
      })
      .finally(() => setSubmitting(false));
  }, [hud.phase, hud.finishTimeMs, hud.place, token, onPocketCashChange, onToast]);

  const handleStart = () => {
    setSettlement(null);
    submittedRunRef.current = false;
    sentRunningActivityRef.current = false;
    stage?.startKartRace();
  };

  const placeSuffix = hud.place === 1 ? 'st' : hud.place === 2 ? 'nd' : 'rd';
  const placeColor =
    hud.place === 1 ? 'text-amber-300' : hud.place === 2 ? 'text-sky-300' : 'text-orange-300';

  const driftBarColor =
    hud.driftTier === 3
      ? 'from-fuchsia-400 via-purple-400 to-violet-500'
      : hud.driftTier === 2
        ? 'from-amber-300 via-orange-400 to-rose-400'
        : hud.driftTier === 1
          ? 'from-cyan-300 via-sky-400 to-blue-500'
          : 'from-slate-200 to-amber-200';

  const leader = leaderboard[0];
  const leaderTimeStr = leader ? fmtKartTime(scoreToLapTimeMs(leader.score)) : undefined;

  return (
    <div className="fixed inset-0 z-40 pointer-events-none select-none overflow-hidden">
      {/* 氮气高速边缘流线 */}
      {hud.phase === 'running' && (hud.nitroActive || hud.speedKmh > 132) && (
        <div
          className="absolute inset-0 transition-opacity duration-200"
          style={{
            opacity: hud.nitroActive ? 0.65 : 0.3,
            background: hud.nitroActive
              ? 'radial-gradient(ellipse at center, transparent 50%, rgba(129, 140, 248, 0.36) 100%)'
              : 'radial-gradient(ellipse at center, transparent 58%, rgba(56, 189, 248, 0.22) 100%)',
          }}
        />
      )}

      {/* ── 顶部常驻操作栏 ── */}
      <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
        {/* 左上：名次 / 圈速 / 街道进度 / 大风车迷你雷达 */}
        {hud.phase !== 'ready' ? (
          <div className="flex items-start gap-2.5">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-3 px-3.5 py-2 rounded-2xl bg-slate-950/75 backdrop-blur-md border border-white/15 shadow-xl text-white">
                <div className="flex items-baseline gap-0.5 leading-none">
                  <span className={`text-3xl font-black tabular-nums ${placeColor}`}>{hud.place}</span>
                  <span className={`text-xs font-extrabold uppercase ${placeColor}`}>{placeSuffix}</span>
                  <span className="text-xs text-slate-400 ml-0.5">/ 3</span>
                </div>
                <div className="h-7 w-px bg-white/15" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-amber-300/90 font-semibold">
                    单圈计时 · 1 LAP
                  </div>
                  <div className="text-lg font-black tabular-nums leading-tight">
                    {fmtKartTime(hud.elapsedMs)}
                  </div>
                </div>
              </div>

              <div className="w-56 px-2.5 py-1.5 rounded-xl bg-slate-950/68 backdrop-blur-md border border-white/12 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-200 gap-2">
                  <span className="truncate font-medium">{hud.streetName}</span>
                  <span className="tabular-nums font-bold text-amber-300 shrink-0">
                    {Math.round(hud.progressRatio * 100)}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 via-orange-400 to-rose-500 transition-all duration-100"
                    style={{ width: `${Math.round(hud.progressRatio * 100)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* 轻量大风车 SVG 实时雷达 */}
            <div className="hidden sm:block p-1.5 rounded-2xl bg-slate-950/72 backdrop-blur-md border border-white/15 shadow-xl">
              <svg width={RADAR_SIZE} height={RADAR_SIZE} viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}>
                <polygon
                  points={PINWHEEL_SVG_POINTS}
                  fill="none"
                  stroke="rgba(148,163,184,0.45)"
                  strokeWidth={4}
                  strokeLinejoin="round"
                />
                <polygon
                  points={PINWHEEL_SVG_POINTS}
                  fill="none"
                  stroke="rgba(251,191,36,0.65)"
                  strokeWidth={1.3}
                  strokeLinejoin="round"
                />
                {hud.radarPoints.map((pt) => (
                  <circle
                    key={pt.id}
                    cx={mapRadarCoord(pt.x)}
                    cy={mapRadarCoord(pt.z)}
                    r={pt.isPlayer ? 4.4 : 3.2}
                    fill={pt.color}
                    stroke="#0f172a"
                    strokeWidth={1.2}
                  />
                ))}
              </svg>
            </div>
          </div>
        ) : (
          <div className="px-3.5 py-2 rounded-2xl bg-slate-950/75 backdrop-blur-md border border-amber-400/35 shadow-xl text-white">
            <div className="flex items-center gap-2">
              <span className="text-lg">🏎️</span>
              <div>
                <div className="text-sm font-black tracking-tight">蓉城卡丁车 · 全城大风车极速赛</div>
                <div className="text-[11px] text-amber-200/85">
                  2,026m 实景街区闭环 · 1 圈冲刺 · 3 车同场漂移竞速
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 右上：静音 / 自动油门 / 镜头 / 复位 / 暂停 / 退出 */}
        <div className="flex items-center gap-1.5 pointer-events-auto shrink-0 flex-wrap justify-end">
          <button
            type="button"
            onClick={() => stage?.setKartMuted(!hud.muted)}
            title={hud.muted ? '开启音效' : '静音'}
            className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-white/15 text-slate-100 text-xs font-semibold shadow-lg transition"
          >
            {hud.muted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-300" />}
          </button>

          <button
            type="button"
            onClick={() => stage?.setKartAutoThrottle(!hud.autoThrottle)}
            className={`px-2.5 py-2 rounded-xl backdrop-blur-md border text-xs font-semibold shadow-lg transition whitespace-nowrap ${
              hud.autoThrottle
                ? 'bg-emerald-500/25 border-emerald-400/70 text-emerald-200'
                : 'bg-slate-950/75 hover:bg-slate-800/90 border-white/15 text-slate-300'
            }`}
          >
            自动油门{hud.autoThrottle ? '开' : '关'}
          </button>

          {hud.phase !== 'ready' && (
            <>
              <button
                type="button"
                onClick={() => stage?.toggleKartCameraView()}
                className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-white/15 text-slate-100 text-xs font-semibold shadow-lg transition whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                {hud.cameraView === 'low' ? '贴地' : '标准'} (C)
              </button>
              {hud.phase === 'running' && (
                <button
                  type="button"
                  onClick={() => stage?.resetKartPosition()}
                  className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-white/15 text-slate-100 text-xs font-semibold shadow-lg transition whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  复位 (R)
                </button>
              )}
              {(hud.phase === 'running' || hud.phase === 'countdown' || hud.phase === 'paused') && (
                <button
                  type="button"
                  onClick={() => stage?.toggleKartPause()}
                  className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-slate-800/90 backdrop-blur-md border border-white/15 text-slate-100 text-xs font-semibold shadow-lg transition whitespace-nowrap"
                >
                  {hud.phase === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {hud.phase === 'paused' ? '继续' : '暂停'}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-950/75 hover:bg-rose-900/80 backdrop-blur-md border border-white/15 text-slate-200 hover:text-white text-xs font-semibold shadow-lg transition whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            返回
          </button>
        </div>
      </div>

      {/* ── 3-2-1 发车倒计时中心巨字 ── */}
      {hud.phase === 'countdown' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          <div
            key={hud.countdownNum}
            className={`text-8xl font-black drop-shadow-[0_6px_28px_rgba(0,0,0,0.85)] animate-bounce ${
              hud.countdownNum === 1 ? 'text-amber-300' : 'text-rose-400'
            }`}
          >
            {hud.countdownNum}
          </div>
          <div className="px-4 py-1.5 rounded-full bg-slate-950/80 backdrop-blur-md border border-amber-400/45 text-xs text-amber-200 font-semibold shadow-xl">
            💡 倒数「1」时踩住 W / ↑ 触发「完美起跑喷」！
          </div>
        </div>
      )}

      {/* ── 逆行提示 & 高光事件 Callout ── */}
      <div className="absolute top-24 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
        {hud.wrongWay && hud.phase === 'running' && (
          <div className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-rose-950/90 border border-rose-400 text-rose-100 text-sm font-black shadow-2xl animate-pulse">
            <AlertTriangle className="w-4 h-4 text-rose-300" />
            方向反了！按 R 立即复位
          </div>
        )}
        {hud.callout && hud.phase === 'running' && (
          <div
            key={hud.callout.id}
            className={`px-4 py-1.5 rounded-full text-sm font-black tracking-wide shadow-2xl border backdrop-blur-md animate-bounce whitespace-nowrap ${
              hud.callout.tone === 'purple'
                ? 'bg-purple-950/88 border-purple-300/75 text-purple-200'
                : hud.callout.tone === 'orange'
                  ? 'bg-orange-950/88 border-orange-300/75 text-orange-200'
                  : hud.callout.tone === 'cyan'
                    ? 'bg-cyan-950/88 border-cyan-300/75 text-cyan-200'
                    : hud.callout.tone === 'rose'
                      ? 'bg-rose-950/88 border-rose-300/75 text-rose-200'
                      : 'bg-amber-950/88 border-amber-300/75 text-amber-200'
            }`}
          >
            {hud.callout.text}
          </div>
        )}
      </div>

      {/* ── 局内底部中央：三档漂移蓄力光条 ── */}
      {hud.phase === 'running' && hud.drifting && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1">
          <div className="text-[11px] font-black tracking-wider text-white drop-shadow">
            {hud.driftTier === 3
              ? '💜 紫火超级小喷就绪！松开漂移喷射'
              : hud.driftTier === 2
                ? '🧡 橙火超级喷就绪 · 继续蓄紫火'
                : hud.driftTier === 1
                  ? '💙 蓝火小喷就绪 · 贴弯蓄橙火'
                  : '漂移蓄力中…'}
          </div>
          <div className="w-56 h-2.5 rounded-full bg-slate-950/80 border border-white/20 p-0.5 shadow-xl overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${driftBarColor} transition-all duration-75`}
              style={{ width: `${Math.max(8, Math.round(hud.driftChargeRatio * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* ── 局内右下：速度表 + 双管大氮气（N2O）槽 ── */}
      {(hud.phase === 'countdown' || hud.phase === 'running') && (
        <div className="absolute right-4 bottom-4 flex flex-col items-end gap-2">
          {/* 双管氮气 */}
          <div className="px-3 py-2 rounded-2xl bg-slate-950/76 backdrop-blur-md border border-white/15 shadow-xl min-w-[176px]">
            <div className="flex items-center justify-between text-[10px] font-bold mb-1">
              <span className="flex items-center gap-1 text-indigo-300">
                <Flame className="w-3.5 h-3.5 text-fuchsia-400" />
                N2O 双管氮气
              </span>
              {hud.nitroCharges > 0 ? (
                <span className="text-amber-300 animate-pulse">Ctrl / E 喷射!</span>
              ) : (
                <span className="text-slate-400 tabular-nums">{hud.nitroGauge}%</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {[0, 1].map((idx) => {
                const filled = hud.nitroCharges > idx;
                const charging = hud.nitroCharges === idx;
                const pct = filled ? 100 : charging ? hud.nitroGauge : 0;
                return (
                  <div
                    key={idx}
                    className={`h-3 rounded-full overflow-hidden border ${
                      filled
                        ? 'border-fuchsia-300 shadow-[0_0_12px_rgba(192,132,252,0.75)] bg-fuchsia-950/70'
                        : 'border-white/15 bg-slate-900'
                    }`}
                  >
                    <div
                      className={`h-full transition-all duration-100 ${
                        filled
                          ? 'bg-gradient-to-r from-cyan-400 via-indigo-400 to-fuchsia-400'
                          : 'bg-gradient-to-r from-sky-500 to-indigo-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* 速度表 */}
          <div className="flex items-baseline gap-1.5 px-4 py-2 rounded-2xl bg-slate-950/78 backdrop-blur-md border border-white/15 shadow-xl text-white">
            <Gauge className="w-4 h-4 text-amber-400 self-center mr-0.5" />
            <span
              className={`text-4xl font-black tabular-nums leading-none ${
                hud.nitroActive
                  ? 'text-fuchsia-300'
                  : hud.speedKmh > 130
                    ? 'text-cyan-300'
                    : 'text-white'
              }`}
            >
              {hud.speedKmh}
            </span>
            <span className="text-xs font-bold text-slate-400">km/h</span>
          </div>
        </div>
      )}

      {/* ── 赛前选车发车面板（悬浮底部，留出中央 3D 实景卡丁车与车手展示） ── */}
      {hud.phase === 'ready' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(95vw,760px)] pointer-events-auto rounded-3xl bg-slate-950/84 backdrop-blur-xl border border-amber-400/35 shadow-2xl p-4 text-slate-100 space-y-3">
          {/* 3 款流线精雕整车选择 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {KART_PRESETS.map((p) => {
              const selected = hud.presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => stage?.setKartPreset(p.id)}
                  className={`text-left p-2.5 rounded-2xl border transition ${
                    selected
                      ? 'bg-amber-500/18 border-amber-400 shadow-lg shadow-amber-500/15'
                      : 'bg-slate-900/72 border-white/10 hover:border-white/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-3 h-3 rounded-full border border-white/40 shrink-0"
                        style={{ backgroundColor: p.bodyHex }}
                      />
                      <span className="text-xs font-black text-white">{p.name}</span>
                    </div>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-950/70 text-slate-300">
                      #{p.numberLabel}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-300 mt-0.5 mb-2">{p.tagline}</div>
                  <div className="space-y-1 text-[10px]">
                    {[
                      ['极速', p.statSpeed, 'bg-amber-400'],
                      ['漂移', p.statDrift, 'bg-cyan-400'],
                      ['氮气', p.statNitro, 'bg-fuchsia-400'],
                    ].map(([label, val, barCls]) => (
                      <div key={String(label)} className="flex items-center gap-1.5">
                        <span className="w-6 text-slate-400">{label}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div className={`h-full ${barCls}`} style={{ width: `${val}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 车手 + 天色 + 排行榜条 + 开赛按钮 */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-white/10">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-slate-400">车手：</span>
                {VRM_PARKOUR_RUNNERS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => stage?.setKartDriver(r.id)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition ${
                      hud.driverId === r.id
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
                    onClick={() => stage?.setKartSkyMode(opt.id)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition ${
                      hud.skyMode === opt.id
                        ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                        : 'bg-slate-900/70 border-slate-700/80 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                <span>
                  <b className="text-amber-300">WASD/方向键</b> 驾驶 ·{' '}
                  <b className="text-cyan-300">Shift/Space</b> 漂移三档小喷 ·{' '}
                  <b className="text-fuchsia-300">Ctrl/E/F</b> 氮气 ·{' '}
                  <b className="text-slate-200">C</b> 视角 · <b className="text-slate-200">R</b> 复位
                </span>
                <ArcadeTopScoreStrip leader={leader} valueText={leaderTimeStr} />
              </div>
            </div>

            <button
              type="button"
              onClick={handleStart}
              className="flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-slate-950 font-black text-sm shadow-lg shadow-orange-500/30 transition transform active:scale-95 shrink-0"
            >
              <Zap className="w-4 h-4 fill-current" />
              开始飙车
            </button>
          </div>

          {/* 社区最快圈速 Top 5 轻量预览 */}
          {leaderboard.length > 0 && (
            <div className="pt-2 border-t border-white/10 flex items-center gap-2 overflow-x-auto text-[11px]">
              <span className="flex items-center gap-1 text-amber-300 font-bold shrink-0">
                <Sparkles className="w-3 h-3" /> 最快单圈 Top 5：
              </span>
              {leaderboard.slice(0, 5).map((row) => (
                <span
                  key={`${row.rank}-${row.accountId}-${row.createdAt}`}
                  className="px-2 py-0.5 rounded-full bg-slate-900/80 border border-white/10 text-slate-200 whitespace-nowrap"
                >
                  <b className="text-amber-300">#{row.rank}</b> {row.displayName}{' '}
                  <span className="tabular-nums text-cyan-300 font-semibold">
                    {fmtKartTime(scoreToLapTimeMs(row.score))}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── 暂停弹窗 ── */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/48 backdrop-blur-sm pointer-events-auto">
          <div className="w-80 rounded-3xl bg-slate-900/95 border border-white/15 shadow-2xl p-6 text-center space-y-4 text-white">
            <div className="text-lg font-black">⏸ 赛事已暂停</div>
            <div className="text-xs text-slate-300">
              当前第 <b className="text-amber-300">{hud.place}</b> 名 · 用时{' '}
              <b className="tabular-nums text-cyan-300">{fmtKartTime(hud.elapsedMs)}</b>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => stage?.toggleKartPause()}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm transition"
              >
                继续比赛
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition"
              >
                重新发车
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

      {/* ── 完赛领奖台结算与社区 Top 10 最快圈速榜 ── */}
      {hud.phase === 'finished' && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/58 backdrop-blur-sm p-4 pointer-events-auto">
          <div className="w-[min(94vw,540px)] max-h-[88vh] overflow-y-auto rounded-3xl bg-slate-950/94 border border-amber-400/40 shadow-2xl p-6 text-slate-100 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                  <Flag className="w-3.5 h-3.5" />
                  {hud.place === 1 ? '🏆 全城极速冠军！战胜蓉城漂移王' : `🏁 完赛冲线 · 第 ${hud.place} 名`}
                </div>
                <h3 className="text-3xl font-black tabular-nums text-white mt-0.5">
                  {fmtKartTime(hud.finishTimeMs)}
                </h3>
              </div>
              <SettlementCashBadge earnedCash={settlement?.earnedCash} />
            </div>

            {settlement?.isNewRecord && (
              <div className="px-3 py-2 rounded-xl bg-gradient-to-r from-amber-500/25 to-rose-500/20 border border-amber-400/55 text-amber-200 text-xs font-bold">
                🏆 刷新全社区卡丁车单圈最快纪录！
              </div>
            )}

            {/* 本局 3 车成绩单 */}
            <div className="rounded-2xl bg-slate-900/88 border border-white/10 p-3 space-y-1.5">
              <div className="text-xs font-bold text-slate-300 mb-1">本局领奖台成绩</div>
              {hud.standings.map((row) => (
                <div
                  key={row.id}
                  className={`flex items-center justify-between text-xs px-2.5 py-2 rounded-xl border ${
                    row.isPlayer
                      ? 'bg-amber-500/18 border-amber-400/55 text-amber-100 font-bold'
                      : 'bg-slate-950/65 border-white/5 text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 font-black text-center">
                      {row.place === 1 ? '🥇' : row.place === 2 ? '🥈' : '🥉'}
                    </span>
                    <span className="truncate">{row.name}</span>
                    <span className="text-[10px] text-slate-400 truncate">· {row.presetName}</span>
                  </div>
                  <span className="font-black tabular-nums text-cyan-300 shrink-0 ml-2">
                    {fmtKartTime(row.finishTimeMs)}
                  </span>
                </div>
              ))}
            </div>

            {/* 社区 Top 10 最快单圈榜 */}
            <div className="rounded-2xl bg-slate-900/80 border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-amber-300">
                <span className="flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" /> 社区卡丁车最快圈速榜 Top 10
                </span>
                {submitting && <span className="text-[10px] text-slate-400 font-normal">正在结算…</span>}
              </div>
              {leaderboard.length === 0 ? (
                <div className="text-xs text-slate-400 py-2 text-center">暂无纪录，你就是首位车神！</div>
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
                      <span className="font-black tabular-nums text-amber-300 shrink-0 ml-2">
                        {fmtKartTime(scoreToLapTimeMs(row.score))}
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
                className="flex-1 flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-sm shadow-lg transition"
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
