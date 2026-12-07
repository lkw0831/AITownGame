import {
  Eye,
  EyeOff,
  Footprints,
  Moon,
  Redo2,
  Save,
  Sun,
  Undo2,
  Wrench,
} from 'lucide-react';
import type { AppMode, AvatarState } from '../engine/TownStage.js';

interface TopBarProps {
  townName: string;
  mode: AppMode;
  isNight: boolean;
  cutawayAll: boolean;
  avatar: AvatarState;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onToggleMode: () => void;
  onToggleNight: () => void;
  onToggleCutawayAll: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
}

export function TopBar(props: TopBarProps) {
  return (
    <header className="absolute top-2.5 left-3 right-3 h-11 px-3 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-xl flex items-center justify-between gap-2 z-30 text-xs">
      <div className="flex items-center gap-3 min-w-0">
        <span className="font-bold text-sm text-amber-200 tracking-wide truncate">
          {props.townName}
        </span>
        <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 font-mono text-[11px]">
          <span>{props.avatar.floor}F</span>
          <span className="text-slate-500">|</span>
          <span>
            {Math.round(props.avatar.x)}, {Math.round(props.avatar.y)}
          </span>
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {/* Day / Evening Toggle */}
        <button
          type="button"
          onClick={props.onToggleNight}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-medium transition ${
            props.isNight
              ? 'bg-indigo-950 border-indigo-400/70 text-amber-200'
              : 'bg-amber-500/20 border-amber-400/50 text-amber-100 hover:bg-amber-500/30'
          }`}
        >
          {props.isNight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          <span>{props.isNight ? '傍晚万家灯火' : '白天晴朗'}</span>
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
          <span className="hidden md:inline">透视全部室内</span>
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
                <span
                  className="w-2 h-2 rounded-full bg-amber-300 animate-pulse"
                  title="有未保存改动"
                />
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
      </div>
    </header>
  );
}
