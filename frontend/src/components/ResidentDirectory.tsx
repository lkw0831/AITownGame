import { Compass, Footprints, MessageCircle, Smartphone, Users, X } from 'lucide-react';
import {
  AGE_GROUP_LABELS,
  DEFAULT_RESIDENTS,
  hasResidentPhone,
  type FamiliarityLabel,
  type ResidentMoodCue,
  type ResidentSnapshot,
  type RomanceLabel,
} from '@aitown/shared';

interface ResidentListProps {
  residents: ResidentSnapshot[];
  familiarity: Record<string, FamiliarityLabel>;
  romance?: Record<string, RomanceLabel>;
  onLocate: (r: ResidentSnapshot) => void;
  onWalkTo: (r: ResidentSnapshot) => void;
  onTalk: (r: ResidentSnapshot) => void;
  onOpenDm?: (r: ResidentSnapshot) => void;
  compact?: boolean;
}

interface ResidentDirectoryProps extends ResidentListProps {
  onClose: () => void;
}

const FAMILIARITY_BADGE: Record<FamiliarityLabel, string> = {
  陌生面孔: 'bg-slate-800 text-slate-400 border-slate-700',
  点头之交: 'bg-sky-950/70 text-sky-300 border-sky-700/60',
  熟络街坊: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60',
  铁杆牌友: 'bg-amber-950/70 text-amber-300 border-amber-600/70',
  有点不对付: 'bg-rose-950/70 text-rose-300 border-rose-700/60',
};

export const ROMANCE_BADGE_STYLE: Record<RomanceLabel, { icon: string; cls: string }> = {
  有点意思: { icon: '💓', cls: 'bg-pink-950/60 text-pink-200 border-pink-700/50' },
  暧昧拉扯: { icon: '✨', cls: 'bg-fuchsia-950/70 text-fuchsia-200 border-fuchsia-600/60' },
  双向心动: { icon: '💘', cls: 'bg-rose-950/80 text-rose-200 border-rose-500/70' },
  恋爱中: { icon: '❤️', cls: 'bg-rose-600/30 text-rose-100 border-rose-400/80' },
  吃醋中: { icon: '💢', cls: 'bg-amber-950/80 text-amber-200 border-amber-500/70' },
};

const MOOD_CUE_DISPLAY: Record<NonNullable<ResidentMoodCue>, string> = {
  injured: '🩹 身体不适',
  angry: '😤 正上火',
  annoyed: '😒 有点烦躁',
  upset: '😔 心里委屈',
  exhausted: '😮‍💨 累得够呛',
  happy: '😄 心情不错',
};

const PHONE_CAPABLE_SET = new Set(
  DEFAULT_RESIDENTS.filter((p) => hasResidentPhone(p)).map((p) => p.id),
);

export function isResidentEventActive(r: ResidentSnapshot): boolean {
  return Boolean(r.moodCue);
}

function formatObservableMoodCue(r: ResidentSnapshot): string | null {
  return r.moodCue ? MOOD_CUE_DISPLAY[r.moodCue] : null;
}

/**
 * Shared AI Resident list used by both the top-bar "找街坊" drawer and the Town Phone "街坊通" app.
 * Auto-pins residents currently experiencing a Life Event / Mini-Arc with a subtle warm highlight.
 * Strictly AI residents only — zero raw numbers, zero inner privateNote.
 */
export function ResidentListContent({
  residents,
  familiarity,
  romance,
  onLocate,
  onWalkTo,
  onTalk,
  onOpenDm,
  compact = false,
}: ResidentListProps) {
  const sorted = [...residents].sort((a, b) => {
    const aHot = isResidentEventActive(a) ? 1 : 0;
    const bHot = isResidentEventActive(b) ? 1 : 0;
    return bHot - aHot;
  });

  return (
    <div className={`flex-1 overflow-y-auto ${compact ? 'p-2 space-y-1.5' : 'p-2 space-y-2'}`}>
      {sorted.map((r) => {
        const fam = familiarity[r.residentId] ?? '陌生面孔';
        const rom = romance?.[r.residentId];
        const romStyle = rom ? ROMANCE_BADGE_STYLE[rom] : null;
        const hot = isResidentEventActive(r);
        const cueText = formatObservableMoodCue(r);
        const canMessage = PHONE_CAPABLE_SET.has(r.residentId);

        return (
          <div
            key={r.residentId}
            className={`p-2.5 rounded-lg border space-y-1.5 transition ${
              hot
                ? 'bg-amber-950/35 border-amber-500/70 shadow-[0_0_12px_rgba(245,158,11,0.16)]'
                : 'bg-slate-800/75 border-slate-700/70'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="relative flex items-center justify-center shrink-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/30"
                    style={{
                      backgroundColor: `#${r.appearance.topHex.toString(16).padStart(6, '0')}`,
                    }}
                  />
                  {hot && (
                    <span className="absolute -inset-0.5 rounded-full border border-amber-400 animate-ping opacity-60" />
                  )}
                </span>
                <span className="font-bold text-amber-100 truncate">{r.nickname}</span>
                <span className="text-[10px] text-slate-400 shrink-0">
                  ({r.name} · {AGE_GROUP_LABELS[r.ageGroup]})
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {rom && romStyle && (
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] ${romStyle.cls}`}>
                    {romStyle.icon} {rom}
                  </span>
                )}
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] ${FAMILIARITY_BADGE[fam]}`}
                >
                  {fam}
                </span>
              </div>
            </div>

            {cueText && (
              <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-medium">
                <span>有动静 · {cueText}</span>
              </div>
            )}

            <div className="text-[11px] text-slate-400 truncate">{r.occupation}</div>
            <div className="text-[11px] text-emerald-300/90 truncate">
              {r.floor}F · {r.areaName} · {r.activityLabel}
            </div>

            <div className="flex items-center gap-1 pt-0.5">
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
                title="走近当面搭话"
              >
                <MessageCircle className="w-3 h-3" />
              </button>
              {onOpenDm && (
                <button
                  type="button"
                  disabled={!canMessage}
                  onClick={() => onOpenDm(r)}
                  className={`px-2 py-1 rounded text-[11px] font-semibold transition ${
                    canMessage
                      ? 'bg-emerald-600/85 hover:bg-emerald-500 text-white'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  }`}
                  title={canMessage ? `给${r.nickname}发微聊` : `${r.nickname}没有手机`}
                >
                  <Smartphone className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Public-only AI Resident directory ("找街坊" — strictly AI residents, NEVER real players).
 * Shows ONLY real-world observable details & qualitative familiarity — zero raw numbers or inner OS.
 */
export function ResidentDirectory({
  residents,
  familiarity,
  romance,
  onClose,
  onLocate,
  onWalkTo,
  onTalk,
  onOpenDm,
}: ResidentDirectoryProps) {
  const activeCount = residents.filter(isResidentEventActive).length;

  return (
    <aside className="absolute right-3 top-16 bottom-48 w-72 bg-slate-900/92 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-2xl z-30 flex flex-col overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800">
        <div className="flex items-center gap-1.5 font-bold text-amber-200">
          <Users className="w-3.5 h-3.5" />
          <span>玉林社区街坊名录（{residents.length}）</span>
          {activeCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-amber-500/25 border border-amber-400/50 text-amber-200 text-[10px]">
              {activeCount}有戏
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <ResidentListContent
        residents={residents}
        familiarity={familiarity}
        romance={romance}
        onLocate={onLocate}
        onWalkTo={onWalkTo}
        onTalk={onTalk}
        onOpenDm={onOpenDm}
      />
    </aside>
  );
}
