---
status: accepted
---

# 1:1 Real-Scale Chengdu Yulin Neighborhood, Scenery Buildings, and 20 Housed Residents

We are replacing the compact fictional 120m × 118m miniature street (`川渝幸福巷`) with a 1:1 metric reconstruction (`365m × 360m`) of the real Chengdu Yulin core block bounded by 玉林东路/玉林西路 (north), 玉林中路 (west), 玉林街 (east), and 玉林中横巷/玉林横街 (south), anchored to OpenStreetMap vector road/building geometry and ESRI satellite imagery, using real local names throughout without legacy map compatibility shims.

## Considered Options

- **Scale (`365m × 360m` 1:1 vs condensed `280m × 260m`)**: Chose true `1:1` scale (`365m × 360m`) to preserve authentic street spacing, parallel east-west courtyard blocks, and landmark layout without distortion; verified that `MultiFloorNavigator` at `navGridSizePx = 32` with mild weighted A* handles 40+ dense buildings in `< 15ms` without requiring a two-tier pathfinder rewrite.
- **Ground & Asset Pipeline**: Replaced the single `2048×2048` ground canvas (which blurs at 4 px/m on larger maps) with procedural Three.js tiled road, sidewalk, courtyard, track, and court meshes; kept 2.5D orthographic `.webp` facades (`yaw = 36.5°, pitch = 21.5°`) for all buildings so dollhouse cutaway interiors and visual consistency remain intact, while keeping `.glb` optional for standalone street props.
- **Enterable vs Scenery Buildings**: Introduced `风貌建筑 (Scenery Building)` (`enterable: false`) alongside 12 enterable `Building`s (4 residential `Compound` main buildings + 8 civic/commercial landmarks) so the neighborhood reaches 70%+ visual density (~38 buildings) without maintaining empty cutaway interiors for every residential block.
- **Human Movement Speeds**: Calibrated normal walking strictly to real adult pace (`1.4 m/s`, elders `≥ 60` at `1.15 m/s`), added player sprint/run (`4.0 m/s`, `Shift` or HUD toggle), and allowed NPCs on long-distance (`> 100m`) player-promised trips to jog (`3.2 m/s`, elders `2.0 m/s`) while deferring shared-bike riding to a later iteration.

## Consequences

- Existing `v0.2.0` miniature `town_map.json` saves are superseded cleanly on startup by the `v0.3.0` real Yulin map.
- Resident roster expands from 12 to 20 (10 male / 10 female, ages 8–72), with every resident assigned an explicit home floor/unit across four enterable compounds (`关爱苑` 6, `桂花园` 5, `温馨苑` 4, `玉林东路电梯公寓` 5) and all schedules, delivery shops, and prompts re-grounded to real Yulin landmarks.
