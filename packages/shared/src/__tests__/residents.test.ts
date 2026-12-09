import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RESIDENTS,
  MEMORY_RETENTION_DAYS,
  createDefaultTownMap,
  formatTownClock,
  formatTownLocationDirectory,
  getActiveScheduleBlock,
  getFamiliarityLabel,
  getSystemTownClock,
  resolveResidentLandmark,
} from '../index.js';

describe('M3 shared residents & town clock', () => {
  it('defines 20 cross-generation residents with cognitive profiles whose landmarks all exist in defaultMap', () => {
    const map = createDefaultTownMap();
    const lmIds = new Set(map.landmarks.map((l) => l.id));

    expect(DEFAULT_RESIDENTS).toHaveLength(20);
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

  it('syncs 1:1 with real Chengdu (UTC+8) time regardless of host timezone', () => {
    const afternoon = Date.parse('2026-12-08T14:30:00+08:00'); // Tue Dec 8, 2026 14:30 CST (06:30 UTC)
    const dayClock = getSystemTownClock(afternoon, false);
    expect(dayClock.month).toBe(12);
    expect(dayClock.dayOfMonth).toBe(8);
    expect(dayClock.minuteOfDay).toBeCloseTo(14 * 60 + 30, 3);
    expect(dayClock.isNightByClock).toBe(false);
    expect(dayClock.dormant).toBe(false);
    expect(formatTownClock(dayClock)).toBe('12月08日 周二 · 14:30 午后');

    const lateNight = Date.parse('2026-12-09T01:15:00+08:00'); // Wed Dec 9, 2026 01:15 CST (Dec 8 17:15 UTC)
    const nightClock = getSystemTownClock(lateNight, true);
    expect(nightClock.month).toBe(12);
    expect(nightClock.dayOfMonth).toBe(9);
    expect(nightClock.isNightByClock).toBe(true);
    expect(nightClock.dormant).toBe(true);
    expect(formatTownClock(nightClock)).toBe('12月09日 周三 · 01:15 深夜');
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
    expect(resolveResidentLandmark('玉林老火锅', map)?.id).toBe('lm_hotpot_1f_hall');
    expect(resolveResidentLandmark('火锅楼', map)?.id).toBe('lm_hotpot_1f_hall');
    expect(resolveResidentLandmark('火锅二楼包间', map)?.id).toBe('lm_hotpot_2f_vip');
    expect(resolveResidentLandmark('玉林综合市场', map)?.id).toBe('lm_yulin_market_hall');
    expect(resolveResidentLandmark('玉林西路小酒馆', map)?.id).toBe('lm_yulin_tavern_bar');
    expect(resolveResidentLandmark('桂花园2楼', map)?.id).toBe('lm_guihua_2f_home');
    expect(resolveResidentLandmark('温馨苑', map)?.id).toBe('lm_wenxin_1f_home');
    expect(resolveResidentLandmark('玉林四巷', map)?.id).toBe('lm_lane4_corner');

    const directory = formatTownLocationDirectory(map);
    for (const b of map.buildings) {
      if (b.enterable === false) continue;
      expect(directory).toContain(b.name);
    }
    for (const lm of map.landmarks) {
      expect(directory).toContain(lm.name);
    }

    // Dynamic building match works for newly added buildings without hardcoding aliases
    const extended = {
      ...map,
      buildings: [
        ...map.buildings,
        { ...map.buildings[0], id: 'bldg_custom_book', name: '巷口旧书屋', floors: [1] },
      ],
      landmarks: [
        ...map.landmarks,
        {
          id: 'lm_custom_book_1f',
          name: '巷口旧书屋阅览角',
          buildingId: 'bldg_custom_book',
          floor: 1,
          x: 1200,
          y: 1200,
          facing: 'down' as const,
          interactionType: 'seat' as const,
          capacity: 3,
        },
      ],
    };
    expect(resolveResidentLandmark('巷口旧书屋', extended)?.id).toBe('lm_custom_book_1f');
    expect(formatTownLocationDirectory(extended)).toContain('巷口旧书屋');

    const zhang = DEFAULT_RESIDENTS[0];
    expect(getActiveScheduleBlock(zhang, 14 * 60).landmarkId).toBe('lm_teahouse_mj1');
    expect(getActiveScheduleBlock(zhang, 23 * 60).landmarkId).toBe('lm_apt3_1f_home');
  });
});
