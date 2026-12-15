# Contributing to AITownGame

Thank you for your interest in contributing to **AITownGame**! Whether you are fixing a 3D clipping glitch, improving LLM provider compatibility, adding new Chengdu neighborhood landmarks, or experimenting with multi-agent social behaviors, contributions are warmly welcome.

## Development Setup

### Prerequisites
- **Node.js `>= 22.13`** (Node 24 recommended — uses built-in `node:sqlite`, zero native C++ compilation)
- **npm 10+**

### Running Locally
```bash
git clone https://github.com/lkw0831/AITownGame.git
cd AITownGame
cp .env.example .env   # optional — works out of the box in local fallback mode
npm install
npm run dev
```

- Backend HTTP + Socket.IO server: `http://localhost:3001`
- Frontend Vite dev server: `http://localhost:5173`

## Workspace Overview

```text
packages/shared/   # Canonical Zod schemas, 300m diorama layout & colliders, A* navgrid, 20 resident profiles
backend/           # Express 5 + Socket.IO 20Hz engine, ResidentEngine, ActionRunner, Dual-Tier ReAct LLM client, SQLite stores
frontend/          # React 19 + Tailwind 4 + Three.js procedural diorama, VRM avatars, Town Phone & F9 Inspector
docs/              # Architecture plans, ADRs (0001–0019), and live screenshots
GLOSSARY.md        # Shared domain terminology across code and docs
```

If you are working on the resident agent loop or diorama colliders, please read:
- [Resident Agent Architecture Plan](./docs/resident-agent-plan.md)
- [ADR 0019 — Resident Agent ReAct Loop & Prefix Cache](./docs/adr/0019-resident-agent-react-loop.md)
- [ADR 0015 — Diorama Collider Boxes](./docs/adr/0015-diorama-collider-boxes.md)
- [Domain Glossary (`GLOSSARY.md`)](./GLOSSARY.md)

## Contribution Guidelines

1. **Keep changes focused and minimal**: Prefer clean, direct fixes over speculative abstractions. Remove dead code when replacing behavior.
2. **Respect shared domain geometry**: Static 3D colliders live in `packages/shared/src/dioramaColliders.ts` so the baked A* navgrid and Three.js builders stay in sync.
3. **Never commit secrets or local runtime data**: `.env`, `data-*/`, and API keys must never be committed.
4. **Verify before opening a PR**:
   ```bash
   npm run typecheck
   npm run build
   ```
   Both checks run automatically in GitHub Actions CI on Node 22 and Node 24.

## Pull Request Process

1. Fork the repository and create a descriptive branch (`feat/...`, `fix/...`, `docs/...`, `refactor/...`).
2. Follow clear conventional commit subjects (e.g., `feat(diorama): add teahouse lantern sway`, `fix(llm): handle empty tool_calls array`).
3. Fill out the Pull Request template, including screenshots or screen recordings for any 3D scene or UI changes.

## License Agreement

By submitting a contribution to AITownGame, you agree that your contributions will be licensed under the repository's **[AGPL-3.0](./LICENSE)** license.
