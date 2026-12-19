import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  BatteryCharging,
  Bike,
  BookOpen,
  Check,
  ChevronLeft,
  LogOut,
  MapPin,
  MessageSquare,
  Plus,
  Send,
  Signal,
  Settings,
  Smartphone,
  Square,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  DEFAULT_RESIDENTS,
  MAX_CUSTOM_GROUPS_PER_ACCOUNT,
  OUTFIT_COLORS,
  PUBLIC_GROUP_ID,
  formatTownClock,
  hasResidentPhone,
  type DeliveryOrder,
  type DeliveryRecipientKind,
  type FamiliarityLabel,
  type PhoneMessage,
  type PhonePlayerContact,
  type PhoneThread,
  type PhoneTypingEvent,
  type ResidentSnapshot,
  type RomanceLabel,
  type TownClockState,
} from '@aitown/shared';
import {
  ROMANCE_BADGE_STYLE,
  ResidentListContent,
  isResidentEventActive,
} from './ResidentDirectory.js';
import { AUTH_TOKEN_KEY, NOTES_LAST_READ_KEY, fetchNotesUnreadCount } from '../api.js';
import { TownDeliveryApp } from './TownDeliveryApp.js';

export type PhoneAppId = 'wechat' | 'directory' | 'delivery';

interface PhoneAppMeta {
  id: PhoneAppId;
  name: string;
  subtitle: string;
  gradient: string;
}

/**
 * Extensible Mini-OS App Registry: future Town Phone apps (朋友圈、外卖、银行、菜价等)
 * plug straight into this registry without touching the phone shell.
 */
const PHONE_APP_REGISTRY: PhoneAppMeta[] = [
  {
    id: 'wechat',
    name: '微聊',
    subtitle: '街坊群 · 单聊',
    gradient: 'from-emerald-500 to-green-600',
  },
  {
    id: 'directory',
    name: '街坊通',
    subtitle: '全街动态定位',
    gradient: 'from-amber-500 to-orange-600',
  },
  {
    id: 'delivery',
    name: '淘金闪购',
    subtitle: '阿飞全街闪送',
    gradient: 'from-yellow-400 to-amber-500',
  },
];

interface TownPhoneProps {
  open: boolean;
  clock: TownClockState | null;
  selfAccountId: string;
  residents: ResidentSnapshot[];
  familiarity: Record<string, FamiliarityLabel>;
  romance?: Record<string, RomanceLabel>;
  threads: PhoneThread[];
  activeApp: PhoneAppId | 'home';
  activeThreadId: string | null;
  messagesByThread: Record<string, PhoneMessage[]>;
  unreadByThread: Record<string, number>;
  typingByThread: Record<string, PhoneTypingEvent[]>;
  onClose: () => void;
  onSelectApp: (app: PhoneAppId | 'home') => void;
  onSelectThread: (threadId: string | null) => void;
  onSendMessage: (threadId: string, content: string) => void;
  onOpenDm: (residentId: string) => void;
  onOpenPlayerDm: (playerAccountId: string) => void;
  onToggleFollow: (playerAccountId: string, follow: boolean) => Promise<void>;
  contacts: PhonePlayerContact[];
  onCreateGroup: (
    title: string,
    memberIds: string[],
    playerMemberIds: string[],
  ) => Promise<void>;
  onUpdateGroup: (
    threadId: string,
    patch: { title?: string; memberIds?: string[]; playerMemberIds?: string[] },
  ) => Promise<void>;
  onDeleteGroup: (threadId: string) => Promise<void>;
  onLeaveGroup: (threadId: string) => Promise<void>;
  onGoToLandmark: (landmarkId: string) => void;
  onLocateResident: (r: ResidentSnapshot) => void;
  onWalkToResident: (r: ResidentSnapshot) => void;
  onTalkResident: (r: ResidentSnapshot) => void;
  deliveryOrders: DeliveryOrder[];
  deliveryUnreadCount: number;
  onPlaceDeliveryOrder: (payload: {
    itemId: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    note?: string;
  }) => Promise<void>;
  onAcknowledgeDeliveries: () => void;
}

const RESIDENT_COLOR_MAP = new Map(
  DEFAULT_RESIDENTS.map((r) => [
    r.id,
    `#${r.appearance.topHex.toString(16).padStart(6, '0')}`,
  ]),
);

const RESIDENT_NAME_MAP = new Map(DEFAULT_RESIDENTS.map((r) => [r.id, r.nickname]));

const OUTFIT_HEX_MAP = new Map<string, string>(OUTFIT_COLORS.map((c) => [c.id, c.hex]));

/** Render text with inline clickable http(s) URLs only — no webpage preview card rendered. */
function renderPlainTextWithUrls(text: string): ReactNode {
  const parts = text.split(/(https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/gi);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const cleaned = part.replace(/[.,;:!?)'"\]]+$/g, '');
      const trailing = part.slice(cleaned.length);
      return (
        <span key={idx}>
          <a
            href={cleaned}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-sky-300/80 text-sky-200 hover:text-white break-all"
          >
            {cleaned}
          </a>
          {trailing}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function formatClockShort(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function TownPhone(props: TownPhoneProps) {
  const [wechatTab, setWechatTab] = useState<'chats' | 'contacts'>('chats');
  const [groupFormMode, setGroupFormMode] = useState<'none' | 'create' | 'edit'>('none');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftMembers, setDraftMembers] = useState<string[]>([]);
  const [draftPlayerIds, setDraftPlayerIds] = useState<string[]>([]);
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [recentApps, setRecentApps] = useState<PhoneAppId[]>([]);
  const [showRecents, setShowRecents] = useState(false);
  const [notesUnread, setNotesUnread] = useState(0);
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!props.open) return;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    const since = Number(localStorage.getItem(NOTES_LAST_READ_KEY) ?? 0);
    void fetchNotesUnreadCount(token, Number.isFinite(since) ? since : 0).then(setNotesUnread);
  }, [props.open]);

  const activeThread = useMemo(
    () => props.threads.find((t) => t.id === props.activeThreadId) ?? null,
    [props.threads, props.activeThreadId],
  );
  const activeMessages = activeThread ? (props.messagesByThread[activeThread.id] ?? []) : [];
  const activeTyping = activeThread ? (props.typingByThread[activeThread.id] ?? []) : [];

  const totalUnread = useMemo(
    () =>
      props.threads.reduce((sum, t) => {
        if (t.id === PUBLIC_GROUP_ID) return sum;
        return sum + (props.unreadByThread[t.id] ?? 0);
      }, 0),
    [props.threads, props.unreadByThread],
  );
  const hasPublicUnread = (props.unreadByThread[PUBLIC_GROUP_ID] ?? 0) > 0;
  const activeEventCount = useMemo(
    () => props.residents.filter(isResidentEventActive).length,
    [props.residents],
  );
  const customGroupCount = useMemo(
    () =>
      props.threads.filter(
        (t) => t.kind === 'custom_group' && t.ownerAccountId === props.selfAccountId,
      ).length,
    [props.threads, props.selfAccountId],
  );
  const isGroupOwner =
    activeThread?.kind === 'custom_group' && activeThread.ownerAccountId === props.selfAccountId;
  const canEditGroup = groupFormMode === 'create' || isGroupOwner;

  useEffect(() => {
    if (props.open && props.activeApp === 'wechat' && activeThread) {
      msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [props.open, props.activeApp, activeThread?.id, activeMessages.length, activeTyping.length]);

  useEffect(() => {
    const app = props.activeApp;
    if (app === 'home') return;
    setRecentApps((prev) => [app, ...prev.filter((a) => a !== app)].slice(0, 6));
  }, [props.activeApp]);

  if (!props.open) return null;

  const appMeta = (id: PhoneAppId): PhoneAppMeta =>
    PHONE_APP_REGISTRY.find((a) => a.id === id) ?? PHONE_APP_REGISTRY[0];

  const handleNavBack = () => {
    if (showRecents) {
      setShowRecents(false);
      return;
    }
    if (groupFormMode !== 'none') {
      setGroupFormMode('none');
      return;
    }
    if (props.activeApp === 'wechat' && activeThread) {
      props.onSelectThread(null);
      return;
    }
    if (props.activeApp !== 'home') {
      props.onSelectApp('home');
      return;
    }
    props.onClose();
  };

  const handleNavHome = () => {
    setShowRecents(false);
    setGroupFormMode('none');
    props.onSelectApp('home');
  };

  const handleNavRecents = () => {
    setShowRecents((prev) => !prev);
  };

  const openCreateGroupForm = () => {
    setGroupError(null);
    setDraftTitle('');
    setDraftMembers([]);
    setDraftPlayerIds([]);
    setGroupFormMode('create');
  };

  const openEditGroupForm = () => {
    if (!activeThread || activeThread.kind !== 'custom_group') return;
    setGroupError(null);
    setDraftTitle(activeThread.title);
    setDraftMembers([...activeThread.memberIds]);
    setDraftPlayerIds(
      activeThread.playerMemberIds.filter((id) => id !== props.selfAccountId),
    );
    setGroupFormMode('edit');
  };

  const toggleDraftMember = (residentId: string) => {
    setDraftMembers((prev) =>
      prev.includes(residentId) ? prev.filter((id) => id !== residentId) : [...prev, residentId],
    );
  };

  const toggleDraftPlayer = (accountId: string) => {
    setDraftPlayerIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId],
    );
  };

  const submitGroupForm = async () => {
    if (draftMembers.length === 0 && draftPlayerIds.length === 0) {
      setGroupError('请至少选择 1 位街坊或 1 位真人玩家');
      return;
    }
    setGroupBusy(true);
    setGroupError(null);
    try {
      if (groupFormMode === 'create') {
        await props.onCreateGroup(draftTitle, draftMembers, draftPlayerIds);
      } else if (groupFormMode === 'edit' && activeThread) {
        await props.onUpdateGroup(activeThread.id, {
          title: draftTitle,
          memberIds: draftMembers,
          playerMemberIds: draftPlayerIds,
        });
      }
      setGroupFormMode('none');
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleDeleteCurrentGroup = async () => {
    if (!activeThread || activeThread.kind !== 'custom_group') return;
    setGroupBusy(true);
    try {
      await props.onDeleteGroup(activeThread.id);
      setGroupFormMode('none');
      props.onSelectThread(null);
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : '解散失败');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleLeaveCurrentGroup = async () => {
    if (!activeThread || activeThread.kind !== 'custom_group') return;
    setGroupBusy(true);
    try {
      await props.onLeaveGroup(activeThread.id);
      setGroupFormMode('none');
      props.onSelectThread(null);
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : '退群失败');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleSend = () => {
    const trimmed = inputText.trim();
    if (!trimmed || !activeThread) return;
    props.onSendMessage(activeThread.id, trimmed);
    setInputText('');
  };

  const insertMention = (nickname: string) => {
    setInputText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@${nickname} `);
  };

  return (
    <aside
      className="fixed right-3 top-16 bottom-20 w-[348px] max-h-[620px] rounded-[28px] border-[3px] border-slate-700 bg-slate-950/96 shadow-[0_24px_60px_rgba(0,0,0,0.65)] z-40 flex flex-col overflow-hidden text-xs select-none"
      aria-label="成都烟火社区手机"
    >
      {/* Android-style Top Status Bar (no notch / Dynamic Island) */}
      <div className="px-4 pt-2 pb-1.5 bg-slate-950 flex items-center justify-between text-[10px] text-slate-300 border-b border-slate-800/80 shrink-0">
        <div className="flex items-center gap-1.5">
          <span className="font-mono font-semibold text-amber-200">
            {props.clock ? formatTownClock(props.clock).split(' ')[1] : '09:00'}
          </span>
          <span className="text-slate-500">成都烟火社区</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Signal className="w-3 h-3 text-emerald-400" />
          <Wifi className="w-3 h-3 text-emerald-400" />
          <BatteryCharging className="w-3.5 h-3.5 text-emerald-300" />
          <button
            type="button"
            onClick={props.onClose}
            className="ml-0.5 p-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
            title="收起手机 (快捷键 P)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* === HOME SCREEN (Extensible Mini-OS Launcher) === */}
      {props.activeApp === 'home' && (
        <div className="flex-1 flex flex-col justify-between p-4 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-900">
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] text-slate-400">成都烟火社区 · 掌上终端</div>
              <div className="text-sm font-bold text-amber-200">
                {props.clock ? formatTownClock(props.clock) : '第 1 天 09:00'}
              </div>
              <div className="text-[11px] text-emerald-300/90">
                {activeEventCount > 0
                  ? `此刻街上有 ${activeEventCount} 位街坊正有新鲜事，点开微聊或街坊通瞅瞅`
                  : '街面安逸得很，点开微聊和街坊摆龙门阵吧'}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 pt-1">
              {PHONE_APP_REGISTRY.map((app) => {
                const badge =
                  app.id === 'wechat'
                    ? totalUnread
                    : app.id === 'delivery'
                      ? props.deliveryUnreadCount
                      : activeEventCount;
                const dotOnly = app.id === 'wechat' && badge === 0 && hasPublicUnread;
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setGroupFormMode('none');
                      props.onSelectApp(app.id);
                    }}
                    className="group flex flex-col items-center gap-1.5 p-2 rounded-2xl hover:bg-slate-800/60 transition"
                  >
                    <div
                      className={`relative w-13 h-13 rounded-2xl bg-gradient-to-br ${app.gradient} shadow-lg flex items-center justify-center text-white group-hover:scale-105 transition`}
                    >
                      {app.id === 'wechat' ? (
                        <MessageSquare className="w-6 h-6" />
                      ) : app.id === 'delivery' ? (
                        <Bike className="w-6 h-6" />
                      ) : (
                        <Users className="w-6 h-6" />
                      )}
                      {(badge > 0 || dotOnly) && (
                        <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow">
                          {dotOnly ? '' : badge > 99 ? '99+' : badge}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-100">{app.name}</span>
                    <span className="text-[9px] text-slate-400 leading-none">{app.subtitle}</span>
                  </button>
                );
              })}

              {/* 街坊笔记：独立网页，新标签页打开（不在 348px 手机壳里显示） */}
              <button
                type="button"
                onClick={() => window.open('/notes', '_blank', 'noopener')}
                className="group flex flex-col items-center gap-1.5 p-2 rounded-2xl hover:bg-slate-800/60 transition"
              >
                <div className="relative w-13 h-13 rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 shadow-lg flex items-center justify-center text-white group-hover:scale-105 transition">
                  <BookOpen className="w-6 h-6" />
                  {notesUnread > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow">
                      {notesUnread > 99 ? '99+' : notesUnread}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-semibold text-slate-100">街坊笔记</span>
                <span className="text-[9px] text-slate-400 leading-none">街坊图文 · 网页版</span>
              </button>

              {/* Visual cue for future extensible Mini-OS apps */}
              <div className="flex flex-col items-center gap-1.5 p-2 opacity-45">
                <div className="w-13 h-13 rounded-2xl border border-dashed border-slate-600 flex items-center justify-center text-slate-500">
                  <Plus className="w-5 h-5" />
                </div>
                <span className="text-[11px] text-slate-400">更多应用</span>
                <span className="text-[9px] text-slate-500 leading-none">持续扩展</span>
              </div>
            </div>
          </div>

          <div className="text-center text-[10px] text-slate-500">
            底部三键：返回 / 主页 / 切换最近应用
          </div>
        </div>
      )}

      {/* === APP: 淘金闪购 (Town Delivery) === */}
      {props.activeApp === 'delivery' && (
        <TownDeliveryApp
          selfAccountId={props.selfAccountId}
          residents={props.residents}
          contacts={props.contacts}
          orders={props.deliveryOrders}
          unreadCount={props.deliveryUnreadCount}
          onBackHome={() => props.onSelectApp('home')}
          onPlaceOrder={props.onPlaceDeliveryOrder}
          onAcknowledgeDeliveries={props.onAcknowledgeDeliveries}
          onLocateResident={props.onLocateResident}
        />
      )}

      {/* === APP: 街坊通 (Synced Resident Directory) === */}
      {props.activeApp === 'directory' && (
        <div className="flex-1 flex flex-col overflow-hidden bg-slate-900">
          <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={() => props.onSelectApp('home')}
              className="flex items-center gap-1 text-slate-300 hover:text-white"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>桌面</span>
            </button>
            <span className="font-bold text-amber-200">街坊通（{props.residents.length}）</span>
            <span className="w-10 text-right text-[10px] text-amber-300">
              {activeEventCount > 0 ? `${activeEventCount}有戏` : ''}
            </span>
          </div>
          <ResidentListContent
            compact
            residents={props.residents}
            familiarity={props.familiarity}
            romance={props.romance}
            onLocate={props.onLocateResident}
            onWalkTo={props.onWalkToResident}
            onTalk={props.onTalkResident}
            onOpenDm={(r) => props.onOpenDm(r.residentId)}
          />
        </div>
      )}

      {/* === APP: 微聊 (Groups + DMs + URL Reader) === */}
      {props.activeApp === 'wechat' && (
        <div className="flex-1 flex flex-col overflow-hidden bg-slate-900">
          {/* Sub-view 1: Create or Edit Custom Group */}
          {groupFormMode !== 'none' ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => setGroupFormMode('none')}
                  className="flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回</span>
                </button>
                <span className="font-bold text-slate-100">
                  {groupFormMode === 'create'
                    ? `新建街坊群 (${customGroupCount}/${MAX_CUSTOM_GROUPS_PER_ACCOUNT})`
                    : '群聊设置'}
                </span>
                <button
                  type="button"
                  disabled={
                    groupBusy ||
                    !canEditGroup ||
                    (draftMembers.length === 0 && draftPlayerIds.length === 0)
                  }
                  onClick={() => void submitGroupForm()}
                  className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold"
                >
                  {groupBusy ? '保存中' : '完成'}
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {!canEditGroup && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-300 text-[11px]">
                    只有群主可以修改群名与成员
                  </div>
                )}
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">群名称（留空则自动按成员起名）</label>
                  <input
                    type="text"
                    maxLength={24}
                    value={draftTitle}
                    disabled={!canEditGroup}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder="例如：茶馆摸鱼小分队"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>选择进群街坊（已选 {draftMembers.length} 人）</span>
                  </div>
                  <div className="space-y-1">
                    {DEFAULT_RESIDENTS.map((res) => {
                      const canJoin = hasResidentPhone(res);
                      const checked = draftMembers.includes(res.id);
                      return (
                        <button
                          key={res.id}
                          type="button"
                          disabled={!canJoin || !canEditGroup}
                          onClick={() => toggleDraftMember(res.id)}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg border text-left transition ${
                            !canJoin
                              ? 'bg-slate-900/50 border-slate-800 text-slate-500 cursor-not-allowed'
                              : checked
                                ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-100'
                                : 'bg-slate-800/70 border-slate-700/70 text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: RESIDENT_COLOR_MAP.get(res.id) ?? '#94a3b8' }}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold truncate">
                                {res.nickname}{' '}
                                <span className="text-[10px] font-normal text-slate-400">
                                  ({res.occupation})
                                </span>
                              </div>
                              {!canJoin && (
                                <div className="text-[10px] text-slate-500">
                                  没有手机 · 无法拉群
                                </div>
                              )}
                            </div>
                          </div>
                          {canJoin && (
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border ${
                                checked
                                  ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                                  : 'border-slate-600'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {props.contacts.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>拉真人玩家进群（已选 {draftPlayerIds.length} 人）</span>
                    </div>
                    <div className="space-y-1">
                      {props.contacts.map((c) => {
                        const checked = draftPlayerIds.includes(c.accountId);
                        return (
                          <button
                            key={c.accountId}
                            type="button"
                            disabled={!canEditGroup}
                            onClick={() => toggleDraftPlayer(c.accountId)}
                            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg border text-left transition ${
                              checked
                                ? 'bg-sky-950/60 border-sky-500/70 text-sky-100'
                                : 'bg-slate-800/70 border-slate-700/70 text-slate-200 hover:bg-slate-800'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: OUTFIT_HEX_MAP.get(c.outfitColor) ?? '#64748b',
                                }}
                              />
                              <div className="min-w-0">
                                <div className="font-semibold truncate">
                                  {c.displayName}{' '}
                                  <span className="text-[10px] font-normal text-slate-400">
                                    (真人玩家)
                                  </span>
                                </div>
                              </div>
                            </div>
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border ${
                                checked
                                  ? 'bg-sky-500 border-sky-400 text-slate-950'
                                  : 'border-slate-600'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {groupError && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/80 border border-rose-700 text-rose-200 text-[11px]">
                    {groupError}
                  </div>
                )}

                {groupFormMode === 'edit' && activeThread?.kind === 'custom_group' && (
                  <div className="space-y-1.5">
                    {activeThread.ownerAccountId !== props.selfAccountId && (
                      <button
                        type="button"
                        disabled={groupBusy}
                        onClick={() => void handleLeaveCurrentGroup()}
                        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-amber-950/80 hover:bg-amber-900 border border-amber-700/70 text-amber-200 font-semibold transition"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>退出该群聊</span>
                      </button>
                    )}
                    {activeThread.ownerAccountId === props.selfAccountId && (
                      <button
                        type="button"
                        disabled={groupBusy}
                        onClick={() => void handleDeleteCurrentGroup()}
                        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-700/70 text-rose-200 font-semibold transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>解散并删除该群聊</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : activeThread ? (
            /* Sub-view 2: Active Thread Chat View */
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => props.onSelectThread(null)}
                  className="p-1 -ml-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white"
                  title="返回消息列表"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="flex-1 min-w-0 text-center">
                  <div className="font-bold text-slate-100 truncate flex items-center justify-center gap-1">
                    <span className="truncate">{activeThread.title}</span>
                    {activeThread.kind === 'dm' &&
                      activeThread.memberIds[0] &&
                      props.romance?.[activeThread.memberIds[0]] && (() => {
                        const rom = props.romance![activeThread.memberIds[0]];
                        const st = ROMANCE_BADGE_STYLE[rom];
                        return (
                          <span
                            className={`px-1.5 py-0.2 rounded border text-[9px] font-medium shrink-0 ${st.cls}`}
                          >
                            {st.icon} {rom}
                          </span>
                        );
                      })()}
                    {activeThread.kind !== 'dm' && (
                      <span className="text-[10px] font-normal text-slate-400">
                        ({activeThread.memberIds.length + activeThread.playerMemberIds.length})
                      </span>
                    )}
                  </div>
                  {activeTyping.length > 0 && (
                    <div className="text-[10px] text-emerald-400 truncate animate-pulse">
                      {activeTyping.map((t) => t.residentName).join('、')} 正在输入…
                    </div>
                  )}
                </div>
                {activeThread.kind === 'custom_group' ? (
                  <button
                    type="button"
                    onClick={openEditGroupForm}
                    className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white"
                    title="管理群名与成员"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                ) : (
                  <span className="w-6" />
                )}
              </div>

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2.5 bg-slate-900/95 select-text">
                {activeMessages.length === 0 ? (
                  <div className="text-center text-[11px] text-slate-500 pt-10">
                    发句话打个招呼，或者直接贴一个网页链接让街坊帮你看看！
                  </div>
                ) : (
                  activeMessages.map((msg) => {
                    if (msg.senderKind === 'system') {
                      return (
                        <div key={msg.id} className="text-center">
                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-800/80 text-[10px] text-slate-400">
                            {msg.content}
                          </span>
                        </div>
                      );
                    }
                    const isSelf =
                      msg.senderKind === 'player' && msg.senderId === props.selfAccountId;
                    const avatarColor = isSelf
                      ? '#10b981'
                      : (RESIDENT_COLOR_MAP.get(msg.senderId) ?? '#f59e0b');

                    return (
                      <div
                        key={msg.id}
                        className={`flex gap-2 ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}
                      >
                        <div
                          className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-[11px] font-bold text-white shadow"
                          style={{ backgroundColor: avatarColor }}
                          title={msg.senderName}
                        >
                          {msg.senderName.slice(0, 1)}
                        </div>
                        <div
                          className={`max-w-[78%] space-y-1 flex flex-col ${
                            isSelf ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-400 px-0.5">
                            <span>{msg.senderName}</span>
                            <span className="opacity-65">{formatClockShort(msg.createdAt)}</span>
                          </div>
                          <div
                            className={`px-2.5 py-1.5 rounded-2xl text-[12px] leading-relaxed whitespace-pre-wrap break-words shadow-sm ${
                              isSelf
                                ? 'bg-emerald-600 text-white rounded-tr-sm'
                                : 'bg-slate-800 border border-slate-700/80 text-slate-100 rounded-tl-sm'
                            }`}
                          >
                            {renderPlainTextWithUrls(msg.content)}
                          </div>
                          {msg.landmarkId && (
                            <button
                              type="button"
                              onClick={() => props.onGoToLandmark(msg.landmarkId!)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-900/75 hover:bg-sky-700 border border-sky-500/50 text-sky-200 text-[10px] font-medium transition"
                            >
                              <MapPin className="w-2.5 h-2.5" />
                              <span>去瞅瞅</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={msgEndRef} />
              </div>

              {/* Group @mention quick chips */}
              {activeThread.kind !== 'dm' && activeThread.kind !== 'player_dm' && (
                <div className="px-2.5 py-1 bg-slate-950/75 border-t border-slate-800/80 flex items-center gap-1 overflow-x-auto shrink-0">
                  <span className="text-[10px] text-slate-500 shrink-0">@</span>
                  {activeThread.memberIds.map((mid) => {
                    const nick = RESIDENT_NAME_MAP.get(mid) ?? mid;
                    return (
                      <button
                        key={mid}
                        type="button"
                        onClick={() => insertMention(nick)}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] shrink-0 transition"
                      >
                        {nick}
                      </button>
                    );
                  })}
                  {(activeThread.kind === 'public_group'
                    ? props.contacts
                    : (activeThread.playerMembers ?? [])
                  )
                    .filter((c) => c.accountId !== props.selfAccountId)
                    .map((c) => (
                      <button
                        key={c.accountId}
                        type="button"
                        onClick={() => insertMention(c.displayName)}
                        className="px-1.5 py-0.5 rounded bg-sky-950/80 hover:bg-sky-900 border border-sky-700/60 text-sky-200 text-[10px] shrink-0 transition"
                      >
                        {c.displayName}
                      </button>
                    ))}
                </div>
              )}

              {/* Message Composer */}
              <div className="p-2 bg-slate-950 border-t border-slate-800 flex items-center gap-1.5 shrink-0">
                <input
                  type="text"
                  maxLength={800}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="发消息，或贴网页链接让街坊帮你看…"
                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-100 placeholder-slate-500 text-xs focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={!inputText.trim()}
                  onClick={handleSend}
                  className="p-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition"
                  title="发送"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            /* Sub-view 3: Thread List & Contacts */
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => props.onSelectApp('home')}
                  className="flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>桌面</span>
                </button>
                <span className="font-bold text-emerald-300">
                  {wechatTab === 'chats' ? '微聊' : '通讯录'}
                </span>
                <button
                  type="button"
                  disabled={customGroupCount >= MAX_CUSTOM_GROUPS_PER_ACCOUNT}
                  onClick={openCreateGroupForm}
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-40 text-white text-[11px] font-medium"
                  title={
                    customGroupCount >= MAX_CUSTOM_GROUPS_PER_ACCOUNT
                      ? `每人最多建 ${MAX_CUSTOM_GROUPS_PER_ACCOUNT} 个自建群`
                      : '拉街坊新建微信群'
                  }
                >
                  <UserPlus className="w-3 h-3" />
                  <span>建群 ({customGroupCount}/{MAX_CUSTOM_GROUPS_PER_ACCOUNT})</span>
                </button>
              </div>

              {wechatTab === 'chats' ? (
                <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
                  {props.threads.map((thread) => {
                    const isOfficial = thread.id === PUBLIC_GROUP_ID;
                    const unread = isOfficial
                      ? (props.unreadByThread[thread.id] ?? 0) > 0
                        ? 1
                        : 0
                      : (props.unreadByThread[thread.id] ?? 0);
                    const peer = (thread.playerMembers ?? []).find(
                      (c) => c.accountId !== props.selfAccountId,
                    );
                    const typing = props.typingByThread[thread.id] ?? [];
                    return (
                      <button
                        key={thread.id}
                        type="button"
                        onClick={() => props.onSelectThread(thread.id)}
                        className="w-full px-3 py-2.5 flex items-center gap-2.5 hover:bg-slate-800/70 text-left transition"
                      >
                        <div
                          className={`relative w-10 h-10 rounded-xl shrink-0 flex items-center justify-center font-bold text-white shadow ${
                            isOfficial
                              ? 'bg-gradient-to-br from-amber-500 to-rose-500'
                              : thread.kind === 'custom_group'
                                ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                                : ''
                          }`}
                          style={
                            thread.kind === 'dm' || thread.kind === 'player_dm'
                              ? {
                                  backgroundColor:
                                    thread.kind === 'player_dm'
                                      ? (OUTFIT_HEX_MAP.get(peer?.outfitColor ?? '') ?? '#0ea5e9')
                                      : (RESIDENT_COLOR_MAP.get(thread.memberIds[0]) ?? '#64748b'),
                                }
                              : undefined
                          }
                        >
                          {thread.kind === 'dm' || thread.kind === 'player_dm' ? (
                            thread.title.slice(0, 1)
                          ) : (
                            <Users className="w-5 h-5" />
                          )}
                          {unread > 0 && (
                            <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                              {isOfficial ? '' : unread > 99 ? '99+' : unread}
                            </span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="font-semibold text-slate-100 truncate">
                                {thread.title}
                              </span>
                              {isOfficial && (
                                <span className="px-1 py-0.2 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[9px] shrink-0">
                                  官方大群
                                </span>
                              )}
                              {thread.kind === 'player_dm' && (
                                <span className="px-1 py-0.2 rounded bg-sky-500/20 border border-sky-400/50 text-sky-300 text-[9px] shrink-0">
                                  真人
                                </span>
                              )}
                            </div>
                            {thread.lastMessageAt && (
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {formatClockShort(thread.lastMessageAt)}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {typing.length > 0 ? (
                              <span className="text-emerald-400">
                                {typing.map((t) => t.residentName).join('、')} 正在输入…
                              </span>
                            ) : (
                              (thread.lastMessagePreview ?? '点击开始聊天')
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
                  {props.contacts.length > 0 && (
                    <>
                      <div className="px-3 py-1.5 bg-slate-950/60 text-[10px] font-semibold text-sky-300">
                        镇上居民（真人玩家）
                      </div>
                      {props.contacts.map((c) => {
                        const isFollowing = Boolean(c.following);
                        const isMutual = isFollowing && Boolean(c.followedBy);
                        const isOnline = isFollowing && Boolean(c.online);
                        return (
                          <div
                            key={c.accountId}
                            className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-800/60"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="relative shrink-0">
                                <div
                                  className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white text-xs"
                                  style={{
                                    backgroundColor:
                                      OUTFIT_HEX_MAP.get(c.outfitColor) ?? '#64748b',
                                  }}
                                >
                                  {c.displayName.slice(0, 1)}
                                </div>
                                {isFollowing && (
                                  <span
                                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-slate-900 ${
                                      isOnline ? 'bg-emerald-400' : 'bg-slate-500'
                                    }`}
                                    title={isOnline ? '在线' : '离线'}
                                  />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-semibold text-slate-100 truncate">
                                    {c.displayName}
                                  </span>
                                  {isMutual && (
                                    <span className="px-1 py-0.2 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[9px] shrink-0">
                                      互关
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {isFollowing ? (
                                    <span className={isOnline ? 'text-emerald-300' : 'text-slate-500'}>
                                      {isOnline ? '在线' : '离线'}
                                    </span>
                                  ) : c.followedBy ? (
                                    '关注了你 · 可私聊'
                                  ) : (
                                    '真人玩家 · 可私聊'
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void props.onToggleFollow(c.accountId, !isFollowing)}
                                className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition ${
                                  isFollowing
                                    ? 'bg-slate-800/90 border-slate-600 text-slate-300 hover:border-rose-500/70 hover:text-rose-300'
                                    : 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                                }`}
                                title={isFollowing ? '点击取消关注' : '关注后可接收对方上下线提醒'}
                              >
                                {isFollowing ? (isMutual ? '互关' : '已关注') : '关注'}
                              </button>
                              <button
                                type="button"
                                onClick={() => props.onOpenPlayerDm(c.accountId)}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-sky-600/85 hover:bg-sky-500 text-white"
                              >
                                发消息
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      <div className="px-3 py-1.5 bg-slate-950/60 text-[10px] font-semibold text-emerald-300">
                        街坊（AI 居民）
                      </div>
                    </>
                  )}
                  {DEFAULT_RESIDENTS.map((res) => {
                    const canChat = hasResidentPhone(res);
                    const fam = props.familiarity[res.id] ?? '陌生面孔';
                    const rom = props.romance?.[res.id];
                    const romStyle = rom ? ROMANCE_BADGE_STYLE[rom] : null;
                    return (
                      <div
                        key={res.id}
                        className={`px-3 py-2.5 flex items-center justify-between gap-2 ${
                          canChat ? 'hover:bg-slate-800/60' : 'opacity-55'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center font-bold text-white text-xs"
                            style={{ backgroundColor: RESIDENT_COLOR_MAP.get(res.id) ?? '#64748b' }}
                          >
                            {res.nickname.slice(0, 1)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-100 truncate flex items-center gap-1">
                              <span className="truncate">{res.nickname}</span>
                              {rom && romStyle && (
                                <span
                                  className={`px-1 py-0.2 rounded border text-[9px] font-medium shrink-0 ${romStyle.cls}`}
                                >
                                  {romStyle.icon} {rom}
                                </span>
                              )}
                              <span className="text-[10px] font-normal text-slate-400 shrink-0">
                                · {fam}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {canChat
                                ? res.occupation
                                : '没有手机（去街上或找张嬢嬢联系）'}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!canChat}
                          onClick={() => props.onOpenDm(res.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 ${
                            canChat
                              ? 'bg-emerald-600/85 hover:bg-emerald-500 text-white'
                              : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          {canChat ? '发消息' : '无手机'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Bottom WeChat Tab Switcher */}
              <div className="grid grid-cols-2 border-t border-slate-800 bg-slate-950/95 shrink-0">
                <button
                  type="button"
                  onClick={() => setWechatTab('chats')}
                  className={`py-2 flex items-center justify-center gap-1.5 font-medium transition ${
                    wechatTab === 'chats' ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>聊天</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWechatTab('contacts')}
                  className={`py-2 flex items-center justify-center gap-1.5 font-medium transition ${
                    wechatTab === 'contacts'
                      ? 'text-emerald-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>通讯录</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Android Recent Apps Overlay */}
      {showRecents && (
        <div className="absolute inset-x-0 bottom-11 top-9 bg-slate-950/95 backdrop-blur-sm z-20 flex flex-col p-3 gap-2">
          <div className="flex items-center justify-between text-[11px] text-slate-400 shrink-0">
            <span>最近打开</span>
            <button
              type="button"
              onClick={() => setRecentApps([])}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              清除全部
            </button>
          </div>
          {recentApps.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-[11px] text-slate-500">
              暂无最近使用的应用
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-2">
              {recentApps.map((id) => {
                const meta = appMeta(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setShowRecents(false);
                      props.onSelectApp(id);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-left transition"
                  >
                    <div
                      className={`w-8 h-8 rounded-xl bg-gradient-to-br ${meta.gradient} flex items-center justify-center text-white shrink-0`}
                    >
                      {id === 'wechat' ? (
                        <MessageSquare className="w-4 h-4" />
                      ) : id === 'delivery' ? (
                        <Bike className="w-4 h-4" />
                      ) : (
                        <Users className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100 truncate">{meta.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{meta.subtitle}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Android Three-Button Navigation Bar */}
      <div className="grid grid-cols-3 border-t border-slate-800 bg-slate-950 shrink-0">
        <button
          type="button"
          onClick={handleNavBack}
          className="py-2.5 flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-900 transition"
          title="返回"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={handleNavHome}
          className="py-2.5 flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-900 transition"
          title="主页"
        >
          <span className="w-3.5 h-3.5 rounded-full border-2 border-current" />
        </button>
        <button
          type="button"
          onClick={handleNavRecents}
          className={`py-2.5 flex items-center justify-center transition ${
            showRecents
              ? 'text-emerald-400 bg-slate-900'
              : 'text-slate-400 hover:text-white hover:bg-slate-900'
          }`}
          title="切换最近应用"
        >
          <Square className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
