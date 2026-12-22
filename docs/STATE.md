# Lockstep — Current System State

## 1. Repository & Tooling Baseline
- **Git Branch:** `main` (`.agents/`, `dist/`, `tmp-renders/`, `data/`, `node_modules/`, `.env*` verified untracked via `.gitignore`).
- **Runtime & Stack:** Node.js LTS (`v24.15.0`), TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `NodeNext` ESM), `discord.js` v14, `@napi-rs/canvas`, `vitest`, `dotenv`, `tsx`.
- **Project Configuration & Docs:** `README.md`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`, `.gitignore`.
- **NPM Scripts:** `dev`, `start`, `build`, `typecheck`, `test`, `test:watch`, `test:render`, `test:balance`.
- **Cropped Floorplan Assets (`assets/maps/`):** Uniform `1050×496` textless Manosaba parchment floorplans (`b1f.png`, `1f.png`, `2f.png`) cropped identically from source `(128, 56, 1050, 496)`.

## 2. Implemented Modules
- **`src/config/`**
  - `map.json` & `mapLoader.ts`: Authentic 3-floor + exterior Manosaba Prison Manor graph (32 nodes, 24 selectable destination rooms across B1F, 1F, Exterior/Surround, and 2F; hub `f1_entrance_hall`; exact doorways, corridor waypoints, staircases, `doorSightRoomIds`, and indoor-only `wallAdjacentRoomIds` validated on load).
  - `themes.ts`: Externalized casual Indonesian UI copy & themeable role/faction presets (`lockstep_manor`, `ashen_ward`).
  - `defaults.ts`: Default match configuration (`evilCount: 1`, `night1NoKill: true`, `nightDurationSeconds: 60`, `dayReportDurationSeconds: 10`, `discussionVoteDurationSeconds: 180`, `selectiveTaskRatio: 0.5`, `minPlayers: 4`, `maxPlayers: 10`).
- **`src/engine/` (100% Pure & Deterministic)**
  - `types.ts`, `rng.ts`, `graph.ts`, `tasks.ts`, `simulation.ts`, `intel.ts`, `gameState.ts`, `balanceSim.ts`:
    - Deterministic BFS shortest-path routing (players never pick manual paths).
    - Dual-tier clue engine: **Explicit** (`same_node`, `edge_swap`, `door_sight` -> PFP + Name) vs. **Implicit** (`wall_audio` indoor-only behind solid walls & blackout obscuring -> blank silhouette PFP without name, stacked `×N` for multiple occupants).
    - Target-Intercept Kill routing with closest-BFS + round-rotating single executor for multi-Killer, Medic protection blocking, Analyst room/player intel, Selective Tasks & Amber Flag Sector Blackouts, and win-condition `GameResult`.
- **`src/renderer/` (`@napi-rs/canvas` — Diegetic Gothic Investigation Style)**
  - `avatarCache.ts`: Pre-fetches Discord player avatars (`64×64`) once at `startMatch` into RAM with vintage ink monogram fallback.
  - `baseMap.ts`: Composes the `1280×968` 3-floor aged-parchment dossier folio (`1F` hero top + `B1F` bottom-left + `2F` bottom-right) with code-rendered classic serif room labels (`labelOffset`) and deterministic 2D bounding-box `LabelPlacer`.
  - `mapRenderer.ts`: Renders Public, Good Personal, and Evil Tactical folios using muted crimson/charcoal/sepia/verdigris ink washes (`multiply`), sketched corridor-following paths with unmistakable diegetic Start (hollow ivory double ink ring `MULAI (t0)`) and End (filled dried-blood wax-pin bullseye `AKHIR (tN)`) markers, staircase anchors (`STAIR_ANCHORS`), two-pass PFP circle pre-reservation for zero caption overlap, circular vintage-tinted Discord PFP+Name Explicit markers, and blank silhouette Implicit markers; exports compact WebP buffers.
  - `cache.ts` & `testRender.ts`: `RoundRenderCache` RAM cache and `npm run test:render` harness (`tmp-renders/{public,good_player,evil_cheatsheet}.webp`).
- **`src/discord/` & `src/index.ts`**
  - `permissions.ts`, `guildStore.ts`, `setupCommand.ts`, `threadManager.ts`, `voiceManager.ts`, `dashboardManager.ts`, `interactions.ts`, `gameController.ts`, `bot.ts`, `src/index.ts`:
    - Single-Message Dashboard serving cached `.webp` folios, immediate `deferUpdate()` before heavy transitions, coalesced serialized Dashboard refreshes, 24-room Standby dropdown, split Analyst Room/Player dropdowns, pre-fetched match avatars, Private Threads, and VC auto-mute with failure reporting.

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
- **Visual Render Harness (`npm run test:render`):** Passing, visually verified collision-free against Diegetic Gothic Investigation rules, all WebP folios well under 450 KB:
  - `public.webp`: `75.4 KB`
  - `good_player.webp`: `81.1 KB`
  - `evil_cheatsheet.webp`: `85.2 KB`
- **Monte Carlo Spatial Balance Telemetry (`npm run test:balance`, 500 uniform-random Night 2+ rounds/cohort on 3-floor Manosaba graph):**
  - 6 players (1 Evil): `3.15` explicit & `0.97` implicit clues/Good, `94.2%` killer seen explicitly / `2.8%` heard only, `11.8%` edge-swap, `9.92/24` safe alibi rooms.
  - 8 players (2 Evil): `4.34` explicit & `1.24` implicit clues/Good, `97.0%` killer seen explicitly / `0.8%` heard only, `11.3%` edge-swap, `8.19/24` safe alibi rooms.
  - 10 players (2 Evil): `5.36` explicit & `1.53` implicit clues/Good, `98.2%` killer seen explicitly / `0.6%` heard only, `11.1%` edge-swap, `6.49/24` safe alibi rooms.

## 4. Active Engineering Invariants
- `src/engine/` imports zero Discord, canvas, filesystem, or environment dependencies.
- All 3-floor folio WebPs and player avatars are pre-rendered/pre-fetched into RAM outside button click handlers; button clicks never draw or fetch on demand.
- Visual rendering strictly follows `.agents/rules/visual-style.md` (Diegetic Gothic Investigation Style — zero SaaS dark banners, zero neon vectors, zero white-bordered pill badges).
- Living documentation records verified state and history only.
