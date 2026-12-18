import { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Flame,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Skull,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type {
  ZombieDefenseHudSnapshot,
  ZombieWeaponId,
} from '../../diorama/ZombieParkController.js';
import type { ArcadeTimeMode } from '../../diorama/dioramaPalette.js';
import { ArcadeTimeSelector, ArcadeTopScoreStrip, SettlementCashBadge } from './arcadeOverlayUi';

interface ZombieStageApi {
  startZombieDefenseMode: (onHud: (hud: ZombieDefenseHudSnapshot) => void) => void;
  stopZombieDefenseMode: () => void;
  startZombieDefenseRun: () => void;
  toggleZombieDefensePause: () => void;
  selectZombieWeapon: (w: ZombieWeaponId) => void;
  triggerZombieGatePulse: () => void;
  setZombieMuted: (muted: boolean) => void;
  setZombieSkyMode: (mode: ArcadeTimeMode) => void;
}

interface ZombieDefenseOverlayProps {
  token: string;
  stage: ZombieStageApi | null;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const WEAPONS: Array<{
  id: ZombieWeaponId;
  key: string;
  name: string;
  tag: string;
  accent: string;
}> = [
  { id: 'slingshot', key: '1', name: '精钢重弹弓', tag: '精准爆头·破面具', accent: 'border-lime-400 bg-lime-950/75 text-lime-200' },
  { id: 'chili', key: '2', name: '朝天椒迫击炮', tag: '范围减速·持续灼烧', accent: 'border-red-400 bg-red-950/75 text-red-200' },
  { id: 'crossbow', key: '3', name: '糯米符连弩', tag: '三连发·专破青铜甲', accent: 'border-amber-400 bg-amber-950/75 text-amber-200' },
  { id: 'oilpot', key: '4', name: '烈焰火油罐', tag: '巨爆击飞·大范围清场', accent: 'border-orange-400 bg-orange-950/75 text-orange-200' },
];

const INITIAL_HUD: ZombieDefenseHudSnapshot = {
  phase: 'ready',
  skyMode: 'community',
  wave: 1,
  remainingInWave: 0,
  score: 0,
  kills: 0,
  headshots: 0,
  combo: 0,
  maxCombo: 0,
  gateHp: 1000,
  gateMaxHp: 1000,
  weapon: 'slingshot',
  cooldowns: { slingshot: 0, chili: 0, crossbow: 0, oilpot: 0 },
  maxCooldowns: { slingshot: 0.25, chili: 1.45, crossbow: 0.56, oilpot: 6.5 },
  pulseCharge: 1,
  bossHp: 0,
  bossMaxHp: 1000,
  bossName: '古蜀青铜尸王',
  durationSec: 0,
  muted: false,
  cursorXPct: 50,
  cursorYPct: 50,
  cursorLockedHead: false,
  cursorLockedBody: false,
  hitMarkerKind: 'none',
  hitMarkerSeq: 0,
  callout: null,
  popups: [],
};

export function ZombieDefenseOverlay({
  token,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: ZombieDefenseOverlayProps) {
  const [hud, setHud] = useState<ZombieDefenseHudSnapshot>(INITIAL_HUD);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [settlement, setSettlement] = useState<{
    earnedCash: number;
    isNewRecord: boolean;
    personalBest: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittedRunRef = useRef(false);
  const lastActivityWaveRef = useRef(0);

  useEffect(() => {
    if (!stage) return;
    stage.startZombieDefenseMode((next) => setHud(next));
    return () => {
      stage.stopZombieDefenseMode();
    };
  }, [stage]);

  useEffect(() => {
    let alive = true;
    fetchArcadeLeaderboard(token, 'zombie', 'watchtower_siege')
      .then((res) => {
        if (alive) setLeaderboard(res.leaderboard);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    if (hud.phase === 'playing' && hud.wave !== lastActivityWaveRef.current) {
      lastActivityWaveRef.current = hud.wave;
      onActivityUpdate(`正在丧尸园瞭望台死守第 ${hud.wave} 波古尸潮`, hud.wave);
    }
  }, [hud.phase, hud.wave, onActivityUpdate]);

  // Authoritative settlement when Gate falls
  useEffect(() => {
    if (hud.phase !== 'gameover' || submittedRunRef.current) return;
    submittedRunRef.current = true;
    setSubmitting(true);
    submitArcadeResult(token, {
      venueId: 'zombie',
      modeKey: 'watchtower_siege',
      score: Math.max(0, Math.round(hud.score)),
      metricLabel: `第 ${hud.wave} 波 · ${hud.kills} 斩杀 · ${hud.headshots} 爆头`,
      durationSec: Math.max(1, hud.durationSec),
      streak: Math.max(0, hud.wave - 1),
      highlightSummary: `在远古丧尸园瞭望台死守至第 ${hud.wave} 波，击溃 ${hud.kills} 只古尸（${hud.headshots} 次爆头）`,
    })
      .then((res) => {
        if (res.ok) {
          setSettlement({
            earnedCash: res.earnedCash,
            isNewRecord: res.isNewRecord,
            personalBest: res.personalBest,
          });
          setLeaderboard(res.leaderboard);
          onPocketCashChange(res.pocketCash);
          if (res.isNewRecord) {
            onToast(`🏆 新纪录！远古丧尸园守门榜登顶，获得 ¥${res.earnedCash} 零花钱！`);
          }
        }
      })
      .catch(() => undefined)
      .finally(() => setSubmitting(false));
  }, [hud.phase, hud.score, hud.wave, hud.kills, hud.headshots, hud.durationSec, token, onPocketCashChange, onToast]);

  const handleStart = () => {
    submittedRunRef.current = false;
    lastActivityWaveRef.current = 0;
    setSettlement(null);
    stage?.startZombieDefenseRun();
  };

  const gateRatio = Math.max(0, Math.min(1, hud.gateHp / Math.max(1, hud.gateMaxHp)));
  const dangerGate = hud.phase === 'playing' && gateRatio < 0.45;
  const isPlaying = hud.phase === 'playing';

  return (
    <div className="fixed inset-0 z-40 pointer-events-none select-none overflow-hidden">
      {/* Dark atmospheric edge vignette + pulsing blood-red emergency alarm when Gate HP < 45% */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          boxShadow: dangerGate
            ? 'inset 0 0 110px rgba(220, 38, 38, 0.72), inset 0 0 28px rgba(127, 29, 29, 0.9)'
            : 'inset 0 0 42px rgba(8, 11, 14, 0.28)',
          animation: dangerGate ? 'pulse 1.1s ease-in-out infinite' : undefined,
        }}
      />

      {/* Top Tactical Bar */}
      <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-3">
        {/* Left: Wave, Remaining, Score & Combo */}
        <div className="flex flex-col gap-1.5 bg-slate-950/85 backdrop-blur-md border border-lime-500/35 rounded-xl px-3.5 py-2.5 shadow-xl text-slate-100 min-w-[210px]">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-lime-300">
              <Skull className="w-4 h-4" />第 {hud.wave} 波古尸潮
            </span>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-red-950/80 border border-red-500/40 text-red-200">
              剩余 {hud.remainingInWave} 只
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <div className="font-mono text-2xl font-black text-amber-300 leading-none">
              {hud.score.toLocaleString()}
            </div>
            {hud.combo >= 2 && (
              <div className="flex items-center gap-1 text-xs font-extrabold text-orange-300">
                <Flame className="w-3.5 h-3.5 text-orange-400" />
                {hud.combo} 连斩
              </div>
            )}
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-400">
            <span>击杀 {hud.kills}</span>
            <span>爆头 {hud.headshots}</span>
          </div>
        </div>

        {/* Center: Iron Gate Integrity Bar + Boss HP Bar */}
        <div className="flex flex-col items-center gap-2 flex-1 max-w-md">
          <div
            className={`w-full bg-slate-950/85 backdrop-blur-md rounded-xl px-4 py-2 border shadow-xl ${
              dangerGate ? 'border-red-500/80' : 'border-slate-700/80'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold mb-1">
              <span className={`flex items-center gap-1.5 ${dangerGate ? 'text-red-300' : 'text-slate-200'}`}>
                <ShieldAlert className={`w-4 h-4 ${dangerGate ? 'text-red-400 animate-bounce' : 'text-lime-400'}`} />
                {dangerGate ? '⚠ 铁门告急！古尸正在猛撞大门！' : '远古丧尸园 · 锈铁重门耐久'}
              </span>
              <span className="font-mono text-slate-200">
                {hud.gateHp} / {hud.gateMaxHp}
              </span>
            </div>
            <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden border border-slate-700">
              <div
                className={`h-full transition-all duration-150 ${
                  gateRatio < 0.3
                    ? 'bg-gradient-to-r from-red-700 to-red-400'
                    : gateRatio < 0.6
                      ? 'bg-gradient-to-r from-amber-600 to-yellow-400'
                      : 'bg-gradient-to-r from-emerald-600 to-lime-400'
                }`}
                style={{ width: `${gateRatio * 100}%` }}
              />
            </div>
          </div>

          {/* Boss HP Bar when 古蜀青铜尸王 is active */}
          {hud.bossHp > 0 && (
            <div className="w-full bg-red-950/90 backdrop-blur-md border border-red-500/80 rounded-xl px-4 py-2 shadow-2xl">
              <div className="flex items-center justify-between text-xs font-extrabold text-red-200 mb-1">
                <span>👹 BOSS · {hud.bossName}</span>
                <span className="font-mono">
                  {hud.bossHp} / {hud.bossMaxHp}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-black/60 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-red-600 via-orange-500 to-amber-300 transition-all duration-100"
                  style={{ width: `${Math.max(0, Math.min(100, (hud.bossHp / Math.max(1, hud.bossMaxHp)) * 100))}%` }}
                />
              </div>
            </div>
          )}

          {/* Live Combat Callout Banner */}
          {hud.callout && (
            <div
              className={`px-4 py-1.5 rounded-full text-xs font-extrabold shadow-xl border backdrop-blur-md ${
                hud.callout.tone === 'danger'
                  ? 'bg-red-950/90 border-red-400/80 text-red-100'
                  : hud.callout.tone === 'gold'
                    ? 'bg-amber-950/90 border-amber-400/80 text-amber-100'
                    : 'bg-sky-950/90 border-sky-400/80 text-sky-100'
              }`}
            >
              {hud.callout.text}
            </div>
          )}
        </div>

        {/* Right: Time, Sound, Pause, Exit */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <ArcadeTimeSelector
            value={hud.skyMode}
            onChange={(m) => stage?.setZombieSkyMode(m)}
            className="hidden lg:inline-flex shadow-lg"
          />
          <button
            type="button"
            onClick={() => stage?.setZombieMuted(!hud.muted)}
            title={hud.muted ? '开启打击音效' : '静音'}
            className="p-2 rounded-xl bg-slate-950/85 hover:bg-slate-800 border border-slate-700 text-slate-200 shadow-lg"
          >
            {hud.muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4 text-lime-300" />}
          </button>
          {(hud.phase === 'playing' || hud.phase === 'paused') && (
            <button
              type="button"
              onClick={() => stage?.toggleZombieDefensePause()}
              className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-950/85 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-100 shadow-lg"
            >
              {hud.phase === 'paused' ? <Play className="w-3.5 h-3.5 text-lime-300" /> : <Pause className="w-3.5 h-3.5" />}
              {hud.phase === 'paused' ? '继续' : '暂停'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-950/85 hover:bg-red-950/90 border border-slate-700 hover:border-red-500/60 text-xs font-bold text-slate-100 shadow-lg"
          >
            <X className="w-3.5 h-3.5" />
            下瞭望台
          </button>
        </div>
      </div>

      {/* Floating 3D-Projected Damage / Headshot / Armor-Break Popups */}
      {isPlaying &&
        hud.popups.map((p) => (
          <div
            key={p.id}
            className={`absolute -translate-x-1/2 -translate-y-1/2 font-black tracking-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] whitespace-nowrap ${
              p.kind === 'armor'
                ? 'text-base text-teal-300'
                : p.kind === 'headshot'
                  ? 'text-lg text-rose-400'
                  : p.kind === 'blast'
                    ? 'text-base text-orange-300'
                    : p.kind === 'burn'
                      ? 'text-xs text-amber-300'
                      : 'text-sm text-white'
            }`}
            style={{
              left: `${p.xPct}%`,
              top: `${p.yPct}%`,
              opacity: Math.max(0, 1 - p.age / 0.85),
            }}
          >
            {p.text}
          </div>
        ))}

      {/* Dynamic Tactical Crosshair & Hit-Marker X (synced to pointer) */}
      {isPlaying && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${hud.cursorXPct}%`, top: `${hud.cursorYPct}%` }}
        >
          <div
            className={`relative flex items-center justify-center transition-transform duration-75 ${
              hud.cursorLockedHead ? 'scale-110' : 'scale-100'
            }`}
          >
            <Crosshair
              className={`w-8 h-8 drop-shadow-[0_0_8px_rgba(0,0,0,0.9)] ${
                hud.cursorLockedHead
                  ? 'text-rose-400'
                  : hud.cursorLockedBody
                    ? 'text-amber-300'
                    : 'text-lime-300/85'
              }`}
            />
            {hud.cursorLockedHead && (
              <span className="absolute -top-5 px-1.5 py-0.5 rounded bg-rose-600/90 text-[10px] font-black text-white whitespace-nowrap shadow">
                爆头锁定
              </span>
            )}
            {/* Crisp Hit-Marker X */}
            {hud.hitMarkerKind !== 'none' && (
              <svg
                key={hud.hitMarkerSeq}
                className="absolute w-9 h-9"
                viewBox="0 0 36 36"
              >
                <g
                  stroke={
                    hud.hitMarkerKind === 'kill'
                      ? '#facc15'
                      : hud.hitMarkerKind === 'headshot'
                        ? '#f43f5e'
                        : '#ffffff'
                  }
                  strokeWidth={hud.hitMarkerKind === 'headshot' || hud.hitMarkerKind === 'kill' ? 3 : 2.2}
                  strokeLinecap="round"
                >
                  <line x1="6" y1="6" x2="13" y2="13" />
                  <line x1="30" y1="6" x2="23" y2="13" />
                  <line x1="6" y1="30" x2="13" y2="23" />
                  <line x1="30" y1="30" x2="23" y2="23" />
                </g>
              </svg>
            )}
          </div>
        </div>
      )}

      {/* Bottom Weapon Dock & Gate Pulse Bar */}
      {(isPlaying || hud.phase === 'paused') && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-end gap-2.5 pointer-events-auto">
          {WEAPONS.map((w) => {
            const active = hud.weapon === w.id;
            const cd = hud.cooldowns[w.id];
            const maxCd = Math.max(0.01, hud.maxCooldowns[w.id]);
            const cdPct = Math.max(0, Math.min(100, (cd / maxCd) * 100));
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => stage?.selectZombieWeapon(w.id)}
                className={`relative overflow-hidden rounded-xl px-3.5 py-2 border text-left transition-all shadow-xl min-w-[132px] ${
                  active
                    ? `${w.accent} -translate-y-1 ring-2 ring-white/30`
                    : 'border-slate-700/80 bg-slate-950/82 text-slate-300 hover:bg-slate-900'
                }`}
              >
                {cdPct > 0 && (
                  <div
                    className="absolute inset-x-0 bottom-0 bg-black/55 pointer-events-none"
                    style={{ height: `${cdPct}%` }}
                  />
                )}
                <div className="relative flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">{w.name}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-black/50 text-[10px] font-mono text-slate-200">{w.key}</kbd>
                </div>
                <div className="relative text-[10px] opacity-80 mt-0.5">
                  {cd > 0.08 ? `装填 ${cd.toFixed(1)}s` : w.tag}
                </div>
              </button>
            );
          })}

          {/* Emergency Gate Electric Pulse Button */}
          <button
            type="button"
            disabled={hud.pulseCharge < 1}
            onClick={() => stage?.triggerZombieGatePulse()}
            className={`relative overflow-hidden rounded-xl px-3.5 py-2 border text-left shadow-xl min-w-[124px] transition-all ${
              hud.pulseCharge >= 1
                ? 'border-sky-400 bg-sky-950/90 text-sky-100 hover:bg-sky-900 animate-pulse cursor-pointer'
                : 'border-slate-700/80 bg-slate-950/80 text-slate-400 cursor-not-allowed'
            }`}
          >
            <div
              className="absolute inset-y-0 left-0 bg-sky-500/25 pointer-events-none"
              style={{ width: `${Math.round(hud.pulseCharge * 100)}%` }}
            />
            <div className="relative flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1 text-xs font-extrabold">
                <Zap className="w-3.5 h-3.5 text-sky-300" />
                镇魂脉冲
              </span>
              <kbd className="px-1 py-0.5 rounded bg-black/50 text-[10px] font-mono">Space</kbd>
            </div>
            <div className="relative text-[10px] opacity-85 mt-0.5">
              {hud.pulseCharge >= 1 ? '就绪！击退门前古尸' : `充能 ${Math.round(hud.pulseCharge * 100)}%`}
            </div>
          </button>
        </div>
      )}

      {/* Ready Briefing Card */}
      {hud.phase === 'ready' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/45 backdrop-blur-[2px] pointer-events-auto p-4">
          <div className="w-full max-w-lg rounded-2xl bg-slate-950/95 border border-lime-500/50 shadow-2xl p-6 text-slate-100 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold tracking-widest text-lime-400 uppercase">
                  B2 商圈 · 远古丧尸园瞭望台
                </div>
                <h2 className="text-2xl font-black text-white mt-0.5">🧟 古园守望者 · 3D 实景守门</h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-slate-300">
              紧邻万象汇与老火锅街的「远古丧尸园」深夜异动！你已登上 4.2 米木质瞭望台——在 30 只古蜀干尸、青铜面具兵、古墓祭司与巨型
              <span className="text-red-300 font-bold">「古蜀青铜尸王」</span>
              撞破大铁门前死守防线！
            </p>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5">
                <div className="font-bold text-lime-300">鼠标瞄准 · 左键连发</div>
                <div className="text-slate-400 mt-0.5">瞄准头颅触发爆头，打飞青铜面具！</div>
              </div>
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5">
                <div className="font-bold text-amber-300">1-4 / 滚轮切武器 · Space 脉冲</div>
                <div className="text-slate-400 mt-0.5">朝天椒减速灼烧，火油罐大范围炸飞！</div>
              </div>
            </div>

            {leaderboard.length > 0 && (
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 px-3 py-2 flex items-center justify-between">
                <ArcadeTopScoreStrip
                  leader={leaderboard[0]}
                  valueText={`${leaderboard[0].score.toLocaleString()} 分（${leaderboard[0].metricLabel}）`}
                />
                <span className="text-[10px] text-slate-400">共 {leaderboard.length} 条记录</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
              <ArcadeTimeSelector
                value={hud.skyMode}
                onChange={(m) => stage?.setZombieSkyMode(m)}
              />
              <div className="flex items-center gap-2.5 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
                >
                  先隔栏看看
                </button>
                <button
                  type="button"
                  onClick={handleStart}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-lime-600 to-emerald-500 hover:from-lime-500 hover:to-emerald-400 text-sm font-black text-slate-950 shadow-lg shadow-lime-500/25"
                >
                  <Play className="w-4 h-4 fill-current" />
                  登台开火！
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-sm pointer-events-auto">
          <div className="w-80 rounded-2xl bg-slate-950/95 border border-slate-700 p-5 text-center space-y-4 shadow-2xl">
            <h3 className="text-lg font-black text-white">⏸ 瞭望台已暂停</h3>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => stage?.toggleZombieDefensePause()}
                className="w-full py-2.5 rounded-xl bg-lime-500 hover:bg-lime-400 text-slate-950 text-sm font-black"
              >
                继续死守
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
              >
                重开第一波
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2 rounded-xl bg-red-950/80 hover:bg-red-900 text-red-200 text-xs font-bold"
              >
                退回社区街道
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gameover Settlement Modal */}
      {hud.phase === 'gameover' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/65 backdrop-blur-sm pointer-events-auto p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-950/95 border border-red-500/60 shadow-2xl p-6 text-slate-100 space-y-4">
            <div className="text-center">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-950/80 border border-red-500/40 text-xs font-bold text-red-300">
                <Trophy className="w-3.5 h-3.5" />
                防线失守 · 战果结算
              </div>
              <div className="font-mono text-4xl font-black text-amber-300 mt-2">{hud.score.toLocaleString()}</div>
              <div className="text-xs text-slate-400 mt-1">
                坚守至第 <strong className="text-white">{hud.wave}</strong> 波 · 击杀{' '}
                <strong className="text-white">{hud.kills}</strong> · 爆头{' '}
                <strong className="text-rose-300">{hud.headshots}</strong> · 最高连斩{' '}
                <strong className="text-orange-300">{hud.maxCombo}</strong>
              </div>
            </div>

            {submitting && <div className="text-center text-xs text-slate-400">正在登记社区守门榜与零花钱…</div>}
            {settlement && (
              <div className="flex items-center justify-center gap-2.5">
                <SettlementCashBadge earnedCash={settlement.earnedCash} />
                {settlement.isNewRecord && (
                  <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-400/60 text-rose-200 text-xs font-black">
                    🏆 刷新社区纪录！
                  </span>
                )}
              </div>
            )}

            {leaderboard.length > 0 && (
              <div className="rounded-xl bg-slate-900/85 border border-slate-800 p-2.5 space-y-1.5">
                <div className="text-[11px] font-bold text-lime-300 flex items-center gap-1">
                  <Trophy className="w-3.5 h-3.5" />
                  古园守望榜 Top 5
                </div>
                {leaderboard.slice(0, 5).map((e) => (
                  <div key={`${e.rank}-${e.accountId}-${e.createdAt}`} className="flex items-center justify-between text-[11px] text-slate-300">
                    <span className="truncate">
                      <span className="font-mono text-amber-300 mr-1.5">#{e.rank}</span>
                      {e.displayName}
                    </span>
                    <span className="font-mono text-slate-200 ml-2 shrink-0">{e.score.toLocaleString()} 分</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                返回街道
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-gradient-to-r from-lime-600 to-emerald-500 hover:from-lime-500 hover:to-emerald-400 text-sm font-black text-slate-950"
              >
                <RotateCcw className="w-4 h-4" />
                再守一局
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
