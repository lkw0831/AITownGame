/** HTTP routes — Community arcade venues: pocket cash and leaderboards. */
import type { Express } from 'express';
import {
  KART_SCORE_BASE_MS,
  getArcadeVenue,
  matchHonorBoardSlot,
  type ArcadeGameId,
  type ArcadeSubmitRequest,
  type KartGhostSampleTuple,
  type KartModeKey,
  type KartPresetIdShared,
} from '@aitown/shared';
import type { RouteContext } from './context.js';

function sanitizeGhostSamples(raw: unknown): KartGhostSampleTuple[] | null {
  if (!Array.isArray(raw) || raw.length < 10 || raw.length > 1500) return null;
  const out: KartGhostSampleTuple[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length !== 8) return null;
    const tuple: number[] = [];
    for (let i = 0; i < 8; i++) {
      const n = Number(item[i]);
      if (!Number.isFinite(n)) return null;
      tuple.push(Math.round(n));
    }
    out.push(tuple as KartGhostSampleTuple);
  }
  return out;
}

export function registerArcadeRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, requireAuthAccountId } = ctx;

  // === Community Arcade Venues (Authoritative Pocket Cash & Leaderboards) ===

  app.get('/api/arcade/honor-board', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    res.json({
      ok: true,
      slots: db.getHonorBoardSlots(),
      personalBests: db.getHonorPersonalBests(accId),
    });
  });

  app.get('/api/arcade/leaderboard', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const gameId = String(req.query.gameId ?? '') as ArcadeGameId;
    const modeKey = String(req.query.modeKey ?? '').trim().slice(0, 32);
    if (!['basketball', 'fishing', 'rhythm', 'parkour', 'drone', 'kart', 'zombie', 'breakout'].includes(gameId) || !modeKey) {
      res.status(400).json({ ok: false, error: '无效的场馆排行榜参数' });
      return;
    }
    res.json({
      ok: true,
      leaderboard: db.getArcadeLeaderboard(gameId, modeKey, 10),
      personalBest: db.getArcadePersonalBest(accId, gameId, modeKey),
    });
  });

  app.get('/api/arcade/kart-ghosts', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const rawMode = String(req.query.modeKey ?? '').trim();
    if (rawMode !== 'pinwheel_1lap' && rawMode !== 'coaster_1lap') {
      res.status(400).json({ ok: false, error: '无效的卡丁车赛道模式' });
      return;
    }
    const ghosts = db.getArcadeGhosts(accId, 'kart', rawMode as KartModeKey);
    res.json({ ok: true, ...ghosts });
  });

  app.post('/api/arcade/submit', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const account = db.getAccountById(accId);
    if (!account) {
      res.status(404).json({ ok: false, error: '账号不存在' });
      return;
    }
    const body = (req.body ?? {}) as Partial<ArcadeSubmitRequest>;
    const venue = typeof body.venueId === 'string' ? getArcadeVenue(body.venueId) : undefined;
    if (!venue || !venue.available) {
      res.status(400).json({ ok: false, error: '该娱乐场馆暂未开放' });
      return;
    }
    const modeKey = typeof body.modeKey === 'string' ? body.modeKey.trim().slice(0, 32) : '';
    const rawScore = Number(body.score);
    const durationSec = Number(body.durationSec);
    const streak = Number.isFinite(Number(body.streak)) ? Math.max(0, Math.min(30, Math.floor(Number(body.streak)))) : 0;
    if (!modeKey || !Number.isFinite(rawScore) || rawScore < 0 || !Number.isFinite(durationSec) || durationSec < 1) {
      res.status(400).json({ ok: false, error: '局内结算数据无效' });
      return;
    }

    // Server-authoritative score cap & Pocket Cash calculation (never trust raw client cash)
    let score = Math.floor(rawScore);
    let earnedCash = 0;
    const wonRival = typeof body.wonRival === 'string' && body.wonRival.trim() ? body.wonRival.trim().slice(0, 24) : undefined;

    if (venue.gameId === 'basketball') {
      if (modeKey === 'shootout_60s') {
        score = Math.min(120, score);
        earnedCash = score === 0 ? (durationSec >= 15 ? 4 : 0) : Math.min(55, Math.max(6, Math.round(score * 0.8 + streak * 1.5)));
      } else if (modeKey === 'three_point_contest') {
        score = Math.min(34, score);
        earnedCash = score === 0 ? (durationSec >= 15 ? 4 : 0) : Math.min(55, Math.max(8, Math.round(score * 1.45 + streak * 1.2)));
      } else if (modeKey === 'duel_easy' || modeKey === 'duel_medium' || modeKey === 'duel_hard') {
        score = Math.min(30, score);
        const tierWin = modeKey === 'duel_hard' ? 48 : modeKey === 'duel_medium' ? 32 : 18;
        const tierLose = modeKey === 'duel_hard' ? 12 : modeKey === 'duel_medium' ? 9 : 6;
        earnedCash = wonRival ? tierWin : tierLose;
      } else {
        res.status(400).json({ ok: false, error: '不支持的篮球赛制' });
        return;
      }
    } else if (venue.gameId === 'fishing') {
      // modeKey = 'catch_weight' (score = weight in grams, up to 25,000g = 25kg giant koi)
      if (modeKey !== 'catch_weight') {
        res.status(400).json({ ok: false, error: '不支持的钓鱼结算模式' });
        return;
      }
      score = Math.min(25_000, score);
      // Rarity tier encoded cleanly in streak (0=junk, 1=common, 2=fine, 3=rare, 4=legendary)
      const rarityTier = Math.min(4, streak);
      if (rarityTier === 0) {
        earnedCash = 2;
      } else if (rarityTier === 1) {
        earnedCash = Math.min(18, Math.max(5, Math.round(5 + score / 280)));
      } else if (rarityTier === 2) {
        earnedCash = Math.min(38, Math.max(16, Math.round(14 + score / 220)));
      } else if (rarityTier === 3) {
        earnedCash = Math.min(82, Math.max(40, Math.round(36 + score / 180)));
      } else {
        earnedCash = Math.min(180, Math.max(110, Math.round(95 + score / 140)));
      }
    } else if (venue.gameId === 'rhythm') {
      // modeKey = `<trackId>_<easy|normal|hard>`, score = 0..1000000 rhythm score
      if (!/^[a-z0-9_]+_(easy|normal|hard)$/.test(modeKey)) {
        res.status(400).json({ ok: false, error: '不支持的音游曲目模式' });
        return;
      }
      score = Math.min(1_000_000, score);
      const diffMul = modeKey.endsWith('_hard') ? 1.45 : modeKey.endsWith('_normal') ? 1.18 : 1.0;
      const base = Math.round((score / 100_000) * 4.2 * diffMul);
      earnedCash = Math.min(68, Math.max(8, base + (streak >= 40 ? 6 : 0)));
    } else if (venue.gameId === 'parkour') {
      if (modeKey !== 'endless_loop') {
        res.status(400).json({ ok: false, error: '不支持的跑酷结算模式' });
        return;
      }
      score = Math.min(500_000, score);
      earnedCash =
        score < 120
          ? durationSec >= 10
            ? 4
            : 0
          : Math.min(72, Math.max(6, Math.round(score / 185) + Math.min(14, streak)));
    } else if (venue.gameId === 'drone') {
      if (modeKey !== 'ring_rush' && modeKey !== 'dogfight') {
        res.status(400).json({ ok: false, error: '不支持的穿越机结算模式' });
        return;
      }
      score = Math.min(500_000, score);
      earnedCash =
        score < 120
          ? durationSec >= 12
            ? 4
            : 0
          : Math.min(76, Math.max(6, Math.round(score / 150) + Math.min(16, streak * 2)));
    } else if (venue.gameId === 'kart') {
      if (modeKey !== 'pinwheel_1lap' && modeKey !== 'coaster_1lap') {
        res.status(400).json({ ok: false, error: '不支持的卡丁车赛制' });
        return;
      }
      const isCoaster = modeKey === 'coaster_1lap';
      const minDurSec = isCoaster ? 34 : 38;
      if (durationSec < minDurSec) {
        res.status(400).json({ ok: false, error: '完赛用时异常，无法记账' });
        return;
      }
      const MIN_FINISH_MS = minDurSec * 1000;
      score = Math.max(100, Math.min(KART_SCORE_BASE_MS - MIN_FINISH_MS, score));
      const finishMs = Math.max(MIN_FINISH_MS, KART_SCORE_BASE_MS - score);
      if (streak >= 3) {
        const fastMs = isCoaster ? 52_000 : 56_000;
        const medMs = isCoaster ? 62_000 : 65_000;
        const speedBonus = finishMs <= fastMs ? 18 : finishMs <= medMs ? 10 : 0;
        earnedCash = Math.min(68, 42 + speedBonus);
      } else if (streak === 2) {
        earnedCash = 26;
      } else {
        earnedCash = 15;
      }
    } else if (venue.gameId === 'zombie') {
      if (modeKey !== 'watchtower_siege') {
        res.status(400).json({ ok: false, error: '不支持的古园守望结算模式' });
        return;
      }
      score = Math.min(500_000, score);
      earnedCash =
        score < 120
          ? durationSec >= 12
            ? 5
            : 0
          : Math.min(85, Math.max(8, Math.round(score / 120) + Math.min(24, streak * 3)));
    } else if (venue.gameId === 'breakout') {
      if (modeKey !== 'helipad_extract') {
        res.status(400).json({ ok: false, error: '不支持的社畜突围结算模式' });
        return;
      }
      score = Math.min(500_000, score);
      earnedCash =
        score < 120
          ? durationSec >= 15
            ? 6
            : 0
          : Math.min(98, Math.max(12, Math.round(score / 110) + Math.min(26, streak * 2)));
    } else {
      res.status(400).json({ ok: false, error: '该场馆结算规则尚未启用' });
      return;
    }

    const prevBoard = db.getArcadeLeaderboard(venue.gameId, modeKey, 1);
    const prevTop = prevBoard[0]?.score ?? 0;
    const prevBest = db.getArcadePersonalBest(accId, venue.gameId, modeKey);
    const honorSlot = matchHonorBoardSlot(venue.gameId, modeKey);
    const prevSlotTop = honorSlot
      ? db.getHonorSlotTop(honorSlot.gameId, honorSlot.modeKeys, honorSlot.minRecordScore, 1)[0] ?? null
      : null;
    const metricLabel =
      typeof body.metricLabel === 'string' && body.metricLabel.trim()
        ? body.metricLabel.trim().slice(0, 48)
        : `${score} 分`;

    db.recordArcadeScore({
      gameId: venue.gameId,
      modeKey,
      accountId: accId,
      displayName: account.displayName,
      score,
      metricLabel,
      earnedCash,
    });
    if (
      venue.gameId === 'kart' &&
      (modeKey === 'pinwheel_1lap' || modeKey === 'coaster_1lap') &&
      body.ghostReplay
    ) {
      const cleanSamples = sanitizeGhostSamples(body.ghostReplay.samples);
      if (cleanSamples) {
        const presetId: KartPresetIdShared =
          body.ghostReplay.presetId === 'bamboo' || body.ghostReplay.presetId === 'thunder'
            ? body.ghostReplay.presetId
            : 'crimson';
        const finishTimeMs = Math.max(30_000, KART_SCORE_BASE_MS - score);
        db.upsertArcadeGhostIfBest({
          gameId: 'kart',
          modeKey,
          accountId: accId,
          displayName: account.displayName,
          presetId,
          score,
          finishTimeMs,
          samples: cleanSamples,
        });
      }
    }
    const pocketCash = db.addPocketCash(accId, earnedCash);
    const minRecordScore =
      venue.gameId === 'rhythm'
        ? 500_000
        : venue.gameId === 'kart'
          ? 450_000
          : venue.gameId === 'fishing'
            ? 1500
            : venue.gameId === 'parkour' || venue.gameId === 'drone' || venue.gameId === 'zombie' || venue.gameId === 'breakout'
              ? 1500
              : 12;
    const isNewRecord = score > prevTop && score >= minRecordScore;
    const personalBest = Math.max(prevBest, score);
    const leaderboard = db.getArcadeLeaderboard(venue.gameId, modeKey, 10);

    if (honorSlot) {
      const prevSlotScore = prevSlotTop?.score ?? 0;
      const isSlotNewRecord = score > prevSlotScore && score >= honorSlot.minRecordScore;
      options.onHonorScoreRecorded?.({
        accountId: accId,
        displayName: account.displayName,
        slot: honorSlot,
        score,
        metricLabel,
        prevRecordScore: prevSlotScore,
        prevChampionName: prevSlotTop?.displayName ?? null,
        isSlotNewRecord,
      });
    }

    let highlightBroadcasted = false;
    const engine = options.getResidentEngine?.();
    const shouldBroadcast =
      isNewRecord ||
      Boolean(wonRival) ||
      (venue.gameId === 'basketball' && streak >= 4) ||
      (venue.gameId === 'fishing' && (streak >= 3 || streak === 0)) ||
      (venue.gameId === 'rhythm' && score >= 880_000) ||
      (venue.gameId === 'parkour' && score >= 2600) ||
      (venue.gameId === 'drone' && score >= 2200) ||
      (venue.gameId === 'zombie' && (score >= 2800 || streak >= 4)) ||
      (venue.gameId === 'breakout' && (score >= 2500 || streak >= 5));
    const shouldRemember =
      shouldBroadcast ||
      (venue.gameId === 'kart' && durationSec >= 34) ||
      ((venue.gameId === 'parkour' || venue.gameId === 'drone' || venue.gameId === 'zombie' || venue.gameId === 'breakout') &&
        (durationSec >= 8 || score >= 120));
    if (engine && shouldRemember) {
      const summary =
        typeof body.highlightSummary === 'string' && body.highlightSummary.trim()
          ? body.highlightSummary.trim().slice(0, 80)
          : `玩出了 ${metricLabel}`;
      highlightBroadcasted = engine.recordArcadeHighlight({
        venueId: venue.id,
        playerName: account.displayName,
        summary,
        isNewRecord,
        wonRival,
        broadcast: shouldBroadcast,
      });
    }

    res.json({
      ok: true,
      earnedCash,
      pocketCash,
      isNewRecord,
      personalBest,
      leaderboard,
      highlightBroadcasted,
    });
  });
}
