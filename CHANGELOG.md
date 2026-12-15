# Changelog

All notable changes to **AITownGame** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- Enterable interior mini-scenes (Old Chengdu Hotpot hall, Old Wang Teahouse courtyard, bookstore reading corner)
- Multi-resident collaborative neighborhood events & seasonal festivals
- Custom resident creator & Docker Compose self-hosting bundle

## [0.1.0] - 2026-12-15

Initial public open-source release of **AITownGame · Chengdu Living 3D AI Neighborhood** (`成都烟火社区`).

### Added
- **300×300m Procedural 9-Block 3D Diorama (`B1–B9`)**: Pure Three.js procedural Chengdu neighborhood with lightweight VRM avatars (for both named residents and ambient passersby), dynamic resolution scaling, moving traffic/buses, pocket park, FIBA-standard basketball court, IMAX cinema marquee, wet market, food street, waterfront jogging park, and real-time **Dawn / Afternoon / Dusk / Night** + **Clear / Puddles / Rain** shaders.
- **Embodied Resident Agent Engine**:
  - **Dual-Tier LLM Routing**: Fast/low-cost `routine` model (`LLM_*`) for autonomous walks, crowd relevance screening, Street Notes, and memory summaries; optional dedicated `chat` model (`LLM_CHAT_*`) hot-configurable in the in-game **Models** modal for human face-to-face and smartphone conversations.
  - **Inverted Prompt Prefix Cache**: Byte-identical town-wide static prefix shared across all 20 residents, layered down to per-resident persona, own 200-char life-arc summary, frozen session ledger, and volatile Perception Frame.
  - **3-Tool ReAct Loop**: Unified `perform_turn` (chained gestures `nod`/`wave`/`shake`, movement, seating, speech & state settlement), `phone_search` (live web search / URL reading with natural hold speech), and `walk_and_observe` (physical A* approach & inspection before replying), with JSON-simulation fallback.
  - **0-Token Layer-0 Reflex & Isolated Lanes**: 200–400ms immediate stop/turn reflex, isolated human vs background concurrency lanes with `AbortController` follow-up interruption, Player-Focus LOD (42m), sliding autonomous budget gate, and single-slot 6-tier `ActionRunner` arbitration.
- **Living Community Social Stack**:
  - **20 Persistent Chengdu Residents** (ages 8–72, 10M / 10F) with 24-hour routines, age-tiered memory retention, affinity/face/favor ledgers, romance arcs, and mood/obsession states persisted in zero-compile **Node native SQLite** (`node:sqlite`).
  - **Town Phone**: WeChat-style group chat (`烟火街坊一家亲`), 1-on-1 DMs, `@mention` quick chips, URL sharing, Xiaohongshu-style **Street Notes** with likes & comments, and **Town Delivery** with an animated moped courier.
  - **Optional Dialect TTS**: SiliconFlow `CosyVoice2` integration with age-based Sichuan dialect / Mandarin voice routing and local audio caching.
- **Built-in `F9` Resident Agent Inspector**: Read-only live observatory displaying real-time line-of-sight Perception Frame, dual-tier Prompt Cache hit rates, ActionRunner slot, autonomous rate budget, and rolling 200-entry ReAct decision logs.
- **Zero-Key Out-of-the-Box Mode**: Built-in local Sichuan fallback mode lets anyone explore the 3D world and test all interactions without configuring an API key first.
- **Open-Source Infrastructure**: AGPL-3.0 licensing, bilingual `README.md` / `README.zh-CN.md`, domain glossary (`GLOSSARY.md`), architecture ADRs (`docs/adr/`), GitHub Actions CI & automated release workflows, `.env.example`, and community templates.

### Fixed
- Corrected basketball court right-side 3-point arc geometry, free-throw circles, restricted-area arcs, hoop base placement, and removed duplicate static court ball.
- Resolved 11 3D diorama collision/clipping issues across B1–B9 (pocket park bridge & trees, bus-shelter street lamps & stop poles, B9 waterfront lake boundary & bank-to-bank boardwalk, parked car elevation, rotated furniture sub-parts, and shared bike spacing).
- Unified map version loading and removed legacy Yulin/GLB scene routes to keep the repository lean and maintainable.

[Unreleased]: https://github.com/lkw0831/AITownGame/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/lkw0831/AITownGame/releases/tag/v0.1.0
