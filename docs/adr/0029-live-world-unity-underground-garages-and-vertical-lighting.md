# 0029 Live-World Visual Parity, Clear-Only Weather, and Underground Garage Traffic Loop

We lock the diorama world to clear weather only, enforce strict lighting and landmark parity between community roaming and all six live-world mini-games, and replace open-road boundary vehicle teleports with a connected avenue-and-ring road graph feeding four permanent underground garages.

## Context

1. Live-world mini-games previously exposed independent time-of-day overrides, injected private scene `PointLight`s, overrode scene fog, or hid the entire `life.group` (wiping out all 137 streetlamps, ground light pools, traffic signals, and trees), creating glaring contradictions where lights existed in one mode and vanished in another.
2. Rain and post-rain wet states added persistent GPU overhead (rain streaks, puddles, ripples, umbrellas) and duplicated atmosphere branches without improving playability.
3. Server-driven vehicles drove straight along the four internal avenues and vanished/teleported in plain sight at `±144m`, while ground light pools clamped to the old `±149.5m` plinth shifted 5–6m into buildings and floated above elevation drops.

## Considered Options

- **Keep mini-game lighting overrides and per-mode atmosphere presets**: Rejected because players expect live-world stages to reflect the exact real-time community they just stepped out of.
- **Place 8 tunnel portals at the outer avenue endpoints while keeping straight-line traffic**: Rejected in favor of 4 block-integrated underground garages (`B1`, `B2`, `B7`, `B9`) plus smooth intersection/ring-road turning so vehicles genuinely navigate the full city network while EV buses run continuous surface loops.
- **Flat elevated quads for streetlamp ground pools**: Rejected because sidewalk (`0.16m`), road (`0.06m`), running track (`0.53m`), and lake (`0.56m`) height differences inevitably slice or float flat planes; instead, ground pools are built as vertex-elevated, building/water-masked terrain-hugging meshes merged into 1 draw call.

## Consequences

- `DioramaWeather` and all rain/wet UI controls, meshes, and lighting branches are deleted; community top-bar time-of-day selection remains the single source of truth shared by roaming and all six mini-games.
- Non-street mini-games (Basketball, Zombie Defense, Drone) keep live vehicles, passersby, residents, and remote players animating with distance LOD, while street-occupying mini-games (Kart, Parkour, Breakout) hide only dynamic actors while keeping all static streetlamps, light pools, trees, traffic lights, and proximity-culled `nightPointLights` active.
- All 11 cars/SUVs enter and exit the 4 underground garages with ramp pitch and barrier animations; the 4 EV buses stay on surface avenue/ring loops. Vehicle, citizen, and resident client rendering uses velocity dead-reckoning to remove 10Hz rubber-banding and stepping.
