# Lockstep — Changelog

## 2026-12-22 — Unmistakable Diegetic Start & End Route Indicators
- Added distinct diegetic route endpoint markers in `src/renderer/mapRenderer.ts`: hollow ivory-filled double ink ring labeled `MULAI (t0)` for route origin, solid dried-blood wax-pin bullseye with radial ink wash labeled `AKHIR (tN)` for route destination (plus `DIAM (t0)` when stationary), and slightly bolder tapered quill arrowheads so start/end points read immediately on mobile without zooming.

## 2026-12-22 — Rename B1F Cell Block to Kamar & Zero-Overlap Label Collision Avoidance
- Renamed `b1f_cell_block` display name from `Blok Sel` to `Kamar (B1F)` (`shortLabel: "Kamar"`) in `src/config/map.json`, `docs/GAME_DESIGN.md`, and `README.md`.
- Added per-room `labelOffset` in `src/config/map.json`, deterministic 2D bounding-box `LabelPlacer` in `src/renderer/baseMap.ts`, two-pass PFP circle pre-reservation, and exact staircase artwork anchors (`STAIR_ANCHORS`) in `src/renderer/mapRenderer.ts` to eliminate text overlaps across all three rendered folios (`public.webp` 75.4 KB, `good_player.webp` 78.2 KB, `evil_cheatsheet.webp` 84.0 KB).

## 2026-12-22 — Authentic 3-Floor Manosaba Map, Explicit/Implicit PFP Clues & Diegetic Folio Renderer
- **Assets & Visual Style Rule:** Cropped all 3 textless Manosaba floorplans identically (`1050×496`) into `assets/maps/{b1f,1f,2f}.png` and added Diegetic Gothic Investigation visual rules to `.agents/rules/visual-style.md`.
- **3-Floor + Surround Graph (`src/config/map.json`, `mapLoader.ts`):** Migrated from the 9-node prototype to the authentic 32-node / 24-selectable-room Manosaba topology (B1F, 1F, Exterior/Surround including Front Yard, Warehouse, Sunroom, and 3 Guesthouse rooms, plus 2F) with exact doorway waypoints, staircases, `doorSightRoomIds`, and indoor-only `wallAdjacentRoomIds`.
- **Explicit vs. Implicit Clues (`src/engine/`):** Added `door_sight` Explicit clues (PFP + Name) and indoor-only `wall_audio` Implicit clues (blank silhouette PFP without name, stacked `×N` for 2+ occupants behind solid walls), plus Explicit vs. Implicit witness distinction on Evil Tactical Intel.
- **Diegetic 3-Floor Folio Renderer (`src/renderer/`):** Rebuilt `baseMap.ts` and `mapRenderer.ts` as a single `1280×968` aged-parchment composite folio (Option B) with code-rendered serif room labels, sketched ink routes, brass stair stamps, pre-fetched Discord PFP clips (`avatarCache.ts`), blank silhouette icons, and WebP export (`79–84 KB`).
- **Discord Integration (`src/discord/`):** Pre-fetch player avatars at `startMatch`, serve `.webp` attachments, restrict Standby Room dropdown to the 24 selectable rooms, split Analyst Room/Player menus cleanly, and format Explicit/Implicit morning logs.
- **Verification:** `npm run typecheck`, `npm run build`, `npm test` (8 suites, 23/23 passing), `npm run test:balance`, and `npm run test:render` (`public.webp` 79.1 KB, `good_player.webp` 80.6 KB, `evil_cheatsheet.webp` 83.9 KB).

## 2026-12-22 — Concurrency Hardening, Discord Test Coverage, Multi-Killer Rotation & Balance Telemetry
- **Discord Concurrency & 3s Deadline (`src/discord/`):** Added immediate `deferUpdate()` before heavy transitions on `NIGHT_SUBMIT` and `VOTE_SELECT`, rejected stale Night panel clicks outside Night phase, serialized & coalesced concurrent `refreshDashboard()` edits per guild, guarded intent/vote mutations during `session.transitioning`, and surfaced failed VC mute display names on the Dashboard embed.
- **Discord Test Suites (`tests/discord/`):** Added `voiceManager.test.ts`, `gameController.test.ts` (fake timers, lifecycle, pre-render ordering, late spectator auto-mute, coalesced refreshes), and `interactions.test.ts` (`deferUpdate` ordering, stale panel rejection, RAM cache reads). Total suite expanded to 8 files, 23/23 passing.
- **Engine Multi-Killer Fairness & Balance Telemetry (`src/engine/`):** Refined multi-Killer consensus execution to pick the closest Killer by BFS distance to target standby with round-based tie rotation; added deterministic Monte Carlo telemetry script `src/engine/balanceSim.ts` (`npm run test:balance`).
- **Docs Sync:** Documented multi-Killer single-executor rules in `docs/GAME_DESIGN.md`, in-memory session & concurrency invariants in `docs/ARCHITECTURE.md`, and bot role hierarchy / in-memory MVP notes in `README.md`.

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
