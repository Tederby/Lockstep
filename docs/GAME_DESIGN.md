# Lockstep — Game Design Specification (v2)

## 1. Core Concept & UX Philosophy

**Lockstep** is a Voice-Chat-first Social Deduction game built directly on the authentic 3-floor + exterior Prison Manor floorplans of *Mahou Shoujo no Majo Saiban (Manosaba)*. Players discuss live in a single Discord Voice Channel while interacting exclusively inside **one** persistent Dashboard text channel (`#papan-kontrol`) for mobile-first play (zero DMs, zero public slash commands during matches). All visual maps and event cards follow a **Diegetic Gothic Investigation** ink-on-parchment style (`1280×1024` 3-floor folio with `2F` left / `B1F` right, non-crossing dashed stair connectors, tick-free FNaF-style step presentation displaying only room names and PFP/Discord names on canvas, and a ruled bottom Legend bar).

## 2. Role Model & Room-Gimmick Philosophy

Lockstep v2 uses **no static specialist player roles** (`analyst`/`medic` removed). Every player is either:

| Role ID | Default Label | Faction | Capability |
| :--- | :--- | :--- | :--- |
| `civilian` | Tahanan | Good (`Tahanan`) | Uses Room Gimmicks, completes Enabler Tasks, inspects 3-tier spatial clues & TKPs. |
| `devil` | Devil | Evil (`Devil`) | Sees High-Risk Task Radar, uses Dual-Mode Kill (`Sergap Ruangan` / `Buru Target`), `ignoreCorpse`, TKP tamper, Insinerator cooling, Blackout switches, and (for 2+ Devils) Private Thread `Ruang Gelap`. |

Location-based abilities live on **8 interactive Room Gimmicks** (`src/config/gimmicks.ts`), triggered automatically when an alive player ends a roaming step in the room:

- `f1_courtroom` (**Kotak Suara Sidang**): Inspects who **1 player** voted for in the previous anonymous meeting (selectable via `Aksi Khusus`).
- `f2_library` (**Arsip Sensor Manor**): Reveals the room with the highest crossing traffic in the previous step.
- `f1_infirmary` (**Ruang Medis & Forensik**): Grants **1-step kill immunity** while ending a step in `Klinik`, plus reports forensic temperature/ash tampering for discovered corpses.
- `b1f_incinerator` (**Tungku Insinerator**): Devil cools/obscures the cycle's corpse temperature (`dingin`/ambiguous); Good checks whether the furnace was used this cycle.
- `f2_atelier` (**Pemantau Lantai B1F**): Reports the implicit headcount of alive players on `B1F` at end of step.
- `f2_recreation` (**Pemantau Lantai 1F**): Reports the implicit headcount of alive players on `1F` at end of step.
- `ext_warehouse` / `ext_sunroom` (**Saklar Sektor Barat / Utara**): Good restores 1 active Blackout sector; Devil triggers Blackout on a chosen/random room for the next step.

## 3. Game Loop & Phase State Machine (Hub: `f1_courtroom` / Ruang Sidang)

1. **`LOBBY`**
   - Open mic in Voice Channel; joining VC auto-registers players as active (or toggle Spectator).
   - **Host Lobby (`👑`):** First active human player is Host (auto-handoff if Host leaves VC or toggles Spectator; prefers human players over virtual Bot AI). Active lobby players can run **`Vote Ganti Host`** (majority transfer) if the Host is AFK. Admins (`ManageChannels` / `ManageGuild`) can always override session controls.
   - Configurable settings via **`⚙️ Pengaturan Sesi`** (5-row dropdown panel): Devil count (`1–3`), Roaming Steps × Step Timer (`3–4` × `15s/25s/40s/60s`), Meeting/Vote Timer (`120s/180s/300s`), Task Ratio × High-Risk Tasks (`40%/50%/60%` × `1/2/3`), and combined Theme + **Peta Pengamat** (`lockstep_manor`, `ashen_ward` × `Mati` / `Arwah Saja` / `Arwah & Penonton`).
   - **Peta Pengamat (Omniscient View):** Controlled by `spectatorMapMode` (`off` / `dead_only` / `all`, default `dead_only`). When permitted, eliminated players and/or spectators receive a pre-rendered Diegetic God-View WebP showing all alive players' end-of-step PFPs tinted by faction (crimson Devil vs. verdigris Tahanan), Devil-only routes, all corpses (discovered & hidden), High-Risk Tasks, Blackout sectors, and a concise ephemeral step summary. Alive active players can never view it.
   - **SFX Voice Channel (`🔊 SFX VC: ON/OFF`):** Host-togglable phase audio cues played directly in the Voice Channel (`briefing`, `roaming_start`, `roaming_step`, `footstep`, `corpse_found`, `day_report`, `vote_open`, `vote_verdict`, `gameover_good`, `gameover_evil`) with built-in gothic PCM synthesis and optional `assets/sfx/` custom file overrides.
   - **Saran Langkah Taktis (`💡 Saran: ON/OFF`):** Host-togglable (default `ON`) zero-leak tactical advisor rendered inside each alive player's private `🗺️ Buka Peta` ephemeral (Step 0 & roaming steps), offering up to 3 distinct reasoned options (**Objektif / Intel / Aman** for Tahanan; **Eksekusi-Buru / Sabotase / Alibi** for Devil) computed strictly from public state + that player's legal intel with per-player deterministic tie-breaking.
   - **Dev Test Mode (`🧪 Dev Test` / `/lockstep dev-test`):** Supports solo or small-group testing (1–4+ humans) by filling remaining seats with deterministic heuristic Bot AI (`4/6/8/10` total players), optional human role override (`Acak`, `Tahanan`/`Pasien`, `Devil`), and live-switchable **`Manual` / `Auto`** pacing (`Manual` disables timers with **`⏭️ Next Phase`**; `Auto` runs full timers and triggers Bot AI automatically once all alive humans submit/vote) on a dedicated Dashboard row.
   - **Panduan Gimmick (`📖 Panduan Gimmick`):** Ephemeral quick-reference listing all 8 interactive Room Gimmicks, accessible from Lobby and active match phases.
   - **Tutorial Interaktif (`🎓 Tutorial` / `/lockstep tutorial`):** 100% ephemeral, in-place updating interactive simulation with two 4-step tracks (**Tahanan** & **Devil**) using real rendered Lockstep WebP maps, room dropdowns, `🗡️ Bunuh` + BFS escape controls, and immediate coaching feedback; accessible to any guild member even without an active session, and closing/reopening resets to Step 0.
2. **`BRIEFING_MEETING` (Cycle 1 Opening Discussion)**
   - Alive players unmuted in `Ruang Sidang`; public Event Card announces total active & high-risk task counts (**never** locations).
   - Ends when all alive players click **`Selesai Rapat`** or the briefing timer expires.
3. **`ROAMING_STEP` $\leftrightarrow$ `ROAMING_PAUSE` (FNaF-Style Multi-Step Roaming)**
   - All VC participants are Server-Muted.
   - Dashboard shows **3 floor-grouped public destination dropdowns** (`🏢 Lantai 1 & Halaman`, `🏛️ Lantai 2`, `🕳️ Bawah Tanah B1F`) plus a 1-click **`🧍 Diam`** button directly inside `#papan-kontrol` (covering all 24 selectable rooms including **`Jalan Belakang (1F)`**, each showing floor, active `🔍 TKP` / `⚠️ Blackout` tags, and plain-Indonesian gimmick hints). Choices are confirmed privately via an ephemeral message showing automatic Task/Gimmick/TKP previews plus direct inline controls (Good `Kotak Suara` target menu; Devil `Abaikan Mayat` and Blackout target dropdowns). The same ephemeral **auto-updates in place** with the pre-rendered personal map, 3-tier clue log, and contextual **Embed #2 Personal Event Card** (`760×340` WebP when a task, room gimmick, TKP revisit, murder witness, scream, kill, or corpse discovery triggers) once the step resolves (`ROAMING_PAUSE`), while older ephemerals auto-delete to prevent stacking. **`🗺️ Buka Peta`** remains available to reopen the map if dismissed (and for Spectator/Arwah views). Players who do not pick automatically stay put (`STAY`).
   - On completion (all submitted or timer expired), the Dashboard switches to **`ROAMING_PAUSE`** (4s), removing the dropdown cleanly while pre-rendering every player's 3-tier WebP folio into RAM.
   - Step 1 of every cycle uses a deterministic **3-wave departure stagger** (`(index + cycle) % 3`) from single-exit `f1_courtroom` to prevent tick-1 chokepoint pile-ups.
4. **Forced Return $\rightarrow$ `DAY_REPORT` $\rightarrow$ `DISCUSSION_VOTE`**
   - Triggered when `step === roamingStepsPerCycle` OR a **fresh current-cycle corpse** (`killedCycle === cycle`) is discovered. Older undiscovered corpses from previous cycles (`killedCycle < cycle`) still mark `discovered = true`, notify the finder, and appear in the end-of-cycle `DAY_REPORT`, without interrupting roaming mid-cycle. All alive players automatically walk BFS back to `f1_courtroom` (still generating 3-tier clues).
   - Alive players are unmuted. Event Card shows either Corpse Discovery (`Penemu`, `TKP`, `Suhu Hangat/Dingin`) or **Opsi A2 Missing Player** (`lastFloor` only while corpse remains unfound), plus any ambiguous abandoned-task anomalies.
   - **Anonymous Voting:** Public tally shows counts per candidate/`SKIP` only (private `lastVoteByVoter` map is retained exclusively for the `f1_courtroom` Kotak Suara gimmick).
5. **`VOTE_RESULT` (10s Verdict Pause)**
   - Displays a Diegetic Verdict Event Card (`DIEKSEKUSI` / `SKIP` / `SERI` + anonymous tally). **Role reveal occurs exclusively at `GAME_OVER`.**
   - Advancing out of `VOTE_RESULT` activates `tkpRevisitActive` on newly discovered corpses, resets Devil's cycle kill quota & Insinerator state, assigns fresh Enabler Tasks, and enters the next cycle's `ROAMING_STEP`.
6. **`GAME_OVER`**
   - Triggered when `aliveEvil === 0` (Good wins) or `aliveEvil >= aliveGood` (Devil wins). Unmutes everyone, archives threads, reveals all true roles, and emits `GameResult`.

## 4. Three-Tier Diegetic Clue System

- **Implicit Lv1 (`implicit_presence` — single dashed silhouette with acoustic wave arcs, no count/name):**
  - Strictly **indoor-only** (`!isOutdoor`) wall-adjacent audio (`wallAdjacentRoomIds`) behind solid walls with no doorway, OR any explicit sighting obscured by an active Sector Blackout.
- **Implicit Lv2 (`implicit_count` — overlapping dashed silhouette circles matching occupant count, no name):**
  - Doorway line-of-sight (`doorSightRoomIds`) when passing in front of a room doorway reveals *how many* alive occupants are inside, without identities.
- **Explicit (`explicit` — Vintage-Tinted Discord PFP + Name):**
  - Direct passing (`same_node` while moving or `edge_swap` crossing opposite directions) OR ending a step in the same room (`final_room`, covering both players entering X or player D entering stationary player C's room Y).

## 5. Devil Hunting (`Tick-0` Kill & `1-Step` Stalk), Multi-Devil Coordination & Persistent Corpses

- **Shared Kill Quota:** **1 successful kill per cycle** across the entire Devil faction (resets after `VOTE_RESULT`).
- **Step-0 Spatial Awareness:** Before Step 1 (`BRIEFING_MEETING` / L1 start), Devils can open **`🗺️ Buka Peta`** to view High-Risk Task Radar rooms, and after each step their tactical map also marks rooms where a Good player ended alone (`Solo Lalu`).
- **Two Intuitive Interactions (`🩸 Aksi Devil` rejects non-Devils ephemerally without leaking identity):**
  1. **`🗡️ Bunuh` (Tick-0 Same-Room Kill):** Available directly beneath Devil's pushed map ephemeral AND inside `🩸 Aksi Devil` whenever Devil starts a step (or the uniform `10s` pre-return pause before Forced Return) in the same room as $\ge 1$ alive Good player (blocked in `f1_infirmary` Klinik and in Step-1 `f1_courtroom` gathering). Executes at **`tick 0`** before BFS movement:
     - **Victim** fails to move, leaves corpse in starting room, and receives immediate death notification.
     - **Explicit Murder Witnesses** (other alive Good players starting in the same room) continue moving to their destination, see *who killed whom*, and **automatically trigger the corpse discovery alarm** (meeting at end of step).
     - **Implicit Murder Screams** (alive Good players starting in adjacent indoor wall / doorway rooms) hear a scream from that room's direction without names or auto-alarm.
     - **Killer** escapes along their BFS route on the same step (naturally creating the forensic escape direction).
  2. **`👣 Buntuti` (1-Step Pure-Movement Stalk):** Active from **Step 1**, resets every step, no auto-kill. Devil follows the chosen target's destination via BFS while generating normal 3-tier clues. Blocked for 1 step if Good completes a High-Risk Task on the prior step.
- **Multi-Devil Communication:**
  - When `evilCount >= 2`, a Private Thread (**`Devil — Ruang Gelap`**) is auto-created inside `#papan-kontrol` (unlocked during Roaming, locked during Meetings).
  - The ephemeral `🩸 Aksi Devil` panel also displays live teammate draft plans and a clickable thread link.
- **Persistent Corpses & Post-Meeting TKP Revisit:**
  - Undiscovered corpses remain in their kill room across steps and cycles (`Opsi A2`: meetings only report the victim is missing and their last floor).
  - Good entering an undiscovered corpse room triggers discovery (`warm` if 0–1 step old and untampered; `cold` if $\ge 2$ steps or Insinerator-cooled). Devils can toggle **`Abaikan Mayat`** to pass silently without triggering the alarm; the killer never auto-discovers on the kill step itself.
  - Once discovered and discussed, the TKP becomes active (`tkpRevisitActive`) in the next cycle: **Good** receives a real non-explicit escape-floor clue; **Devil** wipes forensics and plants a false clue framing another player.

## 6. Enabler Task System

- Assigned to ~50% of alive Good players per cycle, including `highRiskTaskCount` (default `2`) **High-Risk Tasks**.
- Only the task holder and Devil (via **High-Risk Task Radar** rings) know High-Risk Task room locations.
- **Normal Task Completed:** Grants a non-explicit safe-floor clue.
- **High-Risk Task Completed:** Either reveals a concrete Devil trail entry from the current cycle OR blocks Devil `Buru Target` (`stalk`) on the following step.
- **Abandoned Task at Cycle End:** Triggers Sector Blackout on the room plus an ambiguous **framing anomaly** listing the owner alongside 1–2 other alive players.
