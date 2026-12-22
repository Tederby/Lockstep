# Lockstep

**Lockstep** adalah Discord Bot bergenre *Voice-Chat-first Social Deduction* yang terinspirasi dari topologi rumah tahanan *Mahou Shoujo no Majo Saiban (Manosaba)*. Alih-alih mengandalkan tebak-tebakan buta atau DM berantakan, Lockstep memadukan diskusi langsung di satu Voice Channel dengan **simulasi pergerakan graf per-tick yang deterministik**, **tugas selektif (Amber Flags)**, dan **peta rute asimetris pre-rendered** langsung dari satu Dashboard interaktif ramah mobile.

---

## Fitur Utama (MVP)

- **Single-Message Dashboard & Zero DMs:** Semua kontrol pemain (`Cek Role & Info`, `Aksi Malam`, `Lihat Peta & Log Pagi`, `Voting`) berada pada satu pesan Dashboard persisten. Tidak ada DM dan tidak ada slash command saat malam (mencegah indikator mengetik dan perpindahan channel di HP).
- **Kategori & Izin Fleksibel (`/lockstep-setup`):** Otomatis membuat 1 Kategori khusus berisi 1 Voice Channel, 1 Main Dashboard Text Channel, serta 2 Private Thread otomatis (**Ruang Gelap Pelaku** & **Ruang Arwah Makam**). Mendukung pembatasan ke role `member_role` tertentu (tersembunyi dari `@everyone`) atau terbuka langsung untuk `@everyone`.
- **Voice Channel Auto-Register & Auto Server-Mute:**
  - Saat `LOBBY`, pengguna yang masuk VC otomatis terdaftar sebagai pemain aktif (atau bisa toggle Mode Penonton).
  - Saat `NIGHT`, semua peserta VC di-mute otomatis; saat `DAY`, hanya pemain hidup yang di-unmute (pemain gugur & penonton yang baru masuk tetap di-mute).
  - Pemulihan unmute otomatis saat permainan selesai, dihentikan, atau bot menerima `SIGINT`/`SIGTERM`.
- **Simulasi Graf 3 Lantai Asli Manosaba & Discrete-Tick Deterministik (`src/engine/`):**
  - 32 node / 24 ruangan aktif lintas **B1F** (`Blok Sel`, `Insinerator`, `Sel Isolasi`), **Lantai 1** (`Lobi Utama`, `Lounge`, `R. Tamu`, `Klinik`, `Gudang Kecil`, `WWC`, `Halaman Dalam`, `R. Mandi`, `R. Makan`, `Dapur`, `R. Sidang`), **Area Luar** (`Halaman Depan`, `Gudang Luar`, `Sunroom`, `R. Api`, `R. Air`, `R. Tanah`), dan **Lantai 2** (`Aula 2F`, `R. Rekreasi`, `Atelier Noa`, `Perpustakaan`) terhubung lewat pintu, koridor keliling, dan 2 tangga antar-lantai.
  - Jalur selalu dihitung otomatis menggunakan rute terpendek (BFS).
  - **2 Jenis Clue:** **Eksplisit (*Terlihat*)** saat berpapasan atau melewati depan pintu ruangan (menampilkan **PFP Discord + Nama**), dan **Implisit (*Terdengar*)** khusus di dalam ruangan saat melewati koridor balik dinding tanpa pintu atau sektor Blackout (menampilkan **PFP siluet kosongan tanpa nama**, bertumpuk `×N` bila ada $\ge 2$ orang).
  - **Target-Intercept Kill:** Pelaku berjalan fisik melintasi graf ke ruang tujuan target sebelum menuju ruang alibi sehingga saksi di sepanjang jalur dapat melihat atau mendengarnya.
- **Selective Tasks & Amber Flags:** Hanya 40%–60% pemain kubu baik yang mendapat tugas tiap malam (menjaga *plausible deniability*). Tugas yang diabaikan tidak pernah membocorkan pelaku secara langsung, melainkan memicu **Sector Blackout** pada malam berikutnya.
- **Peta Folio 3 Lantai Diegetic Pre-Rendered (`@napi-rs/canvas`, WebP `< 100 KB`):** Seluruh buffer WebP bergaya *Diegetic Ink-on-Parchment* (3 lantai dalam 1 lembar investigasi, label ruangan dirender dinamis lewat kode di atas denah `assets/maps/{b1f,1f,2f}.png`, PFP Discord di-pre-fetch sekali saat game dimulai) dirender ke RAM saat transisi `Malam -> Pagi`:
  1. **Peta Publik:** Lokasi TKP silang tinta merah (`×`) & arsiran Anomali/Blackout tanpa rute pemain.
  2. **Peta Pribadi Kubu Baik:** Rute tinta merah tua + stempel tangga antar-lantai + PFP & Nama (Eksplisit) + siluet PFP kosongan (Implisit).
  3. **Peta Taktis Pelaku (*Cheat Sheet*):** Rute asli + posisi rekan, sapuan tinta merah saksi langsung vs kuning pudar saksi pendengaran, dan sapuan hijau verdigris pudar **Zona Alibi Aman** (ruangan dengan 0 pengunjung semalam).
- **4 Peran Inti Themeable (Non-Hardcoded):** Default tema `Lockstep — Prison Manor` (`Tahanan`, `Pelaku`, `Pengamat`, `Pengawal`) dan tema cadangan `Bangsal Abu` (`Pasien`, `Penyusup`, `Detektif`, `Medis`) yang dikonfigurasi penuh di `src/config/themes.ts`.

---

## Prasyarat

- **Node.js** LTS (terverifikasi pada Node `v24.15.0`)
- **Discord Bot Application** dari [Discord Developer Portal](https://discord.com/developers/applications)
  - Aktifkan **Server Members Intent** di tab *Bot*.
  - Undang bot ke server dengan scope `bot` + `applications.commands` dan izin:
    - `Manage Channels`
    - `Manage Threads` & `Create Private Threads` & `Send Messages in Threads`
    - `View Channels`, `Send Messages`, `Embed Links`, `Attach Files`, `Read Message History`, `Manage Messages`
    - `Connect`, `Speak`, `Mute Members`
  - **Catatan Operasional:** Tempatkan role bot di atas role pemain agar izin channel/voice konsisten. Jika auto-mute gagal untuk pemain tertentu karena izin, Dashboard menampilkan peringatan agar pemain melakukan self-mute manual. State match aktif disimpan di memori (MVP), sehingga jika proses bot di-restart mendadak di tengah permainan, jalankan `/lockstep stop` setelah bot menyala kembali untuk meng-unmute VC dan membuka lobby baru.

---

## Instalasi & Menjalankan Bot

1. **Install dependensi:**
   ```bash
   npm install
   ```

2. **Konfigurasi environment:**
   Salin `.env.example` menjadi `.env` lalu isi kredensial bot:
   ```env
   DISCORD_TOKEN=token_bot_discord_anda
   DISCORD_CLIENT_ID=client_id_aplikasi_anda

   # Opsional: isi ID server untuk registrasi slash command instan saat development
   DISCORD_GUILD_ID=

   # Opsional: path gambar peta dasar 1200x800 (fallback dark-blueprint dipakai otomatis jika file belum ada)
   LOCKSTEP_BASE_MAP_PATH=assets/map-base.png
   ```

3. **Jalankan dalam mode development:**
   ```bash
   npm run dev
   ```

4. **Atau build & jalankan produksi:**
   ```bash
   npm run build
   npm start
   ```

---

## Cara Setup & Bermain di Discord

1. Jalankan `/lockstep-setup` di server Discord Anda (memerlukan izin `Manage Channels`):
   - `member_role` *(opsional)*: pilih role Member agar kategori hanya terlihat oleh role tersebut dan tersembunyi dari `@everyone`. Kosongkan jika ingin terbuka untuk `@everyone`.
   - `category_name` *(opsional)*: nama kategori khusus (default: `LOCKSTEP • Prison Manor`).
2. Masuk ke Voice Channel **Ruang Sidang VC** dan buka channel teks **#papan-kontrol**.
3. Atur opsi di Dashboard Lobby (jumlah Pelaku, Malam 1 No-Kill, rasio tugas, durasi malam, tema) lalu tekan **Mulai Game** (minimal 4 pemain aktif, rekomendasi 6–10 pemain).
4. Selama permainan:
   - **Cek Role & Info:** bisa ditekan kapan saja sepanjang permainan.
   - **Aksi Malam:** pilih ruang standby, toggle tugas selektif (jika dapat), dan aksi peran dalam 1 panel ephemeral lalu tekan **Kunci & Kirim Aksi Malam**.
   - **Lihat Peta & Log Pagi:** tampilkan peta PNG pribadi + log perpapasan saat siang secara ephemeral.
   - **Voting:** pilih tersangka atau *Skip* (suara mayoritas langsung mengunci hasil).
5. Perintah utilitas tambahan:
   - `/lockstep lobby` — membuka/reset Lobby di Dashboard.
   - `/lockstep sync-vc` — menyinkronkan ulang daftar pemain Lobby dari anggota VC.
   - `/lockstep stop` — menghentikan sesi aktif, mengarsipkan thread, dan meng-unmute seluruh anggota VC.

---

## Kustomisasi Peta & Tema

- **Gambar Peta Dasar Kustom:** Letakkan gambar PNG beresolusi `1200x800` di `assets/map-base.png` (atau sesuaikan `LOCKSTEP_BASE_MAP_PATH`). Jika file tidak ada, renderer otomatis menggambar peta *dark-blueprint* sesuai koordinat JSON.
- **Topologi & Koordinat Ruangan:** Edit `src/config/map.json` (seluruh node dan edge divalidasi konektivitasnya secara otomatis saat startup).
- **Tema & Teks UI:** Edit atau tambah preset baru di `src/config/themes.ts`.

---

## Pengujian & Verifikasi Visual

```bash
# Type-check strict TypeScript
npm run typecheck

# Jalankan seluruh unit test deterministik (Vitest)
npm test

# Hasilkan sample folio WebP ke tmp-renders/ (public.webp, good_player.webp, evil_cheatsheet.webp)
npm run test:render

# Jalankan simulasi Monte Carlo (500 malam/cohort) untuk metrik balance spasial 6/8/10 pemain
npm run test:balance
```

---

## Struktur Proyek & Dokumentasi

```text
lockstep/
├── docs/                  # Living documentation (ARCHITECTURE, GAME_DESIGN, STATE, CHANGELOG)
├── src/
│   ├── config/            # map.json, mapLoader, themes, defaults
│   ├── engine/            # Pure deterministic state machine, BFS, tick simulation, tasks, intel
│   ├── renderer/          # @napi-rs/canvas base map, 3-layer overlay renderer, RAM cache
│   ├── discord/           # Setup command, permissions, VC mute manager, Dashboard, Private Threads
│   └── index.ts           # Entrypoint & graceful shutdown
└── tests/                 # Unit tests (engine, renderer, discord permissions)
```

Dokumentasi arsitektur dan spesifikasi lengkap tersedia di:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md)
- [docs/STATE.md](docs/STATE.md)
- [docs/CHANGELOG.md](docs/CHANGELOG.md)
