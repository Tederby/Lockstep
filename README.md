# Lockstep

**Lockstep** adalah Discord Bot bergenre *Voice-Chat-first Social Deduction* berbasis denah 3 lantai + area luar *Mahou Shoujo no Majo Saiban (Manosaba)*. Seluruh alur bermain — diskusi VC, dropdown tujuan 24 ruangan + `Diam di Tempat`, tombol `Aksi Khusus`, peta investigasi 3 lantai pre-rendered, dan kartu event sidang — terpusat dalam **1 channel Dashboard (`#papan-kontrol`)** agar nyaman di HP.

---

## Fitur Utama (v2)

- **Single-Channel Dashboard & Zero DMs:** Semua kontrol pemain (`ROAMING_DEST_SELECT`, `Hasil & Peta Pribadi`, `Aksi Khusus`, `Cek Identitas`, `Voting Anonim`) berjalan di satu pesan Dashboard persisten.
- **Host Lobby & AFK Transfer:** Pemain pertama di VC otomatis menjadi **Host Lobby (`👑`)**; pemain lain bisa memakai **`Vote Ganti Host`** jika Host AFK (admin `Manage Channels`/`Manage Guild` selalu bisa override).
- **Multi-Step Roaming dari `Ruang Sidang` (`f1_courtroom`):**
  - Dimulai dari **Rapat Awal (`BRIEFING_MEETING`)** di `Ruang Sidang`.
  - Lanjut **3–4 langkah Roaming** bergaya FNaF (*step-teleport* + jejak rute BFS terpendek) dengan **3-wave departure stagger** di Langkah 1.
  - Dropdown publik 25 opsi (`Diam di Tempat` + 24 ruangan) muncul langsung di Dashboard saat `ROAMING_STEP` dan otomatis dibersihkan saat jeda `ROAMING_PAUSE`.
- **Tanpa Role Khusus Statis — 8 Gimmick Ruangan:**
  - Semua pemain berstatus `Tahanan` atau `Devil`. Kemampuan khusus aktif otomatis dari ruangan yang ditempati (`Ruang Sidang` Kotak Suara, `Perpustakaan` Arsip Sensor, `Klinik` Perlindungan 1-step & Forensik, `Insinerator` Manipulasi/Cek Suhu, `Atelier Noa` Sensor B1F, `R. Rekreasi` Sensor 1F, `Gudang Luar`/`Sunroom` Saklar Blackout).
- **Sistem Clue 3 Tingkat:**
  - **Implisit Lv1 (`?`):** Khusus indoor di balik dinding solid (atau akibat Blackout) — hanya tahu ada/tidaknya orang.
  - **Implisit Lv2 (`×N`):** Melewati depan pintu ruangan — tahu jumlah orang tanpa nama.
  - **Eksplisit (PFP Discord + Nama):** Berpapasan langsung (`same_node`/`edge_swap`) atau mengakhiri langkah di ruangan yang sama.
- **Dual-Mode Devil, Multi-Devil & Mayat Persisten:**
  - **Kuota bersama 1 kill/siklus.** Mode **`Sergap Ruangan` (`ambush`)** gagal aman bila kosong/ramai (`>= 2` Good; rekan Devil tidak memblokir kill). Mode **`Buru Target` (`stalk`)** aktif mulai **Langkah 2** dengan konsensus BFS terdekat.
  - Jika ada **2+ Devil**, bot otomatis membuat Private Thread **`Devil — Ruang Gelap`** (terbuka saat Roaming, terkunci saat Rapat) dan menampilkan rencana rekan secara live di panel `Aksi Khusus`.
  - Mayat tetap di TKP sampai ditemukan (*Opsi A2*: bila belum ditemukan, rapat hanya menyebut korban hilang di lantai terakhirnya). Setelah disidangkan, TKP aktif kembali untuk investigasi forensik atau manipulasi Devil.
- **Tugas Enabler (Normal & Risiko Tinggi):** Devil melihat ruangan Tugas Risiko Tinggi lewat **Radar**. Menyelesaikan Tugas Risiko Tinggi mengungkap jejak Devil atau memblokir mode `Buru Target`; mengabaikan tugas memicu Blackout + anomali ambigu.
- **Kartu Event & Folio Diegetic WebP (`@napi-rs/canvas`):** Folio 3 lantai `1280×968` (`< 90 KB`) dan kartu event `760×340` (`< 25 KB`) bergaya *Diegetic Ink-on-Parchment* di-pre-render ke RAM sebelum unmute VC.
- **Voting Anonim, Jeda Putusan & Auto-Unmute Restart:** Voting menampilkan tally anonim diikuti jeda `VOTE_RESULT` (role reveal hanya saat `GAME_OVER`). Saat startup, bot otomatis meng-unmute seluruh VC guild terdaftar di `data/guilds.json`.

---

## Prasyarat & Instalasi

- **Node.js** LTS (`v24.15.0` terverifikasi).
- **Discord Bot Application** dengan **Server Members Intent** aktif dan izin channel/thread/voice (`Manage Channels`, `Manage Threads`, `Create Private Threads`, `Send Messages in Threads`, `View Channels`, `Send Messages`, `Embed Links`, `Attach Files`, `Read Message History`, `Manage Messages`, `Connect`, `Speak`, `Mute Members`).

1. `npm install`
2. Salin `.env.example` ke `.env`:
   ```env
   DISCORD_TOKEN=token_bot_discord_anda
   DISCORD_CLIENT_ID=client_id_aplikasi_anda
   DISCORD_GUILD_ID=
   ```
3. Jalankan `npm run dev` (atau `npm run build` lalu `npm start`).

---

## Perintah Discord

- `/lockstep-setup` *(izin `Manage Channels`)* — membuat kategori khusus (`Ruang Sidang VC` + `#papan-kontrol`). Mendukung opsi `member_role` (sembunyikan dari `@everyone`) dan `category_name`.
- `/lockstep lobby` — membuka/reset Lobby (Host/Admin, atau siapa saja jika belum ada sesi).
- `/lockstep sync-vc` — menyinkronkan ulang anggota VC ke Lobby (Host/Admin).
- `/lockstep stop` — menghentikan sesi aktif, mengarsipkan thread, dan meng-unmute seluruh anggota VC (Host/Admin).

---

## Verifikasi & Pengembangan

```bash
npm run typecheck    # Strict TypeScript check
npm run build        # Compile ke dist/
npm test             # Seluruh test Vitest (engine, renderer, discord)
npm run test:render  # Render sample folio & event cards WebP ke tmp-renders/
npm run test:balance # Simulasi Monte Carlo 500 siklus x 3 langkah/cohort
```

Dokumentasi lengkap:
- [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/STATE.md](docs/STATE.md)
- [docs/CHANGELOG.md](docs/CHANGELOG.md)
