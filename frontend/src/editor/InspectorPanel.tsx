import { useRef } from 'react';
import { Copy, RotateCcw, Trash2, Upload } from 'lucide-react';
import type {
  Building,
  Facing,
  InteractionType,
  TownMap,
} from '@aitown/shared';
import type { SelectionTarget } from '../engine/TownStage.js';

interface InspectorPanelProps {
  map: TownMap;
  selection: SelectionTarget;
  onCommitMap: (nextMap: TownMap) => void;
  onClearSelection: () => void;
  onUploadBuildingTexture: (
    buildingId: string,
    slot: keyof Building['textures'],
    file: File,
  ) => void;
  onUploadPropTexture: (propId: string, file: File) => void;
}

export function InspectorPanel({
  map,
  selection,
  onCommitMap,
  onClearSelection,
  onUploadBuildingTexture,
  onUploadPropTexture,
}: InspectorPanelProps) {
  const slotRef = useRef<keyof Building['textures']>('exterior');
  const bldgFileInput = useRef<HTMLInputElement>(null);
  const propFileInput = useRef<HTMLInputElement>(null);

  if (!selection) {
    return (
      <aside className="absolute right-3 top-16 w-72 bg-slate-900/88 backdrop-blur-md border border-slate-700/80 rounded-xl p-3 text-xs text-slate-400 z-20">
        点击画布上的建筑、物件、碰撞区、中文地标或通道口查看并编辑属性。
      </aside>
    );
  }

  return (
    <aside className="absolute right-3 top-16 max-h-[calc(100vh-14rem)] overflow-y-auto w-72 bg-slate-900/92 backdrop-blur-md border border-slate-700/80 rounded-xl p-3 text-xs text-slate-200 shadow-2xl space-y-3 z-20">
      {selection.kind === 'building' && (() => {
        const b = map.buildings.find((x) => x.id === selection.id);
        if (!b) return null;
        const update = (patch: Partial<Building>) =>
          onCommitMap({
            ...map,
            buildings: map.buildings.map((x) => (x.id === b.id ? { ...x, ...patch } : x)),
          });

        return (
          <>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-semibold text-sky-300">建筑属性 (Building)</span>
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm(`确认删除建筑「${b.name}」及其绑定的碰撞区、地标与通道口？`)) {
                    return;
                  }
                  onCommitMap({
                    ...map,
                    buildings: map.buildings.filter((x) => x.id !== b.id),
                    collisionPolygons: map.collisionPolygons.filter((x) => x.buildingId !== b.id),
                    landmarks: map.landmarks.filter((x) => x.buildingId !== b.id),
                    portals: map.portals.filter((x) => x.buildingId !== b.id),
                  });
                  onClearSelection();
                }}
                className="p-1 rounded bg-red-950/70 hover:bg-red-800 text-red-200"
                title="删除建筑"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-slate-400">名称</span>
              <input
                value={b.name}
                onChange={(e) => update({ name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700 text-slate-100"
              />
            </label>

            <div className="grid grid-cols-2 gap-2 text-slate-400">
              <div>锚点 X: <span className="text-slate-200">{Math.round(b.x)}</span></div>
              <div>锚点 Y: <span className="text-slate-200">{Math.round(b.y)}</span></div>
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>比例 Scale（Alt+滚轮）</span>
                <span className="text-sky-300 font-mono">{b.scale.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={2.2}
                step={0.02}
                value={b.scale}
                onChange={(e) => update({ scale: Number(e.target.value) })}
                className="w-full accent-sky-500"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>遮挡基线偏移 (px)</span>
                <span className="text-red-300 font-mono">{b.occlusionBaselineOffsetY}</span>
              </div>
              <input
                type="range"
                min={-300}
                max={120}
                step={2}
                value={b.occlusionBaselineOffsetY}
                onChange={(e) => update({ occlusionBaselineOffsetY: Number(e.target.value) })}
                className="w-full accent-red-500"
              />
            </label>

            <div className="space-y-1.5 border-t border-slate-800 pt-2">
              <div className="text-slate-400 font-semibold">独立贴图热替换槽位 (PNG/WebP)</div>
              <input
                ref={bldgFileInput}
                type="file"
                accept="image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadBuildingTexture(b.id, slotRef.current, f);
                  e.target.value = '';
                }}
              />
              {(
                [
                  ['exterior', '外立面 (exterior)'],
                  ['interior', '室内切面 (interior)'],
                  ['nightGlow', '夜景暖光 (nightGlow)'],
                ] as const
              ).map(([slot, label]) => (
                <div
                  key={slot}
                  className="flex items-center justify-between gap-1 bg-slate-800/80 rounded px-2 py-1.5"
                >
                  <div className="truncate">
                    <div className="text-slate-200">{label}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {b.textures[slot] ? '已替换外部贴图' : '默认程序化烘焙'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        slotRef.current = slot;
                        bldgFileInput.current?.click();
                      }}
                      className="p-1 rounded bg-sky-700 hover:bg-sky-600 text-white"
                      title="上传替换"
                    >
                      <Upload className="w-3 h-3" />
                    </button>
                    {b.textures[slot] && (
                      <button
                        type="button"
                        onClick={() =>
                          update({ textures: { ...b.textures, [slot]: null } })
                        }
                        className="p-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-200"
                        title="恢复默认程序化纹理"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        );
      })()}

      {selection.kind === 'prop' && (() => {
        const p = map.props.find((x) => x.id === selection.id);
        if (!p) return null;
        const update = (patch: Partial<typeof p>) =>
          onCommitMap({
            ...map,
            props: map.props.map((x) => (x.id === p.id ? { ...x, ...patch } : x)),
          });

        return (
          <>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-semibold text-emerald-300">街景物件 (Prop)</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const copy = {
                      ...p,
                      id: `prop_${Date.now().toString(36)}`,
                      name: `${p.name} 副本`,
                      x: p.x + 36,
                      y: p.y + 24,
                    };
                    onCommitMap({ ...map, props: [...map.props, copy] });
                  }}
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  title="复制物件"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCommitMap({ ...map, props: map.props.filter((x) => x.id !== p.id) });
                    onClearSelection();
                  }}
                  className="p-1 rounded bg-red-950/70 hover:bg-red-800 text-red-200"
                  title="删除物件"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-slate-400">名称</span>
              <input
                value={p.name}
                onChange={(e) => update({ name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>比例 Scale</span>
                <span className="text-emerald-300 font-mono">{p.scale.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={2.5}
                step={0.05}
                value={p.scale}
                onChange={(e) => update({ scale: Number(e.target.value) })}
                className="w-full accent-emerald-500"
              />
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span>3D 朝向旋转 (快捷键 R)</span>
                <span className="text-cyan-300 font-mono">{Math.round(p.rotationDeg ?? 0)}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={355}
                step={5}
                value={((Math.round(p.rotationDeg ?? 0) % 360) + 360) % 360}
                onChange={(e) => update({ rotationDeg: Number(e.target.value) })}
                className="w-full accent-cyan-400"
              />
              <div className="grid grid-cols-4 gap-1 text-[10px]">
                {[0, 90, 180, 270].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => update({ rotationDeg: deg })}
                    className={`py-0.5 rounded border ${
                      Math.round(p.rotationDeg ?? 0) % 360 === deg
                        ? 'bg-cyan-700/80 border-cyan-400 text-white'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
              {p.modelUrl && (
                <div className="text-[10px] text-cyan-300/80 truncate" title={p.modelUrl}>
                  3D模型槽位: {p.modelUrl.split('/').pop()}
                </div>
              )}
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>遮挡基线偏移</span>
                <span className="text-red-300 font-mono">{p.occlusionBaselineOffsetY}</span>
              </div>
              <input
                type="range"
                min={-120}
                max={60}
                step={2}
                value={p.occlusionBaselineOffsetY}
                onChange={(e) => update({ occlusionBaselineOffsetY: Number(e.target.value) })}
                className="w-full accent-red-500"
              />
            </label>

            <div className="flex items-center justify-between bg-slate-800/80 rounded px-2 py-1.5">
              <span>{p.texture ? '已替换外部贴图' : '默认程序化物件'}</span>
              <div className="flex gap-1">
                <input
                  ref={propFileInput}
                  type="file"
                  accept="image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadPropTexture(p.id, f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => propFileInput.current?.click()}
                  className="p-1 rounded bg-sky-700 hover:bg-sky-600 text-white"
                >
                  <Upload className="w-3 h-3" />
                </button>
                {p.texture && (
                  <button
                    type="button"
                    onClick={() => update({ texture: null })}
                    className="p-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-200"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </>
        );
      })()}

      {selection.kind === 'polygon' && (() => {
        const poly = map.collisionPolygons.find((x) => x.id === selection.id);
        if (!poly) return null;
        return (
          <>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-semibold text-orange-300">碰撞区 (Collision Polygon)</span>
              <button
                type="button"
                onClick={() => {
                  onCommitMap({
                    ...map,
                    collisionPolygons: map.collisionPolygons.filter((x) => x.id !== poly.id),
                  });
                  onClearSelection();
                }}
                className="p-1 rounded bg-red-950/70 hover:bg-red-800 text-red-200"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-400">备注名称</span>
              <input
                value={poly.name ?? ''}
                onChange={(e) =>
                  onCommitMap({
                    ...map,
                    collisionPolygons: map.collisionPolygons.map((x) =>
                      x.id === poly.id ? { ...x, name: e.target.value } : x,
                    ),
                  })
                }
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
              />
            </label>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">归属楼层</span>
              <select
                value={poly.floor}
                onChange={(e) =>
                  onCommitMap({
                    ...map,
                    collisionPolygons: map.collisionPolygons.map((x) =>
                      x.id === poly.id ? { ...x, floor: Number(e.target.value) } : x,
                    ),
                  })
                }
                className="px-2 py-1 rounded bg-slate-800 border border-slate-700"
              >
                <option value={1}>1F</option>
                <option value={2}>2F</option>
              </select>
            </div>
            <div className="text-slate-400">
              顶点数：{poly.points.length}（可在画布直接拖动白色顶点，松手后自动重建寻路网格）
            </div>
          </>
        );
      })()}

      {selection.kind === 'landmark' && (() => {
        const lm = map.landmarks.find((x) => x.id === selection.id);
        if (!lm) return null;
        const update = (patch: Partial<typeof lm>) =>
          onCommitMap({
            ...map,
            landmarks: map.landmarks.map((x) => (x.id === lm.id ? { ...x, ...patch } : x)),
          });

        return (
          <>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-semibold text-emerald-300">中文地标 (Landmark)</span>
              <button
                type="button"
                onClick={() => {
                  onCommitMap({
                    ...map,
                    landmarks: map.landmarks.filter((x) => x.id !== lm.id),
                  });
                  onClearSelection();
                }}
                className="p-1 rounded bg-red-950/70 hover:bg-red-800 text-red-200"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-slate-400">地标名（场所_位置）</span>
              <input
                value={lm.name}
                onChange={(e) => update({ name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-slate-400">楼层</span>
                <select
                  value={lm.floor}
                  onChange={(e) => update({ floor: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
                >
                  <option value={1}>1F</option>
                  <option value={2}>2F</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">朝向</span>
                <select
                  value={lm.facing}
                  onChange={(e) => update({ facing: e.target.value as Facing })}
                  className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
                >
                  <option value="down">下 (down)</option>
                  <option value="up">上 (up)</option>
                  <option value="left">左 (left)</option>
                  <option value="right">右 (right)</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-slate-400">交互类型</span>
                <select
                  value={lm.interactionType}
                  onChange={(e) =>
                    update({ interactionType: e.target.value as InteractionType })
                  }
                  className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
                >
                  <option value="walk">步行 (walk)</option>
                  <option value="seat">座椅 (seat)</option>
                  <option value="counter">柜台 (counter)</option>
                  <option value="mahjong">麻将 (mahjong)</option>
                  <option value="bed">床铺 (bed)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">容量</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={lm.capacity}
                  onChange={(e) => update({ capacity: Math.max(1, Number(e.target.value) || 1) })}
                  className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-slate-400">归属建筑</span>
              <select
                value={lm.buildingId ?? ''}
                onChange={(e) => update({ buildingId: e.target.value || null })}
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
              >
                <option value="">（室外公共区域）</option>
                {map.buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        );
      })()}

      {selection.kind === 'portal' && (() => {
        const pt = map.portals.find((x) => x.id === selection.id);
        if (!pt) return null;
        const update = (patch: Partial<typeof pt>) =>
          onCommitMap({
            ...map,
            portals: map.portals.map((x) => (x.id === pt.id ? { ...x, ...patch } : x)),
          });

        return (
          <>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-semibold text-cyan-300">通道口 (Portal)</span>
              <button
                type="button"
                onClick={() => {
                  onCommitMap({
                    ...map,
                    portals: map.portals.filter(
                      (x) => x.id !== pt.id && x.id !== pt.targetPortalId,
                    ),
                  });
                  onClearSelection();
                }}
                className="p-1 rounded bg-red-950/70 hover:bg-red-800 text-red-200"
                title="删除成对通道口"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-400">通道名称</span>
              <input
                value={pt.name}
                onChange={(e) => update({ name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
              />
            </label>
            <div className="grid grid-cols-2 gap-2 text-slate-400">
              <div>楼层：<span className="text-cyan-200">{pt.floor}F</span></div>
              <div>坐标：<span className="text-slate-200">{Math.round(pt.x)}, {Math.round(pt.y)}</span></div>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-400">配对目标通道口</span>
              <select
                value={pt.targetPortalId}
                onChange={(e) => update({ targetPortalId: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-800 border border-slate-700"
              >
                {map.portals
                  .filter((o) => o.id !== pt.id)
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.floor}F)
                    </option>
                  ))}
              </select>
            </label>
          </>
        );
      })()}
    </aside>
  );
}
