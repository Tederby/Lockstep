import type {
  AbandonedTaskAnomaly,
  AbortedKill,
  CorpseDiscoveryEvent,
  CorpseState,
  DevilHistoryEntry,
  DirectionalClue,
  Encounter,
  MapDefinition,
  MissingPlayerNotice,
  PlayerState,
  PlayerTickPath,
  StepIntent,
  StepKill,
  StepSimulationResult,
  TaskAssignment
} from './types.js';
import type { SeededRng } from './rng.js';
import { buildAdjacency, canonicalEdge, findShortestPath, getNodeMap } from './graph.js';
import { resolveRoomGimmicksAndTkp } from './gimmickResolver.js';
import { resolveStepTaskCompletions } from './tasks.js';
import { synthesizeStepIntel } from './intel.js';

export interface SimulateRoamingStepInput {
  cycle: number;
  step: number;
  isForcedReturn?: boolean;
  map: MapDefinition;
  players: Record<string, PlayerState>;
  playerOrder: readonly string[];
  intents: Record<string, StepIntent>;
  cycleTasks: Record<string, TaskAssignment>;
  corpses: readonly CorpseState[];
  cycleKillUsed: boolean;
  devilStalkBlockedNextStep: boolean;
  incineratorUsedThisCycle: boolean;
  devilStepHistory: readonly DevilHistoryEntry[];
  lastVoteByVoter: Record<string, string>;
  previousStepTraffic: Record<string, number>;
  previousStepSoloRooms: readonly string[];
  activeBlackoutNodeIds: readonly string[];
  abandonedAnomalies?: AbandonedTaskAnomaly[];
  missingNotices?: MissingPlayerNotice[];
  rng: SeededRng;
  unknownSilhouetteLabel?: string;
}

/**
 * Pure deterministic Multi-Step Roaming Simulator (Lockstep v2).
 * Implements:
 * - FNaF-style step teleport movement with shortest BFS trail
 * - Multi-Devil shared 1 kill/cycle quota: `ambush` (exact 1 Good witness rule; Devil mates never block!)
 *   & `stalk` (closest-BFS rotating consensus executor)
 * - 3-tier clues:
 *   - Implicit Lv1 (`wall_audio`, indoor-only): presence only (`?`)
 *   - Implicit Lv2 (`door_sight`): occupancy count only (`×N`)
 *   - Explicit (`same_node`, `edge_swap`, `final_room`): PFP + Name (degraded to Lv1 under Blackout)
 * - Persistent corpses & discovery trigger (temperature warm/cold; Devil `ignoreCorpse` toggle)
 * - Automatic Room Gimmicks, Enabler Tasks, and Post-Meeting TKP Revisits
 */
export function simulateRoamingStep(input: SimulateRoamingStepInput): StepSimulationResult {
  const {
    cycle,
    step,
    isForcedReturn = false,
    map,
    players,
    playerOrder,
    intents,
    cycleTasks,
    cycleKillUsed,
    devilStalkBlockedNextStep,
    incineratorUsedThisCycle,
    devilStepHistory,
    lastVoteByVoter,
    previousStepTraffic,
    previousStepSoloRooms,
    activeBlackoutNodeIds,
    abandonedAnomalies = [],
    missingNotices = [],
    rng,
    unknownSilhouetteLabel = 'Sosok Tak Dikenal'
  } = input;

  const adjacency = buildAdjacency(map);
  const nodeMap = getNodeMap(map);
  const blackoutSet = new Set<string>(activeBlackoutNodeIds);

  const aliveOrder = playerOrder.filter((id) => {
    const p = players[id];
    return p !== undefined && p.alive && !p.spectator;
  });

  // 1. Resolve raw step intents (default = STAY at current room)
  const resolvedIntents: Record<string, StepIntent> = {};
  for (const playerId of aliveOrder) {
    const player = players[playerId]!;
    const raw = intents[playerId];
    let dest = player.currentRoom;
    if (isForcedReturn) {
      dest = map.hubNodeId;
    } else if (raw?.destinationRoomId && raw.destinationRoomId !== 'STAY' && nodeMap.has(raw.destinationRoomId)) {
      dest = raw.destinationRoomId;
    }
    resolvedIntents[playerId] = {
      playerId,
      destinationRoomId: dest,
      devilMode: isForcedReturn ? 'none' : (raw?.devilMode ?? 'none'),
      devilTargetId: raw?.devilTargetId,
      ignoreCorpse: Boolean(raw?.ignoreCorpse),
      gimmickTargetPlayerId: raw?.gimmickTargetPlayerId,
      gimmickTargetRoomId: raw?.gimmickTargetRoomId
    };
  }

  // 2. Determine Multi-Devil `stalk` consensus (if 2+ Devils stalk the same target, closest BFS executes)
  const abortedKills: AbortedKill[] = [];
  const executingStalkByDevil = new Map<string, string>(); // devilId -> targetId
  const armedAmbushDevils: string[] = [];

  if (!isForcedReturn && !cycleKillUsed) {
    const stalkGroups = new Map<string, string[]>(); // targetId -> devilIds[]

    for (const pid of aliveOrder) {
      const p = players[pid]!;
      if (p.faction !== 'EVIL') continue;
      const intent = resolvedIntents[pid]!;
      if (intent.devilMode === 'ambush') {
        armedAmbushDevils.push(pid);
      } else if (intent.devilMode === 'stalk' && intent.devilTargetId) {
        if (step <= 1) {
          abortedKills.push({
            killerId: pid,
            mode: 'stalk',
            roomId: intent.destinationRoomId,
            reason: 'stalk_step1_cooldown'
          });
          intent.devilMode = 'none';
          continue;
        }
        if (devilStalkBlockedNextStep) {
          abortedKills.push({
            killerId: pid,
            mode: 'stalk',
            roomId: intent.destinationRoomId,
            reason: 'stalk_blocked'
          });
          intent.devilMode = 'none';
          continue;
        }
        const target = players[intent.devilTargetId];
        if (!target || !target.alive || target.spectator || target.faction === 'EVIL') {
          intent.devilMode = 'none';
          continue;
        }
        const arr = stalkGroups.get(target.id) ?? [];
        arr.push(pid);
        stalkGroups.set(target.id, arr);
      }
    }

    for (const [targetId, devilIds] of stalkGroups.entries()) {
      const targetDest = resolvedIntents[targetId]?.destinationRoomId ?? players[targetId]!.currentRoom;
      let minDist = Number.POSITIVE_INFINITY;
      let closest: string[] = [];
      for (const dId of devilIds) {
        const dist = findShortestPath(map, players[dId]!.currentRoom, targetDest, adjacency).length - 1;
        if (dist < minDist) {
          minDist = dist;
          closest = [dId];
        } else if (dist === minDist) {
          closest.push(dId);
        }
      }
      const rotIdx = Math.max(0, cycle + step - 2) % closest.length;
      const chosenDevil = closest[rotIdx]!;
      executingStalkByDevil.set(chosenDevil, targetId);
      // Override executing stalk devil's destination to target's destination room!
      resolvedIntents[chosenDevil]!.destinationRoomId = targetDest;
    }
  }

  // 3. Build BFS shortest trails with 3-wave departure stagger at the shared courtroom hub on Step 1
  const rawPositionsByPlayer: Record<string, string[]> = {};
  const endRoomByPlayer: Record<string, string> = {};
  const staggerByPlayer: Record<string, number> = {};
  let maxTick = 1;

  for (let idx = 0; idx < aliveOrder.length; idx++) {
    const pid = aliveOrder[idx]!;
    const startRoom = players[pid]!.currentRoom;
    const endRoom = resolvedIntents[pid]!.destinationRoomId;
    const staggerTicks =
      !isForcedReturn && step === 1 && startRoom === map.hubNodeId && endRoom !== map.hubNodeId
        ? (idx + cycle) % 3
        : 0;
    staggerByPlayer[pid] = staggerTicks;

    const baseTrail = findShortestPath(map, startRoom, endRoom, adjacency);
    const trail: string[] = [];
    for (let s = 0; s < staggerTicks; s++) trail.push(startRoom);
    for (const node of baseTrail) trail.push(node);

    rawPositionsByPlayer[pid] = trail;
    endRoomByPlayer[pid] = endRoom;
    maxTick = Math.max(maxTick, trail.length - 1);
  }

  const pathsByPlayer: Record<string, PlayerTickPath> = {};
  for (const pid of aliveOrder) {
    const trail = rawPositionsByPlayer[pid]!;
    const padded = [...trail];
    const finalRoom = padded[padded.length - 1]!;
    while (padded.length <= maxTick) {
      padded.push(finalRoom);
    }
    pathsByPlayer[pid] = {
      playerId: pid,
      startRoomId: players[pid]!.currentRoom,
      endRoomId: finalRoom,
      positions: padded
    };
  }

  // 4. Record killer escape direction on any previous-step corpses whose killer just departed TKP
  const workingCorpses: CorpseState[] = input.corpses.map((c) => ({
    ...c,
    investigatedByIds: [...c.investigatedByIds]
  }));

  for (const corpse of workingCorpses) {
    if (corpse.killerEscapeFloor) continue;
    const killerEndRoom = endRoomByPlayer[corpse.killerId];
    if (killerEndRoom && killerEndRoom !== corpse.roomId) {
      const node = nodeMap.get(killerEndRoom);
      if (node) {
        corpse.killerEscapeFloor = node.floor;
        corpse.killerEscapeWing = node.wing;
      }
    }
  }

  // 5. Evaluate Devil Kill Resolution (end-of-step; shared 1 kill/cycle quota)
  //    ONLY alive Good players count as witnesses — Devil teammates in the same room NEVER block!
  const kills: StepKill[] = [];
  const killedPlayerIds = new Set<string>();
  const killerWhoKilledThisStep = new Map<string, string>(); // killerId -> corpseId

  if (!isForcedReturn && !cycleKillUsed) {
    const goodByEndRoom = new Map<string, string[]>();
    for (const pid of aliveOrder) {
      const p = players[pid]!;
      if (p.faction !== 'GOOD') continue;
      const room = endRoomByPlayer[pid]!;
      const arr = goodByEndRoom.get(room) ?? [];
      arr.push(pid);
      goodByEndRoom.set(room, arr);
    }

    const candidates: Array<{ killerId: string; mode: 'ambush' | 'stalk'; roomId: string; targetId?: string }> = [];

    for (const dId of armedAmbushDevils) {
      const room = endRoomByPlayer[dId]!;
      const goods = goodByEndRoom.get(room) ?? [];
      if (goods.length === 0) {
        abortedKills.push({ killerId: dId, mode: 'ambush', roomId: room, reason: 'empty_room' });
      } else if (goods.length >= 2) {
        abortedKills.push({ killerId: dId, mode: 'ambush', roomId: room, reason: 'crowded_room' });
      } else if (room === 'f1_infirmary') {
        abortedKills.push({ killerId: dId, mode: 'ambush', roomId: room, reason: 'clinic_protected' });
      } else {
        candidates.push({ killerId: dId, mode: 'ambush', roomId: room, targetId: goods[0]! });
      }
    }

    for (const [dId, targetId] of executingStalkByDevil.entries()) {
      const room = endRoomByPlayer[dId]!;
      const goods = goodByEndRoom.get(room) ?? [];
      if (!goods.includes(targetId) || goods.length !== 1) {
        abortedKills.push({
          killerId: dId,
          mode: 'stalk',
          roomId: room,
          reason: 'target_moved_or_crowded'
        });
      } else if (room === 'f1_infirmary') {
        abortedKills.push({ killerId: dId, mode: 'stalk', roomId: room, reason: 'clinic_protected' });
      } else {
        candidates.push({ killerId: dId, mode: 'stalk', roomId: room, targetId });
      }
    }

    if (candidates.length > 0) {
      // Deterministic rotation among valid candidates (prefer ambush before stalk if mixed)
      const ambushCandidates = candidates.filter((c) => c.mode === 'ambush');
      const pool = ambushCandidates.length > 0 ? ambushCandidates : candidates;
      const chosen = pool[Math.max(0, cycle + step - 2) % pool.length]!;
      const victim = players[chosen.targetId!]!;
      const roomNode = nodeMap.get(chosen.roomId)!;
      const corpseId = `corpse_${cycle}_${step}_${victim.id}`;

      const corpse: CorpseState = {
        id: corpseId,
        victimId: victim.id,
        victimName: victim.displayName,
        killerId: chosen.killerId,
        roomId: chosen.roomId,
        floor: roomNode.floor,
        killedCycle: cycle,
        killedStep: step,
        discovered: false,
        incineratedTamper: false,
        tkpRevisitActive: false,
        forensicWipedByDevil: false,
        investigatedByIds: []
      };
      workingCorpses.push(corpse);
      kills.push({
        corpseId,
        victimId: victim.id,
        victimName: victim.displayName,
        killerId: chosen.killerId,
        mode: chosen.mode,
        roomId: chosen.roomId,
        cycle,
        step
      });
      killedPlayerIds.add(victim.id);
      killerWhoKilledThisStep.set(chosen.killerId, corpseId);
      pathsByPlayer[victim.id]!.diedAtEnd = true;

      for (const other of candidates) {
        if (other.killerId !== chosen.killerId) {
          abortedKills.push({
            killerId: other.killerId,
            mode: other.mode,
            roomId: other.roomId,
            reason: 'quota_used'
          });
        }
      }
    }
  }

  // 6. Traffic & solo Good room telemetry for Room Gimmicks and Devil scent
  const trafficByRoom: Record<string, number> = {};
  for (const pid of aliveOrder) {
    const path = pathsByPlayer[pid]!;
    const visitedThisStep = new Set<string>();
    for (let t = 1; t < path.positions.length; t++) {
      visitedThisStep.add(path.positions[t]!);
    }
    for (const rId of visitedThisStep) {
      if (nodeMap.get(rId)?.selectable !== false) {
        trafficByRoom[rId] = (trafficByRoom[rId] ?? 0) + 1;
      }
    }
  }

  const endRoomOccupants = new Map<string, string[]>();
  for (const pid of aliveOrder) {
    if (killedPlayerIds.has(pid)) continue;
    const room = endRoomByPlayer[pid]!;
    const arr = endRoomOccupants.get(room) ?? [];
    arr.push(pid);
    endRoomOccupants.set(room, arr);
  }
  const soloGoodRoomsEnd: string[] = [];
  for (const [roomId, occs] of endRoomOccupants.entries()) {
    if (occs.length === 1 && players[occs[0]!]?.faction === 'GOOD') {
      soloGoodRoomsEnd.push(roomId);
    }
  }
  soloGoodRoomsEnd.sort();

  // 7. 3-Tier Clue Detection
  //    Tier 3 (Explicit): same_node (moving), edge_swap, or final_room (sharing end room)
  const encounters: Encounter[] = [];
  let encSeq = 0;

  for (let i = 0; i < aliveOrder.length; i++) {
    const idA = aliveOrder[i]!;
    const pathA = pathsByPlayer[idA]!;
    for (let j = i + 1; j < aliveOrder.length; j++) {
      const idB = aliveOrder[j]!;
      const pathB = pathsByPlayer[idB]!;

      let sawAtFinalRoomTick = false;
      let wasSameLastTick = false;

      for (let t = 1; t <= maxTick; t++) {
        const prevA = pathA.positions[t - 1]!;
        const currA = pathA.positions[t]!;
        const prevB = pathB.positions[t - 1]!;
        const currB = pathB.positions[t]!;

        // Edge-swap hallway crossing (opposite direction)
        if (currA === prevB && currB === prevA && currA !== prevA) {
          const edge = canonicalEdge(prevA, currA);
          const obscured = blackoutSet.has(edge[0]) || blackoutSet.has(edge[1]);
          encSeq += 1;
          encounters.push({
            id: `enc_${cycle}_${step}_${encSeq}`,
            tick: t,
            kind: 'edge_swap',
            playerAId: idA,
            playerBId: idB,
            edge,
            obscuredByBlackout: obscured
          });
          wasSameLastTick = false;
          continue;
        }

        // Same-node crossing while moving (or arriving together)
        const bothStationaryAtStart = prevA === currA && prevB === currB;
        const isHubDepartureWait =
          !isForcedReturn &&
          step === 1 &&
          currA === map.hubNodeId &&
          t <= Math.max(staggerByPlayer[idA] ?? 0, staggerByPlayer[idB] ?? 0) &&
          (pathA.endRoomId !== map.hubNodeId || pathB.endRoomId !== map.hubNodeId);

        if (currA === currB && !bothStationaryAtStart && !isHubDepartureWait) {
          if (!wasSameLastTick) {
            const obscured = blackoutSet.has(currA);
            encSeq += 1;
            encounters.push({
              id: `enc_${cycle}_${step}_${encSeq}`,
              tick: t,
              kind: t === maxTick ? 'final_room' : 'same_node',
              playerAId: idA,
              playerBId: idB,
              nodeId: currA,
              obscuredByBlackout: obscured
            });
            if (t === maxTick) sawAtFinalRoomTick = true;
          } else if (t === maxTick) {
            sawAtFinalRoomTick = true;
          }
          wasSameLastTick = true;
        } else {
          wasSameLastTick = false;
        }
      }

      // Final room guarantee (covers both moving to same room X AND C staying at Y while D enters Y)
      if (!sawAtFinalRoomTick && pathA.endRoomId === pathB.endRoomId) {
        const endRoom = pathA.endRoomId;
        const isMeetingHubReturn = isForcedReturn && endRoom === map.hubNodeId;
        if (!isMeetingHubReturn) {
          const obscured = blackoutSet.has(endRoom);
          encSeq += 1;
          encounters.push({
            id: `enc_${cycle}_${step}_${encSeq}`,
            tick: maxTick,
            kind: 'final_room',
            playerAId: idA,
            playerBId: idB,
            nodeId: endRoom,
            obscuredByBlackout: obscured
          });
        }
      }
    }
  }

  // Tier 2 (implicit_count via doorway) & Tier 1 (implicit_presence via indoor solid wall)
  const directionalClues: DirectionalClue[] = [];
  let clueSeq = 0;

  for (const observerId of aliveOrder) {
    const obsPath = pathsByPlayer[observerId]!;
    const seenDoorKey = new Set<string>();
    const seenWallKey = new Set<string>();

    for (let t = 1; t <= maxTick; t++) {
      const obsNodeId = obsPath.positions[t]!;
      const obsNode = nodeMap.get(obsNodeId);
      if (!obsNode) continue;

      const nextDoorKey = new Set<string>();
      const nextWallKey = new Set<string>();

      // Doorway sight -> IMPLICIT Lv2 (`implicit_count`: how many people inside, NO names!)
      for (const targetRoomId of obsNode.doorSightRoomIds ?? []) {
        const occupants: string[] = [];
        for (const subId of aliveOrder) {
          if (subId === observerId) continue;
          if (pathsByPlayer[subId]!.positions[t] === targetRoomId) {
            occupants.push(subId);
          }
        }
        if (occupants.length > 0) {
          occupants.sort();
          const key = `${targetRoomId}::${occupants.length}`;
          nextDoorKey.add(key);
          if (!seenDoorKey.has(key)) {
            const obscured = blackoutSet.has(obsNodeId) || blackoutSet.has(targetRoomId);
            clueSeq += 1;
            directionalClues.push({
              id: `clue_${cycle}_${step}_${clueSeq}`,
              observerId,
              tick: t,
              clueTier: obscured ? 'implicit_presence' : 'implicit_count',
              source: 'door_sight',
              roomId: targetRoomId,
              subjectPlayerIds: occupants,
              count: obscured ? undefined : occupants.length,
              obscuredByBlackout: obscured
            });
          }
        }
      }

      // Indoor wall-adjacent audio -> IMPLICIT Lv1 (`implicit_presence`: someone there or not, NO count/name!)
      if (!obsNode.isOutdoor) {
        for (const adjRoomId of obsNode.wallAdjacentRoomIds ?? []) {
          const adjRoom = nodeMap.get(adjRoomId);
          if (!adjRoom || adjRoom.isOutdoor) continue;

          const occupants: string[] = [];
          for (const subId of aliveOrder) {
            if (subId === observerId) continue;
            if (pathsByPlayer[subId]!.positions[t] === adjRoomId) {
              occupants.push(subId);
            }
          }
          if (occupants.length > 0) {
            occupants.sort();
            nextWallKey.add(adjRoomId);
            if (!seenWallKey.has(adjRoomId)) {
              clueSeq += 1;
              directionalClues.push({
                id: `clue_${cycle}_${step}_${clueSeq}`,
                observerId,
                tick: t,
                clueTier: 'implicit_presence',
                source: 'wall_audio',
                roomId: adjRoomId,
                subjectPlayerIds: occupants,
                count: undefined,
                obscuredByBlackout: blackoutSet.has(adjRoomId)
              });
            }
          }
        }
      }

      seenDoorKey.clear();
      for (const k of nextDoorKey) seenDoorKey.add(k);
      seenWallKey.clear();
      for (const k of nextWallKey) seenWallKey.add(k);
    }
  }

  // 8. Persistent Corpse Discovery Check (only during Roaming steps, not forced return)
  //    Killer never auto-discovers a corpse they just created on the exact same step!
  const corpseDiscoveries: CorpseDiscoveryEvent[] = [];
  if (!isForcedReturn) {
    for (const corpse of workingCorpses) {
      if (corpse.discovered) continue;

      const candidates = aliveOrder.filter((pid) => {
        if (killedPlayerIds.has(pid)) return false;
        if (killerWhoKilledThisStep.get(pid) === corpse.id) return false;
        const p = players[pid]!;
        if (p.faction === 'EVIL' && resolvedIntents[pid]?.ignoreCorpse) return false;
        const path = pathsByPlayer[pid]!;
        return path.endRoomId === corpse.roomId || path.positions.includes(corpse.roomId);
      });

      if (candidates.length === 0) continue;

      // Prefer Good finder over Devil self-report if both entered simultaneously
      const goodFinders = candidates.filter((id) => players[id]?.faction === 'GOOD');
      const finderId = (goodFinders.length > 0 ? goodFinders : candidates)[0]!;
      const finder = players[finderId]!;

      const isFresh =
        cycle === corpse.killedCycle &&
        step - corpse.killedStep <= 1 &&
        !corpse.incineratedTamper;
      const temperature: 'warm' | 'cold' = isFresh ? 'warm' : 'cold';

      corpse.discovered = true;
      corpse.discoveredById = finderId;
      corpse.discoveredByName = finder.displayName;
      corpse.discoveredCycle = cycle;
      corpse.discoveredStep = step;
      corpse.bodyTemperature = temperature;

      corpseDiscoveries.push({
        corpseId: corpse.id,
        victimId: corpse.victimId,
        victimName: corpse.victimName,
        roomId: corpse.roomId,
        floor: corpse.floor,
        finderId,
        finderName: finder.displayName,
        temperature,
        cycle,
        step
      });
    }
  }

  // 9. Enabler Tasks (auto-completed on entering task room during Roaming)
  const currentDevilHistory: DevilHistoryEntry[] = [...devilStepHistory];
  for (const pid of aliveOrder) {
    if (players[pid]?.faction === 'EVIL') {
      currentDevilHistory.push({
        cycle,
        step,
        roomId: endRoomByPlayer[pid]!,
        devilId: pid
      });
    }
  }

  const taskResult = isForcedReturn
    ? { updatedTasks: cycleTasks, completions: [], blockDevilStalkNextStep: false }
    : resolveStepTaskCompletions({
        cycle,
        step,
        map,
        players,
        pathsByPlayer,
        tasks: cycleTasks,
        devilStepHistory: currentDevilHistory,
        killedPlayerIds,
        rng
      });

  // 10. Automatic Room Gimmicks & Post-Meeting TKP Revisits
  const gimmickResult = isForcedReturn
    ? {
        gimmickOutcomes: [],
        tkpRevisits: [],
        updatedCorpses: workingCorpses,
        blackoutNodeIdsAfter: [...blackoutSet].sort(),
        incineratorUsedAfter: incineratorUsedThisCycle
      }
    : resolveRoomGimmicksAndTkp({
        cycle,
        step,
        map,
        players,
        aliveOrder,
        intents: resolvedIntents,
        pathsByPlayer,
        lastVoteByVoter,
        previousStepTraffic,
        corpses: workingCorpses,
        cycleKillUsed: cycleKillUsed || kills.length > 0,
        incineratorUsedThisCycle,
        activeBlackoutNodeIds: [...blackoutSet],
        killedPlayerIds,
        rng
      });

  const discoveredTkpRoomIds = gimmickResult.updatedCorpses
    .filter((c) => c.discovered)
    .map((c) => c.roomId);

  const synthesized = synthesizeStepIntel({
    cycle,
    step,
    isForcedReturn,
    map,
    players,
    aliveOrder,
    pathsByPlayer,
    encounters,
    directionalClues,
    kills,
    abortedKills,
    corpseDiscoveries,
    missingNotices,
    abandonedAnomalies,
    gimmickOutcomes: gimmickResult.gimmickOutcomes,
    taskCompletions: taskResult.completions,
    tkpRevisits: gimmickResult.tkpRevisits,
    discoveredTkpRoomIds,
    activeBlackoutNodeIds: gimmickResult.blackoutNodeIdsAfter,
    cycleTasks: taskResult.updatedTasks,
    previousStepSoloRooms: [...previousStepSoloRooms],
    unknownSilhouetteLabel
  });

  return {
    cycle,
    step,
    isForcedReturn,
    maxTick,
    pathsByPlayer,
    encounters,
    directionalClues,
    kills,
    abortedKills,
    corpseDiscoveries,
    gimmickOutcomes: gimmickResult.gimmickOutcomes,
    taskCompletions: taskResult.completions,
    tkpRevisits: gimmickResult.tkpRevisits,
    nextCorpses: gimmickResult.updatedCorpses,
    blackoutNodeIdsAfter: gimmickResult.blackoutNodeIdsAfter,
    devilStalkBlockedNextStep: taskResult.blockDevilStalkNextStep,
    incineratorUsed: gimmickResult.incineratorUsedAfter,
    trafficByRoom,
    soloGoodRoomsEnd,
    publicIntel: synthesized.publicIntel,
    goodIntelByPlayer: synthesized.goodIntelByPlayer,
    devilIntelByPlayer: synthesized.devilIntelByPlayer
  };
}
