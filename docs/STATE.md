# Lockstep — Current System State (v2)

## 1. Repository & Tooling Baseline
- **Git Branch:** `main` (single unified branch supporting both Hybrid PWA and exclusive Discord Bot modes; `.agents/`, `dist/`, `web/dist/`, `web/node_modules/`, `tmp-renders/`, `data/`, `node_modules/`, `.env*` ignored via `.gitignore`).
- **Runtime & Stack:** Node.js (`v24.15.0`), TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `NodeNext` ESM), `discord.js` v14, `@discordjs/voice` (`libsodium-wrappers`, `opusscript`, `@snazzah/davey`, `ffmpeg-static`), `@napi-rs/canvas`, `ws`, `vitest`, `dotenv`, `tsx`, and Vite + TypeScript in `web/`.
- **NPM Scripts:** `dev`, `dev:bot`, `start`, `start:bot`, `start:pwa`, `build` (`tsc && npm run web:build`), `build:bot` (`tsc`), `typecheck`, `web:dev`, `web:build`, `web:typecheck`, `test`, `test:watch`, `test:render`, `test:balance`.
- **Root Guides:** [`CONTRIBUTING.md`](../CONTRIBUTING.md) (human + AI Agent Harness guide) and [`AGENTS.md`](../AGENTS.md) (concise Agent Harness contract).
- **Floorplan Assets (`assets/maps/`):** Uniform `1050×496` textless Manosaba parchment floorplans (`b1f.png`, `1f.png`, `2f.png`).

## 2. Implemented Modules (v2)
- **`src/config/`**
  - `map.json` & `mapLoader.ts`: 3-floor + exterior Manosaba graph (32 nodes, 24 selectable rooms with exact wall-measured `roomBounds`/`roomPolygon`, hub **`f1_courtroom` / Ruang Sidang**, selectable **`f1_ws_corridor` / Jalan Belakang (1F)**, direct exterior porch junction **`ext_south_gate`**, indoor-only `wallAdjacentRoomIds`, default gimmick validation in `loadDefaultMap()`).
  - `gimmicks.ts`: 8 location-based Room Gimmicks (`f1_courtroom`, `f2_library`, `f1_infirmary`, `b1f_incinerator`, `f2_atelier`, `f2_recreation`, `ext_warehouse`, `ext_sunroom`), each with concise `dropdownHint` copy rendered directly inside the 3 floor roaming dropdowns (`ROAMING_DEST_1F`, `ROAMING_DEST_2F`, `ROAMING_DEST_B1F`).
  - `themes.ts`: Casual Indonesian UI copy for `civilian` / `devil` (`lockstep_manor`, `ashen_ward`), including button labels for `Pengaturan Sesi`, `Dev Test`, `Next Phase`, `Panduan Gimmick`, and `Tutorial`.
  - `defaults.ts`: v2 defaults (`roamingStepsPerCycle: 3`, `roamingStepDurationSeconds: 25`, `roamingStepPauseSeconds: 4`, `returnPrepPauseSeconds: 10`, `briefingDurationSeconds: 300`, `dayReportDurationSeconds: 10`, `discussionVoteDurationSeconds: 180`, `voteResultDurationSeconds: 10`, `selectiveTaskRatio: 0.5`, `highRiskTaskCount: 2`, `spectatorMapMode: 'dead_only'`, `voiceSfxEnabled: true`, `stepAdvisorEnabled: true`, `webCompanionEnabled: true`).
- **`src/engine/` (100% Pure & Deterministic)**
  - `types.ts`, `rng.ts`, `graph.ts`, `tasks.ts`, `gimmickResolver.ts`, `intel.ts`, `simulation.ts`, `gameState.ts`, `botAi.ts`, `stepAdvisor.ts`, `balanceSim.ts`:
    - Multi-Step Roaming with FNaF-style step movement, BFS trails, and 3-wave Step-1 courtroom departure stagger.
    - 3-tier clue engine (`implicit_presence` `?` indoor-only, `implicit_count` `×N` door-sight, `explicit` PFP+Name direct pass/final room).
    - Tick-0 same-room Devil kill (runs BEFORE BFS movement in both roaming and `n + 1` pre-return forced-return steps) with shared 1 kill/cycle quota, Step-1 hub & Klinik protections, victim movement cancellation (`killedNotices`), explicit murder witnesses (auto-alarm `corpseDiscoveries`), implicit adjacent wall/door screams (`murderScreams`), immediate forensic escape trail, and 1-step pure-movement Stalk (`stalkTargetId`, active from Step 1, resets every step, no auto-kill).
    - Persistent corpses (Opsi A2 missing-floor notice; emergency Forced Return triggers **only** for fresh victims killed during the current cycle `killedCycle === cycle`, while older-cycle corpses discovered later still mark `discovered = true` and carry into `cycleDiscoveredCorpses` for `DAY_REPORT`), post-meeting TKP revisit (Good forensic vs. Devil wipe/framing), Enabler High-Risk Tasks & abandoned-task framing anomalies, anonymous voting + `VOTE_RESULT` pause, and Host Lobby (preferring human active players over `isBotAi`) + AFK vote transfer.
    - Heuristic Bot AI (`botAi.ts`, including `generateBotPreReturnKillIntents`) with deterministic `SeededRng` decisions for Good task prioritization, Devil Tick-0 kill / 1-step Stalk / tamper behaviors, and meeting votes (Devil bots never vote fellow Devils), plus `roleOverrides` support in `startGame` and `canViewSpectatorMap()` access guard.
    - Zero-Leak Tactical Step Advisor (`stepAdvisor.ts`): pure `getStepRecommendationsForPlayer()` computing up to 3 distinct, reasoned options (Objektif / Intel / Aman for Good; Eksekusi-Buru / Sabotase / Alibi for Devil) strictly from public state + requesting player's legal intel (never reads `stepIntents` or hidden private state), using per-player FNV-1a tie-breaking for natural anti-clumping.
- **`src/renderer/` (`@napi-rs/canvas` — Diegetic Gothic Investigation Style)**
  - `avatarCache.ts`, `baseMap.ts`, `mapRenderer.ts`, `eventCards.ts`, `cache.ts`, `testRender.ts`:
    - `1280×1024` 3-floor composite WebP folios (`1F` top, `2F` bottom-left, `B1F` bottom-right) using strict 5-layer z-order (floorplans → crisp antique-ink full-room washes including `Solo Lalu` dashed crimson → collinear-simplified continuous routes with distinct `Mulai` rings, crimson teardrop `Akhir`/`Diam` pins & dashed stair connectors → verified `drawRoomLabels()` → atomic room-clamped PFP+name units, overlapping implicit silhouettes without `×N`/`?`, deduplicated Devil witness alerts, and Step-0 `R. Sidang` alive-player roster via `preRenderInitialCycleMaps`), plus a bottom Diegetic Legend bar.
    - `baseMap.ts` memoizes in-flight floor PNG promises and `cache.ts` renders step/initial folios sequentially to prevent Windows native `@napi-rs/canvas` threadpool crashes under concurrent WebP encodes.
    - Omniscient Spectator / Arwah Folio (`renderSpectatorOmniscientMap`, pre-rendered into `RoundRenderCache.spectatorBuffer`): displays all alive players' end-of-step PFPs tinted by faction (crimson Devil vs. verdigris Tahanan), Devil-only routes, all corpses (discovered & hidden), High-Risk Task rooms, and Blackout sectors.
    - `760×340` parchment WebP Event Cards (`Briefing`, `Corpse/Missing`, `Vote Verdict`, `Game Over`, plus general-purpose per-player `renderPersonalEventCard` cached sequentially in `RoundRenderCache.playerCardBuffers` for tasks, gimmicks, TKP revisits, witnesses, screams, kills, and corpse findings) with word-wrapping and font-independent vector wax-seal emblems.
- **`src/discord/` & `src/index.ts`**
  - `permissions.ts`, `guildStore.ts`, `setupCommand.ts`, `threadManager.ts`, `voiceManager.ts`, `soundManager.ts`, `personalMapPayload.ts`, `tutorialManager.ts`, `dashboardManager.ts`, `interactions.ts`, `gameController.ts`, `bot.ts`, `src/index.ts`:
    - Single-channel Dashboard (`#papan-kontrol`) with compact inline player lists, 3 floor-grouped public roaming dropdowns (`ROAMING_DEST_1F` 17 rooms, `ROAMING_DEST_2F` 4 rooms, `ROAMING_DEST_B1F` 3 rooms) + 1-click **`🧍 Diam`** (`ROAMING_STAY_BTN`) button (all `deferReply` ephemeral, max 4 rows normal / 5 rows Dev Test) featuring floor/TKP/Blackout/gimmick hints (`<= 100` chars), inline step controls (`STEP_*`) directly on the confirmation ephemeral, auto-pushed personal maps (plus Step-0 initial maps in Briefing/L1, contextual Embed #2 `lockstep-event-card.webp` Personal Event Card when a notable step event occurs, optional `💡 Saran Langkah` tactical block from `stepAdvisor.ts`, and direct under-map **`🗡️ Bunuh`** button/dropdown for eligible Devils), zero-stack ephemeral tracking (`stepEphemerals` & `panelEphemerals` calling `deleteReply()` on stale replies), uniform `returnPrepPauseSeconds` (`10s`) pre-return pause before Forced Return, **`🗺️ Buka Peta`** button, dedicated **`🩸 Aksi Devil`** button (rejects non-Devils ephemerally without leaking identity; houses `Bunuh`, `Buntuti`, `Abaikan Mayat`, Blackout target, Radar, solo-room scent, live teammate plans + `<#evilThreadId>` link), Host-gated `⚙️ Pengaturan Sesi` 5-row dropdown panel, Host-gated `🔊 SFX VC: ON/OFF` & `💡 Saran: ON/OFF` Lobby toggles (`VoiceSoundManager`, 10 cues including `footstep`), ephemeral `Peta Pengamat` view, `🧪 Dev Test` mode (`/lockstep dev-test [players] [role] [pacing]`) with live switchable `Manual`/`Auto` pacing, `📖 Panduan Gimmick` guide, interactive ephemeral **`🎓 Tutorial`** (`tutorialManager.ts`, accessible via Lobby Row 2 button or `/lockstep tutorial` for any guild member without requiring an active session, featuring 4-step Tahanan & Devil tracks with sequentially pre-rendered RAM-cached WebP fixtures, in-place `attachments: []` updates, and per-session nonce reset on reopen), `ClientReady` startup VC auto-unmute sweep, in-game DC tracking (`🔌`), and multi-Devil `Ruang Gelap` thread (`>= 2` Devils total).

- **`src/web/` & `web/` (Hybrid Web Companion — Vercel + Cloudflare Tunnel)**
  - `src/web/protocol.ts`, `src/web/tokenStore.ts`, `src/web/timelineProjector.ts`, `src/web/webServer.ts`: Same-process HTTP + WebSocket server (`WEB_ENABLED` default `true`, `--bot-only`/`--pwa` CLI flags, `WEB_PORT` default `3000`, `WEB_PUBLIC_URL` backend tunnel URL, `WEB_FRONTEND_URL` Vercel URL, `ALLOWED_ORIGINS` CORS + `OPTIONS` preflight, `getPort()`, runtime `/lockstep web-url <url> [frontend_url]`), ephemeral `node:crypto` token authentication with guild reset/game-over/toggle-OFF revocation, 25s Cloudflare Tunnel WS heartbeat, strict zero-leak per-player snapshot (including `stepRecommendations` from `stepAdvisor.ts` when `stepAdvisorEnabled` is active) & continuous corridor-waypoint playback projection, and per-step Last-Seen Trail markers.
  - Discord hybrid hooks (`src/discord/dashboardManager.ts`, `src/discord/interactions.ts`, `src/discord/gameController.ts`, `src/discord/setupCommand.ts`, `src/discord/guildStore.ts`, `src/discord/bot.ts`, `src/index.ts`): Host-gated per-match **`🌐 Mode PWA: ON/OFF`** toggle (`CUSTOM_IDS.TOGGLE_WEB_COMPANION`, default ON) on Lobby Row 3 + **`🌐 Buka Papan Web`** button across active phases when enabled, minting ephemeral personal links (`${frontendUrl}/?t=<token>&api=<encodedApiUrl>` when Vercel frontend differs from backend tunnel, or `${frontendUrl}/?t=<token>` same-origin).
  - `web/` Vite + TypeScript PWA (`vercel.json`, `index.html`, `public/{manifest.json,icon.svg,sw.js}`, `src/vite-env.d.ts`, `src/styles/theme.css`, `src/types/protocol.ts`, `src/adapters/{sessionAdapter,wsSessionAdapter,mockSessionAdapter}.ts`, `src/audio/sfx.ts`, `src/board/{graph,gestures,mapRenderer}.ts`, `src/main.ts`): Diegetic Gothic ink-on-parchment `100dvh` board with Vercel CDN floorplan asset bundling (`web/dist/assets/maps/*.png`), `?api=` / `VITE_API_URL` cross-origin WS/API resolution, clickable `roomPolygon`/`roomBounds`, dashed BFS preview, 60fps `requestAnimationFrame` simultaneous playback with stair floor auto-switch, persistent per-step Last-Seen Trail overlay (`↗ Jejak L<n>`), contextual Room Gimmick target selectors (`Kotak Suara` player & Devil `Saklar Blackout` room), Devil Stalk dropdown + Pre-Return Kill buttons (`ROAMING_PAUSE`), clickable `💡 Saran Langkah Taktis` cards, `DAY_REPORT`/`VOTE_RESULT`/`GAME_OVER` parchment recap modal & summary cards, 3-tab Dossier (`Log`, `Tersangka`, `Info`) with personal suspect notes, pinch-zoom/pan + portrait focus, synthesized Web Audio SFX, production Service Worker (`sw.js`), and standalone `?mock=1` dev preview.

## 3. Verified Checks & Test Suites
- **TypeScript Check (`npm run typecheck` & `npm run web:typecheck`):** Passing (0 errors).
- **Build (`npm run build`):** Passing (`tsc` → `dist/` and Vite production bundle → `web/dist/`: `index.html` `9.12 kB`, CSS `18.64 kB`, JS `71.93 kB`, `icon.svg`, `manifest.json`, `sw.js`, plus bundled `assets/maps/{1f,2f,b1f}.png`).
- **Unit & Integration Tests (`npm test` — Vitest):** 16 test files, **68/68 passing**:
  - `tests/engine/botAi.test.ts` (4 tests)
  - `tests/engine/graph.test.ts` (4 tests)
  - `tests/engine/simulation.test.ts` (6 tests)
  - `tests/engine/gameState.test.ts` (5 tests)
  - `tests/engine/stepAdvisor.test.ts` (4 tests)
  - `tests/renderer/mapRenderer.test.ts` (1 test)
  - `tests/discord/permissions.test.ts` (2 tests)
  - `tests/discord/voiceManager.test.ts` (2 tests)
  - `tests/discord/soundManager.test.ts` (2 tests)
  - `tests/discord/tutorialManager.test.ts` (4 tests)
  - `tests/discord/gameController.test.ts` (6 tests)
  - `tests/discord/interactions.test.ts` (14 tests)
  - `tests/web/tokenStore.test.ts` (4 tests)
  - `tests/web/timelineProjector.test.ts` (4 tests)
  - `tests/web/webDiscordIntegration.test.ts` (3 tests)
  - `tests/web/webServer.test.ts` (3 tests)
- **Visual Render Harness (`npm run test:render`):** Passing and visually inspected via `read_file` across standard outputs + 9 multi-scenario stress renders (Diegetic Gothic quality, tight PFP+name coupling, overlapping implicit silhouettes, teardrop `Akhir`/`Diam` pins, Step-0 `R. Sidang` roster, clean exterior & corridor paths, well under `450 KB` map / `100 KB` card budgets):
  - `public.webp`: `77.8 KB`
  - `good_player.webp`: `83.1 KB`
  - `devil_cheatsheet.webp`: `87.0 KB`
  - `spectator_godview.webp`: `90.1 KB`
  - `event_briefing.webp`: `20.7 KB`
  - `event_corpse.webp`: `19.8 KB`
  - `event_verdict.webp`: `18.1 KB`
  - `event_personal.webp`: `19.2 KB`
- **Monte Carlo Balance Telemetry (`npm run test:balance`, 500 cycles × 3+1 steps/cohort):**
  - 6 players (1 Devil): `1.47` Explicit/Step (`4.00`/Cycle), `0.74` Door-Count/Cycle, `2.09` Wall-Audio/Cycle, `71.2%` Killer Seen (Kill-Step), `88.8%` Kill Success, `16.40 / 24` Safe Alibi/Step.
  - 8 players (2 Devil): `2.24` Explicit/Step (`6.08`/Cycle), `0.93` Door-Count/Cycle, `2.47` Wall-Audio/Cycle, `79.5%` Killer Seen (Kill-Step), `97.6%` Kill Success, `15.01 / 24` Safe Alibi/Step.
  - 10 players (2 Devil): `2.96` Explicit/Step (`8.25`/Cycle), `1.26` Door-Count/Cycle, `2.81` Wall-Audio/Cycle, `87.4%` Killer Seen (Kill-Step), `98.2%` Kill Success, `13.69 / 24` Safe Alibi/Step.

## 4. Active Engineering Invariants
- `src/engine/` imports zero Discord, canvas, WebSocket/HTTP, filesystem, or environment dependencies.
- Web Companion payloads never broadcast raw `GameState` or hidden player coordinates; every snapshot and playback timeline passes through `src/web/timelineProjector.ts`.
- All WebP folios, Event Cards, and avatars are pre-rendered/pre-fetched into RAM outside Discord button/menu handlers.
- Visual rendering strictly enforces `.agents/rules/visual-style.md`.
- Living documentation records verified current state and completed changes only.
