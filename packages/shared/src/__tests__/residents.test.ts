import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RESIDENTS,
  MEMORY_RETENTION_DAYS,
  advanceTownClock,
  createDefaultTownMap,
  formatTownClock,
  getActiveScheduleBlock,
  getFamiliarityLabel,
  resolveResidentLandmark,
} from '../index.js';

describe('M3 shared residents & town clock', () => {
  it('defines 11 cross-generation residents with cognitive profiles whose landmarks all exist in defaultMap', () => {
    const map = createDefaultTownMap();
    const lmIds = new Set(map.landmarks.map((l) => l.id));

    expect(DEFAULT_RESIDENTS).toHaveLength(11);
    expect(MEMORY_RETENTION_DAYS).toEqual({ child: 7, young: 30, middle: 20, elderly: 10 });

    for (const r of DEFAULT_RESIDENTS) {
      expect(lmIds.has(r.homeLandmarkId)).toBe(true);
      expect(lmIds.has(r.workLandmarkId)).toBe(true);
      expect(r.cognitive.domainExpertise.length).toBeGreaterThan(8);
      expect(r.cognitive.blindSpots.length).toBeGreaterThan(6);
      for (const blk of r.schedule) {
        expect(lmIds.has(blk.landmarkId)).toBe(true);
      }
    }
    const lele = DEFAULT_RESIDENTS.find((r) => r.id === 'res_lele');
    expect(lele?.ageGroup).toBe('child');
    expect(lele?.cognitive.lookupStyle).toBe('no_phone');
  });

  it('advances virtual clock at 1 real min = 10 virtual min and 4x overnight speedup', () => {
    // Daytime 09:00 + 1 real minute = 09:10
    const dayStep = advanceTownClock(1, 9 * 60, 60_000);
    expect(dayStep.day).toBe(1);
    expect(dayStep.minuteOfDay).toBeCloseTo(9 * 60 + 10, 4);
    expect(dayStep.isNightByClock).toBe(false);

    // Late night 02:00 + 1 real minute = 02:40 (4x speedup)
    const nightStep = advanceTownClock(1, 2 * 60, 60_000);
    expect(nightStep.minuteOfDay).toBeCloseTo(2 * 60 + 40, 4);
    expect(nightStep.isNightByClock).toBe(true);

    // Rollover past midnight
    const nextDay = advanceTownClock(1, 23 * 60 + 55, 60_000);
    expect(nextDay.day).toBe(2);
    expect(nextDay.minuteOfDay).toBeCloseTo(5, 4);
    expect(formatTownClock({ day: 2, minuteOfDay: 14 * 60 + 30 })).toBe('第 2 天 · 14:30 午后');
  });

  it('maps qualitative familiarity labels without exposing numbers and resolves Chinese place aliases', () => {
    expect(getFamiliarityLabel(0, 50)).toBe('陌生面孔');
    expect(getFamiliarityLabel(10, 55)).toBe('点头之交');
    expect(getFamiliarityLabel(25, 60)).toBe('熟络街坊');
    expect(getFamiliarityLabel(55, 70)).toBe('铁杆牌友');
    expect(getFamiliarityLabel(10, 20)).toBe('有点不对付');

    const map = createDefaultTownMap();
    expect(resolveResidentLandmark('老王茶馆', map)?.id).toBe('lm_teahouse_mj1');
    expect(resolveResidentLandmark('永辉超市', map)?.id).toBe('lm_mall_1f_supermarket');
    expect(resolveResidentLandmark('太平洋电影院', map)?.id).toBe('lm_mall_2f_cinema');

    const zhang = DEFAULT_RESIDENTS[0];
    expect(getActiveScheduleBlock(zhang, 14 * 60).landmarkId).toBe('lm_teahouse_mj1');
    expect(getActiveScheduleBlock(zhang, 23 * 60).landmarkId).toBe('lm_apt3_1f_home');
  });
});
