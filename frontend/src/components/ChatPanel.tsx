import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, MessageSquare, Send, Volume1, Volume2 } from 'lucide-react';
import type { ChatMessage, ResidentActionPose } from '@aitown/shared';

export type ChatTarget =
  | { kind: 'nearby' }
  | { kind: 'resident'; id: string }
  | { kind: 'player'; id: string };

export interface ChatTargetOption {
  kind: 'resident' | 'player';
  id: string;
  name: string;
  badge?: string;
  thinking?: boolean;
  actionPose?: ResidentActionPose;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  selfAccountId: string;
  nearbyTargets: ChatTargetOption[];
  selectedTarget: ChatTarget;
  sending: boolean;
  focusSignal: number;
  unreadCount?: number;
  highlightedIds?: ReadonlySet<number>;
  onCollapsedChange?: (collapsed: boolean) => void;
  onInputFocusChange?: (focused: boolean) => void;
  onSelectTarget: (target: ChatTarget) => void;
  onSend: (content: string) => void;
}

export function ChatPanel({
  messages,
  selfAccountId,
  nearbyTargets,
  selectedTarget,
  sending,
  focusSignal,
  unreadCount = 0,
  highlightedIds,
  onCollapsedChange,
  onInputFocusChange,
  onSelectTarget,
  onSend,
}: ChatPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onCollapsedChange?.(collapsed);
  }, [collapsed, onCollapsedChange]);

  const activeTarget =
    selectedTarget.kind === 'nearby'
      ? null
      : (nearbyTargets.find(
          (t) => t.kind === selectedTarget.kind && t.id === selectedTarget.id,
        ) ?? null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, collapsed]);

  useEffect(() => {
    if (focusSignal === 0) return;
    setCollapsed(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [focusSignal]);

  // Press Enter anywhere outside inputs to focus chat input quickly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' ||
          e.target.tagName === 'TEXTAREA' ||
          e.target.tagName === 'SELECT' ||
          e.target.isContentEditable)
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
    if (sending) return;
    onSend(text);
    setDraft('');
    if (!activeTarget) {
      inputRef.current?.blur();
    }
  };

  const isThinking = Boolean(activeTarget && (sending || activeTarget.thinking));

  return (
    <div className="absolute left-3 bottom-16 w-[340px] max-w-[calc(100vw-1.5rem)] bg-slate-900/88 backdrop-blur-md border border-slate-700/80 rounded-xl shadow-xl z-20 overflow-hidden text-xs">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-slate-800">
        <div className="flex items-center gap-1.5 text-slate-200 font-semibold min-w-0">
          <MessageSquare className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="truncate">街坊摆龙门阵</span>
          {collapsed && unreadCount > 0 && (
            <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold flex items-center justify-center shrink-0">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {activeTarget ? (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px]"
              title={`小声说话，只有 ${activeTarget.name} 听得到`}
            >
              <Volume1 className="w-3 h-3" />
              <span>小声 · {activeTarget.name}</span>
              {activeTarget.badge && (
                <span className="text-[9px] text-amber-300/80">({activeTarget.badge})</span>
              )}
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]"
              title="大声说话，周围十来米同楼层的人都听得到"
            >
              <Volume2 className="w-3 h-3" />
              <span>大声 · 附近</span>
            </span>
          )}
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
          <div className="flex items-center gap-1 px-2 py-1.5 border-b border-slate-800/80 bg-slate-950/35 overflow-x-auto">
            <button
              type="button"
              onClick={() => onSelectTarget({ kind: 'nearby' })}
              className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-medium transition ${
                selectedTarget.kind === 'nearby'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="大声说话，周围十来米内的人都听得到"
            >
              附近
            </button>
            {nearbyTargets.length === 0 ? (
              <span className="text-[10px] text-slate-500 px-1 truncate">
                走近街坊可选单人小声聊
              </span>
            ) : (
              nearbyTargets.map((t) => {
                const isSelected =
                  selectedTarget.kind === t.kind && selectedTarget.id === t.id;
                return (
                  <button
                    key={`${t.kind}:${t.id}`}
                    type="button"
                    onClick={() => {
                      onSelectTarget({ kind: t.kind, id: t.id });
                      inputRef.current?.focus();
                    }}
                    className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-medium transition ${
                      isSelected
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                    title={`小声跟 ${t.name} 说话（只有对方听得到）`}
                  >
                    {t.name}
                  </button>
                );
              })
            )}
          </div>

          <div ref={listRef} className="max-h-44 overflow-y-auto px-2.5 py-2 space-y-1.5 text-[11px]">
            {messages.length === 0 ? (
              <div className="text-slate-500 text-center py-3">
                选上方对象小声私聊，或选「附近」大声打声招呼
              </div>
            ) : (
              messages.map((m) => {
                const isSelf = m.accountId === selfAccountId;
                const isWhisper = m.channel === 'whisper';
                const tagLabel = isWhisper
                  ? isSelf && m.targetName
                    ? `小声→${m.targetName}`
                    : '小声'
                  : '附近';
                const isHighlighted = Boolean(highlightedIds?.has(m.id));
                return (
                  <div
                    key={m.id}
                    className={`leading-snug break-words rounded px-1 -mx-1 ${
                      isHighlighted ? 'bg-amber-500/12 border-l-2 border-amber-400/70' : ''
                    }`}
                  >
                    <span
                      className={`inline-block px-1 py-0.2 rounded mr-1 text-[9px] ${
                        isWhisper
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {tagLabel}
                    </span>
                    <span className={isSelf ? 'text-sky-300 font-semibold' : 'text-amber-200 font-semibold'}>
                      {m.displayName}：
                    </span>
                    <span className="text-slate-100">{m.content}</span>
                  </div>
                );
              })
            )}
            {isThinking && activeTarget && (
              <div
                className={`text-[10px] animate-pulse ${
                  activeTarget.actionPose === 'phone' ? 'text-sky-300' : 'text-amber-300/90'
                }`}
              >
                {activeTarget.actionPose === 'phone'
                  ? `📱 ${activeTarget.name} 正低头掏手机查资料…`
                  : activeTarget.actionPose === 'think'
                    ? `🤔 ${activeTarget.name} 正琢磨着回忆…`
                    : `${activeTarget.name} 正在想怎么回你…`}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-1.5 p-1.5 border-t border-slate-800">
            <input
              ref={inputRef}
              maxLength={200}
              disabled={sending}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={() => onInputFocusChange?.(true)}
              onBlur={() => onInputFocusChange?.(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.currentTarget.blur();
                }
              }}
              placeholder={
                activeTarget
                  ? `小声跟 ${activeTarget.name} 说，仅对方可听 (Enter)...`
                  : '大声跟附近街坊说两句 (Enter)...'
              }
              className="flex-1 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-amber-400 outline-none text-[11px]"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="p-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950"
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
