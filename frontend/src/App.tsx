import { useCallback, useEffect, useRef, useState } from 'react';
import { createDefaultTownMap, type Building, type Portal, type TownMap } from '@aitown/shared';
import { fetchTownMap, saveTownMap, uploadTextureFile } from './api.js';
import { Minimap } from './components/Minimap.js';
import { TopBar } from './components/TopBar.js';
import { EditorSidebar } from './editor/EditorSidebar.js';
import { InspectorPanel } from './editor/InspectorPanel.js';
import {
  createBuildingFromPreset,
  createPropFromPreset,
  type BuildingPresetDef,
  type PropPresetDef,
} from './editor/presets.js';
import { useUndoHistory } from './editor/useUndoHistory.js';
import {
  TownStage,
  type AppMode,
  type AvatarState,
  type EditorTool,
  type SelectionTarget,
} from './engine/TownStage.js';

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<TownStage | null>(null);

  const history = useUndoHistory<TownMap>(() => createDefaultTownMap());
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<AppMode>('explore');
  const [tool, setTool] = useState<EditorTool>('select');
  const [editorFloor, setEditorFloor] = useState(1);
  const [draftCount, setDraftCount] = useState(0);
  const [isNight, setIsNight] = useState(false);
  const [cutawayAll, setCutawayAll] = useState(false);
  const [showGhost, setShowGhost] = useState(true);
  const [ghostSide, setGhostSide] = useState<'left' | 'right'>('right');
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [avatar, setAvatar] = useState<AvatarState>({
    x: 2000,
    y: 1710,
    floor: 1,
    facing: 'down',
  });
  const [nearPortal, setNearPortal] = useState<Portal | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Load persisted town_map.json on boot
  useEffect(() => {
    let active = true;
    fetchTownMap()
      .then((map) => {
        if (!active) return;
        history.reset(map);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        showToast('未能连接后端 /api/map，已加载本地默认成都街区');
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [history.reset, showToast]);

  // Mount PixiJS v8 stage once map is loaded
  useEffect(() => {
    if (!loaded || !containerRef.current) return;
    let disposed = false;

    TownStage.create(containerRef.current, history.present, {
      onAvatarChange: (st) => setAvatar(st),
      onNearPortalChange: (pt) => setNearPortal(pt),
      onSelect: (sel) => setSelection(sel),
      onMapCommit: (nextMap) => history.commit(nextMap),
      onToast: showToast,
      onDraftCountChange: (c) => setDraftCount(c),
    }).then((stage) => {
      if (disposed) {
        stage.destroy();
        return;
      }
      stageRef.current = stage;
    });

    return () => {
      disposed = true;
      stageRef.current?.destroy();
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Push map & UI toggle changes into PixiJS stage
  useEffect(() => {
    stageRef.current?.setMap(history.present, true);
  }, [history.present]);

  useEffect(() => {
    stageRef.current?.setMode(mode);
    if (mode === 'explore') setSelection(null);
  }, [mode]);

  useEffect(() => {
    stageRef.current?.setEditorTool(tool);
  }, [tool]);

  useEffect(() => {
    stageRef.current?.setEditorFloor(editorFloor);
  }, [editorFloor]);

  useEffect(() => {
    stageRef.current?.setSelection(selection);
  }, [selection]);

  useEffect(() => {
    stageRef.current?.setNight(isNight);
  }, [isNight]);

  useEffect(() => {
    stageRef.current?.setCutawayAll(cutawayAll);
  }, [cutawayAll]);

  useEffect(() => {
    stageRef.current?.setGhostOptions(showGhost, ghostSide);
  }, [showGhost, ghostSide]);

  // Warn before closing tab with unsaved editor changes
  useEffect(() => {
    if (!history.dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [history.dirty]);

  // Global editor Undo / Redo / Save shortcuts (disabled when typing in inputs)
  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      const saved = await saveTownMap(history.present);
      history.markSaved(saved);
      showToast('已保存至 /data/town_map.json（已自动备份 .bak）');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }, [history, showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused(e.target)) return;
      if (mode !== 'editor') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        history.redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if (e.key.toLowerCase() === 'r' && selection?.kind === 'prop') {
        e.preventDefault();
        const delta = e.shiftKey ? -45 : 45;
        history.commit({
          ...history.present,
          props: history.present.props.map((p) =>
            p.id === selection.id
              ? { ...p, rotationDeg: (((p.rotationDeg ?? 0) + delta) % 360 + 360) % 360 }
              : p,
          ),
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, history, handleSave, selection]);

  const handleSpawnBuilding = (def: BuildingPresetDef) => {
    const b = createBuildingFromPreset(def, avatar.x, avatar.y);
    history.commit({ ...history.present, buildings: [...history.present.buildings, b] });
    setSelection({ kind: 'building', id: b.id });
    setTool('select');
    showToast(`已添加建筑：${b.name}`);
  };

  const handleSpawnProp = (def: PropPresetDef) => {
    const p = createPropFromPreset(def, avatar.x + 40, avatar.y + 40, editorFloor);
    history.commit({ ...history.present, props: [...history.present.props, p] });
    setSelection({ kind: 'prop', id: p.id });
    setTool('select');
    showToast(`已添加物件：${p.name}`);
  };

  const handleUploadCustomProp = async (file: File) => {
    try {
      const url = await uploadTextureFile(file);
      const p = createPropFromPreset(
        { preset: 'custom', name: file.name.replace(/\.[^.]+$/, ''), group: '自定义', width: 120, height: 120 },
        avatar.x,
        avatar.y,
        editorFloor,
        url,
      );
      history.commit({ ...history.present, props: [...history.present.props, p] });
      setSelection({ kind: 'prop', id: p.id });
      setTool('select');
      showToast('自定义贴图物件已上传并放置');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '上传失败');
    }
  };

  const handleUploadBuildingTexture = async (
    buildingId: string,
    slot: keyof Building['textures'],
    file: File,
  ) => {
    try {
      const url = await uploadTextureFile(file);
      history.commit({
        ...history.present,
        buildings: history.present.buildings.map((b) =>
          b.id === buildingId ? { ...b, textures: { ...b.textures, [slot]: url } } : b,
        ),
      });
      showToast(`已热替换建筑贴图槽位：${slot}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '贴图上传失败');
    }
  };

  const handleUploadPropTexture = async (propId: string, file: File) => {
    try {
      const url = await uploadTextureFile(file);
      history.commit({
        ...history.present,
        props: history.present.props.map((p) => (p.id === propId ? { ...p, texture: url } : p)),
      });
      showToast('已热替换物件贴图');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '贴图上传失败');
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950">
      {/* Three.js Orthographic Isometric 3D/2.5D Hybrid Host */}
      <div ref={containerRef} className="w-full h-full" />

      <TopBar
        townName={history.present.meta.townName}
        mode={mode}
        isNight={isNight}
        cutawayAll={cutawayAll}
        avatar={avatar}
        dirty={history.dirty}
        saving={saving}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onToggleMode={() => setMode((m) => (m === 'explore' ? 'editor' : 'explore'))}
        onToggleNight={() => setIsNight((n) => !n)}
        onToggleCutawayAll={() => setCutawayAll((c) => !c)}
        onUndo={history.undo}
        onRedo={history.redo}
        onSave={() => void handleSave()}
      />

      {mode === 'editor' && (
        <>
          <EditorSidebar
            tool={tool}
            editorFloor={editorFloor}
            draftVertexCount={draftCount}
            showGhost={showGhost}
            ghostSide={ghostSide}
            onToolChange={setTool}
            onFloorChange={setEditorFloor}
            onFinishPolygon={() => stageRef.current?.finishDraftPolygon()}
            onCancelPolygon={() => stageRef.current?.cancelDraftPolygon()}
            onToggleGhost={() => setShowGhost((g) => !g)}
            onFlipGhostSide={() => setGhostSide((s) => (s === 'right' ? 'left' : 'right'))}
            onSpawnBuilding={handleSpawnBuilding}
            onSpawnProp={handleSpawnProp}
            onUploadCustomProp={(f) => void handleUploadCustomProp(f)}
          />
          <InspectorPanel
            map={history.present}
            selection={selection}
            onCommitMap={history.commit}
            onClearSelection={() => setSelection(null)}
            onUploadBuildingTexture={(id, slot, f) =>
              void handleUploadBuildingTexture(id, slot, f)
            }
            onUploadPropTexture={(id, f) => void handleUploadPropTexture(id, f)}
          />
        </>
      )}

      {/* Explore Mode HUD: Controls hint + Portal interactive pill */}
      {mode === 'explore' && (
        <div className="absolute left-3 bottom-3 bg-slate-900/82 backdrop-blur-md border border-slate-700/80 rounded-xl px-3 py-2 text-[11px] text-slate-300 space-y-0.5 z-20">
          <div>
            <span className="text-amber-300 font-semibold">WASD / 方向键</span> 行走（Shift 小跑） ·{' '}
            <span className="text-sky-300 font-semibold">左键轻点</span> 寻路走动 ·{' '}
            <span className="text-emerald-300 font-semibold">左键按住拖动</span> 自由浏览全景
          </div>
          <div className="text-slate-400">
            滚轮缩放视野 · 按 Space 回到主角 · 走近建筑自动看室内切面 · 靠近楼梯按 E 切楼层
          </div>
        </div>
      )}

      {mode === 'explore' && nearPortal && (
        <button
          type="button"
          onClick={() => stageRef.current?.triggerNearPortal()}
          className="absolute bottom-14 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-sky-600/95 hover:bg-sky-500 border border-sky-300 text-white text-xs font-semibold shadow-2xl z-30 transition"
        >
          按 <kbd className="px-1.5 py-0.5 mx-1 rounded bg-slate-900/70">E</kbd> 切换楼层 ·{' '}
          {nearPortal.name}
        </button>
      )}

      <Minimap
        map={history.present}
        avatar={avatar}
        onJump={(x, y, fl) => stageRef.current?.jumpTo(x, y, fl ?? 1)}
      />

      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-slate-900/95 border border-sky-500/70 text-sky-100 text-xs shadow-2xl z-40 pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
