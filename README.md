<div align="center">

# 🏮 AITownGame · Chengdu Living 3D AI Neighborhood

**An open-source, real-time 3D multi-agent social simulation where 20 autonomous LLM-powered Chengdu neighbors walk, perceive line-of-sight, gossip, order delivery, and converse with real players.**

<p>
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="#-how-is-aitowngame-different">Why Different</a> ·
  <a href="#-under-the-hood-resident-agent-engine">Agent Engine</a> ·
  <a href="#-meet-the-20-residents--9-block-diorama">20 Residents</a> ·
  <a href="#-live-screenshots">Gallery</a> ·
  <a href="#-architecture-overview">Architecture</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-roadmap">Roadmap</a>
</p>

<p>
  <a href="https://github.com/lkw0831/AITownGame/actions/workflows/deploy.yml"><img src="https://github.com/lkw0831/AITownGame/actions/workflows/deploy.yml/badge.svg" alt="CI &amp; Deploy" /></a>
  <a href="https://github.com/lkw0831/AITownGame/releases"><img src="https://img.shields.io/github/v/release/lkw0831/AITownGame?include_prereleases&color=f59e0b" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Three.js-0.187_+_VRM-000000?logo=threedotjs&logoColor=white" alt="Three.js + VRM" />
  <img src="https://img.shields.io/badge/React-19_+_Vite_6-61DAFB?logo=react&logoColor=111" alt="React 19" />
  <img src="https://img.shields.io/badge/Node.js-24_Native_SQLite-339933?logo=node.js&logoColor=white" alt="Node.js 24 Native SQLite" />
  <img src="https://img.shields.io/badge/Socket.IO-20Hz_Realtime-010101?logo=socketdotio&logoColor=white" alt="Socket.IO 20Hz" />
  <img src="https://img.shields.io/badge/LLM-Dual--Tier_ReAct_+_Prefix_Cache-10A37F?logo=openai&logoColor=white" alt="Dual-Tier ReAct + Prefix Cache" />
</p>

<img src="./docs/screenshots/01-diorama-day.png" alt="AITownGame — Chengdu Living Neighborhood 300x300m 3D Procedural Diorama (Panoramic Daylight)" width="100%" />

<table>
  <tr>
    <td align="center" width="25%"><strong>👥 20 Embodied Residents</strong><br/><sub>Ages 8–72 · Family &amp; neighbor social graph</sub></td>
    <td align="center" width="25%"><strong>🏙️ 300×300m Procedural 3D</strong><br/><sub>Zero heavy scene GLBs · Integrated GPU ready</sub></td>
    <td align="center" width="25%"><strong>⚡ 200–400ms Reflex</strong><br/><sub>0-Token Layer-0 turn + Dual-Tier ReAct</sub></td>
    <td align="center" width="25%"><strong>🔑 Zero-Key Out of the Box</strong><br/><sub>Native SQLite · Hot-swap models in UI</sub></td>
  </tr>
</table>

</div>

---

## ⚔️ How Is AITownGame Different?

Most open-source "AI town" demos are either 2D sprite grids with scripted speech bubbles or slow, token-hungry turn-based sandboxes. **AITownGame** is engineered as a **playable, self-hostable 3D living neighborhood** inspired by Chengdu's everyday street warmth (**成都烟火社区**) — balancing integrated-GPU smoothness with production-grade LLM latency and cost control.

| Dimension | Typical AI Town Demos | 🏮 AITownGame |
| --- | --- | --- |
| **3D World & Hardware** | 2D tiles or hundreds of MB of heavy scene GLBs | **300×300m 9-block procedural Three.js diorama** + lightweight VRM avatars; smooth even on Intel UHD integrated GPUs with real-time Dawn / Afternoon / Dusk / Night & Clear / Puddles / Rain shaders |
| **Response Feel** | NPC freezes for 3–8s while waiting for LLM output | **0-Token Layer-0 Reflex** (stop & turn within 200–400ms) + isolated **Human vs Background concurrency lanes** + `AbortController` silent follow-up interruption |
| **Embodied Actions** | Text bubbles decoupled from body & environment | **3-Tool ReAct Loop**: chained gestures (`nod`/`wave`/`shake`), A* walking, seating, live `phone_search` web reading, and `walk_and_observe` physical inspection |
| **LLM Cost & Caching** | One costly model for everything; full prompt re-billed every tick | **Dual-Tier Routing** (`routine` flash model vs `chat` dialogue model) + **Inverted Prompt Prefix Cache** sharing a byte-identical town prefix across all 20 residents |
| **Community Social Stack** | Isolated 1-on-1 chat panel | Full **Town Phone** (WeChat group & DMs, `@mentions`, link sharing), Xiaohongshu-style **Street Notes**, **Town Delivery** with an animated moped rider, and optional **Sichuan dialect TTS** |
| **Observability & Setup** | Black-box prompts; external DBs or C++ native modules | Zero-compile **Node 24 built-in `node:sqlite`** + live **`F9` Agent Observatory** (line-of-sight Perception Frame, cache hit stats, budget gate & rolling decision logs) |

---

## 🧠 Under the Hood: Resident Agent Engine

Running 20 autonomous LLM residents in real time without blowing up latency or API bills requires treating prompt layout, concurrency, and perception as first-class systems problems:

### 1. Inverted Prompt Prefix Cache (Cross-Resident KV Sharing)

Every thinking turn orders its context strictly from **most static** to **most volatile** so upstream KV caches stay warm across all 20 residents:

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [system] ① Town-Wide Shared Static Block (100% byte-identical across 20 NPCs) │
│            9-block neighborhood map · Social constitution · 3-tool schema  │  ◄─ Shared KV Cache Hit
├────────────────────────────────────────────────────────────────────────────┤
│ [system] ② Per-Resident Static Profile                                     │
│            Persona · Speech style · Fixed ties · Age-tiered memory window  │  ◄─ Per-NPC Cache Hit
├────────────────────────────────────────────────────────────────────────────┤
│ [user]   ③ Own 200-Char Life-Arc Summary (lazy async routine refresh)      │
│          ④ Conversation-Window Frozen Ledger (partner ties & memories)     │  ◄─ Session Cache Hit
├────────────────────────────────────────────────────────────────────────────┤
│ [user]   ⑤ Volatile Perception Frame (time · 3D LOS · heard speech · pose) │
│          ⑥ Append-Only Multi-Step Tool Results (within 45s / 3-step cap)   │  ◄─ Fresh Delta Only
└────────────────────────────────────────────────────────────────────────────┘
```

### 2. Minimal 3-Tool Embodied ReAct Loop

All 20 residents share one unified 3-tool contract (with identical JSON-simulation fallback for endpoints without native function calling):

| Tool | Kind | What the Resident Can Do |
| --- | --- | --- |
| `perform_turn` | Terminal | Execute an ordered physical sequence (`stop` / `turn` / `gesture` / `walkTo` / `sit`), speak face-to-face or send phone bubbles, and settle gameplay state (mood, obsession, affinity, face, favors, romance arcs, private notes & episodic memories) in one atomic turn. |
| `phone_search` | Async ReAct | Look up live web facts or read a URL shared by a player — emitting natural hold speech (*"Hold on, let me pull out my phone and check..."*) before synthesizing the answer in character. |
| `walk_and_observe` | Async ReAct | Physically walk up to 40m via A* pathfinding to inspect a landmark or person up close, then continue thinking with fresh post-arrival Perception Frame context. |

### 3. Dual-Tier Routing, Focus LOD & Single-Slot Arbitration

- **Dual-Tier LLM Routing**: Configure a fast/cheap **`routine`** model for autonomous walks, 12m crowd relevance screening, gossip posts, and memory compression — and optionally a stronger **`chat`** model (hot-swappable in the in-game **Models** modal) dedicated to human face-to-face and smartphone conversations.
- **Player-Focus LOD & Budget Gate**: Replaces blind town-wide polling with a 42m player-focus salience ring, per-person cooldowns, and sliding autonomous rate limits — while **direct human interaction always bypasses throttling**.
- **Single-Slot `ActionRunner`**: Clean 6-tier priority arbitration (`human_interaction > delivery > follow > commitment_or_phone > autonomous > stroll`) with 1.2s moving-target repathing and >20m walk stop-loss so residents never fight over conflicting animations.

---

## 👥 Meet the 20 Residents & 9-Block Diorama

Every resident lives in a real residential building, follows a 24-hour daily routine, ages their memories differently, and maintains an evolving relationship ledger with both neighbors and real players:

| Resident | Age | Role in the Neighborhood | Social Ties & Flavor |
| --- | :---: | --- | --- |
| **Aunt Zhang (张嬢嬢)** | 58 | Retired accountant · Courtyard gossip hub | Grandma of 8yo Lele; sharpest memory for neighborhood prices & rumors |
| **Boss Wang (王老板)** | 54 | Teahouse owner · Mahjong regular | Peacemaker who brews Mengding tea and hosts late-night hotpot chats |
| **Officer Zhou (周片警)** | 36 | Community police officer | Patrols the central plaza, mediates disputes & posts anti-scam alerts |
| **Rider A-Fei (骑手阿飞)** | 25 | Town Delivery moped courier | Living shortcut map of all 9 blocks; actually rides up to deliver your orders |
| **Coder Xiao Chen (程序员小陈)** | 29 | Backend engineer | Debugs late at the tech tower, decompresses with hotpot & folk music |
| **Shen Wei (沈薇)** | 33 | West-Street folk tavern owner | Former indie musician; best friends with vinyl bookstore owner Lao Tan |
| **Lele (乐乐)** | 8 | 2nd-grade student | Aunt Zhang's grandson; chases courtyard orange cats & dodges homework |
| **Grandma Wu (吴婆婆)** | 72 | Retired high-school teacher | Morning wet-market shopper; speaks gentle, old-Chengdu Sichuan dialect |

<details>
<summary><strong>📋 Click to view all 20 residents & the 9-block (B1–B9) Chengdu diorama layout</strong></summary>

#### Full 20-Resident Roster (10 Male / 10 Female · Ages 8–72)

1. **张淑芬 (张嬢嬢)** · 58F · Retired accountant & courtyard intel hub
2. **王建国 (王老板)** · 54M · Old Wang Teahouse owner
3. **李明远 (李大夫)** · 64M · Traditional Chinese Medicine doctor at North Street Clinic
4. **周明 (周片警)** · 36M · Community police officer
5. **林晓雨 (晓雨)** · 26F · Brand planner at Tech & Creative Office
6. **陈浩 (程序员小陈)** · 29M · Backend engineer at Tech & Creative Office
7. **赵敏 (赵姐)** · 41F · Fresh-produce supervisor at MixC Supermarket
8. **刘强 (刘大爷)** · 67M · Retired factory worker & veteran card player
9. **孙婷 (小孙柜员)** · 24F · Teller at Chengdu Rural Commercial Bank branch
10. **吴小宝 (冰粉小宝)** · 21M · IMAX part-timer & night-market bingfen cart vendor
11. **陈小乐 (乐乐)** · 8M · 2nd-grade student at Jinguan Primary · Aunt Zhang's grandson
12. **陆飞 (骑手阿飞)** · 25M · Express delivery moped rider
13. **廖大川 (廖老板)** · 38M · Old Chengdu Hotpot proprietor
14. **谭文博 (老谭)** · 46M · Independent bookstore & vinyl shop curator
15. **赵小满 (赵小满)** · 16F · High-school student · Zhao Jie's daughter
16. **唐糖 (唐糖)** · 28F · Floral café owner · Xiao Yu's best friend
17. **沈薇 (沈薇)** · 33F · Folk tavern owner & former indie musician
18. **何佳宁 (何老师)** · 35F · Jinguan Primary Chinese teacher · Lele's homeroom teacher
19. **陈桂芳 (陈二姐)** · 51F · Braised-meat & butcher stall owner at the wet market
20. **吴秀兰 (吴婆婆)** · 72F · Retired teacher & longtime courtyard resident

#### 9-Block Procedural Diorama (300m × 300m)

- **B1 (NW) Tech & Office District**: 12-story Tianfu Tech Tower, bank branch, print shop & sculpture fountain plaza.
- **B2 (N) MixC & Cinema Plaza**: Jincheng MixC Mall, Pacific IMAX Cinema marquee & French bakery.
- **B3 (NE) Music & Culture Square**: Rongcheng Modern Concert Hall, Bamboo Teahouse, independent bookstore & sunny flower shop.
- **B4 (W) Wet Market & Convenience Lane**: Vaulted Chengdu Wet Market, old-street barbershop, hardware store, baby shop, lottery kiosk & pawnshop.
- **B5 (Center) Pocket Park & Street Corner**: Outdoor lit basketball court, cherry-tree fountain park, Cloud Café & 24H convenience store.
- **B6 (E) Chengdu Food Street**: Old Chengdu Hotpot, Yibin Ranmian noodles, Leshan beef, bingfen/guokui/chuanchuan stalls & fresh supermarket.
- **B7 (SW) Tutoring & Terraced Apartments**: Qimingxing Education Center, stationery/cake shops & Xiangyang Terraced Apartments.
- **B8 (S) Courtyards & High-Rise Living**: Wutong Twin Towers, Nanxiang Red-Brick & Cream Courtyards, TCM pharmacy, pet shop, dry cleaner & parcel station.
- **B9 (SE) Waterfront Jogging Park**: Red rubber lakeside running track, timber footbridge, weeping willows & domed stadium.

</details>

---

## 📸 Live Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/02-diorama-night-rain.png" alt="Night Rain Atmosphere" />
      <p align="center"><strong>Dynamic Night &amp; Rain Atmosphere</strong><br/>Wet asphalt reflections, falling rain, glowing IMAX cinema marquee &amp; warm streetlight pools</p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/03-town-phone-dusk.png" alt="Golden-Hour Dusk & Town Phone" />
      <p align="center"><strong>Golden-Hour Dusk &amp; Town Phone</strong><br/>Live neighborhood WeChat group gossip, Street Notes links &amp; real-time multiplayer chat</p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="./docs/screenshots/04-agent-inspector-f9.png" alt="F9 Real-Time Resident Agent Inspector" />
      <p align="center"><strong><code>F9</code> Resident Agent Inspector (Read-Only Observatory)</strong><br/>Live line-of-sight Perception Frame, dual-tier Prompt Cache telemetry, autonomous rate budget &amp; proximity interaction</p>
    </td>
  </tr>
</table>

---

## 🏗️ Architecture Overview

```mermaid
flowchart LR
  subgraph Client["Frontend (React 19 + Three.js + VRM)"]
    Stage["BoutiqueDioramaStage<br/>300m 9-Block Procedural World"]
    HUD["Chat / Town Phone / Street Notes<br/>Dual-LLM Modal / F9 Inspector"]
  end

  subgraph Server["Backend (Node 24 + Express 5 + Socket.IO 20Hz)"]
    Engine["ResidentEngine (50ms Tick)<br/>Layer-0 Reflex · Player-Focus LOD"]
    Percept["AgentPerception<br/>Unified Perception Frame + LOS"]
    Runner["ActionRunner<br/>Single-Slot Priority Arbitrator"]
    LLM["ResidentLlmClient<br/>Dual-Tier Routing · Human/BG Lanes<br/>Inverted Prefix Cache · 3-Tool ReAct"]
    DB["Node Native SQLite<br/>Town DB + Per-Resident Memory & Logs"]
  end

  Client <-->|"Socket.IO 20Hz Snapshot + REST"| Server
  Engine --> Percept --> LLM
  LLM -->|"perform_turn / phone_search / walk_and_observe"| Runner
  Engine <--> DB
```

Deep-dive design documents:
- [Resident Agent Architecture Plan](./docs/resident-agent-plan.md)
- [ADR 0019 — Resident Agent ReAct Loop & Prefix Cache](./docs/adr/0019-resident-agent-react-loop.md)
- [Domain Glossary (`GLOSSARY.md`)](./GLOSSARY.md)

---

## 🚀 Quick Start

### Prerequisites

- **Node.js `>= 22.13` (Node 24 recommended)** — uses built-in `node:sqlite` and native `process.loadEnvFile` (zero C++ native compilation).
- Any **OpenAI-compatible LLM API** (OpenAI, DeepSeek, Gemini OpenAI endpoint, SiliconFlow, local vLLM / Ollama, etc.).

> [!TIP]
> **No API key yet?** AITownGame works completely out of the box in **local Sichuan fallback mode** so you can explore the 3D world, watch the 20 residents, and test every UI panel immediately — then hot-configure and live-test your `routine` / `chat` models & dialect TTS anytime from the top-bar **模型 (Models)** dialog!

### Install & Run

```bash
# 1. Clone the repository
git clone https://github.com/lkw0831/AITownGame.git
cd AITownGame

# 2. Install workspace dependencies
npm install

# 3. Start backend (3001) + frontend (5173) in development mode
npm run dev
```

Open **`http://localhost:5173`**, register a resident account, and step into the Chengdu neighborhood!

### Production Build & Single-Port Serving

```bash
npm run typecheck   # Type-check shared, backend, and frontend workspaces
npm run build       # Build frontend production bundle into frontend/dist
npm run start       # Serve both API/Socket.IO and static frontend on PORT (default 3001)
```

---

## ⚙️ Configuration

Copy [`.env.example`](./.env.example) to `.env` at the repository root (all keys are optional — LLM and TTS endpoints can also be configured & hot-reloaded from the in-game **Models** dialog):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | Backend HTTP + Socket.IO server port |
| `LLM_BASE_URL` | — | OpenAI-compatible base URL for the `routine` behavior model |
| `LLM_API_KEY` | — | API key for the `routine` model |
| `LLM_MODEL` | `hy4flash-free` | Fast/economical model for autonomous loops, crowd screening & summaries |
| `LLM_CHAT_BASE_URL` | *(inherits `LLM_BASE_URL`)* | Optional dedicated base URL for human-facing `chat` conversations |
| `LLM_CHAT_API_KEY` | *(inherits `LLM_API_KEY`)* | Optional dedicated API key for `chat` tier |
| `LLM_CHAT_MODEL` | *(inherits `LLM_MODEL`)* | Optional higher-capability model for face-to-face & phone ReAct turns |
| `EDITOR_TOKEN` | — | Optional admin passphrase protecting remote LLM/TTS config & `F9` debug endpoints |
| `INVITE_CODE` | — | Optional registration invite code for private servers |
| `AUTH_SECRET` | *(auto-generated)* | Token signing secret for multiplayer accounts |

---

## 🎮 Controls & Shortcuts

| Input | Action |
| --- | --- |
| `W A S D` | Move your character around the neighborhood |
| **Click ground / bench / resident** | A* pathfinding walk, sit down, or approach to chat |
| **Left-drag / `Shift` + Left-drag** | Pan camera / 360° orbit camera |
| **Mouse Wheel** | Smooth camera zoom |
| `E` | Interact with nearby resident / seat / landmark |
| `Enter` | Focus neighborhood chat input (Nearby loud speech or 1-on-1 whisper) |
| `P` | Toggle in-game **Town Phone** (WeChat, Street Notes, Town Delivery) |
| `F9` | Toggle read-only **Resident Agent Inspector** (Perception Frame, Cache & Decision Logs) |

---

## 📂 Repository Structure

```text
AITownGame/
├── packages/shared/       # Shared Zod schemas, 300m diorama layout, A* pathfinding, 20 resident profiles
├── backend/               # Express 5 + Socket.IO 20Hz simulation, ResidentEngine, Dual-Tier ReAct LLM client, SQLite stores
├── frontend/              # React 19 + Tailwind 4 + Three.js procedural diorama, VRM avatars, Phone & F9 Inspector UI
├── docs/                  # Architecture plans, ADRs (0001–0019), and live screenshots
└── GLOSSARY.md            # Canonical domain terminology shared across code and docs
```

---

## 🗺️ Roadmap

- [x] 300×300m 9-block procedural Three.js diorama with dynamic time-of-day & rain shaders
- [x] Dual-Tier LLM routing (`routine` vs `chat`), Inverted Prompt Prefix Cache & 3-tool embodied ReAct loop
- [x] In-game Town Phone (WeChat group/DM, Street Notes, animated moped Town Delivery) & optional Sichuan dialect TTS
- [x] Live `F9` read-only Agent Observatory (Perception Frame, Cache telemetry & decision logs)
- [ ] Enterable interior mini-scenes (Hotpot hall, Teahouse courtyard & Bookstore reading corner)
- [ ] Multi-resident collaborative group events & seasonal Chengdu festivals (Lantern Festival, Summer Night Market)
- [ ] Custom resident creator & one-click Docker / Compose self-hosting bundle

---

## 🤝 Contributing & Governance

Issues, PRs, new Chengdu landmarks, agent behavior experiments, and multi-provider LLM compatibility reports are warmly welcome!

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, architecture guides, and PR checklist.
- See [CHANGELOG.md](./CHANGELOG.md) for release history, [SECURITY.md](./SECURITY.md) for vulnerability reporting, and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) for community standards.

---

## 📄 License

This project's source code is licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)**. Third-party VRM character model assets under `frontend/public/assets/models/vrm/` remain subject to their respective original licenses.

<div align="center">
  <sub>Built with ❤️ in Chengdu spirit — where every street corner has a story.</sub>
</div>
