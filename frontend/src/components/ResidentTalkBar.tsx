import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, X } from 'lucide-react';
import type { FamiliarityLabel, ResidentSnapshot } from '@aitown/shared';

interface ResidentTalkBarProps {
  resident: ResidentSnapshot;
  familiarity: FamiliarityLabel;
  lastSpokenLine: string | null;
  sending: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
}

/**
 * Pure spoken-word conversation bar with a Chengdu resident (strictly ZERO inner OS or raw stats).
 */
export function ResidentTalkBar({
  resident,
  familiarity,
  lastSpokenLine,
  sending,
  onSend,
  onClose,
}: ResidentTalkBarProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [resident.residentId]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || sending) return;
    onSend(clean);
    setText('');
  };

  return (
    <div className="absolute bottom-24 left-1/2 -translate-x-1/2 w-[min(460px,calc(100vw-2rem))] bg-slate-900/94 backdrop-blur-md border border-amber-500/60 rounded-2xl shadow-2xl p-3 z-30 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-bold text-amber-200 truncate">
            和 {resident.nickname}（{resident.name}）摆龙门阵
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px]">
            {familiarity}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-2.5 py-2 rounded-xl bg-slate-800/80 border border-slate-700/70 text-slate-100 leading-relaxed min-h-9">
        {sending || resident.thinking ? (
          <span className="text-amber-300 animate-pulse">{resident.nickname} 正在想怎么回你…</span>
        ) : lastSpokenLine ? (
          <span>“{lastSpokenLine}”</span>
        ) : (
          <span className="text-slate-400">
            {resident.nickname} 正在{resident.activityLabel}，开口打个招呼吧。
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          maxLength={200}
          disabled={sending}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
          }}
          placeholder={`跟 ${resident.nickname} 说点啥子...`}
          className="flex-1 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 font-semibold flex items-center gap-1"
        >
          <Send className="w-3.5 h-3.5" />
          <span>说</span>
        </button>
      </form>
    </div>
  );
}
