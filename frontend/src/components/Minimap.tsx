import { useState } from 'react';
import { ChevronDown, ChevronUp, Compass } from 'lucide-react';
import { ARCADE_VENUES, getArcadeVenueMapPos, type TownMap } from '@aitown/shared';
import type { AvatarState } from '../engine/stageTypes.js';

interface MinimapProps {
  map: TownMap;
  avatar: AvatarState;
  onJump: (x: number, y: number, floor?: number) => void;
}

export function Minimap({ map, avatar, onJump }: MinimapProps) {
  const [open, setOpen] = useState(true);
  const w = 224;
  const h = 152;
  const sx = w / map.meta.canvasWidth;
  const sy = h / map.meta.canvasHeight;

  const lmById = new Map(map.landmarks.map((l) => [l.id, l]));
  const lmOf = (label: string, id: string) => {
    const lm = lmById.get(id);
    return lm ? { label, x: lm.x, y: lm.y, floor: lm.floor } : null;
  };
  const breakoutVenue = ARCADE_VENUES.find((v) => v.id === 'breakout');
  const breakoutPos = breakoutVenue ? getArcadeVenueMapPos(breakoutVenue) : null;
  const zombieVenue = ARCADE_VENUES.find((v) => v.id === 'zombie');
  const zombiePos = zombieVenue ? getArcadeVenueMapPos(zombieVenue) : null;
  const kartVenue = ARCADE_VENUES.find((v) => v.id === 'kart');
  const kartPos = kartVenue ? getArcadeVenueMapPos(kartVenue) : null;
  const parkourVenue = ARCADE_VENUES.find((v) => v.id === 'parkour');
  const parkourPos = parkourVenue ? getArcadeVenueMapPos(parkourVenue) : null;
  const droneVenue = ARCADE_VENUES.find((v) => v.id === 'drone');
  const dronePos = droneVenue ? getArcadeVenueMapPos(droneVenue) : null;
  const quickSpots = [
    breakoutPos ? { label: '社畜突围', x: breakoutPos.x, y: breakoutPos.y, floor: 1 } : null,
    zombiePos ? { label: '丧尸园', x: zombiePos.x, y: zombiePos.y, floor: 1 } : null,
    kartPos ? { label: '卡丁车', x: kartPos.x, y: kartPos.y, floor: 1 } : null,
    dronePos ? { label: '穿越机', x: dronePos.x, y: dronePos.y, floor: 1 } : null,
    parkourPos ? { label: '街区跑酷', x: parkourPos.x, y: parkourPos.y, floor: 1 } : null,
    lmOf('观光电梯', 'lm_office_2f_desk'),
    lmOf('篮球场', 'lm_basketball_court'),
    lmOf('口袋公园', 'lm_plaza_center'),
    lmOf('影城', 'lm_mall_2f_cinema'),
    lmOf('音乐厅', 'lm_concert_tavern_bar'),
    lmOf('滨水公园', 'lm_waterfront_park'),
    lmOf('万象汇', 'lm_mixc_mall'),
    lmOf('云朵咖啡', 'lm_lane4_corner'),
    lmOf('竹韵茶社', 'lm_teahouse_mj1'),
    lmOf('农贸市场', 'lm_wet_market_hall'),
    lmOf('老火锅', 'lm_hotpot_1f_hall'),
  ].filter((s): s is { label: string; x: number; y: number; floor: number } => s !== null);

  return (
    <div className="absolute right-3 bottom-3 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden z-20 text-xs w-60">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-1.5 flex items-center justify-between text-slate-200 hover:bg-slate-800/70"
      >
        <span className="flex items-center gap-1.5 font-semibold">
          <Compass className="w-3.5 h-3.5 text-amber-300" />
          成都九宫格社区（300×300m）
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
                  : z.kind === 'school_track'
                    ? '#b84237'
                    : z.kind === 'basketball_court'
                      ? '#c26d3a'
                      : z.kind === 'fitness_square' || z.kind === 'plaza'
                        ? '#a8a29e'
                        : '#78716c';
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
            {map.buildings.map((b) => {
              const isEnterable = b.enterable !== false;
              const fill = isEnterable ? '#0284c7' : '#64748b';
              const stroke = isEnterable ? '#7dd3fc' : '#94a3b8';
              const opacity = isEnterable ? 0.9 : 0.55;
              return b.basePolygon && b.basePolygon.length >= 3 ? (
                <polygon
                  key={b.id}
                  points={b.basePolygon.map((p) => `${p.x * sx},${p.y * sy}`).join(' ')}
                  fill={fill}
                  fillOpacity={opacity}
                  stroke={stroke}
                  strokeWidth={isEnterable ? 0.9 : 0.45}
                />
              ) : (
                <rect
                  key={b.id}
                  x={(b.x - (b.width * b.scale) / 2) * sx}
                  y={(b.y - b.height * b.scale) * sy}
                  width={b.width * b.scale * sx}
                  height={b.height * b.scale * sy}
                  fill={fill}
                  fillOpacity={opacity}
                  stroke={stroke}
                  strokeWidth={isEnterable ? 0.8 : 0.45}
                />
              );
            })}
            {ARCADE_VENUES.filter((v) => v.available).map((v) => {
              const mp = getArcadeVenueMapPos(v);
              return (
                <g key={v.id}>
                  <circle
                    cx={mp.x * sx}
                    cy={mp.y * sy}
                    r={5.2}
                    fill={v.accentHex}
                    fillOpacity={0.32}
                  />
                  <circle
                    cx={mp.x * sx}
                    cy={mp.y * sy}
                    r={2.8}
                    fill={v.accentHex}
                    stroke="#fff7ed"
                    strokeWidth={0.9}
                  />
                </g>
              );
            })}
            <circle
              cx={avatar.x * sx}
              cy={avatar.y * sy}
              r={3.5}
              fill="#facc15"
              stroke="#0f172a"
              strokeWidth={1.3}
            />
          </svg>

          <div className="grid grid-cols-3 gap-1">
            {quickSpots.map((spot) => {
              const spotVenueMap: Record<string, string> = {
                社畜突围: 'breakout',
                丧尸园: 'zombie',
                卡丁车: 'kart',
                穿越机: 'drone',
                街区跑酷: 'parkour',
                篮球场: 'basketball',
                滨水公园: 'fishing',
                口袋公园: 'rhythm_plaza',
                音乐厅: 'rhythm_concert',
                影城: 'cinema',
              };
              const mappedId = spotVenueMap[spot.label];
              const arcadeVenue = mappedId
                ? ARCADE_VENUES.find((v) => v.id === mappedId && v.available)
                : undefined;
              const jumpPos = arcadeVenue ? getArcadeVenueMapPos(arcadeVenue) : { x: spot.x, y: spot.y };
              return (
                <button
                  key={spot.label}
                  type="button"
                  onClick={() => onJump(jumpPos.x, jumpPos.y, spot.floor)}
                  className={`px-1.5 py-1 rounded border text-[10px] truncate transition ${
                    arcadeVenue
                      ? 'bg-amber-950/75 hover:bg-amber-800/80 border-amber-500/60 text-amber-100 font-semibold'
                      : 'bg-slate-800 hover:bg-sky-700/80 border-slate-700 text-slate-200'
                  }`}
                >
                  {arcadeVenue ? `${arcadeVenue.icon} ${spot.label}` : spot.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
