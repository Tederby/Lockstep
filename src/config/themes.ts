import type { Faction, RoleId } from '../engine/types.js';

export interface RoleCopy {
  name: string;
  shortDesc: string;
  stepInstruction: string;
  badge: string;
}

export interface TaskTemplate {
  title: string;
  description: string;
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
    briefingTitle: string;
    roamingStepTitle: string;
    roamingPauseTitle: string;
    dayReportTitle: string;
    discussionVoteTitle: string;
    voteResultTitle: string;
    gameOverTitle: string;
    buttons: {
      checkRole: string;
      specialAction: string;
      viewMap: string;
      vote: string;
      readyToRoam: string;
      voteTransferHost: string;
      startGame: string;
      toggleSpectator: string;
      resetLobby: string;
      sessionSettings: string;
      devTest: string;
      nextPhase: string;
      gimmickGuide: string;
      tutorial: string;
    };
    normalTaskTemplates: TaskTemplate[];
    highRiskTaskTemplates: TaskTemplate[];
    anomalyWarning: (roomName: string, suspects: string[]) => string;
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
        winSubtext: 'Seluruh Devil berhasil diungkap dan diamankan dari manor.'
      },
      EVIL: {
        name: 'Devil',
        winHeadline: 'Kubu Devil Menang!',
        winSubtext: 'Manor jatuh ke tangan Devil. Tidak ada lagi yang mampu menyangkal jejak mereka.'
      }
    },
    roles: {
      civilian: {
        name: 'Tahanan',
        badge: 'Tahanan',
        shortDesc: 'Bertahan hidup, manfaatkan gimmick ruangan, selesaikan tugas enabler, dan bandingkan petunjuk 3 tingkat saat sidang.',
        stepInstruction: 'Pilih ruangan tujuan di dropdown papan kontrol (atau Diam di Tempat). Gunakan Aksi Khusus bila ingin mengatur target gimmick seperti Kotak Suara di Ruang Sidang.'
      },
      devil: {
        name: 'Devil',
        badge: 'Devil',
        shortDesc: 'Cek Radar Tugas Tinggi via Buka Peta, buntuti target 1 langkah, dan tekan Bunuh saat berada di ruangan yang sama dengan Tahanan.',
        stepInstruction: 'Buka Peta untuk cek Radar Tugas Tinggi. Pilih tujuan lewat dropdown, atau tekan Aksi Devil untuk Buntuti target (1 langkah) / Bunuh target yang sekamar.'
      }
    },
    ui: {
      unknownSilhouette: 'Sosok Tak Dikenal',
      dashboardTitle: 'LOCKSTEP • Papan Kontrol Manor',
      lobbyWaiting: 'Masuk ke Voice Channel biar otomatis ikut main. Host mengatur opsi lalu tekan Mulai!',
      briefingTitle: 'Rapat Awal • Koordinasi di Ruang Sidang',
      roamingStepTitle: 'Fase Roaming • Semua Mic Di-Mute',
      roamingPauseTitle: 'Menyusun Jejak Langkah...',
      dayReportTitle: 'Laporan Sidang • Temuan & Anomali',
      discussionVoteTitle: 'Diskusi & Voting Anonim',
      voteResultTitle: 'Putusan Sidang',
      gameOverTitle: 'Permainan Selesai',
      buttons: {
        checkRole: 'Cek Identitas',
        specialAction: 'Aksi Devil',
        viewMap: 'Buka Peta',
        vote: 'Voting Anonim',
        readyToRoam: 'Selesai Rapat',
        voteTransferHost: 'Vote Ganti Host',
        startGame: 'Mulai Game',
        toggleSpectator: 'Mode Penonton',
        resetLobby: 'Buka Lobby Baru',
        sessionSettings: 'Pengaturan Sesi',
        devTest: 'Dev Test',
        nextPhase: 'Next Phase',
        gimmickGuide: 'Panduan Gimmick',
        tutorial: 'Tutorial'
      },
      normalTaskTemplates: [
        { title: 'Kalibrasi Sekring', description: 'Periksa panel daya agar lampu koridor tetap stabil.' },
        { title: 'Cek Kunci Gerbang', description: 'Pastikan tuas kunci darurat tidak diganjal dari dalam.' },
        { title: 'Cek Ventilasi', description: 'Tutup katup udara yang berbunyi sebelum alarm sektor aktif.' }
      ],
      highRiskTaskTemplates: [
        { title: 'Audit Arsip Utama', description: 'Tugas risiko tinggi: jejakmu terbaca di radar Devil, namun membuka petunjuk krusial.' },
        { title: 'Sinkron Sensor Inti', description: 'Tugas risiko tinggi: berpotensi menghentikan perburuan Devil atau mengungkap jejaknya.' },
        { title: 'Pindai Segel Manor', description: 'Tugas risiko tinggi: rawan disergap, tetapi memberi bukti perlintasan Devil.' }
      ],
      anomalyWarning: (roomName: string, suspects: string[]) =>
        `Anomali tugas gagal di **${roomName}** (Blackout aktif). Pemain di sekitar sektor mencurigakan: **${suspects.join(', ')}**.`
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
        winSubtext: 'Seluruh Devil berhasil diisolasi dari bangsal.'
      },
      EVIL: {
        name: 'Devil',
        winHeadline: 'Tim Devil Menang!',
        winSubtext: 'Bangsal berhasil dikuasai sepenuhnya oleh Devil.'
      }
    },
    roles: {
      civilian: {
        name: 'Pasien',
        badge: 'Pasien',
        shortDesc: 'Gunakan gimmick tiap ruangan, jalankan tugas enabler, dan bongkar kebohongan lewat jejak 3 tingkat.',
        stepInstruction: 'Pilih ruangan tujuan dari dropdown papan kontrol atau diam di tempat.'
      },
      devil: {
        name: 'Devil',
        badge: 'Devil',
        shortDesc: 'Cek Radar Tugas Tinggi via Buka Peta, buntuti target 1 langkah, dan tekan Bunuh saat sekamar dengan Pasien.',
        stepInstruction: 'Buka Peta untuk Radar Tugas Tinggi. Gunakan dropdown untuk bergerak atau Aksi Devil untuk Buntuti / Bunuh.'
      }
    },
    ui: {
      unknownSilhouette: 'Bayangan Asing',
      dashboardTitle: 'LOCKSTEP • Panel Bangsal Abu',
      lobbyWaiting: 'Gabung ke Voice Channel untuk daftar otomatis. Host mengatur sesi lalu mulai!',
      briefingTitle: 'Briefing Awal • Ruang Sidang Bangsal',
      roamingStepTitle: 'Fase Roaming • Mode Hening Aktif',
      roamingPauseTitle: 'Memproses Pergerakan...',
      dayReportTitle: 'Laporan Sidang Bangsal',
      discussionVoteTitle: 'Rapat & Voting Anonim',
      voteResultTitle: 'Hasil Putusan Sidang',
      gameOverTitle: 'Sesi Berakhir',
      buttons: {
        checkRole: 'Cek Identitas',
        specialAction: 'Aksi Devil',
        viewMap: 'Buka Peta',
        vote: 'Voting Anonim',
        readyToRoam: 'Selesai Rapat',
        voteTransferHost: 'Vote Ganti Host',
        startGame: 'Mulai Game',
        toggleSpectator: 'Mode Penonton',
        resetLobby: 'Buka Lobby Baru',
        sessionSettings: 'Pengaturan Sesi',
        devTest: 'Dev Test',
        nextPhase: 'Next Phase',
        gimmickGuide: 'Panduan Gimmick',
        tutorial: 'Tutorial'
      },
      normalTaskTemplates: [
        { title: 'Reset Generator', description: 'Stabilkan tegangan cadangan bangsal.' },
        { title: 'Cek Segel Pintu', description: 'Pastikan segel karantina sektor terkunci rapat.' },
        { title: 'Verifikasi Arsip', description: 'Cocokkan catatan jaga malam.' }
      ],
      highRiskTaskTemplates: [
        { title: 'Kalibrasi Sensor Inti', description: 'Tugas risiko tinggi: Devil mengetahui ruangan tugas ini.' },
        { title: 'Ekstrak Rekaman Pusat', description: 'Tugas risiko tinggi: rawan disergap, berhadiah petunjuk jalur Devil.' },
        { title: 'Audit Katup Utama', description: 'Tugas risiko tinggi: menghambat mode Buru Target Devil.' }
      ],
      anomalyWarning: (roomName: string, suspects: string[]) =>
        `Gangguan tugas di **${roomName}** (Blackout aktif). Nama terkait sektor: **${suspects.join(', ')}**.`
    }
  }
};

export function getTheme(themeId: string): ThemeDefinition {
  return THEMES[themeId] ?? THEMES['lockstep_manor']!;
}

export function listThemeIds(): string[] {
  return Object.keys(THEMES);
}
