import {
  BASKETBALL_COURT_SPOTS,
  BUS_STOP_ANCHORS,
  BUS_SURFACE_LOOPS,
  DIORAMA_COLLIDERS,
  GARAGE_TRIPS,
  JOGGER_RING_CCW,
  JOGGER_RING_CW,
  LIVE_AUDIENCE_ENTRY_PATHS,
  LIVE_AUDIENCE_SPOTS,
  LIVE_MUSIC_STAGE,
  PASSERBY_EDGE_ROUTE_START,
  PASSERBY_ROUTES,
  STREET_CITIZEN_SPECS,
  STREET_ROAD_CENTERS,
  STREET_VEHICLE_SPECS,
  dioramaColliderAabb,
  dioramaPushOutOfCollider,
  getTrafficSignals,
  isInsideMainRoadway,
  isPedestrianRedAtCurb,
  sampleVehiclePath,
  type DioramaCollider,
  type StreetBallSnap,
  type StreetCitizenSnap,
  type StreetLifeSnapshot,
  type StreetVehicleSnap,
  type TrafficSignalStates,
  type VehiclePath,
} from '@aitown/shared';

export interface PedestrianProbe {
  x: number;
  z: number;
  isPlayer: boolean;
}

interface SimVehicle {
  path: VehiclePath;
  s: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  dirX: number;
  dirZ: number;
  visible: boolean;
  parkedGarageIdx: number;
  dwellTimer: number;
  tripSeq: number;
  maxSpeed: number;
  curSpeed: number;
  length: number;
  width: number;
  isBus: boolean;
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
  role: 'basketball' | 'jogger' | 'passerby' | 'audience';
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
  watching: boolean;
  audState?: 'approaching' | 'listening' | 'leaving';
  audSpotIdx?: number;
  audPortalIdx?: number;
  audDwellTimer?: number;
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
  private readonly activeVehicleBoxes: DioramaCollider[] = [];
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
    this.blockSet = buildPushSet(DIORAMA_COLLIDERS.filter((c) => c.solid !== false && c.blocking));
    this.minorSet = buildPushSet(DIORAMA_COLLIDERS.filter((c) => c.solid !== false && !c.blocking));

    this.vehicles = STREET_VEHICLE_SPECS.map((sp, idx) => {
      const isBus = sp.kind === 'bus';
      const path = isBus
        ? BUS_SURFACE_LOOPS[sp.initPathIndex % BUS_SURFACE_LOOPS.length]
        : GARAGE_TRIPS[sp.initPathIndex % GARAGE_TRIPS.length];
      const s = sp.initProgress * path.totalLen;
      const pose = sampleVehiclePath(path, s);
      return {
        path,
        s,
        x: pose.x,
        y: pose.y,
        z: pose.z,
        yaw: pose.yaw,
        pitch: pose.pitch,
        dirX: pose.dirX,
        dirZ: pose.dirZ,
        visible: true,
        parkedGarageIdx: path.toGarageIdx,
        dwellTimer: 0,
        tripSeq: idx,
        maxSpeed: sp.maxSpeed,
        curSpeed: sp.maxSpeed * 0.75,
        length: sp.length,
        width: sp.width,
        isBus,
        busDwellTimer: 0,
        busCooldown: 0,
        hornSeq: 0,
        hornCooldown: 0,
        blockTimer: 0,
        postHitHold: 0,
        yielding: false,
        box: {
          kind: 'parkedCar',
          x: pose.x,
          z: pose.z,
          w: sp.width,
          d: sp.length,
          h: sp.height,
          rotY: pose.yaw,
          blocking: true,
          variant: 0,
        },
      };
    });
    this.syncActiveVehicleBoxes();

    this.citizens = STREET_CITIZEN_SPECS.map((sp) => {
      if (sp.role === 'audience') {
        const spotIdx = sp.routeIndex % LIVE_AUDIENCE_SPOTS.length;
        const portalIdx = sp.routeIndex % LIVE_AUDIENCE_ENTRY_PATHS.length;
        const spot = LIVE_AUDIENCE_SPOTS[spotIdx];
        const entryPath = LIVE_AUDIENCE_ENTRY_PATHS[portalIdx];
        const stageX = LIVE_MUSIC_STAGE.stageCenter.x;
        const stageZ = LIVE_MUSIC_STAGE.stageCenter.z;
        const isPreListening = sp.routeIndex < 4;
        const isPreApproaching = sp.routeIndex === 4;
        const waypoints = [...entryPath, spot];
        const startX = isPreListening ? spot[0] : entryPath[0][0];
        const startZ = isPreListening ? spot[1] : entryPath[0][1];
        return {
          role: 'audience',
          active: isPreListening || isPreApproaching,
          alwaysActive: sp.alwaysActive,
          cooldown: isPreListening || isPreApproaching ? 0 : 14,
          waypoints,
          segIdx: isPreListening ? waypoints.length - 1 : 0,
          t: 0,
          speed: sp.speed,
          x: startX,
          z: startZ,
          yaw: Math.atan2(stageX - startX, stageZ - startZ),
          moving: isPreApproaching,
          sprinting: false,
          watching: isPreListening,
          audState: isPreListening ? 'listening' : 'approaching',
          audSpotIdx: spotIdx,
          audPortalIdx: portalIdx,
          audDwellTimer: isPreListening ? 30 + sp.routeIndex * 22 : 0,
          courtTargetX: 0,
          courtTargetZ: 0,
          courtRetargetIn: 0,
          jumpT: 0,
          offX: 0,
          offZ: 0,
          slide: sp.visualIdx % 2 === 0 ? 1 : -1,
          blockT: 0,
          stuckT: 0,
        };
      }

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
        watching: false,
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
    return this.activeVehicleBoxes;
  }

  private syncActiveVehicleBoxes(): void {
    this.activeVehicleBoxes.length = 0;
    for (const mv of this.vehicles) {
      if (mv.visible && mv.y > -0.8) {
        this.activeVehicleBoxes.push(mv.box);
      }
    }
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
    for (const vb of this.activeVehicleBoxes) {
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
      if (!mv.visible || mv.y < -0.5 || mv.curSpeed <= 1.2) continue;
      const dx = px - mv.x;
      const dz = pz - mv.z;
      const lat = Math.abs(dx * -mv.dirZ + dz * mv.dirX);
      if (lat > mv.width * 0.5 + 1.4) continue;
      const ahead = dx * mv.dirX + dz * mv.dirZ - mv.length * 0.5;
      if (ahead >= -2 && ahead < 16) return true;
    }
    return false;
  }

  private isExitClear(path: VehiclePath, self: SimVehicle): boolean {
    const start = sampleVehiclePath(path, 0);
    const crest = sampleVehiclePath(path, Math.min(12, path.totalLen));
    for (const other of this.vehicles) {
      if (other === self || !other.visible) continue;
      if (
        Math.hypot(other.x - start.x, other.z - start.z) < 10.5 ||
        Math.hypot(other.x - crest.x, other.z - crest.z) < 9.5
      ) {
        return false;
      }
    }
    return true;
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

    // 1. Update 15 moving vehicles (4 surface EV buses + 11 garage-to-garage cars/SUVs)
    for (const mv of this.vehicles) {
      if (mv.hornCooldown > 0) mv.hornCooldown = Math.max(0, mv.hornCooldown - safeDt);
      if (mv.postHitHold > 0) mv.postHitHold = Math.max(0, mv.postHitHold - safeDt);

      // Parked inside underground garage waiting to dispatch onto next surface trip
      if (!mv.visible) {
        mv.dwellTimer -= safeDt;
        if (mv.dwellTimer <= 0) {
          const candidates = GARAGE_TRIPS.filter((p) => p.fromGarageIdx === mv.parkedGarageIdx);
          const nextPath =
            candidates.length > 0
              ? candidates[mv.tripSeq % candidates.length]
              : GARAGE_TRIPS[mv.tripSeq % GARAGE_TRIPS.length];
          if (this.isExitClear(nextPath, mv)) {
            mv.path = nextPath;
            mv.s = 0;
            mv.visible = true;
            mv.curSpeed = 2.2;
            mv.tripSeq += 1;
            const pose = sampleVehiclePath(mv.path, 0);
            mv.x = pose.x;
            mv.y = pose.y;
            mv.z = pose.z;
            mv.yaw = pose.yaw;
            mv.pitch = pose.pitch;
            mv.dirX = pose.dirX;
            mv.dirZ = pose.dirZ;
            mv.box.x = pose.x;
            mv.box.z = pose.z;
            mv.box.rotY = pose.yaw;
          } else {
            mv.dwellTimer = 0.6;
          }
        }
        continue;
      }

      let targetSpeed = mv.maxSpeed;
      const onRamp = mv.y < -0.04 || Math.abs(mv.pitch) > 0.04;
      if (onRamp) {
        targetSpeed = Math.min(targetSpeed, 4.4);
      }

      // Gently slow for upcoming 90-degree corners (look 7m ahead along path)
      const lookPose = sampleVehiclePath(mv.path, mv.s + 7.5);
      const turnDot = mv.dirX * lookPose.dirX + mv.dirZ * lookPose.dirZ;
      if (turnDot < 0.86) {
        targetSpeed = Math.min(targetSpeed, 5.2);
      }

      // (a) Red/Yellow intersection stop lines on the 4 central signalized avenues (±52)
      if (!onRamp) {
        const headingEW = Math.abs(mv.dirX) > 0.82;
        const headingNS = Math.abs(mv.dirZ) > 0.82;
        if (headingEW && sig.ew !== 'green') {
          const onCentralAve = Math.abs(mv.z - -52) < 6.0 || Math.abs(mv.z - 52) < 6.0;
          if (onCentralAve) {
            const sign = Math.sign(mv.dirX);
            for (const ic of STREET_ROAD_CENTERS) {
              const stopLine = ic - sign * (10.8 + mv.length * 0.5);
              const distToStop = (stopLine - mv.x) * sign;
              if (distToStop >= -0.3 && distToStop < 18.0) {
                targetSpeed = Math.min(targetSpeed, Math.max(0, (distToStop - 0.35) * 0.85));
              }
            }
          }
        } else if (headingNS && sig.ns !== 'green') {
          const onCentralAve = Math.abs(mv.x - -52) < 6.0 || Math.abs(mv.x - 52) < 6.0;
          if (onCentralAve) {
            const sign = Math.sign(mv.dirZ);
            for (const ic of STREET_ROAD_CENTERS) {
              const stopLine = ic - sign * (10.8 + mv.length * 0.5);
              const distToStop = (stopLine - mv.z) * sign;
              if (distToStop >= -0.3 && distToStop < 18.0) {
                targetSpeed = Math.min(targetSpeed, Math.max(0, (distToStop - 0.35) * 0.85));
              }
            }
          }
        }
      }

      // (b) 2D car-following headway (same direction / merging corridors & corners)
      for (const other of this.vehicles) {
        if (other === mv || !other.visible) continue;
        const dx = other.x - mv.x;
        const dz = other.z - mv.z;
        const ahead = dx * mv.dirX + dz * mv.dirZ;
        if (ahead <= 0 || ahead > 26) continue;
        const lat = Math.abs(dx * -mv.dirZ + dz * mv.dirX);
        const dot = mv.dirX * other.dirX + mv.dirZ * other.dirZ;
        if (dot > 0.45 && lat < (mv.width + other.width) * 0.55 + 0.65) {
          const minCenterDist = (mv.length + other.length) * 0.5 + 3.0;
          if (ahead < minCenterDist + 14.0) {
            targetSpeed = Math.min(targetSpeed, Math.max(0, (ahead - minCenterDist) * 0.9));
          }
        }
      }

      // (c) EV Bus 3s stop at the 4 Glass Bus Shelters
      if (mv.isBus) {
        if (mv.busCooldown > 0) mv.busCooldown -= safeDt;
        if (mv.busDwellTimer > 0) {
          mv.busDwellTimer -= safeDt;
          targetSpeed = 0;
        } else if (mv.busCooldown <= 0) {
          for (const bs of BUS_STOP_ANCHORS) {
            const align = mv.dirX * bs.dirX + mv.dirZ * bs.dirZ;
            if (align < 0.85) continue;
            const dx = bs.x - mv.x;
            const dz = bs.z - mv.z;
            const lat = Math.abs(dx * -bs.dirZ + dz * bs.dirX);
            if (lat > 1.8) continue;
            const dStop = dx * bs.dirX + dz * bs.dirZ;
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

      // (d) Yield to pedestrians (players, AI residents, passersby) in lane ahead + horn/flash
      let yielding = false;
      let closeHuman = false;
      let emergencyBrake = false;
      if (mv.y > -0.35) {
        const halfLen = mv.length * 0.5;
        const halfW = mv.width * 0.5;

        for (let i = 0; i < this.allPedBuf.length; i++) {
          const p = this.allPedBuf[i];
          const dx = p.x - mv.x;
          const dz = p.z - mv.z;
          const lat = Math.abs(dx * -mv.dirZ + dz * mv.dirX);
          if (lat > halfW + 0.55) continue;
          const ahead = dx * mv.dirX + dz * mv.dirZ - halfLen;

          if (lat <= halfW + 0.38 && ahead >= -(mv.length + 0.35) && ahead < 0.35) {
            targetSpeed = 0;
            yielding = true;
            closeHuman = true;
            mv.postHitHold = Math.max(mv.postHitHold, 1.35);
            if (mv.curSpeed > 2.5) emergencyBrake = true;
            continue;
          }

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

      mv.s += mv.curSpeed * safeDt;
      if (mv.path.closed) {
        mv.s = ((mv.s % mv.path.totalLen) + mv.path.totalLen) % mv.path.totalLen;
      } else if (mv.s >= mv.path.totalLen - 0.1) {
        // Vehicle completely descended into destination underground garage
        mv.visible = false;
        mv.curSpeed = 0;
        mv.yielding = false;
        mv.parkedGarageIdx = mv.path.toGarageIdx;
        mv.dwellTimer = 2.6 + ((mv.tripSeq * 1.43) % 3.8);
        continue;
      }

      const pose = sampleVehiclePath(mv.path, mv.s);
      mv.x = pose.x;
      mv.y = pose.y;
      mv.z = pose.z;
      mv.yaw = pose.yaw;
      mv.pitch = pose.pitch;
      mv.dirX = pose.dirX;
      mv.dirZ = pose.dirZ;

      mv.box.x = pose.x;
      mv.box.z = pose.z;
      mv.box.w = mv.width;
      mv.box.d = mv.length;
      mv.box.rotY = pose.yaw;
    }
    this.syncActiveVehicleBoxes();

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
    const occupiedAudSpots = new Set<number>();
    let activeAudienceCount = 0;
    for (const c of this.citizens) {
      if (c.role === 'audience' && c.active) {
        activeAudienceCount++;
        if (c.audState !== 'leaving' && c.audSpotIdx !== undefined) occupiedAudSpots.add(c.audSpotIdx);
      }
    }

    for (const c of this.citizens) {
      if (c.role === 'audience') {
        const stageX = LIVE_MUSIC_STAGE.stageCenter.x;
        const stageZ = LIVE_MUSIC_STAGE.stageCenter.z;
        if (!c.active) {
          c.cooldown -= safeDt;
          if (c.cooldown <= 0 && activeAudienceCount < 5) {
            const freeSpots: number[] = [];
            for (let s = 0; s < LIVE_AUDIENCE_SPOTS.length; s++) {
              if (!occupiedAudSpots.has(s)) freeSpots.push(s);
            }
            const spotIdx =
              freeSpots.length > 0
                ? freeSpots[Math.floor(Math.random() * freeSpots.length)]
                : Math.floor(Math.random() * LIVE_AUDIENCE_SPOTS.length);
            const portalIdx = Math.floor(Math.random() * LIVE_AUDIENCE_ENTRY_PATHS.length);
            const entryPath = LIVE_AUDIENCE_ENTRY_PATHS[portalIdx];
            const spot = LIVE_AUDIENCE_SPOTS[spotIdx];
            c.audSpotIdx = spotIdx;
            c.audPortalIdx = portalIdx;
            occupiedAudSpots.add(spotIdx);
            c.waypoints = [...entryPath, spot];
            c.segIdx = 0;
            c.t = 0;
            c.x = entryPath[0][0];
            c.z = entryPath[0][1];
            c.audState = 'approaching';
            c.watching = false;
            c.moving = true;
            c.active = true;
            activeAudienceCount++;
          }
          continue;
        }

        if (c.audState === 'listening') {
          c.moving = false;
          c.watching = true;
          c.yaw = Math.atan2(stageX - c.x, stageZ - c.z);
          c.audDwellTimer = (c.audDwellTimer ?? 60) - safeDt;
          if (c.audDwellTimer <= 0 && activeAudienceCount >= 4) {
            const exitPortalIdx = Math.floor(Math.random() * LIVE_AUDIENCE_ENTRY_PATHS.length);
            const exitPath = [...LIVE_AUDIENCE_ENTRY_PATHS[exitPortalIdx]].reverse();
            c.waypoints = [[c.x, c.z], ...exitPath];
            c.segIdx = 0;
            c.t = 0;
            c.audState = 'leaving';
            c.watching = false;
            c.moving = true;
          }
          continue;
        }

        const a = c.waypoints[c.segIdx];
        const b = c.waypoints[Math.min(c.segIdx + 1, c.waypoints.length - 1)];
        const sdx = b[0] - a[0];
        const sdz = b[1] - a[1];
        const sLen = Math.max(0.25, Math.hypot(sdx, sdz));
        c.t += (c.speed * safeDt) / sLen;
        if (c.t >= 1) {
          if (c.segIdx + 1 >= c.waypoints.length - 1) {
            c.x = b[0];
            c.z = b[1];
            if (c.audState === 'approaching') {
              c.audState = 'listening';
              c.watching = true;
              c.moving = false;
              c.yaw = Math.atan2(stageX - c.x, stageZ - c.z);
              c.audDwellTimer = 50 + Math.random() * 75;
            } else {
              c.active = false;
              c.moving = false;
              c.watching = false;
              c.cooldown = 10 + Math.random() * 18;
              activeAudienceCount = Math.max(0, activeAudienceCount - 1);
            }
            continue;
          }
          c.t -= 1;
          c.segIdx++;
        }
        const na = c.waypoints[c.segIdx];
        const nb = c.waypoints[Math.min(c.segIdx + 1, c.waypoints.length - 1)];
        c.x = na[0] + (nb[0] - na[0]) * c.t;
        c.z = na[1] + (nb[1] - na[1]) * c.t;
        c.yaw = Math.atan2(nb[0] - na[0], nb[1] - na[1]);
        c.moving = true;
        c.watching = false;
        continue;
      }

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
        x: q2(mv.x),
        y: q2(mv.y),
        z: q2(mv.z),
        r: q3(mv.yaw),
        s: q2(mv.curSpeed),
        v: mv.visible ? 1 : 0,
        h: mv.hornSeq,
      };
      if (Math.abs(mv.pitch) > 0.005) snap.p = q3(mv.pitch);
      if (mv.yielding) snap.b = 1;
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
      if (cit.watching) snap.w = 1;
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
