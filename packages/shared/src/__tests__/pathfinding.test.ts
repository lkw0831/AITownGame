import { describe, expect, it } from 'vitest';
import {
  createDefaultTownMap,
  FloorNavGrid,
  MultiFloorNavigator,
} from '../index.js';

describe('32px shared A* pathfinding & cross-floor portal navigation on 365m x 360m Yulin', () => {
  it('routes around outdoor obstacles without entering collision polygons', () => {
    const map = createDefaultTownMap();
    const nav = new FloorNavGrid(1, map);
    const mj1 = map.props.find((p) => p.id === 'prop_mahjong_1')!;
    const res = nav.findPath(mj1.x - 65, mj1.y - 8, mj1.x + 65, mj1.y - 8);
    expect(res).not.toBeNull();
    expect(res!.waypoints.length).toBeGreaterThanOrEqual(2);
    const last = res!.waypoints[res!.waypoints.length - 1];
    expect(Math.hypot(last.x - (mj1.x + 65), last.y - (mj1.y - 8))).toBeLessThan(2);
  });

  it('snaps clicks inside an obstacle to the nearest walkable cell within 160px', () => {
    const map = createDefaultTownMap();
    const nav = new FloorNavGrid(1, map);
    const car = map.props.find((p) => p.id === 'prop_police_car')!;
    const res = nav.findPath(car.x + 120, car.y + 40, car.x, car.y - 10, 160);
    expect(res).not.toBeNull();
    expect(res!.snapped).toBe(true);
  });

  it('returns null when destination is completely sealed off', () => {
    const map = createDefaultTownMap();
    const sp = map.landmarks.find((l) => l.id === 'lm_plaza_center')!;
    map.collisionPolygons.push({
      id: 'seal_wall',
      buildingId: null,
      floor: 1,
      points: [
        { x: sp.x + 260, y: 0 },
        { x: sp.x + 360, y: 0 },
        { x: sp.x + 360, y: map.meta.canvasHeight },
        { x: sp.x + 260, y: map.meta.canvasHeight },
      ],
    });
    const nav = new FloorNavGrid(1, map);
    const res = nav.findPath(sp.x, sp.y, sp.x + 600, sp.y);
    expect(res).toBeNull();
  });

  it('plans cross-floor routes from Yulin Lane 7 Fitness Square (1F) to 玉林生活广场 2F cinema via Portal', () => {
    const map = createDefaultTownMap();
    const multi = new MultiFloorNavigator(map);
    const plaza = map.landmarks.find((l) => l.id === 'lm_plaza_center')!;
    const cinema = map.landmarks.find((l) => l.id === 'lm_mall_2f_cinema')!;
    const route = multi.planRoute(
      { x: plaza.x, y: plaza.y, floor: 1 },
      { x: cinema.x, y: cinema.y, floor: 2 },
    );
    expect(route).not.toBeNull();
    expect(route!.some((s) => s.type === 'portal' && s.toFloor === 2)).toBe(true);
    const last = route![route!.length - 1];
    expect(last.type).toBe('walk');
    if (last.type === 'walk') {
      expect(last.floor).toBe(2);
    }
  });

  it('plans multi-hop routes between 2F of two different compounds/buildings (2F -> 1F -> 2F)', () => {
    const map = createDefaultTownMap();
    const multi = new MultiFloorNavigator(map);
    const guihuaHome = map.landmarks.find((l) => l.id === 'lm_guihua_2f_home')!;
    const officeDesk = map.landmarks.find((l) => l.id === 'lm_office_2f_desk')!;
    const route = multi.planRoute(
      { x: guihuaHome.x, y: guihuaHome.y, floor: 2 },
      { x: officeDesk.x, y: officeDesk.y, floor: 2 },
    );
    expect(route).not.toBeNull();
    const portals = route!.filter((s) => s.type === 'portal');
    expect(portals).toHaveLength(2);
  });

  it('reaches every single landmark in the 365m x 360m Yulin map from Yulin Lane 7 Fitness Square', () => {
    const map = createDefaultTownMap();
    const multi = new MultiFloorNavigator(map);
    const origin = map.landmarks.find((l) => l.id === 'lm_plaza_center')!;
    for (const lm of map.landmarks) {
      const route = multi.planRoute(
        { x: origin.x, y: origin.y, floor: origin.floor },
        { x: lm.x, y: lm.y, floor: lm.floor },
      );
      expect(route, `unreachable landmark ${lm.id} (${lm.name})`).not.toBeNull();
    }
  });
});
