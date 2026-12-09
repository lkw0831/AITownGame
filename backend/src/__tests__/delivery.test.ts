import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DELIVERY_DROPOFF_WAIT_MS,
  DELIVERY_MENU,
  DELIVERY_NOTE_MAX_LEN,
  DELIVERY_PICKUP_WAIT_MS,
  MAX_ACTIVE_ORDERS_PER_ACCOUNT,
  RIDER_RESIDENT_ID,
  createDefaultTownMap,
  type DeliveryOrder,
  type PhoneMessage,
} from '@aitown/shared';
import { createTownServer } from '../app.js';
import { TownDatabase } from '../db.js';
import { ResidentEngine } from '../residentEngine.js';

const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aitown-delivery-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Town Delivery (淘金闪购) & Rider Resident (陆飞)', () => {
  it('delivers NPC order end-to-end: scooter outdoors, mood/memory/favor + WeChat thank-you, no DM for res_lele', async () => {
    const dir = await makeTempDir();
    const db = new TownDatabase(dir, { authSecret: 'test-secret' });
    const alice = db.registerAccount({
      username: 'alice',
      password: 'pass1234',
      displayName: '阿丽',
      gender: 'female',
      spawnX: 1998,
      spawnY: 1649,
      spawnFloor: 1,
    });
    const spoken: Array<{ residentId: string; content: string }> = [];
    const phoneMsgs: Array<{ msg: PhoneMessage; targets: string[] | null }> = [];
    const updates: DeliveryOrder[] = [];

    const engine = new ResidentEngine({
      dataDir: dir,
      db,
      initialMap: createDefaultTownMap(),
      disableTimers: true,
      hooks: {
        findFreeSlot: () => null,
        acquireSlot: () => null,
        releaseSlot: () => undefined,
        onResidentsDirty: () => undefined,
        onClockTick: () => undefined,
        onResidentSpeak: (p) => spoken.push({ residentId: p.residentId, content: p.content }),
        onPhoneMessage: (msg, targets) => phoneMsgs.push({ msg, targets }),
        onDeliveryUpdate: (o) => updates.push(o),
      },
    });
    engine.setOnlineHumanCount(1);

    const longNote = '加多一点肉松奶油不要香菜'.repeat(5);
    const t0 = Date.now();
    const order = engine.placeDeliveryOrder({
      orderedByKind: 'player',
      orderedById: alice.id,
      itemId: 'egg_waffle',
      recipientKind: 'resident',
      recipientId: 'res_wang_laoban',
      note: longNote,
      nowMs: t0,
    });

    expect(order.note.length).toBe(DELIVERY_NOTE_MAX_LEN);
    expect(order.status).toBe('picking_up');

    // Rider mounts delivery_scooter outdoors, waits >=15s at pickup, and stays >=7s at dropoff
    let sawScooter = false;
    let pickupWaitStartAt: number | null = null;
    let deliveringStartAt: number | null = null;
    let dropoffWaitStartAt: number | null = null;
    let deliveredAt: number | null = null;
    let now = t0;
    for (let i = 0; i < 600; i++) {
      now += 250;
      engine.step(now);
      const riderSnap = engine.getSnapshots().find((s) => s.residentId === RIDER_RESIDENT_ID);
      const curOrder = db.getDeliveryOrder(order.id);
      if (riderSnap?.vehicle === 'delivery_scooter') sawScooter = true;
      if (pickupWaitStartAt === null && riderSnap?.activityLabel.includes('等出餐')) {
        pickupWaitStartAt = now;
        expect(riderSnap.vehicle).toBeNull();
      }
      if (deliveringStartAt === null && curOrder?.status === 'delivering') {
        deliveringStartAt = now;
      }
      if (dropoffWaitStartAt === null && riderSnap?.activityLabel.includes('敲门送餐')) {
        dropoffWaitStartAt = now;
        expect(riderSnap.vehicle).toBeNull();
      }
      if (curOrder?.status === 'delivered') {
        deliveredAt = now;
        break;
      }
    }

    expect(sawScooter).toBe(true);
    expect(pickupWaitStartAt).not.toBeNull();
    expect(deliveringStartAt).not.toBeNull();
    expect(deliveringStartAt! - pickupWaitStartAt!).toBeGreaterThanOrEqual(DELIVERY_PICKUP_WAIT_MS);
    expect(dropoffWaitStartAt).not.toBeNull();
    expect(deliveredAt).not.toBeNull();
    expect(deliveredAt! - dropoffWaitStartAt!).toBeGreaterThanOrEqual(DELIVERY_DROPOFF_WAIT_MS);
    expect(db.getDeliveryOrder(order.id)?.status).toBe('delivered');
    expect(updates.some((u) => u.id === order.id && u.status === 'delivering')).toBe(true);
    expect(updates.some((u) => u.id === order.id && u.status === 'delivered')).toBe(true);

    // Recipient 王老板 gets happy mood, favor, memory, and sends WeChat thank-you DM
    const wangMem = engine.getMemoryStore('res_wang_laoban')!;
    expect(wangMem.getLifeState(now).mood).toBe('happy');
    const rel = wangMem.getRelationship(alice.id, alice.displayName);
    expect(rel.affinity).toBeGreaterThan(0);
    expect(rel.favors.some((f) => f.includes('成都蛋烘糕'))).toBe(true);
    expect(
      phoneMsgs.some((p) => p.msg.senderId === 'res_wang_laoban' && p.msg.content.includes('成都蛋烘糕')),
    ).toBe(true);

    // Ordering for phoneless child res_lele: cheerful speech + memory, NO WeChat DM
    const dmCountBeforeLele = phoneMsgs.length;
    const leleOrder = engine.placeDeliveryOrder({
      orderedByKind: 'player',
      orderedById: alice.id,
      itemId: 'bingfen',
      recipientKind: 'resident',
      recipientId: 'res_lele',
      nowMs: now,
    });
    for (let i = 0; i < 600; i++) {
      now += 250;
      engine.step(now);
      if (db.getDeliveryOrder(leleOrder.id)?.status === 'delivered') break;
    }
    expect(db.getDeliveryOrder(leleOrder.id)?.status).toBe('delivered');
    expect(spoken.some((s) => s.residentId === 'res_lele' && s.content.includes('手搓红糖冰粉'))).toBe(true);
    expect(phoneMsgs.length).toBe(dmCountBeforeLele);

    engine.close();
    db.close();
  });

  it('prioritizes human orders ahead of NPC self-orders, enforces per-account cap, and delivers offline players with unread persistence', async () => {
    const dir = await makeTempDir();
    const db = new TownDatabase(dir, { authSecret: 'test-secret' });
    const alice = db.registerAccount({
      username: 'alice',
      password: 'pass1234',
      displayName: '阿丽',
      gender: 'female',
      spawnX: 1998,
      spawnY: 1649,
      spawnFloor: 1,
    });
    const bob = db.registerAccount({
      username: 'bob',
      password: 'pass1234',
      displayName: '小波',
      gender: 'male',
      spawnX: 1980,
      spawnY: 1650,
      spawnFloor: 1,
    });
    db.saveAccountPosition(bob.id, 1980, 1650, 1);

    const engine = new ResidentEngine({
      dataDir: dir,
      db,
      initialMap: createDefaultTownMap(),
      disableTimers: true,
      hooks: {
        findFreeSlot: () => null,
        acquireSlot: () => null,
        releaseSlot: () => undefined,
        onResidentsDirty: () => undefined,
        onClockTick: () => undefined,
        onResidentSpeak: () => undefined,
        getPlayerPosition: () => null, // Bob is offline
      },
    });
    engine.setOnlineHumanCount(1);

    const t0 = Date.now();
    // First order (NPC self-order) starts picking_up immediately
    const npcOrder = engine.placeDeliveryOrder({
      orderedByKind: 'resident',
      orderedById: 'res_chen_hao',
      itemId: 'jasmine_tea',
      recipientKind: 'resident',
      recipientId: 'res_chen_hao',
      nowMs: t0,
    });
    // Another NPC self-order while queue == 1 is allowed -> queued
    const npcQueued = engine.placeDeliveryOrder({
      orderedByKind: 'resident',
      orderedById: 'res_lin_xiaoyu',
      itemId: 'fresh_cake',
      recipientKind: 'resident',
      recipientId: 'res_lin_xiaoyu',
      nowMs: t0 + 10,
    });
    // Human orders placed after npcQueued should jump ahead of npcQueued in active queue
    const humanForBob = engine.placeDeliveryOrder({
      orderedByKind: 'player',
      orderedById: alice.id,
      itemId: 'chuanchuan',
      recipientKind: 'player',
      recipientId: bob.id,
      note: '给你留的夜宵',
      nowMs: t0 + 20,
    });
    const humanSecond = engine.placeDeliveryOrder({
      orderedByKind: 'player',
      orderedById: alice.id,
      itemId: 'egg_waffle',
      recipientKind: 'player',
      recipientId: alice.id,
      nowMs: t0 + 30,
    });

    // 3rd active order by same account rejected (MAX_ACTIVE_ORDERS_PER_ACCOUNT = 2)
    expect(MAX_ACTIVE_ORDERS_PER_ACCOUNT).toBe(2);
    expect(() =>
      engine.placeDeliveryOrder({
        orderedByKind: 'player',
        orderedById: alice.id,
        itemId: 'bingfen',
        recipientKind: 'player',
        recipientId: alice.id,
        nowMs: t0 + 40,
      }),
    ).toThrow(/最多下 2 笔/);

    const queue = db.listActiveDeliveryOrders();
    expect(queue[0].id).toBe(npcOrder.id); // already picking_up
    expect(queue[1].id).toBe(humanForBob.id); // human jumped ahead of npcQueued!
    expect(queue[2].id).toBe(humanSecond.id);
    expect(queue[3].id).toBe(npcQueued.id);

    // Advance until humanForBob is delivered to offline Bob
    let now = t0 + 100;
    for (let i = 0; i < 1200; i++) {
      now += 250;
      engine.step(now);
      if (db.getDeliveryOrder(humanForBob.id)?.status === 'delivered') break;
    }
    expect(db.getDeliveryOrder(humanForBob.id)?.status).toBe('delivered');
    const unreadBob = db.listUnacknowledgedDeliveriesForPlayer(bob.id);
    expect(unreadBob).toHaveLength(1);
    expect(unreadBob[0].itemId).toBe('chuanchuan');
    expect(unreadBob[0].note).toBe('给你留的夜宵');

    db.acknowledgeDeliveriesForPlayer(bob.id);
    expect(db.listUnacknowledgedDeliveriesForPlayer(bob.id)).toHaveLength(0);

    engine.close();
    db.close();
  });

  it('serves Town Delivery HTTP API endpoints with auth and validation', async () => {
    const dir = await makeTempDir();
    const server = await createTownServer({
      dataDir: dir,
      authSecret: 'test-secret',
      disableResidentTimers: true,
    });
    await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.httpServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const menuRes = await fetch(`${baseUrl}/api/delivery/menu`);
      const menuBody = (await menuRes.json()) as { ok: boolean; menu: typeof DELIVERY_MENU };
      expect(menuRes.status).toBe(200);
      expect(menuBody.menu).toHaveLength(5);

      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'foodie', password: 'password123', displayName: '干饭人', gender: 'male' }),
      });
      const reg = (await regRes.json()) as { token: string; account: { id: string } };
      expect(regRes.status).toBe(201);

      const orderRes = await fetch(`${baseUrl}/api/delivery/orders`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${reg.token}`,
        },
        body: JSON.stringify({
          itemId: 'egg_waffle',
          recipientKind: 'player',
          recipientId: reg.account.id,
          note: '少糖谢谢',
        }),
      });
      const orderBody = (await orderRes.json()) as { ok: boolean; order: DeliveryOrder; error?: string };
      expect(orderRes.status, JSON.stringify(orderBody)).toBe(201);
      expect(orderBody.order.itemId).toBe('egg_waffle');

      const listRes = await fetch(`${baseUrl}/api/delivery/orders`, {
        headers: { authorization: `Bearer ${reg.token}` },
      });
      const listBody = (await listRes.json()) as { ok: boolean; orders: DeliveryOrder[] };
      expect(listBody.orders.some((o) => o.id === orderBody.order.id)).toBe(true);

      const ackRes = await fetch(`${baseUrl}/api/delivery/ack`, {
        method: 'POST',
        headers: { authorization: `Bearer ${reg.token}` },
      });
      expect(ackRes.status).toBe(200);
    } finally {
      await server.close();
    }
  });
});
