/** HTTP routes — Town delivery (淘金闪购). */
import type { Express } from 'express';
import { DELIVERY_MENU, type DeliveryRecipientKind } from '@aitown/shared';
import type { RouteContext } from './context.js';

export function registerDeliveryRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, requireAuthAccountId } = ctx;

  // === Town Delivery (淘金闪购) ===

  app.get('/api/delivery/menu', (_req, res) => {
    res.json({ ok: true, menu: DELIVERY_MENU });
  });

  app.get('/api/delivery/orders', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    res.json({
      ok: true,
      orders: db.listDeliveryOrdersForAccount(accId),
      pending: db.listUnacknowledgedDeliveriesForPlayer(accId),
    });
  });

  app.post('/api/delivery/orders', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const engine = options.getResidentEngine?.();
    if (!engine) {
      res.status(503).json({ ok: false, error: '骑手调度服务未就绪' });
      return;
    }
    try {
      const body = (req.body ?? {}) as {
        itemId?: unknown;
        recipientKind?: unknown;
        recipientId?: unknown;
        note?: unknown;
      };
      const recipientKind = String(body.recipientKind ?? '') as DeliveryRecipientKind;
      if (recipientKind !== 'player' && recipientKind !== 'resident') {
        res.status(400).json({ ok: false, error: '收件人类型无效' });
        return;
      }
      const order = engine.placeDeliveryOrder({
        orderedByKind: 'player',
        orderedById: accId,
        itemId: String(body.itemId ?? ''),
        recipientKind,
        recipientId: String(body.recipientId ?? ''),
        note: typeof body.note === 'string' ? body.note : '',
      });
      res.status(201).json({ ok: true, order });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '下单失败' });
    }
  });

  app.post('/api/delivery/ack', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    db.acknowledgeDeliveriesForPlayer(accId);
    res.json({ ok: true });
  });
}
