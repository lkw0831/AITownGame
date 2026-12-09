import { describe, expect, it } from 'vitest';
import {
  createDefaultTownMap,
  findBuildingFloorAtPoint,
  getBuildingBounds,
  getBuildingOcclusionYAtX,
  getOcclusionBaselineY,
  getPropCollisionPolygon,
  isPointInCutaway,
  polygonBounds,
  resolveCircleMovement,
  screenToIso,
  translateBuildingWithDependents,
} from '../index.js';

describe('geometry helpers', () => {
  it('computes bottom-center bounds and baseline consistently', () => {
    const map = createDefaultTownMap();
    const apt = map.buildings.find((b) => b.id === 'bldg_apt_old_3')!;
    const bounds = getBuildingBounds(apt);
    expect(bounds.left).toBe(apt.x - apt.width / 2);
    expect(bounds.right).toBe(apt.x + apt.width / 2);
    expect(bounds.bottom).toBe(apt.y);
    expect(bounds.top).toBe(apt.y - apt.height);
    expect(getOcclusionBaselineY(apt)).toBe(apt.y + apt.occlusionBaselineOffsetY);
  });

  it('triggers cutaway near building entrance, stays solid behind building on 1F, and detects 2F floor clicks', () => {
    const map = createDefaultTownMap();
    const mall = map.buildings.find((b) => b.id === 'bldg_mall_complex')!;
    expect(isPointInCutaway(mall.x, mall.y + 30, 1, mall)).toBe(true);
    expect(isPointInCutaway(2000, 1700, 1, mall)).toBe(false);

    // Walking behind a 2-story building on 1F MUST NOT trigger cutaway!
    const apt = map.buildings.find((b) => b.id === 'bldg_apt_old_3')!;
    expect(isPointInCutaway(apt.x - 160, apt.y - 260, 1, apt)).toBe(false);
    // While actually standing on 2F inside floorBounds['2'] MUST keep cutaway open
    expect(isPointInCutaway(apt.x, apt.y - 250, 2, apt)).toBe(true);

    const hit2F = findBuildingFloorAtPoint(mall.x, mall.y - 280, map);
    expect(hit2F).toEqual({ buildingId: 'bldg_mall_complex', floor: 2 });
  });

  it('computes exact sloped isometric occlusion baseline along SW -> SE -> NE perimeter', () => {
    const map = createDefaultTownMap();
    const apt = map.buildings.find((b) => b.id === 'bldg_apt_old_3')!;
    const [, ne, se, sw] = apt.basePolygon!;
    const yAtLeft = getBuildingOcclusionYAtX(apt, sw.x);
    const yAtFront = getBuildingOcclusionYAtX(apt, se.x);
    const yAtRight = getBuildingOcclusionYAtX(apt, ne.x);
    expect(yAtLeft).toBeLessThan(yAtFront);
    expect(yAtRight).toBeLessThan(yAtFront);
    // Avatar walking behind the left wall at y = sw.y - 40 is cleanly occluded behind building
    expect(yAtLeft).toBeGreaterThan(sw.y - 40);
    // Avatar walking in front of the left wall at y = sw.y + 20 renders cleanly in front of building
    expect(yAtLeft).toBeLessThan(sw.y + 20);
  });

  it('blocks walking through 1F back wall while allowing smooth wall sliding', () => {
    const map = createDefaultTownMap();
    const bank = map.buildings.find((b) => b.id === 'bldg_bank')!;
    // Inside bank 1F pushing north into the north wall at y = bank.y - 175
    const insideY = bank.y - 140;
    const res = resolveCircleMovement(bank.x, insideY, bank.x + 25, bank.y - 220, 14, 1, map);
    expect(res.y).toBeGreaterThanOrEqual(bank.y - 175);
    expect(res.x).toBeGreaterThan(bank.x);
  });

  it('keeps floor 2 movement clamped inside the building 2F floor bounds', () => {
    const map = createDefaultTownMap();
    const mall = map.buildings.find((b) => b.id === 'bldg_mall_complex')!;
    const startX = mall.x;
    const startY = mall.y - 280;
    const res = resolveCircleMovement(startX, startY, startX + 900, startY - 900, 14, 2, map);
    expect(res.x).toBeLessThanOrEqual(mall.x + 390 - 14);
    expect(res.y).toBeGreaterThanOrEqual(mall.y - 365 + 14);
  });

  it('translates building together with bound landmarks, portals, and walls', () => {
    const map = createDefaultTownMap();
    const moved = translateBuildingWithDependents(map, 'bldg_mall_complex', 50, -30);
    const oldMall = map.buildings.find((b) => b.id === 'bldg_mall_complex')!;
    const newMall = moved.buildings.find((b) => b.id === 'bldg_mall_complex')!;
    expect(newMall.x).toBe(oldMall.x + 50);
    expect(newMall.y).toBe(oldMall.y - 30);

    const oldPortal = map.portals.find((p) => p.id === 'portal_mall_1f')!;
    const newPortal = moved.portals.find((p) => p.id === 'portal_mall_1f')!;
    expect(newPortal.x).toBe(oldPortal.x + 50);
    expect(newPortal.y).toBe(oldPortal.y - 30);

    const oldPlaza = map.landmarks.find((l) => l.id === 'lm_plaza_center')!;
    const newPlaza = moved.landmarks.find((l) => l.id === 'lm_plaza_center')!;
    expect(newPlaza.x).toBe(oldPlaza.x);
  });

  it('auto-derives rotated prop collision polygons and blocks walking through benches/cars while ignoring rooftop props', () => {
    const map = createDefaultTownMap();
    const bench = map.props.find((p) => p.id === 'prop_bench_plaza_1')!;
    const poly0 = getPropCollisionPolygon(bench)!;
    expect(poly0.length).toBe(4);

    // Attempting to walk straight through the center of the bench MUST be blocked
    const startX = bench.x;
    const startY = bench.y + 42;
    const moved = resolveCircleMovement(startX, startY, bench.x, bench.y - 42, 14, 1, map);
    expect(moved.y).toBeGreaterThan(bench.y - 5);

    // Rotating a long bus stop by 90 deg rotates its metric collision footprint accordingly
    const bus = map.props.find((p) => p.id === 'prop_bus_stop_north')!;
    const b0 = polygonBounds(getPropCollisionPolygon({ ...bus, rotationDeg: 0 })!);
    const b90 = polygonBounds(getPropCollisionPolygon({ ...bus, rotationDeg: 90 })!);
    expect(Math.abs(b0.w - b90.w)).toBeGreaterThan(10);

    // Rooftop props never generate ground collision polygons
    const roof = map.props.find((p) => p.preset === 'rooftop_water_tank')!;
    expect(getPropCollisionPolygon(roof)).toBeNull();

    // screenToIso is exact inverse of isoToScreen
    const iso = screenToIso(bench.x, bench.y);
    expect(Math.abs(iso.u - 109.0)).toBeLessThan(0.15);
    expect(Math.abs(iso.w - 192.0)).toBeLessThan(0.15);
  });
});
