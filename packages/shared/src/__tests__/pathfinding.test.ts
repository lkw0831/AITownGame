import { describe, expect, it } from 'vitest';
import {
  createDefaultTownMap,
  FloorNavGrid,
  isoToScreen,
  MultiFloorNavigator,
} from '../index.js';

describe('24px shared A* pathfinding & cross-floor portal navigation', () => {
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
    map.collisionPolygons.push({
      id: 'seal_wall',
      buildingId: null,
      floor: 1,
      points: [
        { x: 1760, y: 0 },
        { x: 1840, y: 0 },
        { x: 1840, y: 2600 },
        { x: 1760, y: 2600 },
      ],
    });
    const nav = new FloorNavGrid(1, map);
    const res = nav.findPath(1500, 1600, 2100, 1600);
    expect(res).toBeNull();
  });

  it('plans cross-floor routes from outdoor plaza (1F) to 时代天街 2F cinema via Portal', () => {
    const map = createDefaultTownMap();
    const multi = new MultiFloorNavigator(map);
    const plaza = isoToScreen(43, 51);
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

  it('plans multi-hop routes between 2F of two different buildings (2F -> 1F -> 2F)', () => {
    const map = createDefaultTownMap();
    const multi = new MultiFloorNavigator(map);
    const apt3Home = map.landmarks.find((l) => l.id === 'lm_apt3_2f_home')!;
    const officeDesk = map.landmarks.find((l) => l.id === 'lm_office_2f_desk')!;
    const route = multi.planRoute(
      { x: apt3Home.x, y: apt3Home.y, floor: 2 },
      { x: officeDesk.x, y: officeDesk.y, floor: 2 },
    );
    expect(route).not.toBeNull();
    const portals = route!.filter((s) => s.type === 'portal');
    expect(portals).toHaveLength(2);
  });
});
