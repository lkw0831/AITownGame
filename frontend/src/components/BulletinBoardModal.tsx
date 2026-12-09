import { MapPin, Megaphone, ShieldAlert, Sparkles, X } from 'lucide-react';
import type { StreetFeedCategory, StreetFeedItem } from '@aitown/shared';

interface BulletinBoardModalProps {
  items: StreetFeedItem[];
  onClose: () => void;
  onGoToLandmark: (landmarkId: string) => void;
}

const CATEGORY_META: Record<
  StreetFeedCategory,
  { label: string; badgeClass: string; icon: 'arc' | 'event' | 'resolved' | 'police' }
> = {
  mini_arc: {
    label: '社区小剧场',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
    icon: 'arc',
  },
  life_event: {
    label: '街面新鲜事',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
    icon: 'event',
  },
  resolved: {
    label: '街坊好消息',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    icon: 'resolved',
  },
  police_tip: {
    label: '派出所提醒',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
    icon: 'police',
  },
};

/**
 * Physical Community Bulletin Board modal (triggered by pressing E near prop_bulletin_board).
 * Retro Chengdu blue-and-white neighborhood notice board backed by the exact same 0-Token StreetFeed.
 */
export function BulletinBoardModal({
  items,
  onClose,
  onGoToLandmark,
}: BulletinBoardModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border-4 border-sky-800 bg-[#f5f7fa] text-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Retro Blue Community Header */}
        <div className="bg-gradient-to-r from-sky-800 via-sky-700 to-blue-800 px-5 py-3.5 text-white flex items-center justify-between border-b-2 border-amber-400">
          <div>
            <div className="flex items-center gap-2 font-black tracking-wider text-base">
              <Megaphone className="w-4 h-4 text-amber-300" />
              <span>成都·玉林社区 · 社区今日通报栏</span>
            </div>
            <p className="text-[11px] text-sky-100/90 mt-0.5">
              玉林街道社区 · 玉林派出所联合公示（只记街面公开动静）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
            aria-label="关闭通报栏"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px]">
          {items.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-slate-500 text-xs">
              今日街面风平浪静，暂无新公示。去茶馆坐会儿再来看看吧！
            </div>
          ) : (
            items.map((item) => {
              const meta = CATEGORY_META[item.category];
              return (
                <article
                  key={item.id}
                  className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold ${meta.badgeClass}`}
                      >
                        {meta.icon === 'police' && <ShieldAlert className="w-3 h-3" />}
                        {meta.icon === 'resolved' && <Sparkles className="w-3 h-3" />}
                        {meta.label}
                      </span>
                      <span className="font-bold text-slate-700">{item.authorName}</span>
                    </div>
                    <span className="text-slate-400 font-mono text-[10px]">{item.clockText}</span>
                  </div>

                  <p className="text-[13px] leading-relaxed text-slate-800">{item.content}</p>

                  {item.landmarkId && (
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                      <span className="text-[11px] text-slate-500 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-sky-600" />
                        <span>{item.landmarkName ?? '街区现场'}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onGoToLandmark(item.landmarkId!);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-[11px] font-semibold transition"
                      >
                        去瞅瞅
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
