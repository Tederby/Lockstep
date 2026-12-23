# AGENTS.md — Lockstep Agent Harness Contract

Kontrak ringkas untuk AI Agent Harness yang membaca, mengubah, dan memverifikasi repository **Lockstep**. Untuk panduan lengkap manusia & deployment, lihat [`CONTRIBUTING.md`](CONTRIBUTING.md).

## 1. Repository Map (Single Branch: `main`)

```text
src/config/      map.json (32 nodes, 24 selectable), mapLoader.ts, gimmicks.ts (8), themes.ts, defaults.ts
src/engine/      100% pure deterministic state machine, simulation, 3-tier intel, stepAdvisor, botAi
src/renderer/    @napi-rs/canvas Diegetic Gothic WebP folios & Event Cards + RAM caches (sequential renders)
src/discord/     discord.js v14 single-channel #papan-kontrol dashboard, VC mute/SFX, threads, tutorial
src/web/         Same-process HTTP + WS Web Companion bridge (protocol, tokenStore, timelineProjector, webServer)
src/index.ts     Process bootstrap (WEB_ENABLED default true; --bot-only / --pwa CLI switches)
web/             Mobile-first Vite + TypeScript PWA (Vercel-ready, SVG board, 60fps rAF playback, SW, ?mock=1)
tests/           Vitest suites (engine/, renderer/, discord/, web/)
docs/            Living docs (STATE.md, ARCHITECTURE.md, GAME_DESIGN.md, CHANGELOG.md) — Zero To-Do Lists
```

## 2. Non-Negotiable Invariants

1. **Pure Engine:** `src/engine/*.ts` MUST have **zero** imports from `discord.js`, `@napi-rs/canvas`, `ws`, `node:http`, `node:fs`, or `process.env`.
2. **Zero-Leak Anti-Cheat:** NEVER serialize raw `GameState` or `StepSimulationResult` to WebSocket/HTTP clients. Route all payloads through `src/web/timelineProjector.ts` (strip hidden actors, strip identity on `door`/`wall`, guard `devilIntel` behind `role === 'devil'`).
3. **Discord 3s Deadline & Limits:** Max 5 ActionRows and 5 buttons/row (even in Dev Test). Public roaming controls (`ROAMING_DEST_1F/2F/B1F`, `ROAMING_STAY_BTN`) MUST call `interaction.deferReply({ flags: MessageFlags.Ephemeral })` before `submitRoamingChoice()`. `VIEW_PERSONAL_MAP` reads RAM cache only.
4. **Sequential Canvas Renders:** On Windows Node v24, NEVER use `Promise.all` over multiple `@napi-rs/canvas` renders/encodes.
5. **Diegetic Gothic Visuals:** Preserve Manosaba ink-on-parchment palette (`#1e1712`, `#efe5ce`, `#2b2017`, `#8b2323`, `#2a5c52`, `#946b2d`). Keep maps `< 450 KB` and event cards `< 100 KB`.
6. **TypeScript Rules:** Maintain `strict: true`, `noUncheckedIndexedAccess: true`, `NodeNext` `.js` extensions in `src/` and `tests/`.
7. **Living Docs (Zero To-Do Lists):** Update `docs/STATE.md`, `docs/CHANGELOG.md`, and (when affected) `docs/ARCHITECTURE.md` / `docs/GAME_DESIGN.md` before committing. NEVER add `TODO`, `To-Do`, `Roadmap`, `Planned`, `Next Steps`, or `- [ ]` inside `docs/`.
8. **Git Discipline:** Commit verified changes locally on `main` using Conventional Commits. **NEVER run `git push`**. **NEVER commit** `.agents/`, `.env`, `data/`, `tmp-renders/`, or untracked local scratch/mockup files.

## 3. Verification Commands (Windows PowerShell 5.1)

```powershell
# Do NOT use && or || chaining in Windows PowerShell 5.1
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm test }

# Engine / config / renderer changes also require:
npm run test:render
npm run test:balance

# Invariant audits:
Select-String -Path src/engine/*.ts -Pattern "discord\.js|@napi-rs/canvas|['""]ws['""]|node:http|node:fs|process\.env"
Select-String -Path docs/*.md -Pattern "TODO|To-Do|Roadmap|Planned|Next Steps|- \[ \]"
```

## 4. Authoritative Context Files
- Current verified state & test totals: [`docs/STATE.md`](docs/STATE.md)
- Module boundaries & lifecycle: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Game rules & map topology: [`docs/GAME_DESIGN.md`](docs/GAME_DESIGN.md)
- Change history: [`docs/CHANGELOG.md`](docs/CHANGELOG.md)
- Contributor & deployment guide: [`CONTRIBUTING.md`](CONTRIBUTING.md)
