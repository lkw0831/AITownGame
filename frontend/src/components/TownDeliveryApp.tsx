import { useEffect, useState } from 'react';
import { ArrowLeft, Bike, CheckCircle2, Clock, MapPin, ShoppingBag } from 'lucide-react';
import {
  DEFAULT_RESIDENTS,
  DELIVERY_MENU,
  DELIVERY_NOTE_MAX_LEN,
  RIDER_RESIDENT_ID,
  type DeliveryOrder,
  type DeliveryRecipientKind,
  type PhonePlayerContact,
  type ResidentSnapshot,
} from '@aitown/shared';

interface TownDeliveryAppProps {
  selfAccountId: string;
  residents: ResidentSnapshot[];
  contacts: PhonePlayerContact[];
  orders: DeliveryOrder[];
  unreadCount: number;
  onBackHome: () => void;
  onPlaceOrder: (payload: {
    itemId: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    note?: string;
  }) => Promise<void>;
  onAcknowledgeDeliveries: () => void;
  onLocateResident: (r: ResidentSnapshot) => void;
}

const STATUS_META: Record<DeliveryOrder['status'], { label: string; cls: string }> = {
  queued: { label: '排队等待', cls: 'bg-slate-800 text-slate-300 border-slate-700' },
  picking_up: { label: '阿飞取餐中', cls: 'bg-amber-950/80 text-amber-300 border-amber-700/70' },
  delivering: { label: '阿飞配送中', cls: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/70' },
  delivered: { label: '已送达', cls: 'bg-slate-900 text-slate-400 border-slate-800' },
};

function formatOrderTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function TownDeliveryApp(props: TownDeliveryAppProps) {
  const [tab, setTab] = useState<'menu' | 'orders'>('menu');
  const [targetGroup, setTargetGroup] = useState<'self' | 'resident' | 'player'>('self');
  const [selectedResidentId, setSelectedResidentId] = useState<string>(
    DEFAULT_RESIDENTS[0]?.id ?? 'res_wang_laoban',
  );
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>(
    props.contacts[0]?.accountId ?? '',
  );
  const [note, setNote] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (props.unreadCount > 0) {
      props.onAcknowledgeDeliveries();
    }
  }, [props.unreadCount, props.onAcknowledgeDeliveries]);

  useEffect(() => {
    if (!selectedPlayerId && props.contacts[0]) {
      setSelectedPlayerId(props.contacts[0].accountId);
    }
  }, [props.contacts, selectedPlayerId]);

  const rider = props.residents.find((r) => r.residentId === RIDER_RESIDENT_ID) ?? null;
  const activeOrders = props.orders.filter((o) => o.status !== 'delivered');

  const handleOrder = async (itemId: string, itemName: string) => {
    let recipientKind: DeliveryRecipientKind = 'player';
    let recipientId = props.selfAccountId;
    if (targetGroup === 'resident') {
      recipientKind = 'resident';
      recipientId = selectedResidentId;
    } else if (targetGroup === 'player') {
      if (!selectedPlayerId) {
        setFeedback({ kind: 'err', text: '镇上还没有其他登记居民可选' });
        return;
      }
      recipientKind = 'player';
      recipientId = selectedPlayerId;
    }

    setBusyItemId(itemId);
    setFeedback(null);
    try {
      await props.onPlaceOrder({
        itemId,
        recipientKind,
        recipientId,
        note: note.trim(),
      });
      setNote('');
      setFeedback({ kind: 'ok', text: `已下单「${itemName}」，阿飞正在接单！` });
      setTab('orders');
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : '下单失败',
      });
    } finally {
      setBusyItemId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-900">
      {/* Header */}
      <div className="px-3 py-2 bg-gradient-to-r from-amber-600/25 via-slate-900 to-slate-900 border-b border-slate-800 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={props.onBackHome}
          className="flex items-center gap-1 text-slate-300 hover:text-white"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>桌面</span>
        </button>
        <div className="flex items-center gap-1 font-bold text-amber-300">
          <Bike className="w-3.5 h-3.5" />
          <span>淘金闪购</span>
        </div>
        {rider ? (
          <button
            type="button"
            onClick={() => props.onLocateResident(rider)}
            className="flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-500/40 hover:bg-amber-500/30"
            title="定位骑手阿飞"
          >
            <MapPin className="w-2.5 h-2.5" />
            <span>阿飞</span>
          </button>
        ) : (
          <span className="w-10" />
        )}
      </div>

      {/* Sub-tabs */}
      <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-950/60 shrink-0">
        <button
          type="button"
          onClick={() => setTab('menu')}
          className={`py-2 text-[11px] font-semibold flex items-center justify-center gap-1 border-b-2 transition ${
            tab === 'menu'
              ? 'border-amber-400 text-amber-200'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <ShoppingBag className="w-3.5 h-3.5" />
          <span>街边好味</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`py-2 text-[11px] font-semibold flex items-center justify-center gap-1 border-b-2 transition ${
            tab === 'orders'
              ? 'border-amber-400 text-amber-200'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>配送进度</span>
          {activeOrders.length > 0 && (
            <span className="px-1.5 rounded-full bg-amber-500 text-slate-950 text-[9px] font-bold">
              {activeOrders.length}
            </span>
          )}
        </button>
      </div>

      {feedback && (
        <div
          className={`mx-2.5 mt-2 px-2.5 py-1.5 rounded-lg text-[11px] border shrink-0 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-950/70 border-emerald-700/70 text-emerald-200'
              : 'bg-rose-950/70 border-rose-700/70 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {tab === 'menu' ? (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
          {/* Recipient Selector */}
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2 space-y-2">
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>送到谁手边</span>
              <span>骑手阿飞 · 全街直达</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'self', label: '点给自己' },
                  { id: 'resident', label: '请街坊吃' },
                  { id: 'player', label: '请居民吃' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTargetGroup(opt.id)}
                  className={`py-1 rounded-lg text-[10px] font-medium border transition ${
                    targetGroup === opt.id
                      ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {targetGroup === 'resident' && (
              <select
                value={selectedResidentId}
                onChange={(e) => setSelectedResidentId(e.target.value)}
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none focus:border-amber-400"
              >
                {DEFAULT_RESIDENTS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nickname}（{r.occupation}）
                  </option>
                ))}
              </select>
            )}

            {targetGroup === 'player' && (
              props.contacts.length > 0 ? (
                <select
                  value={selectedPlayerId}
                  onChange={(e) => setSelectedPlayerId(e.target.value)}
                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none focus:border-amber-400"
                >
                  {props.contacts.map((c) => (
                    <option key={c.accountId} value={c.accountId}>
                      {c.displayName}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="text-[10px] text-slate-500 px-1">暂无其他已注册居民</div>
              )
            )}

            <input
              type="text"
              maxLength={DELIVERY_NOTE_MAX_LEN}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="可选留言备注（如：少辣、祝开心，≤40字）"
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>

          {/* 5 Authentic Local Menu Cards */}
          <div className="space-y-2">
            {DELIVERY_MENU.map((item) => (
              <div
                key={item.id}
                className="rounded-xl bg-slate-950/75 border border-slate-800/90 p-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-100 text-xs">{item.name}</span>
                    <span className="text-amber-300 font-mono font-bold text-[11px]">
                      ¥{item.priceYuan}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">{item.subtitle}</div>
                  <div className="text-[9px] text-slate-500">取餐点：{item.merchantName}</div>
                </div>
                <button
                  type="button"
                  disabled={busyItemId !== null}
                  onClick={() => void handleOrder(item.id, item.name)}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-[11px] transition"
                >
                  {busyItemId === item.id ? '下单中' : '闪购'}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {rider && (
            <div className="rounded-xl bg-amber-950/35 border border-amber-800/50 p-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-amber-200 flex items-center gap-1">
                  <Bike className="w-3.5 h-3.5" />
                  <span>骑手阿飞当前状态</span>
                </div>
                <div className="text-[10px] text-slate-300 truncate">{rider.activityLabel}</div>
              </div>
              <button
                type="button"
                onClick={() => props.onLocateResident(rider)}
                className="shrink-0 px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 hover:bg-amber-500/30 text-[10px]"
              >
                瞅一眼
              </button>
            </div>
          )}

          {props.orders.length === 0 ? (
            <div className="py-10 text-center text-slate-500 text-[11px]">
              还没有外卖记录，去挑一份地道小吃吧！
            </div>
          ) : (
            props.orders.map((o) => {
              const st = STATUS_META[o.status];
              const isSelfOrder =
                o.orderedByKind === o.recipientKind && o.orderedById === o.recipientId;
              return (
                <div
                  key={o.id}
                  className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-slate-100 truncate">
                      {o.itemName}
                      <span className="ml-1.5 text-[10px] font-mono text-amber-300">
                        ¥{o.priceYuan}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded-full text-[9px] border ${st.cls} flex items-center gap-0.5`}
                    >
                      {o.status === 'delivered' && <CheckCircle2 className="w-2.5 h-2.5" />}
                      {o.status === 'queued' && o.queuePosition
                        ? `排队第 ${o.queuePosition} 单`
                        : st.label}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 flex items-center justify-between">
                    <span>
                      {isSelfOrder
                        ? `${o.recipientName} 自点`
                        : `${o.orderedByName} 送给 ${o.recipientName}`}
                    </span>
                    <span className="font-mono text-slate-500">
                      {formatOrderTime(o.deliveredAt ?? o.createdAt)}
                    </span>
                  </div>
                  {o.note && (
                    <div className="text-[10px] text-amber-200/80 bg-slate-900/90 rounded px-2 py-0.5 truncate">
                      备注：{o.note}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
