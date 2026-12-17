/** ResidentEngine — Movement: action slots, walking/path planning, seats, following and agent action execution. */
import type { ResidentEngine } from '../residentEngine.js';
import {
  DIORAMA_INDOORS_LANDMARK_IDS,
  RIDER_RESIDENT_ID,
  resolveResidentLandmark,
  type Point,
  type ResidentGestureKind,
  type RouteStep,
} from '@aitown/shared';
import type { ResidentMicroAction } from '../llmClient.js';
import {
  GESTURE_DURATION_MS,
  WALK_CHASE_REPATH_INTERVAL_MS,
  WALK_CHASE_STOP_LOSS_M,
  canPreemptSlot,
  type ActionSlotKind,
  type TrackedWalkState,
  type WalkArrivalOutcome,
} from '../actionRunner.js';
import { isSightBlocked } from '../residentVision.js';
import type { ResidentRuntime } from './helpers.js';

export const movementMethods = {
  acquireActionSlot(this: ResidentEngine, r: ResidentRuntime, slot: ActionSlotKind): boolean {
    if (!canPreemptSlot(r.actionSlot, slot)) return false;
    r.actionSlot = slot;
    return true;
  },

  releaseActionSlot(this: ResidentEngine, r: ResidentRuntime, slot: ActionSlotKind): void {
    if (r.actionSlot === slot) {
      r.actionSlot = r.followAccountId ? 'follow' : null;
    }
  },

  triggerGesture(this: ResidentEngine, r: ResidentRuntime, kind: ResidentGestureKind, now = Date.now()): void {
    r.gestureSeq += 1;
    r.gesture = { kind, seq: r.gestureSeq };
    r.gestureUntilMs = now + GESTURE_DURATION_MS;
    const label = kind === 'nod' ? '点了点头' : kind === 'wave' ? '招了招手' : '摇了摇头';
    this.pushLastAction(r, label);
    this.hooks.onResidentsDirty();
  },

  facePoint(this: ResidentEngine, r: ResidentRuntime, x: number, y: number): void {
    if (r.seatSlotId) return;
    const from = this.toMeters(r.x, r.y);
    const to = this.toMeters(x, y);
    if (Math.hypot(to.u - from.u, to.w - from.w) > 1e-4) {
      r.yawRad = Math.atan2(to.u - from.u, to.w - from.w);
    }
  },

  cancelActiveWalk(this: ResidentEngine, r: ResidentRuntime, reason: string): void {
    const walk = r.activeWalk;
    if (!walk) return;
    r.activeWalk = null;
    r.route = [];
    r.waypoints = [];
    r.moving = false;
    r.hurrying = false;
    if (reason) this.pushLastAction(r, reason);
    walk.resolve?.({ arrived: false, reason });
    this.hooks.onResidentsDirty();
  },

  finishActiveWalk(this: ResidentEngine, r: ResidentRuntime): void {
    const walk = r.activeWalk;
    if (!walk) return;
    r.activeWalk = null;
    const note = `走到${walk.targetName}`;
    this.pushLastAction(r, note);
    if (walk.kind === 'player' && walk.targetId) {
      const pos = this.hooks.getPlayerPosition?.(walk.targetId);
      if (pos?.online && pos.floor === r.floor) this.facePoint(r, pos.x, pos.y);
    }
    walk.resolve?.({ arrived: true, reason: note });
  },

  resolveActionTarget(
    this: ResidentEngine,
    targetRaw: string | undefined,
    speaker?: { accountId: string; displayName: string; x: number; y: number; floor: number } | null,
  ):
    | { kind: 'player'; id: string; name: string; x: number; y: number; floor: number }
    | { kind: 'resident'; id: string; name: string; x: number; y: number; floor: number }
    | { kind: 'landmark'; id: string; name: string; x: number; y: number; floor: number }
    | null {
    const raw = (targetRaw ?? '').trim();
    if (!raw || raw === 'player' || raw === '对方' || raw === '真人' || (speaker && raw === speaker.displayName)) {
      if (!speaker) return null;
      const live = this.hooks.getPlayerPosition?.(speaker.accountId);
      return {
        kind: 'player',
        id: speaker.accountId,
        name: speaker.displayName,
        x: live?.online ? live.x : speaker.x,
        y: live?.online ? live.y : speaker.y,
        floor: live?.online ? live.floor : speaker.floor,
      };
    }
    const targetRes = Array.from(this.residents.values()).find(
      (o) => o.profile.nickname === raw || o.profile.name === raw || o.profile.id === raw,
    );
    if (targetRes) {
      return {
        kind: 'resident',
        id: targetRes.profile.id,
        name: targetRes.profile.nickname,
        x: targetRes.x,
        y: targetRes.y,
        floor: targetRes.floor,
      };
    }
    const lm = resolveResidentLandmark(raw, this.map);
    if (lm) {
      return {
        kind: 'landmark',
        id: lm.id,
        name: lm.name,
        x: lm.x,
        y: lm.y,
        floor: lm.floor,
      };
    }
    return null;
  },

  isBuildingBetween(this: ResidentEngine, ax: number, ay: number, bx: number, by: number): boolean {
    return isSightBlocked(this.toMeters(ax, ay), this.toMeters(bx, by), this.visionBlockers);
  },

  lastWalkWaypoint(this: ResidentEngine, steps: RouteStep[] | null, fallback: Point): Point {
    if (!steps) return fallback;
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (s.type === 'walk' && s.waypoints.length > 0) {
        return s.waypoints[s.waypoints.length - 1];
      }
    }
    return fallback;
  },

  /**
   * Plan a tracked walk with moving-target stop-loss (Q9) and optional arrival promise (used by
   * `walk_and_observe` and pre-speech `walkTo(player)`).
   */
  startTrackedWalk(
    this: ResidentEngine,
    r: ResidentRuntime,
    target: { kind: 'player' | 'resident' | 'landmark'; id: string; name: string; x: number; y: number; floor: number },
    opts: { maxDistM?: number; stopLossM?: number; awaitArrival?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<WalkArrivalOutcome> {
    const ppm = this.pxPerMeter();
    if (target.floor !== r.floor) {
      return Promise.resolve({ arrived: false, reason: `${target.name}不在同一楼层` });
    }
    const distM = Math.hypot(target.x - r.x, target.y - r.y) / ppm;
    if (opts.maxDistM && distM > opts.maxDistM) {
      return Promise.resolve({
        arrived: false,
        reason: `离${target.name}约${Math.round(distM)}m（超过${opts.maxDistM}m）`,
      });
    }
    if (distM <= 2.4 && !this.isBuildingBetween(r.x, r.y, target.x, target.y)) {
      this.facePoint(r, target.x, target.y);
      this.pushLastAction(r, `就在${target.name}附近`);
      this.hooks.onResidentsDirty();
      return Promise.resolve({ arrived: true, reason: `就在${target.name}身边` });
    }

    if (r.activeWalk) {
      this.cancelActiveWalk(r, '');
    }

    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;
    r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, Date.now() + 2 * 60_000);

    const spot = this.pickZoneSpot(r, target.x, target.y, target.floor, 1.4 * ppm, 2.6 * ppm);
    const steps =
      spot.steps ??
      this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: target.x, y: target.y, floor: target.floor },
        80,
      ) ??
      this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: target.x, y: target.y, floor: target.floor },
        240,
      );
    if (!steps || steps.length === 0) {
      return Promise.resolve({ arrived: false, reason: `暂时绕不过去${target.name}` });
    }

    const endPt = this.lastWalkWaypoint(steps, spot.steps ? { x: spot.x, y: spot.y } : target);
    r.destX = endPt.x;
    r.destY = endPt.y;
    r.hurrying = distM > 14;
    if (target.kind === 'landmark') {
      r.areaName = target.name;
      r.currentLandmarkId = target.id;
    }
    this.applyPlannedSteps(r, steps);
    this.hooks.onResidentsDirty();

    const walkState: TrackedWalkState = {
      kind: target.kind,
      targetId: target.id,
      targetName: target.name,
      floor: target.floor,
      destX: r.destX,
      destY: r.destY,
      lastRepathAt: Date.now(),
      awaitingPromise: Boolean(opts.awaitArrival),
      stopLossM: opts.stopLossM,
    };
    r.activeWalk = walkState;

    if (!opts.awaitArrival) {
      return Promise.resolve({ arrived: true, reason: `正走向${target.name}` });
    }

    return new Promise<WalkArrivalOutcome>((resolve) => {
      let settled = false;
      const done = (outcome: WalkArrivalOutcome) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      const onAbort = () => {
        if (r.activeWalk === walkState) {
          this.cancelActiveWalk(r, '走动被打断停下了');
        }
        done({ arrived: false, reason: '走动被打断停下了' });
      };
      walkState.resolve = done;
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const timer =
        opts.timeoutMs && opts.timeoutMs > 0
          ? setTimeout(() => {
              if (r.activeWalk === walkState) {
                this.cancelActiveWalk(r, `走向${target.name}超时停下了`);
              }
              done({ arrived: false, reason: `走向${target.name}超时停下了` });
            }, opts.timeoutMs)
          : null;
    });
  },

  /** Moving-target stop-loss tick (Q9): repaths every 1.2s, aborts if player > 20m / floor changed / offline. */
  updateTrackedWalks(this: ResidentEngine, now: number): void {
    const ppm = this.pxPerMeter();
    for (const r of this.residents.values()) {
      const walk = r.activeWalk;
      if (!walk || walk.kind !== 'player' || !walk.targetId) continue;
      if (now - walk.lastRepathAt < WALK_CHASE_REPATH_INTERVAL_MS) continue;
      walk.lastRepathAt = now;

      const pos = this.hooks.getPlayerPosition?.(walk.targetId);
      if (!pos?.online || pos.floor !== r.floor) {
        this.cancelActiveWalk(r, '刚走过去对方已经走远了');
        continue;
      }
      const distM = Math.hypot(pos.x - r.x, pos.y - r.y) / ppm;
      const stopLossM = walk.stopLossM ?? WALK_CHASE_STOP_LOSS_M;
      if (stopLossM > 0 && distM > stopLossM) {
        this.cancelActiveWalk(r, '刚走过去对方已经走远了');
        continue;
      }
      if (distM <= 2.4 && !this.isBuildingBetween(r.x, r.y, pos.x, pos.y)) {
        r.route = [];
        r.waypoints = [];
        r.moving = false;
        r.hurrying = false;
        this.finishActiveWalk(r);
        this.hooks.onResidentsDirty();
        continue;
      }
      const driftM = Math.hypot(pos.x - walk.destX, pos.y - walk.destY) / ppm;
      const destBlocked = this.isBuildingBetween(walk.destX, walk.destY, pos.x, pos.y);
      if (driftM > 2.2 || destBlocked) {
        const spot = this.pickZoneSpot(r, pos.x, pos.y, pos.floor, 1.4 * ppm, 2.4 * ppm);
        const steps =
          spot.steps ??
          this.navigator.planRoute(
            { x: r.x, y: r.y, floor: r.floor },
            { x: pos.x, y: pos.y, floor: pos.floor },
            80,
          ) ??
          this.navigator.planRoute(
            { x: r.x, y: r.y, floor: r.floor },
            { x: pos.x, y: pos.y, floor: pos.floor },
            240,
          );
        if (steps && steps.length > 0) {
          const endPt = this.lastWalkWaypoint(steps, spot.steps ? { x: spot.x, y: spot.y } : pos);
          if (Math.hypot(endPt.x - r.x, endPt.y - r.y) >= 0.5 * ppm) {
            walk.destX = endPt.x;
            walk.destY = endPt.y;
            r.destX = walk.destX;
            r.destY = walk.destY;
            this.applyPlannedSteps(r, steps);
            this.hooks.onResidentsDirty();
            continue;
          }
        }
      }
      if (!r.moving && r.waypoints.length === 0 && r.route.length === 0) {
        this.finishActiveWalk(r);
        this.hooks.onResidentsDirty();
      }
    }
  },

  /** Execute ordered lightweight actions emitted by `perform_turn` or autonomous salience decisions. */
  executeAgentActions(
    this: ResidentEngine,
    r: ResidentRuntime,
    actions: ResidentMicroAction[] | undefined,
    opts: {
      channel: 'face' | 'phone' | 'autonomous';
      speaker?: { accountId: string; displayName: string; x: number; y: number; floor: number } | null;
      now: number;
      skipWalkTo?: boolean;
    },
  ): void {
    if (!actions || actions.length === 0) return;
    for (const act of actions) {
      if (opts.channel === 'phone' && act.type !== 'walkTo') {
        // Phone channel disables face-to-face stop/turn/gesture/sit (Q4)
        continue;
      }
      if (act.type === 'stop') {
        this.cancelActiveWalk(r, '');
        r.route = [];
        r.waypoints = [];
        r.moving = false;
        r.hurrying = false;
        this.pushLastAction(r, '停下了脚步');
        this.hooks.onResidentsDirty();
      } else if (act.type === 'turn') {
        const target = this.resolveActionTarget(act.target, opts.speaker);
        if (target && target.floor === r.floor) {
          this.facePoint(r, target.x, target.y);
          this.pushLastAction(r, `转身面向${target.name}`);
          this.hooks.onResidentsDirty();
        }
      } else if (act.type === 'gesture' && act.gesture) {
        this.triggerGesture(r, act.gesture, opts.now);
      } else if (act.type === 'sit') {
        const targetLm = act.target ? resolveResidentLandmark(act.target, this.map) : null;
        const slot = this.hooks.findFreeSlot(
          targetLm?.id ?? r.currentLandmarkId,
          targetLm?.floor ?? r.floor,
          targetLm?.x ?? r.x,
          targetLm?.y ?? r.y,
        );
        if (slot) {
          const distM = Math.hypot(slot.x - r.x, slot.y - r.y) / this.pxPerMeter();
          if (distM <= 3.5 && slot.floor === r.floor) {
            this.releaseResidentSeat(r);
            const acquired = this.hooks.acquireSlot(slot.id, r.profile.id);
            if (acquired) {
              r.seatSlotId = acquired.id;
              r.x = acquired.x;
              r.y = acquired.y;
              r.yawRad = acquired.yawRad;
              r.moving = false;
              this.pushLastAction(r, '找了张凳子坐下');
              this.hooks.onResidentsDirty();
            }
          } else {
            this.planResidentDestination(r, targetLm?.id ?? r.currentLandmarkId, r.activityLabel, slot.id);
            this.pushLastAction(r, '过去找座坐下');
          }
        }
      } else if (act.type === 'walkTo' && !opts.skipWalkTo) {
        const target = this.resolveActionTarget(act.target, opts.speaker);
        if (target) {
          if (target.kind === 'landmark') {
            this.planResidentDestination(r, target.id, `去${target.name}`);
            this.pushLastAction(r, `动身去${target.name}`);
          } else {
            void this.startTrackedWalk(r, target, {
              awaitArrival: false,
              stopLossM: opts.channel === 'phone' ? 0 : undefined,
            });
          }
        }
      }
    }
  },

  knockResidentOutdoors(this: ResidentEngine, residentId: string, playerName: string): { ok: boolean; message?: string; error?: string } {
    const r = this.residents.get(residentId);
    if (!r) return { ok: false, error: '未找到该街坊' };
    const now = Date.now();
    r.summonedOutdoorsUntilMs = now + 5 * 60_000;
    this.markHumanActivity(now);
    const greet = r.profile.age >= 50
      ? `来喽来喽，${playerName}哇，稍等我披件衣裳就出来摆！`
      : `来了来了！${playerName}你等我两秒，马上推门出来！`;
    this.hooks.onResidentSpeak({
      residentId: r.profile.id,
      displayName: r.profile.nickname,
      channel: 'nearby',
      floor: r.floor,
      x: r.x,
      y: r.y,
      content: greet,
    });
    this.hooks.onResidentsDirty();
    return { ok: true, message: `已敲门叫出${r.profile.nickname}` };
  },

  releaseResidentSeat(this: ResidentEngine, r: ResidentRuntime): void {
    if (!r.seatSlotId) return;
    this.hooks.releaseSlot(r.seatSlotId, r.profile.id);
    r.seatSlotId = null;
  },

  applyPlannedSteps(this: ResidentEngine, r: ResidentRuntime, steps: RouteStep[] | null): boolean {
    if (steps && steps.length > 0) {
      r.route = [...steps];
      r.waypoints = [];
      const first = r.route.shift();
      if (first?.type === 'walk') r.waypoints = [...first.waypoints];
      else if (first?.type === 'portal') r.route.unshift(first);
      r.moving = true;
      return true;
    }
    r.route = [];
    r.waypoints = [];
    r.moving = false;
    return false;
  },

  planResidentDestination(
    this: ResidentEngine,
    r: ResidentRuntime,
    landmarkId: string,
    activityLabel: string,
    preferSlotPrefix?: string,
  ): void {
    const lm = this.map.landmarks.find((l) => l.id === landmarkId);
    if (!lm) return;

    this.releaseResidentSeat(r);
    r.actionPose = null;
    const candidateSlot = this.hooks.findFreeSlot(
      preferSlotPrefix ?? lm.id,
      lm.floor,
      lm.x,
      lm.y,
    );

    const ppm = this.pxPerMeter();
    const zone = { x: lm.x, y: lm.y, floor: lm.floor, radiusPx: 5 * ppm };
    let destX = lm.x;
    let destY = lm.y;
    let pendingSlotId: string | null = null;
    let steps: RouteStep[] | null = null;

    if (candidateSlot) {
      destX = candidateSlot.x;
      destY = candidateSlot.y;
      pendingSlotId = candidateSlot.id;
      steps = this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: destX, y: destY, floor: lm.floor },
      );
    } else {
      // 没有空座位：落点随机撒在地标周围 1.2~5m 的区域里，并避开其它街坊
      const spot = this.pickZoneSpot(r, lm.x, lm.y, lm.floor, 1.2 * ppm, zone.radiusPx);
      destX = spot.x;
      destY = spot.y;
      steps = spot.steps;
    }
    if (!steps) {
      // 座位被挡或随机落点不可达时退回地标中心
      steps = this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: lm.x, y: lm.y, floor: lm.floor },
        360,
      );
      pendingSlotId = null;
      destX = lm.x;
      destY = lm.y;
    }

    r.activityLabel = activityLabel;
    r.areaName = lm.name;
    r.currentLandmarkId = lm.id;
    r.pendingSlotId = pendingSlotId;
    r.zone = pendingSlotId ? null : zone;
    r.destX = destX;
    r.destY = destY;
    r.nextStrollAt = Date.now() + 5_000 + Math.random() * 6_000;

    if (!this.applyPlannedSteps(r, steps)) {
      this.trySitAtPendingSlot(r);
    }
    this.hooks.onResidentsDirty();
  },

  /** 在目标点周围随机挑一个能走到、不被楼挡住、且不与其它街坊挤在一起的落点 */
  pickZoneSpot(
    this: ResidentEngine,
    r: ResidentRuntime,
    cx: number,
    cy: number,
    floor: number,
    minRadiusPx: number,
    maxRadiusPx: number,
  ): { x: number; y: number; steps: RouteStep[] | null } {
    const spacingPx = 1.5 * this.pxPerMeter();
    const grid = this.navigator.getGrid(floor);
    const baseAngle = Math.random() * Math.PI * 2;
    for (let i = 0; i < 8; i++) {
      const angle = baseAngle + (i * Math.PI) / 4;
      const radius = minRadiusPx + Math.random() * Math.max(0, maxRadiusPx - minRadiusPx);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      if (grid) {
        const cell = grid.worldToCell(x, y);
        if (!grid.isCellWalkable(cell.c, cell.r)) continue;
      }
      if (this.isBuildingBetween(x, y, cx, cy)) continue;
      if (!this.isSpotFree(x, y, floor, r.profile.id, spacingPx)) continue;
      const steps = this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x, y, floor },
        0,
      );
      if (steps && steps.length > 0) {
        const endPt = this.lastWalkWaypoint(steps, { x, y });
        return { x: endPt.x, y: endPt.y, steps };
      }
    }
    return { x: cx, y: cy, steps: null };
  },

  isSpotFree(
    this: ResidentEngine,
    x: number,
    y: number,
    floor: number,
    selfId: string,
    spacingPx: number,
  ): boolean {
    for (const o of this.residents.values()) {
      if (o.profile.id === selfId || o.floor !== floor) continue;
      if (Math.hypot(o.x - x, o.y - y) < spacingPx) return false;
      if (Math.hypot(o.destX - x, o.destY - y) < spacingPx) return false;
    }
    return true;
  },

  planResidentToPoint(
    this: ResidentEngine,
    r: ResidentRuntime,
    dest: { x: number; y: number; floor: number },
    areaName: string,
    activityLabel: string,
    fallbackLandmarkId: string | null,
  ): boolean {
    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;

    // 不钉死在一个坐标：在目标点周围 1.4~3.2m 的区域里随机落位，并避开其它街坊
    const ppm = this.pxPerMeter();
    const zone = { x: dest.x, y: dest.y, floor: dest.floor, radiusPx: 3.2 * ppm };
    const spot = this.pickZoneSpot(r, dest.x, dest.y, dest.floor, 1.4 * ppm, zone.radiusPx);
    let tx = spot.x;
    let ty = spot.y;
    let steps = spot.steps;
    if (!steps) {
      steps =
        this.navigator.planRoute(
          { x: r.x, y: r.y, floor: r.floor },
          { x: dest.x, y: dest.y, floor: dest.floor },
          80,
        ) ??
        this.navigator.planRoute(
          { x: r.x, y: r.y, floor: r.floor },
          { x: dest.x, y: dest.y, floor: dest.floor },
          240,
        );
      const endPt = this.lastWalkWaypoint(steps, dest);
      tx = endPt.x;
      ty = endPt.y;
    }

    if ((!steps || steps.length === 0) && fallbackLandmarkId) {
      this.planResidentDestination(r, fallbackLandmarkId, activityLabel);
      return r.moving;
    }

    r.activityLabel = activityLabel;
    r.areaName = areaName;
    r.zone = zone;
    r.destX = tx;
    r.destY = ty;
    r.nextStrollAt = Date.now() + 5_000 + Math.random() * 6_000;
    const moved = this.applyPlannedSteps(r, steps);
    this.hooks.onResidentsDirty();
    return moved;
  },

  planResidentNearbyMove(
    this: ResidentEngine,
    r: ResidentRuntime,
    activityLabel: string,
    run: boolean,
  ): boolean {
    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;

    const ppm = this.pxPerMeter();
    const minTravelPx = 4 * ppm;
    const startAngle = Math.random() * Math.PI * 2;
    let bestSteps: RouteStep[] | null = null;

    for (const meters of [12, 7]) {
      const radiusPx = meters * ppm;
      for (let i = 0; i < 8; i++) {
        const angle = startAngle + (i * Math.PI) / 4;
        const steps = this.navigator.planRoute(
          { x: r.x, y: r.y, floor: r.floor },
          { x: r.x + Math.cos(angle) * radiusPx, y: r.y + Math.sin(angle) * radiusPx, floor: r.floor },
          120,
        );
        const firstWalk = steps?.[0];
        const lastWp =
          firstWalk?.type === 'walk' && firstWalk.waypoints.length > 0
            ? firstWalk.waypoints[firstWalk.waypoints.length - 1]
            : null;
        if (lastWp && Math.hypot(lastWp.x - r.x, lastWp.y - r.y) >= minTravelPx) {
          bestSteps = steps;
          break;
        }
      }
      if (bestSteps) break;
    }

    r.hurrying = run;
    r.activityLabel = activityLabel;
    r.zone = null;
    r.destX = r.x;
    r.destY = r.y;
    const moved = this.applyPlannedSteps(r, bestSteps);
    this.hooks.onResidentsDirty();
    return moved;
  },

  trySitAtPendingSlot(this: ResidentEngine, r: ResidentRuntime): void {
    if (!r.pendingSlotId) return;
    const acquired = this.hooks.acquireSlot(r.pendingSlotId, r.profile.id);
    r.pendingSlotId = null;
    if (acquired) {
      r.seatSlotId = acquired.id;
      r.x = acquired.x;
      r.y = acquired.y;
      r.floor = acquired.floor;
      r.yawRad = acquired.yawRad;
      r.moving = false;
      r.zone = null;
      r.destX = acquired.x;
      r.destY = acquired.y;
    }
  },

  /** 到达目的地区域后，每隔几秒在区域里换个位置踱步，别像木头一样杵着 */
  maybeStrollInZone(this: ResidentEngine, r: ResidentRuntime, now: number): void {
    if (!r.zone || r.seatSlotId || r.thinking || r.talkingToName || r.activeWalk) return;
    if (!canPreemptSlot(r.actionSlot, 'stroll')) return;
    if (r.pendingCommitment) return;
    if (r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery) return;
    if (this.isHiddenIndoors(r, now)) return;
    if (now < r.nextStrollAt) return;
    r.nextStrollAt = now + 6_000 + Math.random() * 8_000;

    const ppm = this.pxPerMeter();
    const spot = this.pickZoneSpot(r, r.zone.x, r.zone.y, r.zone.floor, 0.8 * ppm, r.zone.radiusPx);
    if (!spot.steps) return;
    r.hurrying = false;
    r.destX = spot.x;
    r.destY = spot.y;
    this.applyPlannedSteps(r, spot.steps);
    this.hooks.onResidentsDirty();
  },

  /** 真人让街坊跟着走：记下跟随对象，并保持户外可见 */
  startFollowing(
    this: ResidentEngine,
    r: ResidentRuntime,
    accountId: string,
    partnerName: string,
    nowMs: number,
  ): void {
    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;
    r.pendingCommitment = null;
    r.followAccountId = accountId;
    r.zone = null;
    r.activityLabel = `跟着${partnerName}`.slice(0, 14);
    r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, nowMs + 30 * 60_000);
    r.commitmentUntilMs = Math.max(r.commitmentUntilMs, nowMs + 30 * 60_000);
    this.hooks.onResidentsDirty();
  },

  /** 跟随中的街坊：始终知道真人 GPS，落后超过 3~5m 就重新规划到真人身后 */
  updateFollowers(this: ResidentEngine, now: number): void {
    for (const r of this.residents.values()) {
      if (!r.followAccountId || r.thinking || r.talkingToName) continue;
      const pos = this.hooks.getPlayerPosition?.(r.followAccountId);
      if (!pos?.online) {
        r.followAccountId = null;
        continue;
      }
      r.commitmentUntilMs = Math.max(r.commitmentUntilMs, now + 30 * 60_000);
      r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, now + 30 * 60_000);

      const ppm = this.pxPerMeter();
      const dist = r.floor === pos.floor ? Math.hypot(r.x - pos.x, r.y - pos.y) : Infinity;
      if (dist <= 3.2 * ppm && !this.isBuildingBetween(r.x, r.y, pos.x, pos.y)) {
        if (r.moving) {
          r.route = [];
          r.waypoints = [];
          r.moving = false;
          r.hurrying = false;
          this.hooks.onResidentsDirty();
        }
        continue;
      }
      if (r.moving && dist <= 6 * ppm) continue;

      // 落点取真人身后约 3.6m，再加一点随机偏移并避开其它街坊
      const yaw = pos.yawRad ?? 0;
      const bx = pos.x - Math.sin(yaw) * 3.6 * ppm;
      const by = pos.y - Math.cos(yaw) * 3.6 * ppm;
      const spot = this.pickZoneSpot(r, bx, by, pos.floor, 0, 1.4 * ppm);
      if (!spot.steps) continue;
      r.zone = null;
      r.destX = spot.x;
      r.destY = spot.y;
      r.hurrying = dist > 12 * ppm;
      this.applyPlannedSteps(r, spot.steps);
      this.hooks.onResidentsDirty();
    }
  },

  /** 微缩沙盘里，街坊走进封闭楼体后是隐身态，乱走会让人物在门口闪进闪出 */
  isHiddenIndoors(this: ResidentEngine, r: ResidentRuntime, now: number): boolean {
    return now >= r.summonedOutdoorsUntilMs && DIORAMA_INDOORS_LANDMARK_IDS.has(r.currentLandmarkId);
  },
};
