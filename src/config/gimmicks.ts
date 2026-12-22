import type { FloorId } from '../engine/types.js';

export type RoomGimmickId =
  | 'vote_box'
  | 'traffic_archive'
  | 'clinic_ward'
  | 'incinerator_furnace'
  | 'sensor_b1f'
  | 'sensor_1f'
  | 'sector_breaker_west'
  | 'sector_breaker_north';

export interface RoomGimmickDef {
  roomId: string;
  id: RoomGimmickId;
  name: string;
  shortDesc: string;
  dropdownHint: string;
  needsPlayerTarget?: boolean;
  needsRoomTarget?: boolean;
  monitoredFloor?: FloorId;
}

/**
 * Pure catalog of interactive Room Gimmicks for Lockstep v2.
 * Static player roles (analyst/medic) are replaced by these location-based abilities:
 * anyone who ends a roaming step in a room automatically triggers its gimmick.
 */
export const ROOM_GIMMICKS: Record<string, RoomGimmickDef> = {
  f1_courtroom: {
    roomId: 'f1_courtroom',
    id: 'vote_box',
    name: 'Kotak Suara Sidang',
    shortDesc: 'Cek siapa yang di-vote oleh 1 pemain pada rapat terakhir (pilih target via Aksi Khusus).',
    dropdownHint: '✨ Kotak Suara: cek vote 1 pemain rapat lalu',
    needsPlayerTarget: true
  },
  f2_library: {
    roomId: 'f2_library',
    id: 'traffic_archive',
    name: 'Arsip Sensor Manor',
    shortDesc: 'Menampilkan 1 ruangan dengan lalu-lintas perlintasan tertinggi pada langkah sebelumnya.',
    dropdownHint: '✨ Arsip Sensor: cek ruang paling ramai langkah lalu'
  },
  f1_infirmary: {
    roomId: 'f1_infirmary',
    id: 'clinic_ward',
    name: 'Ruang Medis & Forensik',
    shortDesc: 'Memberi perlindungan 1 langkah dari eliminasi Devil selama berakhir di Klinik + cek forensik mayat.',
    dropdownHint: '🛡️ Kebal kill langkah ini + cek forensik mayat'
  },
  b1f_incinerator: {
    roomId: 'b1f_incinerator',
    id: 'incinerator_furnace',
    name: 'Tungku Insinerator',
    shortDesc: 'Devil dapat mendinginkan suhu mayat siklus ini; Manusia dapat mengecek apakah tungku baru dipakai.',
    dropdownHint: '🔥 Cek abu (Good) / dinginkan mayat (Devil)'
  },
  f2_atelier: {
    roomId: 'f2_atelier',
    id: 'sensor_b1f',
    name: 'Pemantau Lantai B1F',
    shortDesc: 'Menampilkan jumlah total pemain hidup (tanpa nama) di lantai B1F pada akhir langkah.',
    dropdownHint: '📡 Sensor B1F: cek jumlah orang hidup di B1F',
    monitoredFloor: 'B1F'
  },
  f2_recreation: {
    roomId: 'f2_recreation',
    id: 'sensor_1f',
    name: 'Pemantau Lantai 1F',
    shortDesc: 'Menampilkan jumlah total pemain hidup (tanpa nama) di lantai 1F pada akhir langkah.',
    dropdownHint: '📡 Sensor 1F: cek jumlah orang hidup di 1F',
    monitoredFloor: '1F'
  },
  ext_warehouse: {
    roomId: 'ext_warehouse',
    id: 'sector_breaker_west',
    name: 'Saklar Sektor Barat',
    shortDesc: 'Manusia memulihkan 1 sektor Blackout; Devil memicu Blackout di 1 ruangan untuk langkah berikutnya.',
    dropdownHint: '⚡ Saklar Barat: pulihkan (Good) / Blackout (Devil)',
    needsRoomTarget: true
  },
  ext_sunroom: {
    roomId: 'ext_sunroom',
    id: 'sector_breaker_north',
    name: 'Saklar Sektor Utara',
    shortDesc: 'Manusia memulihkan 1 sektor Blackout; Devil memicu Blackout di 1 ruangan untuk langkah berikutnya.',
    dropdownHint: '⚡ Saklar Utara: pulihkan (Good) / Blackout (Devil)',
    needsRoomTarget: true
  }
};

export function getRoomGimmick(roomId: string): RoomGimmickDef | undefined {
  return ROOM_GIMMICKS[roomId];
}

export function listRoomGimmicks(): RoomGimmickDef[] {
  return Object.values(ROOM_GIMMICKS);
}
