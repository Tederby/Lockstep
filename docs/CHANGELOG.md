# Lockstep — Changelog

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
