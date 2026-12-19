import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { DIORAMA_COLLIDERS } from '@aitown/shared';
import { getDioramaGroundY } from './dioramaInfrastructure';
import { KART_COASTER_CIRCUIT, KART_COASTER_WALL_HALF_W, SKY_COASTER_RAMPS, sampleWalkableCoasterDeck } from './kartPhysics';
import { disposeThreeGroup } from './dioramaPalette';
import { createM67GrenadeModel } from './breakoutAssets';

let rapierReadyPromise: Promise<typeof RAPIER> | null = null;
function ensureRapier(): Promise<typeof RAPIER> {
  if (!rapierReadyPromise) {
    rapierReadyPromise = RAPIER.init().then(() => RAPIER);
  }
  return rapierReadyPromise;
}

export interface PhysicsExplosionEvent {
  x: number;
  y: number;
  z: number;
  radius: number;
  damage: number;
  isDrum: boolean;
  isEnemyGrenade?: boolean;
}

interface ExplosiveDrum {
  id: number;
  x: number;
  y: number;
  z: number;
  hp: number;
  exploded: boolean;
  fuseDelay: number; // >0 when triggered by nearby chain explosion
  mesh: THREE.Group;
  body: RAPIER.RigidBody | null;
}

interface DynamicProp {
  kind: 'crate' | 'cone' | 'barricade';
  x: number;
  y: number;
  z: number;
  radius: number;
  mesh: THREE.Group;
  body: RAPIER.RigidBody | null;
}

interface PhysicsGrenade {
  fuse: number;
  maxFuse: number;
  isEnemy: boolean;
  mesh: THREE.Group;
  glowSprite: THREE.Sprite | null;
  dangerRing: THREE.Mesh | null;
  body: RAPIER.RigidBody | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
}

export interface ActiveEnemyGrenadeInfo {
  x: number;
  y: number;
  z: number;
  fuse: number;
  maxFuse: number;
}

/** Curated tactical red oil drum coordinates along the B9 -> B5 -> B4 -> B1 breakout gauntlet */
const OIL_DRUM_SPOTS: ReadonlyArray<[number, number]> = [
  [118, 128],
  [82, 112],
  [58, 92],
  [54, 42],
  [48, -6],
  [12, 48],
  [-8, 56],
  [-48, 44],
  [-56, 12],
  [-52, -32],
  [-44, -56],
  [-74, -54],
  [-102, -62],
  [-126, -84],
];

/** Curated dynamic street props (crates, traffic cones, barricades) near intersections & roadblocks */
const DYNAMIC_PROP_SPOTS: ReadonlyArray<{ x: number; z: number; kind: 'crate' | 'cone' | 'barricade'; rotY: number }> = [
  { x: 132, z: 142, kind: 'cone', rotY: 0 },
  { x: 130, z: 140, kind: 'cone', rotY: 0.4 },
  { x: 116, z: 126, kind: 'crate', rotY: 0.2 },
  { x: 85, z: 110, kind: 'barricade', rotY: 0.6 },
  { x: 56, z: 90, kind: 'crate', rotY: 0.8 },
  { x: 52, z: 62, kind: 'cone', rotY: 0 },
  { x: 55, z: 60, kind: 'cone', rotY: 0.2 },
  { x: 48, z: 45, kind: 'barricade', rotY: 1.5 },
  { x: 46, z: 40, kind: 'crate', rotY: 0.4 },
  { x: 15, z: 50, kind: 'barricade', rotY: 0.1 },
  { x: -12, z: 54, kind: 'crate', rotY: 1.1 },
  { x: -46, z: 46, kind: 'cone', rotY: 0 },
  { x: -50, z: 42, kind: 'barricade', rotY: 0.2 },
  { x: -54, z: 10, kind: 'crate', rotY: 0.5 },
  { x: -50, z: -28, kind: 'barricade', rotY: 1.4 },
  { x: -53, z: -30, kind: 'cone', rotY: 0 },
  { x: -46, z: -52, kind: 'crate', rotY: 0.9 },
  { x: -72, z: -52, kind: 'barricade', rotY: 0.1 },
  { x: -98, z: -58, kind: 'crate', rotY: 0.3 },
  { x: -104, z: -60, kind: 'cone', rotY: 0 },
  { x: -124, z: -82, kind: 'barricade', rotY: 0.2 },
  { x: -129, z: -86, kind: 'crate', rotY: 0.7 },
];

export class BreakoutPhysicsWorld {
  readonly group = new THREE.Group();
  private world: RAPIER.World | null = null;
  private rapier: typeof RAPIER | null = null;
  private disposed = false;

  private readonly drums: ExplosiveDrum[] = [];
  private readonly props: DynamicProp[] = [];
  private readonly grenades: PhysicsGrenade[] = [];

  // Shared prop geometries & materials (minimal draw calls & zero per-object leaks!)
  private readonly drumBodyGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.06, 14);
  private readonly drumStripeGeo = new THREE.CylinderGeometry(0.366, 0.366, 0.22, 14);
  private readonly drumRimGeo = new THREE.TorusGeometry(0.365, 0.024, 6, 14);
  private readonly drumMat = new THREE.MeshStandardMaterial({ color: '#c82323', roughness: 0.42, metalness: 0.45 });
  private readonly drumStripeMat = new THREE.MeshStandardMaterial({
    color: '#facc15',
    emissive: '#f59e0b',
    emissiveIntensity: 0.45,
    roughness: 0.5,
  });

  private readonly crateGeo = new THREE.BoxGeometry(0.92, 0.84, 0.92);
  private readonly crateTrimGeo = new THREE.BoxGeometry(0.96, 0.14, 0.96);
  private readonly crateMat = new THREE.MeshStandardMaterial({ color: '#9c7248', roughness: 0.84 });
  private readonly crateTrimMat = new THREE.MeshStandardMaterial({ color: '#6b4b2d', roughness: 0.88 });

  private readonly coneGeo = new THREE.ConeGeometry(0.22, 0.68, 10);
  private readonly coneStripeGeo = new THREE.CylinderGeometry(0.11, 0.15, 0.14, 10);
  private readonly coneBaseGeo = new THREE.BoxGeometry(0.46, 0.06, 0.46);
  private readonly coneMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.52 });
  private readonly coneStripeMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 });

  private readonly barGeo = new THREE.BoxGeometry(1.75, 0.78, 0.22);
  private readonly barStripeGeo = new THREE.BoxGeometry(1.78, 0.24, 0.24);
  private readonly barMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.58 });
  private readonly darkMetalMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.55, metalness: 0.5 });

  private readonly dangerRingGeo = new THREE.RingGeometry(5.9, 6.5, 36);
  private readonly dangerRingMat = new THREE.MeshBasicMaterial({
    color: '#ff2d20',
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  private readonly onExplosion: (ev: PhysicsExplosionEvent) => void;
  private readonly glowSpriteMat: THREE.SpriteMaterial;
  private readonly enemyGrenadeGlowMat: THREE.SpriteMaterial;
  private accumulator = 0;

  constructor(
    onExplosion: (ev: PhysicsExplosionEvent) => void,
    glowTexture: THREE.Texture,
  ) {
    this.group.name = 'BreakoutRapierPhysicsProps';
    this.dangerRingGeo.rotateX(-Math.PI / 2);
    this.onExplosion = onExplosion;
    this.glowSpriteMat = new THREE.SpriteMaterial({
      map: glowTexture,
      color: '#ff6b2b',
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.enemyGrenadeGlowMat = new THREE.SpriteMaterial({
      map: glowTexture,
      color: '#ff2d20',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.spawnInitialMeshes();

    void ensureRapier().then((R) => {
      if (this.disposed) return;
      this.rapier = R;
      this.initRapierWorld(R);
    });
  }

  private spawnInitialMeshes(): void {
    this.drumRimGeo.rotateX(Math.PI / 2);

    // 1. Explosive Red Oil Drums
    OIL_DRUM_SPOTS.forEach(([x, z], idx) => {
      const gy = getDioramaGroundY(x, z);
      const g = new THREE.Group();
      g.position.set(x, gy + 0.53, z);

      const body = new THREE.Mesh(this.drumBodyGeo, this.drumMat);
      body.castShadow = true;
      body.receiveShadow = true;
      const stripe = new THREE.Mesh(this.drumStripeGeo, this.drumStripeMat);
      const rimTop = new THREE.Mesh(this.drumRimGeo, this.darkMetalMat);
      rimTop.position.y = 0.34;
      const rimBot = new THREE.Mesh(this.drumRimGeo, this.darkMetalMat);
      rimBot.position.y = -0.34;
      const glow = new THREE.Sprite(this.glowSpriteMat);
      glow.position.y = 0.62;
      glow.scale.set(0.85, 0.85, 1);
      g.add(body, stripe, rimTop, rimBot, glow);
      this.group.add(g);

      this.drums.push({
        id: idx,
        x,
        y: gy + 0.53,
        z,
        hp: 36,
        exploded: false,
        fuseDelay: 0,
        mesh: g,
        body: null,
      });
    });

    // 2. Dynamic Street Props (crates, cones, barricades)
    for (const sp of DYNAMIC_PROP_SPOTS) {
      const gy = getDioramaGroundY(sp.x, sp.z);
      const g = new THREE.Group();
      let halfH = 0.42;
      let radius = 0.62;

      if (sp.kind === 'crate') {
        const box = new THREE.Mesh(this.crateGeo, this.crateMat);
        box.castShadow = true;
        box.receiveShadow = true;
        const trimT = new THREE.Mesh(this.crateTrimGeo, this.crateTrimMat);
        trimT.position.y = 0.34;
        const trimB = new THREE.Mesh(this.crateTrimGeo, this.crateTrimMat);
        trimB.position.y = -0.34;
        g.add(box, trimT, trimB);
        halfH = 0.42;
        radius = 0.65;
      } else if (sp.kind === 'cone') {
        const base = new THREE.Mesh(this.coneBaseGeo, this.darkMetalMat);
        base.position.y = -0.31;
        const cone = new THREE.Mesh(this.coneGeo, this.coneMat);
        const band = new THREE.Mesh(this.coneStripeGeo, this.coneStripeMat);
        band.position.y = 0.04;
        g.add(base, cone, band);
        halfH = 0.34;
        radius = 0.32;
      } else {
        const board = new THREE.Mesh(this.barGeo, this.barMat);
        board.castShadow = true;
        board.receiveShadow = true;
        const stripe = new THREE.Mesh(this.barStripeGeo, this.darkMetalMat);
        g.add(board, stripe);
        halfH = 0.39;
        radius = 0.95;
      }

      g.position.set(sp.x, gy + halfH, sp.z);
      g.rotation.y = sp.rotY;
      this.group.add(g);

      this.props.push({
        kind: sp.kind,
        x: sp.x,
        y: gy + halfH,
        z: sp.z,
        radius,
        mesh: g,
        body: null,
      });
    }
  }

  private initRapierWorld(R: typeof RAPIER): void {
    const world = new R.World({ x: 0, y: -15.5, z: 0 });
    this.world = world;

    // Ground slab + B1 Helipad rooftop slab
    world.createCollider(R.ColliderDesc.cuboid(165, 0.5, 165).setTranslation(0, -0.32, 0));
    world.createCollider(R.ColliderDesc.cuboid(22, 0.5, 20).setTranslation(-119, 39.7, -117));

    // 锦官云霄高空透明赛道 + 接地匝道静态桥面碰撞体（防止手雷上下穿透）
    this.addSkyCoasterDeckColliders(R, world);

    // Static world colliders from shared diorama dataset (buildings, parked cars, shelter walls/benches, bins, lockers, props)
    for (const c of DIORAMA_COLLIDERS) {
      if (
        c.kind !== 'building' &&
        c.kind !== 'parkedCar' &&
        c.kind !== 'shelterWall' &&
        c.kind !== 'shelterBench' &&
        c.kind !== 'trashBin' &&
        c.kind !== 'parcelLocker' &&
        c.kind !== 'powerBox' &&
        c.kind !== 'planter' &&
        c.kind !== 'kiosk' &&
        c.kind !== 'bench' &&
        c.kind !== 'streetProp'
      ) {
        continue;
      }
      const gy = getDioramaGroundY(c.x, c.z);
      const desc = R.ColliderDesc.cuboid(c.w * 0.5, c.h * 0.5, c.d * 0.5)
        .setTranslation(c.x, gy + c.h * 0.5, c.z);
      if (c.rotY) {
        const half = c.rotY * 0.5;
        desc.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
      }
      world.createCollider(desc);
    }

    // Attach sleeping dynamic bodies to active oil drums
    for (const d of this.drums) {
      if (d.exploded) continue;
      const rb = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(d.x, d.y, d.z)
          .setLinearDamping(0.5)
          .setAngularDamping(0.6)
          .setCanSleep(true),
      );
      world.createCollider(R.ColliderDesc.cylinder(0.53, 0.36).setDensity(2.4).setRestitution(0.25), rb);
      rb.sleep();
      d.body = rb;
    }

    // Attach sleeping dynamic bodies to street props
    for (const p of this.props) {
      const half = p.mesh.rotation.y * 0.5;
      const rb = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(p.x, p.y, p.z)
          .setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) })
          .setLinearDamping(0.35)
          .setAngularDamping(0.45)
          .setCanSleep(true),
      );
      const col =
        p.kind === 'crate'
          ? R.ColliderDesc.cuboid(0.46, 0.42, 0.46).setDensity(0.8).setRestitution(0.22)
          : p.kind === 'cone'
            ? R.ColliderDesc.cylinder(0.34, 0.2).setDensity(0.35).setRestitution(0.35)
            : R.ColliderDesc.cuboid(0.87, 0.39, 0.12).setDensity(0.9).setRestitution(0.2);
      world.createCollider(col, rb);
      rb.sleep();
      p.body = rb;
    }

    // Upgrade any already-in-flight grenades into Rapier bodies
    for (const g of this.grenades) {
      if (!g.body) this.attachGrenadeBody(R, world, g);
    }
  }

  /** 为高空透明赛道主环与两条接地匝道逐段生成贴合坡度、侧倾的薄盒静态碰撞体 */
  private addSkyCoasterDeckColliders(R: typeof RAPIER, world: RAPIER.World): void {
    const halfThick = 0.11;
    const tmpMat = new THREE.Matrix4();
    const tmpQuat = new THREE.Quaternion();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const trueUp = new THREE.Vector3();
    const center = new THREE.Vector3();

    const addSegment = (
      ax: number, ay: number, az: number, arx: number, arz: number, aBank: number, aHalfW: number,
      bx: number, by: number, bz: number, brx: number, brz: number, bBank: number, bHalfW: number,
    ): void => {
      const segLen = Math.hypot(bx - ax, by - ay, bz - az);
      if (segLen < 1e-4) return;
      fwd.set(bx - ax, by - ay, bz - az).divideScalar(segLen);

      const bank = (aBank + bBank) * 0.5;
      let rx = (arx + brx) * 0.5;
      let rz = (arz + brz) * 0.5;
      const rLen = Math.max(1e-5, Math.hypot(rx, rz));
      rx /= rLen;
      rz /= rLen;
      const cosB = Math.cos(bank);
      const sinB = Math.sin(bank);
      up.set(rx * sinB, cosB, rz * sinB);
      right.copy(up).cross(fwd);
      if (right.lengthSq() < 1e-6) return;
      right.normalize();
      trueUp.copy(fwd).cross(right).normalize();

      tmpMat.makeBasis(right, trueUp, fwd);
      tmpQuat.setFromRotationMatrix(tmpMat);
      center
        .set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5)
        .addScaledVector(trueUp, -halfThick);

      world.createCollider(
        R.ColliderDesc.cuboid((aHalfW + bHalfW) * 0.5, halfThick, segLen * 0.5)
          .setTranslation(center.x, center.y, center.z)
          .setRotation({ x: tmpQuat.x, y: tmpQuat.y, z: tmpQuat.z, w: tmpQuat.w }),
      );
    };

    const nodes = KART_COASTER_CIRCUIT.nodes;
    const n = nodes.length;
    const mainHalfW = KART_COASTER_WALL_HALF_W + 0.1;
    for (let i = 0; i < n; i += 2) {
      const a = nodes[i];
      const b = nodes[(i + 2) % n];
      addSegment(
        a.x, a.y, a.z, a.rx, a.rz, a.bankAngle, mainHalfW,
        b.x, b.y, b.z, b.rx, b.rz, b.bankAngle, mainHalfW,
      );
    }

    for (const ramp of SKY_COASTER_RAMPS) {
      const rNodes = ramp.nodes;
      for (let i = 0; i < rNodes.length - 1; i++) {
        const a = rNodes[i];
        const b = rNodes[i + 1];
        addSegment(
          a.x, a.y, a.z, a.rx, a.rz, 0, a.halfW,
          b.x, b.y, b.z, b.rx, b.rz, 0, b.halfW,
        );
      }
    }
  }

  private grenadeSurfaceY(x: number, y: number, z: number): number {
    const groundY = getDioramaGroundY(x, z);
    const deck = sampleWalkableCoasterDeck(x, y, z);
    if (deck && y >= deck.deckY - 0.2) return Math.max(groundY, deck.deckY);
    return groundY;
  }

  private attachGrenadeBody(R: typeof RAPIER, world: RAPIER.World, g: PhysicsGrenade): void {
    const rb = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(g.pos.x, g.pos.y, g.pos.z)
        .setLinvel(g.vel.x, g.vel.y, g.vel.z)
        .setAngvel({ x: 8, y: 5, z: -6 })
        .setLinearDamping(0.25)
        .setAngularDamping(0.35)
        .setCcdEnabled(true),
    );
    world.createCollider(
      R.ColliderDesc.ball(0.13).setDensity(3.0).setRestitution(0.46).setFriction(0.65),
      rb,
    );
    g.body = rb;
  }

  spawnGrenade(origin: THREE.Vector3, velocity: THREE.Vector3, fuseSeconds = 2.0, isEnemy = false): void {
    const mesh = createM67GrenadeModel(isEnemy);
    // Slightly scale up M67 (1.28x) so cast-iron oval silhouette, yellow/red band, spoon & pin ring read crisply mid-flight
    mesh.scale.setScalar(1.28);
    mesh.position.copy(origin);
    let glowSprite: THREE.Sprite | null = null;
    let dangerRing: THREE.Mesh | null = null;
    if (isEnemy) {
      glowSprite = new THREE.Sprite(this.enemyGrenadeGlowMat);
      glowSprite.scale.set(0.85, 0.85, 1);
      mesh.add(glowSprite);

      // Pulsing 6.5m red ground blast-radius indicator so players clearly see enemy grenade threat zone!
      dangerRing = new THREE.Mesh(this.dangerRingGeo, this.dangerRingMat);
      dangerRing.position.set(origin.x, this.grenadeSurfaceY(origin.x, origin.y, origin.z) + 0.06, origin.z);
      this.group.add(dangerRing);
    }
    this.group.add(mesh);
    const g: PhysicsGrenade = {
      fuse: fuseSeconds,
      maxFuse: Math.max(0.2, fuseSeconds),
      isEnemy,
      mesh,
      glowSprite,
      dangerRing,
      body: null,
      pos: origin.clone(),
      vel: velocity.clone(),
    };
    if (this.rapier && this.world) {
      this.attachGrenadeBody(this.rapier, this.world, g);
    }
    this.grenades.push(g);
  }

  getActiveEnemyGrenades(): ActiveEnemyGrenadeInfo[] {
    const out: ActiveEnemyGrenadeInfo[] = [];
    for (const g of this.grenades) {
      if (!g.isEnemy) continue;
      out.push({ x: g.pos.x, y: g.pos.y, z: g.pos.z, fuse: g.fuse, maxFuse: g.maxFuse });
    }
    return out;
  }

  /** Analytic ray hit test against active explosive oil drums */
  raycastDrum(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
  ): { drumId: number; dist: number; point: THREE.Vector3 } | null {
    let best: { drumId: number; dist: number; point: THREE.Vector3 } | null = null;
    for (const d of this.drums) {
      if (d.exploded) continue;
      const toX = d.x - origin.x;
      const toY = d.y - origin.y;
      const toZ = d.z - origin.z;
      const proj = toX * dir.x + toY * dir.y + toZ * dir.z;
      if (proj < 0.2 || proj > maxDist) continue;
      const px = origin.x + dir.x * proj;
      const py = origin.y + dir.y * proj;
      const pz = origin.z + dir.z * proj;
      const horiz2 = (px - d.x) * (px - d.x) + (pz - d.z) * (pz - d.z);
      if (horiz2 <= 0.44 * 0.44 && Math.abs(py - d.y) <= 0.58) {
        if (!best || proj < best.dist) {
          best = { drumId: d.id, dist: proj, point: new THREE.Vector3(px, py, pz) };
        }
      }
    }
    return best;
  }

  /** Apply bullet knockback impulse to dynamic street crates/cones/barricades */
  hitPropBullet(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): THREE.Vector3 | null {
    if (!this.world) return null;
    for (const p of this.props) {
      if (!p.body) continue;
      const toX = p.x - origin.x;
      const toY = p.y - origin.y;
      const toZ = p.z - origin.z;
      const proj = toX * dir.x + toY * dir.y + toZ * dir.z;
      if (proj < 0.3 || proj > maxDist) continue;
      const px = origin.x + dir.x * proj;
      const py = origin.y + dir.y * proj;
      const pz = origin.z + dir.z * proj;
      const dx = px - p.x;
      const dy = py - p.y;
      const dz = pz - p.z;
      if (dx * dx + dy * dy + dz * dz <= p.radius * p.radius) {
        p.body.wakeUp();
        const push = p.kind === 'cone' ? 3.2 : 6.5;
        p.body.applyImpulse({ x: dir.x * push, y: 2.2, z: dir.z * push }, true);
        p.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * 2, y: 1.5, z: (Math.random() - 0.5) * 2 }, true);
        return new THREE.Vector3(px, py, pz);
      }
    }
    return null;
  }

  damageDrum(drumId: number, dmg: number): boolean {
    const d = this.drums[drumId];
    if (!d || d.exploded) return false;
    d.hp -= dmg;
    if (d.hp <= 0) {
      this.detonateDrum(d);
      return true;
    }
    // Slight knock when shot before detonation
    if (d.body) {
      d.body.wakeUp();
      d.body.applyImpulse({ x: (Math.random() - 0.5) * 1.4, y: 1.2, z: (Math.random() - 0.5) * 1.4 }, true);
    }
    return false;
  }

  private detonateDrum(d: ExplosiveDrum): void {
    if (d.exploded) return;
    d.exploded = true;
    this.group.remove(d.mesh);
    if (d.body && this.world) {
      this.world.removeRigidBody(d.body);
      d.body = null;
    }
    this.applyExplosionImpulse(d.x, d.y, d.z, 14.5, 22);
    this.onExplosion({ x: d.x, y: d.y, z: d.z, radius: 11.5, damage: 245, isDrum: true });
  }

  /** Launches dynamic crates/cones/barricades and triggers chain-reaction fuses on nearby oil drums */
  applyExplosionImpulse(x: number, y: number, z: number, radius: number, force: number): void {
    const r2 = radius * radius;
    for (const p of this.props) {
      if (!p.body) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      const dz = p.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.max(0.6, Math.sqrt(d2));
      const falloff = 1 - dist / radius;
      const scale = force * falloff * (p.kind === 'cone' ? 0.35 : 1.0);
      p.body.wakeUp();
      p.body.applyImpulse(
        {
          x: (dx / dist) * scale,
          y: scale * 0.72 + 4.5 * falloff,
          z: (dz / dist) * scale,
        },
        true,
      );
      p.body.applyTorqueImpulse(
        {
          x: (Math.random() - 0.5) * scale * 0.6,
          y: (Math.random() - 0.5) * scale * 0.6,
          z: (Math.random() - 0.5) * scale * 0.6,
        },
        true,
      );
    }

    // Trigger chain-reaction fuse on adjacent red oil drums
    for (const d of this.drums) {
      if (d.exploded || d.fuseDelay > 0) continue;
      const dx = d.x - x;
      const dz = d.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist < radius * 0.92) {
        d.fuseDelay = 0.16 + dist * 0.02;
        if (d.body) {
          d.body.wakeUp();
          d.body.applyImpulse({ x: (dx / Math.max(0.5, dist)) * 7, y: 5.5, z: (dz / Math.max(0.5, dist)) * 7 }, true);
        }
      }
    }
  }

  getActiveDrumPositions(): ReadonlyArray<{ x: number; z: number }> {
    const out: Array<{ x: number; z: number }> = [];
    for (const d of this.drums) {
      if (!d.exploded) out.push({ x: d.x, z: d.z });
    }
    return out;
  }

  step(dt: number): void {
    // 1. Chain-reaction drum fuses
    for (const d of this.drums) {
      if (!d.exploded && d.fuseDelay > 0) {
        d.fuseDelay -= dt;
        if (d.fuseDelay <= 0) this.detonateDrum(d);
      }
    }

    // 2. Fixed-timestep Rapier simulation (max 2 substeps per frame so iGPU never spirals)
    if (this.world) {
      this.accumulator = Math.min(0.05, this.accumulator + dt);
      const fixed = 1 / 60;
      let steps = 0;
      while (this.accumulator >= fixed && steps < 2) {
        this.world.step();
        this.accumulator -= fixed;
        steps++;
      }

      // Sync active non-sleeping drums
      for (const d of this.drums) {
        if (d.exploded || !d.body || d.body.isSleeping()) continue;
        const t = d.body.translation();
        const r = d.body.rotation();
        d.x = t.x;
        d.y = t.y;
        d.z = t.z;
        d.mesh.position.set(t.x, t.y, t.z);
        d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }

      // Sync active non-sleeping props
      for (const p of this.props) {
        if (!p.body || p.body.isSleeping()) continue;
        const t = p.body.translation();
        const r = p.body.rotation();
        p.x = t.x;
        p.y = t.y;
        p.z = t.z;
        p.mesh.position.set(t.x, t.y, t.z);
        p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }
    }

    // 3. Update physics grenades
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.fuse -= dt;
      if (g.body) {
        const t = g.body.translation();
        const r = g.body.rotation();
        g.pos.set(t.x, t.y, t.z);
        g.mesh.position.set(t.x, t.y, t.z);
        g.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      } else {
        // Fallback while WASM initializes on frame 1
        g.vel.y -= 15.5 * dt;
        g.pos.addScaledVector(g.vel, dt);
        const gy = getDioramaGroundY(g.pos.x, g.pos.z) + 0.14;
        if (g.pos.y < gy) {
          g.pos.y = gy;
          g.vel.y = Math.abs(g.vel.y) * 0.44;
          g.vel.x *= 0.65;
          g.vel.z *= 0.65;
        }
        g.mesh.position.copy(g.pos);
      }

      if (g.glowSprite) {
        const pulse = 0.65 + Math.abs(Math.sin(g.fuse * 14)) * 0.5;
        g.glowSprite.scale.set(pulse, pulse, 1);
      }
      if (g.dangerRing) {
        const surfaceY = this.grenadeSurfaceY(g.pos.x, g.pos.y, g.pos.z);
        g.dangerRing.position.set(g.pos.x, Math.min(g.pos.y, surfaceY) + 0.06, g.pos.z);
        const urgency = 1 - THREE.MathUtils.clamp(g.fuse / g.maxFuse, 0, 1);
        const s = 0.92 + Math.abs(Math.sin(g.fuse * (10 + urgency * 18))) * 0.1;
        g.dangerRing.scale.set(s, 1, s);
      }

      if (g.fuse <= 0) {
        this.group.remove(g.mesh);
        disposeThreeGroup(g.mesh, [this.enemyGrenadeGlowMat]);
        if (g.dangerRing) this.group.remove(g.dangerRing);
        if (g.body && this.world) this.world.removeRigidBody(g.body);
        this.grenades.splice(i, 1);
        this.applyExplosionImpulse(g.pos.x, g.pos.y, g.pos.z, g.isEnemy ? 7.5 : 11.5, g.isEnemy ? 11 : 16);
        this.onExplosion({
          x: g.pos.x,
          y: g.pos.y,
          z: g.pos.z,
          radius: g.isEnemy ? 6.5 : 9.2,
          damage: g.isEnemy ? 42 : 210,
          isDrum: false,
          isEnemyGrenade: g.isEnemy,
        });
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    disposeThreeGroup(
      this.group,
      [
        this.drumMat,
        this.drumStripeMat,
        this.crateMat,
        this.crateTrimMat,
        this.coneMat,
        this.coneStripeMat,
        this.barMat,
        this.darkMetalMat,
        this.dangerRingMat,
        this.glowSpriteMat,
        this.enemyGrenadeGlowMat,
      ],
      undefined,
      [
        this.drumBodyGeo,
        this.drumStripeGeo,
        this.drumRimGeo,
        this.crateGeo,
        this.crateTrimGeo,
        this.coneGeo,
        this.coneStripeGeo,
        this.coneBaseGeo,
        this.barGeo,
        this.barStripeGeo,
        this.dangerRingGeo,
      ],
    );
  }
}
