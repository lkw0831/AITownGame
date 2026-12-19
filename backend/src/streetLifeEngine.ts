import {
  BASKETBALL_COURT_SPOTS,
  BUS_STOP_ANCHORS,
  DIORAMA_COLLIDERS,
  JOGGER_RING_CCW,
  JOGGER_RING_CW,
  PASSERBY_EDGE_ROUTE_START,
  PASSERBY_ROUTES,
  STREET_CITIZEN_SPECS,
  STREET_ROAD_CENTERS,
  STREET_VEHICLE_LOOP_HALF,
  STREET_VEHICLE_LOOP_SPAN,
  STREET_VEHICLE_SPECS,
  dioramaColliderAabb,
  dioramaPushOutOfCollider,
  getTrafficSignals,
  isInsideMainRoadway,
  isPedestrianRedAtCurb,
  type DioramaCollider,
  type StreetBallSnap,
  type StreetCitizenSnap,
  type StreetLifeSnapshot,
  type StreetVehicleSnap,
  type TrafficSignalStates,
} from '@aitown/shared';

export interface PedestrianProbe {
  x: number;
  z: number;
  isPlayer: boolean;
}

interface SimVehicle {
  axis: 'x' | 'z';
  dir: 1 | -1;
  roadCenter: number;
  laneOffset: number;
  maxSpeed: number;
  curSpeed: number;
  length: number;
  width: number;
  isBus: boolean;
  pos: number;
  busDwellTimer: number;
  busCooldown: number;
  hornSeq: number;
  hornCooldown: number;
  blockTimer: number;
  postHitHold: number;
  yielding: boolean;
  box: DioramaCollider;
}

interface SimCitizen {
  role: 'basketball' | 'jogger' | 'passerby';
  active: boolean;
  alwaysActive: boolean;
  cooldown: number;
  waypoints: ReadonlyArray<readonly [number, number]>;
  segIdx: number;
  t: number;
  speed: number;
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  sprinting: boolean;
  courtTargetX: number;
  courtTargetZ: number;
  courtRetargetIn: number;
  jumpT: number;
  offX: number;
  offZ: number;
  slide: number;
  blockT: number;
  stuckT: number;
}

interface PushSet {
  list: DioramaCollider[];
  aabb: Float32Array;
}

const PUSH_RADIUS = 0.32;
const PUSH_SLIDE_SPEED = 1.8;
const COURT_Y = 0.22;
const HOOP_WEST = { x: -36.81, y: 3.26, z: -22.5 };
const HOOP_EAST = { x: -6.19, y: 3.26, z: -22.5 };
const EDGE_ROUTE_COUNT = PASSERBY_ROUTES.length - PASSERBY_EDGE_ROUTE_START;
const PASSERBY_TOTAL = STREET_CITIZEN_SPECS.filter((s) => s.role === 'passerby').length;

function buildPushSet(list: DioramaCollider[]): PushSet {
  const aabb = new Float32Array(list.length * 4);
  list.forEach((c, i) => {
    const b = dioramaColliderAabb(c);
    aabb.set([b.minX, b.maxX, b.minZ, b.maxZ], i * 4);
  });
  return { list, aabb };
}

function chengduHourNow(): number {
  return (((Date.now() / 3_600_000 + 8) % 24) + 24) % 24;
}

function q2(n: number): number {
  return Math.round(n * 100) / 100;
}

function q3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Server-authoritative simulation for the 4 main-avenue traffic lights, 15 moving vehicles,
 * 36 ambient citizens (5 basketballers, 5 joggers, 26 passersby), and B5 live basketball.
 */
export class StreetLifeEngine {
  private elapsed = 0;
  private sig: TrafficSignalStates = getTrafficSignals(0);
  private readonly vehicles: SimVehicle[];
  private readonly vehicleBoxes: DioramaCollider[];
  private readonly citizens: SimCitizen[];
  private readonly blockSet: PushSet;
  private readonly minorSet: PushSet;

  // Crowd tide
  private crowdWaveTarget = 0.72;
  private crowdWaveCurrent = 0.72;
  private crowdWaveTimer = 18;

  // B5 live basketball state
  private ballVisible = true;
  private ballX = -21;
  private ballY = COURT_Y + 1.0;
  private ballZ = -22;
  private ballHolderIdx = 0;
  private ballMode: 'dribble' | 'pass' | 'shoot' = 'dribble';
  private ballTimer = 2.6;
  private ballFlightT = 0;
  private ballFlightDur = 0.7;
  private ballFrom = { x: -21, y: COURT_Y + 1.1, z: -22 };
  private ballTo = { x: -14, y: COURT_Y + 1.1, z: -20 };
  private ballNextHolder = 1;

  // Reusable probe buffer for vehicle yielding
  private readonly allPedBuf: PedestrianProbe[] = [];

  constructor() {
    this.blockSet = buildPushSet(DIORAMA_COLLIDERS.filter((c) => c.blocking && c.kind !== 'doorway'));
    this.minorSet = buildPushSet(DIORAMA_COLLIDERS.filter((c) => !c.blocking && c.kind !== 'doorway'));

    this.vehicles = STREET_VEHICLE_SPECS.map((sp) => {
      const x = sp.axis === 'x' ? sp.initPos : sp.roadCenter + sp.laneOffset;
      const z = sp.axis === 'x' ? sp.roadCenter + sp.laneOffset : sp.initPos;
      return {
        axis: sp.axis,
        dir: sp.dir,
        roadCenter: sp.roadCenter,
        laneOffset: sp.laneOffset,
        maxSpeed: sp.maxSpeed,
        curSpeed: sp.maxSpeed,
        length: sp.length,
        width: sp.width,
        isBus: sp.kind === 'bus',
        pos: sp.initPos,
        busDwellTimer: 0,
        busCooldown: 0,
        hornSeq: 0,
        hornCooldown: 0,
        blockTimer: 0,
        postHitHold: 0,
        yielding: false,
        box: {
          kind: 'parkedCar',
          x,
          z,
          w: sp.axis === 'x' ? sp.length : sp.width,
          d: sp.axis === 'x' ? sp.width : sp.length,
          h: sp.height,
          rotY: 0,
          blocking: true,
          variant: 0,
        },
      };
    });
    this.vehicleBoxes = this.vehicles.map((v) => v.box);

    this.citizens = STREET_CITIZEN_SPECS.map((sp) => {
      const waypoints =
        sp.role === 'basketball'
          ? [BASKETBALL_COURT_SPOTS[sp.routeIndex], BASKETBALL_COURT_SPOTS[(sp.routeIndex + 2) % BASKETBALL_COURT_SPOTS.length]]
          : sp.role === 'jogger'
            ? sp.routeIndex === 0
              ? JOGGER_RING_CW
              : JOGGER_RING_CCW
            : PASSERBY_ROUTES[sp.routeIndex];
      const segIdx = sp.role === 'passerby' ? sp.visualIdx % Math.max(1, waypoints.length - 1) : 0;
      const t = (sp.visualIdx * 0.23) % 1;
      const a = waypoints[segIdx];
      const b = waypoints[(segIdx + 1) % waypoints.length];
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      return {
        role: sp.role,
        active: sp.initialActive,
        alwaysActive: sp.alwaysActive,
        cooldown: sp.initialActive ? 0 : 6 + ((sp.visualIdx * 7) % 35),
        waypoints,
        segIdx,
        t,
        speed: sp.speed,
        x,
        z,
        yaw: Math.atan2(b[0] - a[0], b[1] - a[1]),
        moving: sp.initialActive,
        sprinting: sp.speed > 2.2,
        courtTargetX: -21 + ((sp.visualIdx % 3) - 1) * 7,
        courtTargetZ: -22 + ((sp.visualIdx % 2) * 2 - 1) * 5,
        courtRetargetIn: 1.5 + (sp.visualIdx % 4) * 0.8,
        jumpT: 0,
        offX: 0,
        offZ: 0,
        slide: sp.visualIdx % 2 === 0 ? 1 : -1,
        blockT: 0,
        stuckT: 0,
      };
    });
  }

  getElapsed(): number {
    return this.elapsed;
  }

  getSignals(): TrafficSignalStates {
    return this.sig;
  }

  getVehicleBoxes(): readonly DioramaCollider[] {
    return this.vehicleBoxes;
  }

  private pushOutOf(set: PushSet, px: number, pz: number): { x: number; z: number } | null {
    let x = px;
    let z = pz;
    let hit = false;
    for (let i = 0; i < set.list.length; i++) {
      const o = i * 4;
      if (
        x < set.aabb[o] - PUSH_RADIUS ||
        x > set.aabb[o + 1] + PUSH_RADIUS ||
        z < set.aabb[o + 2] - PUSH_RADIUS ||
        z > set.aabb[o + 3] + PUSH_RADIUS
      ) {
        continue;
      }
      const res = dioramaPushOutOfCollider(set.list[i], x, z, PUSH_RADIUS);
      if (res) {
        x = res.x;
        z = res.z;
        hit = true;
      }
    }
    return hit ? { x, z } : null;
  }

  private pushOutCitizen(px: number, pz: number, squeeze: boolean): { x: number; z: number } | null {
    let x = px;
    let z = pz;
    let hit = false;
    const a = this.pushOutOf(this.blockSet, x, z);
    if (a) {
      x = a.x;
      z = a.z;
      hit = true;
    }
    if (!squeeze) {
      const b = this.pushOutOf(this.minorSet, x, z);
      if (b) {
        x = b.x;
        z = b.z;
        hit = true;
      }
    }
    for (const vb of this.vehicleBoxes) {
      const res = dioramaPushOutOfCollider(vb, x, z, PUSH_RADIUS);
      if (res) {
        x = res.x;
        z = res.z;
        hit = true;
      }
    }
    return hit ? { x, z } : null;
  }

  private computeDesiredPasserbyCount(): number {
    const h = chengduHourNow();
    const hourFactor =
      h >= 7 && h < 10 ? 0.85 : h >= 11 && h < 14 ? 0.92 : h >= 17 && h < 23 ? 1.0 : h < 6 ? 0.45 : 0.76;
    const blend = Math.max(0.35, Math.min(1.0, hourFactor * 0.65 + this.crowdWaveCurrent * 0.35));
    return Math.max(10, Math.min(PASSERBY_TOTAL, Math.round(8 + blend * (PASSERBY_TOTAL - 8))));
  }

  private isApproachingCarNear(px: number, pz: number): boolean {
    for (const mv of this.vehicles) {
      const laneCoord = mv.roadCenter + mv.laneOffset;
      const lat = Math.abs((mv.axis === 'x' ? pz : px) - laneCoord);
      if (lat > mv.width * 0.5 + 1.4) continue;
      const ahead = ((mv.axis === 'x' ? px : pz) - (mv.pos + mv.dir * mv.length * 0.5)) * mv.dir;
      if (ahead >= -2 && ahead < 16 && mv.curSpeed > 1.2) return true;
    }
    return false;
  }

  step(dt: number, externalPedestrians: readonly PedestrianProbe[], courtOccupied: boolean): void {
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    this.elapsed += safeDt;
    const sig = getTrafficSignals(this.elapsed);
    this.sig = sig;

    // Combine external pedestrians (players + AI residents) with active ambient walkers/joggers
    this.allPedBuf.length = 0;
    for (let i = 0; i < externalPedestrians.length; i++) {
      this.allPedBuf.push(externalPedestrians[i]);
    }
    for (const c of this.citizens) {
      if (c.active && c.role !== 'basketball') {
        this.allPedBuf.push({ x: c.x, z: c.z, isPlayer: false });
      }
    }

    // 1. Update 15 moving vehicles (signals, car-following, bus stops, pedestrian yield & horn)
    for (const mv of this.vehicles) {
      if (mv.hornCooldown > 0) mv.hornCooldown = Math.max(0, mv.hornCooldown - safeDt);
      if (mv.postHitHold > 0) mv.postHitHold = Math.max(0, mv.postHitHold - safeDt);

      let targetSpeed = mv.maxSpeed;
      const axisLight = mv.axis === 'x' ? sig.ew : sig.ns;

      // (a) Red/Yellow intersection stop lines
      if (axisLight !== 'green') {
        for (const ic of STREET_ROAD_CENTERS) {
          const stopLine = ic - mv.dir * (10.8 + mv.length * 0.5);
          const distToStop = (stopLine - mv.pos) * mv.dir;
          if (distToStop >= -0.3 && distToStop < 18.0) {
            targetSpeed = Math.min(targetSpeed, Math.max(0, (distToStop - 0.35) * 0.85));
          }
        }
      }

      // (b) Same-lane vehicle headway (wrap-aware)
      for (const other of this.vehicles) {
        if (other === mv) continue;
        if (other.axis !== mv.axis || other.roadCenter !== mv.roadCenter || other.dir !== mv.dir) continue;
        let gap = (other.pos - mv.pos) * mv.dir;
        if (gap < 0) gap += STREET_VEHICLE_LOOP_SPAN;
        const minCenterDist = (mv.length + other.length) * 0.5 + 3.2;
        if (gap < minCenterDist + 14.0) {
          targetSpeed = Math.min(targetSpeed, Math.max(0, (gap - minCenterDist) * 0.9));
        }
      }

      // (c) EV Bus 3s stop at Glass Bus Shelters
      if (mv.isBus) {
        if (mv.busCooldown > 0) mv.busCooldown -= safeDt;
        if (mv.busDwellTimer > 0) {
          mv.busDwellTimer -= safeDt;
          targetSpeed = 0;
        } else if (mv.busCooldown <= 0) {
          for (const bs of BUS_STOP_ANCHORS) {
            if (bs.axis === mv.axis && bs.roadCenter === mv.roadCenter && bs.dir === mv.dir) {
              const dStop = (bs.pos - mv.pos) * mv.dir;
              if (dStop >= -0.6 && dStop < 9.0) {
                if (dStop < 0.7) {
                  mv.busDwellTimer = 3.0;
                  mv.busCooldown = 14.0;
                  targetSpeed = 0;
                } else {
                  targetSpeed = Math.min(targetSpeed, dStop * 1.15);
                }
              }
            }
          }
        }
      }

      // (d) Yield to pedestrians (players, AI residents, passersby) in lane ahead + horn/flash
      let yielding = false;
      let closeHuman = false;
      let emergencyBrake = false;
      const laneCoord = mv.roadCenter + mv.laneOffset;
      const halfLen = mv.length * 0.5;
      const halfW = mv.width * 0.5;
      const front = mv.pos + mv.dir * halfLen;

      for (let i = 0; i < this.allPedBuf.length; i++) {
        const p = this.allPedBuf[i];
        const lat = Math.abs((mv.axis === 'x' ? p.z : p.x) - laneCoord);
        if (lat > halfW + 0.55) continue;
        const ahead = ((mv.axis === 'x' ? p.x : p.z) - front) * mv.dir;

        // Touching/overlapping vehicle body: emergency stop & hold briefly
        if (lat <= halfW + 0.38 && ahead >= -(mv.length + 0.35) && ahead < 0.35) {
          targetSpeed = 0;
          yielding = true;
          closeHuman = true;
          mv.postHitHold = Math.max(mv.postHitHold, 1.35);
          if (mv.curSpeed > 2.5) emergencyBrake = true;
          continue;
        }

        // Approaching pedestrian in lane ahead
        if (ahead >= -0.5 && ahead < 11.5) {
          const allowed = Math.max(0, (ahead - 1.5) * 1.1);
          if (allowed < targetSpeed) {
            targetSpeed = allowed;
            yielding = true;
          }
          if (ahead < 5.5) {
            closeHuman = true;
            if (mv.curSpeed > 4.2 && ahead < 4.5) {
              emergencyBrake = true;
            }
          }
        }
      }

      if (mv.postHitHold > 0) {
        targetSpeed = 0;
        yielding = true;
      }

      if (emergencyBrake && mv.hornCooldown <= 0) {
        mv.hornSeq += 1;
        mv.hornCooldown = 3.2;
        mv.blockTimer = 0;
      } else if (closeHuman && mv.curSpeed < 1.2) {
        mv.blockTimer += safeDt;
        if (mv.blockTimer >= 1.25 && mv.hornCooldown <= 0) {
          mv.hornSeq += 1;
          mv.hornCooldown = 3.5;
          mv.blockTimer = 0;
        }
      } else {
        mv.blockTimer = Math.max(0, mv.blockTimer - safeDt * 1.5);
      }

      mv.yielding = yielding;
      const accel = targetSpeed < mv.curSpeed ? (yielding ? 20.0 : 14.0) : 5.5;
      mv.curSpeed += (targetSpeed - mv.curSpeed) * Math.min(1, safeDt * accel);
      if (mv.curSpeed < 0.04) mv.curSpeed = 0;

      mv.pos += mv.dir * mv.curSpeed * safeDt;
      if (mv.pos > STREET_VEHICLE_LOOP_HALF) mv.pos -= STREET_VEHICLE_LOOP_SPAN;
      if (mv.pos < -STREET_VEHICLE_LOOP_HALF) mv.pos += STREET_VEHICLE_LOOP_SPAN;

      if (mv.axis === 'x') {
        mv.box.x = mv.pos;
        mv.box.z = laneCoord;
        mv.box.w = mv.length;
        mv.box.d = mv.width;
      } else {
        mv.box.x = laneCoord;
        mv.box.z = mv.pos;
        mv.box.w = mv.width;
        mv.box.d = mv.length;
      }
    }

    // 2. Crowd tide & 36 ambient citizens + B5 live basketball
    this.crowdWaveTimer -= safeDt;
    if (this.crowdWaveTimer <= 0) {
      this.crowdWaveTimer = 45 + Math.random() * 90;
      this.crowdWaveTarget = 0.15 + Math.random() * 0.85;
    }
    this.crowdWaveCurrent += (this.crowdWaveTarget - this.crowdWaveCurrent) * Math.min(1, safeDt * 0.08);
    const desiredPassers = this.computeDesiredPasserbyCount();
    let activePassers = 0;
    const activeBallers: SimCitizen[] = [];
    for (const c of this.citizens) {
      if (c.role === 'passerby' && c.active) activePassers++;
      if (c.role === 'basketball' && c.active) activeBallers.push(c);
    }

    // Live B5 basketball physics
    this.ballVisible = !courtOccupied && activeBallers.length >= 3;
    if (this.ballVisible) {
      const holder = activeBallers[this.ballHolderIdx % activeBallers.length];
      if (this.ballMode === 'dribble') {
        this.ballTimer -= safeDt;
        const bx = holder.x + Math.sin(holder.yaw) * 0.36;
        const bz = holder.z + Math.cos(holder.yaw) * 0.36;
        const bounce = Math.abs(Math.sin(this.elapsed * 8.5));
        this.ballX = bx;
        this.ballY = COURT_Y + 0.18 + bounce * 0.85;
        this.ballZ = bz;
        if (this.ballTimer <= 0) {
          this.ballFrom = { x: this.ballX, y: this.ballY, z: this.ballZ };
          this.ballFlightT = 0;
          if (Math.random() < 0.42) {
            this.ballMode = 'shoot';
            this.ballFlightDur = 0.95;
            const hoop = holder.x < -21 ? HOOP_WEST : HOOP_EAST;
            this.ballTo = { ...hoop };
            holder.jumpT = 0.45;
            this.ballNextHolder = (this.ballHolderIdx + 1) % activeBallers.length;
          } else {
            this.ballMode = 'pass';
            this.ballFlightDur = 0.55;
            this.ballNextHolder =
              (this.ballHolderIdx + 1 + Math.floor(Math.random() * (activeBallers.length - 1))) %
              activeBallers.length;
            const target = activeBallers[this.ballNextHolder];
            this.ballTo = { x: target.x, y: COURT_Y + 1.15, z: target.z };
          }
        }
      } else {
        this.ballFlightT += safeDt / this.ballFlightDur;
        const u = Math.min(1, this.ballFlightT);
        const arcH = this.ballMode === 'shoot' ? 2.4 : 0.85;
        this.ballX = this.ballFrom.x + (this.ballTo.x - this.ballFrom.x) * u;
        this.ballY = this.ballFrom.y + (this.ballTo.y - this.ballFrom.y) * u + Math.sin(u * Math.PI) * arcH;
        this.ballZ = this.ballFrom.z + (this.ballTo.z - this.ballFrom.z) * u;
        if (u >= 1) {
          this.ballHolderIdx = this.ballNextHolder;
          this.ballMode = 'dribble';
          this.ballTimer = 1.6 + Math.random() * 2.2;
        }
      }
    }

    let ballerSlotIdx = 0;
    for (const c of this.citizens) {
      if (c.role === 'basketball') {
        if (!c.alwaysActive) {
          c.cooldown -= safeDt;
          if (c.cooldown <= 0) {
            c.active = !c.active;
            c.cooldown = 35 + Math.random() * 65;
          }
        }
        if (!c.active) continue;
        const mySlot = ballerSlotIdx++;
        if (courtOccupied) {
          c.courtTargetX = -29 + mySlot * 4.2;
          c.courtTargetZ = -6.8;
        } else {
          c.courtRetargetIn -= safeDt;
          if (c.courtRetargetIn <= 0) {
            c.courtTargetX = -33.5 + Math.random() * 25.0;
            c.courtTargetZ = -32.0 + Math.random() * 20.0;
            c.courtRetargetIn = 1.6 + Math.random() * 2.4;
          }
        }
        const dx = c.courtTargetX - c.x;
        const dz = c.courtTargetZ - c.z;
        const dist = Math.hypot(dx, dz);
        const running = dist > 0.35;
        if (running) {
          const step = Math.min(dist, c.speed * safeDt);
          c.x += (dx / dist) * step;
          c.z += (dz / dist) * step;
          c.yaw = Math.atan2(dx, dz);
        } else if (courtOccupied) {
          c.yaw = Math.PI;
        } else {
          c.yaw = Math.atan2(this.ballX - c.x, this.ballZ - c.z);
        }
        const pushedBall = this.pushOutCitizen(c.x, c.z, false);
        if (pushedBall) {
          c.x = pushedBall.x;
          c.z = pushedBall.z;
        }
        if (c.jumpT > 0) c.jumpT = Math.max(0, c.jumpT - safeDt);
        c.moving = running;
        c.sprinting = true;
        continue;
      }

      if (c.role === 'jogger') {
        if (!c.alwaysActive) {
          c.cooldown -= safeDt;
          if (c.cooldown <= 0) {
            c.active = !c.active;
            c.cooldown = 40 + Math.random() * 80;
          }
        }
        if (!c.active) continue;
      }

      if (c.role === 'passerby') {
        if (!c.active) {
          c.cooldown -= safeDt;
          if (c.cooldown <= 0 && activePassers < desiredPassers) {
            const pickEdge = Math.random() < 0.6;
            c.waypoints = pickEdge
              ? PASSERBY_ROUTES[PASSERBY_EDGE_ROUTE_START + Math.floor(Math.random() * EDGE_ROUTE_COUNT)]
              : PASSERBY_ROUTES[Math.floor(Math.random() * PASSERBY_EDGE_ROUTE_START)];
            c.segIdx = 0;
            c.t = 0;
            c.offX = 0;
            c.offZ = 0;
            c.active = true;
            activePassers++;
          } else {
            continue;
          }
        }
      }

      const curA = c.waypoints[c.segIdx];
      const curB = c.waypoints[(c.segIdx + 1) % c.waypoints.length];
      const segDx = curB[0] - curA[0];
      const segDz = curB[1] - curA[1];
      const segLen = Math.max(0.5, Math.hypot(segDx, segDz));
      const px = curA[0] + segDx * c.t;
      const pz = curA[1] + segDz * c.t;

      // Passersby obey red/yellow pedestrian signals at the curb
      const waitingAtSignal =
        c.role === 'passerby' && isPedestrianRedAtCurb(px, pz, segDx / segLen, segDz / segLen, sig);

      // If already mid-crossing and a vehicle is approaching, briskly hurry out of the lane
      const hurryingAcrossRoad =
        c.role === 'passerby' && !waitingAtSignal && isInsideMainRoadway(px, pz) && this.isApproachingCarNear(px, pz);

      const tBefore = c.t;
      let segSwitched = false;
      if (!waitingAtSignal) {
        const moveSpeed = hurryingAcrossRoad ? Math.max(c.speed * 1.65, 2.45) : c.speed;
        c.t += (moveSpeed * safeDt) / segLen;
        if (c.t >= 1) {
          c.t -= 1;
          segSwitched = true;
          if (c.role === 'passerby' && c.segIdx + 1 >= c.waypoints.length - 1) {
            c.active = false;
            c.cooldown = 18 + Math.random() * 68;
            activePassers = Math.max(0, activePassers - 1);
            continue;
          }
          c.segIdx = (c.segIdx + 1) % c.waypoints.length;
        }
      }

      const nA = c.waypoints[c.segIdx];
      const nB = c.waypoints[(c.segIdx + 1) % c.waypoints.length];
      const nLen = Math.max(0.5, Math.hypot(nB[0] - nA[0], nB[1] - nA[1]));
      const dirX = (nB[0] - nA[0]) / nLen;
      const dirZ = (nB[1] - nA[1]) / nLen;
      let nx = nA[0] + (nB[0] - nA[0]) * c.t;
      let nz = nA[1] + (nB[1] - nA[1]) * c.t;

      const squeeze = c.stuckT > 2.5;
      let wantX = nx + c.offX;
      let wantZ = nz + c.offZ;
      let pushed = this.pushOutCitizen(wantX, wantZ, squeeze);
      if (pushed && (pushed.x - wantX) * dirX + (pushed.z - wantZ) * dirZ < -1e-4) {
        if (!segSwitched) c.t = tBefore;
        nx = nA[0] + (nB[0] - nA[0]) * c.t;
        nz = nA[1] + (nB[1] - nA[1]) * c.t;
        c.stuckT += safeDt;
        c.blockT += safeDt;
        if (c.blockT > 1.5) {
          c.slide = -c.slide;
          c.blockT = 0;
        }
        c.offX += -dirZ * c.slide * PUSH_SLIDE_SPEED * safeDt;
        c.offZ += dirX * c.slide * PUSH_SLIDE_SPEED * safeDt;
        wantX = nx + c.offX;
        wantZ = nz + c.offZ;
        pushed = this.pushOutCitizen(wantX, wantZ, squeeze) ?? { x: wantX, z: wantZ };
      } else {
        c.blockT = 0;
        c.stuckT = Math.max(0, c.stuckT - safeDt);
      }

      if (pushed) {
        c.offX = pushed.x - nx;
        c.offZ = pushed.z - nz;
      } else {
        const decay = 1 - Math.min(1, 0.5 * safeDt);
        c.offX *= decay;
        c.offZ *= decay;
      }

      c.x = nx + c.offX;
      c.z = nz + c.offZ;
      c.yaw = Math.atan2(nB[0] - nA[0], nB[1] - nA[1]);
      c.moving = !waitingAtSignal;
      c.sprinting = c.speed > 2.2 || hurryingAcrossRoad;
    }
  }

  getSnapshot(): StreetLifeSnapshot {
    const v: StreetVehicleSnap[] = this.vehicles.map((mv) => {
      const snap: StreetVehicleSnap = {
        p: q2(mv.pos),
        s: q2(mv.curSpeed),
        h: mv.hornSeq,
      };
      if (mv.yielding) snap.y = 1;
      return snap;
    });
    const c: StreetCitizenSnap[] = this.citizens.map((cit) => {
      const snap: StreetCitizenSnap = {
        a: cit.active ? 1 : 0,
        x: q2(cit.x),
        z: q2(cit.z),
        r: q3(cit.yaw),
        m: cit.moving ? 1 : 0,
      };
      if (cit.sprinting) snap.f = 1;
      if (cit.jumpT > 0) snap.j = q3(Math.sin((cit.jumpT / 0.45) * Math.PI) * 0.58);
      return snap;
    });
    const b: StreetBallSnap = {
      v: this.ballVisible ? 1 : 0,
      x: q2(this.ballX),
      y: q2(this.ballY),
      z: q2(this.ballZ),
    };
    return { t: q2(this.elapsed), v, c, b };
  }
}
