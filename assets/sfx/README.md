# Lockstep Voice SFX Assets (`assets/sfx/`)

Bot memutar sound effect indikator fase langsung di Voice Channel menggunakan `VoiceSoundManager` (`src/discord/soundManager.ts`).

- **Format didukung:** `.ogg` (Opus — prioritas tertinggi), `.mp3`, `.wav`.
- **Fallback otomatis:** Jika file kustom belum ada, bot otomatis memutar audio sintesis gothic PCM bawaan sehingga fitur tetap langsung berfungsi tanpa file tambahan.
- **Durasi ideal:** `0.5 – 3.0 detik`, volume moderat agar tidak mengagetkan pemain di VC.

## Daftar Nama File yang Diperlukan

| Nama File (tanpa ekstensi) | Kapan Diputar | Gaya Audio yang Disarankan |
| :--- | :--- | :--- |
| `briefing` | Game dimulai (`BRIEFING_MEETING`) | Dentang lonceng manor gothic dalam (~1.5–2.5 detik) |
| `roaming_start` | Masuk fase Roaming siklus baru (Langkah 1, mic mute) | Bunyi kunci/pintu berat atau chime rendah (~1–1.5 detik) |
| `roaming_step` | Ganti langkah Roaming (L2, L3, dst.) | Chime jam saku / lonceng tipis singkat (~0.5–1 detik) |
| `footstep` | Langkah Roaming selesai dan masuk jeda (`ROAMING_PAUSE`) | Derap langkah kaki di lorong manor (~1–2 detik) |
| `corpse_found` | Kembali ke sidang karena mayat ditemukan | Dentang lonceng darurat tegang / disonan (~2 detik) |
| `day_report` | Kembali ke sidang tanpa penemuan mayat | Lonceng pembuka sidang yang jelas (~1–1.5 detik) |
| `vote_open` | Voting anonim dibuka (`DISCUSSION_VOTE`) | Ping lonceng ruang sidang halus dua kali (~0.8–1.2 detik) |
| `vote_verdict` | Hasil voting diumumkan (`VOTE_RESULT`) | Dua ketukan palu sidang kayu / *gavel* (~0.8–1.2 detik) |
| `gameover_good` | Kubu Tahanan / Pasien menang (`GAME_OVER`) | Akor mayor hangat penutup (~2–3 detik) |
| `gameover_evil` | Kubu Devil menang (`GAME_OVER`) | Akor minor / gelap mencekam penutup (~2–3 detik) |

Contoh penempatan: `assets/sfx/briefing.mp3` atau `assets/sfx/vote_verdict.ogg`.
