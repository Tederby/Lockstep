import type {
  AbandonedTaskAnomaly,
  AbortedKill,
  CorpseDiscoveryEvent,
  CorpseState,
  DevilHistoryEntry,
  DirectionalClue,
  Encounter,
  KilledVictimNotice,
  MapDefinition,
  MissingPlayerNotice,
  MurderScreamNotice,
  MurderWitnessNotice,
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
 * Pure deterministic Multi-Step Roaming Simulator (Lockstep v2 — Tick-0 Kill & 1-Step Stalk):
 * - Tick-0 same-room kill (runs BEFORE BFS movement in both roaming and forced-return steps):
 *   - Victim fails to move (corpse stays in starting room).
 *   - Other alive Good players starting in the same room become explicit murder witnesses & trigger auto-alarm.
 *   - Alive Good players starting in adjacent rooms (indoor wall / doorway sight) hear an implicit scream.
 *   - Killer escapes along their BFS route in the same step (naturally creating forensic escape direction).
 * - Pure-movement 1-step Stalk (active from Step 1, resets every step): Devil follows target's BFS destination
 *   without auto-kill; blocked by High-Risk Task completion on previous step.
 * - 3-tier clues: implicit_presence (`?` indoor-only), implicit_count (`×N` door-sight), explicit (PFP + Name).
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

  // 1. Resolve raw step intents (default = STAY at current room, or hub on Forced Return)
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
      killTargetId: player.faction === 'EVIL' ? raw?.killTargetId : undefined,
      stalkTargetId: !isForcedReturn && player.faction === 'EVIL' ? raw?.stalkTargetId : undefined,
      ignoreCorpse: Boolean(raw?.ignoreCorpse),
      gimmickTargetPlayerId: raw?.gimmickTargetPlayerId,
      gimmickTargetRoomId: raw?.gimmickTargetRoomId
    };
  }

  // 2. Tick-0 Kill Resolution (runs BEFORE movement in BOTH roaming and forced-return steps)
  const workingCorpses: CorpseState[] = input.corpses.map((c) => ({
    ...c,
    investigatedByIds: [...c.investigatedByIds]
  }));
  const kills: StepKill[] = [];
  const abortedKills: AbortedKill[] = [];
  const killedPlayerIds = new Set<string>();
  const killerWhoKilledThisStep = new Map<string, string>(); // killerId -> corpseId
  const killedNotices: Record<string, KilledVictimNotice> = {};
  const murderWitnessesByPlayer: Record<string, MurderWitnessNotice[]> = {};
  const murderScreamsByPlayer: Record<string, MurderScreamNotice[]> = {};
  const corpseDiscoveries: CorpseDiscoveryEvent[] = [];

  const killCandidates: Array<{ killerId: string; targetId: string; roomId: string }> = [];
  for (const dId of aliveOrder) {
    const devil = players[dId]!;
    if (devil.faction !== 'EVIL') continue;
    const targetId = resolvedIntents[dId]?.killTargetId;
    if (!targetId) continue;

    const devilRoom = devil.currentRoom;
    if (cycleKillUsed) {
      abortedKills.push({ killerId: dId, mode: 'kill', roomId: devilRoom, reason: 'quota_used' });
      continue;
    }
    const target = players[targetId];
    if (!target || !target.alive || target.spectator || target.faction !== 'GOOD') {
      abortedKills.push({ killerId: dId, mode: 'kill', roomId: devilRoom, reason: 'invalid_target' });
      continue;
    }
    if (target.currentRoom !== devilRoom) {
      abortedKills.push({ killerId: dId, mode: 'kill', roomId: devilRoom, reason: 'not_in_same_room' });
      continue;
    }
    if (!isForcedReturn && step === 1 && devilRoom === map.hubNodeId) {
      abortedKills.push({ killerId: dId, mode: 'kill', roomId: devilRoom, reason: 'hub_step1_protected' });
      continue;
    }
    if (devilRoom === 'f1_infirmary') {
      abortedKills.push({ killerId: dId, mode: 'kill', roomId: devilRoom, reason: 'clinic_protected' });
      continue;
    }
    killCandidates.push({ killerId: dId, targetId, roomId: devilRoom });
  }

  if (killCandidates.length > 0) {
    const chosen = killCandidates[Math.max(0, cycle + step - 2) % killCandidates.length]!;
    const killer = players[chosen.killerId]!;
    const victim = players[chosen.targetId]!;
    const killRoomNode = nodeMap.get(chosen.roomId)!;
    const corpseId = `corpse_${cycle}_${step}_${victim.id}`;
    const killMode: StepKill['mode'] = isForcedReturn ? 'pre_return' : 'same_room';

    const corpse: CorpseState = {
      id: corpseId,
      victimId: victim.id,
      victimName: victim.displayName,
      killerId: killer.id,
      roomId: chosen.roomId,
      floor: killRoomNode.floor,
      killedCycle: cycle,
      killedStep: step,
      discovered: false,
      incineratedTamper: false,
      tkpRevisitActive: false,
      forensicWipedByDevil: false,
      investigatedByIds: []
    };

    killedPlayerIds.add(victim.id);
    killerWhoKilledThisStep.set(killer.id, corpseId);
    killedNotices[victim.id] = {
      victimId: victim.id,
      roomId: chosen.roomId,
      cycle,
      step
    };

    // Explicit Murder Witnesses (other alive Good starting in exact same room) -> AUTO-ALARM!
    const explicitWitnesses = aliveOrder
      .map((id) => players[id]!)
      .filter(
        (p) =>
          p.id !== victim.id &&
          p.faction === 'GOOD' &&
          p.alive &&
          p.currentRoom === chosen.roomId
      );

    for (const w of explicitWitnesses) {
      const list = murderWitnessesByPlayer[w.id] ?? [];
      list.push({
        killerId: killer.id,
        killerName: killer.displayName,
        victimId: victim.id,
        victimName: victim.displayName,
        roomId: chosen.roomId
      });
      murderWitnessesByPlayer[w.id] = list;
    }

    if (explicitWitnesses.length > 0) {
      const finder = explicitWitnesses[0]!;
      corpse.discovered = true;
      corpse.discoveredById = finder.id;
      corpse.discoveredByName = finder.displayName;
      corpse.discoveredCycle = cycle;
      corpse.discoveredStep = step;
      corpse.bodyTemperature = 'warm';
      corpseDiscoveries.push({
        corpseId: corpse.id,
        victimId: victim.id,
        victimName: victim.displayName,
        roomId: chosen.roomId,
        floor: killRoomNode.floor,
        finderId: finder.id,
        finderName: finder.displayName,
        temperature: 'warm',
        cycle,
        step,
        triggersEmergencyMeeting: true
      });
    }

    // Implicit Murder Screams (alive Good starting in adjacent wall/door rooms — no auto-alarm)
    for (const pid of aliveOrder) {
      if (pid === victim.id) continue;
      const p = players[pid]!;
      if (p.faction !== 'GOOD' || p.currentRoom === chosen.roomId) continue;
      const startNode = nodeMap.get(p.currentRoom);
      if (!startNode) continue;

      const doorAdj =
        (startNode.doorSightRoomIds?.includes(chosen.roomId) ?? false) ||
        (killRoomNode.doorSightRoomIds?.includes(startNode.id) ?? false);
      const wallAdj =
        !startNode.isOutdoor &&
        !killRoomNode.isOutdoor &&
        ((startNode.wallAdjacentRoomIds?.includes(chosen.roomId) ?? false) ||
          (killRoomNode.wallAdjacentRoomIds?.includes(startNode.id) ?? false));

      if (doorAdj || wallAdj) {
        const list = murderScreamsByPlayer[pid] ?? [];
        list.push({ roomId: chosen.roomId });
        murderScreamsByPlayer[pid] = list;
      }
    }

    workingCorpses.push(corpse);
    kills.push({
      corpseId,
      victimId: victim.id,
      victimName: victim.displayName,
      killerId: killer.id,
      mode: killMode,
      roomId: chosen.roomId,
      cycle,
      step
    });

    for (const other of killCandidates) {
      if (other.killerId !== chosen.killerId) {
        abortedKills.push({
          killerId: other.killerId,
          mode: 'kill',
          roomId: other.roomId,
          reason: 'quota_used'
        });
      }
    }
  }

  const survivingAliveOrder = aliveOrder.filter((id) => !killedPlayerIds.has(id));

  // 3. Pure-Movement 1-Step Stalk Resolution (active from Step 1; resets every step; no auto-kill)
  if (!isForcedReturn) {
    const baseDestSnapshot = new Map<string, string>();
    for (const pid of survivingAliveOrder) {
      baseDestSnapshot.set(pid, resolvedIntents[pid]!.destinationRoomId);
    }
    for (const pid of survivingAliveOrder) {
      const p = players[pid]!;
      if (p.faction !== 'EVIL') continue;
      const stalkTargetId = resolvedIntents[pid]?.stalkTargetId;
      if (!stalkTargetId) continue;

      if (devilStalkBlockedNextStep) {
        abortedKills.push({
          killerId: pid,
          mode: 'stalk',
          roomId: resolvedIntents[pid]!.destinationRoomId,
          reason: 'stalk_blocked'
        });
        resolvedIntents[pid]!.stalkTargetId = undefined;
        continue;
      }
      const target = players[stalkTargetId];
      if (!target || !target.alive || target.spectator || killedPlayerIds.has(stalkTargetId)) {
        abortedKills.push({
          killerId: pid,
          mode: 'stalk',
          roomId: resolvedIntents[pid]!.destinationRoomId,
          reason: 'invalid_target'
        });
        resolvedIntents[pid]!.stalkTargetId = undefined;
        continue;
      }
      const targetDest = baseDestSnapshot.get(stalkTargetId) ?? target.currentRoom;
      resolvedIntents[pid]!.destinationRoomId = targetDest;
    }
  }

  // 4. Build BFS shortest trails with 3-wave departure stagger at hub on Step 1
  const rawPositionsByPlayer: Record<string, string[]> = {};
  const endRoomByPlayer: Record<string, string> = {};
  const staggerByPlayer: Record<string, number> = {};
  let maxTick = 1;

  for (let idx = 0; idx < survivingAliveOrder.length; idx++) {
    const pid = survivingAliveOrder[idx]!;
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
  for (const pid of survivingAliveOrder) {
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

  // Killed victims stay stationary at their kill room (`diedAtEnd: true`)
  for (const vId of killedPlayerIds) {
    const room = players[vId]!.currentRoom;
    pathsByPlayer[vId] = {
      playerId: vId,
      startRoomId: room,
      endRoomId: room,
      positions: Array.from({ length: maxTick + 1 }, () => room),
      diedAtEnd: true
    };
    endRoomByPlayer[vId] = room;
  }

  // 5. Record killer escape direction on any undiscovered/discovered corpse missing escape info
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

  // 6. Traffic & solo Good room telemetry for Room Gimmicks and Devil scent
  const trafficByRoom: Record<string, number> = {};
  for (const pid of survivingAliveOrder) {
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
  for (const pid of survivingAliveOrder) {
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

  // 7. 3-Tier Clue Detection (surviving players only!)
  const encounters: Encounter[] = [];
  let encSeq = 0;

  for (let i = 0; i < survivingAliveOrder.length; i++) {
    const idA = survivingAliveOrder[i]!;
    const pathA = pathsByPlayer[idA]!;
    for (let j = i + 1; j < survivingAliveOrder.length; j++) {
      const idB = survivingAliveOrder[j]!;
      const pathB = pathsByPlayer[idB]!;

      let sawAtFinalRoomTick = false;
      let wasSameLastTick = false;

      for (let t = 1; t <= maxTick; t++) {
        const prevA = pathA.positions[t - 1]!;
        const currA = pathA.positions[t]!;
        const prevB = pathB.positions[t - 1]!;
        const currB = pathB.positions[t]!;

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

        const bothStationaryAtStart = prevA === currA && prevB === currB;
        const isHubDepartureWait =
          !isForcedReturn &&
          step === 1 &&
          currA === map.hubNodeId &&
          t <= Math.max(staggerByPlayer[idA] ?? 0, staggerByPlayer[idB] ?? 0) &&
          (pathA.endRoomId !== map.hubNodeId || pathB.endRoomId !== map.hubNodeId);
        const isSharedFinalRoom =
          currA === currB &&
          currA === pathA.endRoomId &&
          pathA.endRoomId === pathB.endRoomId;

        if (currA === currB && !bothStationaryAtStart && !isHubDepartureWait) {
          if (!wasSameLastTick) {
            const isMeetingHubReturn = isForcedReturn && currA === map.hubNodeId && isSharedFinalRoom;
            if (!isMeetingHubReturn) {
              const obscured = blackoutSet.has(currA);
              encSeq += 1;
              encounters.push({
                id: `enc_${cycle}_${step}_${encSeq}`,
                tick: t,
                kind: isSharedFinalRoom || t === maxTick ? 'final_room' : 'same_node',
                playerAId: idA,
                playerBId: idB,
                nodeId: currA,
                obscuredByBlackout: obscured
              });
            }
            if (isSharedFinalRoom || t === maxTick) sawAtFinalRoomTick = true;
          } else if (isSharedFinalRoom || t === maxTick) {
            sawAtFinalRoomTick = true;
          }
          wasSameLastTick = true;
        } else if (currA === currB && bothStationaryAtStart && isSharedFinalRoom && sawAtFinalRoomTick) {
          wasSameLastTick = true;
        } else {
          wasSameLastTick = false;
        }
      }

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

  const isHubStaggerWaiting = (subId: string, roomId: string, t: number): boolean =>
    !isForcedReturn &&
    step === 1 &&
    roomId === map.hubNodeId &&
    t <= (staggerByPlayer[subId] ?? 0) &&
    endRoomByPlayer[subId] !== map.hubNodeId;

  for (const observerId of survivingAliveOrder) {
    const obsPath = pathsByPlayer[observerId]!;
    const seenDoorKey = new Set<string>();
    const seenWallKey = new Set<string>();

    for (let t = 1; t <= maxTick; t++) {
      const obsNodeId = obsPath.positions[t]!;
      const obsNode = nodeMap.get(obsNodeId);
      if (!obsNode) continue;

      const nextDoorKey = new Set<string>();
      const nextWallKey = new Set<string>();

      for (const targetRoomId of obsNode.doorSightRoomIds ?? []) {
        const occupants: string[] = [];
        for (const subId of survivingAliveOrder) {
          if (subId === observerId) continue;
          if (isHubStaggerWaiting(subId, targetRoomId, t)) continue;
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

      if (!obsNode.isOutdoor) {
        for (const adjRoomId of obsNode.wallAdjacentRoomIds ?? []) {
          const adjRoom = nodeMap.get(adjRoomId);
          if (!adjRoom || adjRoom.isOutdoor) continue;

          const occupants: string[] = [];
          for (const subId of survivingAliveOrder) {
            if (subId === observerId) continue;
            if (isHubStaggerWaiting(subId, adjRoomId, t)) continue;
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
  if (!isForcedReturn) {
    for (const corpse of workingCorpses) {
      if (corpse.discovered) continue;

      const candidates = survivingAliveOrder.filter((pid) => {
        if (killerWhoKilledThisStep.get(pid) === corpse.id) return false;
        const p = players[pid]!;
        if (p.faction === 'EVIL' && resolvedIntents[pid]?.ignoreCorpse) return false;
        const path = pathsByPlayer[pid]!;
        return path.endRoomId === corpse.roomId || path.positions.includes(corpse.roomId);
      });

      if (candidates.length === 0) continue;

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
        step,
        triggersEmergencyMeeting: corpse.killedCycle === cycle
      });
    }
  }

  // 9. Enabler Tasks (auto-completed on entering task room during Roaming)
  const currentDevilHistory: DevilHistoryEntry[] = [...devilStepHistory];
  for (const pid of survivingAliveOrder) {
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
        aliveOrder: survivingAliveOrder,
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
    aliveOrder: survivingAliveOrder,
    pathsByPlayer,
    encounters,
    directionalClues,
    kills,
    abortedKills,
    murderWitnessesByPlayer,
    murderScreamsByPlayer,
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
    killedNotices,
    murderWitnessesByPlayer,
    murderScreamsByPlayer,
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
