<div align="center">

# 🏮 AITownGame · Chengdu Living 3D AI Neighborhood

**An open-source 3D living neighborhood where 20 autonomous LLM-powered residents walk, perceive, gossip, order delivery, and converse with real players in real time.**

<p>
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Three.js-0.187_+_VRM-000000?logo=threedotjs&logoColor=white" alt="Three.js + VRM" />
  <img src="https://img.shields.io/badge/React-19_+_Vite_6-61DAFB?logo=react&logoColor=111" alt="React 19" />
  <img src="https://img.shields.io/badge/Node.js-24_Native_SQLite-339933?logo=node.js&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/Socket.IO-20Hz_Realtime-010101?logo=socketdotio&logoColor=white" alt="Socket.IO 20Hz" />
  <img src="https://img.shields.io/badge/LLM-OpenAI--Compatible_Dual--Tier_ReAct-10A37F?logo=openai&logoColor=white" alt="OpenAI Compatible Dual-Tier ReAct" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
</p>

<img src="./docs/screenshots/01-diorama-day.png" alt="AITownGame — Chengdu Living Neighborhood 300x300m 3D Procedural Diorama (Daylight)" width="100%" />

</div>

---

## ✨ Why AITownGame?

Most "AI town" demos are either 2D sprite grids with scripted bubbles or slow turn-based sandboxes. **AITownGame** is built as a **playable, real-time 3D multi-agent social simulation** inspired by Chengdu's warm neighborhood life (**成都烟火社区**) — designed to run smoothly on integrated GPUs while keeping LLM latency and token costs practical for everyday self-hosting.

- **🏙️ 300×300m Procedural 9-Block 3D Diorama**: Built with Three.js + VRM characters (zero heavy scene GLBs). Includes a pocket park fountain, basketball court, IMAX cinema marquee, hotpot & teahouse streets, farmers' market, buses/traffic, and real-time **Dawn / Afternoon / Dusk / Night** lighting with **Clear / Puddles / Rain** shaders.
- **🧠 Embodied Resident Agent Architecture (Dual-Tier LLM + 3-Tool ReAct)**:
  - **Dual-Tier Routing**: Uses a fast/low-cost `routine` model for autonomous life, crowd screening, gossip, and memory summarization, and a dedicated `chat` model (hot-configurable in the UI) for deep human face-to-face and smartphone conversations.
  - **Inverted Prompt Prefix Caching**: Orders every prompt from town-wide byte-identical static context → per-resident static persona → own life-arc summary → frozen partner ledger → volatile Perception Frame, maximizing upstream KV prefix cache hit rates across all 20 residents.
  - **3-Tool Embodied ReAct Loop**: Residents invoke `perform_turn` (chained gestures `nod`/`wave`/`shake`, movement, seating, speech, relationship & memory settlement), `phone_search` (live web search / URL reading with natural hold speech), and `walk_and_observe` (walk over to inspect a person or landmark before replying).
  - **0-Token Layer-0 Reflex & Isolated Concurrency Lanes**: Residents immediately stop and turn toward approaching players within 200–400ms while LLM inference runs on reserved human-priority lanes with `AbortController` follow-up interruption.
- **📱 Living Community Social Stack**:
  - **In-Game Town Phone**: Community WeChat group chats, 1-on-1 DMs, `@mention` quick chips, URL sharing, **Street Notes** (Xiaohongshu-style neighborhood feed with comments & likes), and **Town Delivery** with an animated moped rider.
  - **Persistent SQLite Memory & Social Graph**: Per-resident SQLite memory store tracking episodic memories, age-based memory retention, affinity/face/favor ledgers, romance arcs, mood/obsession states, and rolling 200-entry decision logs.
  - **Optional Dialect TTS**: SiliconFlow `CosyVoice2` integration that automatically voices older residents in authentic Sichuan dialect and younger residents in natural Mandarin with audio caching.
- **🔍 Built-in `F9` Agent Observatory**: Press `F9` anytime to inspect any resident's live **Perception Frame** (line-of-sight distance/bearing), ActionRunner slot, autonomous budget, Prompt Cache hit rates, and recent ReAct decision logs.

---

## 📸 Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/02-diorama-night-rain.png" alt="Night Rain Atmosphere" />
      <p align="center"><strong>Dynamic Night & Rain Atmosphere</strong><br/>Wet asphalt reflections, falling rain, glowing IMAX cinema marquee & warm streetlight pools</p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/03-town-phone-dusk.png" alt="Golden-Hour Dusk & Town Phone" />
      <p align="center"><strong>Golden-Hour Dusk & Town Phone</strong><br/>Live neighborhood WeChat group gossip, Street Notes links & real-time multiplayer chat</p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="./docs/screenshots/04-agent-inspector-f9.png" alt="F9 Real-Time Resident Agent Inspector" />
      <p align="center"><strong><code>F9</code> Resident Agent Inspector (Read-Only Observatory)</strong><br/>Live line-of-sight Perception Frame, dual-tier Prompt Cache telemetry, autonomous rate budget & proximity interaction</p>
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

- **Node.js `>= 22.13` (Node 24 recommended)** — uses built-in `node:sqlite` and native `process.loadEnvFile` (zero native compilation required).
- Any **OpenAI-compatible LLM API** (OpenAI, DeepSeek, Gemini OpenAI endpoint, SiliconFlow, local vLLM/Ollama, etc.).
  > **No API key yet?** AITownGame runs completely out of the box in **local Sichuan fallback mode** so you can explore the 3D world and inspect agents immediately, then hot-configure your models in the top-bar **模型 (Models)** modal at any time!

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

Create a `.env` file at the repository root (all keys are optional — LLM and TTS endpoints can also be configured & hot-reloaded from the in-game **Models** dialog):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | Backend HTTP + Socket.IO server port |
| `LLM_BASE_URL` | — | OpenAI-compatible base URL for the `routine` behavior model |
| `LLM_API_KEY` | — | API key for the `routine` model |
| `LLM_MODEL` | `hy4flash-free` | Fast/economical model for autonomous loops, crowd screening & summaries |
| `CHAT_LLM_BASE_URL` | *(inherits `LLM_BASE_URL`)* | Optional dedicated base URL for human-facing `chat` conversations |
| `CHAT_LLM_API_KEY` | *(inherits `LLM_API_KEY`)* | Optional dedicated API key for `chat` tier |
| `CHAT_LLM_MODEL` | *(inherits `LLM_MODEL`)* | Optional higher-capability model for face-to-face & phone ReAct turns |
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

## 🤝 Contributing

Issues, PRs, new Chengdu landmarks, agent behavior experiments, and multi-provider LLM compatibility reports are warmly welcome!

1. Fork the repo and create a feature branch (`git checkout -b feat/your-idea`).
2. Run `npm run typecheck && npm run build` to ensure all three workspaces compile cleanly.
3. Open a Pull Request describing your motivation and changes.

---

## 📄 License

This project's source code is licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)**. Third-party VRM character model assets under `frontend/public/assets/models/vrm/` remain subject to their respective original licenses.

<div align="center">
  <sub>Built with ❤️ in Chengdu spirit — where every street corner has a story.</sub>
</div>
