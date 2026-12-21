# Lockstep — Changelog

## 2026-12-22 — Project README Documentation
- Added root `README.md` covering Lockstep MVP features, Discord Bot prerequisites/intents, `.env` setup, `/lockstep-setup` & `/lockstep` usage, custom map/theme configuration, and test/render commands.

## 2026-12-22 — Complete MVP Implementation (Engine, Renderer, Discord v14 Bot, Tests)
- **Config & Topology (`src/config/`):** Added 9-node Manosaba-inspired Prison Manor graph (`map.json`, `mapLoader.ts`), externalized casual Indonesian themes (`themes.ts` with `lockstep_manor` and `ashen_ward`), and default match config (`defaults.ts`).
- **Pure Simulation Engine (`src/engine/`):** Implemented Mulberry32 PRNG (`rng.ts`), deterministic BFS & multi-waypoint pathing (`graph.ts`), Selective Task assignment & Amber Flag Sector Blackout evaluation (`tasks.ts`), discrete-tick simulator with Night 1 stagger, Night 2+ previous-room start, Same-Node & Edge-Swap collision detection, Target-Intercept Kill routing, Medic protection blocking, Analyst room/player intel (`simulation.ts`), Asymmetric Intel synthesis with Red Witness Halos & Green Safe Alibi Zones (`intel.ts`), and full phase/voting/win-condition state machine (`gameState.ts`).
- **Pre-Rendered Map Pipeline (`src/renderer/`):** Implemented custom base map loader & programmatic dark-blueprint fallback with ~35% dim contrast layer (`baseMap.ts`), Public / Good / Evil Tactical PNG renderers with non-overlapping badges and separated return arrows (`mapRenderer.ts`), per-round RAM buffer cache (`cache.ts`), and `npm run test:render` visual harness (`testRender.ts`).
- **Discord Bot Integration (`src/discord/`, `src/index.ts`):** Implemented dynamic `memberRoleId`/`@everyone` permission resolver (`permissions.ts`), guild binding store (`guildStore.ts`), `/lockstep-setup` and `/lockstep` commands (`setupCommand.ts`), Evil & Graveyard private thread lifecycle (`threadManager.ts`), VC auto-register/late-spectator & automated Server Mute manager (`voiceManager.ts`), Single-Message Dashboard (`dashboardManager.ts`), ephemeral button/select flows (`interactions.ts`), phase orchestrator with `Night -> Pre-render -> Day` pipeline (`gameController.ts`), and graceful shutdown unmuting (`bot.ts`, `src/index.ts`).
- **Verification:** `npm run typecheck`, `npm run build`, `npm test` (5 suites, 16/16 passing), and `npm run test:render` (3 PNGs verified at 150.9 KB, 152.9 KB, 193.7 KB — all `< 450 KB`).

## 2026-12-22 — Phase 0 & Phase 1 Baseline Initialization
- Initialized Git repository on `main` with `.gitignore` ignoring `.agents/`, `node_modules/`, `dist/`, `.env*`, `data/`, `tmp-renders/`, and build/OS artifacts.
- Configured TypeScript ESM project scaffold (`package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`).
- Authored baseline living documentation (`docs/ARCHITECTURE.md`, `docs/GAME_DESIGN.md`, `docs/STATE.md`, `docs/CHANGELOG.md`).
