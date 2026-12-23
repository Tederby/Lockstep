# Contributing to Lockstep

Panduan kontribusi teknis untuk **kontributor manusia** dan **AI Agent Harness** yang melanjutkan codebase **Lockstep** (v2 — Hybrid Discord Bot + Mobile-First PWA pada 1 branch `main`).

---

## 1. Quick Start

### Untuk Kontributor Manusia
1. Pastikan **Node.js LTS** (`v24.15.0` terverifikasi) dan `npm` tersedia.
2. Pada Discord Developer Portal, aktifkan **Server Members Intent** dan **Message Content Intent** (diperlukan agar bot dapat meneruskan pesan thread `Makam — Ruang Arwah` ke tab chat `👻 Arwah` di PWA secara 2 arah).
3. Install dependency root dan frontend:
   ```powershell
   npm install
   npm --prefix web install
   ```
3. Salin `.env.example` menjadi `.env`, lalu isi `DISCORD_TOKEN` dan `DISCORD_CLIENT_ID` (dan opsional `DISCORD_GUILD_ID` untuk registrasi slash command instan di server dev).
4. Baca dokumen living state sebelum mengubah arsitektur:
   - [`docs/STATE.md`](docs/STATE.md) — inventaris modul, tes terverifikasi, dan konfigurasi aktif.
   - [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — batas modul, alur Discord, Web Companion, dan caching.
   - [`docs/GAME_DESIGN.md`](docs/GAME_DESIGN.md) — aturan permainan, topologi 3 lantai, 3-tier clues, dan gimmick.
   - [`docs/CHANGELOG.md`](docs/CHANGELOG.md) — riwayat perubahan terbaru.

### Untuk AI Agent Harness
1. Baca [`AGENTS.md`](AGENTS.md) terlebih dahulu sebagai kontrak eksekusi ringkas.
2. **Strict Grounding:** Hanya rujuk fungsi, path, script, env var, atau paket yang sudah dibaca langsung di sesi aktif.
3. **Scope Discipline:** Kerjakan perubahan secara minimal dan atomik. Jangan refactor kode di luar ruang lingkup atau menambah dependency tanpa konfirmasi.
4. **Verify Before Done:** Jangan pernah mengklaim selesai sebelum `typecheck`, `build`, dan `test` lulus dari output eksekusi aktual.

---

## 2. Arsitektur & Hard Invariants (WAJIB DIPATUHI)

1. **Pure Engine Isolation (`src/engine/`):**
   - `src/engine/` harus 100% deterministik TypeScript murni.
   - **Dilarang keras** mengimpor `discord.js`, `@napi-rs/canvas`, `ws`, `node:http`, `node:fs`, atau `process.env`.
   - Seluruh keacakan wajib mengalir melalui Mulberry32 `SeededRng` (`src/engine/rng.ts`).
2. **Strict Server-Authoritative Anti-Cheat (`src/web/timelineProjector.ts`):**
   - **Jangan pernah** mengirim raw `GameState` atau `StepSimulationResult` ke klien WebSocket/HTTP.
   - Setiap `SESSION_SNAPSHOT`, `STEP_PLAYBACK_TIMELINE`, dan `STEP_FINALIZED` wajib melewati `projectSessionSnapshot()` / `projectStepForPlayer()`:
     - Hapus seluruh koordinat & identitas aktor tersembunyi.
     - Hapus `actorId`/`displayName`/`initials`/`color` pada deteksi non-eksplisit (`door` / `wall`).
     - Isolasi `devilIntel` khusus saat `role === 'devil'`.
     - Sajikan `stepRecommendations` dari `getStepRecommendationsForPlayer()` hanya saat `stepAdvisorEnabled` aktif.
3. **Discord 3-Second Latency Budget & ActionRow Limits (`src/discord/`):**
   - Maksimal **5 ActionRow** per pesan dan **5 tombol** per ActionRow (termasuk saat mode `Dev Test` aktif).
   - Dropdown ruangan publik (`ROAMING_DEST_1F`, `ROAMING_DEST_2F`, `ROAMING_DEST_B1F`) dan tombol `ROAMING_STAY_BTN` **wajib** memanggil `interaction.deferReply({ flags: MessageFlags.Ephemeral })` **sebelum** `controller.submitRoamingChoice()` — jangan pernah memakai `update()`/`deferUpdate()` pada pesan Dashboard bersama.
   - `BRIEFING_READY` dan `VOTE_SELECT` wajib memanggil `interaction.deferUpdate()` sebelum transisi berat.
   - `VIEW_PERSONAL_MAP` hanya boleh membaca buffer WebP dari `RoundRenderCache` (tanpa render on-demand).
4. **Windows Node v24 `@napi-rs/canvas` Stability:**
   - **Jangan pernah** memakai `Promise.all` untuk merender/encode beberapa gambar `@napi-rs/canvas` sekaligus (native threadpool crash di Windows Node v24). Selalu render secara sekuensial.
5. **Visual Identity — Diegetic Gothic Investigation:**
   - Ikuti estetika *Manosaba ink-on-parchment* baik pada render `@napi-rs/canvas` (`< 450 KB` folio, `< 100 KB` kartu) maupun UI PWA `web/` (palet `#1e1712`, `#efe5ce`, `#2b2017`, `#8b2323`, `#2a5c52`, `#946b2d`).
   - Hindari gaya generic dark-mode SaaS, `#0f172a`, atau neon glow.
6. **TypeScript & ESM Hygiene:**
   - Patuhi `strict: true`, `noUncheckedIndexedAccess: true`, dan import `NodeNext` dengan ekstensi `.js` di `src/` serta `tests/`.
   - Frontend `web/` menggunakan `moduleResolution: "Bundler"` (tanpa ekstensi `.js`).

---

## 3. Alur Pengembangan & Deployment

### Mode Eksklusif Bot vs Hybrid PWA (Single `main` Branch)
| Tujuan | Perintah | Catatan |
|---|---|---|
| Dev Hybrid (Bot + Web Server) | `npm run dev` | `WEB_ENABLED` default `true`, port `WEB_PORT` (`3000`) |
| Dev Eksklusif Bot | `npm run dev:bot` | Flag `--bot-only`, tidak bind port HTTP/WS |
| Produksi Hybrid | `npm run build` lalu `npm start` | Menjalankan `tsc && npm run web:build` |
| Produksi Eksklusif Bot | `npm run build:bot` lalu `npm run start:bot` | Tidak butuh `web/dist/` |
| Paksa Mode Hybrid | `npm run start:pwa` | Flag `--pwa` |
| Preview Frontend Offline | `npm run web:dev` | Buka `http://localhost:5173/?mock=1` |

Selain flag startup, Host Lobby dapat menyalakan/mematikan PWA **per-match** lewat tombol **`🌐 Mode PWA: ON/OFF`** di Lobby `#papan-kontrol` (default `ON`).

### Deployment Vercel (Frontend PWA) + PC Lokal (Backend via Cloudflare Tunnel)
1. **Frontend (Vercel):**
   - Root Directory: `web` (menggunakan `web/vercel.json`, output `dist`, otomatis menyalin `assets/maps/{1f,2f,b1f}.png` ke `web/dist/assets/maps/`).
   - `VITE_API_URL` bersifat opsional karena tombol `🌐 Buka Papan Web` menyertakan `&api=<encodedTunnelUrl>` langsung di tautan ephemeral.
2. **Backend (PC Lokal + Cloudflare Tunnel):**
   - Isi `.env`:
     ```env
     WEB_ENABLED=true
     WEB_PORT=3000
     WEB_FRONTEND_URL=https://nama-project.vercel.app
     WEB_PUBLIC_URL=http://localhost:3000
     ```
   - Jalankan `npm start` di Terminal 1.
   - **Quick Tunnel:** jalankan `cloudflared tunnel --url http://localhost:3000` di Terminal 2, lalu jalankan `/lockstep web-url url:https://xxxx.trycloudflare.com` di Discord (tanpa restart bot atau redeploy Vercel).
   - **Named Tunnel:** isi `WEB_PUBLIC_URL=https://api.domainmu.com` dan `ALLOWED_ORIGINS=https://lockstep.domainmu.com` di `.env`, lalu jalankan `cloudflared tunnel run <nama-tunnel>`.

---

## 4. Matriks Verifikasi (Wajib Sebelum Commit)

Gunakan sintaks **Windows PowerShell 5.1** (pakai `;` dan cek `$LASTEXITCODE`, jangan gunakan `&&` atau `||`):

```powershell
# Wajib untuk semua perubahan kode
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm test }

# Tambahan jika menyentuh src/engine/, src/config/, atau src/renderer/
npm run test:render
npm run test:balance

# Audit isolasi pure engine
Select-String -Path src/engine/*.ts -Pattern "discord\.js|@napi-rs/canvas|['""]ws['""]|node:http|node:fs|process\.env"

# Audit Zero To-Do Lists di docs/
Select-String -Path docs/*.md -Pattern "TODO|To-Do|Roadmap|Planned|Next Steps|- \[ \]"
```

---

## 5. Git Discipline & Living Documentation

- **Satu Branch Target:** Bekerja di `main` dengan atomic **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- **Commit Lokal:** Selalu commit perubahan yang sudah terverifikasi secara lokal.
- **Jangan `git push`:** Penyerahan `git push` ke remote sepenuhnya dilakukan oleh maintainer.
- **File yang Tidak Boleh Di-commit:** `.env`, token/kredensial, `data/`, `tmp-renders/`, `.agents/`, serta file scratch/mockup lokal kecuali diminta eksplisit.
- **Living Docs Mandate & Zero To-Do Lists:**
  - Setiap perubahan fitur, modul, skema, config, atau bugfix **wajib** memperbarui dokumen terkait di `docs/` (`STATE.md`, `CHANGELOG.md`, `ARCHITECTURE.md`, `GAME_DESIGN.md`).
  - **Dilarang** menuliskan `To-Do`, `Roadmap`, `Planned Features`, `Next Steps`, atau checklist `- [ ]` di dalam `docs/`.

---

## 6. Pitfall Lingkungan Windows

- **Shell PowerShell 5.1:** Tidak mendukung `&&` / `||` atau utilitas POSIX (`head -n`, `tail -n`, `grep`, `rm -rf`). Gunakan `;`, `$LASTEXITCODE`, `Select-String`, dan cmdlet PowerShell.
- **Native `@napi-rs/canvas`:** Render sekuensial wajib (lihat Bagian 2.4).
- **WebSocket Cloudflare Tunnel:** Idle connection diputus sekitar ~100 detik; pertahankan heartbeat ping/pong (`25s` server, `20s` client).
- **Localhost Reachability (Sandbox):** Server lokal untuk diakses browser/tunnel pengguna harus dijalankan di luar sandbox proses agent.
