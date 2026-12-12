import { useEffect, useRef, useState } from 'react';
import {
  BoutiqueDioramaEngine,
  type DioramaStats,
} from './BoutiqueDioramaEngine';
import type {
  DioramaCameraPreset,
  DioramaTimeOfDay,
  DioramaWeather,
} from './dioramaPalette';

const TIME_BUTTONS: Array<{ id: DioramaTimeOfDay; label: string }> = [
  { id: 'dawn', label: '清晨' },
  { id: 'day', label: '午后' },
  { id: 'dusk', label: '黄昏' },
  { id: 'night', label: '夜晚' },
];

const WEATHER_BUTTONS: Array<{ id: DioramaWeather; label: string }> = [
  { id: 'clear', label: '晴天' },
  { id: 'puddles', label: '雨后水洼' },
  { id: 'rain', label: '细雨' },
];

const CAMERA_BUTTONS: Array<{ id: DioramaCameraPreset; label: string }> = [
  { id: 'overview', label: '全景沙盘' },
  { id: 'court', label: '🏀 篮球场' },
  { id: 'mall', label: '🏬 商场影院' },
  { id: 'concert', label: '🎵 音乐厅' },
  { id: 'market', label: '🥬 农贸便民' },
  { id: 'food', label: '🍲 美食街' },
  { id: 'office', label: '🏢 写字楼' },
  { id: 'waterpark', label: '🌊 滨水公园' },
];

export function BoutiqueDioramaView() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BoutiqueDioramaEngine | null>(null);

  const [timeOfDay, setTimeOfDay] = useState<DioramaTimeOfDay>('day');
  const [weather, setWeather] = useState<DioramaWeather>('clear');
  const [activePreset, setActivePreset] = useState<DioramaCameraPreset>('overview');
  const [stats, setStats] = useState<DioramaStats>({ fps: 60, drawCalls: 0, triangles: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const engine = new BoutiqueDioramaEngine(el, setStats);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleTime = (t: DioramaTimeOfDay) => {
    setTimeOfDay(t);
    engineRef.current?.setTimeOfDay(t);
  };

  const handleWeather = (w: DioramaWeather) => {
    setWeather(w);
    engineRef.current?.setWeather(w);
  };

  const handlePreset = (p: DioramaCameraPreset) => {
    setActivePreset(p);
    engineRef.current?.flyToPreset(p);
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden select-none bg-[#e0dad0]">
      <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

      {/* Top-Left Minimal Architectural Title Badge */}
      <div className="pointer-events-auto fixed left-4 top-4 z-20 flex items-center gap-3 rounded-2xl border border-white/15 bg-slate-950/68 px-4 py-2.5 text-slate-100 shadow-lg backdrop-blur-md">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold tracking-wide">
            <span>成都烟火微缩都市 · 300m × 300m 九宫格沙盘</span>
            <span className="hidden rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 sm:inline">
              纯手写 Three.js · 零 GLB
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-300/85">
            左键平移 · <span className="text-amber-200">Shift+左键</span> 360° 旋转 · 滚轮缩放 · WASD 漫游
          </div>
        </div>
        <a
          href="/"
          className="ml-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-white/20"
        >
          返回社区
        </a>
      </div>

      {/* Top-Right Performance Telemetry */}
      <div className="pointer-events-none fixed right-4 top-4 z-20 hidden rounded-xl border border-white/10 bg-slate-950/58 px-3 py-1.5 font-mono text-[11px] text-slate-200/90 backdrop-blur-md md:block">
        {stats.fps} FPS · {stats.drawCalls} DC · {(stats.triangles / 1000).toFixed(1)}k Tris
      </div>

      {/* Bottom-Right Minimal Floating Control Pill (8 Districts + 4 Times × 3 Weathers) */}
      <div className="pointer-events-auto fixed bottom-4 right-4 z-20 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-1 rounded-2xl border border-white/15 bg-slate-950/72 p-1.5 shadow-xl backdrop-blur-md">
          {CAMERA_BUTTONS.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => handlePreset(btn.id)}
              className={`rounded-xl px-2.5 py-1 text-xs font-medium transition ${
                activePreset === btn.id
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-white/15 bg-slate-950/72 p-1.5 shadow-xl backdrop-blur-md">
          <div className="flex items-center gap-0.5 rounded-xl bg-white/5 p-0.5">
            {TIME_BUTTONS.map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => handleTime(btn.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  timeOfDay === btn.id
                    ? 'bg-sky-400 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
          <div className="h-4 w-px bg-white/15" />
          <div className="flex items-center gap-0.5 rounded-xl bg-white/5 p-0.5">
            {WEATHER_BUTTONS.map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => handleWeather(btn.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  weather === btn.id
                    ? 'bg-emerald-400 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
