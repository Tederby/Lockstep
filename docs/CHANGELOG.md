# Lockstep — Changelog

## 2026-12-23 — PWA Playtest Revamp: Smooth Routes, Discord PFPs, Full Spectator, 2-Way Graveyard Chat, Meeting Multi-Step Snapshots & Stop Handler
- **Route Parity, Discord PFPs, Spectator & Meeting Snapshots (`src/web/protocol.ts`, `src/web/timelineProjector.ts`, `web/src/board/graph.ts`, `web/src/board/mapRenderer.ts`):**
  - Ported `simplifyCorridorHairpins()` to both backend `timelineProjector.ts` and frontend `graph.ts` / `mapRenderer.ts`, matching Discord folio corridor routing, `Mulai` open ring, crimson teardrop `Akhir` pin, and `⇅ Ke XF` stair transfer pills.
  - Added Discord `avatarUrl` tracking across `GameController` and `timelineProjector.ts` (strictly stripped on `door`/`wall` sightings) rendered via clipped SVG `<image>` tokens with monogram fallback and in the `Tersangka` list.
  - Implemented full omniscient Spectator mode gated by `canViewSpectatorMap()` (`spectatorIntel` with all alive players' faction-tinted PFPs, Devil routes, discovered + hidden corpses, and High-Risk Task radar; zero leaks when `spectatorMapMode === 'off'`).
  - Added Discord-parity room washes (`#blackout-hatch` pattern, Good Task brass/verdigris, Devil Radar/`Solo Lalu`/`Safe Alibi`, TKP/hidden corpse badges) and Devil teammate PFP markers.
  - Added `cycleStepSnapshots` during `DAY_REPORT`/`DISCUSSION_VOTE`/`VOTE_RESULT` with the `#meetingStepBar` (`Semua | L1 | L2 | L3`) above the map that auto-hides upon returning to `ROAMING_STEP`.
- **2-Way Graveyard Chat, `SESSION_STOPPED` & Dual-Stack Tunnel Fix (`src/discord/threadManager.ts`, `src/discord/gameController.ts`, `src/discord/bot.ts`, `src/discord/interactions.ts`, `src/web/webServer.ts`):**
  - Added dead/spectator-only 2-way chat relaying between PWA tab `👻 Arwah` and Discord thread `Makam — Ruang Arwah` (`allowedMentions: { parse: [] }`, `GuildMessages` + `MessageContent` intents, strict alive-player block).
  - Added `SESSION_STOPPED` event with explicit `reset`/`stopped`/`web_disabled` reason and full `#stoppedModal` overlay (stopping reconnect loops cleanly).
  - Switched `LockstepWebServer` default listener to dual-stack (when `host` is omitted) to avoid Windows `cloudflared` IPv6 `[::1]` mismatch, added `localhost` warning on `OPEN_WEB_BOARD` when `WEB_FRONTEND_URL` is `https://`, and improved `bootstrap()` connection failure diagnostics.
- **Mobile & Desktop UI/UX Revamp (`web/index.html`, `web/src/styles/theme.css`, `web/src/main.ts`, `web/src/adapters/*`):**
  - Added persistent `#objectiveStrip` with live submission/vote counters, horizontal-scroll quick bars (`#gimmickTargetBar`, `#devilQuickBar`, `#quickVoteBar`), 4-tab Dossier (`Log | Tersangka | 👻 Arwah | Info`), `380px` desktop Dossier with hover room previews, lightweight transform/opacity toast (`#feedbackToast`), and compact `<= 860px` / `<= 520px` mobile spacing.
- **Verification & Tests (`tests/web/timelineProjector.test.ts`, `tests/web/webServer.test.ts`, `CONTRIBUTING.md`):**
  - Added tests for explicit-only `avatarUrl` + `spectatorMapMode` enforcement, `cycleStepSnapshots`, `SESSION_STOPPED`, and strict dead/spectator-only 2-way graveyard chat relay.
  - `npm run typecheck`, `npm run build` (`dist/` + `web/dist/`), and `npm test` (**16 suites, 71/71 passing**) verified cleanly.

## 2026-12-23 — Web Companion Gameplay Parity, PWA Service Worker, E2E Server Tests & Contribution Docs
- **Backend Step Advisor Projection & Server Helper (`src/web/protocol.ts`, `src/web/timelineProjector.ts`, `src/web/webServer.ts`):**
  - Added `WebStepRecommendation` DTO and projected zero-leak tactical recommendations via `getStepRecommendationsForPlayer()` on `WebPrivateSelf.stepRecommendations` when `stepAdvisorEnabled` is enabled during `BRIEFING_MEETING`, `ROAMING_STEP`, and Pre-Return `ROAMING_PAUSE`.
  - Added `LockstepWebServer.getPort()` for ephemeral-port testing.
- **Web Companion Frontend Parity & PWA Assets (`web/`):**
  - Added contextual Room Gimmick target selectors (`Kotak Suara` player target for Good at `f1_courtroom`, `Saklar Blackout` room target for Devil at `ext_warehouse`/`ext_sunroom`), full alive-player Devil Stalk dropdown, and immediate Devil Pre-Return Kill buttons during `ROAMING_PAUSE`.
  - Added clickable `💡 Saran Langkah Taktis` recommendation cards inside Dossier `Info` tab, plus parchment phase recap cards and auto-opening dismissible modal for `DAY_REPORT`, `VOTE_RESULT`, and `GAME_OVER` full role reveals.
  - Added vector crimson wax-seal icon (`web/public/icon.svg`), manifest `icons` entry (`web/public/manifest.json`), and production Service Worker (`web/public/sw.js`) caching static/map assets while keeping `/api/*` and `/ws` strictly network-only.
- **Contribution Guides & README (`CONTRIBUTING.md`, `AGENTS.md`, `README.md`):**
  - Added `CONTRIBUTING.md` covering human contributor & AI Agent Harness workflows, hard invariants, single-branch `main` modes, Vercel + Cloudflare Tunnel deployment, verification matrix, and Windows PowerShell 5.1 pitfalls.
  - Added root `AGENTS.md` concise AI Agent Harness contract and updated `README.md` to match current v2 Hybrid PWA + Discord Bot state.
- **Verification & Tests (`tests/web/timelineProjector.test.ts`, `tests/web/webServer.test.ts`):**
  - Added end-to-end `LockstepWebServer` HTTP/CORS/WS tests (`/api/health`, CORS `OPTIONS`/`GET /api/map`, `/assets/maps/1f.png`, WS `401`, live `SESSION_SNAPSHOT` + `SUBMIT_STEP_INTENT` → `STEP_PLAYBACK_TIMELINE` + `STEP_FINALIZED`, and Lobby PWA toggle OFF `4002`/`403` enforcement).
  - `npm run typecheck`, `npm run build` (`dist/` + `web/dist/`), and `npm test` (**16 suites, 68/68 passing**) verified cleanly.

## 2026-12-23 — Unified `main` Branch: Per-Match Lobby PWA Toggle (Default ON) & Vercel + Cloudflare Tunnel Support
- **Unified Single Branch (`main`):**
  - Fast-forward merged `pwa` into `main` and added startup mode switches (`WEB_ENABLED` default `true`, `--bot-only` / `--pwa` CLI flags, plus `dev:bot`, `start:bot`, `start:pwa`, `build:bot` scripts in `package.json`).
- **Per-Match Lobby PWA Toggle (`src/engine/types.ts`, `src/config/defaults.ts`, `src/discord/dashboardManager.ts`, `src/discord/interactions.ts`, `src/discord/gameController.ts`):**
  - Added `webCompanionEnabled: true` default in `GameConfig` and Host-gated **`🌐 Mode PWA: ON/OFF`** button (`CUSTOM_IDS.TOGGLE_WEB_COMPANION`) on Lobby Row 3.
  - Turning PWA OFF for a match immediately revokes active guild tokens, disconnects active guild WS clients, and hides `🌐 Buka Papan Web` across all phases so the match runs purely via Discord `#papan-kontrol`.
- **Vercel Frontend + Cloudflare Tunnel Backend Support (`src/web/webServer.ts`, `src/discord/guildStore.ts`, `src/discord/setupCommand.ts`, `web/`):**
  - Added `WEB_FRONTEND_URL` & `ALLOWED_ORIGINS` (`.env.example`), runtime `/lockstep web-url <url> [frontend_url]`, CORS headers + `OPTIONS` preflight + `403` disabled-match WS guard on `LockstepWebServer`.
  - `🌐 Buka Papan Web` mints ephemeral personal links pointing to the Vercel deployment (`${frontendUrl}/?t=<token>&api=<encodedApiUrl>` when frontend and tunnel differ, or `${frontendUrl}/?t=<token>` same-origin).
  - Updated `WebSocketSessionAdapter` (`?api=` → `VITE_API_URL` → `window.location.origin`), added `web/vercel.json` + `web/src/vite-env.d.ts`, and bundled `assets/maps/*.png` into `web/dist/assets/maps/` on Vite build for Vercel CDN delivery.
- **Verification & Tests (`tests/web/webDiscordIntegration.test.ts`):**
  - Verified Vercel+Tunnel ephemeral link generation, Host-gated Lobby toggle OFF token revocation, and button hiding.
  - `npm run typecheck`, `npm run build`, and `npm test` (**15 suites, 64/64 passing**).

## 2026-12-23 — Hybrid Web Companion Boilerplate (`pwa` Branch: `src/web/` + `web/`)
- **Backend Web Companion Bridge (`src/web/protocol.ts`, `src/web/tokenStore.ts`, `src/web/timelineProjector.ts`, `src/web/webServer.ts`):**
  - Added strongly typed WebSocket protocol (`SESSION_SNAPSHOT`, `PHASE_CHANGED`, `STEP_PLAYBACK_TIMELINE`, `STEP_FINALIZED`, `PONG`, `ERROR`; `SUBMIT_STEP_INTENT`, `CAST_VOTE`, `TOGGLE_BRIEFING_READY`, `PING`).
  - Added in-memory `WebTokenStore` using `node:crypto` random tokens with TTL validation and automatic per-guild revocation on lobby reset / game over.
  - Added pure anti-cheat `projectSessionSnapshot()` and `projectStepForPlayer()` emitting only legally detected continuous corridor-waypoint visibility spans (`explicit`, anonymous `door`, acoustic `wall`), stripping identity fields from non-explicit detections, omitting hidden actors completely, isolating Devil intel to `role === 'devil'`, and computing per-step Last-Seen Trail markers `(x, y, floor, dirX, dirY, nextRoomLabel)`.
  - Added same-port Node `http` + `ws` server (`LockstepWebServer`) serving `web/dist/`, cached `/assets/maps/*`, `/api/map`, `/api/health`, and `WS /ws?t=<token>` with 25s ping/pong heartbeats for zero-CORS Cloudflare Tunnel hosting (`WEB_PORT`, `WEB_PUBLIC_URL`).
- **Discord Hybrid Integration (`src/discord/dashboardManager.ts`, `src/discord/interactions.ts`, `src/discord/gameController.ts`, `src/discord/setupCommand.ts`, `src/discord/guildStore.ts`, `src/index.ts`):**
  - Mounted `🌐 Buka Papan Web` (`CUSTOM_IDS.OPEN_WEB_BOARD`) on `#papan-kontrol` across Lobby & active phases while staying within Discord's 5-row / 5-button limits (including Dev Test), minting ephemeral personal token links.
  - Added Host/Admin `/lockstep web-url <url>` subcommand for runtime Cloudflare Tunnel URL updates persisted in `GuildStore`.
  - Wired `GameController` web event hooks (`onWebEvent`, `submitWebStepIntent`, `submitWebVote`, `toggleWebBriefingReady`) and started/stopped `LockstepWebServer` cleanly alongside the Discord client in `src/index.ts`.
- **Mobile-First Interactive PWA Frontend (`web/`):**
  - Scaffolded Vite + TypeScript frontend (`web/index.html`, `web/public/manifest.json`, `web/src/styles/theme.css`, `web/src/adapters/*`, `web/src/board/*`, `web/src/audio/sfx.ts`, `web/src/main.ts`) in Diegetic Gothic Investigation ink-on-parchment aesthetic (`100dvh` lock, desktop 2-column + mobile slide-up 3-tab Dossier `Log | Tersangka | Info` with personal suspect notes).
  - Implemented `ClientSessionAdapter` (`WebSocketSessionAdapter` + standalone `?mock=1` `MockSessionAdapter`), clickable `roomPolygon`/`roomBounds` tap-to-move BFS preview, 60fps `requestAnimationFrame` simultaneous playback with automatic stair floor-switching, persistent per-step Last-Seen Trail overlay (`↗ Jejak L<n>`), pan/pinch-zoom gestures, and synthesized Web Audio SFX.
  - Added root `package.json` scripts (`web:dev`, `web:build`, `web:typecheck`, updated `build`) and `.env.example` / `.gitignore` entries.
- **Verification & Tests (`tests/web/tokenStore.test.ts`, `tests/web/timelineProjector.test.ts`, `tests/web/webDiscordIntegration.test.ts`):**
  - `npm run typecheck`, `npm run build` (`dist/` + `web/dist/`), and `npm test` (**15 suites, 63/63 passing**) verified cleanly.

## 2026-12-23 — Explicit & Implicit Clue Deduplication, Hub Stagger Guard & Canvas Polish
- **Encounter & Directional Clue Engine Fixes (`src/engine/simulation.ts`, `src/engine/intel.ts`):**
  - Fixed duplicate explicit encounters (`same_node` + `final_room`) when two players met in their shared `endRoomId` before `maxTick` (and suppressed spurious mid-loop `f1_courtroom` arrivals during Forced Return).
  - Enforced strict per-player explicit sighting deduplication (`final_room > same_node > edge_swap`), suppressed redundant implicit `door_sight`/`wall_audio` clues for subjects already seen explicitly in that room, consolidated implicit clues to at most 1 per room (`implicit_count` supersedes `implicit_presence`), excluded Step-1 hub departure-staggered players from `f1_courtroom` doorway/wall clues, and deduplicated Devil `witnessAlerts` per `witnessPlayerId` directly inside `synthesizeStepIntel()`.
- **Copy & Visual Micro-Polish (`src/engine/tasks.ts`, `src/renderer/eventCards.ts`, `src/config/map.json`):**
  - Stripped raw markdown (`**`/`*`/`` ` ``) on `renderPersonalEventCard` canvas text, updated stale `Buru Target` task reward copy to `Buntuti`, and nudged `Klinik` `labelOffset` to `[-38, -20]` away from the `Mulai` marker.
- **Verification & Tests (`tests/engine/simulation.test.ts`):**
  - Added regression test reproducing the live `Klinik -> R. Mandi` duplicate-encounter scenario, implicit overlap suppression, Step-1 hub stagger filtering, and Devil witness deduplication.
  - `npm run typecheck`, `npm run build`, `npm test` (**12 suites, 54/54 passing**), `npm run test:render`, and `npm run test:balance` all passing.

## 2026-12-23 — General-Purpose Personal Event Card (Embed #2) & Fresh-Only Corpse Emergency Return
- **Fresh-Only Corpse Discovery Alarm (`src/engine/types.ts`, `src/engine/simulation.ts`, `src/engine/gameState.ts`, `src/discord/`):**
  - Added `triggersEmergencyMeeting` (`corpse.killedCycle === cycle`) on `CorpseDiscoveryEvent`, `cycleDiscoveredCorpses` on `GameState`, and pure helper `hasFreshCorpseDiscoveryTrigger()`.
  - Discovering an older undiscovered corpse from a previous cycle (`killedCycle < cycle`) now marks `discovered = true`, opens the TKP, notifies the finder, and logs the discovery into `cycleDiscoveredCorpses` for the end-of-cycle `DAY_REPORT` **without** dragging everyone back to `f1_courtroom`. Only fresh current-cycle victims trigger immediate Forced Return.
- **General-Purpose Personal Event Card (`src/renderer/eventCards.ts`, `src/renderer/cache.ts`, `src/discord/personalMapPayload.ts`, `src/renderer/testRender.ts`):**
  - Added word-wrapped `renderPersonalEventCard()` (`760×340` Diegetic parchment WebP with vector wax-seal emblems: `task`, `gimmick`, `tkp`, `scream`, `dagger`, `corpse`) and priority selector `selectPersonalEventCardSpec()`.
  - Pre-rendered per-player cards sequentially into `RoundRenderCache.playerCardBuffers` and attached them as contextual **Embed #2** (`attachment://lockstep-event-card.webp`) right beneath the personal map inside `buildPersonalMapPayload()`.
- **Verification & Tests (`tests/engine/gameState.test.ts`, `tests/renderer/mapRenderer.test.ts`, `tests/discord/interactions.test.ts`):**
  - Verified old-cycle vs fresh-cycle corpse discovery transitions, personal card RAM caching, and 2-embed/2-file payload behavior.
  - `npm run typecheck`, `npm run build`, `npm test` (**12 suites, 53/53 passing**), and `npm run test:render` (`event_personal.webp` **19.2 KB**, visually verified) all passing.

## 2026-12-23 — Map Intuitiveness Overhaul, Outdoor/Corridor Path Fixes & 3-Floor Roaming Dropdowns
- **Map Topology & Label Offsets (`src/config/map.json`):**
  - Removed selectable `ext_front_yard` (`Halaman Depan`), added direct exterior front-porch junction `ext_south_gate` `(557, 476)` so `Lobi Utama ↔ Guesthouse (R. Api/Air/Tanah)` turns directly right and `Lobi Utama ↔ Gudang Luar` turns left-then-up with zero western overshoot, and promoted `f1_ws_corridor` to selectable **`Jalan Belakang (1F)`** (maintaining 24 selectable rooms).
  - Re-verified `labelOffset` / `shortLabel` across all 24 rooms so every room name stays clear of walls and leaves interiors open for player markers.
- **Diegetic Renderer Overhaul (`src/renderer/baseMap.ts`, `src/renderer/mapRenderer.ts`, `src/renderer/cache.ts`, `src/discord/tutorialManager.ts`):**
  - Added atomic `LabelPlacer.placeUnitAvoidingBoxes()` with room-bounds clamping so PFP circles and nicknames never detach across room labels or float outside room walls.
  - Replaced `×N` / `?` implicit text with intuitive overlapping dashed silhouette circles (door sight) and acoustic wave-arc silhouettes (wall audio / blackout), and upgraded route endpoints to crisp `Mulai` rings vs crimson wax teardrop `Akhir` / `Diam` map pins.
  - Added continuous floor polyline simplification (`simplifyCorridorHairpins`) eliminating corridor U-turn detours (e.g., `Gudang → Halaman Dalam`), boosted antique-ink room wash legibility, rendered the Step-0 alive-player roster inside `R. Sidang`, deduplicated Devil witness alerts per `witnessPlayerId`, and separated TKP `×` marks from route pins on Spectator maps.
- **3-Floor Roaming Dropdowns & 1-Click `🧍 Diam` (`src/discord/dashboardManager.ts`, `src/discord/interactions.ts`):**
  - Replaced single 25-option roaming menu with 3 floor-grouped public dropdowns (`ROAMING_DEST_1F`, `ROAMING_DEST_2F`, `ROAMING_DEST_B1F`) plus 1-click **`🧍 Diam`** (`ROAMING_STAY_BTN`) button on Row 4 (4 rows normal / 5 rows Dev Test), all using `deferReply(ephemeral)`.
- **Verification & Tests (`tests/engine/graph.test.ts`, `tests/discord/interactions.test.ts`):**
  - `npm run typecheck`, `npm run build`, `npm test` (**12 suites, 51/51 passing**), `npm run test:render` (`public.webp` 77.7 KB, `good_player.webp` 83.7 KB, `devil_cheatsheet.webp` 87.0 KB, `spectator_godview.webp` 90.0 KB), and 9 visual stress-test scenarios all verified via `read_file`.

## 2026-12-23 — Zero-Leak Multi-Option Tactical Step Advisor
- **Pure Engine Advisor (`src/engine/types.ts`, `src/config/defaults.ts`, `src/engine/stepAdvisor.ts`, `src/engine/index.ts`):**
  - Added `stepAdvisorEnabled` (default `true`) to `GameConfig`.
  - Created pure `getStepRecommendationsForPlayer()` in `src/engine/stepAdvisor.ts` generating up to 3 distinct, reasoned tactical options per player (**Objektif / Intel / Aman** for Tahanan; **Eksekusi-Buru / Sabotase / Alibi** for Devil) strictly from public state + requesting player's legal intel (zero reads of `stepIntents`, other players' hidden tasks, or hidden positions), using deterministic per-player FNV-1a tie-breaking for natural anti-clumping.
- **Discord Personal Map Integration & Lobby Toggle (`src/discord/personalMapPayload.ts`, `src/discord/dashboardManager.ts`, `src/discord/interactions.ts`):**
  - Rendered compact `💡 Saran Langkah` block inside Step-0 initial maps and roaming personal maps (plus Devil Pre-Return advice when applicable) whenever `stepAdvisorEnabled` is enabled.
  - Added Host-gated **`💡 Saran: ON/OFF`** (`CUSTOM_IDS.TOGGLE_STEP_ADVISOR`) toggle on Lobby Row 2 (5/5 buttons) and displayed active status in the Lobby `Pengaturan Sesi` summary.
- **Verification & Tests (`tests/engine/stepAdvisor.test.ts`, `tests/discord/interactions.test.ts`):**
  - Added zero-info-leak invariance proof, multi-player natural diversity tests, Good/Devil tactical accuracy tests (including Pre-Return pause), and Host-gated toggle + `personalMapPayload` integration tests.
  - `npm run typecheck`, `npm run build`, `npm test` (**12 suites, 51/51 passing**), and `npm run test:render` all passing.

## 2026-12-23 — Interactive Ephemeral Tutorial (Tahanan & Devil)
- **Tutorial Manager & Sequential RAM Fixtures (`src/discord/tutorialManager.ts`):**
  - Added `TutorialManager` with in-memory per-user session state (`${guildId}:${userId}`), TTL pruning, and fresh per-session `nonce` generation so reopening or dismissing always resets to Step 0 and rejects clicks from older messages.
  - Implemented two interactive 4-step role tracks (**🛡️ Latihan Tahanan** and **🩸 Latihan Devil**) using real buttons, real `StringSelectMenu` dropdowns with `gimmicks.ts` `dropdownHint` copy, in-place `deferUpdate()` + `editReply({ ..., attachments: [] })` coaching/progression, and 5 sequentially rendered RAM-cached WebP map fixtures (`goodStep0`, `goodStep2`, `goodStep3`, `evilStep0`, `evilStep2`) via `renderGoodPersonalMap`, `renderEvilTacticalMap`, and `renderPublicMap`.
- **Lobby Button, Slash Command & Session-Free Routing (`src/config/themes.ts`, `src/discord/dashboardManager.ts`, `src/discord/gameController.ts`, `src/discord/setupCommand.ts`, `src/discord/interactions.ts`):**
  - Added `tutorial` button copy in both themes and mounted `🎓 Tutorial` (`CUSTOM_IDS.TUTORIAL_START`) on Lobby Row 2.
  - Added `/lockstep tutorial` subcommand exempt from guild-binding and Host/Admin checks so any guild member can launch the tutorial anytime.
  - Routed `CUSTOM_IDS.TUTORIAL_START` and `ls:tut_*` interactions before `if (!session)` guards in `handleButtonInteraction` and `handleSelectMenuInteraction`.
- **Verification & Tests (`tests/discord/tutorialManager.test.ts`, `tests/discord/interactions.test.ts`):**
  - Added full Track A & Track B progression/coaching tests, stale-nonce reset tests, sequential WebP fixture tests (`< 450 KB`), and session-free `/lockstep tutorial` integration tests.
  - `npm run typecheck`, `npm run build`, `npm test` (**11 suites, 46/46 passing**), and `npm run test:render` all passing.

## 2026-12-23 — Devil Rework: Tick-0 Same-Room Kill, 1-Step Pure-Movement Stalk, Pre-Return Window & Native Canvas Stability Fix
- **Pure Engine Rework (`src/engine/types.ts`, `src/config/defaults.ts`, `src/engine/simulation.ts`, `src/engine/intel.ts`, `src/engine/gameState.ts`, `src/engine/botAi.ts`, `src/engine/balanceSim.ts`):**
  - Replaced `ambush`/`stalk` auto-kill modes with **Tick-0 same-room kill (`killTargetId`)** + **1-step pure-movement Stalk (`stalkTargetId`, active from Step 1, resets every step, no auto-kill)**.
  - Added `returnPrepPauseSeconds` (`10s`) uniform pre-return pause before `n + 1` Forced Return so Devils can execute a final same-room kill before heading back to `f1_courtroom`.
  - Added `killedNotices` (victim fails to move and receives death alert), `murderWitnessesByPlayer` (other alive Good players in the kill room see who killed whom and auto-trigger `corpseDiscoveries` alarm), and `murderScreamsByPlayer` (adjacent indoor wall/door rooms hear an implicit scream without auto-alarm).
  - Updated `botAi.ts` (`generateBotPreReturnKillIntents`, updated Devil heuristics) and `balanceSim.ts` (`3+1` loop).
- **Renderer Step-0 Maps, Solo-Room Scent & Native Crash Fix (`src/renderer/baseMap.ts`, `src/renderer/mapRenderer.ts`, `src/renderer/cache.ts`, `src/renderer/testRender.ts`):**
  - Added `preRenderInitialCycleMaps()` (Step-0 Task map for Good / High-Risk Task Radar map for Devil before L1) and subtle crimson-dashed `Solo Lalu` (`previousStepSoloRooms`) highlight on `renderEvilTacticalMap()`.
  - Memoized in-flight floor PNG promises in `baseMap.ts` and converted `cache.ts` batch rendering from `Promise.all` to sequential loops, fixing a Windows Node v24 native `@napi-rs/canvas` crash under concurrent WebP encodes.
- **Discord `🩸 Aksi Devil` & Under-Map `🗡️ Bunuh` (`src/config/themes.ts`, `src/discord/dashboardManager.ts`, `src/discord/personalMapPayload.ts`, `src/discord/gameController.ts`, `src/discord/interactions.ts`):**
  - Replaced `⚡ Aksi Khusus` with dedicated **`🩸 Aksi Devil`** (rejects non-Devils ephemerally without leaking identity), enabled `🗺️ Buka Peta` from `BRIEFING_MEETING`, translated all `AbortedKill` reasons to natural Indonesian, and attached direct **`🗡️ Bunuh [Nama]`** button / `DEVIL_KILL_SELECT` dropdown directly beneath Devil's pushed ephemeral map when sharing a room with killable Good player(s).
- **Verification:** `npm run typecheck`, `npm run build`, `npm test` (**10 suites, 41/41 passing**), `npm run test:render` (`devil_cheatsheet.webp` **89.0 KB**, `spectator_godview.webp` **89.6 KB**, visually verified), and `npm run test:balance` (`6p`: 86.0%, `8p`: 97.0%, `10p`: 97.8% Kill Success).

## 2026-12-23 — Informative Room Dropdown, Inline Ephemeral Step Controls & `🗺️ Buka Peta`
- **Room Dropdown Hints & Button Copy (`src/config/gimmicks.ts`, `src/config/themes.ts`, `src/discord/dashboardManager.ts`, `src/discord/personalMapPayload.ts`):**
  - Added `dropdownHint` to all 8 gimmicks and rendered `[Floor]`, `🔍 TKP`, `⚠️ Blackout`, and gimmick/wing hints directly inside `ROAMING_DEST_SELECT` option descriptions (clamped `<= 100` chars).
  - Renamed the fallback map button from `"Jejak"` to **`🗺️ Buka Peta`** and restored personal map embed title to `🗺️ Peta & Catatan`.
- **Direct Inline Step Controls (`src/discord/interactions.ts`):**
  - Upgraded `ROAMING_DEST_SELECT` confirmation ephemeral (`buildStepConfirmationPayload`) with automatic Task/Gimmick/TKP previews plus inline interactive controls (`STEP_GIMMICK_PLAYER` for Good at `f1_courtroom`; `STEP_DEVIL_NONE`/`AMBUSH`/`STALK`/`STEP_IGNORE_CORPSE`, `STEP_DEVIL_TARGET`, and `STEP_GIMMICK_ROOM` for Devil), syncing directly to `draft` and `stepIntents` via `interaction.update()` so auto-push keeps replacing the same ephemeral.
- **Verification & Tests:** Extended `tests/discord/interactions.test.ts`. `npm run typecheck`, `npm run build`, and `npm test` (**10 suites, 40/40 passing**).

## 2026-12-23 — Auto-Push Zero-Stack Ephemerals, `footstep` SFX, Live Dev Test Pacing & Dashboard Polish
- **Zero-Stack Ephemerals & Auto-Push Step Maps (`src/discord/personalMapPayload.ts`, `src/discord/gameController.ts`, `src/discord/interactions.ts`):**
  - Extracted `buildPersonalMapPayload()` into `personalMapPayload.ts` so `GameController` and `interactions.ts` share the exact pre-rendered personal/spectator map formatter without circular imports.
  - Added per-player `stepEphemerals` & `panelEphemerals` tracking with automatic `deleteReply()` cleanup on stale replies (including `CHECK_ROLE` when invoked in Lobby/as Spectator) and automatic `editReply()` push (with `followUp` fallback if dismissed) when `resolveCurrentStep()` finishes — players only need to pick from the dropdown.
- **`footstep` SFX Cue & `🗺️ Jejak` Button (`src/discord/soundManager.ts`, `src/config/themes.ts`, `assets/sfx/README.md`):**
  - Added 10th cue `footstep` (wired to `ROAMING_PAUSE` right after `preRenderStep`, with procedural fallback and matching `assets/sfx/footstep.mp3`) and renamed `"Hasil & Peta Pribadi"` to **`🗺️ Jejak`**.
- **Live Dev Test Pacing (`Manual` / `Auto`) & Compact Dashboard (`src/discord/gameController.ts`, `src/discord/dashboardManager.ts`, `src/discord/setupCommand.ts`):**
  - Added `pacingMode: 'manual' | 'auto'` (optional `pacing` option on `/lockstep dev-test`) and live Host-gated `DEV_PACING_TOGGLE` (`toggleDevTestPacing()` starts/clears active phase timers immediately mid-match; `auto` mode triggers Bot AI actions automatically once all alive humans submit/vote).
  - Compacted Dashboard player status lists to inline `·` format, clarified `ROAMING_PAUSE` feedback, and separated Dev Test controls into a dedicated ActionRow.
- **Verification & Tests:** Extended `tests/discord/soundManager.test.ts`, `tests/discord/gameController.test.ts`, and `tests/discord/interactions.test.ts`. `npm run typecheck`, `npm run build`, and `npm test` (**10 suites, 39/39 passing**).

## 2026-12-22 — Voice Channel Phase SFX Indicators (`VoiceSoundManager`)
- **Dependencies & Assets (`package.json`, `assets/sfx/README.md`):** Installed `@discordjs/voice`, `libsodium-wrappers`, `opusscript`, `@snazzah/davey`, and `ffmpeg-static` (verified via `generateDependencyReport()`), and added `assets/sfx/README.md` cataloging all 9 custom SFX filenames (`briefing`, `roaming_start`, `roaming_step`, `corpse_found`, `day_report`, `vote_open`, `vote_verdict`, `gameover_good`, `gameover_evil`).
- **Config & Sound Engine (`src/engine/types.ts`, `src/config/defaults.ts`, `src/discord/soundManager.ts`):** Added `voiceSfxEnabled` (default `true`) on `GameConfig`, plus non-blocking `VoiceSoundManager` (joins VC with `selfDeaf: true`, auto-selects custom `.ogg` > `.mp3` > `.wav` files, falls back to built-in deterministic 48 kHz stereo gothic PCM synthesis, graceful error handling and `.unref()` scheduled disconnect).
- **Dashboard & Lifecycle Hooks (`src/discord/dashboardManager.ts`, `src/discord/interactions.ts`, `src/discord/gameController.ts`, `src/discord/bot.ts`):** Added Host-gated **`🔊 SFX VC: ON/OFF`** Lobby toggle and wired fire-and-forget phase cues (`briefing`, `roaming_start`, `roaming_step`, `corpse_found`, `day_report`, `vote_open`, `vote_verdict`, `gameover_good`/`gameover_evil` + scheduled leave).
- **Verification & Tests:** Added `tests/discord/soundManager.test.ts` and extended `tests/discord/gameController.test.ts` and `tests/discord/interactions.test.ts`. `npm run typecheck`, `npm run build`, and `npm test` (**10 suites, 37/37 passing**).

## 2026-12-22 — Omniscient Spectator / Arwah Map ("Peta Pengamat")
- **Engine Config & Access Guard (`src/engine/types.ts`, `src/config/defaults.ts`, `src/engine/gameState.ts`):** Added `SpectatorMapMode` (`'off' | 'dead_only' | 'all'`, default `'dead_only'`) to `GameConfig` and pure `canViewSpectatorMap(state, userId)` helper blocking alive active players in all modes.
- **Omniscient Renderer & RAM Pre-Render (`src/renderer/mapRenderer.ts`, `src/renderer/cache.ts`, `src/renderer/testRender.ts`):** Added `renderSpectatorOmniscientMap()` (`pfp_verdigris` legend swatch, all alive end-of-step PFPs tinted crimson Devil vs. verdigris Tahanan, Devil-only routes to avoid clutter, discovered & hidden corpses, High-Risk Task washes, and Blackout sectors), cached once per step as `RoundRenderCache.spectatorBuffer`.
- **Discord Settings & Ephemeral Summary (`src/discord/dashboardManager.ts`, `src/discord/interactions.ts`):** Replaced Lobby Row 5 select with `CFG_SELECT_THEME_SPECTATOR` (theme + `Peta Pengamat` in 1 click, keeping 5 ActionRows max), displayed active mode in Lobby embed, and upgraded `VIEW_PERSONAL_MAP` for eligible dead/spectators to serve `getSpectatorMap()` with a concise ephemeral step summary (alive Devils, kills/aborted kills, hidden corpses, completed tasks, gimmicks/TKP).
- **Verification & Tests:** Extended `tests/engine/gameState.test.ts`, `tests/renderer/mapRenderer.test.ts`, and `tests/discord/interactions.test.ts`. `npm run typecheck`, `npm run build`, `npm test` (**9 suites, 33/33 passing**), and `npm run test:render` (`spectator_godview.webp` **87.2 KB**) all passed and visually verified.

## 2026-12-22 — Dropdown Lobby Config, Dev Test Mode (Bot AI + Next Phase), PFP Collision Fix & UX Refinements
- **Pure Engine Bot AI & Role Overrides (`src/engine/types.ts`, `src/engine/gameState.ts`, `src/engine/botAi.ts`, `src/engine/index.ts`):**
  - Added optional `isBotAi` flag on `PlayerState`, `roleOverrides` support in `startGame` (capped safely to `maxAllowedEvil`), and human-first `resolveValidHostId` priority.
  - Added deterministic `botAi.ts` (`SeededRng`): `generateBotStepIntents` (Good task prioritization, Devil Step-1 `ambush` / Step-2+ `stalk` or TKP/Insinerator tamper), `generateBotVotes` (suspect voting; Devil bots never vote fellow Devils), and `getBotBriefingReadyIds`.
- **Renderer PFP Collision Fix (`src/renderer/baseMap.ts`, `src/renderer/mapRenderer.ts`):**
  - Added `LabelPlacer.placeCircleAvoidingBoxes()` and applied it to explicit PFPs, implicit silhouettes, teammate PFPs, and witness PFPs (without double-reserving), resolving the `Fajar` vs. `R. Tanah` overlap on `devil_cheatsheet.webp`.
- **Dropdown Lobby Settings, Dev Test Mode & UX (`src/config/themes.ts`, `src/discord/`):**
  - Replaced cycle Lobby config buttons with Host-gated **`⚙️ Pengaturan Sesi`** opening a 5-row ephemeral dropdown panel (`devilCount`, combined `step×dur`, `meetingDuration`, combined `taskRatio×highRisk`, `theme`).
  - Added **`🧪 Dev Test`** mode (`/lockstep dev-test [players] [role]` and Lobby button) filling empty seats with heuristic Bot AI, disabling all automatic `setTimeout` timers, preserving manual control via **`⏭️ Next Phase`**, skipping `isBotAi` in avatar prefetch and thread `members.add()`, and creating `Ruang Gelap` whenever total Devils `>= 2`.
  - Added **`📖 Panduan Gimmick`** ephemeral guide for all 8 room gimmicks, synced chosen destination display inside **`⚡ Aksi Khusus`**, and added missing-target warning when Devil selects `Buru Target` (`stalk`) without choosing a player.
- **Verification & Tests:** Added `tests/engine/botAi.test.ts` and expanded `tests/discord/gameController.test.ts` and `tests/discord/interactions.test.ts`. `npm run typecheck`, `npm run build`, `npm test` (**9 suites, 31/31 passing**), and `npm run test:render` (`public.webp` 78.8 KB, `good_player.webp` 81.5 KB, `devil_cheatsheet.webp` 85.1 KB, event cards 18.1–20.7 KB) all passing and visually verified.

## 2026-12-22 — 5-Layer Folio Z-Order, Full-Room Washes, 2F/B1F Swap, Dashed Stair Links & Legend Bar
- **Room Geometry & Clean Text (`src/engine/types.ts`, `src/config/map.json`, `src/discord/interactions.ts`):** Added wall-measured `roomBounds` and `roomPolygon` (including pentagonal `Sunroom` and L-shaped `R. Rekreasi`) for all 24 selectable rooms (trimmed `ext_front_yard`), and removed tick (`tN`) stamps from ephemeral sighting/witness logs.
- **Renderer Refinement (`src/renderer/baseMap.ts`, `src/renderer/mapRenderer.ts`):**
  - Enforced 5-layer bottom-to-top z-order: floorplans → full-room low-opacity ink washes (Safe Alibi, High-Risk Task, Normal Task, Hub, TKP, hatched Blackout) → routes, pins & stair connectors → `drawRoomLabels()` (`4.2px` feathered halo) → topmost Discord PFPs/names & `?`/`×N` silhouettes.
  - Expanded folio to `1280×1024`, swapped bottom panels to `2F` (left) and `B1F` (right), added non-crossing curved dashed stair connectors (`1F ↔ 2F` left, `1F ↔ B1F` right), stripped all `t0..tN` / `MULAI` / `AKHIR` / `ke <floor>` / prefix text from the map artwork, and added a ruled bottom Diegetic Legend bar tailored per layer.
- **Verification:** `npm run typecheck`, `npm run build`, `npm test` (8 suites, 23/23 passing), and `npm run test:render` (`public.webp` 78.8 KB, `good_player.webp` 82.1 KB, `devil_cheatsheet.webp` 85.7 KB).

## 2026-12-22 — Lockstep v2: Multi-Step Roaming, 3-Tier Clues, Room Gimmicks, Dual-Mode Devil, Event Cards & Cleanup
- **Cleanup & Legacy Removal:** Deleted `HANDOFF.md` and 6 raw root `.jpg` source images (`Basement*.jpg`, `Lantai 1*.jpg`, `Lantai 2*.jpg`); removed legacy `LOCKSTEP_BASE_MAP_PATH` / `1200x800` / `assets/map-base.png` references from `.env.example`, `src/index.ts`, `src/discord/bot.ts`, `src/discord/gameController.ts`, and docs.
- **Config & Room Gimmicks (`src/config/`):** Switched `hubNodeId` to `f1_courtroom` (`Ruang Sidang`), added `gimmicks.ts` (8 interactive Room Gimmicks replacing static `analyst`/`medic` roles), updated `themes.ts` (`civilian` / `devil`) and `defaults.ts` for multi-step roaming timers, and validated default gimmicks inside `loadDefaultMap()`.
- **Pure Simulation Engine v2 (`src/engine/`):**
  - Replaced 1-step night flow with `BRIEFING_MEETING -> ROAMING_STEP <-> ROAMING_PAUSE -> DAY_REPORT -> DISCUSSION_VOTE -> VOTE_RESULT` state machine (`gameState.ts`, `simulation.ts`), including deterministic 3-wave Step-1 courtroom departure stagger.
  - Upgraded clues to 3 tiers: `implicit_presence` (`?` indoor-only wall audio/blackout), `implicit_count` (`×N` doorway glimpse), and `explicit` (PFP+Name direct pass or shared final room).
  - Implemented Dual-Mode Devil (`ambush` & Step 2+ `stalk` with `stalk_step1_cooldown`), shared 1 kill/cycle quota, Devil teammate non-blocking pincer kills, persistent corpses (`Opsi A2` missing-floor report), `ignoreCorpse` toggle, post-meeting TKP revisit (Good forensic clue vs. Devil wipe/framing), Enabler High-Risk Tasks (Devil Radar + trail clue or stalk block + abandoned-task framing anomaly), Host Lobby with AFK majority transfer vote, and anonymous voting with `VOTE_RESULT` pause.
  - Added `src/engine/gimmickResolver.ts` and updated `src/engine/balanceSim.ts` to report `Explicit/Step` and `Killer Seen (Kill-Step) %`.
- **Diegetic Renderer & Event Cards (`src/renderer/`):** Upgraded `mapRenderer.ts` with 3-tier clue markers (`?`, `×N`, PFP+Name) and Devil High-Risk Task Radar rings; created `eventCards.ts` (`760×340` parchment WebP cards with font-independent vector wax-seal emblems fixing missing Unicode tofu box on Windows); extended `cache.ts` and `testRender.ts`.
- **Discord Layer (`src/discord/`):** Built single-channel Dashboard (`#papan-kontrol`) with public 25-option destination dropdown (`deferReply` ephemeral), `ROAMING_PAUSE` dropdown cleanup, `⚡ Aksi Khusus` panel (Devil modes, `ignoreCorpse`, live teammate plans + clickable thread link, Good task & Kotak Suara target), Host/Admin gating on `/lockstep` and Lobby buttons, `Ruang Gelap` Private Thread provisioned only for 2+ Devils, in-game VC disconnect tracking (`🔌`), and `ClientReady` startup VC auto-unmute sweep (`sweepStartupVoiceUnmute`).
- **Verification:** `npm run typecheck`, `npm run build`, `npm test` (8 suites, 23/23 passing), `npm run test:render` (`public.webp` 74.5 KB, `good_player.webp` 75.8 KB, `devil_cheatsheet.webp` 86.3 KB, `event_briefing.webp` 20.7 KB, `event_corpse.webp` 19.8 KB, `event_verdict.webp` 18.1 KB), and `npm run test:balance`.

## 2026-12-22 — Unmistakable Diegetic Start & End Route Indicators
- Added distinct diegetic route endpoint markers in `src/renderer/mapRenderer.ts`: hollow ivory-filled double ink ring labeled `MULAI (t0)` for route origin, solid dried-blood wax-pin bullseye with radial ink wash labeled `AKHIR (tN)` for route destination (plus `DIAM (t0)` when stationary), and bolder tapered quill arrowheads.

## 2026-12-22 — Rename B1F Cell Block to Kamar & Zero-Overlap Label Collision Avoidance
- Renamed `b1f_cell_block` from `Blok Sel` to `Kamar (B1F)` (`shortLabel: "Kamar"`), added per-room `labelOffset`, deterministic 2D bounding-box `LabelPlacer`, two-pass PFP circle pre-reservation, and exact `STAIR_ANCHORS` on the 3-floor folio renderer.

## 2026-12-22 — Authentic 3-Floor Manosaba Map, Explicit/Implicit PFP Clues & Diegetic Folio Renderer
- Cropped 3 textless Manosaba floorplans (`1050×496`) into `assets/maps/{b1f,1f,2f}.png`, migrated graph to 32 nodes / 24 selectable rooms, implemented Explicit/Implicit clues and `1280×968` WebP folio renderer with `AvatarCache`.

## 2026-12-22 — Concurrency Hardening, Discord Test Coverage, Multi-Killer Rotation & Balance Telemetry
- Hardened `deferUpdate()` ordering, coalesced serialized `refreshDashboard()`, added Discord test suites, rotating multi-killer consensus, and `balanceSim.ts`.

## 2026-12-22 — Project README Documentation
- Added root `README.md`.

## 2026-12-22 — Complete MVP Implementation (Engine, Renderer, Discord v14 Bot, Tests)
- Implemented initial Lockstep MVP across `src/config/`, `src/engine/`, `src/renderer/`, `src/discord/`, and `tests/`.

## 2026-12-22 — Phase 0 & Phase 1 Baseline Initialization
- Initialized Git repository, TypeScript ESM scaffold, and baseline living docs.
