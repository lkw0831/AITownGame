import { describe, expect, it } from 'vitest';
import {
  CHAT_APPROACH_MAX_METERS,
  computeApproachPoint,
  createDefaultTownMap,
  deriveInteractionSlots,
  getOutfitHex,
  isValidOutfitColor,
  isoToScreenExact,
  screenToIso,
} from '../index.js';

describe('multiplayer shared helpers', () => {
  it('derives 2 seats per bench, 4 rotated seats per mahjong table, and indoor landmark slots', () => {
    const map = createDefaultTownMap();
    const slots = deriveInteractionSlots(map);

    const benchSlots = slots.filter((s) => s.sourceId === 'prop_bench_plaza_n');
    expect(benchSlots).toHaveLength(2);
    expect(benchSlots[0].kind).toBe('seat');

    const mjSlots = slots.filter((s) => s.sourceId === 'prop_mahjong_1');
    expect(mjSlots).toHaveLength(4);
    expect(mjSlots.every((s) => s.kind === 'mahjong')).toBe(true);
    // All 4 seats around the table should be distinct coordinates
    const coords = new Set(mjSlots.map((s) => `${s.x},${s.y}`));
    expect(coords.size).toBe(4);

    // Indoor landmarks like cinema & office desks derive floor 2 slots
    const cinemaSlots = slots.filter((s) => s.sourceId === 'lm_mall_2f_cinema');
    expect(cinemaSlots.length).toBeGreaterThanOrEqual(2);
    expect(cinemaSlots[0].floor).toBe(2);
  });

  it('validates and maps Chengdu jacket outfit colors cleanly', () => {
    expect(isValidOutfitColor('olive')).toBe(true);
    expect(isValidOutfitColor('neon_pink')).toBe(false);
    expect(getOutfitHex('brick')).toBe(0x8c3b32);
    expect(getOutfitHex('unknown')).toBe(0x4b5843);
  });

  it('computes a face-to-face approach point strictly within 1 meter without overlapping', () => {
    const target = isoToScreenExact(10, 10);
    const farFrom = isoToScreenExact(16, 10); // 6 meters away
    const res = computeApproachPoint(farFrom, target);
    expect(res.distMeters).toBeCloseTo(6, 1);

    const stopIso = screenToIso(res.point.x, res.point.y);
    const targetIso = screenToIso(target.x, target.y);
    const finalDistM = Math.hypot(stopIso.u - targetIso.u, stopIso.w - targetIso.w);
    expect(finalDistM).toBeLessThanOrEqual(CHAT_APPROACH_MAX_METERS);
    expect(finalDistM).toBeGreaterThan(0.6);

    // Already within 1 meter -> keep current spot
    const nearFrom = isoToScreenExact(10.7, 10);
    const nearRes = computeApproachPoint(nearFrom, target);
    expect(nearRes.distMeters).toBeLessThanOrEqual(CHAT_APPROACH_MAX_METERS);
    expect(nearRes.point).toEqual({ x: nearFrom.x, y: nearFrom.y });
  });
});
