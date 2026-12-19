import { Trophy } from 'lucide-react';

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
