# Lockstep — Game Design Specification

## 1. Core Concept & UX Philosophy

**Lockstep** is a Voice-Chat-first Social Deduction game built directly on the authentic 3-floor + exterior Prison Manor floorplans of *Mahou Shoujo no Majo Saiban (Manosaba)*. Players discuss live in a single Discord Voice Channel while interacting exclusively with a single persistent Dashboard text channel using Ephemeral panels (zero DMs, zero public slash commands during Night). All visual maps follow a **Diegetic Gothic Investigation** ink-on-parchment style rendered as a single 3-floor composite folio.

## 2. Game Loop & Phase State Machine

1. **`LOBBY`**
   - Open microphone in Voice Channel.
   - Users joining the Voice Channel are auto-registered as active players unless toggled to Spectator. Leaving VC before match start removes them automatically.
   - Host/players adjust match settings via interactive Dashboard controls (Evil count, Night 1 No-Kill toggle, phase timers, Selective Task ratio, theme preset).
2. **`NIGHT_PREP` (Night 1)**
   - All VC participants are Server-Muted. Discord avatars are pre-fetched once into RAM (`AvatarCache`).
   - Roles are assigned deterministically and viewable anytime via `Check Role & Info`.
   - Evil Private Thread is opened for Evil players.
   - Default `night1NoKill: true` prevents minute-0 eliminations while players still pick initial Standby Rooms so Morning 1 generates concrete spatial evidence.
3. **`DAY_REPORT` -> `DISCUSSION_VOTE`**
   - Pre-rendered 3-floor Public Folio WebP and Morning Report are posted to the Dashboard anchor message.
   - Alive players are unmuted in VC; dead players and late-joining Spectators remain Server-Muted.
   - Players click `View Morning Map & Log` to inspect their pre-rendered personal 3-floor folio WebP + text log ephemerally.
   - Players vote (or Skip) via the ephemeral `Vote` panel. A strict majority (`votes > floor(alive / 2)`) immediately locks in execution or skip; otherwise timer expiry resolves by strict plurality (ties result in no execution).
4. **`NIGHT_ACTION` (Night 2+)**
   - All VC participants are Server-Muted.
   - Players submit night intents via the ephemeral `Night Action` panel.
   - Once all alive players submit or the timer expires, simulation executes, buffers pre-render, and the game transitions to `DAY_REPORT`.
5. **`GAME_OVER`**
   - Triggered immediately after Night resolution or Day voting whenever:
     - `aliveEvil === 0` -> Good faction wins.
     - `aliveEvil >= aliveGood` -> Evil faction wins.
   - All VC participants are unmuted, threads archive, and a structured `GameResult` object is emitted.

## 3. Authentic 3-Floor + Surround Manosaba Topology (32 Nodes, 24 Selectable Rooms)

All three textless cropped Manosaba floorplans (`assets/maps/{b1f,1f,2f}.png`, identical `1050×496` registration) are connected strictly along verified doorways, perimeter corridors, exterior paths, and the 2 cross-floor staircases (`B1F Tangga <-> 1F Lorong Sidang` and `1F Lobi Utama/Lounge <-> 2F Aula 2F`):

- **B1F (3 selectable rooms + 1 landing chokepoint):** `Blok Sel`, `Insinerator`, `Sel Isolasi` (hub: `Tangga B1F`).
- **1F Interior (11 selectable rooms + 3 corridor hubs):** `Lobi Utama` (Match Spawn Hub), `Lounge`, `Ruang Tamu`, `Klinik`, `Gudang Kecil`, `WWC`, `Halaman Dalam`, `Ruang Mandi`, `Ruang Makan`, `Dapur`, `Ruang Sidang` (transit corridors: `Koridor Barat-Laut`, `Koridor Barat-Selatan`, `Lorong Sidang`).
- **1F Exterior / Surround (6 selectable outdoor areas + 2 exterior paths):** `Halaman Depan`, `Gudang Luar`, `Sunroom`, `Ruang Api`, `Ruang Air`, `Ruang Tanah` (paths: `Jalur Luar Barat`, `Depan Guesthouse`).
- **2F (4 selectable rooms + 2 corridor hubs):** `Aula 2F`, `Ruang Rekreasi`, `Atelier Noa`, `Perpustakaan` (corridors: `Koridor Selatan 2F`, `Koridor Keliling 2F`).

All 24 selectable rooms fit within a single Discord `StringSelectMenu` (max 25 options).

## 4. Discrete-Tick Traversal, Explicit vs. Implicit Clues & Target-Intercept Kill

- **Automatic Shortest Paths (BFS):** Players pick destinations only (never manual waypoints); routes always follow deterministic BFS shortest paths with lexicographical tie-breaking (`1 tick` per edge).
- **Rush Hour Mitigation:**
  - On **Night 1**, all players start at `Lobi Utama (1F)` with deterministic staggered departure (`0` or `1` tick).
  - On **Night 2+**, every alive player departs from their previous Night's Standby Room (`currentRoom`).
- **Two-Tier Diegetic Clue System:**
  - **Explicit Clues (*Terlihat* — Discord PFP + Name + Tick):**
    1. *Same-Node Collision:* `posA[t] === posB[t]` at `t >= 1`.
    2. *Edge-Swap Hallway Collision:* `posA[t] === posB[t - 1] && posB[t] === posA[t - 1]` with `posA[t] !== posA[t - 1]`.
    3. *Doorway Line-of-Sight (`doorSightRoomIds`):* Passing a corridor/hall node directly in front of a room's doorway reveals alive occupants inside that room.
  - **Implicit Clues (*Terdengar / Siluet* — Blank Silhouette PFP Without Name):**
    1. *Indoor Wall-Adjacent Audio (`wallAdjacentRoomIds`):* Strictly **indoor-only** (`!isOutdoor`). Passing an indoor corridor/room sharing a solid wall (no doorway) with an occupied indoor room produces blank silhouette PFP(s) without names (stacked with `×N` when 2+ players are inside). Never fires outdoors.
    2. *Blackout Obscuring:* Any explicit sighting occurring inside or touching an active Sector Blackout node degrades to an implicit blank silhouette without name.
- **Target-Intercept Kill Routing:**
  - **Multi-Killer Coordination (2+ Evil):** Alive Evil Killers vote on a night target (majority/consensus). Exactly **one executing Killer** physically traverses the intercept route: chosen by shortest BFS distance to the target's Standby Room, breaking equidistant ties via deterministic round rotation (`(round - 1) % closest.length`). Non-executing Evil teammates travel normally (`Start -> Own Standby Room`) and appear on teammates' Tactical Maps.
  - The engine computes: `Killer Start -> Target's Destination Room (Standby) -> Killer Standby Room`.
  - If the Killer reaches the target's destination before the target arrives, the Killer waits until arrival tick, executes the kill (creating a corpse at that room unless blocked by Medic protection), then walks to the Killer's Standby Room.

## 5. Selective Task System & Amber Flags

- Each night, **40%–60%** of alive Good players (configurable, default `50%`) receive a room task assignment on selectable rooms. Players without a task walk straight to their Standby Room, preserving plausible deniability.
- **Completed Task:** Increments the global Good task progress bar and grants a local adjacent-footsteps clue.
- **Abandoned / Uncompleted Task (Amber Flag):** Never reveals who skipped a task. Triggers a **Sector Blackout** on the following night plus a neutral Morning Report system anomaly marker.

## 6. Asymmetric Diegetic Investigation Folio Layers (3-Floor Composite WebP)

1. **Public Map (Dashboard Embed):** All 3 floors on aged parchment, crimson wax-cross (`×`) Corpse TKP, charcoal-hatched Blackout/Anomaly marks. Zero routes or sightings.
2. **Good Player Personal Map (Ephemeral):** Sketched deep-crimson ink route across floors with brass stair links (`ke 1F` / `ke 2F` / `ke B1F`), italic serif tick stamps, circular vintage-tinted **Discord PFP + Name** for Explicit clues, and **blank silhouette PFP(s) without name** for Implicit indoor audio/blackout clues.
3. **Evil Player Tactical Map ("Cheat Sheet" — Ephemeral):**
   - Evil player's real route + sepia dashed teammate paths.
   - **Witness Alerts:** Soft radial wax-seal crimson wash + PFP/name for **Explicit** witnesses (identity leaked) vs. muted brass wash for **Implicit** witnesses (heard only — identity safe to bluff).
   - **Safe Alibi Zones:** Muted sage/verdigris watercolor wash over every selectable room with zero visitors all night.

## 7. MVP Role Roster (Themeable, Non-Hardcoded)

| Role ID | Default Label | Faction | Night Capability |
| :--- | :--- | :--- | :--- |
| `civilian` | Tahanan | Good (`Tahanan`) | Eligible for Selective Tasks; standard route and Explicit/Implicit clues. |
| `killer` | Pelaku | Evil (`Pelaku`) | Evil Private Thread, Target-Intercept Kill, Tactical Cheat-Sheet Folio. |
| `analyst` | Pengamat | Good (`Tahanan`) | Inspects 1 Room (lists visitors) OR 1 Player (reveals room/tick movement trace) via dedicated Room & Player dropdowns. |
| `medic` | Pengawal | Good (`Tahanan`) | Protects 1 player from elimination (cannot pick the same target two consecutive nights). Blocked kills still route the Killer physically across the map. |
