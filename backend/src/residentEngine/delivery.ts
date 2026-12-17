/** ResidentEngine — Food delivery: ordering, rider dispatch and completion. */
import type { ResidentEngine } from '../residentEngine.js';
import {
  DELIVERY_ARRIVE_RADIUS_PX,
  DELIVERY_DROPOFF_WAIT_MS,
  DELIVERY_NOTE_MAX_LEN,
  DELIVERY_PICKUP_WAIT_MS,
  DELIVERY_REPATH_DRIFT_PX,
  DELIVERY_REPATH_INTERVAL_MS,
  DELIVERY_TIMEOUT_MS,
  MAX_ACTIVE_ORDERS_PER_ACCOUNT,
  MAX_GLOBAL_ACTIVE_ORDERS,
  RIDER_RESIDENT_ID,
  findBuildingFloorAtPoint,
  getDeliveryMenuItem,
  hasResidentPhone,
  isRomanceEligible,
  type DeliveryMenuItem,
  type DeliveryOrder,
  type DeliveryRecipientKind,
} from '@aitown/shared';
import type { ResidentRuntime } from './helpers.js';

export const deliveryMethods = {
  /** Create a Town Delivery order (human or NPC self-order) and immediately dispatch rider if idle. */
  placeDeliveryOrder(this: ResidentEngine, params: {
    orderedByKind: 'player' | 'resident';
    orderedById: string;
    itemId: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    note?: string;
    nowMs?: number;
  }): DeliveryOrder {
    const item = getDeliveryMenuItem(params.itemId);
    if (!item) throw new Error('菜品不存在');

    const now = params.nowMs ?? Date.now();
    const cleanNote = String(params.note ?? '').trim().slice(0, DELIVERY_NOTE_MAX_LEN);

    let orderedByName = '';
    if (params.orderedByKind === 'player') {
      const acc = this.db.getAccountById(params.orderedById);
      if (!acc) throw new Error('下单账号不存在');
      orderedByName = acc.displayName;
      if (this.db.countActiveDeliveryOrdersByAccount(params.orderedById) >= MAX_ACTIVE_ORDERS_PER_ACCOUNT) {
        throw new Error(`每人同时最多下 ${MAX_ACTIVE_ORDERS_PER_ACCOUNT} 笔未完成外卖，等阿飞送完再点吧`);
      }
      if (this.db.countActiveDeliveryOrdersGlobal() >= MAX_GLOBAL_ACTIVE_ORDERS) {
        throw new Error('当前爆单啦，稍等阿飞送完一两单再下单');
      }
    } else {
      const res = this.residents.get(params.orderedById);
      if (!res) throw new Error('下单街坊不存在');
      if (this.db.countActiveDeliveryOrdersGlobal() > 1) {
        throw new Error('骑手忙碌，跳过街坊自点');
      }
      orderedByName = res.profile.nickname;
    }

    let recipientName = '';
    if (params.recipientKind === 'resident') {
      const target = this.residents.get(params.recipientId);
      if (!target) throw new Error('收件街坊不存在');
      recipientName = target.profile.nickname;
    } else {
      const acc = this.db.getAccountById(params.recipientId);
      if (!acc) throw new Error('收件居民不存在');
      recipientName = acc.displayName;
    }

    const order = this.db.insertDeliveryOrder({
      itemId: item.id,
      itemName: item.name,
      priceYuan: item.priceYuan,
      merchantName: item.merchantName,
      orderedByKind: params.orderedByKind,
      orderedById: params.orderedById,
      orderedByName,
      recipientKind: params.recipientKind,
      recipientId: params.recipientId,
      recipientName,
      note: cleanNote,
      createdAt: now,
    });
    this.hooks.onDeliveryUpdate?.(order);

    if (!this.activeDelivery) {
      this.startNextDelivery(now);
    }
    return this.db.getDeliveryOrder(order.id) ?? order;
  },

  resolvePickupPoint(this: ResidentEngine, item: DeliveryMenuItem): { x: number; y: number; floor: number; label: string } {
    if (item.pickupPropId) {
      const prop = this.map.props.find((p) => p.id === item.pickupPropId);
      if (prop) return { x: prop.x, y: prop.y, floor: prop.floor, label: item.merchantName };
    }
    if (item.pickupLandmarkId) {
      const lm = this.map.landmarks.find((l) => l.id === item.pickupLandmarkId);
      if (lm) return { x: lm.x, y: lm.y, floor: lm.floor, label: item.merchantName };
    }
    const fallback = this.map.landmarks[0];
    return { x: fallback?.x ?? 1998, y: fallback?.y ?? 1649, floor: fallback?.floor ?? 1, label: item.merchantName };
  },

  resolveRecipientTarget(this: ResidentEngine, order: DeliveryOrder): { x: number; y: number; floor: number } | null {
    if (order.recipientKind === 'resident') {
      const target = this.residents.get(order.recipientId);
      return target ? { x: target.x, y: target.y, floor: target.floor } : null;
    }
    const onlinePos = this.hooks.getPlayerPosition?.(order.recipientId);
    if (onlinePos) return { x: onlinePos.x, y: onlinePos.y, floor: onlinePos.floor };
    const acc = this.db.getAccountById(order.recipientId);
    return acc ? { x: acc.lastX, y: acc.lastY, floor: acc.lastFloor } : null;
  },

  planRiderToPoint(
    this: ResidentEngine,
    rider: ResidentRuntime,
    destX: number,
    destY: number,
    destFloor: number,
    activityLabel: string,
    areaName: string,
  ): void {
    this.releaseResidentSeat(rider);
    rider.pendingSlotId = null;
    rider.activityLabel = activityLabel;
    rider.areaName = areaName;
    const steps = this.navigator.planRoute(
      { x: rider.x, y: rider.y, floor: rider.floor },
      { x: destX, y: destY, floor: destFloor },
    );
    if (steps && steps.length > 0) {
      rider.route = [...steps];
      rider.waypoints = [];
      const first = rider.route.shift();
      if (first?.type === 'walk') rider.waypoints = [...first.waypoints];
      else if (first?.type === 'portal') rider.route.unshift(first);
      rider.moving = true;
    } else {
      rider.route = [];
      rider.waypoints = [];
      rider.moving = false;
    }
    const outdoor = rider.floor === 1 && !findBuildingFloorAtPoint(rider.x, rider.y, this.map);
    rider.vehicle = outdoor ? 'delivery_scooter' : null;
  },

  startNextDelivery(this: ResidentEngine, now: number): boolean {
    const rider = this.residents.get(RIDER_RESIDENT_ID);
    if (!rider) return false;
    const active = this.db.listActiveDeliveryOrders();
    const next = active[0];
    if (!next) {
      if (rider.vehicle) {
        rider.vehicle = null;
        return true;
      }
      return false;
    }
    const item = getDeliveryMenuItem(next.itemId);
    if (!item) {
      this.db.updateDeliveryOrderStatus(next.id, 'delivered', now);
      return false;
    }
    // Resume straight to delivering if already picked up prior to restart
    if (next.status === 'delivering') {
      const target = this.resolveRecipientTarget(next);
      if (!target) {
        this.completeDelivery(next, now);
        return true;
      }
      this.activeDelivery = {
        orderId: next.id,
        phase: 'delivering',
        phaseStartedAt: now,
        lastRepathAt: now,
        targetX: target.x,
        targetY: target.y,
        targetFloor: target.floor,
        waitUntil: 0,
      };
      this.planRiderToPoint(
        rider,
        target.x,
        target.y,
        target.floor,
        `配送给${next.recipientName}：${next.itemName}`,
        next.recipientName,
      );
      return true;
    }

    const updated = this.db.updateDeliveryOrderStatus(next.id, 'picking_up') ?? next;
    const pickup = this.resolvePickupPoint(item);
    this.activeDelivery = {
      orderId: updated.id,
      phase: 'picking_up',
      phaseStartedAt: now,
      lastRepathAt: now,
      targetX: pickup.x,
      targetY: pickup.y,
      targetFloor: pickup.floor,
      waitUntil: 0,
    };
    this.planRiderToPoint(
      rider,
      pickup.x,
      pickup.y,
      pickup.floor,
      `去${pickup.label}取餐：${item.name}`,
      pickup.label,
    );
    this.hooks.onDeliveryUpdate?.(updated);
    return true;
  },

  stepDeliveryDispatch(this: ResidentEngine, now: number): boolean {
    const rider = this.residents.get(RIDER_RESIDENT_ID);
    if (!rider) return false;

    if (!this.activeDelivery) {
      const outdoor = rider.floor === 1 && !findBuildingFloorAtPoint(rider.x, rider.y, this.map);
      const nextVehicle: 'delivery_scooter' | null = outdoor && rider.moving ? 'delivery_scooter' : null;
      let changed = false;
      if (rider.vehicle !== nextVehicle) {
        rider.vehicle = nextVehicle;
        changed = true;
      }
      if (this.db.countActiveDeliveryOrdersGlobal() > 0) {
        return this.startNextDelivery(now) || changed;
      }
      return changed;
    }

    const task = this.activeDelivery;
    const order = this.db.getDeliveryOrder(task.orderId);
    if (!order || order.status === 'delivered') {
      this.activeDelivery = null;
      return this.startNextDelivery(now);
    }

    // Update rider scooter visibility continuously (dismount indoors/upstairs or during pickup/dropoff wait)
    const outdoor = rider.floor === 1 && !findBuildingFloorAtPoint(rider.x, rider.y, this.map);
    const ridingPhase = task.phase === 'picking_up' || task.phase === 'delivering';
    const nextVehicle: 'delivery_scooter' | null = outdoor && ridingPhase ? 'delivery_scooter' : null;
    let dirty = false;
    if (rider.vehicle !== nextVehicle) {
      rider.vehicle = nextVehicle;
      dirty = true;
    }

    if (task.phase === 'picking_up') {
      const arrived =
        (rider.floor === task.targetFloor &&
          Math.hypot(rider.x - task.targetX, rider.y - task.targetY) <= DELIVERY_ARRIVE_RADIUS_PX) ||
        (rider.waypoints.length === 0 && rider.route.length === 0) ||
        now - task.phaseStartedAt >= DELIVERY_TIMEOUT_MS;
      if (arrived) {
        rider.route = [];
        rider.waypoints = [];
        rider.moving = false;
        rider.vehicle = null;
        rider.activityLabel = `在${order.merchantName}等出餐：${order.itemName}`;
        task.phase = 'waiting_pickup';
        task.waitUntil = now + DELIVERY_PICKUP_WAIT_MS;
        return true;
      }
      return dirty;
    }

    if (task.phase === 'waiting_pickup') {
      if (now < task.waitUntil) return dirty;
      const updated = this.db.updateDeliveryOrderStatus(order.id, 'delivering') ?? order;
      this.hooks.onDeliveryUpdate?.(updated);
      const target = this.resolveRecipientTarget(updated);
      if (!target) {
        this.completeDelivery(updated, now);
        return true;
      }
      task.phase = 'delivering';
      task.phaseStartedAt = now;
      task.lastRepathAt = now;
      task.targetX = target.x;
      task.targetY = target.y;
      task.targetFloor = target.floor;
      this.planRiderToPoint(
        rider,
        target.x,
        target.y,
        target.floor,
        `配送给${updated.recipientName}：${updated.itemName}`,
        updated.recipientName,
      );
      return true;
    }

    if (task.phase === 'waiting_dropoff') {
      if (now < task.waitUntil) return dirty;
      this.completeDelivery(order, now);
      return true;
    }

    // phase === 'delivering'
    const target = this.resolveRecipientTarget(order);
    if (!target) {
      this.completeDelivery(order, now);
      return true;
    }
    const distToTarget =
      rider.floor === target.floor ? Math.hypot(rider.x - target.x, rider.y - target.y) : Infinity;
    const arrived =
      distToTarget <= DELIVERY_ARRIVE_RADIUS_PX ||
      now - task.phaseStartedAt >= DELIVERY_TIMEOUT_MS ||
      (rider.waypoints.length === 0 && rider.route.length === 0 && now - task.phaseStartedAt >= 2000);
    if (arrived) {
      rider.route = [];
      rider.waypoints = [];
      rider.moving = false;
      rider.vehicle = null;
      const rIso = this.toMeters(rider.x, rider.y);
      const tIso = this.toMeters(target.x, target.y);
      if (Math.hypot(tIso.u - rIso.u, tIso.w - rIso.w) > 1e-4) {
        rider.yawRad = Math.atan2(tIso.u - rIso.u, tIso.w - rIso.w);
      }
      rider.activityLabel = `敲门送餐给${order.recipientName}：${order.itemName}`;
      task.phase = 'waiting_dropoff';
      task.waitUntil = now + DELIVERY_DROPOFF_WAIT_MS;
      return true;
    }

    // Dynamic target repath if moving recipient drifted >120px or switched floor
    if (now - task.lastRepathAt >= DELIVERY_REPATH_INTERVAL_MS) {
      task.lastRepathAt = now;
      const drift = Math.hypot(target.x - task.targetX, target.y - task.targetY);
      if (target.floor !== task.targetFloor || drift > DELIVERY_REPATH_DRIFT_PX) {
        task.targetX = target.x;
        task.targetY = target.y;
        task.targetFloor = target.floor;
        this.planRiderToPoint(
          rider,
          target.x,
          target.y,
          target.floor,
          `配送给${order.recipientName}：${order.itemName}`,
          order.recipientName,
        );
        return true;
      }
    }

    return dirty;
  },

  completeDelivery(this: ResidentEngine, order: DeliveryOrder, now: number): void {
    const rider = this.residents.get(RIDER_RESIDENT_ID);
    const done = this.db.updateDeliveryOrderStatus(order.id, 'delivered', now) ?? {
      ...order,
      status: 'delivered' as const,
      deliveredAt: now,
    };
    this.activeDelivery = null;

    const hour = Math.floor((this.minuteOfDay % 1440) / 60);
    const isLateNight = hour >= 23 || hour < 6;
    const noteSuffix = done.note ? `（备注：${done.note}）` : '';
    const senderTag =
      done.orderedByKind === done.recipientKind && done.orderedById === done.recipientId
        ? ''
        : `${done.orderedByName}给您点的，`;

    if (rider) {
      rider.route = [];
      rider.waypoints = [];
      rider.moving = false;
      rider.currentScheduleKey = '';
      rider.activityLabel = `送达${done.recipientName}的${done.itemName}`;
      const line = isLateNight
        ? `大晚上还点「${done.itemName}」啊，${senderTag}热乎送到了，给个五星好评哈！${noteSuffix}`
        : `您的淘金闪购「${done.itemName}」送到啦！${senderTag}刚出锅还热乎，慢用哈！${noteSuffix}`;
      this.hooks.onResidentSpeak({
        residentId: rider.profile.id,
        displayName: rider.profile.nickname,
        channel: 'nearby',
        floor: rider.floor,
        x: rider.x,
        y: rider.y,
        content: line,
      });
      rider.memory.addMemory({
        kind: 'event',
        summary: `把淘金闪购「${done.itemName}」送到了${done.recipientName}手边${done.note ? `，备注：${done.note}` : ''}`,
        importance: 5,
        createdAt: now,
      });
    }

    if (done.recipientKind === 'resident') {
      const target = this.residents.get(done.recipientId);
      if (target) {
        const isSelfOrder = done.orderedByKind === 'resident' && done.orderedById === target.profile.id;
        target.memory.updateLifeState({ mood: 'happy', moodUntilMs: now + 60 * 60_000 }, now);
        target.memory.addMemory({
          kind: 'event',
          summary: isSelfOrder
            ? `自己点了份淘金闪购「${done.itemName}」，骑手阿飞热乎送到手边，巴适得很`
            : `${done.orderedByName}在淘金闪购给我点了「${done.itemName}」${done.note ? `，还留了言「${done.note}」` : ''}，骑手阿飞刚送来`,
          importance: isSelfOrder ? 5 : 8,
          createdAt: now,
        });

        if (done.orderedByKind === 'player') {
          const sender = this.db.getAccountById(done.orderedById);
          const romanceEligible = Boolean(sender && isRomanceEligible(target.profile, sender.gender));
          const prevRomanceLabel = romanceEligible
            ? target.memory.getRomanceLabel(done.orderedById, now)
            : null;
          const romanceBoost = romanceEligible ? (done.note.trim() ? 9 : 6) : 0;
          target.memory.applyRelationshipDelta({
            targetId: done.orderedById,
            targetName: done.orderedByName,
            affinityDelta: 8,
            faceDelta: 4,
            addFavor: `请我吃了淘金闪购「${done.itemName}」`,
            romanceDelta: romanceBoost,
            sootheJealousy: romanceEligible,
            romanceNote: romanceEligible
              ? `专门给我点了「${done.itemName}」${done.note.trim() ? `，还留了句「${done.note.trim().slice(0, 24)}」` : ''}，挺贴心的`
              : undefined,
            nowMs: now,
          });
          this.hooks.onFamiliarityChange?.(
            done.orderedById,
            target.profile.id,
            target.memory.getFamiliarity(done.orderedById),
          );
          if (romanceEligible) {
            const nextRomanceLabel = target.memory.getRomanceLabel(done.orderedById, now);
            this.emitRomanceChangeIfNeeded(
              done.orderedById,
              target,
              prevRomanceLabel,
              nextRomanceLabel,
              false,
            );
            this.trackDeliveryMultiTimingSlip(
              done.orderedById,
              done.orderedByName,
              target,
              done.itemName,
              now,
            );
          }
        }

        if (!hasResidentPhone(target.profile)) {
          // Phoneless resident (e.g. Lele): cheerful in-world reaction only, no WeChat DM
          this.hooks.onResidentSpeak({
            residentId: target.profile.id,
            displayName: target.profile.nickname,
            channel: 'nearby',
            floor: target.floor,
            x: target.x,
            y: target.y,
            content: `哇！是香喷喷的${done.itemName}！谢谢${isSelfOrder ? '阿飞哥哥' : done.orderedByName}，我最喜欢吃这个啦！`,
          });
        } else if (done.orderedByKind === 'player') {
          this.hooks.onResidentSpeak({
            residentId: target.profile.id,
            displayName: target.profile.nickname,
            channel: 'nearby',
            floor: target.floor,
            x: target.x,
            y: target.y,
            content: `哎呀谢谢${done.orderedByName}给我点的${done.itemName}，阿飞刚送到还热乎着呢！`,
          });
          const dm = this.db.ensureDmThread(done.orderedById, target.profile.id);
          const thankMsg = this.db.savePhoneMessage({
            threadId: dm.id,
            senderKind: 'resident',
            senderId: target.profile.id,
            senderName: target.profile.nickname,
            content: done.note
              ? `刚收到阿飞送来的「${done.itemName}」啦！看到你写的「${done.note}」，太有心咯，谢谢${done.orderedByName}！`
              : `刚收到阿飞送来的「${done.itemName}」啦！还热乎着呢，谢谢${done.orderedByName}这么客气！`,
          });
          this.hooks.onPhoneMessage?.(thankMsg, [done.orderedById]);
        } else {
          this.hooks.onResidentSpeak({
            residentId: target.profile.id,
            displayName: target.profile.nickname,
            channel: 'nearby',
            floor: target.floor,
            x: target.x,
            y: target.y,
            content: `谢啦阿飞！刚好饿了，这会儿吃份${done.itemName}正巴适。`,
          });
        }
      }
    } else if (done.recipientKind === 'player') {
      this.hooks.onDeliveryReceived?.(done.recipientId, {
        order: done,
        isSelf: done.orderedByKind === 'player' && done.orderedById === done.recipientId,
      });
    }

    this.hooks.onDeliveryUpdate?.(done);
    this.startNextDelivery(now);
  },
};
