import * as THREE from 'three';
import type { DioramaTimeOfDay } from './dioramaPalette';

/** Curved Earth sphere sitting cleanly beneath the 332m×332m Chengdu diorama plinth (bottom y = -12.3m, shadow y = -15.5m). */
export const EARTH_RADIUS = 950;
export const EARTH_CENTER_Y = -968;

export interface EarthGlobeHandle {
  group: THREE.Group;
  update: (elapsed: number, camY: number, time: DioramaTimeOfDay, isRain: boolean) => void;
  dispose: () => void;
}

function makeSeededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Smooth periodic 2D value noise wrapped along X so equirectangular poles & seams stay seamless. */
function periodicFbm(u: number, v: number): number {
  const a = u * Math.PI * 2;
  const b = v * Math.PI;
  const n1 = Math.sin(a * 2 + 0.7) * Math.cos(b * 2.2 - 0.4) * 0.52;
  const n2 = Math.sin(a * 5 - 1.3 + Math.sin(b * 3)) * Math.sin(b * 4.5 + 0.5) * 0.28;
  const n3 = Math.cos(a * 9 + 2.1 - b * 5) * Math.cos(b * 8.0 + 1.1) * 0.14;
  const n4 = Math.sin(a * 17 - b * 11 + 0.8) * 0.06;
  return n1 + n2 + n3 + n4;
}

/**
 * Generates paired equirectangular Earth surface albedo + night city-lights emissive textures.
 * The North Pole (v=0) sits directly under the Chengdu diorama as the lush Sichuan Basin,
 * transitioning seamlessly into East Asian coastlines, mountain ranges, and sapphire oceans.
 */
function createEarthTextures(): { dayMap: THREE.CanvasTexture; nightLightsMap: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;

  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = w;
  dayCanvas.height = h;
  const dCtx = dayCanvas.getContext('2d')!;
  const dayImg = dCtx.createImageData(w, h);
  const dData = dayImg.data;

  const nightCanvas = document.createElement('canvas');
  nightCanvas.width = w;
  nightCanvas.height = h;
  const nCtx = nightCanvas.getContext('2d')!;
  nCtx.fillStyle = '#000000';
  nCtx.fillRect(0, 0, w, h);

  const rand = makeSeededRand(20261217);

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = North Pole (under Chengdu), 1 = South Pole
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const idx = (y * w + x) * 4;

      // Polar cap (Sichuan Basin & East Asia heartland around the diorama) smoothly tapers into continents & oceans
      const polarLandBias = Math.max(0, 1 - v / 0.23) * 0.72;
      const southCap = Math.max(0, (v - 0.86) / 0.14);
      const elev = periodicFbm(u, v) + polarLandBias + (v > 0.22 && v < 0.74 ? -0.08 : 0);

      let r = 0;
      let g = 0;
      let b = 0;

      if (southCap > 0.25) {
        // Southern polar ice cap
        const ice = Math.min(1, (southCap - 0.25) * 1.4);
        r = Math.round(190 + ice * 52);
        g = Math.round(212 + ice * 38);
        b = Math.round(230 + ice * 22);
      } else if (elev < 0.02) {
        // Deep sapphire ocean -> turquoise coastal shelf
        const depth = Math.min(1, Math.max(0, (-elev + 0.02) / 0.65));
        const shelf = Math.max(0, 1 - depth * 4.5);
        r = Math.round(14 + (1 - depth) * 20 + shelf * 28);
        g = Math.round(48 + (1 - depth) * 58 + shelf * 66);
        b = Math.round(108 + (1 - depth) * 76 + shelf * 36);
      } else {
        // Landmass: lush Sichuan greens -> warm golden hills -> snow-dusted western plateaus
        const hNorm = Math.min(1, (elev - 0.02) / 0.75);
        const arid = Math.max(0, Math.sin(u * Math.PI * 2 + 1.8) * Math.sin(v * Math.PI * 1.6));
        if (hNorm < 0.48) {
          const t = hNorm / 0.48;
          r = Math.round(76 + t * 52 + arid * 66);
          g = Math.round(124 + t * 28 + arid * 22);
          b = Math.round(70 + t * 18 - arid * 12);
        } else if (hNorm < 0.8) {
          const t = (hNorm - 0.48) / 0.32;
          r = Math.round(128 + t * 44 + arid * 32);
          g = Math.round(152 - t * 18 + arid * 8);
          b = Math.round(88 + t * 14);
        } else {
          const t = (hNorm - 0.8) / 0.2;
          r = Math.round(172 + t * 62);
          g = Math.round(150 + t * 84);
          b = Math.round(118 + t * 114);
        }
        // Subtle softening right under the diorama plinth so street-level edge blends calmly
        if (v < 0.09) {
          const calm = 1 - v / 0.09;
          r = Math.round(r * (1 - calm * 0.28) + 98 * calm * 0.28);
          g = Math.round(g * (1 - calm * 0.28) + 122 * calm * 0.28);
          b = Math.round(b * (1 - calm * 0.28) + 86 * calm * 0.28);
        }
      }

      dData[idx] = Math.min(255, Math.max(0, r));
      dData[idx + 1] = Math.min(255, Math.max(0, g));
      dData[idx + 2] = Math.min(255, Math.max(0, b));
      dData[idx + 3] = 255;
    }
  }
  dCtx.putImageData(dayImg, 0, 0);

  // Paint delicate glowing golden metropolitan clusters & coastal highway webs for night mode
  for (let i = 0; i < 340; i++) {
    const u = rand();
    const v = 0.05 + rand() * 0.62;
    const polarLandBias = Math.max(0, 1 - v / 0.23) * 0.72;
    const elev = periodicFbm(u, v) + polarLandBias + (v > 0.22 && v < 0.74 ? -0.08 : 0);
    if (elev < 0.03 || elev > 0.68) continue;
    const cx = u * w;
    const cy = v * h;
    const rad = 3 + rand() * 11;
    const g = nCtx.createRadialGradient(cx, cy, 0.5, cx, cy, rad);
    g.addColorStop(0, 'rgba(255, 224, 150, 0.92)');
    g.addColorStop(0.45, 'rgba(251, 168, 66, 0.42)');
    g.addColorStop(1, 'rgba(245, 130, 32, 0)');
    nCtx.fillStyle = g;
    nCtx.beginPath();
    nCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    nCtx.fill();
  }

  const dayMap = new THREE.CanvasTexture(dayCanvas);
  dayMap.colorSpace = THREE.SRGBColorSpace;
  dayMap.wrapS = THREE.RepeatWrapping;
  dayMap.anisotropy = 4;

  const nightLightsMap = new THREE.CanvasTexture(nightCanvas);
  nightLightsMap.colorSpace = THREE.SRGBColorSpace;
  nightLightsMap.wrapS = THREE.RepeatWrapping;

  return { dayMap, nightLightsMap };
}

/** Generates swirling translucent cloud bands leaving a clear opening around the Chengdu polar cap. */
function createEarthCloudTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRand(99817);

  for (let i = 0; i < 190; i++) {
    const cx = rand() * w;
    const cy = h * (0.14 + rand() * 0.76);
    const rx = 28 + rand() * 78;
    const ry = 8 + rand() * 20;
    const alpha = 0.16 + rand() * 0.34;
    for (const ox of [-w, 0, w]) {
      const grad = ctx.createRadialGradient(cx + ox, cy, rx * 0.12, cx + ox, cy, rx);
      grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
      grad.addColorStop(0.55, `rgba(241, 248, 255, ${alpha * 0.55})`);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.save();
      ctx.translate(cx + ox, cy);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** Outer Rayleigh atmospheric limb glow hugging the curved horizon of the Earth sphere. */
function createAtmosphereHaloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#4fc3ff') },
      uIntensity: { value: 1.05 },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        // BackSide shell: dot(-N, V) is 0 at outer halo edge and peaks smoothly right along Earth's limb
        float rim = smoothstep(0.0, 0.36, dot(-N, V));
        float glow = pow(rim, 1.85) * uIntensity;
        gl_FragColor = vec4(uColor, glow);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

/** Front-surface pale-blue atmospheric limb scatter right over the curving planet edge. */
function createSurfaceLimbMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#7dd3fc') },
      uIntensity: { value: 0.72 },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        gl_FragColor = vec4(uColor, fresnel * uIntensity);
      }
    `,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

/** Crisp 360° high-altitude orbital starfield sphere (1 draw call). */
function createStarfieldPoints(): { points: THREE.Points; geo: THREE.BufferGeometry; mat: THREE.PointsMaterial } {
  const count = 950;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const rand = makeSeededRand(424242);
  const r = 3400;

  for (let i = 0; i < count; i++) {
    const u = rand();
    const v = rand();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const tint = rand();
    const bright = 0.68 + rand() * 0.32;
    colors[i * 3] = bright * (tint > 0.72 ? 1.0 : tint < 0.25 ? 0.78 : 0.94);
    colors[i * 3 + 1] = bright * (tint > 0.72 ? 0.92 : tint < 0.25 ? 0.88 : 0.96);
    colors[i * 3 + 2] = bright * (tint > 0.72 ? 0.76 : 1.0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 13,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, geo, mat };
}

export function buildEarthGlobe(): EarthGlobeHandle {
  const group = new THREE.Group();
  group.name = 'EarthPlanetGlobe';

  const { dayMap, nightLightsMap } = createEarthTextures();
  const cloudMap = createEarthCloudTexture();

  // 1. Curved Earth surface sphere (top sits cleanly at y = -18m below the diorama)
  const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 72, 48);
  const earthMat = new THREE.MeshStandardMaterial({
    map: dayMap,
    emissive: new THREE.Color('#ffbe66'),
    emissiveMap: nightLightsMap,
    emissiveIntensity: 0.0,
    roughness: 0.72,
    metalness: 0.08,
    fog: false,
  });
  const earthMesh = new THREE.Mesh(earthGeo, earthMat);
  earthMesh.position.set(0, EARTH_CENTER_Y, 0);

  // 2. Front-surface Rayleigh horizon scatter layer
  const limbGeo = new THREE.SphereGeometry(EARTH_RADIUS + 2.5, 56, 36);
  const limbMat = createSurfaceLimbMaterial();
  const limbMesh = new THREE.Mesh(limbGeo, limbMat);
  limbMesh.position.set(0, EARTH_CENTER_Y, 0);

  // 3. Slowly drifting translucent cloud layer
  const cloudGeo = new THREE.SphereGeometry(EARTH_RADIUS + 11, 56, 36);
  const cloudMat = new THREE.MeshLambertMaterial({
    map: cloudMap,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    fog: false,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.position.set(0, EARTH_CENTER_Y, 0);

  // 4. Outer glowing blue atmospheric halo shell
  const haloGeo = new THREE.SphereGeometry(EARTH_RADIUS + 54, 56, 36);
  const haloMat = createAtmosphereHaloMaterial();
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.set(0, EARTH_CENTER_Y, 0);

  // 5. High-altitude deep-space starfield
  const stars = createStarfieldPoints();

  group.add(earthMesh, limbMesh, cloudMesh, haloMesh, stars.points);

  const atmoColors: Record<DioramaTimeOfDay, { halo: string; limb: string; haloGain: number }> = {
    day: { halo: '#4fc3ff', limb: '#7dd3fc', haloGain: 1.05 },
    dawn: { halo: '#f8b482', limb: '#fed7aa', haloGain: 0.96 },
    dusk: { halo: '#f59e6b', limb: '#fda4af', haloGain: 1.02 },
    night: { halo: '#2563eb', limb: '#38bdf8', haloGain: 0.88 },
  };

  return {
    group,
    update: (elapsed, camY, time, isRain) => {
      cloudMesh.rotation.y = elapsed * 0.0045;

      // Smoothly ramp city lights at dusk/night and brighten atmospheric glow at high altitude
      const nightGlow = time === 'night' ? 1.55 : time === 'dusk' ? 0.55 : time === 'dawn' ? 0.2 : 0.0;
      earthMat.emissiveIntensity = nightGlow;
      cloudMat.opacity = isRain ? 0.9 : time === 'night' ? 0.42 : 0.76;

      const cfg = atmoColors[time];
      const altBoost = 0.75 + THREE.MathUtils.clamp((camY - 90) / 220, 0, 1) * 0.45;
      (haloMat.uniforms.uColor.value as THREE.Color).set(cfg.halo);
      haloMat.uniforms.uIntensity.value = cfg.haloGain * altBoost;
      (limbMat.uniforms.uColor.value as THREE.Color).set(cfg.limb);
      limbMat.uniforms.uIntensity.value = (time === 'night' ? 0.55 : 0.74) * altBoost;

      // Stars fade in seamlessly as you ascend into upper atmosphere (or stay gently visible at night)
      const highAltStars = THREE.MathUtils.clamp((camY - 120) / 170, 0, 1);
      const starOpacity = time === 'night' ? Math.max(0.55, highAltStars * 0.96) : highAltStars * 0.94;
      stars.mat.opacity = starOpacity;
      stars.points.visible = starOpacity > 0.01;
    },
    dispose: () => {
      earthGeo.dispose();
      earthMat.dispose();
      limbGeo.dispose();
      limbMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      stars.geo.dispose();
      stars.mat.dispose();
      dayMap.dispose();
      nightLightsMap.dispose();
      cloudMap.dispose();
    },
  };
}
