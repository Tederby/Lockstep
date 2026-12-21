# Lockstep — Game Design Specification

## 1. Core Concept & UX Philosophy

**Lockstep** is a Voice-Chat-first Social Deduction game inspired by the prison-manor topology of *Mahou Shoujo no Majo Saiban (Manosaba)*. Players discuss live in a single Discord Voice Channel while interacting exclusively with a single persistent Dashboard text channel using Ephemeral panels (zero DMs, zero public slash commands during Night).

## 2. Game Loop & Phase State Machine

1. **`LOBBY`**
   - Open microphone in Voice Channel.
   - Users joining the Voice Channel are auto-registered as active players unless toggled to Spectator. Leaving VC before match start removes them automatically.
   - Host/players adjust match settings via interactive Dashboard controls (Evil count, Night 1 No-Kill toggle, phase timers, Selective Task ratio, theme preset).
2. **`NIGHT_PREP` (Night 1)**
   - All VC participants are Server-Muted.
   - Roles are assigned deterministically and viewable anytime via `Check Role & Info`.
   - Evil Private Thread is opened for Evil players.
   - Default `night1NoKill: true` prevents minute-0 eliminations while players still pick initial Standby Rooms and optional movement so Morning 1 generates concrete spatial evidence.
3. **`DAY_REPORT` -> `DISCUSSION_VOTE`**
   - Pre-rendered Public Map and Morning Report are posted to the Dashboard anchor message.
   - Alive players are unmuted in VC; dead players and late-joining Spectators remain Server-Muted.
   - Players click `View Morning Map & Log` to view their pre-rendered personal map PNG + text log ephemerally.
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

## 3. Prison Manor Graph Topology (9 Iconic Nodes)

Designed as a compact single-layer composite map (`1200x800`) to sustain high sighting probability for 6–10 players:

| Node ID | Default Label | Wing / Role | Coordinates `(x, y)` |
| :--- | :--- | :--- | :--- |
| `courtroom_lift` | Lift Ruang Sidang | Pusat (Chokepoint) | `(600, 400)` |
| `main_corridor` | Koridor Utama | Tengah (Chokepoint) | `(380, 400)` |
| `cell_block` | Blok Sel | Barat Laut | `(190, 210)` |
| `infirmary` | Klinik | Utara | `(560, 165)` |
| `dining_hall` | Ruang Makan | Timur Laut | `(865, 200)` |
| `atelier` | Atelier | Timur | `(1020, 410)` |
| `incinerator` | Insinerator | Tenggara | `(885, 625)` |
| `courtyard` | Halaman Dalam | Selatan | `(560, 645)` |
| `disciplinary_cell` | Sel Isolasi | Barat Daya | `(200, 605)` |

Undirected edges connect outer rooms through both central chokepoints (`courtroom_lift`, `main_corridor`) and select perimeter passages so shortest paths naturally create intersections.

## 4. Discrete-Tick Traversal, Collisions & Rush Hour Mitigation

- **BFS Shortest Paths:** Routes between waypoints use deterministic Breadth-First Search with lexicographical node-ID tie-breaking. Each edge traversal costs `1 tick`.
- **Rush Hour Mitigation:**
  - On **Night 1**, all players start at `courtroom_lift` with a deterministic staggered departure delay (`0` or `1` tick) so players do not collide en masse on Tick 1.
  - On **Night 2+**, every alive player begins from their previous Night's Standby Room (`currentRoom`).
- **Encounter Detection (Mandatory Dual Rules):**
  - **Same-Node Collision:** At any tick `t >= 1`, if `posA[t] === posB[t]`, an encounter is logged at that node.
  - **Edge-Swap Collision:** At any tick `t >= 1`, if `posA[t] === posB[t - 1] && posB[t] === posA[t - 1]` (with `posA[t] !== posA[t - 1]`), both players passed each other in a hallway; an encounter is logged at the exact midpoint of the connecting edge.
- **Target-Intercept Kill Routing:**
  - The executing Evil Killer selects a target player and a Standby Room (alibi).
  - **Multi-Killer Coordination (2+ Evil):** All alive Evil Killers may vote on a night target (resolved by majority/consensus). Exactly **one executing Killer** physically traverses the intercept route: the engine selects the Killer among the consensus voters with the **shortest BFS distance** to the target's Standby Room, breaking equidistant ties via deterministic round rotation (`(round - 1) % closest.length`). Non-executing Evil teammates travel normally (`Start -> Own Standby Room`), generate normal sightings/alibis, and appear on teammates' Tactical Maps.
  - The engine computes: `Killer Start -> Target's Destination Room (Standby) -> Killer Standby Room`.
  - If the Killer reaches the target's destination before the target arrives, the Killer waits until arrival tick, executes the kill (creating a corpse at that room unless blocked by Medic protection), then walks to the Killer's Standby Room.
  - Every step of the intercept route participates in normal tick collision detection so witnesses along the path can spot the Killer.

## 5. Selective Task System & Amber Flags

- Each night (Night 2+, and optionally Night 1), **40%–60%** of alive Good players (configurable, default `50%`) receive a room task assignment. Players without a task legitimately walk straight to their Standby Room, preserving plausible deniability.
- **Completed Task:** Increments the global Good task progress bar and grants a local adjacent-footsteps clue (reporting whether movement occurred in an adjacent room).
- **Abandoned / Uncompleted Task (Amber Flag):** Never reveals who skipped a task. Instead triggers an ambiguous **Amber Flag**:
  - The assigned room enters **Sector Blackout** on the following night, and the Morning Report displays a neutral system anomaly warning for that sector.
  - During a Sector Blackout, any encounter occurring in that node or along an edge touching that node masks identities as unidentified silhouettes (`Sosok Tak Dikenal`).

## 6. Asymmetric Map Intel Layers

1. **Public Map (Dashboard Embed):** Dimmed base layout, Corpse icon (TKP room if a death occurred), active Sector Blackout / System Anomaly markers. Zero routes or sightings.
2. **Good Player Personal Map (Raw Intel — Ephemeral):** Own directional route (`Start -> Task -> Standby`), tick badges (`T0`, `T1`, ...), and labeled encounter dots (or masked silhouettes in blackout sectors).
3. **Evil Player Tactical Map ("Cheat Sheet" — Ephemeral):**
   - Evil player's real route (`Start -> Kill Site -> Standby`) and teammate standby positions.
   - **Red Witness Halos:** Explicitly highlights ONLY Good players who actually saw this Evil player, including exact node/hallway and tick (annotated if obscured by blackout).
   - **Green Safe Alibi Zones:** Highlights every room with zero visitors and every corridor with zero traversals across the entire night for spatially consistent fake alibis.

## 7. MVP Role Roster (Themeable, Non-Hardcoded)

All role names, faction titles, and flavor copy are loaded from `src/config/themes.ts` (default theme: `Lockstep: Prison Manor` in casual Indonesian):

| Role ID | Default Label | Faction | Night Capability |
| :--- | :--- | :--- | :--- |
| `civilian` | Tahanan | Good (`Tahanan`) | Eligible for Selective Tasks; standard route and sightings. |
| `killer` | Pelaku | Evil (`Pelaku`) | Evil Private Thread, Target-Intercept Kill, Tactical Cheat-Sheet Map. |
| `analyst` | Pengamat | Good (`Tahanan`) | Inspects 1 Room (lists visitors) OR 1 Player (reveals room/tick movement trace). |
| `medic` | Pengawal | Good (`Tahanan`) | Protects 1 player from elimination (cannot pick the same target two consecutive nights). Blocked kills still route the Killer physically across the map. |
