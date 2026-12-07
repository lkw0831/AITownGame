import { useRef } from 'react';
import {
  ArrowLeftRight,
  Building2,
  DoorOpen,
  Eye,
  MapPin,
  MousePointer2,
  Pentagon,
  Trees,
  Upload,
} from 'lucide-react';
import type { EditorTool } from '../engine/TownStage.js';
import {
  BUILDING_PRESETS,
  PROP_PRESETS,
  type BuildingPresetDef,
  type PropPresetDef,
} from './presets.js';

interface EditorSidebarProps {
  tool: EditorTool;
  editorFloor: number;
  draftVertexCount: number;
  showGhost: boolean;
  ghostSide: 'left' | 'right';
  onToolChange: (tool: EditorTool) => void;
  onFloorChange: (floor: number) => void;
  onFinishPolygon: () => void;
  onCancelPolygon: () => void;
  onToggleGhost: () => void;
  onFlipGhostSide: () => void;
  onSpawnBuilding: (def: BuildingPresetDef) => void;
  onSpawnProp: (def: PropPresetDef) => void;
  onUploadCustomProp: (file: File) => void;
}

export function EditorSidebar(props: EditorSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <aside className="absolute left-3 top-16 bottom-3 w-64 bg-slate-900/92 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-2xl flex flex-col overflow-hidden z-20 text-xs">
      {/* Drawing & Annotation Tools */}
      <div className="p-3 border-b border-slate-800 space-y-2">
        <div className="flex items-center justify-between text-slate-300 font-semibold">
          <span>编辑工具</span>
          <div className="flex items-center gap-1 bg-slate-800 rounded p-0.5">
            {[1, 2].map((fl) => (
              <button
                key={fl}
                type="button"
                onClick={() => props.onFloorChange(fl)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition ${
                  props.editorFloor === fl
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {fl}F
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['select', '选择 / 拖拽', MousePointer2],
              ['draw_polygon', '画碰撞区', Pentagon],
              ['add_landmark', '标中文地标', MapPin],
              ['add_portal', '放成对通道', DoorOpen],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => props.onToolChange(id)}
              className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-left transition ${
                props.tool === id
                  ? 'bg-sky-600/90 border-sky-400 text-white'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        {props.tool === 'draw_polygon' && (
          <div className="bg-amber-950/60 border border-amber-700/60 rounded-lg p-2 space-y-1.5 text-amber-100">
            <div>已标顶点：{props.draftVertexCount}（左键落点，双击/回车闭合）</div>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={props.draftVertexCount < 3}
                onClick={props.onFinishPolygon}
                className="flex-1 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-medium"
              >
                闭合保存
              </button>
              <button
                type="button"
                onClick={props.onCancelPolygon}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* 100px Human Reference Ghost Controls */}
        <div className="flex items-center justify-between pt-1 text-slate-300">
          <button
            type="button"
            onClick={props.onToggleGhost}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] ${
              props.showGhost
                ? 'bg-cyan-950/80 border-cyan-500/70 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
          >
            <Eye className="w-3 h-3" />
            100px 虚影
          </button>
          <button
            type="button"
            onClick={props.onFlipGhostSide}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px]"
          >
            <ArrowLeftRight className="w-3 h-3" />
            {props.ghostSide === 'right' ? '虚影在右' : '虚影在左'}
          </button>
        </div>
      </div>

      {/* Asset Library Drawer */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) props.onUploadCustomProp(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-emerald-700/85 hover:bg-emerald-600 text-white font-medium transition"
          >
            <Upload className="w-3.5 h-3.5" />
            上传 PNG/WebP 新增物件
          </button>
        </div>

        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-slate-400 font-semibold">
            <Building2 className="w-3.5 h-3.5 text-sky-400" />
            <span>建筑素材库（点击放置）</span>
          </div>
          <div className="space-y-1">
            {BUILDING_PRESETS.map((def) => (
              <button
                key={def.preset}
                type="button"
                onClick={() => props.onSpawnBuilding(def)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-800/75 hover:bg-slate-700/80 border border-slate-700/70 text-slate-200 transition"
              >
                <span className="truncate">{def.name}</span>
                <span className="text-[10px] text-slate-400 shrink-0 ml-1">
                  {def.floors.length}F
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-slate-400 font-semibold">
            <Trees className="w-3.5 h-3.5 text-emerald-400" />
            <span>街景物件库（点击放置）</span>
          </div>
          <div className="space-y-1">
            {PROP_PRESETS.map((def) => (
              <button
                key={def.preset}
                type="button"
                onClick={() => props.onSpawnProp(def)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-800/75 hover:bg-slate-700/80 border border-slate-700/70 text-slate-200 transition"
              >
                <span className="truncate">{def.name}</span>
                <span className="text-[10px] text-slate-400 shrink-0 ml-1">
                  {def.width}×{def.height}
                </span>
              </button>
            ))}
          </div>
        </section>

        <div className="text-[11px] text-slate-400 leading-relaxed border-t border-slate-800 pt-2">
          提示：空格+左键 / 中键拖拽画布；滚轮缩放视角；选中建筑或物件时按{' '}
          <kbd className="px-1 bg-slate-800 rounded">Alt+滚轮</kbd> 调比例；拖拽红线调前后遮挡。
        </div>
      </div>
    </aside>
  );
}
