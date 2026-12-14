---
status: accepted
---

# Dual-Track Modular PBR Buildings, Decoupled 3D Signage, and 360° Orbit Camera

We are transitioning building exteriors from single-image AI-generated `.glb` meshes (TRELLIS.2) to **模块化写实建筑 (Modular PBR Building)** built from real recessed 3D architectural geometry, seamless tileable PBR materials, reusable 3D life-detail attachments (AC units, solar heaters, railings, security cages), and decoupled **招牌组件 (Signage)**, while retaining `.glb` assets for organic trees, shrubs, and compact street props, and enabling **360° horizontal orbit camera rotation**.

## Considered Options

- **Single-image AI `.glb` + camera projection baking**: Restores front-facade fidelity for a locked southeast camera, but leaves back/west walls blurry and inconsistent, and still suffers from low texel density (`2048×2048` shared across an entire 6-story building) when viewing close-up or orbiting 360°.
- **Multi-view AI `.glb` (4 views per building via Hunyuan 3D)**: Covers all four sides, but still blurs Chinese signage into unreadable artifacts, remains soft at close-up inspection due to single-atlas texel density, and requires manual multi-view generation for every new building or neighborhood.
- **Dual-track hybrid (Chosen)**:
  - **Buildings**: Precision modular 3D geometry (true recessed corridors, window jambs, porticos, rooftop mechanical rooms) with seamless tileable PBR materials (ceramic mosaic tiles, weathered bricks, reflective glass) and decoupled crisp 3D Chinese signage. Guarantees 360° consistency, close-up sharpness, natural recessed corridor shading without harsh ground shadows, low polygon count (`2k–5k` tris per building on Intel UHD 770), and clean compatibility with future automated neighborhood generation from OpenStreetMap / Overture footprints + Amap POI + web-derived city style palettes.
  - **Trees, shrubs & street props**: Keep existing `.glb` assets where small physical dimensions (`1–8m`) yield high texel density and organic silhouettes.
- **Rollout & Camera Scope**: Validate first on a flagship prototype of `成都市锦官小学` (`community_school`) with **right-drag 360° horizontal orbit rotation + top-bar reset button** (deferring first-person camera to a later phase), before migrating the remaining 13 building presets.

## Consequences

- `community_school` switches immediately to the modular PBR prototype with crisp 3D rooftop signage (`成都市锦官小学`) and full 360° rear-facade detail; the remaining 13 presets stay on `.glb` until the prototype passes visual review.
- Camera yaw becomes dynamic (`yawRad` controlled via right-drag, resettable to the default `36.5°` southeast angle); WASD movement, left-drag panning, and ground raycasting adapt dynamically to the live camera yaw.
- Building signage is decoupled from building geometry so store/school names remain razor-sharp at any zoom level and can be updated independently of 3D assets.
