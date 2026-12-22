# Lockstep — Current System State (v2)

## 1. Repository & Tooling Baseline
- **Git Branch:** `main` (`.agents/`, `dist/`, `tmp-renders/`, `data/`, `node_modules/`, `.env*` ignored via `.gitignore`; `HANDOFF.md` and 6 raw root `.jpg` source images removed).
- **Runtime & Stack:** Node.js (`v24.15.0`), TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `NodeNext` ESM), `discord.js` v14, `@napi-rs/canvas`, `vitest`, `dotenv`, `tsx`.
- **NPM Scripts:** `dev`, `start`, `build`, `typecheck`, `test`, `test:watch`, `test:render`, `test:balance`.
- **Floorplan Assets (`assets/maps/`):** Uniform `1050×496` textless Manosaba parchment floorplans (`b1f.png`, `1f.png`, `2f.png`).

## 2. Implemented Modules (v2)
- **`src/config/`**
  - `map.json` & `mapLoader.ts`: 3-floor + exterior Manosaba graph (32 nodes, 24 selectable rooms with exact wall-measured `roomBounds`/`roomPolygon`, hub **`f1_courtroom` / Ruang Sidang**, indoor-only `wallAdjacentRoomIds`, default gimmick validation in `loadDefaultMap()`).
  - `gimmicks.ts`: 8 location-based Room Gimmicks (`f1_courtroom`, `f2_library`, `f1_infirmary`, `b1f_incinerator`, `f2_atelier`, `f2_recreation`, `ext_warehouse`, `ext_sunroom`).
  - `themes.ts`: Casual Indonesian UI copy for `civilian` / `devil` (`lockstep_manor`, `ashen_ward`).
  - `defaults.ts`: v2 defaults (`roamingStepsPerCycle: 3`, `roamingStepDurationSeconds: 25`, `roamingStepPauseSeconds: 4`, `briefingDurationSeconds: 300`, `dayReportDurationSeconds: 10`, `discussionVoteDurationSeconds: 180`, `voteResultDurationSeconds: 10`, `selectiveTaskRatio: 0.5`, `highRiskTaskCount: 2`).
- **`src/engine/` (100% Pure & Deterministic)**
  - `types.ts`, `rng.ts`, `graph.ts`, `tasks.ts`, `gimmickResolver.ts`, `intel.ts`, `simulation.ts`, `gameState.ts`, `balanceSim.ts`:
    - Multi-Step Roaming with FNaF-style step movement, BFS trails, and 3-wave Step-1 courtroom departure stagger.
    - 3-tier clue engine (`implicit_presence` `?` indoor-only, `implicit_count` `×N` door-sight, `explicit` PFP+Name direct pass/final room).
    - Dual-Mode Devil (`ambush` & Step 2+ `stalk`) with shared 1 kill/cycle quota, Devil teammate non-blocking pincer kills, closest-BFS rotating consensus, persistent corpses (Opsi A2 missing-floor notice), post-meeting TKP revisit (Good forensic vs. Devil wipe/framing), Enabler High-Risk Tasks & abandoned-task framing anomalies, anonymous voting + `VOTE_RESULT` pause, and Host Lobby + AFK vote transfer.
- **`src/renderer/` (`@napi-rs/canvas` — Diegetic Gothic Investigation Style)**
  - `avatarCache.ts`, `baseMap.ts`, `mapRenderer.ts`, `eventCards.ts`, `cache.ts`, `testRender.ts`:
    - `1280×1024` 3-floor composite WebP folios (`1F` top, `2F` bottom-left, `B1F` bottom-right) using strict 5-layer z-order (floorplans → full-room ink washes → routes & non-crossing dashed stair connectors → `drawRoomLabels()` → PFP/names & `?`/`×N` icons) with zero tick stamps and a bottom Diegetic Legend bar.
    - `760×340` parchment WebP Event Cards (`Briefing`, `Corpse/Missing`, `Vote Verdict`, `Game Over`) with font-independent vector wax-seal emblems.
- **`src/discord/` & `src/index.ts`**
  - `permissions.ts`, `guildStore.ts`, `setupCommand.ts`, `threadManager.ts`, `voiceManager.ts`, `dashboardManager.ts`, `interactions.ts`, `gameController.ts`, `bot.ts`, `src/index.ts`:
    - Single-channel Dashboard (`#papan-kontrol`) with public 25-option destination dropdown (`deferReply` ephemeral), `ROAMING_PAUSE` dropdown cleanup, `⚡ Aksi Khusus` Devil/Gimmick panel (live teammate plans + `<#evilThreadId>` link), Host/Admin gating, `ClientReady` startup VC auto-unmute sweep, in-game DC tracking (`🔌`), and multi-Devil `Ruang Gelap` thread (`>= 2` Devils).

## 3. Verified Checks & Test Suites
- **TypeScript Check (`npm run typecheck`):** Passing (`tsc --noEmit`, 0 errors).
- **Build (`npm run build`):** Passing (`tsc` compiles cleanly to `dist/`).
- **Unit & Integration Tests (`npm test` — Vitest):** 8 test files, **23/23 passing**:
  - `tests/engine/graph.test.ts` (4 tests)
  - `tests/engine/simulation.test.ts` (5 tests)
  - `tests/engine/gameState.test.ts` (3 tests)
  - `tests/renderer/mapRenderer.test.ts` (1 test)
  - `tests/discord/permissions.test.ts` (2 tests)
  - `tests/discord/voiceManager.test.ts` (2 tests)
  - `tests/discord/gameController.test.ts` (2 tests)
  - `tests/discord/interactions.test.ts` (4 tests)
- **Visual Render Harness (`npm run test:render`):** Passing and visually inspected via `read_file` (Diegetic Gothic quality, zero tofu boxes on wax-seal emblems, well under `450 KB` map / `100 KB` card budgets):
  - `public.webp`: `78.8 KB`
  - `good_player.webp`: `82.1 KB`
  - `devil_cheatsheet.webp`: `85.7 KB`
  - `event_briefing.webp`: `20.7 KB`
  - `event_corpse.webp`: `19.8 KB`
  - `event_verdict.webp`: `18.1 KB`
- **Monte Carlo Balance Telemetry (`npm run test:balance`, 500 cycles × 3 steps/cohort):**
  - 6 players (1 Devil): `1.66` Explicit/Step (`4.38`/Cycle), `1.40` Door-Count/Cycle, `2.26` Wall-Audio/Cycle, `71.4%` Killer Seen (Kill-Step), `89.4%` Kill Success, `15.75 / 24` Safe Alibi/Step.
  - 8 players (2 Devil): `2.41` Explicit/Step (`6.31`/Cycle), `1.66` Door-Count/Cycle, `2.64` Wall-Audio/Cycle, `88.0%` Killer Seen (Kill-Step), `96.4%` Kill Success, `14.37 / 24` Safe Alibi/Step.
  - 10 players (2 Devil): `3.20` Explicit/Step (`8.73`/Cycle), `2.08` Door-Count/Cycle, `3.12` Wall-Audio/Cycle, `88.8%` Killer Seen (Kill-Step), `94.6%` Kill Success, `12.83 / 24` Safe Alibi/Step.

## 4. Active Engineering Invariants
- `src/engine/` imports zero Discord, canvas, filesystem, or environment dependencies.
- All WebP folios, Event Cards, and avatars are pre-rendered/pre-fetched into RAM outside Discord button/menu handlers.
- Visual rendering strictly enforces `.agents/rules/visual-style.md`.
- Living documentation records verified current state and completed changes only.
