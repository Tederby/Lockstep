# Lockstep — Current System State (v2)

## 1. Repository & Tooling Baseline
- **Git Branch:** `main` (`.agents/`, `dist/`, `tmp-renders/`, `data/`, `node_modules/`, `.env*` ignored via `.gitignore`; `HANDOFF.md` and 6 raw root `.jpg` source images removed).
- **Runtime & Stack:** Node.js (`v24.15.0`), TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `NodeNext` ESM), `discord.js` v14, `@discordjs/voice` (`libsodium-wrappers`, `opusscript`, `@snazzah/davey`, `ffmpeg-static`), `@napi-rs/canvas`, `vitest`, `dotenv`, `tsx`.
- **NPM Scripts:** `dev`, `start`, `build`, `typecheck`, `test`, `test:watch`, `test:render`, `test:balance`.
- **Floorplan Assets (`assets/maps/`):** Uniform `1050×496` textless Manosaba parchment floorplans (`b1f.png`, `1f.png`, `2f.png`).

## 2. Implemented Modules (v2)
- **`src/config/`**
  - `map.json` & `mapLoader.ts`: 3-floor + exterior Manosaba graph (32 nodes, 24 selectable rooms with exact wall-measured `roomBounds`/`roomPolygon`, hub **`f1_courtroom` / Ruang Sidang**, indoor-only `wallAdjacentRoomIds`, default gimmick validation in `loadDefaultMap()`).
  - `gimmicks.ts`: 8 location-based Room Gimmicks (`f1_courtroom`, `f2_library`, `f1_infirmary`, `b1f_incinerator`, `f2_atelier`, `f2_recreation`, `ext_warehouse`, `ext_sunroom`).
  - `themes.ts`: Casual Indonesian UI copy for `civilian` / `devil` (`lockstep_manor`, `ashen_ward`), including button labels for `Pengaturan Sesi`, `Dev Test`, `Next Phase`, and `Panduan Gimmick`.
  - `defaults.ts`: v2 defaults (`roamingStepsPerCycle: 3`, `roamingStepDurationSeconds: 25`, `roamingStepPauseSeconds: 4`, `briefingDurationSeconds: 300`, `dayReportDurationSeconds: 10`, `discussionVoteDurationSeconds: 180`, `voteResultDurationSeconds: 10`, `selectiveTaskRatio: 0.5`, `highRiskTaskCount: 2`, `spectatorMapMode: 'dead_only'`, `voiceSfxEnabled: true`).
- **`src/engine/` (100% Pure & Deterministic)**
  - `types.ts`, `rng.ts`, `graph.ts`, `tasks.ts`, `gimmickResolver.ts`, `intel.ts`, `simulation.ts`, `gameState.ts`, `botAi.ts`, `balanceSim.ts`:
    - Multi-Step Roaming with FNaF-style step movement, BFS trails, and 3-wave Step-1 courtroom departure stagger.
    - 3-tier clue engine (`implicit_presence` `?` indoor-only, `implicit_count` `×N` door-sight, `explicit` PFP+Name direct pass/final room).
    - Dual-Mode Devil (`ambush` & Step 2+ `stalk`) with shared 1 kill/cycle quota, Devil teammate non-blocking pincer kills, closest-BFS rotating consensus, persistent corpses (Opsi A2 missing-floor notice), post-meeting TKP revisit (Good forensic vs. Devil wipe/framing), Enabler High-Risk Tasks & abandoned-task framing anomalies, anonymous voting + `VOTE_RESULT` pause, and Host Lobby (preferring human active players over `isBotAi`) + AFK vote transfer.
    - Heuristic Bot AI (`botAi.ts`) with deterministic `SeededRng` decisions for Good task prioritization, Devil Step-1 ambush / Step-2+ stalk / tamper behaviors, and meeting votes (Devil bots never vote fellow Devils), plus `roleOverrides` support in `startGame` and `canViewSpectatorMap()` access guard.
- **`src/renderer/` (`@napi-rs/canvas` — Diegetic Gothic Investigation Style)**
  - `avatarCache.ts`, `baseMap.ts`, `mapRenderer.ts`, `eventCards.ts`, `cache.ts`, `testRender.ts`:
    - `1280×1024` 3-floor composite WebP folios (`1F` top, `2F` bottom-left, `B1F` bottom-right) using strict 5-layer z-order (floorplans → full-room ink washes → routes & non-crossing dashed stair connectors → `drawRoomLabels()` → PFP/names & `?`/`×N` icons) with `LabelPlacer.placeCircleAvoidingBoxes()` preventing PFP-vs-room-label collisions, zero tick stamps, and a bottom Diegetic Legend bar.
    - Omniscient Spectator / Arwah Folio (`renderSpectatorOmniscientMap`, pre-rendered into `RoundRenderCache.spectatorBuffer`): displays all alive players' end-of-step PFPs tinted by faction (crimson Devil vs. verdigris Tahanan), Devil-only routes, all corpses (discovered & hidden), High-Risk Task rooms, and Blackout sectors.
    - `760×340` parchment WebP Event Cards (`Briefing`, `Corpse/Missing`, `Vote Verdict`, `Game Over`) with font-independent vector wax-seal emblems.
- **`src/discord/` & `src/index.ts`**
  - `permissions.ts`, `guildStore.ts`, `setupCommand.ts`, `threadManager.ts`, `voiceManager.ts`, `soundManager.ts`, `personalMapPayload.ts`, `dashboardManager.ts`, `interactions.ts`, `gameController.ts`, `bot.ts`, `src/index.ts`:
    - Single-channel Dashboard (`#papan-kontrol`) with compact inline player lists, public 25-option destination dropdown (`deferReply` ephemeral), auto-pushed personal maps into each player's dropdown ephemeral upon `ROAMING_PAUSE`, zero-stack ephemeral tracking (`stepEphemerals` & `panelEphemerals` calling `deleteReply()` on stale replies), `ROAMING_PAUSE` dropdown cleanup, **`🗺️ Jejak`** button, Host-gated `⚙️ Pengaturan Sesi` 5-row dropdown panel (including combined Theme & `Peta Pengamat` selector: `Mati`, `Arwah Saja`, `Arwah & Penonton`), Host-gated `🔊 SFX VC: ON/OFF` toggle backed by non-blocking `VoiceSoundManager` (10 cues including `footstep`, joins VC silently with `selfDeaf: true`, procedural 48 kHz gothic PCM fallback + custom `assets/sfx/<cue>.{ogg,mp3,wav}` override), ephemeral `Peta Pengamat` view with concise step summary via shared `personalMapPayload.ts`, `🧪 Dev Test` mode (`/lockstep dev-test [players] [role] [pacing]` or Lobby button) with heuristic Bot AI seat fill, live switchable **`Manual` / `Auto`** pacing on a dedicated Dev Test Dashboard row, `📖 Panduan Gimmick` ephemeral guide, `⚡ Aksi Khusus` panel (synced chosen destination, Devil stalk missing-target warning, live teammate plans + `<#evilThreadId>` link), Host/Admin gating, `ClientReady` startup VC auto-unmute sweep, in-game DC tracking (`🔌`), and multi-Devil `Ruang Gelap` thread (`>= 2` Devils total; only human Devil IDs passed to `members.add()` and `isBotAi` skipped on graveyard `members.add()` and avatar prefetch).

## 3. Verified Checks & Test Suites
- **TypeScript Check (`npm run typecheck`):** Passing (`tsc --noEmit`, 0 errors).
- **Build (`npm run build`):** Passing (`tsc` compiles cleanly to `dist/`).
- **Unit & Integration Tests (`npm test` — Vitest):** 10 test files, **39/39 passing**:
  - `tests/engine/botAi.test.ts` (4 tests)
  - `tests/engine/graph.test.ts` (4 tests)
  - `tests/engine/simulation.test.ts` (5 tests)
  - `tests/engine/gameState.test.ts` (4 tests)
  - `tests/renderer/mapRenderer.test.ts` (1 test)
  - `tests/discord/permissions.test.ts` (2 tests)
  - `tests/discord/voiceManager.test.ts` (2 tests)
  - `tests/discord/soundManager.test.ts` (2 tests)
  - `tests/discord/gameController.test.ts` (5 tests)
  - `tests/discord/interactions.test.ts` (10 tests)
- **Visual Render Harness (`npm run test:render`):** Passing and visually inspected via `read_file` (Diegetic Gothic quality, zero PFP/room-label overlap including `Fajar` vs `R. Tanah`, zero tofu boxes on wax-seal emblems, well under `450 KB` map / `100 KB` card budgets):
  - `public.webp`: `78.8 KB`
  - `good_player.webp`: `81.5 KB`
  - `devil_cheatsheet.webp`: `85.1 KB`
  - `spectator_godview.webp`: `87.2 KB`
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
