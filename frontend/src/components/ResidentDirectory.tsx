import { Compass, Footprints, MessageCircle, Users, X } from 'lucide-react';
import {
  AGE_GROUP_LABELS,
  type FamiliarityLabel,
  type ResidentSnapshot,
} from '@aitown/shared';

interface ResidentDirectoryProps {
  residents: ResidentSnapshot[];
  familiarity: Record<string, FamiliarityLabel>;
  onClose: () => void;
  onLocate: (r: ResidentSnapshot) => void;
  onWalkTo: (r: ResidentSnapshot) => void;
  onTalk: (r: ResidentSnapshot) => void;
}

const FAMILIARITY_BADGE: Record<FamiliarityLabel, string> = {
  陌生面孔: 'bg-slate-800 text-slate-400 border-slate-700',
  点头之交: 'bg-sky-950/70 text-sky-300 border-sky-700/60',
  熟络街坊: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60',
  铁杆牌友: 'bg-amber-950/70 text-amber-300 border-amber-600/70',
  有点不对付: 'bg-rose-950/70 text-rose-300 border-rose-700/60',
};

/**
 * Public-only AI Resident directory ("找街坊" — strictly AI residents, NEVER real players).
 * Shows ONLY real-world observable details & qualitative familiarity — zero raw numbers or inner OS.
 */
export function ResidentDirectory({
  residents,
  familiarity,
  onClose,
  onLocate,
  onWalkTo,
  onTalk,
}: ResidentDirectoryProps) {
  return (
    <aside className="absolute right-3 top-16 bottom-48 w-72 bg-slate-900/92 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-2xl z-30 flex flex-col overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800">
        <div className="flex items-center gap-1.5 font-bold text-amber-200">
          <Users className="w-3.5 h-3.5" />
          <span>幸福巷街坊名录（{residents.length}）</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {residents.map((r) => {
          const fam = familiarity[r.residentId] ?? '陌生面孔';
          return (
            <div
              key={r.residentId}
              className="p-2.5 rounded-lg bg-slate-800/75 border border-slate-700/70 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/30"
                    style={{ backgroundColor: `#${r.appearance.topHex.toString(16).padStart(6, '0')}` }}
                  />
                  <span className="font-bold text-amber-100 truncate">{r.nickname}</span>
                  <span className="text-[10px] text-slate-400 shrink-0">
                    ({r.name} · {AGE_GROUP_LABELS[r.ageGroup]})
                  </span>
                </div>
                <span className={`px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${FAMILIARITY_BADGE[fam]}`}>
                  {fam}
                </span>
              </div>

              <div className="text-[11px] text-slate-400 truncate">{r.occupation}</div>
              <div className="text-[11px] text-emerald-300/90 truncate">
                {r.floor}F · {r.areaName} · {r.activityLabel}
              </div>

              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => onLocate(r)}
                  className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-slate-700/80 hover:bg-slate-600 text-slate-100 text-[11px]"
                >
                  <Compass className="w-3 h-3" />
                  <span>看一眼</span>
                </button>
                <button
                  type="button"
                  onClick={() => onWalkTo(r)}
                  className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-sky-700/80 hover:bg-sky-600 text-white text-[11px]"
                >
                  <Footprints className="w-3 h-3" />
                  <span>去找 TA</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTalk(r)}
                  className="px-2 py-1 rounded bg-amber-600/85 hover:bg-amber-500 text-slate-950 font-semibold text-[11px]"
                  title="走近搭话"
                >
                  <MessageCircle className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
