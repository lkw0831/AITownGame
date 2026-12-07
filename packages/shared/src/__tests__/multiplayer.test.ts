import { describe, expect, it } from 'vitest';
import {
  createDefaultTownMap,
  deriveInteractionSlots,
  getOutfitHex,
  isValidOutfitColor,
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
});
