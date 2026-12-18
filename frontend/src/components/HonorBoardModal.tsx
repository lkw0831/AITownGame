import { useEffect, useState } from 'react';
import {
  HONOR_BOARD_SLOTS,
  getArcadeVenue,
  type ArcadeVenueId,
  type HonorChampionSlot,
  type HonorPersonalBestEntry,
  type HonorSlotId,
} from '@aitown/shared';
import { fetchHonorBoard } from '../api.js';

interface HonorBoardModalProps {
  token: string | null;
  selfAccountId: string | null;
  initialSlots: HonorChampionSlot[];
  onClose: () => void;
  onGoToVenue: (venueId: ArcadeVenueId) => void;
  onFlyToBillboard: () => void;
}

const MEDALS = ['🥇', '🥈', '🥉'] as const;

export function HonorBoardModal({
  token,
  selfAccountId,
  initialSlots,
  onClose,
  onGoToVenue,
  onFlyToBillboard,
}: HonorBoardModalProps) {
  const [slots, setSlots] = useState<HonorChampionSlot[]>(initialSlots);
  const [personalBests, setPersonalBests] = useState<Partial<Record<HonorSlotId, HonorPersonalBestEntry>>>({});
  const [loading, setLoading] = useState(Boolean(token));

  useEffect(() => {
    setSlots(initialSlots);
  }, [initialSlots]);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setLoading(true);
    fetchHonorBoard(token)
      .then((res) => {
        if (!alive) return;
        setSlots(res.slots);
        setPersonalBests(res.personalBests ?? {});
      })
      .catch(() => {
        // Keep live socket snapshot on transient network hiccup
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const slotMap = new Map(slots.map((s) => [s.slotId, s]));
  const selfCrownCount = slots.filter(
    (s) => s.champion && selfAccountId && s.champion.accountId === selfAccountId,
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[86vh] flex flex-col rounded-2xl bg-slate-900/95 border border-amber-500/40 shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-amber-950/85 via-slate-900 to-amber-950/70 border-b border-amber-500/30">
          <div>
            <h2 className="text-base font-extrabold tracking-wide text-amber-300 flex items-center gap-2">
              <span>🏆</span>
              <span>成都·玉林社区 荣耀总榜</span>
              {selfCrownCount > 0 && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-400/40">
                  你正霸榜 {selfCrownCount} 项
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              刷新任意核心榜首并退回社区沙盘，即刻触发万象汇巨幕喜报、B5 广场礼花与高空横幅无人机巡游
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onFlyToBillboard();
              }}
              className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-xs font-semibold transition"
            >
              👀 飞镜看巨幕
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-sm font-bold transition"
              aria-label="关闭荣誉总榜"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-3">
          {HONOR_BOARD_SLOTS.map((spec) => {
            const standing = slotMap.get(spec.id);
            const top3 = standing?.top3 ?? [];
            const myBest = personalBests[spec.id];
            const venue = getArcadeVenue(spec.venueId);
            return (
              <div
                key={spec.id}
                className="rounded-xl bg-slate-950/75 border border-slate-800 hover:border-amber-500/40 p-3.5 transition flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-slate-100">
                      <span>{spec.icon}</span>
                      <span>{spec.title}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{spec.venueName}</div>
                  </div>
                  {venue && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onGoToVenue(spec.venueId);
                      }}
                      className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-amber-600/80 border border-slate-700 hover:border-amber-400/60 text-[11px] font-semibold text-slate-200 hover:text-white transition"
                    >
                      前往挑战 →
                    </button>
                  )}
                </div>

                {top3.length > 0 ? (
                  <div className="space-y-1">
                    {top3.map((entry, idx) => {
                      const isSelf = Boolean(selfAccountId && entry.accountId === selfAccountId);
                      return (
                        <div
                          key={`${entry.accountId}_${idx}`}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs ${
                            idx === 0
                              ? 'bg-amber-500/15 border border-amber-400/30 text-amber-100'
                              : 'bg-slate-900/70 text-slate-300'
                          }`}
                        >
                          <span className="truncate flex items-center gap-1.5 font-semibold">
                            <span>{MEDALS[idx] ?? `#${idx + 1}`}</span>
                            <span className="truncate">{entry.displayName}</span>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-sky-500/25 text-sky-300">
                                我
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 font-bold text-amber-300 ml-2">
                            {entry.metricLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-3 text-center rounded-lg bg-slate-900/50 border border-dashed border-slate-700/80 text-xs text-sky-300/90">
                    ✨ 虚位以待 · 快来首登社区榜首！
                  </div>
                )}

                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800/80">
                  <span>我的最佳成绩</span>
                  <span className="font-semibold text-slate-200">
                    {loading && !myBest ? '读取中…' : myBest ? myBest.metricLabel : '暂无记录'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
