/** ResidentEngine — Arcade spectators and highlight memories. */
import type { ResidentEngine } from '../residentEngine.js';
import {
  PUBLIC_GROUP_ID,
  formatTownClock,
  getArcadeVenue,
  getArcadeVenueMapPos,
  hasResidentPhone,
  type ArcadeVenueId,
  type StreetFeedItem,
} from '@aitown/shared';
import { canPreemptSlot } from '../actionRunner.js';

export const arcadeMethods = {
  /**
   * 0-Token spectator attraction when a real player starts playing at a Community Arcade Venue.
   * Walks 1–2 nearest idle outdoor residents within 45m toward the venue sideline and cheers once.
   */
  attractArcadeSpectators(this: ResidentEngine, venueId: ArcadeVenueId, playerName: string): void {
    const venue = getArcadeVenue(venueId);
    if (!venue) return;
    const now = Date.now();
    const pos = getArcadeVenueMapPos(venue);
    const ppm = this.pxPerMeter();

    const candidates = [...this.residents.values()]
      .filter((r) => {
        if (r.floor !== 1 || r.thinking || r.activeWalk || r.followAccountId) return false;
        if (r.actionSlot && !canPreemptSlot(r.actionSlot, 'autonomous')) return false;
        const distM = Math.hypot(r.x - pos.x, r.y - pos.y) / ppm;
        return distM <= 45;
      })
      .sort((a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y))
      .slice(0, 2);

    const cheers =
      venueId === 'basketball'
        ? [
            `哟，${playerName}来球场展身手了，我站边上瞅两球！`,
            `${playerName}这手型巴适，投个空心让大家开开眼！`,
          ]
        : venueId === 'zombie'
          ? [
              `妈呀，${playerName}爬上丧尸园瞭望台了，里头那群老古董又在撞铁门！`,
              `${playerName}守稳咯，莫让那几个青铜面具家伙冲出大门！`,
            ]
          : venueId === 'breakout'
            ? [
                `${playerName}全副武装出发了，祝早日冲上科创中心天台下班撤离！`,
                `快看，${playerName}在东南角开启社畜突围了，这阵仗霸气！`,
              ]
            : [
              `哇，${playerName}在${venue.shortName}开整了，过去看个热闹！`,
              `${playerName}加油哦，整巴适点！`,
            ];

    candidates.forEach((r, idx) => {
      if (!this.acquireActionSlot(r, 'autonomous')) return;
      r.activityLabel = `围观${playerName}${venue.shortName}`;
      this.triggerGesture(r, 'wave', now);
      void this.startTrackedWalk(
        r,
        { kind: 'landmark', id: venue.landmarkId, name: venue.shortName, x: pos.x, y: pos.y, floor: 1 },
        { maxDistM: 48, timeoutMs: 18_000 },
      ).finally(() => {
        this.releaseActionSlot(r, 'autonomous');
      });
      if (idx === 0 && now - r.lastSpokeAt > 15_000) {
        r.lastSpokeAt = now;
        const line = cheers[Math.floor(Math.random() * cheers.length)];
        this.hooks.onResidentSpeak({
          residentId: r.profile.id,
          displayName: r.profile.nickname,
          channel: 'nearby',
          floor: r.floor,
          x: r.x,
          y: r.y,
          content: line,
        });
      }
    });
  },

  /**
   * Injects an Arcade Highlight / Community Sighting into residents' episodic memory (with time-of-day
   * context so residents can casually mention who played Parkour / Drone and roughly when!), and
   * optionally broadcasts genuine highlights at most once per 5 minutes to group chat & Street Feed.
   */
  recordArcadeHighlight(this: ResidentEngine, params: {
    venueId: ArcadeVenueId;
    playerName: string;
    summary: string;
    isNewRecord: boolean;
    wonRival?: string;
    broadcast?: boolean;
  }): boolean {
    const venue = getArcadeVenue(params.venueId);
    if (!venue) return false;
    const now = Date.now();
    const clockLabel = formatTownClock(this.getClockState(now));
    const memKey = `${params.playerName}:${venue.id}`;
    const prevMemAt = this.lastArcadeMemoryAt.get(memKey) ?? 0;
    const isTownWide =
      venue.gameId === 'parkour' ||
      venue.gameId === 'drone' ||
      venue.gameId === 'kart' ||
      venue.gameId === 'breakout';

    const pos = getArcadeVenueMapPos(venue);
    const sorted = [...this.residents.values()].sort(
      (a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y),
    );
    // Whole-community activities (Parkour across avenues / Drone overhead) are noticed by 2 nearby + 2 roaming residents
    const witnesses = sorted.slice(0, 2);
    if (isTownWide && sorted.length > 4) {
      const rest = sorted.slice(2).filter((r) => r.floor === 1);
      const pool = rest.length >= 2 ? rest : sorted.slice(2);
      for (let k = 0; k < 2 && pool.length > 0; k++) {
        const idx = Math.floor(Math.random() * pool.length);
        witnesses.push(pool.splice(idx, 1)[0]);
      }
    }

    // Throttle routine memory writes to once per 2 min per player/game (always write on new record)
    if (params.isNewRecord || now - prevMemAt >= 2 * 60_000) {
      this.lastArcadeMemoryAt.set(memKey, now);
      for (const r of witnesses) {
        r.memory.addMemory({
          kind: 'event',
          summary: `${clockLabel}左右，看到${params.playerName}在社区玩${venue.shortName}（${params.summary}）`,
          importance: params.isNewRecord ? 6 : isTownWide ? 4 : 5,
          createdAt: now,
        });
        this.pushLastAction(r, `看到${params.playerName}${params.summary}`);
      }
    }

    if (params.broadcast === false) return false;

    const HIGHLIGHT_COOLDOWN_MS = 5 * 60_000;
    if (now - this.lastArcadeHighlightBroadcastAt < HIGHLIGHT_COOLDOWN_MS) {
      return false;
    }
    const announcer = witnesses.find((r) => hasResidentPhone(r.profile)) ?? witnesses[0];
    if (!announcer) return false;
    this.lastArcadeHighlightBroadcastAt = now;

    const tag = params.isNewRecord
      ? '直接刷新了咱们社区榜首纪录！'
      : params.wonRival
        ? `把${params.wonRival}都赢下来了，硬是厉害！`
        : '围观的街坊都在拍手叫好！';
    const content = `刚在${venue.shortName}撞见${params.playerName}${params.summary}，${tag}`;
    const item: StreetFeedItem = {
      id: `arcade_${now}_${Math.random().toString(36).slice(2, 6)}`,
      category: 'life_event',
      authorId: announcer.profile.id,
      authorName: announcer.profile.nickname,
      content,
      landmarkId: venue.landmarkId,
      landmarkName: venue.name,
      residentIds: witnesses.map((r) => r.profile.id),
      createdAt: now,
      clockText: clockLabel,
    };
    this.db.addStreetFeedItem(item);
    this.hooks.onStreetFeed?.(item);
    const pubMsg = this.db.savePhoneMessage({
      threadId: PUBLIC_GROUP_ID,
      senderKind: 'resident',
      senderId: announcer.profile.id,
      senderName: announcer.profile.nickname,
      content,
      landmarkId: venue.landmarkId,
      createdAt: now,
    });
    this.hooks.onPhoneMessage?.(pubMsg, null);
    return true;
  },
};
