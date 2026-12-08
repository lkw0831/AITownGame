import { useState } from 'react';
import { ChevronDown, ChevronUp, Compass } from 'lucide-react';
import { isoToScreen, type TownMap } from '@aitown/shared';
import type { AvatarState } from '../engine/TownStage.js';

interface MinimapProps {
  map: TownMap;
  avatar: AvatarState;
  onJump: (x: number, y: number, floor?: number) => void;
}

export function Minimap({ map, avatar, onJump }: MinimapProps) {
  const [open, setOpen] = useState(true);
  const w = 200;
  const h = 144;
  const sx = w / map.meta.canvasWidth;
  const sy = h / map.meta.canvasHeight;

  const byId = new Map(map.buildings.map((b) => [b.id, b]));
  const plaza = isoToScreen(43, 51);
  const yard = isoToScreen(17, 61);
  const spotOf = (label: string, id: string) => {
    const b = byId.get(id);
    return b ? { label, x: b.x, y: b.y + 68, floor: 1 } : null;
  };
  const quickSpots = [
    { label: '玉林广场', x: plaza.x, y: plaza.y, floor: 1 },
    { label: '老王茶馆', x: yard.x, y: yard.y, floor: 1 },
    spotOf('幸福巷3号院', 'bldg_apt_old_3'),
    spotOf('锦江国际', 'bldg_apt_highrise'),
    spotOf('数码大厦', 'bldg_office_tower'),
    spotOf('时代天街', 'bldg_mall_complex'),
    spotOf('小明火锅', 'bldg_hotpot'),
    spotOf('派出所', 'bldg_police_station'),
    spotOf('农商银行', 'bldg_bank'),
    spotOf('社区医院', 'bldg_hospital'),
  ].filter((s): s is { label: string; x: number; y: number; floor: number } => s !== null);

  return (
    <div className="absolute right-3 bottom-3 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden z-20 text-xs w-56">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-1.5 flex items-center justify-between text-slate-200 hover:bg-slate-800/70"
      >
        <span className="flex items-center gap-1.5 font-semibold">
          <Compass className="w-3.5 h-3.5 text-amber-300" />
          街区小地图与快捷定位
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="p-2 pt-0 space-y-2">
          <svg
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const wx = ((e.clientX - rect.left) / w) * map.meta.canvasWidth;
              const wy = ((e.clientY - rect.top) / h) * map.meta.canvasHeight;
              onJump(Math.round(wx), Math.round(wy), 1);
            }}
            className="mx-auto rounded-lg bg-slate-800 border border-slate-700 cursor-pointer block"
          >
            {map.zones.map((z) => {
              const fill =
                z.kind === 'road' || z.kind === 'lane'
                  ? '#475569'
                  : z.kind === 'plaza'
                    ? '#a8a29e'
                    : '#b49a7d';
              if (z.polygon && z.polygon.length >= 3) {
                return (
                  <polygon
                    key={z.id}
                    points={z.polygon.map((p) => `${p.x * sx},${p.y * sy}`).join(' ')}
                    fill={fill}
                  />
                );
              }
              return (
                <rect
                  key={z.id}
                  x={z.x * sx}
                  y={z.y * sy}
                  width={z.w * sx}
                  height={z.h * sy}
                  fill={fill}
                />
              );
            })}
            {map.buildings.map((b) =>
              b.basePolygon && b.basePolygon.length >= 3 ? (
                <polygon
                  key={b.id}
                  points={b.basePolygon.map((p) => `${p.x * sx},${p.y * sy}`).join(' ')}
                  fill="#0284c7"
                  fillOpacity={0.8}
                  stroke="#7dd3fc"
                  strokeWidth={0.9}
                />
              ) : (
                <rect
                  key={b.id}
                  x={(b.x - (b.width * b.scale) / 2) * sx}
                  y={(b.y - b.height * b.scale) * sy}
                  width={b.width * b.scale * sx}
                  height={b.height * b.scale * sy}
                  fill="#0284c7"
                  fillOpacity={0.72}
                  stroke="#7dd3fc"
                  strokeWidth={0.8}
                />
              ),
            )}
            <circle
              cx={avatar.x * sx}
              cy={avatar.y * sy}
              r={4}
              fill="#facc15"
              stroke="#0f172a"
              strokeWidth={1.5}
            />
          </svg>

          <div className="grid grid-cols-3 gap-1">
            {quickSpots.map((spot) => (
              <button
                key={spot.label}
                type="button"
                onClick={() => onJump(spot.x, spot.y, spot.floor)}
                className="px-1.5 py-1 rounded bg-slate-800 hover:bg-sky-700/80 border border-slate-700 text-[10px] text-slate-200 truncate transition"
              >
                {spot.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
