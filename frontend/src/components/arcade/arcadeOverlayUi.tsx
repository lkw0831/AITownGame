import { Trophy } from 'lucide-react';
import type { ArcadeTimeMode } from '../../diorama/dioramaPalette';

/** Canonical time-of-day selector options shared by all arcade games (matches community bar). */
export const ARCADE_TIME_OPTIONS: ReadonlyArray<{ id: ArcadeTimeMode; label: string }> = [
  { id: 'community', label: '跟随社区' },
  { id: 'dawn', label: '清晨' },
  { id: 'day', label: '午后' },
  { id: 'dusk', label: '黄昏' },
  { id: 'night', label: '夜晚' },
];

export function ArcadeTimeSelector({
  value,
  onChange,
  className = '',
}: {
  value: ArcadeTimeMode;
  onChange: (mode: ArcadeTimeMode) => void;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-full bg-slate-900/90 border border-slate-700/80 px-1.5 py-0.5 text-[11px] shrink-0 ${className}`}
    >
      <span className="text-slate-400 px-1 select-none whitespace-nowrap">时段</span>
      {ARCADE_TIME_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={`px-2 py-0.5 rounded-full whitespace-nowrap transition ${
            value === opt.id
              ? 'bg-amber-400 text-slate-950 font-semibold'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** Shared HUD bits for the full-screen 3D arcade overlays (drone, parkour). */

export function ArcadeTopScoreStrip({
  leader,
  valueText,
}: {
  leader: { displayName: string; score: number } | undefined;
  valueText?: string;
}) {
  if (!leader) return null;
  return (
    <div className="flex items-center gap-1.5 text-[11px] text-amber-200/90">
      <Trophy className="w-3.5 h-3.5 text-amber-400" />
      <span>
        榜首：{leader.displayName} ·{' '}
        <b className="tabular-nums">{valueText ?? `${leader.score.toLocaleString()} 分`}</b>
      </span>
    </div>
  );
}

export function SettlementCashBadge({ earnedCash }: { earnedCash: number | undefined }) {
  if (!earnedCash || earnedCash <= 0) return null;
  return (
    <div className="px-3 py-1.5 rounded-2xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-black">
      +¥{earnedCash} 零花钱
    </div>
  );
}
