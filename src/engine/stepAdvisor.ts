import { ROOM_GIMMICKS } from '../config/gimmicks.js';
import { getKillableGoodTargetsInRoom } from './gameState.js';
import { getNodeMap } from './graph.js';
import type { GameState, MapDefinition } from './types.js';

export type RecommendationCategory =
  | 'objective'
  | 'intel'
  | 'safe'
  | 'hunt'
  | 'sabotage'
  | 'alibi';

export interface StepRecommendation {
  category: RecommendationCategory;
  badge: string;
  roomId?: string;
  actionHint: string;
  reason: string;
}

export interface StepAdvisorOptions {
  /** True during the final-step `ROAMING_PAUSE` right before Forced Return (`n + 1`). */
  isPreReturnPause?: boolean;
}

const GOOD_ALIBI_ROOMS = [
  'f1_entrance_hall',
  'f1_lounge',
  'f2_hall',
  'f1_dining_hall',
  'f1_parlor'
] as const;

const DEVIL_ALIBI_ROOMS = [
  'f1_lounge',
  'f1_dining_hall',
  'f2_library',
  'f2_atelier',
  'f1_parlor',
  'f1_entrance_hall'
] as const;

const BREAKER_ROOMS = ['ext_warehouse', 'ext_sunroom'] as const;

/**
 * Pure FNV-1a 32-bit hash for deterministic per-player tie-breaking.
 * Uses ONLY public context + the requesting player's ID so recommendations
 * naturally diversify across players with ZERO cross-player information leakage.
 */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function deterministicPick<T>(items: readonly T[], key: string): T | undefined {
  if (items.length === 0) return undefined;
  return items[fnv1a32(key) % items.length];
}

function formatRoomName(map: MapDefinition, roomId: string): string {
  const node = getNodeMap(map).get(roomId);
  return node?.name ?? roomId;
}

/**
 * Computes up to 3 distinct, reasoned tactical step recommendations for an alive player.
 *
 * STRICT ZERO-LEAK INVARIANT:
 * - NEVER reads `state.stepIntents` (live choices of other players).
 * - NEVER reads other Good players' tasks or hidden player positions.
 * - Reads ONLY public match state plus the requesting player's own legal intel
 *   (`ownTask`, own `GoodStepIntel` / `DevilStepIntel`, own-room killable targets for Devil).
 */
export function getStepRecommendationsForPlayer(
  state: GameState,
  map: MapDefinition,
  playerId: string,
  options: StepAdvisorOptions = {}
): StepRecommendation[] {
  const player = state.players[playerId];
  if (!player || !player.alive || player.spectator || !player.faction) {
    return [];
  }

  const isPreReturnPause = Boolean(options.isPreReturnPause);
  const selectableIds = map.nodes.filter((n) => n.selectable !== false).map((n) => n.id);
  const selectableSet = new Set(selectableIds);
  const seedBase = `${state.config.seed ?? 0}:${state.cycle}:${state.step}:${playerId}`;

  // Publicly known active TKP revisit rooms (only already-discovered corpses!)
  const publicUninvestigatedTkpRooms = state.corpses
    .filter(
      (c) =>
        c.discovered &&
        c.tkpRevisitActive &&
        !c.investigatedByIds.includes(playerId) &&
        selectableSet.has(c.roomId)
    )
    .map((c) => c.roomId);
  const hasPublicColdCorpse = state.corpses.some(
    (c) => c.discovered && c.bodyTemperature === 'cold'
  );
  const validBreakers = BREAKER_ROOMS.filter((id) => selectableSet.has(id));

  // ==========================================
  // GOOD (TAHANAN) — Objektif / Intel / Aman
  // ==========================================
  if (player.faction === 'GOOD') {
    // Good has no roaming action during Pre-Return Forced Return pause
    if (isPreReturnPause) return [];

    const recs: StepRecommendation[] = [];
    const usedRooms = new Set<string>();
    const ownTask = state.cycleTasks[playerId];
    const ownIntel = state.lastStepResult?.goodIntelByPlayer[playerId];

    // 1. OBJEKTIF
    if (ownTask && !ownTask.completed && selectableSet.has(ownTask.roomId)) {
      const rName = formatRoomName(map, ownTask.roomId);
      const isStay = ownTask.roomId === player.currentRoom;
      recs.push({
        category: 'objective',
        badge: '🔧 Objektif',
        roomId: ownTask.roomId,
        actionHint: isStay ? `Diam di ${rName}` : rName,
        reason:
          ownTask.risk === 'high'
            ? `Selesaikan Tugas Risiko Tinggi "${ownTask.taskTitle}" (waspada Radar Devil)`
            : `Selesaikan tugas "${ownTask.taskTitle}" otomatis`
      });
      usedRooms.add(ownTask.roomId);
    } else if (publicUninvestigatedTkpRooms.length > 0) {
      const tkpRoom = deterministicPick(publicUninvestigatedTkpRooms, `${seedBase}:good_tkp`)!;
      recs.push({
        category: 'objective',
        badge: '🔧 Objektif',
        roomId: tkpRoom,
        actionHint: formatRoomName(map, tkpRoom),
        reason: 'Revisit TKP aktif untuk mendapat petunjuk lantai kabur Devil'
      });
      usedRooms.add(tkpRoom);
    } else if (state.activeBlackoutNodeIds.length > 0 && validBreakers.length > 0) {
      const breaker = deterministicPick(validBreakers, `${seedBase}:good_breaker`)!;
      recs.push({
        category: 'objective',
        badge: '🔧 Objektif',
        roomId: breaker,
        actionHint: formatRoomName(map, breaker),
        reason: 'Pulihkan 1 sektor Blackout lewat Saklar Sektor'
      });
      usedRooms.add(breaker);
    }

    // 2. INTEL (Contextual Room Gimmicks, diversified per-player)
    interface IntelCandidate {
      roomId: string;
      tier: number;
      reason: string;
    }
    const intelPool: IntelCandidate[] = [];
    if (selectableSet.has('f2_atelier')) {
      intelPool.push({
        roomId: 'f2_atelier',
        tier: 2,
        reason: 'Sensor B1F: cek jumlah orang hidup di lantai bawah'
      });
    }
    if (selectableSet.has('f2_recreation')) {
      intelPool.push({
        roomId: 'f2_recreation',
        tier: 2,
        reason: 'Sensor 1F: cek jumlah orang hidup di lantai satu'
      });
    }
    if (selectableSet.has('f2_library') && state.step >= 1) {
      intelPool.push({
        roomId: 'f2_library',
        tier: 2,
        reason: 'Arsip Sensor: lihat ruangan paling ramai langkah lalu'
      });
    }
    if (selectableSet.has('f1_courtroom') && state.cycle >= 2) {
      intelPool.push({
        roomId: 'f1_courtroom',
        tier: 1,
        reason: 'Kotak Suara: cek siapa yang di-vote 1 pemain di rapat lalu'
      });
    }
    if (selectableSet.has('b1f_incinerator')) {
      intelPool.push({
        roomId: 'b1f_incinerator',
        tier: hasPublicColdCorpse ? 1 : 3,
        reason: 'Cek abu tungku apakah Devil mendinginkan mayat siklus ini'
      });
    }

    const filteredIntel = intelPool.filter(
      (c) => !usedRooms.has(c.roomId) && c.roomId !== player.currentRoom
    );
    const effectiveIntel =
      filteredIntel.length > 0 ? filteredIntel : intelPool.filter((c) => !usedRooms.has(c.roomId));
    if (effectiveIntel.length > 0) {
      const bestTier = Math.min(...effectiveIntel.map((c) => c.tier));
      const topTier = effectiveIntel.filter((c) => c.tier === bestTier);
      const picked = deterministicPick(topTier, `${seedBase}:good_intel`)!;
      recs.push({
        category: 'intel',
        badge: '📡 Intel',
        roomId: picked.roomId,
        actionHint: formatRoomName(map, picked.roomId),
        reason: picked.reason
      });
      usedRooms.add(picked.roomId);
    }

    // 3. AMAN / ALIBI (Balance Klinik safety with central alibi rooms to avoid everyone piling into Klinik)
    const heardScream = (ownIntel?.murderScreams?.length ?? 0) > 0;
    const feelsIsolated = Boolean(ownIntel && ownIntel.sightings.length === 0);
    const highRiskPressure = Boolean(ownTask && !ownTask.completed && ownTask.risk === 'high');
    const clinicAvailable = selectableSet.has('f1_infirmary') && !usedRooms.has('f1_infirmary');
    const alibiPool = GOOD_ALIBI_ROOMS.filter(
      (id) => selectableSet.has(id) && !usedRooms.has(id) && id !== player.currentRoom
    );

    const preferClinic =
      clinicAvailable &&
      (heardScream ||
        feelsIsolated ||
        highRiskPressure ||
        fnv1a32(`${seedBase}:clinic_bias`) % 3 === 0);

    if (preferClinic) {
      const isStay = player.currentRoom === 'f1_infirmary';
      recs.push({
        category: 'safe',
        badge: '🛡️ Aman',
        roomId: 'f1_infirmary',
        actionHint: isStay ? 'Diam di Klinik (1F)' : formatRoomName(map, 'f1_infirmary'),
        reason: heardScream
          ? 'Ada teriakan di dekatmu — Klinik kebal kill 1 langkah + cek forensik'
          : 'Zona kebal kill 1 langkah + cek forensik mayat'
      });
      usedRooms.add('f1_infirmary');
    } else if (alibiPool.length > 0) {
      const alibiRoom = deterministicPick(alibiPool, `${seedBase}:good_alibi`)!;
      recs.push({
        category: 'safe',
        badge: '🛡️ Alibi',
        roomId: alibiRoom,
        actionHint: formatRoomName(map, alibiRoom),
        reason: 'Jalur strategis untuk mencari saksi alibi agar tidak sendirian'
      });
      usedRooms.add(alibiRoom);
    } else if (clinicAvailable) {
      recs.push({
        category: 'safe',
        badge: '🛡️ Aman',
        roomId: 'f1_infirmary',
        actionHint: formatRoomName(map, 'f1_infirmary'),
        reason: 'Zona kebal kill 1 langkah + cek forensik mayat'
      });
    }

    return recs;
  }

  // ==========================================
  // DEVIL (EVIL) — Eksekusi/Buru / Sabotase / Alibi
  // ==========================================
  const recs: StepRecommendation[] = [];
  const usedRooms = new Set<string>();
  const devilIntel = state.lastStepResult?.devilIntelByPlayer[playerId];
  const teammateRooms = new Set((devilIntel?.teammates ?? []).map((t) => t.endRoomId));

  // Legal Devil Radar (High-Risk Tasks) — identical to what Devil sees on Step-0 & step maps
  const highRiskRooms = devilIntel
    ? devilIntel.highRiskTaskRoomIds
    : Object.values(state.cycleTasks)
        .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
        .map((t) => t.roomId);
  const huntableHighRisk = highRiskRooms.filter(
    (id) => selectableSet.has(id) && id !== 'f1_infirmary' && id !== player.currentRoom
  );
  const soloScentRooms = (devilIntel?.previousStepSoloRooms ?? state.previousStepSoloRooms).filter(
    (id) => selectableSet.has(id) && id !== 'f1_infirmary' && id !== player.currentRoom
  );
  const safeAlibiRooms = (devilIntel?.safeAlibiZones.emptyNodeIds ?? []).filter(
    (id) => selectableSet.has(id) && id !== player.currentRoom && !teammateRooms.has(id)
  );

  // Own-room killable Good players (100% legal: Devil sees who shares their own current room)
  const killableHere = getKillableGoodTargetsInRoom(state, map, playerId, isPreReturnPause);

  // Pre-Return Pause (`n + 1`) — only kill decision matters
  if (isPreReturnPause) {
    if (killableHere.length === 1) {
      const target = killableHere[0]!;
      recs.push({
        category: 'hunt',
        badge: '🗡️ Pre-Return',
        roomId: player.currentRoom,
        actionHint: `🗡️ Bunuh ${target.displayName} sekarang`,
        reason: 'Target sendirian! Eksekusi Tick-0 sebelum semua ditarik ke Ruang Sidang'
      });
    } else if (killableHere.length >= 2) {
      recs.push({
        category: 'safe',
        badge: '⚠️ Tahan Kill',
        roomId: player.currentRoom,
        actionHint: 'Jangan membunuh di ruangan ini',
        reason: `Ada ${killableHere.length} Tahanan sekamar — membunuh langsung memicu saksi & alarm TKP`
      });
    }
    return recs;
  }

  // 1. EKSEKUSI / BURU
  if (!state.cycleKillUsed) {
    if (killableHere.length === 1) {
      const target = killableHere[0]!;
      const escapePool =
        safeAlibiRooms.length > 0
          ? safeAlibiRooms
          : selectableIds.filter(
              (id) => id !== player.currentRoom && id !== 'f1_infirmary' && !teammateRooms.has(id)
            );
      const escapeRoom = deterministicPick(escapePool, `${seedBase}:devil_escape`);
      if (escapeRoom) {
        usedRooms.add(escapeRoom);
        recs.push({
          category: 'hunt',
          badge: '🗡️ Eksekusi',
          roomId: escapeRoom,
          actionHint: `🗡️ Bunuh ${target.displayName} → kabur ke ${formatRoomName(map, escapeRoom)}`,
          reason:
            safeAlibiRooms.length > 0
              ? 'Target sendirian! Kill di Tick-0 lalu langsung kabur ke Alibi Aman kosong'
              : 'Target sendirian! Kill di Tick-0 lalu langsung kabur menjauh dari TKP'
        });
      }
    } else if (killableHere.length >= 2) {
      const pivotPool =
        soloScentRooms.length > 0
          ? soloScentRooms
          : huntableHighRisk.length > 0
            ? huntableHighRisk
            : selectableIds.filter((id) => id !== player.currentRoom && id !== 'f1_infirmary');
      const pivotRoom = deterministicPick(pivotPool, `${seedBase}:devil_pivot`);
      if (pivotRoom) {
        usedRooms.add(pivotRoom);
        recs.push({
          category: 'hunt',
          badge: '⚠️ Pindah Buru',
          roomId: pivotRoom,
          actionHint: formatRoomName(map, pivotRoom),
          reason: `Ada ${killableHere.length} Tahanan di kamarmu (risiko saksi langsung) — cari target solo`
        });
      }
    } else if (soloScentRooms.length > 0) {
      const preferredSolo = soloScentRooms.filter((id) => !teammateRooms.has(id));
      const targetRoom = deterministicPick(
        preferredSolo.length > 0 ? preferredSolo : soloScentRooms,
        `${seedBase}:devil_solo`
      )!;
      usedRooms.add(targetRoom);
      recs.push({
        category: 'hunt',
        badge: '🎯 Buru Solo',
        roomId: targetRoom,
        actionHint: formatRoomName(map, targetRoom),
        reason: 'Bekas ruangan Solo Lalu — peluang tinggi menangkap Tahanan sendirian'
      });
    } else if (huntableHighRisk.length > 0) {
      const preferredHigh = huntableHighRisk.filter((id) => !teammateRooms.has(id));
      const targetRoom = deterministicPick(
        preferredHigh.length > 0 ? preferredHigh : huntableHighRisk,
        `${seedBase}:devil_radar`
      )!;
      usedRooms.add(targetRoom);
      recs.push({
        category: 'hunt',
        badge: '📡 Radar',
        roomId: targetRoom,
        actionHint: formatRoomName(map, targetRoom),
        reason: 'Ruangan Tugas Risiko Tinggi — Tahanan berpotensi datang ke sini'
      });
    } else if (!state.devilStalkBlockedNextStep) {
      recs.push({
        category: 'hunt',
        badge: '👣 Buntuti',
        actionHint: 'Buka 🩸 Aksi Devil → Buntuti 1 target',
        reason: 'Ikuti pergerakan 1 Tahanan selama 1 langkah untuk masuk sekamar'
      });
    }
  }

  // 2. SABOTASE / TUTUP JEJAK
  const unwipedPublicTkps = state.corpses
    .filter(
      (c) =>
        c.discovered &&
        c.tkpRevisitActive &&
        !c.forensicWipedByDevil &&
        selectableSet.has(c.roomId) &&
        !usedRooms.has(c.roomId)
    )
    .map((c) => c.roomId);

  if (
    state.cycleKillUsed &&
    !state.incineratorUsedThisCycle &&
    selectableSet.has('b1f_incinerator') &&
    !usedRooms.has('b1f_incinerator')
  ) {
    usedRooms.add('b1f_incinerator');
    recs.push({
      category: 'sabotage',
      badge: '🧪 Tutup Jejak',
      roomId: 'b1f_incinerator',
      actionHint: formatRoomName(map, 'b1f_incinerator'),
      reason: 'Dinginkan suhu mayat siklus ini agar waktu kematian tidak terbaca'
    });
  } else if (unwipedPublicTkps.length > 0) {
    const tkpRoom = deterministicPick(unwipedPublicTkps, `${seedBase}:devil_tkp`)!;
    usedRooms.add(tkpRoom);
    recs.push({
      category: 'sabotage',
      badge: '🧪 Manipulasi',
      roomId: tkpRoom,
      actionHint: formatRoomName(map, tkpRoom),
      reason: 'Hapus bukti forensik TKP & tanam petunjuk palsu pada pemain lain'
    });
  } else if (validBreakers.some((id) => !usedRooms.has(id))) {
    const breakerPool = validBreakers.filter(
      (id) => !usedRooms.has(id) && id !== player.currentRoom
    );
    const breaker = deterministicPick(
      breakerPool.length > 0 ? breakerPool : validBreakers.filter((id) => !usedRooms.has(id)),
      `${seedBase}:devil_breaker`
    );
    if (breaker) {
      usedRooms.add(breaker);
      recs.push({
        category: 'sabotage',
        badge: '🧪 Sabotase',
        roomId: breaker,
        actionHint: formatRoomName(map, breaker),
        reason: 'Picu Blackout di 1 ruangan untuk menyamarkan jejak langkah berikutnya'
      });
    }
  }

  // 3. ALIBI / BUNTUTI ALTERNATIF
  if (!state.cycleKillUsed && !state.devilStalkBlockedNextStep && !recs.some((r) => !r.roomId)) {
    const alibiCandidates = DEVIL_ALIBI_ROOMS.filter(
      (id) => selectableSet.has(id) && !usedRooms.has(id) && id !== player.currentRoom
    );
    const alibiRoom = deterministicPick(alibiCandidates, `${seedBase}:devil_alibi`);
    if (alibiRoom && recs.length < 3) {
      usedRooms.add(alibiRoom);
      const gimmick = ROOM_GIMMICKS[alibiRoom];
      recs.push({
        category: 'alibi',
        badge: '🎭 Alibi',
        roomId: alibiRoom,
        actionHint: formatRoomName(map, alibiRoom),
        reason: gimmick
          ? `Bangun alibi masuk akal & cek ${gimmick.name} saat rapat`
          : 'Bangun alibi di jalur tengah agar terlihat natural saat diskusi'
      });
    }
  } else if (recs.length < 3) {
    const alibiPool =
      safeAlibiRooms.filter((id) => !usedRooms.has(id)).length > 0
        ? safeAlibiRooms.filter((id) => !usedRooms.has(id))
        : DEVIL_ALIBI_ROOMS.filter(
            (id) => selectableSet.has(id) && !usedRooms.has(id) && id !== player.currentRoom
          );
    const alibiRoom = deterministicPick(alibiPool, `${seedBase}:devil_alibi_post`);
    if (alibiRoom) {
      usedRooms.add(alibiRoom);
      recs.push({
        category: 'alibi',
        badge: '🎭 Alibi',
        roomId: alibiRoom,
        actionHint: formatRoomName(map, alibiRoom),
        reason: 'Bangun rute alibi bersih setelah kuota eliminasi terpakai'
      });
    }
  }

  return recs.slice(0, 3);
}
