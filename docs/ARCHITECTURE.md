# Lockstep — System Architecture

## 1. Directory Layout

```text
lockstep/
├── docs/                  # Living documentation (ARCHITECTURE, GAME_DESIGN, STATE, CHANGELOG)
├── src/
│   ├── config/            # Map topology JSON, map loader, themes/UI strings, default rules
│   ├── engine/            # 100% pure deterministic game state machine & simulation engine
│   ├── renderer/          # @napi-rs/canvas base map loader/generator, vector overlays, RAM cache
│   ├── discord/           # Discord.js v14 setup, permissions, VC monitor, single dashboard, threads
│   └── index.ts           # Process bootstrap & graceful shutdown
├── tests/
│   ├── engine/            # Vitest deterministic unit tests for simulation & state machine
│   └── renderer/          # Vitest sanity & buffer-size tests for rendered maps
├── assets/                # Optional custom 1200x800 base map image (assets/map-base.png)
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## 2. Module Boundaries & Dependency Invariants

- **`src/config/`**
  - Holds static data schemas (`map.json`), graph validation loader, externalized theme/terminology catalogs (casual Indonesian UI strings), and default match settings.
  - Imports zero runtime Discord or rendering libraries.
- **`src/engine/`**
  - Strict pure TypeScript simulation engine. Zero imports from `discord.js`, `@napi-rs/canvas`, filesystem, or process environment.
  - Consumes `MapDefinition`, `GameConfig`, player roster, and night intents; produces immutable/deterministic state transitions, tick timelines, collision encounters, asymmetric intel payloads, and `GameResult`.
  - All randomness is injected via a seeded Mulberry32 PRNG (`src/engine/rng.ts`).
- **`src/renderer/`**
  - Consumes `MapDefinition`, `NightSimulationResult`, and `AvatarCache` (pre-fetched Discord avatars at match start).
  - Composites all three cropped textless Manosaba floorplan assets (`assets/maps/{1f,b1f,2f}.png`, identical `1050x496`) into a single `1280x968` **Diegetic Gothic Investigation Folio** (Option B: 1F top hero panel + B1F bottom-left + 2F bottom-right) with dynamically code-drawn serif room labels, sketched ink routes, staircase transition stamps, circular vintage-tinted Discord PFP+Name Explicit clues, and blank silhouette Implicit audio clues.
  - Encodes compact WebP buffers (`~80 KB`, well below the `450 KB` mobile target) into `RoundRenderCache` (`Map<string, Buffer>`).
- **`src/discord/`**
  - Thin orchestration and presentation layer over `src/engine/` and `src/renderer/`.
  - Owns Discord Gateway events, slash commands, permissions, Voice Channel mute/registration sync, Private Thread lifecycle, and Single-Message Dashboard rendering.
- **`tests/`**
  - `tests/engine/` — Vitest deterministic suites (`graph.test.ts`, `simulation.test.ts`, `gameState.test.ts`).
  - `tests/renderer/` — Vitest sanity & `< 450 KB` PNG buffer tests (`mapRenderer.test.ts`).
  - `tests/discord/` — Vitest suites for permissions (`permissions.test.ts`), voice mute matrix & failure resilience (`voiceManager.test.ts`), phase lifecycle/timers/concurrency (`gameController.test.ts`), and 3-second deadline & stale panel safety (`interactions.test.ts`).

## 3. Discord Channel, Permission & Thread Lifecycle

- **Dedicated Category Provisioning (`/lockstep-setup`):**
  - Creates or binds one Category containing:
    1. One **Voice Channel** (discussion arena).
    2. One **Main Dashboard Text Channel** (single mobile-first anchor).
  - Persists guild bindings (`guildId`, `categoryId`, `voiceChannelId`, `dashboardChannelId`, optional `memberRoleId`) in `data/guilds.json`.
- **Dynamic Permission Resolver (`src/discord/permissions.ts`):**
  - When `memberRoleId` is configured: hides the Category and child channels from `@everyone` (`ViewChannel: false`) and grants access to `memberRoleId` (`ViewChannel`, `Connect`, `Speak`, `ReadMessageHistory`, while restricting normal text sending in Dashboard so the single anchor embed stays uncluttered).
  - When `memberRoleId` is unset: applies permissions directly to `@everyone`.
- **Private Thread Lifecycle (`src/discord/threadManager.ts`):**
  - Two private threads (`ChannelType.PrivateThread`) are created inside the Main Dashboard Text Channel per active session:
    1. **Evil Faction Thread:** Evil players added on Night 1; unlocked during `NIGHT_PREP` / `NIGHT_ACTION`, locked during Day phases.
    2. **Graveyard Thread:** Eliminated players added immediately upon death (Night kill or Day execution) so they can spectate/chat while Server-Muted in VC.
  - Both threads are locked/archived cleanly on `GAME_OVER` or lobby reset.

## 4. Pre-Render Buffer Caching & Concurrency Lifecycle

- **3-Second Interaction Deadline Invariant:**
  - Discord button interactions never execute canvas drawing on demand.
  - Heavy-transition handlers (`NIGHT_SUBMIT` and `VOTE_SELECT`) call `interaction.deferUpdate()` **before** invoking `GameController` so the final night submission (triggering pre-rendering + bulk VC unmuting) or majority vote lock-in never hits Discord's 3-second interaction expiry (`Unknown Interaction 10062`).
  - Stale Night panel toggles and select menus are rejected cleanly once phase leaves Night or `session.transitioning` is active.
- **Coalesced Serialized Dashboard Refreshes:**
  - `GameController.refreshDashboard()` serializes and coalesces concurrent edits per guild so simultaneous button clicks from 6–10 players cannot produce out-of-order embed overwrites or rate-limit bursts.
- **In-Memory Session Runtime Boundary (MVP):**
  - Only guild channel bindings (`data/guilds.json`) persist across restarts. Active match sessions (`GameState`, `setTimeout` phase timers, ephemeral drafts, and `RoundRenderCache`) live in RAM; an unexpected process restart resets active matches, and `/lockstep stop` unmutes any remaining VC participants cleanly once the bot reconnects.
- **Night -> Day Pipeline:**
  1. Night closes (timer expires or all alive players submit intents).
  2. Engine executes pure tick simulation and synthesizes `PublicIntel`, per-player `GoodPersonalIntel`, and per-Evil `EvilTacticalIntel`.
  3. Renderer pre-renders `public.png` and every alive player's personal PNG (`< 450 KB` target) into `RoundRenderCache` in RAM.
  4. Dashboard anchor message updates with the cached `public.png` attachment.
  5. Voice manager unmutes alive players (keeping dead players and spectators muted).
  6. Clicking `View Morning Map & Log` retrieves the player's pre-rendered `Buffer` directly from `RoundRenderCache` and replies ephemerally.
  7. Cache is cleared when transitioning to the next Night or `GAME_OVER`.

## 5. Core Data Schemas

- **`MapDefinition`:** `width`, `height`, `hubNodeId`, `floorAssets` (`B1F`, `1F`, `2F`), `nodes: MapNode[]` (`id`, `name`, `shortLabel`, `floor`, `x`, `y`, `wing`, `selectable`, `isOutdoor`, `doorSightRoomIds`, `wallAdjacentRoomIds`), `edges: MapEdge[]` (`from`, `to`, `isStairs`, `waypoints`).
- **`GamePhase`:** `'LOBBY' | 'NIGHT_PREP' | 'NIGHT_ACTION' | 'DAY_REPORT' | 'DISCUSSION_VOTE' | 'GAME_OVER'`.
- **`PlayerState`:** `id`, `displayName`, `alive`, `spectator`, `role`, `faction`, `currentRoom`, `lastProtectedTargetId`, `deathRound`, `deathCause`.
- **`NightIntent`:** `playerId`, `standbyRoomId`, `performTask`, `killTargetId`, `protectTargetId`, `inspectMode` (`'room' | 'player'`), `inspectTargetId`.
- **`NightSimulationResult`:** `round`, `paths`, `encounters`, `deaths`, `blockedKills`, `taskResults`, `nextBlackoutNodes`, `activeBlackoutNodes`, `publicIntel`, `goodIntelByPlayer`, `evilIntelByPlayer`.
- **`GameResult`:** Emitted at `GAME_OVER` with `winnerFaction`, `reason`, `roundsPlayed`, `players`, `taskProgress`, and `endedAtIso`.
