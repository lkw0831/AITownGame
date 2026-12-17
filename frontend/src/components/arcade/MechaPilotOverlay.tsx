import { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  Flame,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { ArcadeLeaderboardEntry } from '@aitown/shared';
import { fetchArcadeLeaderboard, submitArcadeResult } from '../../api.js';
import type { MechaPilotHudSnapshot } from '../../diorama/MechaWorldController.js';
import { ArcadeTopScoreStrip, SettlementCashBadge } from './arcadeOverlayUi';

interface MechaStageApi {
  startMechaPilotMode: (
    pilotAccountId: string,
    pilotName: string,
    onHud: (hud: MechaPilotHudSnapshot) => void,
  ) => void;
  stopMechaPilotMode: () => void;
  restartMechaPilotRun: () => void;
  triggerMechaFireBreath: () => void;
  setMechaMuted: (muted: boolean) => void;
  toggleMechaCameraMode: () => void;
}

interface MechaPilotOverlayProps {
  token: string;
  accountId: string;
  displayName: string;
  stage: MechaStageApi | null;
  onPocketCashChange: (nextCash: number) => void;
  onActivityUpdate: (label: string, streak?: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const INITIAL_HUD: MechaPilotHudSnapshot = {
  phase: 'rising',
  cameraMode: 'first',
  riseProgress: 0,
  altitudeM: 0,
  headingDeg: 45,
  cockpitShakeX: 0,
  cockpitShakeY: 0,
  steamVeil: 0.85,
  altitudeLabel: '重型钢铁井盖液压解锁开启中 · 泄压蒸汽狂喷…',
  wave: 1,
  remainingInWave: 0,
  score: 0,
  kills: 0,
  cityIntegrity: 100,
  mechaHp: 1000,
  mechaMaxHp: 1000,
  dashCd: 0,
  punchCd: 0,
  fireCharge: 0.5,
  fireActiveSec: 0,
  bossHp: 0,
  bossMaxHp: 2400,
  bossName: '玄铁炎龙',
  durationSec: 0,
  muted: false,
  cursorXPct: 50,
  cursorYPct: 46,
  lockedTargetName: null,
  hitMarkerSeq: 0,
  hitMarkerBig: false,
  callout: null,
  popups: [],
};

export function MechaPilotOverlay({
  token,
  accountId,
  displayName,
  stage,
  onPocketCashChange,
  onActivityUpdate,
  onToast,
  onClose,
}: MechaPilotOverlayProps) {
  const [hud, setHud] = useState<MechaPilotHudSnapshot>(INITIAL_HUD);
  const [leaderboard, setLeaderboard] = useState<ArcadeLeaderboardEntry[]>([]);
  const [settlement, setSettlement] = useState<{
    earnedCash: number;
    isNewRecord: boolean;
    personalBest: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittedRef = useRef(false);
  const lastWaveRef = useRef(0);

  useEffect(() => {
    if (!stage) return;
    stage.startMechaPilotMode(accountId, displayName, (next) => setHud(next));
    return () => {
      stage.stopMechaPilotMode();
    };
  }, [stage, accountId, displayName]);

  useEffect(() => {
    let alive = true;
    fetchArcadeLeaderboard(token, 'mecha', 'crimson_defense')
      .then((res) => {
        if (alive) setLeaderboard(res.leaderboard);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    if (hud.phase === 'fighting' && hud.wave !== lastWaveRef.current) {
      lastWaveRef.current = hud.wave;
      onActivityUpdate(`正驾驶13米猎人机甲激战第 ${hud.wave} 波空天来敌`, hud.wave);
    }
  }, [hud.phase, hud.wave, onActivityUpdate]);

  // Authoritative settlement on Victory or Defeat
  useEffect(() => {
    if ((hud.phase !== 'victory' && hud.phase !== 'defeat') || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    const won = hud.phase === 'victory';
    submitArcadeResult(token, {
      venueId: 'mecha',
      modeKey: 'crimson_defense',
      score: Math.max(0, Math.round(hud.score)),
      metricLabel: `${won ? '击溃玄铁炎龙' : `第 ${hud.wave} 波撤回`} · 建筑完整 ${hud.cityIntegrity}%`,
      durationSec: Math.max(1, hud.durationSec),
      streak: won ? 3 : Math.max(0, hud.wave - 1),
      highlightSummary: won
        ? `驾驶13米猎人机甲击溃玄铁炎龙（建筑完整度 ${hud.cityIntegrity}%，得分 ${hud.score}）`
        : `驾驶猎人机甲激战至第 ${hud.wave} 波（击落 ${hud.kills} 敌，得分 ${hud.score}）`,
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
            onToast(`🏆 新纪录！猎人机甲守护榜登顶，获得 ¥${res.earnedCash} 零花钱！`);
          }
        }
      })
      .catch(() => undefined)
      .finally(() => setSubmitting(false));
  }, [hud.phase, hud.score, hud.wave, hud.kills, hud.cityIntegrity, hud.durationSec, token, onPocketCashChange, onToast]);

  const handleRestart = () => {
    submittedRef.current = false;
    lastWaveRef.current = 0;
    setSettlement(null);
    stage?.restartMechaPilotRun();
  };

  const isRising = hud.phase === 'rising';
  const isFighting = hud.phase === 'fighting';
  const isEnded = hud.phase === 'victory' || hud.phase === 'defeat';
  const isFirstPerson = hud.cameraMode === 'first';
  const hpRatio = Math.max(0, Math.min(1, hud.mechaHp / Math.max(1, hud.mechaMaxHp)));

  return (
    <div className="fixed inset-0 z-40 pointer-events-none select-none overflow-hidden">
      {/* Pacific Rim First-Person Conn-Pod Armored Bridge Porthole Frame (shakes with hydraulics & footsteps!) */}
      {isFirstPerson && (
        <div
          className="absolute -inset-5 pointer-events-none will-change-transform"
          style={{
            transform: `translate3d(${hud.cockpitShakeX}px, ${hud.cockpitShakeY}px, 0)`,
          }}
        >
          {/* Pressurized silo steam mist sweeping across the cockpit porthole glass during slow ascent */}
          {hud.steamVeil > 0.02 && (
            <div
              className="absolute inset-0 transition-opacity duration-150"
              style={{
                opacity: hud.steamVeil,
                background:
                  'radial-gradient(ellipse at 50% 108%, rgba(226,232,240,0.68) 0%, rgba(148,163,184,0.34) 38%, rgba(15,23,42,0.08) 72%, transparent 100%)',
              }}
            />
          )}

          {/* Subtle curved glass amber-cyan refraction rim + holographic scanlines */}
          <div
            className="absolute inset-0"
            style={{
              boxShadow: isRising
                ? 'inset 0 0 110px rgba(245, 158, 11, 0.28), inset 0 0 36px rgba(56, 189, 248, 0.22)'
                : 'inset 0 0 70px rgba(15, 23, 42, 0.58), inset 0 0 24px rgba(56, 189, 248, 0.16)',
            }}
          />

          {/* Heavy Titanium Armored Bridge Mullions & Trapezoid Viewport Struts */}
          <svg
            viewBox="0 0 1600 900"
            preserveAspectRatio="none"
            className="w-full h-full block"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="jaegerSteel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#1e2530" />
                <stop offset="50%" stopColor="#11161e" />
                <stop offset="100%" stopColor="#090c12" />
              </linearGradient>
              <linearGradient id="jaegerBevel" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#475569" stopOpacity="0.85" />
                <stop offset="50%" stopColor="#1e293b" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#475569" stopOpacity="0.85" />
              </linearGradient>
            </defs>

            {/* Top armored brow beam */}
            <polygon
              points="0,0 1600,0 1600,48 1390,48 1280,26 320,26 210,48 0,48"
              fill="url(#jaegerSteel)"
              stroke="#334155"
              strokeWidth="2.5"
            />
            {/* Left & Right angled conn-pod corner pillars */}
            <polygon
              points="0,46 155,46 72,220 44,680 140,860 0,900"
              fill="url(#jaegerSteel)"
              stroke="#334155"
              strokeWidth="2.5"
            />
            <polygon
              points="1600,46 1445,46 1528,220 1556,680 1460,860 1600,900"
              fill="url(#jaegerSteel)"
              stroke="#334155"
              strokeWidth="2.5"
            />
            {/* Lower heavy cockpit console coaming */}
            <polygon
              points="0,900 135,856 320,874 1280,874 1465,856 1600,900"
              fill="url(#jaegerSteel)"
              stroke="#334155"
              strokeWidth="2.5"
            />
            {/* Inner angled structural window struts (Pacific Rim signature bridge ribs!) */}
            <polygon
              points="210,48 242,48 112,240 88,240"
              fill="url(#jaegerBevel)"
              opacity="0.92"
            />
            <polygon
              points="1390,48 1358,48 1488,240 1512,240"
              fill="url(#jaegerBevel)"
              opacity="0.92"
            />
            {/* Glowing cyan/amber conn-pod glass edge telemetry traces */}
            <polyline
              points="155,54 78,220 52,676 144,850"
              fill="none"
              stroke="#38bdf8"
              strokeOpacity="0.45"
              strokeWidth="2"
            />
            <polyline
              points="1445,54 1522,220 1548,676 1456,850"
              fill="none"
              stroke="#38bdf8"
              strokeOpacity="0.45"
              strokeWidth="2"
            />
            {/* Mechanical rivets & corner status lamps */}
            <circle cx="96" cy="118" r="5" fill="#f59e0b" opacity="0.85" />
            <circle cx="96" cy="142" r="4" fill="#38bdf8" opacity="0.75" />
            <circle cx="1504" cy="118" r="5" fill="#f59e0b" opacity="0.85" />
            <circle cx="1504" cy="142" r="4" fill="#ef4444" opacity={isRising ? '0.95' : '0.45'} />
          </svg>

          {/* Left Glass Telemetry: Live Hydraulic Altitude Scale */}
          <div className="absolute left-10 top-1/2 -translate-y-1/2 hidden sm:flex flex-col items-start gap-1 text-[10px] font-mono text-sky-300/80">
            <span className="text-[9px] tracking-widest text-amber-300/90 font-bold">ALT / 海拔</span>
            <span className="text-sm font-black text-sky-200 leading-none">+{hud.altitudeM.toFixed(1)}m</span>
            <div className="w-12 h-px bg-sky-400/50 my-0.5" />
            <span className="text-[9px] text-sky-300/70">HDG {String(hud.headingDeg).padStart(3, '0')}°</span>
            <span className="text-[9px] text-amber-300/80">
              {isRising ? 'HYD · LOCK' : 'CONN-POD OK'}
            </span>
          </div>

          {/* Right Glass Telemetry: Reactor & Pressure Status */}
          <div className="absolute right-10 top-1/2 -translate-y-1/2 hidden sm:flex flex-col items-end gap-1 text-[10px] font-mono text-amber-300/80">
            <span className="text-[9px] tracking-widest text-sky-300/90 font-bold">MARK-IV JAEGER</span>
            <span className="text-sm font-black text-amber-200 leading-none">
              {Math.round(hpRatio * 100)}% CORE
            </span>
            <div className="w-12 h-px bg-amber-400/50 my-0.5" />
            <span className="text-[9px] text-amber-200/70">
              {isRising ? 'STEAM VENTING' : 'WEAPONS HOT'}
            </span>
          </div>
        </div>
      )}

      {/* Subtle Crimson Cockpit Frame Glow during Thermal Vortex Beam */}
      {hud.fireActiveSec > 0 && (
        <div
          className="absolute inset-0"
          style={{
            boxShadow: 'inset 0 0 120px rgba(239, 68, 68, 0.55), inset 0 0 40px rgba(250, 204, 21, 0.45)',
          }}
        />
      )}

      {/* Dramatic 6.5s Mechanical-Punk Hydraulic Silo Ascent Telemetry */}
      {isRising && (
        <div className="absolute bottom-14 left-1/2 -translate-x-1/2 w-[min(92vw,500px)] rounded-2xl bg-slate-950/90 backdrop-blur-md border border-amber-400/70 px-5 py-3.5 shadow-2xl text-center space-y-2">
          <div className="text-[11px] font-black tracking-widest text-sky-300 uppercase">
            ⚙ 川电 04 号整备井 · 驾驶舱第一人称液压升井（按 V 可切换第三人称）
          </div>
          <div className="text-sm sm:text-base font-black text-amber-200">{hud.altitudeLabel}</div>
          <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden border border-slate-700">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-amber-400 to-red-500 transition-all duration-75"
              style={{ width: `${Math.round(hud.riseProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Top Pilot HUD */}
      <div className="absolute top-4 left-6 right-6 flex items-start justify-between gap-3">
        {/* Left: Wave, Kills & Score */}
        <div className="bg-slate-950/85 backdrop-blur-md border border-sky-500/45 rounded-xl px-3.5 py-2.5 shadow-xl text-slate-100 min-w-[205px]">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-black text-sky-300">🤖 第 {hud.wave} / 3 波</span>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-red-950/80 border border-red-500/40 text-amber-200">
              敌情 {hud.remainingInWave}
            </span>
          </div>
          <div className="font-mono text-2xl font-black text-amber-300 mt-1 leading-none">
            {hud.score.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">击落/击溃 {hud.kills}</div>
        </div>

        {/* Center: Community Integrity + Mecha Armor + Boss Bar */}
        <div className="flex flex-col items-center gap-2 flex-1 max-w-md">
          <div className="w-full grid grid-cols-2 gap-2">
            <div className="bg-slate-950/85 backdrop-blur-md border border-amber-500/40 rounded-xl px-3 py-2 shadow-xl">
              <div className="flex items-center justify-between text-[11px] font-bold text-amber-200 mb-1">
                <span>🏙️ 社区完整度</span>
                <span className="font-mono">{hud.cityIntegrity}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    hud.cityIntegrity < 40 ? 'bg-red-500' : 'bg-gradient-to-r from-amber-500 to-yellow-300'
                  }`}
                  style={{ width: `${hud.cityIntegrity}%` }}
                />
              </div>
            </div>

            <div className="bg-slate-950/85 backdrop-blur-md border border-red-500/40 rounded-xl px-3 py-2 shadow-xl">
              <div className="flex items-center justify-between text-[11px] font-bold text-red-200 mb-1">
                <span className="flex items-center gap-1">
                  <Shield className="w-3.5 h-3.5 text-red-400" />
                  机甲护甲
                </span>
                <span className="font-mono">{hud.mechaHp}</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-red-600 to-orange-400 transition-all"
                  style={{ width: `${hpRatio * 100}%` }}
                />
              </div>
            </div>
          </div>

          {hud.bossHp > 0 && (
            <div className="w-full bg-red-950/90 backdrop-blur-md border border-red-400/80 rounded-xl px-4 py-2 shadow-2xl">
              <div className="flex items-center justify-between text-xs font-black text-amber-200 mb-1">
                <span>🐉 空天巨兽 BOSS · {hud.bossName}</span>
                <span className="font-mono">
                  {hud.bossHp} / {hud.bossMaxHp}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-black/60 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-red-600 via-orange-500 to-yellow-300 transition-all duration-100"
                  style={{ width: `${Math.max(0, Math.min(100, (hud.bossHp / Math.max(1, hud.bossMaxHp)) * 100))}%` }}
                />
              </div>
            </div>
          )}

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

        {/* Right: Camera Mode Toggle (1st / 3rd), Sound & Exit */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            onClick={() => stage?.toggleMechaCameraMode()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-950/90 hover:bg-sky-950/90 border border-sky-500/60 text-xs font-extrabold text-sky-200 shadow-lg"
            title="切换第一人称驾驶舱 / 第三人称全景视角 (快捷键 V)"
          >
            {isFirstPerson ? <Eye className="w-3.5 h-3.5 text-amber-300" /> : <Video className="w-3.5 h-3.5 text-sky-300" />}
            {isFirstPerson ? '驾驶舱视角' : '第三人称'}
            <kbd className="px-1 py-0.5 rounded bg-black/50 text-[10px] font-mono text-slate-300">V</kbd>
          </button>
          <button
            type="button"
            onClick={() => stage?.setMechaMuted(!hud.muted)}
            className="p-2 rounded-xl bg-slate-950/85 hover:bg-slate-800 border border-slate-700 text-slate-200 shadow-lg"
            title={hud.muted ? '开启机甲音效' : '静音'}
          >
            {hud.muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4 text-amber-300" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-950/85 hover:bg-red-950/90 border border-slate-700 hover:border-red-500/60 text-xs font-bold text-slate-100 shadow-lg"
          >
            <X className="w-3.5 h-3.5" />
            降井收队
          </button>
        </div>
      </div>

      {/* 3D Projected Damage Popups */}
      {isFighting &&
        hud.popups.map((p) => (
          <div
            key={p.id}
            className={`absolute -translate-x-1/2 -translate-y-1/2 font-black drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] whitespace-nowrap ${
              p.tone === 'punch'
                ? 'text-lg text-yellow-300'
                : p.tone === 'fire'
                  ? 'text-base text-orange-300'
                  : p.tone === 'boss'
                    ? 'text-base text-rose-300'
                    : 'text-sm text-white'
            }`}
            style={{
              left: `${p.xPct}%`,
              top: `${p.yPct}%`,
              opacity: Math.max(0, 1 - p.age / 0.9),
            }}
          >
            {p.text}
          </div>
        ))}

      {/* Dynamic Lock-On Reticle */}
      {isFighting && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${hud.cursorXPct}%`, top: `${hud.cursorYPct}%` }}
        >
          <div className="relative flex items-center justify-center">
            <Crosshair
              className={`w-9 h-9 drop-shadow-[0_0_8px_rgba(0,0,0,0.9)] transition-transform ${
                hud.lockedTargetName ? 'text-rose-400 scale-115' : 'text-amber-300/85 scale-100'
              }`}
            />
            {hud.lockedTargetName && (
              <span className="absolute -top-6 px-2 py-0.5 rounded bg-red-600/90 text-[10px] font-black text-white whitespace-nowrap shadow">
                锁定 · {hud.lockedTargetName}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Bottom Controls & Opera Fire Breath Gauge */}
      {isFighting && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-end gap-2.5 pointer-events-auto">
          <div className="rounded-xl bg-slate-950/85 border border-slate-700/80 px-3 py-2 text-[11px] text-slate-200 shadow-xl">
            <div className="font-extrabold text-amber-300">WASD 踏街 · 移鼠转向</div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Shift 喷射冲刺{hud.dashCd > 0.1 ? ` (${hud.dashCd.toFixed(1)}s)` : ' (就绪)'}
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/85 border border-red-500/50 px-3 py-2 text-[11px] text-slate-100 shadow-xl">
            <div className="font-extrabold text-red-300">左键 · 红油追踪导弹</div>
            <div className="text-[10px] text-slate-400 mt-0.5">长按双肩连发自动追敌</div>
          </div>

          <div className="rounded-xl bg-slate-950/85 border border-amber-500/50 px-3 py-2 text-[11px] text-slate-100 shadow-xl">
            <div className="font-extrabold text-yellow-300 flex items-center gap-1">
              <Zap className="w-3.5 h-3.5" />
              右键 / Space · 烈焰铁拳
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {hud.punchCd > 0.1 ? `蓄力 ${hud.punchCd.toFixed(1)}s` : '就绪 · 近身轰飞巨兽'}
            </div>
          </div>

          <button
            type="button"
            disabled={hud.fireCharge < 1 || hud.fireActiveSec > 0}
            onClick={() => stage?.triggerMechaFireBreath()}
            className={`relative overflow-hidden rounded-xl px-4 py-2 border text-left shadow-xl min-w-[156px] transition ${
              hud.fireActiveSec > 0
                ? 'border-yellow-300 bg-gradient-to-r from-red-700 to-orange-600 text-white'
                : hud.fireCharge >= 1
                  ? 'border-amber-300 bg-red-950/95 text-amber-100 hover:bg-red-900 animate-pulse cursor-pointer'
                  : 'border-slate-700 bg-slate-950/85 text-slate-400 cursor-not-allowed'
            }`}
          >
            <div
              className="absolute inset-y-0 left-0 bg-orange-500/30 pointer-events-none"
              style={{ width: `${Math.round(hud.fireCharge * 100)}%` }}
            />
            <div className="relative flex items-center justify-between gap-1.5 text-xs font-black">
              <span className="flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-amber-300" />
                胸口热能炮
              </span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/50 text-[10px] font-mono">F</kbd>
            </div>
            <div className="relative text-[10px] mt-0.5">
              {hud.fireActiveSec > 0
                ? `喷射中 ${hud.fireActiveSec.toFixed(1)}s！`
                : hud.fireCharge >= 1
                  ? '大招满能！按 F 横扫天空'
                  : `怒气充能 ${Math.round(hud.fireCharge * 100)}%`}
            </div>
          </button>
        </div>
      )}

      {/* Victory / Defeat Settlement Modal */}
      {isEnded && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-auto p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-950/95 border border-amber-400/70 shadow-2xl p-6 text-slate-100 space-y-4">
            <div className="text-center">
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-black ${
                  hud.phase === 'victory'
                    ? 'bg-amber-950/80 border-amber-400/60 text-amber-200'
                    : 'bg-red-950/80 border-red-400/60 text-red-200'
                }`}
              >
                {hud.phase === 'victory' ? <Sparkles className="w-3.5 h-3.5" /> : <Trophy className="w-3.5 h-3.5" />}
                {hud.phase === 'victory' ? '猎人机甲凯旋大捷！' : '防线告急 · 紧急回井'}
              </div>
              <div className="font-mono text-4xl font-black text-amber-300 mt-2">
                {hud.score.toLocaleString()}
              </div>
              <div className="text-xs text-slate-400 mt-1">
                建筑完整 <strong className="text-amber-200">{hud.cityIntegrity}%</strong> · 击溃{' '}
                <strong className="text-white">{hud.kills}</strong> 敌 · 第{' '}
                <strong className="text-white">{hud.wave}</strong> 波
              </div>
            </div>

            {submitting && <div className="text-center text-xs text-slate-400">正在结算烟火零花钱与社区守护榜…</div>}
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
                <ArcadeTopScoreStrip
                  leader={leaderboard[0]}
                  valueText={`${leaderboard[0].score.toLocaleString()} 分`}
                />
                {leaderboard.slice(0, 5).map((e) => (
                  <div
                    key={`${e.rank}-${e.accountId}-${e.createdAt}`}
                    className="flex items-center justify-between text-[11px] text-slate-300"
                  >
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
                降井回社区
              </button>
              <button
                type="button"
                onClick={handleRestart}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-gradient-to-r from-red-600 to-amber-500 hover:from-red-500 hover:to-amber-400 text-sm font-black text-white"
              >
                <RotateCcw className="w-4 h-4" />
                再次升井出击
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
