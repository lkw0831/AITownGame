import { AtSign, MessageCircle, MessageSquare, X } from 'lucide-react';

export type SystemNoticeTone = 'info' | 'online' | 'offline' | 'follow';

export interface SystemNoticeItem {
  id: number;
  text: string;
  tone: SystemNoticeTone;
}

export type NonIntrusiveAlertKind = 'phone_dm' | 'phone_mention' | 'street';

export interface NonIntrusiveAlertItem {
  id: number;
  mergeKey: string;
  kind: NonIntrusiveAlertKind;
  senderName: string;
  sourceLabel: string;
  preview: string;
  count: number;
  threadId?: string;
  senderId?: string;
  senderIsResident?: boolean;
}

let sharedAlertAudioCtx: AudioContext | null = null;

/** Play a soft, brief two-note chime via Web Audio without blocking or startling gameplay. */
export function playSoftAlertChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAlertAudioCtx) {
      sharedAlertAudioCtx = new AudioCtx();
    }
    const ctx = sharedAlertAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes: Array<[number, number, number]> = [
      [587.33, 0, 0.09],
      [880.0, 0.085, 0.14],
    ];
    for (const [freq, offset, dur] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.055, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.01);
    }
  } catch {
    // Ignore autoplay/device failures silently
  }
}

interface NotificationLayerProps {
  systemNotices: SystemNoticeItem[];
  alerts: NonIntrusiveAlertItem[];
  /** True during arcade gameplay or pointer lock: cards become translucent and strictly click-through. */
  passive: boolean;
  onAlertClick: (item: NonIntrusiveAlertItem) => void;
  onDismissAlert: (mergeKey: string) => void;
}

const TONE_STYLE: Record<SystemNoticeTone, { border: string; dot: string; text: string }> = {
  info: {
    border: 'border-sky-500/65',
    dot: 'bg-sky-400',
    text: 'text-sky-100',
  },
  online: {
    border: 'border-emerald-400/70',
    dot: 'bg-emerald-400',
    text: 'text-emerald-100',
  },
  offline: {
    border: 'border-slate-500/70',
    dot: 'bg-slate-400',
    text: 'text-slate-200',
  },
  follow: {
    border: 'border-amber-400/75',
    dot: 'bg-amber-400',
    text: 'text-amber-100',
  },
};

export function NotificationLayer({
  systemNotices,
  alerts,
  passive,
  onAlertClick,
  onDismissAlert,
}: NotificationLayerProps) {
  return (
    <>
      {/* Top-center stacked system message stream (above all arcade modals, never steals input) */}
      {systemNotices.length > 0 && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-[60] pointer-events-none flex flex-col items-center gap-1.5 max-w-[92vw]">
          {systemNotices.map((item) => {
            const style = TONE_STYLE[item.tone];
            return (
              <div
                key={item.id}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-900/92 backdrop-blur-md border ${style.border} ${style.text} text-xs shadow-2xl max-w-[min(90vw,460px)]`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
                <span className="truncate">{item.text}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Top-right non-intrusive reminder cards (interactive when roaming; translucent click-through in game) */}
      {alerts.length > 0 && (
        <div className="fixed top-14 right-3 z-[60] pointer-events-none flex flex-col items-end gap-2 w-[min(86vw,300px)]">
          {alerts.map((item) => {
            const isStreet = item.kind === 'street';
            const isMention = item.kind === 'phone_mention';
            const accent = isStreet
              ? 'border-amber-400/60 text-amber-200'
              : isMention
                ? 'border-sky-400/65 text-sky-200'
                : 'border-emerald-400/65 text-emerald-200';
            const Icon = isStreet ? MessageSquare : isMention ? AtSign : MessageCircle;

            return (
              <div
                key={item.mergeKey}
                onClick={passive ? undefined : () => onAlertClick(item)}
                role={passive ? undefined : 'button'}
                className={`w-full rounded-xl border px-3 py-2 backdrop-blur-md transition ${accent} ${
                  passive
                    ? 'pointer-events-none bg-slate-900/72 shadow-lg opacity-85'
                    : 'pointer-events-auto cursor-pointer bg-slate-900/92 hover:bg-slate-800/95 shadow-2xl'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 text-[11px] font-semibold">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate text-slate-100">{item.senderName}</span>
                    <span className="text-[10px] opacity-80 shrink-0">· {item.sourceLabel}</span>
                    {item.count > 1 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-white/15 text-[10px] font-bold text-white shrink-0">
                        +{item.count}
                      </span>
                    )}
                  </div>
                  {!passive && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDismissAlert(item.mergeKey);
                      }}
                      className="p-0.5 rounded text-slate-400 hover:text-white shrink-0"
                      aria-label="关闭提醒"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="text-xs text-slate-200/95 truncate mt-0.5">{item.preview}</div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
