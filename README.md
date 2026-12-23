# Lockstep

**Lockstep** adalah **Discord Bot + Mobile-First Web Companion (PWA)** bergenre *Voice-Chat-first Social Deduction* berbasis denah 3 lantai + area luar *Mahou Shoujo no Majo Saiban (Manosaba)*. Seluruh alur bermain berjalan dalam **1 channel Dashboard (`#papan-kontrol`)** dan dapat dimainkan bersama **Papan Web Interaktif (PWA)** dalam satu match yang sama.

---

## Fitur Utama (v2)

- **Hybrid Discord Bot + Interactive PWA (Single `main` Branch):**
  - Default **PWA aktif** dengan toggle Host per-match di Lobby (**`🌐 Mode PWA: ON/OFF`**) serta switch startup (`WEB_ENABLED=false` / `npm run start:bot`).
  - Pemain Discord dan pemain PWA bermain serentak pada satu `GameController` in-memory dengan proyeksi anti-cheat per pemain (`src/web/timelineProjector.ts`).
  - Papan Web menampilkan denah klik SVG (`roomPolygon`/`roomBounds`), pratinjau rute BFS, animasi pergerakan simultan **60fps**, **Last-Seen Trail** (`↗ Jejak L<n>`), **Saran Langkah Taktis** yang bisa diklik, kontrol gimmick/Devil penuh (termasuk Kill Pra-Kembali), modal ringkasan Sidang/Putusan/Game Over, dan Service Worker PWA.
  - Siap di-deploy sebagai **Frontend Vercel (`web/`) + Backend PC Lokal via Cloudflare Tunnel** dengan tautan token ephemeral pribadi.
- **Single-Channel Dashboard & 3-Floor Roaming Controls:**
  - Semua kontrol pemain terpusat di `#papan-kontrol`: 3 dropdown lantai (`1F` 17 ruang, `2F` 4 ruang, `B1F` 3 ruang) + tombol **`🧍 Diam`** 1-klik (`deferReply` ephemeral), **`🗺️ Buka Peta`**, **`🩸 Aksi Devil`**, **`Cek Identitas`**, dan **`Voting Anonim`**.
- **Host Lobby, Dev Test & Interactive Tutorial:**
  - Pemain pertama di VC otomatis menjadi **Host Lobby (`👑`)** dengan opsi **`Vote Ganti Host`**.
  - Mode **`🧪 Dev Test`** (`/lockstep dev-test`) mengisi kursi kosong dengan Bot AI heuristik dan mendukung switch pacing `Manual`/`Auto` secara live.
  - **`🎓 Tutorial`** (`/lockstep tutorial`) menyediakan latihan interaktif ephemeral 4-step untuk Tahanan & Devil tanpa perlu sesi aktif.
- **Multi-Step Roaming, 8 Gimmick Ruangan & 3-Tier Clues:**
  - 3–4 langkah Roaming dari `Ruang Sidang` (`f1_courtroom`) dengan **3-wave departure stagger** pada Langkah 1.
  - **8 Gimmick Ruangan** menggantikan role statis (Kotak Suara, Arsip Sensor, Klinik & Forensik, Insinerator, Sensor B1F, Sensor 1F, dan 2 Saklar Blackout).
  - **Clue 3 Tingkat:** `implicit_presence` (dinding solid indoor / Blackout), `implicit_count` (celah pintu), dan `explicit` (papasan langsung / ruangan akhir yang sama).
- **Devil Rework, Zero-Leak Step Advisor & Mayat Persisten:**
  - **Tick-0 same-room kill** (sebelum perpindahan BFS) termasuk jendela **Pre-Return Kill (`n + 1`)**, **1-step pure-movement Stalk** (`Buntuti`), kuota bersama 1 kill/siklus, saksi eksplisit (auto-alarm), teriakan ruangan sebelah, dan **Radar Tugas Tinggi**.
  - **Saran Langkah Taktis (`stepAdvisor.ts`)**: rekomendasi multi-opsi bebas bocor informasi (`💡 Saran: ON/OFF` di Lobby).
  - **Fresh-Only Corpse Emergency Return**: hanya korban siklus aktif yang memicu penarikan darurat ke `Ruang Sidang`; mayat siklus lama tetap dicatat untuk laporan akhir siklus.
- **Diegetic Gothic Folio & Personal Event Card (`@napi-rs/canvas`):**
  - Folio 3 lantai `1280×1024` WebP (`< 450 KB`) dan kartu event `760×340` WebP (`< 100 KB`), termasuk **Personal Event Card** kontekstual sebagai Embed #2.

---

## Prasyarat & Instalasi

- **Node.js** LTS (`v24.15.0` terverifikasi).
- **Discord Bot Application** dengan **Server Members Intent** aktif dan izin channel/thread/voice (`Manage Channels`, `Manage Threads`, `Create Private Threads`, `Send Messages in Threads`, `View Channels`, `Send Messages`, `Embed Links`, `Attach Files`, `Read Message History`, `Manage Messages`, `Connect`, `Speak`, `Mute Members`).

1. Install dependency backend & frontend:
   ```powershell
   npm install
   npm --prefix web install
   ```
2. Salin `.env.example` ke `.env`:
   ```env
   DISCORD_TOKEN=token_bot_discord_anda
   DISCORD_CLIENT_ID=client_id_aplikasi_anda
   DISCORD_GUILD_ID=

   # Web Companion (default aktif; set false untuk mode eksklusif bot)
   WEB_ENABLED=true
   WEB_PORT=3000
   WEB_PUBLIC_URL=http://localhost:3000
   WEB_FRONTEND_URL=
   ALLOWED_ORIGINS=
   ```
3. Build dan jalankan:
   ```powershell
   npm run build
   npm start              # Hybrid: Discord Bot + Papan Web (default)
   # atau:
   npm run start:bot      # Mode eksklusif Discord Bot (--bot-only)
   npm run web:dev        # Preview frontend offline di http://localhost:5173/?mock=1
   ```

### Menjalankan dengan Vercel + Cloudflare Tunnel
1. Deploy folder `web/` ke Vercel (Root Directory: `web`; otomatis menggunakan `web/vercel.json` dan menyalin denah `assets/maps/*.png` ke CDN).
2. Di PC lokal, jalankan `npm start` lalu buka tunnel:
   ```powershell
   cloudflared tunnel --url http://localhost:3000
   ```
3. Perbarui URL tunnel tanpa restart bot:
   ```text
   /lockstep web-url url:https://xxxx.trycloudflare.com frontend_url:https://nama-project.vercel.app
   ```

---

## Perintah Discord

- `/lockstep-setup` *(izin `Manage Channels`)* — membuat kategori khusus (`Ruang Sidang VC` + `#papan-kontrol`).
- `/lockstep lobby` — membuka/reset Lobby (Host/Admin, atau siapa saja jika belum ada sesi).
- `/lockstep tutorial` — latihan interaktif ephemeral Tahanan & Devil (terbuka untuk semua member).
- `/lockstep dev-test [players] [role] [pacing]` — mengaktifkan mode Dev Test dengan Bot AI heuristik.
- `/lockstep web-url <url> [frontend_url]` — memperbarui URL Cloudflare Tunnel & opsional URL Vercel saat runtime.
- `/lockstep sync-vc` — menyinkronkan ulang anggota VC ke Lobby.
- `/lockstep stop` — menghentikan sesi aktif, mengarsipkan thread, dan meng-unmute seluruh anggota VC.

---

## Verifikasi & Pengembangan

```powershell
npm run typecheck    # Strict TypeScript check (backend)
npm run web:typecheck # Strict TypeScript check (frontend web/)
npm run build        # Compile backend dist/ + Vite web/dist/
npm run build:bot    # Compile backend dist/ saja
npm test             # Seluruh test Vitest (engine, renderer, discord, web)
npm run test:render  # Render sample folio & event cards WebP ke tmp-renders/
npm run test:balance # Simulasi Monte Carlo 500 siklus x (3+1) langkah/cohort
```

Dokumentasi lengkap & panduan kontribusi:
- [CONTRIBUTING.md](CONTRIBUTING.md) *(panduan kontributor manusia & AI Agent Harness)*
- [AGENTS.md](AGENTS.md) *(kontrak ringkas AI Agent Harness)*
- [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/STATE.md](docs/STATE.md)
- [docs/CHANGELOG.md](docs/CHANGELOG.md)
