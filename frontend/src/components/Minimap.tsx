import { useState } from 'react';
import { ChevronDown, ChevronUp, Compass } from 'lucide-react';
import type { TownMap } from '@aitown/shared';
import type { AvatarState } from '../engine/TownStage.js';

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

  const byId = new Map(map.buildings.map((b) => [b.id, b]));
  const lmById = new Map(map.landmarks.map((l) => [l.id, l]));
  const spotOf = (label: string, id: string) => {
    const b = byId.get(id);
    return b ? { label, x: b.x, y: b.y + 42, floor: 1 } : null;
  };
  const lmOf = (label: string, id: string) => {
    const lm = lmById.get(id);
    return lm ? { label, x: lm.x, y: lm.y, floor: lm.floor } : null;
  };
  const isGlb = map.meta.sceneMode === 'glb';
  const isDiorama = map.meta.sceneMode === 'diorama';
  const quickSpots = (
    isDiorama
      ? [
          lmOf('口袋公园', 'lm_plaza_center'),
          lmOf('篮球场', 'lm_basketball_court'),
          lmOf('云朵咖啡', 'lm_lane4_corner'),
          lmOf('万象汇', 'lm_mixc_mall'),
          lmOf('IMAX影城', 'lm_mall_2f_cinema'),
          lmOf('音乐厅', 'lm_yulin_tavern_bar'),
          lmOf('竹韵茶社', 'lm_teahouse_mj1'),
          lmOf('农贸市场', 'lm_yulin_market_hall'),
          lmOf('玉林火锅', 'lm_hotpot_1f_hall'),
          lmOf('滨水公园', 'lm_waterfront_park'),
          lmOf('南巷洋房', 'lm_apt3_1f_home'),
          lmOf('梧桐公寓', 'lm_highrise_1f_lobby'),
        ]
      : isGlb
      ? [
          lmOf('中心广场', 'lm_plaza_center'),
          lmOf('鹤鸣茶社', 'lm_teahouse_mj1'),
          lmOf('悦来茶馆', 'lm_teahouse_mj2'),
          lmOf('玉林老火锅', 'lm_hotpot_1f_hall'),
          lmOf('锦城影院', 'lm_mall_2f_cinema'),
          lmOf('锦里汇', 'lm_yulin_market_hall'),
          lmOf('惠民超市', 'lm_mall_1f_supermarket'),
          lmOf('生活广场', 'lm_police_mediation'),
          lmOf('芙蓉药房', 'lm_hospital_clinic'),
          lmOf('蓉城银行', 'lm_bank_counter'),
          lmOf('写字楼', 'lm_office_2f_desk'),
          lmOf('美食串串', 'lm_lane4_corner'),
        ]
      : [
          lmOf('七巷广场', 'lm_plaza_center'),
          spotOf('关爱苑', 'bldg_apt_old_3'),
          spotOf('桂花园', 'bldg_apt_guihua'),
          spotOf('温馨苑', 'bldg_apt_wenxin'),
          spotOf('电梯公寓', 'bldg_apt_highrise'),
          spotOf('综合市场', 'bldg_yulin_market'),
          spotOf('生活广场', 'bldg_mall_complex'),
          spotOf('玉林火锅', 'bldg_hotpot'),
          spotOf('小酒馆', 'bldg_yulin_tavern'),
          spotOf('文创办公', 'bldg_office_tower'),
          lmOf('玉林四巷', 'lm_lane4_corner'),
          spotOf('玉林小学', 'scenery_yulin_school_1') ?? lmOf('玉林小学', 'lm_school_gate'),
        ]
  ).filter((s): s is { label: string; x: number; y: number; floor: number } => s !== null);

  return (
    <div className="absolute right-3 bottom-3 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden z-20 text-xs w-60">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-3 py-1.5 flex items-center justify-between text-slate-200 hover:bg-slate-800/70"
      >
        <span className="flex items-center gap-1.5 font-semibold">
          <Compass className="w-3.5 h-3.5 text-amber-300" />
          {isDiorama
            ? '成都九宫格社区（300×300m）'
            : isGlb
              ? '成都社区小地图（3D 实景）'
              : '玉林街区小地图（365×360m）'}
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
