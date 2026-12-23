# Lockstep — System Architecture (v2)

## 1. Directory Layout

```text
lockstep/
├── assets/
│   ├── maps/              # Uniform 1050x496 textless Manosaba parchment floorplans (b1f.png, 1f.png, 2f.png)
│   └── sfx/               # Optional custom phase SFX overrides (.ogg/.mp3/.wav) + README catalog
├── docs/                  # Living documentation (ARCHITECTURE, GAME_DESIGN, STATE, CHANGELOG)
├── src/
│   ├── config/            # map.json, mapLoader.ts, gimmicks.ts, themes.ts, defaults.ts
│   ├── engine/            # 100% pure deterministic v2 roaming state machine, gimmick resolver, tasks, intel
│   ├── renderer/          # @napi-rs/canvas 3-floor folio renderer, diegetic event cards, avatar & RAM caches
│   ├── discord/           # Discord.js v14 bot, host controls, single-channel dashboard, threads, VC recovery
│   ├── web/               # Hybrid Web Companion bridge (protocol, tokenStore, anti-cheat timelineProjector, http+ws server)
│   └── index.ts           # Process bootstrap (Discord bot + same-port Web Companion server) & graceful shutdown
├── web/                   # Mobile-first Vite + TypeScript PWA frontend (SVG board, 60fps playback, mock & WS adapters)
├── tests/
│   ├── engine/            # Vitest deterministic engine tests (graph, simulation, gameState)
│   ├── renderer/          # Vitest WebP folio & event card sanity/size tests
│   ├── discord/           # Vitest permissions, voice recovery, lifecycle & interaction safety tests
│   └── web/               # Vitest token auth, anti-cheat timeline projection & Discord web-button tests
├── CONTRIBUTING.md        # Contributor & AI Agent Harness engineering/deployment guide
├── AGENTS.md              # Concise root AI Agent Harness contract
├── README.md              # Project overview & quickstart
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## 2. Module Boundaries & Dependency Invariants

- **`src/config/`**
  - Static topology (`map.json`, hub `f1_courtroom`, 32 nodes / 24 selectable rooms), Room Gimmick registry (`gimmicks.ts`), map & gimmick validator (`mapLoader.ts`), Indonesian theme catalogs (`themes.ts`), and v2 default match settings (`defaults.ts`).
- **`src/engine/` (100% Pure & Deterministic)**
  - Zero imports from `discord.js`, `@napi-rs/canvas`, `fs`, or environment variables. All randomness flows through Mulberry32 `SeededRng` (`src/engine/rng.ts`).
  - Modules: `types.ts`, `rng.ts`, `graph.ts`, `tasks.ts`, `gimmickResolver.ts`, `intel.ts`, `simulation.ts`, `gameState.ts`, `botAi.ts`, `stepAdvisor.ts`, `balanceSim.ts`.
- **`src/renderer/` (`@napi-rs/canvas` — Diegetic Gothic Investigation Style)**
  - `avatarCache.ts`: Pre-fetches Discord player avatars (`64×64`) once at `startMatch()` into RAM (skipping virtual `isBotAi` players) with vintage ink monogram fallback.
  - `baseMap.ts`: Composites `assets/maps/{1f,2f,b1f}.png` into a `1280×1024` aged-parchment folio (`1F` top hero, `2F` bottom-left, `B1F` bottom-right, legend footer strip), memoizes in-flight floor PNG promises, and exports `drawRoomLabels()` + 2D bounding-box `LabelPlacer` (including atomic `placeUnitAvoidingBoxes()` with room-bounds clamping).
  - `mapRenderer.ts`: Enforces 5-layer z-order (floorplans → crisp antique-ink `roomBounds`/`roomPolygon` washes including Devil `Solo Lalu` dashed crimson → collinear-simplified continuous routes with `Mulai` rings, crimson wax teardrop `Akhir`/`Diam` pins & curved dashed stair connectors → room names → atomic room-clamped PFP+name units, overlapping implicit silhouettes without `×N`/`?`, deduplicated Devil witness alerts, and Step-0 `R. Sidang` alive-player roster) with a ruled bottom Diegetic Legend bar.
  - `eventCards.ts`: Renders compact `760×340` Diegetic parchment WebP Event Cards (`renderBriefingCard`, `renderCorpseEventCard`, `renderVoteVerdictCard`, `renderGameOverCard`, plus general-purpose word-wrapped `renderPersonalEventCard` & `selectPersonalEventCardSpec` for contextual Embed #2 step cards) using font-independent vector wax-seal emblems (`drawSealEmblem`).
  - `cache.ts`: `RoundRenderCache` renders sequentially (preventing Windows native `@napi-rs/canvas` threadpool crashes under concurrent WebP encodes) and stores `publicBuffer`, `spectatorBuffer` (single shared omniscient folio per step), `eventCardBuffer`, Step-0 initial Task/Radar maps (`preRenderInitialCycleMaps`), per-player WebP map `Buffer`s, and per-player Personal Event Card `Buffer`s (`playerCardBuffers`) in RAM (`< 450 KB` folios, `< 100 KB` event cards).
- **`src/discord/` & `src/index.ts`**
  - Single-Message Dashboard (`dashboardManager.ts`, including Host-gated per-match `🌐 Mode PWA: ON/OFF` toggle on Lobby Row 3 and conditional `🌐 Buka Papan Web` across Lobby and active phases within Discord's 5-row / 5-button cap), ephemeral/public interaction routing (`interactions.ts`), shared pre-rendered map payload builder (`personalMapPayload.ts`), interactive ephemeral tutorial (`tutorialManager.ts`), v2 phase orchestration, Host/DC management & web event hooks (`gameController.ts`), dynamic `memberRoleId`/`@everyone` overwrites (`permissions.ts`), guild binding & runtime `webPublicUrl`/`webFrontendUrl` persistence (`guildStore.ts`), slash commands (`setupCommand.ts`, including `/lockstep web-url <url> [frontend_url]`), Private Threads (`threadManager.ts`), VC mute sync (`voiceManager.ts`), non-blocking VC phase SFX (`soundManager.ts`), gateway bootstrap (`bot.ts`), and conditional same-process HTTP/WS server startup (`index.ts`, controlled by `WEB_ENABLED` / `--bot-only` / `--pwa`).
- **`src/web/` (Hybrid Web Companion Bridge — Same-Process, Vercel CORS & Zero-Leak)**
  - `protocol.ts`: Strongly typed WebSocket protocol (`SESSION_SNAPSHOT`, `PHASE_CHANGED`, `STEP_PLAYBACK_TIMELINE`, `STEP_FINALIZED`, `CHAT_HISTORY`, `CHAT_MESSAGE`, `SESSION_STOPPED`, `PONG`, `ERROR`; `SUBMIT_STEP_INTENT`, `CAST_VOTE`, `TOGGLE_BRIEFING_READY`, `SEND_CHAT`, `PING`).
  - `tokenStore.ts`: In-memory ephemeral auth store (`WebTokenStore`) issuing cryptographically random URL-safe tokens via `node:crypto`, enforcing TTL expiry, and revoking per-guild tokens on lobby reset, `GAME_OVER`, or Lobby PWA toggle-OFF.
  - `timelineProjector.ts`: Pure anti-cheat projector (`projectSessionSnapshot`, `projectStepForPlayer`, `simplifyCorridorHairpins`) that computes continuous corridor-waypoint playback spans ONLY during legally detected intervals (`explicit`, anonymous `door`, acoustic `wall`), strips identity & `avatarUrl` fields from non-explicit sightings, omits hidden actors completely, computes per-step Last-Seen Trail markers `(x, y, floor, dirX, dirY, nextRoomLabel)`, attaches zero-leak `stepRecommendations` when `stepAdvisorEnabled` is active, exposes `cycleStepSnapshots` during meeting phases, isolates Devil intel (`safeAlibiRoomIds`, deduplicated `witnessAlerts`) to `role === 'devil'`, and gates omniscient `spectatorIntel` strictly behind `canViewSpectatorMap()`.
  - `webServer.ts`: Lightweight Node `http` + `ws` server (`LockstepWebServer`, dual-stack listener when `host` is omitted for Windows `cloudflared`, exposes `getPort()`) serving `web/dist/`, cached `/assets/maps/*`, `/api/map`, `/api/health`, and `WS /ws?t=<token>` with CORS allowlist (`ALLOWED_ORIGINS` / `WEB_FRONTEND_URL` / `*.vercel.app` / `localhost`), `OPTIONS` preflight, per-guild `webCompanionEnabled` guard (`403`), dead/spectator-only 2-way `graveyard` chat relay, `SESSION_STOPPED` shutdown framing, and 25s ping/pong heartbeats.
- **`web/` (Mobile-First Vite + TypeScript PWA Frontend — Vercel Ready)**
  - Diegetic Gothic Investigation ink-on-parchment UI locked to `100dvh` with persistent `#objectiveStrip`, Meeting Multi-Step Snapshot switcher (`#meetingStepBar`), desktop 2-column layout (`380px` Dossier, hover room preview) and mobile slide-up 4-tab Dossier (`Log`, `Tersangka`, `👻 Arwah`, `Info`), hairpin-simplified routes with `Mulai` ring / teardrop `Akhir` pin / `⇅ Ke XF` stair badges, Discord PFP `<image>` tokens with monogram fallback, full omniscient Spectator rendering, Discord-parity room washes (`#blackout-hatch`, Task, Radar, `Solo Lalu`, `Safe Alibi`, TKP), contextual Room Gimmick target selectors, Devil Stalk & Pre-Return Kill controls, inline quick-vote bar, clickable `💡 Saran Langkah Taktis` cards, `DAY_REPORT`/`VOTE_RESULT`/`GAME_OVER` parchment recap modal, `SESSION_STOPPED` modal, lightweight toast, PWA `manifest.json`, `icon.svg`, production Service Worker (`sw.js`, keeping `/api/*` and `/ws` network-only), and `vercel.json` (with `assets/maps/*.png` copied into `web/dist/assets/maps/` on build).
  - `ClientSessionAdapter` abstraction (`src/adapters/sessionAdapter.ts`) with `WebSocketSessionAdapter` (live `?t=<token>` resolving backend origin via `?api=` → `VITE_API_URL` → `window.location.origin` with auto-reconnect) and `MockSessionAdapter` (`?mock=1` standalone dev preview), isolating transport/auth for future Discord Activity SDK integration.
  - Cached floorplan images + SVG overlay (`src/board/mapRenderer.ts`), pointer pan & pinch-to-zoom (`src/board/gestures.ts`), client BFS preview (`src/board/graph.ts`), 60fps `requestAnimationFrame` simultaneous playback with stair floor auto-switching and per-step Last-Seen Trail arrows, plus synthesized Web Audio API board SFX (`src/audio/sfx.ts`).

## 3. Single-Channel Dashboard, Latency & Recovery Invariants

- **Public 3-Floor Roaming Dropdowns & 1-Click STAY Safety:**
  - During `ROAMING_STEP`, `#papan-kontrol` mounts 3 floor-grouped public `StringSelectMenu`s (`ROAMING_DEST_1F` 17 rooms, `ROAMING_DEST_2F` 4 rooms, `ROAMING_DEST_B1F` 3 rooms) plus a 1-click **`🧍 Diam`** (`ROAMING_STAY_BTN`) button on Row 4 (4 rows normal / 5 rows Dev Test).
  - Handlers **always** call `interaction.deferReply({ flags: MessageFlags.Ephemeral })` **before** calling `controller.submitRoamingChoice()` — never `update()`/`deferUpdate()`, preventing overwrites of the shared Dashboard.
  - During `ROAMING_PAUSE`, the Dashboard is edited to remove all 3 floor dropdowns cleanly without channel spam.
- **3-Second Interaction Deadline:**
  - `BRIEFING_READY` and `VOTE_SELECT` call `interaction.deferUpdate()` before running transitions.
  - `VIEW_PERSONAL_MAP` strictly reads pre-rendered WebP buffers from `RoundRenderCache`.
  - `GameController.refreshDashboard()` coalesces and serializes concurrent edits per guild while `session.transitioning` blocks racing mutations.
- **Host Authorization, Open Tutorial & VC Recovery:**
  - `/lockstep` (`lobby`, `stop`, `sync-vc`, `dev-test`) and Lobby config/start/reset/`Dev Test`/`Next Phase` buttons require **Lobby Host** (preferring human active players over `isBotAi`) or `ManageChannels`/`ManageGuild`.
  - `/lockstep tutorial`, `TUTORIAL_START` (`🎓 Tutorial` on Lobby Row 2), and `ls:tut_*` interactions bypass `GuildSession` and Host/Admin guards so any guild member can run the interactive tutorial anytime; `TutorialManager` caches 5 sequentially rendered WebP fixtures in RAM and isolates each ephemeral via a per-session `nonce` (reopen always resets to Step 0; updates pass `attachments: []` to swap/clear images cleanly).
  - `Events.ClientReady` runs `sweepStartupVoiceUnmute()` across all persisted guild bindings in `data/guilds.json` so unexpected restarts never leave VC participants permanently Server-Muted.
  - Active in-game VC disconnects are tracked via `disconnectedPlayerIds` (marked `🔌` on the Dashboard) and mute state is resynced on rejoin.
- **Dev Test Mode & Virtual Bot AI Safety:**
  - `DevTestSettings` (`enabled`, `targetTotalPlayers: 4 | 6 | 8 | 10`, `humanRoleOverride: 'random' | 'civilian' | 'devil'`, `pacingMode: 'manual' | 'auto'`) supports live mid-test switching between manual (`⏭️ Next Phase`, timers cleared) and auto (timers active, Bot AI resolves automatically once alive humans submit/vote) on a dedicated Dashboard ActionRow.
  - Per-player `stepEphemerals` and `panelEphemerals` auto-delete stale replies (`deleteReply()`) and auto-push each step's pre-rendered personal map via `editReply()` (with `followUp` fallback if dismissed) when `resolveCurrentStep()` finishes.
  - Virtual `isBotAi` players are skipped in `avatarCache.prefetchFromUrls()` and Discord thread `members.add()` calls; Lobby config is exposed via a 5-row ephemeral dropdown panel (**`⚙️ Pengaturan Sesi`**).
- **Private Thread Lifecycle (`src/discord/threadManager.ts`):**
  - **`Devil — Ruang Gelap`**: Created **only when total Devils `>= 2`** (including Bot AI Devils in Dev Test; only human Devil IDs are added as members), unlocked during `ROAMING_STEP`/`ROAMING_PAUSE`, locked during `BRIEFING_MEETING`, `DAY_REPORT`, `DISCUSSION_VOTE`, and `VOTE_RESULT`.
  - **`Makam — Ruang Arwah`**: Always created per match; eliminated players join immediately upon death.
  - Both threads lock and archive cleanly on `GAME_OVER` or lobby reset.

## 4. Runtime Persistence Boundary

- Only guild channel bindings (`data/guilds.json`) persist on disk. Match state, timers, drafts, avatars, and `RoundRenderCache` buffers live in RAM; startup automatically unmutes any previously muted VC members.
