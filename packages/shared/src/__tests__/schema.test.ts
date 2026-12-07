import { describe, expect, it } from 'vitest';
import {
  createDefaultTownMap,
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
    expect(parsed.buildings).toHaveLength(7);
    expect(parsed.zones).toHaveLength(4);
  });

  it('has zero visual bounding-box overlap between all 7 buildings', () => {
    const map = createDefaultTownMap();
    for (let i = 0; i < map.buildings.length; i++) {
      const a = getBuildingBounds(map.buildings[i]);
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
