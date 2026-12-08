import { describe, expect, it } from 'vitest';
import {
  createDefaultTownMap,
  ensureHotpotBuildingInMap,
  getBuildingBounds,
  TownMapSchema,
} from '../index.js';

describe('TownMapSchema & defaultMap', () => {
  it('validates the compact 3600x2600 true-proportion Chengdu isometric default map', () => {
    const map = createDefaultTownMap();
    const parsed = TownMapSchema.parse(map);
    expect(parsed.meta.canvasWidth).toBe(3600);
    expect(parsed.meta.canvasHeight).toBe(2600);
    expect(parsed.meta.humanReferenceHeightPx).toBe(68);
    expect(parsed.buildings).toHaveLength(8);
    expect(parsed.buildings.some((b) => b.id === 'bldg_hotpot')).toBe(true);
    expect(parsed.zones).toHaveLength(4);
  });

  it('has zero visual bounding-box overlap between all 8 buildings and fits inside canvas', () => {
    const map = createDefaultTownMap();
    for (let i = 0; i < map.buildings.length; i++) {
      const a = getBuildingBounds(map.buildings[i]);
      expect(a.left, `${map.buildings[i].id} left`).toBeGreaterThanOrEqual(0);
      expect(a.right, `${map.buildings[i].id} right`).toBeLessThanOrEqual(map.meta.canvasWidth);
      for (let j = i + 1; j < map.buildings.length; j++) {
        const b = getBuildingBounds(map.buildings[j]);
        const overlaps =
          a.left < b.right &&
          a.right > b.left &&
          a.top < b.bottom &&
          a.bottom > b.top;
        expect(
          overlaps,
          `${map.buildings[i].id} overlaps ${map.buildings[j].id}`,
        ).toBe(false);
      }
    }
  });

  it('non-destructively merges bldg_hotpot into a legacy 7-building map without overlap', () => {
    const fresh = createDefaultTownMap();
    const legacy = {
      ...fresh,
      buildings: fresh.buildings.filter((b) => b.id !== 'bldg_hotpot'),
      portals: fresh.portals.filter((p) => p.buildingId !== 'bldg_hotpot'),
      landmarks: fresh.landmarks.filter((l) => l.buildingId !== 'bldg_hotpot'),
      collisionPolygons: fresh.collisionPolygons.filter((c) => c.buildingId !== 'bldg_hotpot'),
    };
    const { map: upgraded, changed } = ensureHotpotBuildingInMap(legacy);
    expect(changed).toBe(true);
    expect(upgraded.buildings).toHaveLength(8);
    expect(upgraded.landmarks.some((l) => l.id === 'lm_hotpot_1f_hall')).toBe(true);
    expect(upgraded.landmarks.some((l) => l.id === 'lm_hotpot_2f_vip')).toBe(true);
    expect(upgraded.portals.some((p) => p.id === 'portal_hotpot_1f')).toBe(true);
    expect(ensureHotpotBuildingInMap(upgraded).changed).toBe(false);
  });

  it('pairs every portal bidirectionally to an existing target portal', () => {
    const map = createDefaultTownMap();
    const byId = new Map(map.portals.map((p) => [p.id, p]));
    for (const p of map.portals) {
      const target = byId.get(p.targetPortalId);
      expect(target, `missing target for ${p.id}`).toBeDefined();
      expect(target?.targetPortalId).toBe(p.id);
      expect(target?.floor).not.toBe(p.floor);
    }
  });
});
