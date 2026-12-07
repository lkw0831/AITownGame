import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, MessageSquare, Send } from 'lucide-react';
import type { ChatChannel, ChatMessage } from '@aitown/shared';

interface ChatPanelProps {
  messages: ChatMessage[];
  selfAccountId: string;
  onSend: (channel: ChatChannel, content: string) => void;
}

export function ChatPanel({ messages, selfAccountId, onSend }: ChatPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [channel, setChannel] = useState<ChatChannel>('nearby');
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, collapsed]);

  // Press Enter anywhere outside inputs to focus chat input quickly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setCollapsed(false);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) {
      inputRef.current?.blur();
      return;
    }
    onSend(channel, text);
    setDraft('');
    inputRef.current?.blur();
  };

  return (
    <div className="absolute left-3 bottom-16 w-80 bg-slate-900/86 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-xl z-20 overflow-hidden text-xs">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-slate-800">
        <div className="flex items-center gap-1.5 text-slate-200 font-semibold">
          <MessageSquare className="w-3.5 h-3.5 text-amber-300" />
          <span>街坊摆龙门阵</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setChannel('nearby')}
            className={`px-1.5 py-0.5 rounded text-[10px] ${
              channel === 'nearby' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'
            }`}
            title="附近约 12 米同楼层可见"
          >
            附近
          </button>
          <button
            type="button"
            onClick={() => setChannel('all')}
            className={`px-1.5 py-0.5 rounded text-[10px] ${
              channel === 'all' ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-400'
            }`}
            title="全街所有在线街坊可见"
          >
            全街
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-0.5 rounded text-slate-400 hover:text-white"
            title={collapsed ? '展开聊天' : '收起聊天'}
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          <div ref={listRef} className="max-h-40 overflow-y-auto px-2.5 py-2 space-y-1.5 text-[11px]">
            {messages.length === 0 ? (
              <div className="text-slate-500 text-center py-3">按 Enter 键和街坊打声招呼吧</div>
            ) : (
              messages.map((m) => {
                const isSelf = m.accountId === selfAccountId;
                return (
                  <div key={m.id} className="leading-snug break-words">
                    <span
                      className={`inline-block px-1 py-0.2 rounded mr-1 text-[9px] ${
                        m.channel === 'all'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {m.channel === 'all' ? '全街' : '附近'}
                    </span>
                    <span className={isSelf ? 'text-sky-300 font-semibold' : 'text-amber-200 font-semibold'}>
                      {m.displayName}：
                    </span>
                    <span className="text-slate-100">{m.content}</span>
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-1.5 p-1.5 border-t border-slate-800">
            <input
              ref={inputRef}
              maxLength={200}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.currentTarget.blur();
                }
              }}
              placeholder={channel === 'nearby' ? '跟附近街坊说两句 (Enter)...' : '全街喊一嗓子 (Enter)...'}
              className="flex-1 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none text-[11px]"
            />
            <button
              type="submit"
              className="p-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950"
              title="发送"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </>
      )}
    </div>
  );
}
