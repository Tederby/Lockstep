# Lockstep — Current System State

## 1. Repository & Tooling Baseline
- **Git Branch:** `main` (`.agents/`, `dist/`, `tmp-renders/`, `data/`, `node_modules/`, `.env*` verified untracked via `.gitignore`).
- **Runtime & Stack:** Node.js LTS (`v24.15.0`), TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `NodeNext` ESM), `discord.js` v14, `@napi-rs/canvas`, `vitest`, `dotenv`, `tsx`.
- **Project Configuration & Docs:** `README.md`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`, `.gitignore`.
- **NPM Scripts:** `dev`, `start`, `build`, `typecheck`, `test`, `test:watch`, `test:render`, `test:balance`.

## 2. Implemented Modules
- **`src/config/`**
  - `map.json` & `mapLoader.ts`: 9-node Manosaba-inspired Prison Manor graph (`1200x800`) with chokepoints (`courtroom_lift`, `main_corridor`) and graph connectivity/integrity validator.
  - `themes.ts`: Externalized casual Indonesian UI copy & themeable role/faction presets (`lockstep_manor`, `ashen_ward`) with zero hardcoded "Werewolf/Villager" labels.
  - `defaults.ts`: Default match configuration (`evilCount: 1`, `night1NoKill: true`, `nightDurationSeconds: 60`, `dayReportDurationSeconds: 10`, `discussionVoteDurationSeconds: 180`, `selectiveTaskRatio: 0.5`, `minPlayers: 4`, `maxPlayers: 10`).
- **`src/engine/` (100% Pure & Deterministic)**
  - `types.ts`: Core phase enums (`LOBBY`, `NIGHT_PREP`, `NIGHT_ACTION`, `DAY_REPORT`, `DISCUSSION_VOTE`, `GAME_OVER`), roles (`civilian`, `killer`, `analyst`, `medic`), simulation payloads, and `GameResult`.
  - `rng.ts`: Seeded Mulberry32 PRNG (`createSeededRng`).
  - `graph.ts`: Undirected adjacency builder, lexicographical deterministic BFS shortest path, multi-waypoint route composer.
  - `tasks.ts`: Selective Task assignment (40%–60% ratio of alive Good players), completion adjacent-footsteps clues, and Amber Flag next-night Sector Blackout generator.
  - `simulation.ts`: Discrete-tick traversal, Night 1 hub stagger & Night 2+ previous-room departure, Target-Intercept Kill routing (closest BFS + round-rotating single executor for multi-Killer, early-arrival wait & Medic protection blocking), Same-Node & Edge-Swap hallway collision detection, Blackout silhouette masking, and Analyst room/player trace intel.
  - `balanceSim.ts`: Deterministic Monte Carlo balance telemetry CLI (`npm run test:balance`) measuring sightings, killer witness rate, edge-swap share, and safe alibi room availability across 6/8/10 players.
  - `intel.ts`: Asymmetric Intel synthesizer (`PublicIntel`, `GoodPersonalIntel`, `EvilTacticalIntel` with Red Witness Halos and Green Safe Alibi Zones).
  - `gameState.ts`: Pure state machine covering Lobby roster/config, role distribution, Night intent validation (including Medic consecutive-night restriction), Day voting with strict majority lock-in and tie handling, and Good/Evil win condition resolution emitting `GameResult`.
- **`src/renderer/` (`@napi-rs/canvas`)**
  - `baseMap.ts`: Optional `assets/map-base.png` loader with programmatic dark-blueprint floorplan fallback and ~35% dim contrast veil.
  - `mapRenderer.ts`: Three distinct PNG render layers (`renderPublicMap`, `renderGoodPersonalMap`, `renderEvilTacticalMap`) with directional separated return arrows, tick badges, encounter pins, Red Witness Halos, and Green Safe Alibi Zones.
  - `cache.ts`: `RoundRenderCache` storing pre-rendered PNG `Buffer` instances in RAM during `Night -> Day` transitions.
  - `testRender.ts`: Visual test harness (`npm run test:render`) writing `tmp-renders/public.png`, `tmp-renders/good_player.png`, and `tmp-renders/evil_cheatsheet.png`.
- **`src/discord/` & `src/index.ts`**
  - `permissions.ts`: Dynamic Category/Voice/Dashboard permission overwrite builder supporting optional `memberRoleId` or `@everyone` fallback.
  - `guildStore.ts`: Local JSON guild binding persistence (`data/guilds.json`).
  - `setupCommand.ts`: `/lockstep-setup` category provisioning and `/lockstep` lobby/stop/sync-vc controls.
  - `threadManager.ts`: Auto-managed Evil Faction Private Thread (Night unlocked / Day locked) and Graveyard Private Thread inside Dashboard channel.
  - `voiceManager.ts`: Automated Server Mute per phase, resilient per-member error handling returning failed display names for Dashboard warnings, VC member scanning, and graceful unmute cleanup.
  - `dashboardManager.ts`: Single-Message Dashboard anchor embed, mute-failure warning banner, & persistent buttons (`Cek Role & Info`, `Aksi Malam`, `Lihat Peta & Log Pagi`, `Voting`, Lobby controls).
  - `interactions.ts`: Ephemeral handlers with immediate `deferUpdate()` before heavy transitions (`NIGHT_SUBMIT`, `VOTE_SELECT`), stale Night panel rejection, and direct RAM-cached map delivery.
  - `gameController.ts` & `bot.ts` & `src/index.ts`: In-memory match sessions, coalesced serialized Dashboard refreshes, transitioning guards, phase timers, VC auto-register/late-spectator listener, `Night -> Pre-render -> Day` orchestration, and `SIGINT`/`SIGTERM` graceful unmute shutdown.

## 3. Verified Checks & Test Suites
- **TypeScript Check (`npm run typecheck`):** Passing (`tsc --noEmit`, 0 errors).
- **Build (`npm run build`):** Passing (`tsc` compiles cleanly to `dist/`).
- **Unit & Integration Tests (`npm test` — Vitest):** 8 test files, 23/23 passing:
  - `tests/engine/graph.test.ts` (4 tests)
  - `tests/engine/simulation.test.ts` (7 tests)
  - `tests/engine/gameState.test.ts` (3 tests)
  - `tests/renderer/mapRenderer.test.ts` (1 test)
  - `tests/discord/permissions.test.ts` (2 tests)
  - `tests/discord/voiceManager.test.ts` (1 test)
  - `tests/discord/gameController.test.ts` (2 tests)
  - `tests/discord/interactions.test.ts` (3 tests)
- **Visual Render Harness (`npm run test:render`):** Passing, visually verified, all PNG buffers under 450 KB:
  - `public.png`: `150.9 KB`
  - `good_player.png`: `152.9 KB`
  - `evil_cheatsheet.png`: `193.7 KB`
- **Monte Carlo Spatial Balance Telemetry (`npm run test:balance`, 500 uniform-random Night 2+ rounds/cohort):**
  - 6 players (1 Evil): `2.46` sightings/Good, `91.4%` killer witness rate (`2.63` avg witnesses when seen), `12.1%` edge-swap share, `0.77/9` avg safe alibi rooms.
  - 8 players (2 Evil): `3.17` sightings/Good, `93.6%` killer witness rate (`2.81` avg witnesses when seen), `12.5%` edge-swap share, `0.45/9` avg safe alibi rooms.
  - 10 players (2 Evil): `4.10` sightings/Good, `96.8%` killer witness rate (`3.66` avg witnesses when seen), `12.3%` edge-swap share, `0.25/9` avg safe alibi rooms.

## 4. Active Engineering Invariants
- `src/engine/` imports zero Discord, canvas, filesystem, or environment dependencies.
- All map PNGs are pre-rendered into `RoundRenderCache` during `Night -> Day` before unmuting players; button click handlers never draw on demand.
- Living documentation records verified state and history only.
