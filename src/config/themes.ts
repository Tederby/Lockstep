import type { Faction, RoleId } from '../engine/types.js';

export interface RoleCopy {
  name: string;
  shortDesc: string;
  nightInstruction: string;
  badge: string;
}

export interface ThemeDefinition {
  id: string;
  title: string;
  subtitle: string;
  factions: Record<Faction, { name: string; winHeadline: string; winSubtext: string }>;
  roles: Record<RoleId, RoleCopy>;
  ui: {
    unknownSilhouette: string;
    dashboardTitle: string;
    lobbyWaiting: string;
    nightPrepTitle: string;
    nightActionTitle: string;
    dayReportTitle: string;
    discussionVoteTitle: string;
    gameOverTitle: string;
    buttons: {
      checkRole: string;
      nightAction: string;
      viewMorningMap: string;
      vote: string;
      startGame: string;
      toggleSpectator: string;
      resetLobby: string;
    };
    taskTemplates: Array<{ title: string; description: string }>;
    anomalyWarning: (roomName: string) => string;
    adjacentFootstepsFound: (roomNames: string[]) => string;
    adjacentFootstepsQuiet: string;
  };
}

export const THEMES: Record<string, ThemeDefinition> = {
  lockstep_manor: {
    id: 'lockstep_manor',
    title: 'LOCKSTEP — Prison Manor',
    subtitle: 'Deduksi Spasial • Voice-Chat First',
    factions: {
      GOOD: {
        name: 'Tahanan',
        winHeadline: 'Kubu Tahanan Menang!',
        winSubtext: 'Semua Pelaku berhasil diungkap dan diamankan.'
      },
      EVIL: {
        name: 'Pelaku',
        winHeadline: 'Kubu Pelaku Menang!',
        winSubtext: 'Manor jatuh ke tangan Pelaku. Tidak ada lagi yang bisa membantah mereka.'
      }
    },
    roles: {
      civilian: {
        name: 'Tahanan',
        badge: 'Tahanan',
        shortDesc: 'Bertahan hidup, selesaikan tugas kalau dapat, dan cocokkan jejak peta tiap pagi.',
        nightInstruction: 'Pilih ruang standby malam ini. Kalau dapat tugas di ruang tertentu, kamu bisa mampir untuk menyelesaikannya.'
      },
      killer: {
        name: 'Pelaku',
        badge: 'Pelaku',
        shortDesc: 'Eliminasi Tahanan dengan mencegat ruang tujuan mereka, lalu pakai peta taktis buat menyusun alibi.',
        nightInstruction: 'Pilih target eliminasi dan ruang standby alibimu. Kamu akan berjalan fisik ke ruang tujuan target sebelum kembali ke ruang standby.'
      },
      analyst: {
        name: 'Pengamat',
        badge: 'Pengamat',
        shortDesc: 'Pantau 1 ruangan atau 1 pemain setiap malam untuk membaca jejak pergerakan objektif.',
        nightInstruction: 'Pilih ruang standby, lalu pilih pantau 1 ruangan (lihat siapa yang melintas) ATAU 1 pemain (lihat jejak ruangannya).'
      },
      medic: {
        name: 'Pengawal',
        badge: 'Pengawal',
        shortDesc: 'Lindungi 1 pemain dari eliminasi malam itu (tidak bisa lindungi orang yang sama 2 malam berturut-turut).',
        nightInstruction: 'Pilih ruang standby dan tentukan 1 pemain yang ingin kamu lindungi malam ini.'
      }
    },
    ui: {
      unknownSilhouette: 'Sosok Tak Dikenal',
      dashboardTitle: 'LOCKSTEP • Papan Kontrol Manor',
      lobbyWaiting: 'Masuk ke Voice Channel biar otomatis ikut main. Atur opsi di bawah lalu tekan Mulai!',
      nightPrepTitle: 'Malam 1 • Persiapan & Penempatan Awal',
      nightActionTitle: 'Fase Malam • Semua Mic Di-Mute',
      dayReportTitle: 'Laporan Pagi • Peta & Kejadian Semalam',
      discussionVoteTitle: 'Diskusi & Voting Siang',
      gameOverTitle: 'Permainan Selesai',
      buttons: {
        checkRole: 'Cek Role & Info',
        nightAction: 'Aksi Malam',
        viewMorningMap: 'Lihat Peta & Log Pagi',
        vote: 'Voting',
        startGame: 'Mulai Game',
        toggleSpectator: 'Mode Penonton',
        resetLobby: 'Buka Lobby Baru'
      },
      taskTemplates: [
        { title: 'Kalibrasi Sekring', description: 'Periksa panel daya di sektor ini biar lampu koridor tetap stabil.' },
        { title: 'Cek Kunci Gerbang', description: 'Pastikan tuas kunci darurat tidak diganjal dari dalam.' },
        { title: 'Audit Log Kamera', description: 'Sinkronkan ulang stempel waktu sensor lokal.' },
        { title: 'Cek Ventilasi', description: 'Tutup katup udara yang bunyi sebelum alarm sektor aktif.' }
      ],
      anomalyWarning: (roomName: string) =>
        `Anomali sistem terdeteksi di **${roomName}** — sektor ini akan mengalami *Blackout* pada malam berikutnya.`,
      adjacentFootstepsFound: (roomNames: string[]) =>
        `Saat selesai tugas, kamu mendengar langkah kaki samar di sekitar: **${roomNames.join(', ')}**.`,
      adjacentFootstepsQuiet: 'Saat selesai tugas, semua ruangan di sebelahmu terdengar sepi.'
    }
  },
  ashen_ward: {
    id: 'ashen_ward',
    title: 'LOCKSTEP — Bangsal Abu',
    subtitle: 'Karantina Tertutup • Voice-Chat First',
    factions: {
      GOOD: {
        name: 'Pasien',
        winHeadline: 'Tim Pasien Menang!',
        winSubtext: 'Seluruh Penyusup berhasil diisolasi dari bangsal.'
      },
      EVIL: {
        name: 'Penyusup',
        winHeadline: 'Tim Penyusup Menang!',
        winSubtext: 'Bangsal berhasil dikuasai sepenuhnya oleh Penyusup.'
      }
    },
    roles: {
      civilian: {
        name: 'Pasien',
        badge: 'Pasien',
        shortDesc: 'Ikuti protokol bangsal, jalankan tugas selektif, dan bongkar kebohongan lewat rute pagi.',
        nightInstruction: 'Pilih ruang istirahat malam ini dan selesaikan tugas kalau kebagian.'
      },
      killer: {
        name: 'Penyusup',
        badge: 'Penyusup',
        shortDesc: 'Cegat target di ruang tujuan mereka dan manfaatkan peta taktis untuk menutupi jejak.',
        nightInstruction: 'Pilih target dan ruang alibi. Rute fisikmu bisa terlihat saksi di sepanjang koridor.'
      },
      analyst: {
        name: 'Detektif',
        badge: 'Detektif',
        shortDesc: 'Lacak 1 ruangan atau 1 pemain setiap malam untuk data pergerakan akurat.',
        nightInstruction: 'Pilih ruang standby dan target pemantauan (ruangan atau pemain).'
      },
      medic: {
        name: 'Medis',
        badge: 'Medis',
        shortDesc: 'Berikan perlindungan darurat ke 1 pemain tiap malam (tidak boleh sama 2 malam berurutan).',
        nightInstruction: 'Pilih ruang standby dan pasien yang mau kamu lindungi malam ini.'
      }
    },
    ui: {
      unknownSilhouette: 'Bayangan Asing',
      dashboardTitle: 'LOCKSTEP • Panel Bangsal Abu',
      lobbyWaiting: 'Gabung ke Voice Channel untuk daftar otomatis. Atur konfigurasi lalu mulai sesi!',
      nightPrepTitle: 'Malam 1 • Penempatan Awal Bangsal',
      nightActionTitle: 'Fase Malam • Mode Hening Aktif',
      dayReportTitle: 'Laporan Pagi • Hasil Simulasi Semalam',
      discussionVoteTitle: 'Rapat Siang & Pemungutan Suara',
      gameOverTitle: 'Sesi Berakhir',
      buttons: {
        checkRole: 'Cek Role & Info',
        nightAction: 'Aksi Malam',
        viewMorningMap: 'Lihat Peta & Log Pagi',
        vote: 'Voting',
        startGame: 'Mulai Game',
        toggleSpectator: 'Mode Penonton',
        resetLobby: 'Buka Lobby Baru'
      },
      taskTemplates: [
        { title: 'Reset Generator', description: 'Stabilkan tegangan cadangan bangsal.' },
        { title: 'Cek Segel Pintu', description: 'Pastikan segel karantina sektor terkunci rapat.' },
        { title: 'Kalibrasi Sensor', description: 'Sinkronkan sensor gerak di sudut ruangan.' },
        { title: 'Verifikasi Arsip', description: 'Cocokkan catatan jaga malam.' }
      ],
      anomalyWarning: (roomName: string) =>
        `Gangguan daya tercatat di **${roomName}** — sektor ini akan masuk mode *Blackout* malam depan.`,
      adjacentFootstepsFound: (roomNames: string[]) =>
        `Selesai tugas, terdengar suara langkah di sekitar: **${roomNames.join(', ')}**.`,
      adjacentFootstepsQuiet: 'Selesai tugas, area ruangan sebelah terasa benar-benar sunyi.'
    }
  }
};

export function getTheme(themeId: string): ThemeDefinition {
  return THEMES[themeId] ?? THEMES['lockstep_manor']!;
}

export function listThemeIds(): string[] {
  return Object.keys(THEMES);
}
