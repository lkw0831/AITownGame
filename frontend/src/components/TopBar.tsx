import { useState } from 'react';
import {
  Clock,
  Compass,
  Eye,
  EyeOff,
  Footprints,
  LogOut,
  Moon,
  Redo2,
  Save,
  Smartphone,
  Sparkles,
  Sun,
  Undo2,
  Users,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  OUTFIT_COLORS,
  formatTownClock,
  type AccountProfile,
  type Gender,
  type OutfitColorId,
  type TownClockState,
} from '@aitown/shared';
import type { AppMode, AvatarState } from '../engine/TownStage.js';

export type LightingMode = 'auto' | 'day' | 'night';

interface TopBarProps {
  townName: string;
  mode: AppMode;
  lightingMode: LightingMode;
  isNight: boolean;
  clock: TownClockState | null;
  showResidents: boolean;
  residentCount: number;
  activeEventCount: number;
  showPhone: boolean;
  phoneUnreadCount: number;
  llmEnabled: boolean;
  cutawayAll: boolean;
  runMode: boolean;
  avatar: AvatarState;
  account: AccountProfile | null;
  muted: boolean;
  voiceEnabled: boolean;
  volume: number;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onToggleMode: () => void;
  onCycleLighting: () => void;
  onToggleResidents: () => void;
  onTogglePhone: () => void;
  onOpenLlmSettings: () => void;
  onToggleCutawayAll: () => void;
  onToggleRunMode: () => void;
  onResetCameraYaw: () => void;
  onToggleMute: () => void;
  onToggleVoice: () => void;
  onVolumeChange: (v: number) => void;
  onChangeOutfit: (color: OutfitColorId) => void;
  onChangeGender: (gender: Gender) => void;
  onLogout: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
}

export function TopBar(props: TopBarProps) {
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  return (
    <header className="absolute top-2.5 left-3 right-3 h-11 px-2.5 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-xl flex items-center justify-between gap-2 z-30 text-xs overflow-x-auto [scrollbar-width:none]">
      <div className="flex items-center gap-2 shrink-0">
        <span className="hidden xl:inline font-bold text-sm text-amber-200 tracking-wide truncate">
          {props.townName}
        </span>
        {props.clock && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/95 border border-slate-700 text-amber-100 text-[11px] shrink-0 whitespace-nowrap">
            <Clock className="w-3 h-3 text-amber-300 shrink-0" />
            <span className="hidden 2xl:inline">{formatTownClock(props.clock)}</span>
            <span className="2xl:hidden">
              {String(Math.floor(props.clock.minuteOfDay / 60)).padStart(2, '0')}:
              {String(Math.floor(props.clock.minuteOfDay % 60)).padStart(2, '0')}
            </span>
            {props.clock.dormant && (
              <span className="px-1 py-0.2 rounded bg-slate-700 text-slate-300 text-[9px]">
                休眠
              </span>
            )}
          </span>
        )}
        <span className="hidden 2xl:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 font-mono text-[11px] shrink-0">
          <span>{props.avatar.floor}F</span>
          <span className="text-slate-500">|</span>
          <span>
            {Math.round(props.avatar.x)}, {Math.round(props.avatar.y)}
          </span>
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
        {/* Walk (1.4 m/s) / Run (4.0 m/s) Toggle (also Shift key) */}
        {props.mode === 'explore' && (
          <button
            type="button"
            onClick={props.onToggleRunMode}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
              props.runMode
                ? 'bg-amber-600/90 border-amber-400 text-slate-950'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
            title="切换步行 (1.4 m/s) / 奔跑 (4.0 m/s)，也可按住 Shift 临时奔跑"
          >
            <Footprints className="w-3.5 h-3.5" />
            <span>{props.runMode ? '奔跑' : '步行'}</span>
          </button>
        )}

        {/* Reset 360° Orbit Camera to Default Southeast View */}
        <button
          type="button"
          onClick={props.onResetCameraYaw}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 font-medium transition"
          title="右键拖拽可 360° 环绕旋转视角，点击一键回正默认东南视角"
        >
          <Compass className="w-3.5 h-3.5 text-sky-300" />
          <span>回正视角</span>
        </button>

        {/* NPC Voice Playback Toggle (default ON) */}
        <button
          type="button"
          onClick={props.onToggleVoice}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
            props.voiceEnabled
              ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200 hover:bg-emerald-900/60'
              : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
          }`}
          title={
            props.voiceEnabled
              ? '点击关闭街坊语音播报（50岁以上四川话，50岁以下普通话）'
              : '点击开启街坊语音播报（50岁以上四川话，50岁以下普通话）'
          }
        >
          {props.voiceEnabled ? (
            <Volume2 className="w-3.5 h-3.5 text-emerald-300" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 text-slate-500" />
          )}
          <span>{props.voiceEnabled ? '语音开' : '语音关'}</span>
        </button>

        {/* Quiet Ambient Sound Control */}
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 border border-slate-700">
          <button
            type="button"
            onClick={props.onToggleMute}
            className="text-slate-300 hover:text-white"
            title={props.muted ? '开启轻量环境声' : '静音环境声'}
          >
            {props.muted ? <VolumeX className="w-3.5 h-3.5 text-slate-500" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-300" />}
          </button>
          {!props.muted && (
            <input
              type="range"
              min={0.05}
              max={0.6}
              step={0.05}
              value={props.volume}
              onChange={(e) => props.onVolumeChange(Number(e.target.value))}
              className="hidden xl:block w-14 accent-emerald-400"
              title="环境声音量"
            />
          )}
        </div>

        {/* Town Phone Toggle (Mini-OS) */}
        {props.mode === 'explore' && (
          <button
            type="button"
            onClick={props.onTogglePhone}
            className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition ${
              props.showPhone
                ? 'bg-emerald-600/90 border-emerald-400 text-white'
                : 'bg-slate-800 border-slate-700 text-emerald-300 hover:bg-slate-700'
            }`}
            title="打开/收起玉林社区手机 (快捷键 P)"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>手机</span>
            {props.phoneUnreadCount > 0 && (
              <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                {props.phoneUnreadCount > 99 ? '99+' : props.phoneUnreadCount}
              </span>
            )}
          </button>
        )}

        {/* Find AI Residents Directory Toggle */}
        {props.mode === 'explore' && (
          <button
            type="button"
            onClick={props.onToggleResidents}
            className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition ${
              props.showResidents
                ? 'bg-amber-600/90 border-amber-400 text-slate-950'
                : 'bg-slate-800 border-slate-700 text-amber-200 hover:bg-slate-700'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>找街坊 ({props.residentCount})</span>
            {props.activeEventCount > 0 && !props.showResidents && (
              <span
                className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"
                title={`当前有 ${props.activeEventCount} 位街坊有新鲜事`}
              />
            )}
          </button>
        )}

        {/* Runtime LLM Model Settings */}
        <button
          type="button"
          onClick={props.onOpenLlmSettings}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700 font-medium transition"
          title="配置大模型 Base URL / API Key / Model ID（保存即时热生效）"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>模型</span>
          <span
            className={`w-1.5 h-1.5 rounded-full ${props.llmEnabled ? 'bg-emerald-400' : 'bg-slate-500'}`}
          />
        </button>

        {/* Clock-synced / Manual Day-Night Toggle */}
        <button
          type="button"
          onClick={props.onCycleLighting}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition ${
            props.isNight
              ? 'bg-indigo-950 border-indigo-400/70 text-amber-200'
              : 'bg-amber-500/20 border-amber-400/50 text-amber-100 hover:bg-amber-500/30'
          }`}
          title="点击切换：跟随小镇时间 / 锁定白天 / 锁定夜晚"
        >
          {props.isNight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          <span>
            {props.lightingMode === 'auto'
              ? props.isNight
                ? '随时间·夜晚'
                : '随时间·白天'
              : props.lightingMode === 'day'
                ? '锁定白天'
                : '锁定夜晚'}
          </span>
        </button>

        {/* Global Cutaway Preview Toggle */}
        <button
          type="button"
          onClick={props.onToggleCutawayAll}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition ${
            props.cutawayAll
              ? 'bg-cyan-700/85 border-cyan-400 text-white'
              : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
          }`}
        >
          {props.cutawayAll ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span className="hidden lg:inline">透视全部室内</span>
        </button>

        {props.mode === 'editor' && (
          <>
            <button
              type="button"
              disabled={!props.canUndo}
              onClick={props.onUndo}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-200"
              title="撤销 (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!props.canRedo}
              onClick={props.onRedo}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 border border-slate-700 text-slate-200"
              title="重做 (Ctrl+Y)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={props.saving}
              onClick={props.onSave}
              className="relative flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold transition"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{props.saving ? '保存中...' : '保存地图 JSON'}</span>
              {props.dirty && (
                <span className="w-2 h-2 rounded-full bg-amber-300 animate-pulse" title="有未保存改动" />
              )}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={props.onToggleMode}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold transition ${
            props.mode === 'editor'
              ? 'bg-sky-600 border-sky-400 text-white'
              : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
          }`}
        >
          {props.mode === 'editor' ? (
            <>
              <Footprints className="w-3.5 h-3.5" />
              <span>返回巡游</span>
            </>
          ) : (
            <>
              <Wrench className="w-3.5 h-3.5" />
              <span>地图编辑模式</span>
            </>
          )}
        </button>

        <a
          href="/?diorama=1"
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 font-semibold transition"
          title="进入 120m 纯手写 Three.js 精品微缩沙盘"
        >
          <span>✨ 精品沙盘</span>
        </a>

        {/* Signed-in Player Badge + Quick Outfit Switch & Logout */}
        {props.account && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowProfileMenu((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100"
            >
              <span
                className="w-2.5 h-2.5 rounded-full border border-white/30"
                style={{
                  backgroundColor:
                    OUTFIT_COLORS.find((c) => c.id === props.account!.outfitColor)?.hex ?? '#4b5843',
                }}
              />
              <span className="max-w-20 truncate">{props.account.displayName}</span>
            </button>
            {showProfileMenu && (
              <div className="absolute right-0 top-10 w-44 rounded-xl bg-slate-900/95 border border-slate-700 shadow-2xl p-2.5 space-y-2 z-50">
                <div className="text-[10px] text-slate-400">性别</div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'male', label: '男' },
                      { id: 'female', label: '女' },
                    ] as const
                  ).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        props.onChangeGender(g.id);
                        setShowProfileMenu(false);
                      }}
                      className={`py-1 rounded border text-[11px] font-medium ${
                        props.account!.gender === g.id
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
                <div className="text-[10px] text-slate-400">换一件外套颜色</div>
                <div className="grid grid-cols-3 gap-1">
                  {OUTFIT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        props.onChangeOutfit(c.id);
                        setShowProfileMenu(false);
                      }}
                      className={`h-6 rounded border ${
                        props.account!.outfitColor === c.id ? 'border-amber-400 ring-1 ring-amber-400' : 'border-slate-700'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.label}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(false);
                    props.onLogout();
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-800 hover:bg-red-950/70 text-red-200 border border-slate-700 text-[11px]"
                >
                  <LogOut className="w-3 h-3" />
                  <span>退出登录</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
