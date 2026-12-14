---
status: accepted
---

# Parallel Scene GLB World with Offline Baking, Triplanar PBR Reskinning, and Outdoor-First 360° Exploration

We are introducing a parallel **整图场景世界 (Scene GLB World)** mode (`WORLD_MODE=glb`) powered by externally generated neighborhood `.glb` scenes (starting with `成都社区.glb`, ~`216m × 204m`), completely isolated from the existing legacy modular renderer and map editor until validated, running with fresh community databases (`data/glb_town.db` + `data/glb_memories/`), a `PerspectiveCamera` 360° orbit controller, world-space triplanar PBR reskinning, and outdoor-first interaction for all 20 residents.

## Considered Options

- **In-place replacement vs Parallel isolated mode**: Chose **parallel mode** (`WORLD_MODE=glb`, independent `frontend/src/glbScene/` stage, zero edits to legacy `TownStage.ts` / `buildings3d.ts` / `modularBuildings.ts` / editor) with a clean-slate community database so the new 3D experience can be verified side-by-side with real AI residents before deleting the legacy pipeline.
- **Raw runtime GLB vs Offline import & baking pipeline (`scripts/import-scene-glb.mjs`)**: Raw `成都社区.glb` is `16.8 MB` and `2.66M` triangles (`2.10M` on a flat `1024m × 1024m` outer ground plane plus `277k` on uninstanced trash cans/benches) and contains no collision data. Chose a reusable offline import pipeline that crops the outer void, strips `ShotRig` and static placeholder crowds, simplifies/instances heavy street props (~`250k` tris, `3–5 MB`), and bakes a `0.5m` 2D collision/nav grid, shop entrance anchors, and 35 lightbox-to-shop bindings into a lightweight **场景清单 (Scene Manifest)**.
- **Whitebox materials & low-res ground (`~2 px/m`)**: Because exported building/prop meshes carry semantic `extras.palette` tags without UVs, chose runtime world-space triplanar PBR material replacement (warm Chengdu neighborhood palette with per-building tint variation and night emissive windows), high-frequency micro-detail blending on the ground shader, and procedural Canvas Chinese signage mounted onto the 35 `店面门头灯箱` nodes.
- **Closed building shells (`INTERIORS: []`)**: Chose **outdoor-first street vitality**—placing active seating, dining, cinema marquee, and bulletin board interactions along plazas, teahouse patios, and shopfronts—while residents entering closed buildings (sleep/office shifts) transition to **室内隐身态 (Indoors State)** with visible door rosters and knock/WeChat summon actions.

## Consequences

- Legacy `WORLD_MODE=legacy` (default) remains completely untouched; running `WORLD_MODE=glb` boots a brand-new Chengdu community with all 20 residents, Town Phone, romance/jealousy, delivery, and 1:1 real-time clock mapped onto the GLB's real named shops and streets.
- Future externally generated city neighborhoods can be swapped in by running `scripts/import-scene-glb.mjs <path.glb>` to emit an optimized GLB and its baked Scene Manifest.
- Once validated superior by the user, the legacy modular/2.5D rendering stack and 2D map editor can be deleted cleanly without schema migration baggage.
