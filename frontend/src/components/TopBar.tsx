import { useState } from 'react';
import {
  Bell,
  BellOff,
  Clock,
  Coins,
  Compass,
  Eye,
  Footprints,
  Globe,
  LogOut,
  Moon,
  Music,
  Smartphone,
  Sun,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  GENDER_OPTIONS,
  OUTFIT_COLORS,
  formatTownClock,
  type AccountProfile,
  type Gender,
  type LiveStageRadioState,
  type OutfitColorId,
  type TownClockState,
} from '@aitown/shared';
import type { AvatarState, CameraViewMode } from '../engine/stageTypes.js';

export type LightingMode = 'auto' | 'day' | 'night';

interface TopBarProps {
  townName: string;
  lightingMode: LightingMode;
  isNight: boolean;
  clock: TownClockState | null;
  showResidents: boolean;
  residentCount: number;
  activeEventCount: number;
  showPhone: boolean;
  phoneUnreadCount: number;
  runMode: boolean;
  viewMode: CameraViewMode;
  avatar: AvatarState;
  account: AccountProfile | null;
  muted: boolean;
  volume: number;
  liveMusicEnabled: boolean;
  liveMusicState: LiveStageRadioState | null;
  desktopNotifySupported: boolean;
  desktopNotifyEnabled: boolean;
  onCycleLighting: () => void;
  onToggleResidents: () => void;
  onTogglePhone: () => void;
  onToggleRunMode: () => void;
  onToggleViewMode: () => void;
  onResetCameraYaw: () => void;
  onToggleMute: () => void;
  onToggleLiveMusic: () => void;
  onToggleDesktopNotify: () => void;
  onVolumeChange: (v: number) => void;
  onChangeOutfit: (color: OutfitColorId) => void;
  onChangeGender: (gender: Gender) => void;
  onLogout: () => void;
}

export function TopBar(props: TopBarProps) {
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  return (
    <header className="absolute top-2.5 left-3 right-3 h-11 px-2.5 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-xl flex items-center justify-between gap-2 z-30 text-xs">
      <div className="flex items-center gap-1.5 min-w-0">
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
        {props.account && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/50 text-amber-200 font-semibold text-[11px] shrink-0 whitespace-nowrap"
            title="烟火零花钱：在社区娱乐场馆游玩挣取"
          >
            <Coins className="w-3 h-3 text-amber-300 shrink-0" />
            <span>¥{props.account.pocketCash ?? 0}</span>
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
        {/* Walk (5.6 m/s) / Sprint (8.4 m/s) Lock Toggle (also hold Shift anytime) */}
        <button
          type="button"
          onClick={props.onToggleRunMode}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
            props.runMode
              ? 'bg-amber-600/90 border-amber-400 text-slate-950'
              : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
          }`}
          title="切换常驻奔跑 (8.4 m/s) / 步行 (5.6 m/s)，也可随时按住 Shift 奔跑 · Space 跳跃 · Ctrl/C 蹲伏 · Shift+C 滑铲"
        >
          <Footprints className="w-3.5 h-3.5" />
          <span>{props.runMode ? '奔跑' : '步行'}</span>
        </button>

        {/* First-Person Street View / Third-Person Diorama View Toggle (hotkey V) */}
        <button
          type="button"
          onClick={props.onToggleViewMode}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
            props.viewMode === 'first_person'
              ? 'bg-amber-500/25 border-amber-400/80 text-amber-200 hover:bg-amber-500/35'
              : 'bg-slate-800 border-slate-700 text-sky-200 hover:bg-slate-700'
          }`}
          title="切换第一人称漫游 / 第三人称沙盘视角（快捷键 V）"
        >
          {props.viewMode === 'first_person' ? (
            <Eye className="w-3.5 h-3.5 text-amber-300" />
          ) : (
            <Globe className="w-3.5 h-3.5 text-sky-300" />
          )}
          <span>{props.viewMode === 'first_person' ? '第一人称' : '沙盘视角'}</span>
        </button>

        {/* Reset Camera Orientation */}
        <button
          type="button"
          onClick={props.onResetCameraYaw}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 font-medium transition"
          title={
            props.viewMode === 'first_person'
              ? '第一人称：一键面朝北侧万象汇与社区荣耀巨幕'
              : 'Shift+左键拖拽可 360° 环绕旋转，点击一键回正默认东南视角'
          }
        >
          <Compass className="w-3.5 h-3.5 text-sky-300" />
          <span>回正视角</span>
        </button>

        {/* Live Music Courtyard Toggle + Compact Now-Playing Title */}
        <button
          type="button"
          onClick={props.onToggleLiveMusic}
          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border font-medium transition max-w-[180px] ${
            props.liveMusicEnabled && !props.muted
              ? 'bg-amber-500/20 border-amber-400/70 text-amber-100 hover:bg-amber-500/30'
              : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 hover:bg-slate-700'
          }`}
          title={
            props.liveMusicState?.currentTrack
              ? `拾光音乐小院正在驻唱：${props.liveMusicState.currentTrack.title}${props.liveMusicState.currentTrack.artist ? ` - ${props.liveMusicState.currentTrack.artist}` : ''}（点击${props.liveMusicEnabled ? '关闭' : '开启'}歌声）`
              : props.liveMusicEnabled
                ? '点击一键关闭拾光音乐小院歌声（不影响聊天气泡提示音）'
                : '点击开启拾光音乐小院歌声'
          }
        >
          <Music
            className={`w-3.5 h-3.5 shrink-0 ${
              props.liveMusicEnabled && !props.muted && props.liveMusicState?.currentTrack
                ? 'text-amber-300 animate-pulse'
                : 'text-slate-400'
            }`}
          />
          <span className="truncate">
            {!props.liveMusicEnabled
              ? '歌声已关'
              : props.liveMusicState?.currentTrack
                ? props.liveMusicState.currentTrack.title
                : '驻唱待播'}
          </span>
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

        {/* Optional Background Desktop Notification Toggle (default off) */}
        {props.desktopNotifySupported && (
          <button
            type="button"
            onClick={props.onToggleDesktopNotify}
            className={`p-1.5 rounded-lg border transition ${
              props.desktopNotifyEnabled
                ? 'bg-emerald-600/25 border-emerald-400/70 text-emerald-300 hover:bg-emerald-600/35'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 hover:bg-slate-700'
            }`}
            title={
              props.desktopNotifyEnabled
                ? '后台桌面提醒已开启（切走标签页时，有人发微聊/@你/街上找你说话会弹出系统通知）'
                : '开启后台桌面提醒（默认关闭）'
            }
          >
            {props.desktopNotifyEnabled ? (
              <Bell className="w-3.5 h-3.5" />
            ) : (
              <BellOff className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        {/* Town Phone Toggle (Mini-OS) */}
        <button
          type="button"
          onClick={props.onTogglePhone}
          className={`relative flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
            props.showPhone
              ? 'bg-emerald-600/90 border-emerald-400 text-white'
              : 'bg-slate-800 border-slate-700 text-emerald-300 hover:bg-slate-700'
          }`}
          title="打开/收起成都烟火社区手机 (快捷键 P)"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>手机</span>
          {props.phoneUnreadCount > 0 && (
            <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
              {props.phoneUnreadCount > 99 ? '99+' : props.phoneUnreadCount}
            </span>
          )}
        </button>

        {/* Find AI Residents Directory Toggle */}
        <button
          type="button"
          onClick={props.onToggleResidents}
          className={`relative flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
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

        {/* Clock-synced / Manual Day-Night Toggle */}
        <button
          type="button"
          onClick={props.onCycleLighting}
          className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border font-medium transition ${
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

        {/* Signed-in Player Badge + Quick Outfit Switch & Direct Logout Button */}
        {props.account && (
          <div className="relative flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowProfileMenu((v) => !v)}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100"
              title="点击切换性别与外套颜色"
            >
              <span
                className="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0"
                style={{
                  backgroundColor:
                    OUTFIT_COLORS.find((c) => c.id === props.account!.outfitColor)?.hex ?? '#4b5843',
                }}
              />
              <span className="max-w-20 truncate">{props.account.displayName}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowProfileMenu(false);
                props.onLogout();
              }}
              className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/80 border border-slate-700 hover:border-rose-500/60 text-slate-200 hover:text-rose-200 font-medium transition"
              title="退出当前账号，使用其他用户名重新登录"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>退出</span>
            </button>
            {showProfileMenu && (
              <div className="absolute right-0 top-10 w-44 rounded-xl bg-slate-900/95 border border-slate-700 shadow-2xl p-2.5 space-y-2 z-50">
                <div className="text-[10px] text-slate-400">性别</div>
                <div className="grid grid-cols-2 gap-1">
                  {GENDER_OPTIONS.map((g) => (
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
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
