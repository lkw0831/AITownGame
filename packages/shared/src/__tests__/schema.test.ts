import { describe, expect, it } from 'vitest';
import {
  ADULT_WALK_SPEED_MPS,
  DEFAULT_RESIDENTS,
  ELDER_WALK_SPEED_MPS,
  PLAYER_RUN_SPEED_MPS,
  RESIDENT_HURRY_RUN_SPEED_MPS,
  createDefaultTownMap,
  getBuildingBounds,
  TownMapSchema,
} from '../index.js';

describe('TownMapSchema & 1:1 Chengdu Yulin defaultMap (v0.3.0)', () => {
  it('validates the 1:1 real-scale 365m x 360m Chengdu Yulin default map', () => {
    const map = createDefaultTownMap();
    const parsed = TownMapSchema.parse(map);
    expect(parsed.meta.version).toBe('0.3.0');
    expect(parsed.meta.townName).toBe('成都·玉林社区');
    expect(parsed.meta.canvasWidth).toBe(24200);
    expect(parsed.meta.canvasHeight).toBe(9800);
    expect(parsed.meta.navGridSizePx).toBe(32);
    expect(parsed.meta.humanReferenceHeightPx).toBe(68);

    const enterable = parsed.buildings.filter((b) => b.enterable !== false);
    const scenery = parsed.buildings.filter((b) => b.enterable === false);
    expect(enterable).toHaveLength(12);
    expect(scenery.length).toBeGreaterThanOrEqual(20);
    expect(parsed.buildings.some((b) => b.id === 'bldg_hotpot')).toBe(true);
    expect(parsed.buildings.some((b) => b.id === 'bldg_yulin_market')).toBe(true);
    expect(parsed.buildings.some((b) => b.id === 'bldg_yulin_tavern')).toBe(true);
    expect(parsed.buildings.some((b) => b.id === 'bldg_apt_guihua')).toBe(true);
    expect(parsed.buildings.some((b) => b.id === 'bldg_apt_wenxin')).toBe(true);
    expect(parsed.zones.some((z) => z.kind === 'school_track')).toBe(true);
    expect(parsed.zones.some((z) => z.kind === 'basketball_court')).toBe(true);
    expect(parsed.zones.some((z) => z.kind === 'fitness_square')).toBe(true);
  });

  it('keeps all buildings inside the canvas bounds', () => {
    const map = createDefaultTownMap();
    for (const b of map.buildings) {
      const box = getBuildingBounds(b);
      expect(box.left, `${b.id} left`).toBeGreaterThanOrEqual(0);
      expect(box.right, `${b.id} right`).toBeLessThanOrEqual(map.meta.canvasWidth);
      expect(box.top, `${b.id} top`).toBeGreaterThanOrEqual(0);
      expect(box.bottom, `${b.id} bottom`).toBeLessThanOrEqual(map.meta.canvasHeight);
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

  it('defines 20 residents (10M/10F) housed across 4 residential compounds with valid landmarks and real speeds', () => {
    const map = createDefaultTownMap();
    const lmIds = new Set(map.landmarks.map((l) => l.id));
    expect(DEFAULT_RESIDENTS).toHaveLength(20);
    expect(DEFAULT_RESIDENTS.filter((r) => r.gender === 'male')).toHaveLength(10);
    expect(DEFAULT_RESIDENTS.filter((r) => r.gender === 'female')).toHaveLength(10);

    const compoundHomes = new Set(
      DEFAULT_RESIDENTS.map((r) => map.landmarks.find((l) => l.id === r.homeLandmarkId)?.buildingId),
    );
    expect(compoundHomes).toEqual(
      new Set(['bldg_apt_old_3', 'bldg_apt_guihua', 'bldg_apt_wenxin', 'bldg_apt_highrise']),
    );

    for (const r of DEFAULT_RESIDENTS) {
      expect(lmIds.has(r.homeLandmarkId), `${r.id} homeLandmarkId`).toBe(true);
      expect(lmIds.has(r.workLandmarkId), `${r.id} workLandmarkId`).toBe(true);
      for (const s of r.schedule) {
        expect(lmIds.has(s.landmarkId), `${r.id} schedule ${s.landmarkId}`).toBe(true);
      }
    }

    expect(ADULT_WALK_SPEED_MPS).toBe(1.4);
    expect(ELDER_WALK_SPEED_MPS).toBe(1.15);
    expect(PLAYER_RUN_SPEED_MPS).toBe(4.0);
    expect(RESIDENT_HURRY_RUN_SPEED_MPS).toBe(3.2);
  });
});
