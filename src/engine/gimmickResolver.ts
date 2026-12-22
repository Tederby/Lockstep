import { getRoomGimmick } from '../config/gimmicks.js';
import { getNodeMap } from './graph.js';
import type { SeededRng } from './rng.js';
import type {
  CorpseState,
  GimmickOutcome,
  MapDefinition,
  PlayerState,
  PlayerTickPath,
  StepIntent,
  TkpRevisitOutcome
} from './types.js';

export interface ResolveGimmicksInput {
  cycle: number;
  step: number;
  map: MapDefinition;
  players: Record<string, PlayerState>;
  aliveOrder: readonly string[];
  intents: Record<string, StepIntent>;
  pathsByPlayer: Record<string, PlayerTickPath>;
  lastVoteByVoter: Record<string, string>;
  previousStepTraffic: Record<string, number>;
  corpses: CorpseState[];
  cycleKillUsed: boolean;
  incineratorUsedThisCycle: boolean;
  activeBlackoutNodeIds: readonly string[];
  killedPlayerIds: ReadonlySet<string>;
  rng: SeededRng;
}

export interface ResolveGimmicksOutput {
  gimmickOutcomes: GimmickOutcome[];
  tkpRevisits: TkpRevisitOutcome[];
  updatedCorpses: CorpseState[];
  blackoutNodeIdsAfter: string[];
  incineratorUsedAfter: boolean;
}

/**
 * Resolves automatic Room Gimmicks and post-meeting TKP Revisits for every alive player
 * ending a roaming step in a room. Pure & deterministic.
 */
export function resolveRoomGimmicksAndTkp(input: ResolveGimmicksInput): ResolveGimmicksOutput {
  const {
    cycle,
    map,
    players,
    aliveOrder,
    intents,
    pathsByPlayer,
    lastVoteByVoter,
    previousStepTraffic,
    cycleKillUsed,
    activeBlackoutNodeIds,
    killedPlayerIds,
    rng
  } = input;

  const nodeMap = getNodeMap(map);
  const updatedCorpses = input.corpses.map((c) => ({
    ...c,
    investigatedByIds: [...c.investigatedByIds]
  }));
  const blackoutSet = new Set<string>(activeBlackoutNodeIds);
  let incineratorUsedAfter = input.incineratorUsedThisCycle;

  const gimmickOutcomes: GimmickOutcome[] = [];
  const tkpRevisits: TkpRevisitOutcome[] = [];

  // Floor occupancy counts at end of this step (excluding players who died this step)
  const floorCounts: Record<'B1F' | '1F' | '2F', number> = { B1F: 0, '1F': 0, '2F': 0 };
  for (const pid of aliveOrder) {
    if (killedPlayerIds.has(pid)) continue;
    const endRoom = pathsByPlayer[pid]?.endRoomId;
    if (!endRoom) continue;
    const node = nodeMap.get(endRoom);
    if (node) floorCounts[node.floor] += 1;
  }

  for (const playerId of aliveOrder) {
    if (killedPlayerIds.has(playerId)) continue;
    const player = players[playerId]!;
    const path = pathsByPlayer[playerId];
    if (!path) continue;
    const roomId = path.endRoomId;
    const intent = intents[playerId];

    // 1. Room Gimmick Resolution
    const gimmick = getRoomGimmick(roomId);
    if (gimmick) {
      if (gimmick.id === 'vote_box') {
        const voterIds = Object.keys(lastVoteByVoter).sort();
        if (voterIds.length === 0) {
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: 'Kotak suara masih kosong — belum ada arsip voting dari rapat sebelumnya.'
          });
        } else {
          const targetVoterId =
            intent?.gimmickTargetPlayerId && lastVoteByVoter[intent.gimmickTargetPlayerId]
              ? intent.gimmickTargetPlayerId
              : rng.pick(voterIds);
          const rawChoice = lastVoteByVoter[targetVoterId]!;
          const voterName = players[targetVoterId]?.displayName ?? targetVoterId;
          const choiceLabel =
            rawChoice === 'SKIP'
              ? 'Lewati (Skip)'
              : (players[rawChoice]?.displayName ?? rawChoice);
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: `Arsip Kotak Suara: **${voterName}** memilih **${choiceLabel}** pada rapat terakhir.`
          });
        }
      } else if (gimmick.id === 'traffic_archive') {
        const entries = Object.entries(previousStepTraffic).sort(
          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
        );
        if (entries.length === 0) {
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: 'Arsip sensor belum mencatat perlintasan ramai dari langkah sebelumnya.'
          });
        } else {
          const [busiestId, count] = entries[0]!;
          const roomName = nodeMap.get(busiestId)?.name ?? busiestId;
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: `Sensor mencatat ruangan paling ramai langkah lalu: **${roomName}** (${count} perlintasan).`
          });
        }
      } else if (gimmick.id === 'clinic_ward') {
        const discovered = updatedCorpses.filter((c) => c.discovered);
        if (discovered.length === 0) {
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: 'Perlindungan Klinik aktif: Kamu aman dari eliminasi Devil selama berakhir di Klinik langkah ini.'
          });
        } else {
          const latest = discovered[discovered.length - 1]!;
          const tempLabel = latest.bodyTemperature === 'warm' ? 'Hangat' : 'Dingin';
          const tamperNote = latest.incineratedTamper
            ? ' Terdeteksi bau abu Insinerator pada sampel!'
            : ' Tidak ada tanda manipulasi suhu abu.';
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: `Perlindungan Klinik aktif. Catatan forensik **${latest.victimName}**: suhu **${tempLabel}**.${tamperNote}`
          });
        }
      } else if (gimmick.id === 'incinerator_furnace') {
        if (player.faction === 'EVIL') {
          const cycleCorpse = [...updatedCorpses]
            .reverse()
            .find((c) => c.killedCycle === cycle && !c.incineratedTamper);
          if (cycleKillUsed && cycleCorpse) {
            cycleCorpse.incineratedTamper = true;
            cycleCorpse.bodyTemperature = 'cold';
            incineratorUsedAfter = true;
            gimmickOutcomes.push({
              playerId,
              roomId,
              gimmickName: gimmick.name,
              summary: `Tungku dinyalakan! Jejak suhu mayat **${cycleCorpse.victimName}** kini terkaburkan (*dingin*).`
            });
          } else {
            gimmickOutcomes.push({
              playerId,
              roomId,
              gimmickName: gimmick.name,
              summary: 'Tungku Insinerator dingin — belum ada bukti eliminasi baru di siklus ini untuk disamarkan.'
            });
          }
        } else {
          gimmickOutcomes.push({
            playerId,
            roomId,
            gimmickName: gimmick.name,
            summary: incineratorUsedAfter
              ? 'Tungku masih **panas dan berbau abu**! Seseorang baru saja menggunakannya di siklus ini.'
              : 'Tungku Insinerator terasa **dingin** — belum digunakan di siklus ini.'
          });
        }
      } else if (gimmick.id === 'sensor_b1f') {
        gimmickOutcomes.push({
          playerId,
          roomId,
          gimmickName: gimmick.name,
          summary: `Pemantau B1F mendeteksi **${floorCounts.B1F} orang** sedang berada di lantai **B1F**.`
        });
      } else if (gimmick.id === 'sensor_1f') {
        gimmickOutcomes.push({
          playerId,
          roomId,
          gimmickName: gimmick.name,
          summary: `Pemantau 1F mendeteksi **${floorCounts['1F']} orang** sedang berada di lantai **1F**.`
        });
      } else if (
        gimmick.id === 'sector_breaker_west' ||
        gimmick.id === 'sector_breaker_north'
      ) {
        if (player.faction === 'EVIL') {
          const fallbackRooms = map.nodes
            .filter((n) => n.selectable !== false && !blackoutSet.has(n.id))
            .map((n) => n.id);
          const targetRoomId =
            intent?.gimmickTargetRoomId && nodeMap.has(intent.gimmickTargetRoomId)
              ? intent.gimmickTargetRoomId
              : fallbackRooms.length > 0
                ? rng.pick(fallbackRooms)
                : null;
          if (targetRoomId) {
            blackoutSet.add(targetRoomId);
            const rName = nodeMap.get(targetRoomId)?.name ?? targetRoomId;
            gimmickOutcomes.push({
              playerId,
              roomId,
              gimmickName: gimmick.name,
              summary: `Saklar diputus! Sektor **${rName}** kini mengalami **Blackout** untuk langkah berikutnya.`
            });
          } else {
            gimmickOutcomes.push({
              playerId,
              roomId,
              gimmickName: gimmick.name,
              summary: 'Semua sektor yang tersedia sudah dalam kondisi Blackout.'
            });
          }
        } else {
          const activeList = [...blackoutSet].sort();
          if (activeList.length > 0) {
            const restoredId = activeList[0]!;
            blackoutSet.delete(restoredId);
            const rName = nodeMap.get(restoredId)?.name ?? restoredId;
            gimmickOutcomes.push({
              playerId,
              roomId,
              gimmickName: gimmick.name,
              summary: `Daya dipulihkan! Sektor **${rName}** kembali terang.`
            });
          } else {
            gimmickOutcomes.push({
              playerId,
              roomId,
              gimmickName: gimmick.name,
              summary: 'Seluruh sektor saat ini menyala normal tanpa Blackout.'
            });
          }
        }
      }
    }

    // 2. Post-Meeting TKP Revisit Reward / Devil Tamper ("Senjata Makan Tuan")
    for (const corpse of updatedCorpses) {
      if (!corpse.discovered || !corpse.tkpRevisitActive || corpse.roomId !== roomId) continue;

      if (player.faction === 'EVIL') {
        if (!corpse.forensicWipedByDevil) {
          const decoys = aliveOrder
            .map((id) => players[id]!)
            .filter((p) => p.faction === 'GOOD' && p.alive && !killedPlayerIds.has(p.id));
          const framed = decoys.length > 0 ? rng.pick(decoys).displayName : 'seorang tahanan';
          corpse.forensicWipedByDevil = true;
          corpse.framedPlayerName = framed;
          tkpRevisits.push({
            playerId,
            roomId,
            victimName: corpse.victimName,
            action: 'tampered',
            summary: `Kamu menghapus jejak forensik asli di TKP **${corpse.victimName}** dan menanam benang palsu mengarah ke **${framed}**.`
          });
        }
      } else if (!corpse.investigatedByIds.includes(playerId)) {
        corpse.investigatedByIds.push(playerId);
        if (corpse.forensicWipedByDevil) {
          tkpRevisits.push({
            playerId,
            roomId,
            victimName: corpse.victimName,
            action: 'investigated',
            summary: `TKP **${corpse.victimName}** tampak sempat diusik! Ditemukan potongan benang palsu/mencurigakan di dekat nama **${corpse.framedPlayerName ?? 'seseorang'}**.`
          });
        } else {
          const escFloor = corpse.killerEscapeFloor ?? corpse.floor;
          const escWing = corpse.killerEscapeWing ? ` (${corpse.killerEscapeWing})` : '';
          tkpRevisits.push({
            playerId,
            roomId,
            victimName: corpse.victimName,
            action: 'investigated',
            summary: `Forensik TKP **${corpse.victimName}**: Jejak pelarian pelaku mengarah ke **Lantai ${escFloor}${escWing}**.`
          });
        }
      }
    }
  }

  return {
    gimmickOutcomes,
    tkpRevisits,
    updatedCorpses,
    blackoutNodeIdsAfter: [...blackoutSet].sort(),
    incineratorUsedAfter
  };
}
