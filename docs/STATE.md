# Lockstep — Current System State

## 1. Repository & Tooling Baseline
- **Git Branch:** `main` (`.agents/` verified untracked via `.gitignore`).
- **Runtime & Stack:** Node.js LTS (`v24.15.0`), TypeScript (`strict: true`, `NodeNext` ESM), `discord.js` v14, `@napi-rs/canvas`, `vitest`, `dotenv`, `tsx`.
- **Project Configuration Files:** `package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`, `.gitignore`.

## 2. Implemented Modules
- **Living Documentation (`docs/`):** Baseline specifications established across `ARCHITECTURE.md`, `GAME_DESIGN.md`, `STATE.md`, and `CHANGELOG.md`.
- **Source Modules (`src/`):** Baseline scaffold initialized; module implementation begins in the next milestone.

## 3. Verified Test Suites
- Test suite configuration initialized in `vitest.config.ts` targeting `tests/**/*.test.ts`.

## 4. Active Engineering Invariants
- `src/engine/` remains 100% pure, deterministic, and decoupled from `discord.js` and canvas rendering.
- All player route maps are pre-rendered into RAM buffers during `Night -> Day` transitions; button handlers never render images on demand.
- Living docs strictly record verified state and history with zero to-do lists.
