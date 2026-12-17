/** TownDatabase — delivery orders. */
import type { TownDatabase } from '../db.js';
import crypto from 'node:crypto';
import type { DeliveryItemId, DeliveryOrder, DeliveryOrderStatus, DeliveryRecipientKind } from '@aitown/shared';

export const deliveryMethods = {
  mapDeliveryRow(this: TownDatabase, r: {
    id: string;
    item_id: string;
    item_name: string;
    price_yuan: number;
    merchant_name: string;
    ordered_by_kind: string;
    ordered_by_id: string;
    ordered_by_name: string;
    recipient_kind: string;
    recipient_id: string;
    recipient_name: string;
    note: string;
    status: string;
    acknowledged: number;
    created_at: number;
    delivered_at: number | null;
  }): DeliveryOrder {
    return {
      id: r.id,
      itemId: r.item_id as DeliveryItemId,
      itemName: r.item_name,
      priceYuan: r.price_yuan,
      merchantName: r.merchant_name,
      orderedByKind: r.ordered_by_kind as 'player' | 'resident',
      orderedById: r.ordered_by_id,
      orderedByName: r.ordered_by_name,
      recipientKind: r.recipient_kind as DeliveryRecipientKind,
      recipientId: r.recipient_id,
      recipientName: r.recipient_name,
      note: r.note,
      status: r.status as DeliveryOrderStatus,
      acknowledged: Boolean(r.acknowledged),
      createdAt: r.created_at,
      deliveredAt: r.delivered_at ?? null,
    };
  },

  insertDeliveryOrder(this: TownDatabase, input: {
    itemId: DeliveryItemId;
    itemName: string;
    priceYuan: number;
    merchantName: string;
    orderedByKind: 'player' | 'resident';
    orderedById: string;
    orderedByName: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    recipientName: string;
    note: string;
    createdAt?: number;
  }): DeliveryOrder {
    const id = `del_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const createdAt = input.createdAt ?? Date.now();
    this
      .stmt(
        `INSERT INTO delivery_orders
          (id, item_id, item_name, price_yuan, merchant_name, ordered_by_kind, ordered_by_id, ordered_by_name,
           recipient_kind, recipient_id, recipient_name, note, status, acknowledged, created_at, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, NULL)`,
      )
      .run(
        id,
        input.itemId,
        input.itemName,
        input.priceYuan,
        input.merchantName,
        input.orderedByKind,
        input.orderedById,
        input.orderedByName,
        input.recipientKind,
        input.recipientId,
        input.recipientName,
        input.note,
        createdAt,
      );
    return this.getDeliveryOrder(id)!;
  },

  getDeliveryOrder(this: TownDatabase, id: string): DeliveryOrder | null {
    const row = this.stmt('SELECT * FROM delivery_orders WHERE id = ?').get(id) as
      | Parameters<TownDatabase['mapDeliveryRow']>[0]
      | undefined;
    return row ? this.mapDeliveryRow(row) : null;
  },

  updateDeliveryOrderStatus(
    this: TownDatabase,
    id: string,
    status: DeliveryOrderStatus,
    deliveredAt?: number | null,
  ): DeliveryOrder | null {
    if (deliveredAt !== undefined) {
      this
        .stmt('UPDATE delivery_orders SET status = ?, delivered_at = ? WHERE id = ?')
        .run(status, deliveredAt, id);
    } else {
      this.stmt('UPDATE delivery_orders SET status = ? WHERE id = ?').run(status, id);
    }
    return this.getDeliveryOrder(id);
  },

  /** Active queue ordered by: already in-progress first, then human orders ahead of NPC self-orders, FIFO. */
  listActiveDeliveryOrders(this: TownDatabase): DeliveryOrder[] {
    const rows = this
      .stmt(
        `SELECT * FROM delivery_orders
         WHERE status IN ('queued', 'picking_up', 'delivering')
         ORDER BY
           CASE WHEN status IN ('picking_up', 'delivering') THEN 0 ELSE 1 END,
           CASE WHEN ordered_by_kind = 'player' THEN 0 ELSE 1 END,
           created_at ASC`,
      )
      .all() as Array<Parameters<TownDatabase['mapDeliveryRow']>[0]>;
    return rows.map((r, idx) => ({ ...this.mapDeliveryRow(r), queuePosition: idx + 1 }));
  },

  countActiveDeliveryOrdersByAccount(this: TownDatabase, accountId: string): number {
    const row = this
      .stmt(
        `SELECT COUNT(*) AS cnt FROM delivery_orders
         WHERE ordered_by_kind = 'player' AND ordered_by_id = ?
           AND status IN ('queued', 'picking_up', 'delivering')`,
      )
      .get(accountId) as { cnt: number };
    return Number(row?.cnt ?? 0);
  },

  countActiveDeliveryOrdersGlobal(this: TownDatabase): number {
    const row = this
      .stmt(
        `SELECT COUNT(*) AS cnt FROM delivery_orders
         WHERE status IN ('queued', 'picking_up', 'delivering')`,
      )
      .get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  },

  listDeliveryOrdersForAccount(this: TownDatabase, accountId: string, limit = 30): DeliveryOrder[] {
    const active = this.listActiveDeliveryOrders();
    const queuePos = new Map(active.map((o) => [o.id, o.queuePosition]));
    const rows = this
      .stmt(
        `SELECT * FROM delivery_orders
         WHERE status IN ('queued', 'picking_up', 'delivering')
            OR (ordered_by_kind = 'player' AND ordered_by_id = ?)
            OR (recipient_kind = 'player' AND recipient_id = ?)
         ORDER BY
           CASE WHEN status IN ('queued', 'picking_up', 'delivering') THEN 0 ELSE 1 END,
           created_at DESC
         LIMIT ?`,
      )
      .all(accountId, accountId, limit) as Array<Parameters<TownDatabase['mapDeliveryRow']>[0]>;
    return rows.map((r) => {
      const o = this.mapDeliveryRow(r);
      const pos = queuePos.get(o.id);
      return pos !== undefined ? { ...o, queuePosition: pos } : o;
    });
  },

  listUnacknowledgedDeliveriesForPlayer(this: TownDatabase, accountId: string): DeliveryOrder[] {
    const rows = this
      .stmt(
        `SELECT * FROM delivery_orders
         WHERE recipient_kind = 'player' AND recipient_id = ?
           AND status = 'delivered' AND acknowledged = 0
         ORDER BY delivered_at ASC, created_at ASC`,
      )
      .all(accountId) as Array<Parameters<TownDatabase['mapDeliveryRow']>[0]>;
    return rows.map((r) => this.mapDeliveryRow(r));
  },

  acknowledgeDeliveriesForPlayer(this: TownDatabase, accountId: string): void {
    this
      .stmt(
        `UPDATE delivery_orders SET acknowledged = 1
         WHERE recipient_kind = 'player' AND recipient_id = ?
           AND status = 'delivered' AND acknowledged = 0`,
      )
      .run(accountId);
  },
};
