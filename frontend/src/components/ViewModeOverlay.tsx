import { useEffect, useState } from 'react';
import { Crosshair, Eye, Globe, MousePointerClick } from 'lucide-react';
import type { CameraViewMode, FirstPersonHudState } from '../engine/stageTypes.js';

interface ViewModePickerModalProps {
  displayName: string;
  onConfirm: (mode: CameraViewMode) => void;
}

export function ViewModePickerModal({ displayName, onConfirm }: ViewModePickerModalProps) {
  const [selected, setSelected] = useState<CameraViewMode>('first_person');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'ArrowLeft' || e.key === '1') {
        e.preventDefault();
        setSelected('first_person');
      } else if (e.key === 'ArrowRight' || e.key === '2') {
        e.preventDefault();
        setSelected('third_person');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm(selected);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selected, onConfirm]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
      <div className="w-full max-w-xl rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl p-6 space-y-5 text-slate-100">
        <div className="text-center space-y-1">
          <p className="text-[11px] uppercase tracking-widest text-amber-300/90 font-semibold">
            欢迎回到成都烟火社区 · {displayName}
          </p>
          <h2 className="text-lg font-bold text-white tracking-wide">选择你的社区漫游视角</h2>
          <p className="text-xs text-slate-400">
            进入后可随时按 <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600 text-amber-200 font-mono text-[10px]">V</kbd> 键或顶栏按钮无缝切换
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* First-Person Card (Default) */}
          <button
            type="button"
            onClick={() => setSelected('first_person')}
            onDoubleClick={() => onConfirm('first_person')}
            className={`text-left rounded-xl p-4 border-2 transition space-y-2.5 ${
              selected === 'first_person'
                ? 'border-amber-400 bg-amber-500/12 shadow-[0_0_24px_rgba(251,191,36,0.16)]'
                : 'border-slate-700/80 bg-slate-800/50 hover:border-slate-500'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-lg bg-amber-500/20 text-amber-300">
                  <Eye className="w-4 h-4" />
                </span>
                <div>
                  <div className="font-bold text-sm text-white">第一人称漫游</div>
                  <div className="text-[11px] text-amber-300/90">置身街巷 · 临场逛街</div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-slate-950 shrink-0">
                默认推荐
              </span>
            </div>
            <ul className="space-y-1 text-[11px] text-slate-300 leading-relaxed">
              <li>• 1.66m 眼平视角 + 74° 广阔视野，走进透视商铺逛街</li>
              <li>• WASD / Shift 奔跑 / Space 跳跃 / Ctrl·C 蹲伏与滑铲</li>
              <li>• 拖拽流畅转头，双击或按 Tab 切入 FPS 锁鼠</li>
            </ul>
          </button>

          {/* Third-Person Diorama Card */}
          <button
            type="button"
            onClick={() => setSelected('third_person')}
            onDoubleClick={() => onConfirm('third_person')}
            className={`text-left rounded-xl p-4 border-2 transition space-y-2.5 ${
              selected === 'third_person'
                ? 'border-sky-400 bg-sky-500/12 shadow-[0_0_24px_rgba(56,189,248,0.16)]'
                : 'border-slate-700/80 bg-slate-800/50 hover:border-slate-500'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-lg bg-sky-500/20 text-sky-300">
                  <Globe className="w-4 h-4" />
                </span>
                <div>
                  <div className="font-bold text-sm text-white">第三人称沙盘</div>
                  <div className="text-[11px] text-sky-300/90">经典微缩 · 全城俯瞰</div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-700 text-slate-200 shrink-0">
                经典视角
              </span>
            </div>
            <ul className="space-y-1 text-[11px] text-slate-300 leading-relaxed">
              <li>• 360° 环绕 300m 成都九宫格微缩都市沙盘</li>
              <li>• 鼠标滚轮可自由缩放，最高拉远至地球轨道视角</li>
              <li>• 点击任意人行道即可 A* 自动寻路，一览全街烟火</li>
            </ul>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onConfirm(selected)}
          className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition shadow-lg"
        >
          以「{selected === 'first_person' ? '第一人称漫游' : '第三人称沙盘'}」进入社区
        </button>
      </div>
    </div>
  );
}

const COMPASS_SECTORS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'] as const;

function headingToLabel(deg: number): string {
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return COMPASS_SECTORS[idx];
}

interface FirstPersonHudProps {
  hud: FirstPersonHudState;
  hasCelebrationBanner: boolean;
  onRequestPointerLock: () => void;
}

export function FirstPersonHud({
  hud,
  hasCelebrationBanner,
  onRequestPointerLock,
}: FirstPersonHudProps) {
  const dirLabel = headingToLabel(hud.headingDeg);
  const degText = String(Math.round(hud.headingDeg)).padStart(3, '0');

  return (
    <>
      {/* Top-center compact open-world compass & lock mode toggle */}
      <div
        className={`fixed left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/75 backdrop-blur-md border border-slate-700/75 text-[11px] text-slate-200 shadow-lg select-none transition-all ${
          hasCelebrationBanner ? 'top-28' : 'top-15'
        }`}
      >
        <div className="flex items-center gap-1.5 font-mono">
          <span className="text-amber-300 font-bold w-7 text-center">{dirLabel}</span>
          <span className="text-slate-400 text-[10px]">{degText}°</span>
        </div>
        <span className="h-3 w-px bg-slate-700" />
        {hud.pointerLocked ? (
          <span className="inline-flex items-center gap-1 text-amber-200 font-medium">
            <Crosshair className="w-3 h-3 text-amber-300" />
            <span>沉浸锁鼠 · 对准按 E/左键互动 · Esc 释放</span>
          </span>
        ) : (
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline text-slate-300">WASD 移动 · Shift 跑 · Space 跳 · C/Ctrl 蹲铲 · V 切沙盘</span>
            <button
              type="button"
              onClick={onRequestPointerLock}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 font-medium transition"
              title="也可直接双击空地或按 Tab 键进入 FPS 鼠标锁定漫游"
            >
              <MousePointerClick className="w-3 h-3" />
              <span>沉浸锁鼠 (Tab)</span>
            </button>
          </div>
        )}
      </div>

      {/* Subtle center reticle dot — only rendered during FPS pointer lock */}
      {hud.pointerLocked && (
        <div className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center">
          <div className="w-2 h-2 rounded-full border border-white/85 bg-amber-300/80 shadow-[0_0_8px_rgba(0,0,0,0.85)]" />
        </div>
      )}
    </>
  );
}
