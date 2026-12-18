import * as THREE from 'three';
import type { DioramaTimeOfDay } from './dioramaPalette';

/**
 * Real-scale stylized Earth sphere beneath the 332m×332m Chengdu diorama plinth
 * (plinth bottom y = -12.3m, shadow plane y = -15.5m).
 * R = 3600m keeps the diorama at ~4.6% of Earth's diameter (vs ~17.5% before),
 * giving a realistic planetary horizon while keeping the neighborhood recognizable from orbit.
 */
export const EARTH_RADIUS = 3600;
export const EARTH_CENTER_Y = -EARTH_RADIUS - 16.2;

/** Chengdu geographic coordinates (30.6°N, 104.1°E) placed directly beneath the diorama (+Y). */
const CHENGDU_LAT_DEG = 30.6;
const CHENGDU_LON_DEG = 104.1;

export interface EarthGlobeHandle {
  group: THREE.Group;
  update: (elapsed: number, camY: number, time: DioramaTimeOfDay, isRain: boolean) => void;
  dispose: () => void;
}

const SUN_DIRS: Record<DioramaTimeOfDay, THREE.Vector3> = {
  day: new THREE.Vector3(0.42, 0.86, 0.28).normalize(),
  dawn: new THREE.Vector3(0.92, 0.24, 0.28).normalize(),
  dusk: new THREE.Vector3(-0.92, 0.2, 0.3).normalize(),
  night: new THREE.Vector3(-0.62, -0.58, -0.52).normalize(),
};

/** Computes the exact quaternion that places (lat, lon) at +Y with true North pointing toward -Z. */
function buildGeoAlignmentQuaternion(latDeg: number, lonDeg: number): THREE.Quaternion {
  const phi = ((lonDeg + 180) / 360) * Math.PI * 2;
  const theta = ((90 - latDeg) * Math.PI) / 180;
  // Matches Three.js SphereGeometry: x = -cos(phi)*sin(theta), y = cos(theta), z = sin(phi)*sin(theta)
  const upLocal = new THREE.Vector3(
    -Math.cos(phi) * Math.sin(theta),
    Math.cos(theta),
    Math.sin(phi) * Math.sin(theta),
  ).normalize();
  const northPole = new THREE.Vector3(0, 1, 0);
  const northLocal = northPole
    .clone()
    .addScaledVector(upLocal, -northPole.dot(upLocal))
    .normalize();
  const eastLocal = new THREE.Vector3().crossVectors(northLocal, upLocal).normalize();
  const southLocal = northLocal.clone().negate();

  // Map local (east, up, south) onto world (+X, +Y, +Z)
  const m = new THREE.Matrix4().makeBasis(eastLocal, upLocal, southLocal).transpose();
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function loadEarthTexture(
  loader: THREE.TextureLoader,
  url: string,
  isColor: boolean,
): THREE.Texture {
  const tex = loader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

function createEarthSurfaceMaterial(
  dayMap: THREE.Texture,
  nightMap: THREE.Texture,
  specularMap: THREE.Texture,
  normalMap: THREE.Texture,
  cloudMap: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDayMap: { value: dayMap },
      uNightMap: { value: nightMap },
      uSpecularMap: { value: specularMap },
      uNormalMap: { value: normalMap },
      uCloudMap: { value: cloudMap },
      uSunDir: { value: SUN_DIRS.day.clone() },
      uCloudOffset: { value: 0 },
      uCloudStrength: { value: 0.85 },
      uNightBoost: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        vUv = uv;
        vec3 p = normalize(position);
        vec3 tLocal = vec3(p.z, 0.0, -p.x);
        float tLen = length(tLocal);
        tLocal = tLen > 1e-4 ? tLocal / tLen : vec3(1.0, 0.0, 0.0);
        vec3 bLocal = normalize(cross(p, tLocal));

        mat3 nMat = mat3(modelMatrix);
        vWorldNormal = normalize(nMat * p);
        vWorldTangent = normalize(nMat * tLocal);
        vWorldBitangent = normalize(nMat * bLocal);

        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uDayMap;
      uniform sampler2D uNightMap;
      uniform sampler2D uSpecularMap;
      uniform sampler2D uNormalMap;
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDir;
      uniform float uCloudOffset;
      uniform float uCloudStrength;
      uniform float uNightBoost;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        vec3 dayAlbedo = texture2D(uDayMap, vUv).rgb;
        float oceanMask = smoothstep(0.18, 0.65, texture2D(uSpecularMap, vUv).r);

        // Mountain relief normal perturbation on land only (oceans stay optically smooth)
        vec3 nMap = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
        float bumpScale = 0.72 * (1.0 - oceanMask);
        vec3 detailN = normalize(
          N + (vWorldTangent * nMap.x + vWorldBitangent * nMap.y) * bumpScale
        );

        float ndlGeom = dot(N, L);
        float ndlDetail = max(0.0, dot(detailN, L));

        // Physically motivated terminator transition
        float dayFactor = smoothstep(-0.14, 0.18, ndlGeom);
        float nightFactor = 1.0 - smoothstep(-0.18, 0.08, ndlGeom);
        float twilightBand = exp(-pow((ndlGeom + 0.015) / 0.085, 2.0));

        // Subtle cloud shadow projected onto the lit surface
        vec2 shadowUv = vec2(fract(vUv.x + uCloudOffset - 0.0014), clamp(vUv.y - 0.0009, 0.0, 1.0));
        float cloudCover = texture2D(uCloudMap, shadowUv).r;
        float cloudShadow = 1.0 - cloudCover * uCloudStrength * 0.34 * dayFactor;

        // Pure space sunlight (no artificial ground-level orange wash)
        vec3 sunColor = mix(vec3(1.0, 0.99, 0.96), vec3(1.0, 0.72, 0.48), twilightBand * 0.42);
        vec3 diffuse = dayAlbedo * sunColor * (ndlDetail * 1.18 + 0.025 * dayFactor) * cloudShadow;

        // Crisp solar specular glint strictly on oceans, masked under clouds
        vec3 H = normalize(L + V);
        float specBase = pow(max(0.0, dot(N, H)), 42.0);
        float specBroad = pow(max(0.0, dot(N, H)), 10.0);
        float oceanGlint = oceanMask * (specBase * 0.42 + specBroad * 0.07) * dayFactor * (1.0 - cloudCover * 0.85);
        vec3 specColor = vec3(0.95, 0.98, 1.0) * oceanGlint;

        // Subtle starlit/earthshine dark-side silhouette so continents remain faintly readable at night
        vec3 darkAmbient = dayAlbedo * vec3(0.014, 0.024, 0.048);

        // Real NASA Black Marble city lights (strip JPEG dark-blue floor before amplifying warm gold)
        vec3 rawNight = texture2D(uNightMap, vUv).rgb;
        float cityLum = max(rawNight.r, max(rawNight.g, rawNight.b));
        vec3 cityLights = max(rawNight - vec3(0.018, 0.022, 0.036), 0.0);
        cityLights *= smoothstep(0.022, 0.09, cityLum) * vec3(1.38, 1.18, 0.86) * 2.15 * uNightBoost;

        vec3 surface = diffuse + specColor + darkAmbient + cityLights * nightFactor;

        // Rayleigh atmospheric aerial perspective & blue limb scatter on the sunlit hemisphere
        float ndv = max(0.0, dot(N, V));
        float fresnel = pow(1.0 - ndv, 3.2);
        float limbLit = smoothstep(-0.22, 0.35, ndlGeom);
        vec3 atmoBlue = mix(vec3(0.18, 0.52, 0.98), vec3(0.48, 0.78, 1.0), pow(1.0 - ndv, 1.5));
        vec3 twilightAtmo = vec3(0.96, 0.48, 0.24) * twilightBand * fresnel * 0.34;
        surface = mix(surface, atmoBlue * (0.62 + 0.38 * limbLit), fresnel * (0.48 * limbLit + 0.05));
        surface += atmoBlue * pow(1.0 - ndv, 5.2) * (0.42 * limbLit + 0.05) + twilightAtmo;

        gl_FragColor = vec4(surface, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    fog: false,
  });
}

function createEarthCloudMaterial(
  cloudMap: THREE.Texture,
  nightMap: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCloudMap: { value: cloudMap },
      uNightMap: { value: nightMap },
      uSunDir: { value: SUN_DIRS.day.clone() },
      uCloudOffset: { value: 0 },
      uOpacity: { value: 0.86 },
      uRadius: { value: EARTH_RADIUS },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normalize(position));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uCloudMap;
      uniform sampler2D uNightMap;
      uniform vec3 uSunDir;
      uniform float uCloudOffset;
      uniform float uOpacity;
      uniform float uRadius;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec2 cUv = vec2(fract(vUv.x + uCloudOffset), vUv.y);
        float c = texture2D(uCloudMap, cUv).r;
        float alpha = smoothstep(0.08, 0.86, c) * uOpacity;

        // Thin clouds lightly directly underneath the Chengdu plinth so Sichuan Basin stays crisp
        float polarDist = length(vWorldPos.xz) / uRadius;
        alpha *= mix(0.28, 1.0, smoothstep(0.045, 0.13, polarDist));
        if (alpha < 0.008) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float ndl = dot(N, L);

        float dayLit = smoothstep(-0.12, 0.22, ndl);
        float twilight = exp(-pow((ndl + 0.01) / 0.09, 2.0));
        float nightMask = 1.0 - smoothstep(-0.18, 0.08, ndl);

        // Clouds stay crisp white on day side, faint warm rim on terminator, dark blue-grey at night
        vec3 dayCloud = vec3(0.95, 0.97, 1.0) * (0.14 + 0.96 * max(0.0, ndl));
        vec3 twilightTint = vec3(1.0, 0.64, 0.42) * twilight * 0.26;
        vec3 nightCloud = vec3(0.018, 0.028, 0.052);
        // Subtle warm upward scatter from major city clusters onto low cloud cover at night
        vec3 cityScatter = max(texture2D(uNightMap, vUv).rgb - vec3(0.02, 0.024, 0.036), 0.0)
          * vec3(1.1, 0.85, 0.55) * 0.35 * nightMask;

        vec3 col = mix(nightCloud, dayCloud, dayLit) + twilightTint + cityScatter;

        // Delicate Rayleigh blue scattering near planetary horizon
        float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        col = mix(col, vec3(0.45, 0.76, 1.0), fresnel * 0.38 * dayLit);

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
}

const EARTH_HALO_RADIUS = EARTH_RADIUS + 130;
/** Exact cosine of grazing angle at Earth's horizon on the outer BackSide halo shell. */
const EARTH_HALO_LIMB_COS = Math.sqrt(1 - (EARTH_RADIUS / EARTH_HALO_RADIUS) ** 2);

/** Thin, crisp Rayleigh-blue atmospheric limb halo hugging the curved Earth horizon. */
function createAtmosphereHaloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRS.day.clone() },
      uIntensity: { value: 1.0 },
      uLimbCos: { value: EARTH_HALO_LIMB_COS },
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
      uniform vec3 uSunDir;
      uniform float uIntensity;
      uniform float uLimbCos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // BackSide shell: dot(-N, V) is 0 at outer halo edge and reaches uLimbCos right along Earth's limb
        float edge = clamp(dot(-N, V) / uLimbCos, 0.0, 1.0);
        float halo = pow(edge, 3.0);

        float ndl = dot(N, L);
        float sunSide = smoothstep(-0.28, 0.35, ndl);
        float twilight = exp(-pow((ndl + 0.03) / 0.14, 2.0));

        vec3 dayBlue = mix(vec3(0.12, 0.45, 0.98), vec3(0.58, 0.86, 1.0), pow(edge, 1.4));
        vec3 sunsetEdge = vec3(0.95, 0.52, 0.28) * twilight * 0.22;
        vec3 col = dayBlue * (0.14 + 0.86 * sunSide) + sunsetEdge;

        float alpha = clamp(halo * (0.16 + 0.84 * sunSide) * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

function makeSeededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Crisp circular deep-space starfield with realistic stellar color temperatures & magnitudes. */
function createStarfieldPoints(): { points: THREE.Points; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const count = 1400;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const rand = makeSeededRand(424242);
  const r = 16500;

  for (let i = 0; i < count; i++) {
    const u = rand();
    const v = rand();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    // Power-law magnitude distribution: many faint stars, few bright stars
    const mag = Math.pow(rand(), 3.2);
    sizes[i] = 1.6 + mag * 3.8;
    const bright = 0.42 + mag * 0.58;
    const tint = rand();
    colors[i * 3] = bright * (tint > 0.78 ? 1.0 : tint < 0.24 ? 0.74 : 0.94);
    colors[i * 3 + 1] = bright * (tint > 0.78 ? 0.9 : tint < 0.24 ? 0.86 : 0.96);
    colors[i * 3 + 2] = bright * (tint > 0.78 ? 0.72 : 1.0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
    },
    vertexShader: `
      attribute float aSize;
      varying vec3 vColor;
      uniform float uPixelRatio;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      uniform float uOpacity;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r2 = dot(d, d);
        if (r2 > 0.25) discard;
        float core = exp(-r2 * 16.0);
        gl_FragColor = vec4(vColor, core * uOpacity);
      }
    `,
    vertexColors: true,
    transparent: true,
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

  const loader = new THREE.TextureLoader();
  const basePath = '/assets/textures/earth/';
  const dayMap = loadEarthTexture(loader, `${basePath}earth_day.jpg`, true);
  const nightMap = loadEarthTexture(loader, `${basePath}earth_night.jpg`, true);
  const specularMap = loadEarthTexture(loader, `${basePath}earth_specular.jpg`, false);
  const normalMap = loadEarthTexture(loader, `${basePath}earth_normal.jpg`, false);
  const cloudMap = loadEarthTexture(loader, `${basePath}earth_clouds.jpg`, false);

  const chengduQuat = buildGeoAlignmentQuaternion(CHENGDU_LAT_DEG, CHENGDU_LON_DEG);

  // 1. Real NASA Blue/Black Marble Earth surface with relief normal, ocean glint & Rayleigh scatter
  const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 96, 64);
  const earthMat = createEarthSurfaceMaterial(dayMap, nightMap, specularMap, normalMap, cloudMap);
  const earthMesh = new THREE.Mesh(earthGeo, earthMat);
  earthMesh.position.set(0, EARTH_CENTER_Y, 0);
  earthMesh.quaternion.copy(chengduQuat);

  // 2. Real satellite cloud layer floating gently above the surface
  const cloudGeo = new THREE.SphereGeometry(EARTH_RADIUS + 16, 80, 48);
  const cloudMat = createEarthCloudMaterial(cloudMap, nightMap);
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.position.set(0, EARTH_CENTER_Y, 0);
  cloudMesh.quaternion.copy(chengduQuat);

  // 3. Thin Rayleigh-blue outer atmospheric halo shell (~3.6% of radius)
  const haloGeo = new THREE.SphereGeometry(EARTH_HALO_RADIUS, 72, 48);
  const haloMat = createAtmosphereHaloMaterial();
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.set(0, EARTH_CENTER_Y, 0);

  // 4. Deep-space starfield shell
  const stars = createStarfieldPoints();

  group.add(earthMesh, cloudMesh, haloMesh, stars.points);

  const curSunDir = SUN_DIRS.day.clone();

  return {
    group,
    update: (elapsed, camY, time, isRain) => {
      // Very gentle realistic global weather drift along longitude
      const cloudDrift = (elapsed * 0.00028) % 1;
      earthMat.uniforms.uCloudOffset.value = cloudDrift;
      cloudMat.uniforms.uCloudOffset.value = cloudDrift;

      // Smoothly transition planetary sun direction when switching time-of-day
      const targetSun = SUN_DIRS[time];
      curSunDir.lerp(targetSun, 0.08).normalize();
      (earthMat.uniforms.uSunDir.value as THREE.Vector3).copy(curSunDir);
      (cloudMat.uniforms.uSunDir.value as THREE.Vector3).copy(curSunDir);
      (haloMat.uniforms.uSunDir.value as THREE.Vector3).copy(curSunDir);

      const cloudOpacity = isRain ? 0.94 : time === 'night' ? 0.72 : 0.84;
      cloudMat.uniforms.uOpacity.value = cloudOpacity;
      earthMat.uniforms.uCloudStrength.value = cloudOpacity;
      earthMat.uniforms.uNightBoost.value = time === 'night' ? 1.2 : 1.0;

      // Atmospheric halo becomes crisp and vivid as camera ascends into upper atmosphere
      const altT = THREE.MathUtils.clamp((camY - 120) / 560, 0, 1);
      haloMat.uniforms.uIntensity.value = 0.55 + altT * 0.65;

      // Stars fade in seamlessly as sky darkens into space
      const highAltStars = THREE.MathUtils.clamp((camY - 180) / 420, 0, 1);
      const starOpacity = time === 'night' ? Math.max(0.55, highAltStars * 0.96) : highAltStars * 0.95;
      stars.mat.uniforms.uOpacity.value = starOpacity;
      stars.points.visible = starOpacity > 0.01;
    },
    dispose: () => {
      earthGeo.dispose();
      earthMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      stars.geo.dispose();
      stars.mat.dispose();
      dayMap.dispose();
      nightMap.dispose();
      specularMap.dispose();
      normalMap.dispose();
      cloudMap.dispose();
    },
  };
}
