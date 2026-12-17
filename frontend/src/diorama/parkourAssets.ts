import * as THREE from 'three';
import type { DioramaTimeOfDay } from './dioramaPalette.js';

export type ParkourPowerupKind = 'magnet' | 'board' | 'boost';

function makeCanvasTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Sculpted, beveled, textured 3D asset factory for Chengdu Street Parkour.
 * Every geometry, material, and procedural CanvasTexture is created ONCE and
 * shared across all spawned entities so 60fps performance stays rock-solid.
 */
export class ParkourAssets {
  readonly geos: THREE.BufferGeometry[] = [];
  readonly mats: THREE.Material[] = [];
  readonly texs: THREE.Texture[] = [];

  // Shared coin & VFX
  readonly coinGeo: THREE.BufferGeometry;
  readonly coinRimMat: THREE.MeshStandardMaterial;
  readonly coinFaceMat: THREE.MeshStandardMaterial;
  readonly particleSphereGeo: THREE.SphereGeometry;
  readonly particleRingGeo: THREE.RingGeometry;
  readonly dustMat: THREE.MeshBasicMaterial;
  readonly goldSparkMat: THREE.MeshBasicMaterial;
  readonly cyanSparkMat: THREE.MeshBasicMaterial;
  readonly fireSparkMat: THREE.MeshBasicMaterial;

  // Sky dome textures for each time-of-day
  private readonly skyTexMap: Record<DioramaTimeOfDay, THREE.CanvasTexture>;
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.MeshBasicMaterial;

  // Shared obstacle geometries & materials
  private readonly barrierBodyGeo: THREE.BufferGeometry;
  private readonly barrierMat: THREE.MeshStandardMaterial;
  private readonly coneGeo: THREE.BufferGeometry;
  private readonly coneMat: THREE.MeshStandardMaterial;
  private readonly hazardDomeGeo: THREE.SphereGeometry;
  private readonly hazardLightMat: THREE.MeshBasicMaterial;

  private readonly busBodyGeo: THREE.BufferGeometry;
  private readonly busLiveryMat: THREE.MeshStandardMaterial;
  private readonly busRoofMat: THREE.MeshStandardMaterial;
  private readonly busGlassMat: THREE.MeshStandardMaterial;
  private readonly busLedMat: THREE.MeshBasicMaterial;
  private readonly busHeadlightMat: THREE.MeshBasicMaterial;
  private readonly busTaillightMat: THREE.MeshBasicMaterial;
  private readonly wheelTireGeo: THREE.BufferGeometry;
  private readonly wheelRimGeo: THREE.BufferGeometry;
  private readonly tireMat: THREE.MeshStandardMaterial;
  private readonly chromeMat: THREE.MeshStandardMaterial;
  private readonly darkSteelMat: THREE.MeshStandardMaterial;

  private readonly rampDeckGeo: THREE.BufferGeometry;
  private readonly rampDeckMat: THREE.MeshStandardMaterial;
  private readonly rampSideGeo: THREE.BufferGeometry;
  private readonly rampRailGeo: THREE.BufferGeometry;
  private readonly rampAccentMat: THREE.MeshStandardMaterial;

  private readonly gantryPillarGeo: THREE.BufferGeometry;
  private readonly gantryBaseGeo: THREE.BufferGeometry;
  private readonly gantryEavesGeo: THREE.BufferGeometry;
  private readonly gantryBannerGeo: THREE.BufferGeometry;
  private readonly gantryBannerMat: THREE.MeshStandardMaterial;
  private readonly lanternBodyGeo: THREE.BufferGeometry;
  private readonly lacquerRedMat: THREE.MeshStandardMaterial;
  private readonly goldTrimMat: THREE.MeshStandardMaterial;
  private readonly lanternGlowMat: THREE.MeshStandardMaterial;

  private readonly bikeWheelGeo: THREE.BufferGeometry;
  private readonly bikeFrameGeo: THREE.BufferGeometry;
  private readonly bikeBasketGeo: THREE.BufferGeometry;
  private readonly bikeBlueMat: THREE.MeshStandardMaterial;
  private readonly bikeYellowMat: THREE.MeshStandardMaterial;

  private readonly magnetUGeo: THREE.BufferGeometry;
  private readonly magnetTipGeo: THREE.BufferGeometry;
  private readonly magnetRedMat: THREE.MeshStandardMaterial;
  private readonly boardDeckGeo: THREE.BufferGeometry;
  private readonly boardDeckMat: THREE.MeshStandardMaterial;
  private readonly boardGlowMat: THREE.MeshBasicMaterial;
  private readonly flameCoreGeo: THREE.BufferGeometry;
  private readonly flameOuterGeo: THREE.BufferGeometry;
  private readonly flameCoreMat: THREE.MeshBasicMaterial;
  private readonly flameOuterMat: THREE.MeshStandardMaterial;
  private readonly haloGeo: THREE.TorusGeometry;

  constructor() {
    const g = <T extends THREE.BufferGeometry>(geo: T): T => {
      this.geos.push(geo);
      return geo;
    };
    const m = <T extends THREE.Material>(mat: T): T => {
      this.mats.push(mat);
      return mat;
    };
    const t = <T extends THREE.Texture>(tex: T): T => {
      this.texs.push(tex);
      return tex;
    };

    // ── 1. Vivid Gradient Sky Dome Textures (Bluer, richer Chengdu sunshine + clouds!) ──
    const buildSkyTex = (mode: DioramaTimeOfDay): THREE.CanvasTexture =>
      t(
        makeCanvasTex(1024, 512, (ctx, w, h) => {
          const grad = ctx.createLinearGradient(0, 0, 0, h * 0.65);
          if (mode === 'day') {
            grad.addColorStop(0.0, '#1256cc');
            grad.addColorStop(0.28, '#267ef0');
            grad.addColorStop(0.62, '#62b6ff');
            grad.addColorStop(1.0, '#bfe6ff');
          } else if (mode === 'dawn') {
            grad.addColorStop(0.0, '#183f8f');
            grad.addColorStop(0.32, '#3d7cd8');
            grad.addColorStop(0.68, '#f0a67c');
            grad.addColorStop(1.0, '#ffe3b3');
          } else if (mode === 'dusk') {
            grad.addColorStop(0.0, '#161b4d');
            grad.addColorStop(0.3, '#5b2d90');
            grad.addColorStop(0.62, '#e1538a');
            grad.addColorStop(0.86, '#fb923c');
            grad.addColorStop(1.0, '#fde68a');
          } else {
            grad.addColorStop(0.0, '#04091a');
            grad.addColorStop(0.42, '#0c1b3d');
            grad.addColorStop(0.78, '#17305e');
            grad.addColorStop(1.0, '#244578');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);

          // Lower hemisphere soft fill
          ctx.fillStyle =
            mode === 'night'
              ? '#0b162e'
              : mode === 'dusk'
                ? '#4a2b4a'
                : mode === 'dawn'
                  ? '#b8c4d9'
                  : '#9fd0f5';
          ctx.fillRect(0, h * 0.63, w, h * 0.37);

          if (mode === 'night') {
            // Crisp twinkling starfield
            for (let i = 0; i < 240; i++) {
              const sx = (i * 197.3) % w;
              const sy = ((i * 73.1) % (h * 0.46)) + 8;
              const r = i % 7 === 0 ? 1.8 : 1.0;
              ctx.fillStyle = `rgba(224, 242, 254, ${0.45 + (i % 5) * 0.12})`;
              ctx.beginPath();
              ctx.arc(sx, sy, r, 0, Math.PI * 2);
              ctx.fill();
            }
          } else {
            // Warm glowing sun disk + halo
            const sunX = mode === 'dusk' ? w * 0.72 : w * 0.28;
            const sunY = mode === 'day' ? h * 0.24 : h * 0.46;
            const sunGrad = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 120);
            sunGrad.addColorStop(0, 'rgba(255, 253, 240, 0.95)');
            sunGrad.addColorStop(0.28, 'rgba(255, 244, 200, 0.45)');
            sunGrad.addColorStop(1, 'rgba(255, 240, 190, 0)');
            ctx.fillStyle = sunGrad;
            ctx.beginPath();
            ctx.arc(sunX, sunY, 120, 0, Math.PI * 2);
            ctx.fill();

            // Soft sculpted Miyazaki cumulus cloud bands
            const cloudColor =
              mode === 'dusk'
                ? 'rgba(255, 206, 178, 0.55)'
                : mode === 'dawn'
                  ? 'rgba(255, 242, 230, 0.65)'
                  : 'rgba(255, 255, 255, 0.78)';
            const cloudShade =
              mode === 'dusk'
                ? 'rgba(147, 74, 138, 0.32)'
                : 'rgba(176, 214, 248, 0.35)';
            for (let i = 0; i < 16; i++) {
              const cx = ((i * 143) % (w - 80)) + 40;
              const cy = h * (0.24 + (i % 4) * 0.068);
              const bw = 54 + (i % 3) * 28;
              ctx.fillStyle = cloudShade;
              ctx.beginPath();
              ctx.ellipse(cx, cy + 7, bw * 0.9, 13, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = cloudColor;
              for (const [ox, oy, rx, ry] of [
                [-bw * 0.42, 2, bw * 0.36, 13],
                [0, -5, bw * 0.44, 18],
                [bw * 0.42, 3, bw * 0.34, 12],
              ] as const) {
                ctx.beginPath();
                ctx.ellipse(cx + ox, cy + oy, rx, ry, 0, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
        }),
      );

    this.skyTexMap = {
      day: buildSkyTex('day'),
      dawn: buildSkyTex('dawn'),
      dusk: buildSkyTex('dusk'),
      night: buildSkyTex('night'),
    };
    this.skyGeo = g(new THREE.SphereGeometry(420, 32, 20));
    this.skyMat = m(
      new THREE.MeshBasicMaterial({
        map: this.skyTexMap.day,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );

    // ── 2. Shared Metallic / Common Materials ──
    this.tireMat = m(new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 }));
    this.chromeMat = m(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.18, metalness: 0.88 }));
    this.darkSteelMat = m(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.4, metalness: 0.62 }));
    this.goldTrimMat = m(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#b45309',
        emissiveIntensity: 0.25,
        roughness: 0.26,
        metalness: 0.78,
      }),
    );

    // ── 3. Embossed Chamfered Chengdu Gold Coin ──
    const coinTex = t(
      makeCanvasTex(128, 128, (ctx, w, h) => {
        const rg = ctx.createRadialGradient(w * 0.38, h * 0.35, 6, w / 2, h / 2, w / 2);
        rg.addColorStop(0, '#fef9c3');
        rg.addColorStop(0.45, '#fbbf24');
        rg.addColorStop(0.85, '#d97706');
        rg.addColorStop(1, '#92400e');
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, w, h);
        // Outer milled ring
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, w * 0.41, 0, Math.PI * 2);
        ctx.stroke();
        // Lucky Chengdu square coin emblem in center
        ctx.strokeStyle = '#92400e';
        ctx.lineWidth = 5;
        ctx.strokeRect(w * 0.36, h * 0.36, w * 0.28, h * 0.28);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(w * 0.41, h * 0.41, w * 0.18, h * 0.18);
      }),
    );
    this.coinGeo = g(new THREE.CylinderGeometry(0.44, 0.44, 0.12, 24));
    this.coinGeo.rotateX(Math.PI / 2);
    this.coinRimMat = m(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#b45309',
        emissiveIntensity: 0.32,
        roughness: 0.25,
        metalness: 0.86,
      }),
    );
    this.coinFaceMat = m(
      new THREE.MeshStandardMaterial({
        map: coinTex,
        emissive: '#d97706',
        emissiveIntensity: 0.34,
        roughness: 0.2,
        metalness: 0.82,
      }),
    );

    // ── 4. VFX Particles ──
    this.particleSphereGeo = g(new THREE.SphereGeometry(0.14, 8, 8));
    this.particleRingGeo = g(new THREE.RingGeometry(0.36, 0.58, 24));
    this.particleRingGeo.rotateX(-Math.PI / 2);
    this.dustMat = m(new THREE.MeshBasicMaterial({ color: '#f1f5f9', transparent: true, opacity: 0.72 }));
    this.goldSparkMat = m(new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.94 }));
    this.cyanSparkMat = m(
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
    );
    this.fireSparkMat = m(new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.92 }));

    // ── 5. Sculpted Rounded Water-Filled Jersey Barrier + Traffic Cones ──
    const barrierProfile = new THREE.Shape();
    barrierProfile.moveTo(-0.34, 0.02);
    barrierProfile.lineTo(0.34, 0.02);
    barrierProfile.lineTo(0.3, 0.22);
    barrierProfile.quadraticCurveTo(0.18, 0.38, 0.15, 0.9);
    barrierProfile.quadraticCurveTo(0.14, 0.98, 0, 0.98);
    barrierProfile.quadraticCurveTo(-0.14, 0.98, -0.15, 0.9);
    barrierProfile.quadraticCurveTo(-0.18, 0.38, -0.3, 0.22);
    barrierProfile.closePath();
    this.barrierBodyGeo = g(
      new THREE.ExtrudeGeometry(barrierProfile, {
        depth: 1.72,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 3,
      }),
    );
    this.barrierBodyGeo.center();
    this.barrierBodyGeo.rotateY(Math.PI / 2);

    const barrierTex = t(
      makeCanvasTex(256, 128, (ctx, w, h) => {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#f97316';
        for (let x = -h; x < w + h; x += 56) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x + 28, 0);
          ctx.lineTo(x + 28 - h * 0.45, h);
          ctx.lineTo(x - h * 0.45, h);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(15,23,42,0.16)';
        ctx.fillRect(0, h * 0.78, w, h * 0.22);
      }),
    );
    barrierTex.wrapS = THREE.RepeatWrapping;
    barrierTex.repeat.set(1.2, 1);
    this.barrierMat = m(new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.38, metalness: 0.08 }));

    // Lathe Traffic Cone with smooth flared base & rounded tip
    const conePts = [
      new THREE.Vector2(0.24, 0),
      new THREE.Vector2(0.24, 0.05),
      new THREE.Vector2(0.16, 0.07),
      new THREE.Vector2(0.06, 0.68),
      new THREE.Vector2(0.025, 0.72),
      new THREE.Vector2(0, 0.72),
    ];
    this.coneGeo = g(new THREE.LatheGeometry(conePts, 16));
    const coneTex = t(
      makeCanvasTex(64, 128, (ctx, w, h) => {
        ctx.fillStyle = '#f97316';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, h * 0.28, w, h * 0.16);
        ctx.fillRect(0, h * 0.56, w, h * 0.12);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, h * 0.88, w, h * 0.12);
      }),
    );
    this.coneMat = m(new THREE.MeshStandardMaterial({ map: coneTex, roughness: 0.4 }));
    this.hazardDomeGeo = g(new THREE.SphereGeometry(0.11, 12, 10));
    this.hazardLightMat = m(new THREE.MeshBasicMaterial({ color: '#fde047' }));

    // ── 6. Streamlined Beveled Chengdu EV Bus (K12 烟火环线) ──
    const busProfile = new THREE.Shape();
    // Side silhouette along X = length (-5.1..+5.1), Y = height (0.38..2.75)
    busProfile.moveTo(-5.05, 0.44);
    busProfile.lineTo(5.0, 0.44);
    busProfile.quadraticCurveTo(5.18, 0.44, 5.18, 0.72);
    busProfile.lineTo(5.14, 2.35);
    busProfile.quadraticCurveTo(5.05, 2.75, 4.55, 2.75);
    busProfile.lineTo(-4.45, 2.75);
    // Aerodynamic sloped front windshield nose!
    busProfile.quadraticCurveTo(-5.02, 2.75, -5.12, 2.25);
    busProfile.lineTo(-5.18, 0.78);
    busProfile.quadraticCurveTo(-5.18, 0.44, -5.05, 0.44);
    this.busBodyGeo = g(
      new THREE.ExtrudeGeometry(busProfile, {
        depth: 2.24,
        bevelEnabled: true,
        bevelThickness: 0.12,
        bevelSize: 0.1,
        bevelSegments: 4,
      }),
    );
    // Extrude is along +Z -> center Z and rotate so bus length runs along Z, front nose faces -Z
    this.busBodyGeo.translate(0, 0, -1.12);
    this.busBodyGeo.rotateY(-Math.PI / 2);
    // Normalize ExtrudeGeometry world-meter UVs into [0..1] so the K12 emerald livery & windows wrap crisply!
    {
      const posAttr = this.busBodyGeo.getAttribute('position');
      const uvAttr = this.busBodyGeo.getAttribute('uv');
      for (let i = 0; i < posAttr.count; i++) {
        const z = posAttr.getZ(i);
        const y = posAttr.getY(i);
        const u = Math.max(0, Math.min(1, (z + 5.22) / 10.44));
        const v = Math.max(0, Math.min(1, (y - 0.36) / 2.48));
        uvAttr.setXY(i, u, v);
      }
      uvAttr.needsUpdate = true;
    }

    const busSideTex = t(
      makeCanvasTex(512, 256, (ctx, w, h) => {
        // Upper crisp pearl-white + sweeping emerald Chengdu EV wave livery
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(0, 0, w, h);
        const greenGrad = ctx.createLinearGradient(0, h * 0.5, w, h);
        greenGrad.addColorStop(0, '#059669');
        greenGrad.addColorStop(0.5, '#10b981');
        greenGrad.addColorStop(1, '#34d399');
        ctx.fillStyle = greenGrad;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.58);
        ctx.bezierCurveTo(w * 0.3, h * 0.48, w * 0.7, h * 0.68, w, h * 0.54);
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fill();
        // Glossy multi-pane tinted panoramic windows
        ctx.fillStyle = '#0f172a';
        for (let i = 0; i < 6; i++) {
          const wx = 22 + i * 78;
          ctx.beginPath();
          ctx.roundRect(wx, 34, 68, 92, 10);
          ctx.fill();
          // Glass sky highlight reflection
          ctx.fillStyle = 'rgba(186, 230, 253, 0.22)';
          ctx.beginPath();
          ctx.moveTo(wx + 8, 38);
          ctx.lineTo(wx + 34, 38);
          ctx.lineTo(wx + 16, 122);
          ctx.lineTo(wx + 4, 122);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#0f172a';
        }
        // Subtle silver accent stripe + badge text
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(16, h * 0.56, w - 32, 4);
        ctx.fillStyle = '#ecfdf5';
        ctx.font = 'bold 22px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText('成都新能源 · K12 烟火环线', 32, h * 0.76);
      }),
    );
    this.busLiveryMat = m(
      new THREE.MeshStandardMaterial({ map: busSideTex, roughness: 0.28, metalness: 0.18 }),
    );
    this.busRoofMat = m(
      new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.36, metalness: 0.14 }),
    );
    this.busGlassMat = m(
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.12, metalness: 0.8 }),
    );
    const ledTex = t(
      makeCanvasTex(256, 64, (ctx, w, h) => {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#fbbf24';
        ctx.font = 'bold 30px "PingFang SC", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('K12 烟火环线', w / 2, h / 2 + 1);
      }),
    );
    this.busLedMat = m(new THREE.MeshBasicMaterial({ map: ledTex }));
    this.busHeadlightMat = m(new THREE.MeshBasicMaterial({ color: '#fef9c3' }));
    this.busTaillightMat = m(new THREE.MeshBasicMaterial({ color: '#ff3b5c' }));

    this.wheelTireGeo = g(new THREE.CylinderGeometry(0.47, 0.47, 0.3, 18));
    this.wheelTireGeo.rotateZ(Math.PI / 2);
    this.wheelRimGeo = g(new THREE.CylinderGeometry(0.27, 0.27, 0.32, 14));
    this.wheelRimGeo.rotateZ(Math.PI / 2);

    // ── 7. Curved Concave Metallic Launch Ramp with Neon Chevrons & Chrome Handrails ──
    const rampLen = 5.6;
    const rampH = 2.74;
    const rampShape = new THREE.Shape();
    rampShape.moveTo(-rampLen / 2, 0);
    rampShape.lineTo(rampLen / 2, 0);
    rampShape.lineTo(rampLen / 2, rampH);
    // Gentle concave launch curve rising cleanly from asphalt to bus roof!
    rampShape.quadraticCurveTo(0.15, rampH * 0.42, -rampLen / 2, 0.06);
    rampShape.closePath();
    this.rampSideGeo = g(
      new THREE.ExtrudeGeometry(rampShape, {
        depth: 2.26,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 3,
      }),
    );
    this.rampSideGeo.translate(0, 0, -1.13);
    this.rampSideGeo.rotateY(-Math.PI / 2);

    // Curved deck skin slightly above the beveled ramp base, with +Y upward normals so chevrons shine!
    const deckSegs = 14;
    const deckPositions: number[] = [];
    const deckUvs: number[] = [];
    const deckIndices: number[] = [];
    const halfRampW = 1.08;
    for (let i = 0; i <= deckSegs; i++) {
      const u = i / deckSegs;
      const omt = 1 - u;
      const z = omt * omt * (-rampLen / 2) + 2 * omt * u * 0.15 + u * u * (rampLen / 2);
      const y = omt * omt * 0.14 + 2 * omt * u * (rampH * 0.42 + 0.1) + u * u * (rampH + 0.11);
      deckPositions.push(-halfRampW, y, z, halfRampW, y, z);
      deckUvs.push(0, u, 1, u);
      if (i < deckSegs) {
        const b = i * 2;
        // Counter-clockwise when viewed from +Y above -> outward normal points UP toward the sun!
        deckIndices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
    const deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPositions, 3));
    deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUvs, 2));
    deckGeo.setIndex(deckIndices);
    deckGeo.computeVertexNormals();
    this.rampDeckGeo = g(deckGeo);

    const rampTex = t(
      makeCanvasTex(256, 512, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, '#0f172a');
        bg.addColorStop(1, '#1e293b');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        // Side emerald safety strips
        ctx.fillStyle = '#10b981';
        ctx.fillRect(0, 0, 18, h);
        ctx.fillRect(w - 18, 0, 18, h);
        // Glowing golden-amber upward launch chevrons
        for (let y = 52; y < h - 20; y += 92) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 22;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(46, y + 36);
          ctx.lineTo(w / 2, y - 6);
          ctx.lineTo(w - 46, y + 36);
          ctx.stroke();
        }
      }),
    );
    this.rampDeckMat = m(
      new THREE.MeshStandardMaterial({
        map: rampTex,
        emissiveMap: rampTex,
        emissive: '#f59e0b',
        emissiveIntensity: 0.35,
        roughness: 0.35,
        metalness: 0.3,
        side: THREE.DoubleSide,
      }),
    );
    this.rampAccentMat = m(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.42, metalness: 0.55 }),
    );
    const railCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0.25, -rampLen / 2),
      new THREE.Vector3(0, rampH * 0.42 + 0.38, 0.15),
      new THREE.Vector3(0, rampH + 0.32, rampLen / 2),
    );
    this.rampRailGeo = g(new THREE.TubeGeometry(railCurve, 16, 0.06, 8, false));

    // ── 8. Ornate Chengdu Curved-Eaves Festival Lantern Arch (Slide Under!) ──
    this.gantryPillarGeo = g(new THREE.CylinderGeometry(0.11, 0.13, 2.9, 14));
    const basePts = [
      new THREE.Vector2(0.24, 0),
      new THREE.Vector2(0.22, 0.12),
      new THREE.Vector2(0.16, 0.24),
      new THREE.Vector2(0.13, 0.32),
    ];
    this.gantryBaseGeo = g(new THREE.LatheGeometry(basePts, 14));
    this.lacquerRedMat = m(
      new THREE.MeshStandardMaterial({
        color: '#b91c1c',
        emissive: '#7f1d1d',
        emissiveIntensity: 0.22,
        roughness: 0.34,
        metalness: 0.18,
      }),
    );

    // Sweeping upturned Chinese eaves silhouette
    const eavesShape = new THREE.Shape();
    eavesShape.moveTo(-1.72, 0.24);
    eavesShape.quadraticCurveTo(-1.45, 0.0, -1.0, 0.02);
    eavesShape.lineTo(1.0, 0.02);
    eavesShape.quadraticCurveTo(1.45, 0.0, 1.72, 0.24);
    eavesShape.lineTo(1.56, 0.42);
    eavesShape.quadraticCurveTo(1.1, 0.2, 0, 0.32);
    eavesShape.quadraticCurveTo(-1.1, 0.2, -1.56, 0.42);
    eavesShape.closePath();
    this.gantryEavesGeo = g(
      new THREE.ExtrudeGeometry(eavesShape, {
        depth: 0.38,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.03,
        bevelSegments: 2,
      }),
    );
    this.gantryEavesGeo.translate(0, 0, -0.19);

    const bannerTex = t(
      makeCanvasTex(512, 160, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, w, h);
        bg.addColorStop(0, '#991b1b');
        bg.addColorStop(0.5, '#dc2626');
        bg.addColorStop(1, '#991b1b');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 10;
        ctx.strokeRect(8, 8, w - 16, h - 16);
        ctx.fillStyle = '#fef08a';
        ctx.font = 'bold 46px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('蓉城烟火 · 低头滑铲 ↓↓', w / 2, h / 2 + 2);
      }),
    );
    this.gantryBannerGeo = g(new THREE.BoxGeometry(2.74, 0.86, 0.16));
    this.gantryBannerMat = m(
      new THREE.MeshStandardMaterial({
        map: bannerTex,
        emissiveMap: bannerTex,
        emissive: '#ef4444',
        emissiveIntensity: 0.28,
        roughness: 0.38,
      }),
    );

    // Sculpted ribbed palace lantern (LatheGeometry)
    const lanPts = [
      new THREE.Vector2(0, -0.28),
      new THREE.Vector2(0.08, -0.26),
      new THREE.Vector2(0.22, -0.14),
      new THREE.Vector2(0.25, 0),
      new THREE.Vector2(0.22, 0.14),
      new THREE.Vector2(0.08, 0.24),
      new THREE.Vector2(0, 0.25),
    ];
    this.lanternBodyGeo = g(new THREE.LatheGeometry(lanPts, 14));
    this.lanternGlowMat = m(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#f59e0b',
        emissiveIntensity: 0.85,
        roughness: 0.25,
      }),
    );

    // ── 9. Curved Tubular Shared Bikes ──
    this.bikeWheelGeo = g(new THREE.TorusGeometry(0.32, 0.048, 10, 20));
    const bikeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.46, 0.34, 0),
      new THREE.Vector3(-0.12, 0.66, 0),
      new THREE.Vector3(0.34, 0.68, 0),
      new THREE.Vector3(0.46, 0.34, 0),
    ]);
    this.bikeFrameGeo = g(new THREE.TubeGeometry(bikeCurve, 16, 0.036, 8, false));
    this.bikeBasketGeo = g(new THREE.CylinderGeometry(0.18, 0.13, 0.22, 8, 1, true));
    this.bikeBlueMat = m(new THREE.MeshStandardMaterial({ color: '#0ea5e9', roughness: 0.28, metalness: 0.48 }));
    this.bikeYellowMat = m(new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.28, metalness: 0.42 }));

    // ── 10. Recognizable Sculpted 3D Power-Up Models ──
    // U-Shaped Horseshoe Magnet
    const uPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI * (i / 16);
      uPts.push(new THREE.Vector3(Math.cos(a) * 0.32, Math.sin(a) * 0.34, 0));
    }
    uPts.unshift(new THREE.Vector3(0.32, -0.24, 0));
    uPts.push(new THREE.Vector3(-0.32, -0.24, 0));
    this.magnetUGeo = g(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(uPts), 24, 0.095, 10, false));
    this.magnetTipGeo = g(new THREE.CylinderGeometry(0.1, 0.1, 0.18, 10));
    this.magnetRedMat = m(
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#dc2626',
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.4,
      }),
    );

    // Sculpted Rounded Bamboo Hoverboard (surfboard silhouette with bevels!)
    const boardShape = new THREE.Shape();
    boardShape.moveTo(0, 0.72);
    boardShape.quadraticCurveTo(0.32, 0.56, 0.27, 0);
    boardShape.quadraticCurveTo(0.28, -0.58, 0, -0.72);
    boardShape.quadraticCurveTo(-0.28, -0.58, -0.27, 0);
    boardShape.quadraticCurveTo(-0.32, 0.56, 0, 0.72);
    this.boardDeckGeo = g(
      new THREE.ExtrudeGeometry(boardShape, {
        depth: 0.055,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.025,
        bevelSegments: 3,
      }),
    );
    this.boardDeckGeo.rotateX(Math.PI / 2);
    this.boardDeckMat = m(
      new THREE.MeshStandardMaterial({
        color: '#10b981',
        emissive: '#059669',
        emissiveIntensity: 0.55,
        roughness: 0.22,
        metalness: 0.48,
      }),
    );
    this.boardGlowMat = m(new THREE.MeshBasicMaterial({ color: '#6ee7b7' }));

    // Sculpted Flame Core for Red-Oil Boost
    const flamePts = [
      new THREE.Vector2(0, -0.34),
      new THREE.Vector2(0.28, -0.18),
      new THREE.Vector2(0.32, 0.04),
      new THREE.Vector2(0.16, 0.34),
      new THREE.Vector2(0, 0.52),
    ];
    this.flameOuterGeo = g(new THREE.LatheGeometry(flamePts, 14));
    this.flameCoreGeo = g(new THREE.LatheGeometry(flamePts.map((p) => p.clone().multiplyScalar(0.62)), 12));
    this.flameOuterMat = m(
      new THREE.MeshStandardMaterial({
        color: '#fb7185',
        emissive: '#e11d48',
        emissiveIntensity: 0.85,
        roughness: 0.2,
        transparent: true,
        opacity: 0.88,
      }),
    );
    this.flameCoreMat = m(new THREE.MeshBasicMaterial({ color: '#fef08a' }));
    this.haloGeo = g(new THREE.TorusGeometry(0.68, 0.048, 10, 28));
  }

  buildSkyDome(): THREE.Mesh {
    const dome = new THREE.Mesh(this.skyGeo, this.skyMat);
    dome.renderOrder = -10;
    return dome;
  }

  setSkyDomeTime(time: DioramaTimeOfDay): void {
    this.skyMat.map = this.skyTexMap[time] ?? this.skyTexMap.day;
    this.skyMat.needsUpdate = true;
  }

  buildCoin(): THREE.Mesh {
    // CylinderGeometry material groups: [0]=side rim, [1]=front face, [2]=back face
    return new THREE.Mesh(this.coinGeo, [this.coinRimMat, this.coinFaceMat, this.coinFaceMat]);
  }

  buildBarrier(): THREE.Group {
    const grp = new THREE.Group();
    const body = new THREE.Mesh(this.barrierBodyGeo, this.barrierMat);
    body.position.set(0, 0.5, 0);
    grp.add(body);

    // Sculpted reflective traffic cones flanking both ends
    for (const sx of [-1.14, 1.14]) {
      const cone = new THREE.Mesh(this.coneGeo, this.coneMat);
      cone.position.set(sx, 0, 0);
      grp.add(cone);
    }
    // Rounded amber hazard dome beacons on barrier top
    for (const sx of [-0.68, 0.68]) {
      const dome = new THREE.Mesh(this.hazardDomeGeo, this.hazardLightMat);
      dome.position.set(sx, 1.02, 0);
      grp.add(dome);
    }
    return grp;
  }

  buildBikes(): THREE.Group {
    const grp = new THREE.Group();
    const barGeo = this.geos[0]; // not used directly
    void barGeo;
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Group();
      const mat = i % 2 === 0 ? this.bikeBlueMat : this.bikeYellowMat;
      const w1 = new THREE.Mesh(this.bikeWheelGeo, this.tireMat);
      w1.position.set(-0.46, 0.34, 0);
      const w2 = new THREE.Mesh(this.bikeWheelGeo, this.tireMat);
      w2.position.set(0.46, 0.34, 0);
      const frame = new THREE.Mesh(this.bikeFrameGeo, mat);
      const basket = new THREE.Mesh(this.bikeBasketGeo, this.darkSteelMat);
      basket.position.set(0.44, 0.78, 0);
      b.add(w1, w2, frame, basket);
      b.position.set((i - 1) * 0.72, 0, i % 2 === 0 ? -0.16 : 0.16);
      b.rotation.y = (i - 1) * 0.18;
      grp.add(b);
    }
    return grp;
  }

  buildOverheadGantry(): THREE.Group {
    const grp = new THREE.Group();
    for (const sx of [-1.36, 1.36]) {
      const pillar = new THREE.Mesh(this.gantryPillarGeo, this.lacquerRedMat);
      pillar.position.set(sx, 1.45, 0);
      const base = new THREE.Mesh(this.gantryBaseGeo, this.goldTrimMat);
      base.position.set(sx, 0, 0);
      grp.add(pillar, base);
    }
    // Ornate upturned eaves roof crest + calligraphic Chengdu banner
    const eaves = new THREE.Mesh(this.gantryEavesGeo, this.goldTrimMat);
    eaves.position.set(0, 2.26, 0);
    const banner = new THREE.Mesh(this.gantryBannerGeo, this.gantryBannerMat);
    banner.position.set(0, 1.68, 0);
    grp.add(eaves, banner);

    // 3 Sculpted ribbed silk palace lanterns hanging along the eaves
    for (const sx of [-0.9, 0, 0.9]) {
      const lan = new THREE.Mesh(this.lanternBodyGeo, this.lanternGlowMat);
      lan.position.set(sx, 2.74, 0);
      grp.add(lan);
    }
    return grp;
  }

  buildBus(facingRunner: boolean): THREE.Group {
    const grp = new THREE.Group();
    const hull = new THREE.Mesh(this.busBodyGeo, [this.busLiveryMat, this.busRoofMat]);
    grp.add(hull);

    // Front panoramic curved windshield glass + glowing K12 LED route board
    const frontGlass = new THREE.Mesh(
      this.geos.find((geo) => geo.userData.tag === 'busFrontGlass') ??
        (() => {
          const geo = new THREE.BoxGeometry(2.14, 1.12, 0.14);
          geo.userData.tag = 'busFrontGlass';
          this.geos.push(geo);
          return geo;
        })(),
      this.busGlassMat,
    );
    frontGlass.position.set(0, 1.88, -5.18);
    frontGlass.rotation.x = 0.08;
    const ledSign = new THREE.Mesh(
      this.geos.find((geo) => geo.userData.tag === 'busLed') ??
        (() => {
          const geo = new THREE.PlaneGeometry(1.48, 0.34);
          geo.userData.tag = 'busLed';
          this.geos.push(geo);
          return geo;
        })(),
      this.busLedMat,
    );
    ledSign.position.set(0, 2.48, -5.24);
    ledSign.rotation.y = Math.PI;
    grp.add(frontGlass, ledSign);

    // Sleek rounded AC pod on roof + alloy wheels
    const acPodGeo =
      this.geos.find((geo) => geo.userData.tag === 'busAc') ??
      (() => {
        const geo = new THREE.CapsuleGeometry(0.55, 2.2, 6, 12);
        geo.rotateX(Math.PI / 2);
        geo.scale(1.2, 0.22, 1);
        geo.userData.tag = 'busAc';
        this.geos.push(geo);
        return geo;
      })();
    const acPod = new THREE.Mesh(acPodGeo, this.busRoofMat);
    acPod.position.set(0, 2.8, 0.4);
    grp.add(acPod);

    for (const sx of [-1.18, 1.18]) {
      for (const sz of [-3.25, 3.25]) {
        const tire = new THREE.Mesh(this.wheelTireGeo, this.tireMat);
        tire.position.set(sx, 0.47, sz);
        const rim = new THREE.Mesh(this.wheelRimGeo, this.chromeMat);
        rim.position.set(sx, 0.47, sz);
        grp.add(tire, rim);
      }
    }

    // Glowing round headlights & sleek red tail bar
    const lightGeo =
      this.geos.find((geo) => geo.userData.tag === 'busLamp') ??
      (() => {
        const geo = new THREE.CylinderGeometry(0.16, 0.16, 0.08, 12);
        geo.rotateX(Math.PI / 2);
        geo.userData.tag = 'busLamp';
        this.geos.push(geo);
        return geo;
      })();
    const frontMat = facingRunner ? this.busHeadlightMat : this.busTaillightMat;
    const rearMat = facingRunner ? this.busTaillightMat : this.busHeadlightMat;
    for (const sx of [-0.82, 0.82]) {
      const fl = new THREE.Mesh(lightGeo, frontMat);
      fl.position.set(sx, 0.78, -5.26);
      const rl = new THREE.Mesh(lightGeo, rearMat);
      rl.position.set(sx, 0.78, 5.26);
      grp.add(fl, rl);
    }
    return grp;
  }

  buildRamp(): THREE.Group {
    const grp = new THREE.Group();
    const base = new THREE.Mesh(this.rampSideGeo, this.rampAccentMat);
    const deck = new THREE.Mesh(this.rampDeckGeo, this.rampDeckMat);
    grp.add(base, deck);
    for (const sx of [-1.15, 1.15]) {
      const rail = new THREE.Mesh(this.rampRailGeo, this.chromeMat);
      rail.position.x = sx;
      grp.add(rail);
    }
    return grp;
  }

  buildPowerup(kind: ParkourPowerupKind): THREE.Group {
    const grp = new THREE.Group();
    const haloColor = kind === 'magnet' ? '#38bdf8' : kind === 'board' ? '#34d399' : '#fb7185';
    const haloMat = new THREE.MeshBasicMaterial({ color: haloColor, transparent: true, opacity: 0.85 });
    this.mats.push(haloMat);
    const halo = new THREE.Mesh(this.haloGeo, haloMat);
    grp.add(halo);

    if (kind === 'magnet') {
      const u = new THREE.Mesh(this.magnetUGeo, this.magnetRedMat);
      const tipL = new THREE.Mesh(this.magnetTipGeo, this.chromeMat);
      tipL.position.set(-0.32, -0.26, 0);
      const tipR = new THREE.Mesh(this.magnetTipGeo, this.chromeMat);
      tipR.position.set(0.32, -0.26, 0);
      grp.add(u, tipL, tipR);
    } else if (kind === 'board') {
      const miniBoard = new THREE.Mesh(this.boardDeckGeo, this.boardDeckMat);
      miniBoard.scale.setScalar(0.68);
      miniBoard.rotation.set(0.38, 0.4, 0.25);
      grp.add(miniBoard);
    } else {
      const outer = new THREE.Mesh(this.flameOuterGeo, this.flameOuterMat);
      const core = new THREE.Mesh(this.flameCoreGeo, this.flameCoreMat);
      grp.add(outer, core);
    }
    return grp;
  }

  buildHoverboard(): THREE.Group {
    const grp = new THREE.Group();
    const deck = new THREE.Mesh(this.boardDeckGeo, this.boardDeckMat);
    deck.position.y = 0.04;
    const glow = new THREE.Mesh(this.boardDeckGeo, this.boardGlowMat);
    glow.scale.set(1.08, 0.55, 1.05);
    glow.position.y = 0.0;
    grp.add(deck, glow);
    grp.visible = false;
    return grp;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.texs.length = 0;
  }
}
