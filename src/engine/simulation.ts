import type {
  AnalystReport,
  BlockedKill,
  DirectionalClue,
  Encounter,
  MapDefinition,
  NightDeath,
  NightIntent,
  NightSimulationResult,
  PathWaypoint,
  PlayerState,
  PlayerTickPath,
  TaskAssignment
} from './types.js';
import type { SeededRng } from './rng.js';
import {
  buildAdjacency,
  buildMultiWaypointPath,
  canonicalEdge,
  findShortestPath,
  getNodeMap
} from './graph.js';
import { evaluateTasks } from './tasks.js';
import { synthesizeAsymmetricIntel } from './intel.js';

export interface SimulateNightInput {
  round: number;
  map: MapDefinition;
  players: Record<string, PlayerState>;
  playerOrder: readonly string[];
  intents: Record<string, NightIntent>;
  taskAssignments: Record<string, TaskAssignment>;
  activeBlackoutNodeIds: readonly string[];
  night1NoKill: boolean;
  tasksCompletedBeforeNight: number;
  taskGoalTotal: number;
  rng: SeededRng;
  unknownSilhouetteLabel?: string;
  formatAdjacentFound?: (roomNames: string[]) => string;
  formatAdjacentQuiet?: string;
}

/**
 * Computes deterministic departure stagger offset for Night 1 hub launches
 * to mitigate Tick 1 rush-hour collisions.
 * Night 2+ players depart from their previous standby room with 0 stagger.
 */
export function computeStaggerTicks(round: number, playerIndex: number, role: PlayerState['role']): number {
  if (round > 1) return 0;
  // Deterministic 0 or 1 tick offset combining role bucket and seat parity
  const roleOffset = role === 'killer' || role === 'analyst' ? 1 : 0;
  return (playerIndex + roleOffset) % 2;
}

interface RawPathBuild {
  startRoomId: string;
  standbyRoomId: string;
  staggerTicks: number;
  positions: string[];
  waypoints: PathWaypoint[];
}

function buildBaselinePath(
  round: number,
  playerIndex: number,
  player: PlayerState,
  intent: NightIntent,
  task: TaskAssignment | undefined,
  map: MapDefinition,
  adjacency: Map<string, string[]>
): RawPathBuild {
  const startRoomId = round === 1 ? map.hubNodeId : player.currentRoom;
  const standbyRoomId = intent.standbyRoomId;
  const staggerTicks = computeStaggerTicks(round, playerIndex, player.role);

  const positions: string[] = [];
  for (let s = 0; s < staggerTicks; s++) {
    positions.push(startRoomId);
  }

  const waypoints: PathWaypoint[] = [{ roomId: startRoomId, kind: 'start', tick: 0 }];

  const shouldVisitTask =
    player.faction === 'GOOD' &&
    task !== undefined &&
    Boolean(intent.performTask);

  if (shouldVisitTask && task) {
    const leg1 = findShortestPath(map, startRoomId, task.roomId, adjacency);
    const leg2 = findShortestPath(map, task.roomId, standbyRoomId, adjacency);

    const leg1StartIdx = positions.length;
    for (const node of leg1) {
      positions.push(node);
    }
    const taskArrivalTick = leg1StartIdx + leg1.length - 1;
    waypoints.push({ roomId: task.roomId, kind: 'task', tick: taskArrivalTick });

    for (let i = 1; i < leg2.length; i++) {
      positions.push(leg2[i]!);
    }
    const standbyTick = positions.length - 1;
    waypoints.push({ roomId: standbyRoomId, kind: 'standby', tick: standbyTick });
  } else {
    const full = buildMultiWaypointPath(map, [startRoomId, standbyRoomId], adjacency);
    for (const node of full) {
      positions.push(node);
    }
    waypoints.push({ roomId: standbyRoomId, kind: 'standby', tick: positions.length - 1 });
  }

  return {
    startRoomId,
    standbyRoomId,
    staggerTicks,
    positions,
    waypoints
  };
}

/**
 * Pure deterministic Discrete-Tick Night Simulation Engine.
 * Handles:
 * - Rush-hour stagger (Night 1) and previous-standby start (Night 2+)
 * - Selective Task waypoints & Amber Flag Sector Blackouts
 * - Target-Intercept Kill routing (Killer Start -> Target Standby -> Killer Standby)
 * - Medic Protection blocking (Killer still walks full route and can be witnessed)
 * - Same-Node & Edge-Swap Hallway collision detection with Blackout silhouette masking
 * - Analyst room/player trace intel
 * - Asymmetric Public / Good / Evil Cheat-Sheet intel synthesis
 */
export function simulateNight(input: SimulateNightInput): NightSimulationResult {
  const {
    round,
    map,
    players,
    playerOrder,
    intents,
    taskAssignments,
    activeBlackoutNodeIds,
    night1NoKill,
    tasksCompletedBeforeNight,
    taskGoalTotal,
    rng,
    unknownSilhouetteLabel = 'Sosok Tak Dikenal',
    formatAdjacentFound,
    formatAdjacentQuiet
  } = input;

  const adjacency = buildAdjacency(map);
  const nodeLookup = getNodeMap(map);
  const blackoutSet = new Set<string>(activeBlackoutNodeIds);
  const selectableNonHubNodes = map.nodes.filter(
    (n) => n.selectable !== false && n.id !== map.hubNodeId
  );

  const aliveOrder = playerOrder.filter((id) => {
    const p = players[id];
    return p !== undefined && p.alive && !p.spectator;
  });

  // 1. Resolve missing/invalid intents deterministically so every alive player has a valid Standby Room.
  const resolvedIntents: Record<string, NightIntent> = {};
  for (const playerId of aliveOrder) {
    const player = players[playerId]!;
    const raw = intents[playerId];
    const validStandby =
      raw && nodeLookup.has(raw.standbyRoomId)
        ? raw.standbyRoomId
        : round === 1
          ? rng.pick(selectableNonHubNodes.length > 0 ? selectableNonHubNodes : map.nodes).id
          : player.currentRoom;

    resolvedIntents[playerId] = {
      playerId,
      standbyRoomId: validStandby,
      performTask: raw?.performTask ?? false,
      killTargetId: raw?.killTargetId,
      protectTargetId: raw?.protectTargetId,
      inspectMode: raw?.inspectMode,
      inspectTargetId: raw?.inspectTargetId
    };
  }

  // 2. Collect valid Medic protections (respecting no-consecutive-same-target rule).
  const protectedByTarget = new Map<string, string>(); // targetId -> medicId
  for (const playerId of aliveOrder) {
    const player = players[playerId]!;
    if (player.role !== 'medic') continue;
    const targetId = resolvedIntents[playerId]?.protectTargetId;
    if (!targetId) continue;
    const target = players[targetId];
    if (!target || !target.alive || target.spectator) continue;
    if (player.lastProtectedTargetId === targetId) continue;
    protectedByTarget.set(targetId, playerId);
  }

  // 3. Build baseline paths for all alive non-executing players first (so we know Target's destination & arrival tick).
  const rawPaths: Record<string, RawPathBuild> = {};
  for (let idx = 0; idx < aliveOrder.length; idx++) {
    const playerId = aliveOrder[idx]!;
    const player = players[playerId]!;
    rawPaths[playerId] = buildBaselinePath(
      round,
      idx,
      player,
      resolvedIntents[playerId]!,
      taskAssignments[playerId],
      map,
      adjacency
    );
  }

  // 4. Resolve coordinated Evil Target-Intercept Kill (if kills are enabled this night).
  const noKillNight = round === 1 && night1NoKill;
  const deaths: NightDeath[] = [];
  const blockedKills: BlockedKill[] = [];
  const diedAtTickByPlayer = new Map<string, { tick: number; roomId: string }>();

  if (!noKillNight) {
    const killerVotes = new Map<string, string[]>(); // targetId -> killerIds[]
    for (const playerId of aliveOrder) {
      const player = players[playerId]!;
      if (player.role !== 'killer') continue;
      const targetId = resolvedIntents[playerId]?.killTargetId;
      if (!targetId) continue;
      const target = players[targetId];
      if (!target || !target.alive || target.spectator || target.faction === 'EVIL') continue;
      const voters = killerVotes.get(targetId) ?? [];
      voters.push(playerId);
      killerVotes.set(targetId, voters);
    }

    // Pick majority / consensus target (tie-break deterministically by first target in map order).
    let chosenTargetId: string | null = null;
    let winningVoters: string[] = [];
    let highestVotes = 0;

    for (const [targetId, voters] of killerVotes.entries()) {
      if (voters.length > highestVotes) {
        highestVotes = voters.length;
        chosenTargetId = targetId;
        winningVoters = voters;
      }
    }

    // Among killers who agreed on the target, select the physically closest killer to
    // the target's Standby Room; break equidistant ties via deterministic round rotation
    // so the same killer is not permanently forced to take all physical risk.
    let executingKillerId: string | null = null;
    if (chosenTargetId && winningVoters.length > 0) {
      const targetDest = rawPaths[chosenTargetId]!.standbyRoomId;
      let minDist = Number.POSITIVE_INFINITY;
      let closestVoters: string[] = [];

      for (const killerId of winningVoters) {
        const killerStart = round === 1 ? map.hubNodeId : players[killerId]!.currentRoom;
        const dist = findShortestPath(map, killerStart, targetDest, adjacency).length - 1;
        if (dist < minDist) {
          minDist = dist;
          closestVoters = [killerId];
        } else if (dist === minDist) {
          closestVoters.push(killerId);
        }
      }

      const rotationIndex = Math.max(0, round - 1) % closestVoters.length;
      executingKillerId = closestVoters[rotationIndex]!;
    }

    if (chosenTargetId && executingKillerId) {
      const killerIndex = aliveOrder.indexOf(executingKillerId);
      const killer = players[executingKillerId]!;
      const killerIntent = resolvedIntents[executingKillerId]!;
      const target = players[chosenTargetId]!;
      const targetPath = rawPaths[chosenTargetId]!;

      const targetDestRoomId = targetPath.standbyRoomId;
      const targetArrivalTick = targetPath.positions.length - 1;

      const killerStartRoomId = round === 1 ? map.hubNodeId : killer.currentRoom;
      const killerStagger = computeStaggerTicks(round, killerIndex, killer.role);
      const leg1 = findShortestPath(map, killerStartRoomId, targetDestRoomId, adjacency);
      const leg2 = findShortestPath(map, targetDestRoomId, killerIntent.standbyRoomId, adjacency);

      const killerPositions: string[] = [];
      for (let s = 0; s < killerStagger; s++) {
        killerPositions.push(killerStartRoomId);
      }
      for (const node of leg1) {
        killerPositions.push(node);
      }

      const killerArriveAtTargetTick = killerPositions.length - 1;
      // Wait at target's destination if killer arrived early so intercept occurs when target is present.
      while (killerPositions.length - 1 < targetArrivalTick) {
        killerPositions.push(targetDestRoomId);
      }

      const killTick = Math.max(killerArriveAtTargetTick, targetArrivalTick);

      // Depart to Killer's Standby Room (alibi) after intercept attempt.
      for (let i = 1; i < leg2.length; i++) {
        killerPositions.push(leg2[i]!);
      }

      const killerWaypoints: PathWaypoint[] = [
        { roomId: killerStartRoomId, kind: 'start', tick: 0 },
        { roomId: targetDestRoomId, kind: 'kill_site', tick: killTick },
        { roomId: killerIntent.standbyRoomId, kind: 'standby', tick: killerPositions.length - 1 }
      ];

      rawPaths[executingKillerId] = {
        startRoomId: killerStartRoomId,
        standbyRoomId: killerIntent.standbyRoomId,
        staggerTicks: killerStagger,
        positions: killerPositions,
        waypoints: killerWaypoints
      };

      const protectingMedicId = protectedByTarget.get(chosenTargetId);
      if (protectingMedicId) {
        blockedKills.push({
          killerId: executingKillerId,
          targetId: chosenTargetId,
          medicId: protectingMedicId,
          roomId: targetDestRoomId,
          tick: killTick
        });
      } else {
        deaths.push({
          victimId: chosenTargetId,
          victimName: target.displayName,
          killerId: executingKillerId,
          roomId: targetDestRoomId,
          tick: killTick
        });
        diedAtTickByPlayer.set(chosenTargetId, { tick: killTick, roomId: targetDestRoomId });
      }
    }
  }

  // 5. Normalize all timelines to uniform `maxTick` length (players remain at standby room after arrival).
  let maxTick = 1;
  for (const raw of Object.values(rawPaths)) {
    maxTick = Math.max(maxTick, raw.positions.length - 1);
  }

  const pathsByPlayer: Record<string, PlayerTickPath> = {};
  for (const playerId of aliveOrder) {
    const raw = rawPaths[playerId]!;
    const padded = [...raw.positions];
    const finalRoom = padded[padded.length - 1]!;
    while (padded.length <= maxTick) {
      padded.push(finalRoom);
    }
    const deathInfo = diedAtTickByPlayer.get(playerId);
    pathsByPlayer[playerId] = {
      playerId,
      startRoomId: raw.startRoomId,
      standbyRoomId: raw.standbyRoomId,
      staggerTicks: raw.staggerTicks,
      positions: padded,
      waypoints: raw.waypoints,
      diedAtTick: deathInfo?.tick,
      diedAtRoomId: deathInfo?.roomId
    };
  }

  // 6. Discrete-tick collision detection: Same-Node AND Edge-Swap Hallway collisions.
  const encounters: Encounter[] = [];
  let encounterSeq = 0;

  for (let i = 0; i < aliveOrder.length; i++) {
    const idA = aliveOrder[i]!;
    const pathA = pathsByPlayer[idA]!;
    for (let j = i + 1; j < aliveOrder.length; j++) {
      const idB = aliveOrder[j]!;
      const pathB = pathsByPlayer[idB]!;

      let wasSameNodeLastTick = false;

      for (let t = 1; t <= maxTick; t++) {
        const aAlivePrev = pathA.diedAtTick === undefined || t - 1 < pathA.diedAtTick;
        const bAlivePrev = pathB.diedAtTick === undefined || t - 1 < pathB.diedAtTick;
        const aAliveNow = pathA.diedAtTick === undefined || t < pathA.diedAtTick;
        const bAliveNow = pathB.diedAtTick === undefined || t < pathB.diedAtTick;

        const prevA = pathA.positions[t - 1]!;
        const currA = pathA.positions[t]!;
        const prevB = pathB.positions[t - 1]!;
        const currB = pathB.positions[t]!;

        // Edge-Swap Hallway Collision: A moved u->v while B moved v->u on tick t.
        if (aAlivePrev && bAlivePrev && currA === prevB && currB === prevA && currA !== prevA) {
          const edge = canonicalEdge(prevA, currA);
          const obscured = blackoutSet.has(edge[0]) || blackoutSet.has(edge[1]);
          encounterSeq += 1;
          encounters.push({
            id: `enc_${round}_${encounterSeq}`,
            tick: t,
            kind: 'edge_swap',
            playerAId: idA,
            playerBId: idB,
            edge,
            obscuredByBlackout: obscured
          });
          wasSameNodeLastTick = false;
          continue;
        }

        // Same-Node Collision: both occupy the same room at tick t while alive.
        if (aAliveNow && bAliveNow && currA === currB) {
          // Exclude Night 1 initial hub waiting prior to staggered departure.
          const isNight1HubWait =
            round === 1 &&
            currA === map.hubNodeId &&
            t <= Math.max(pathA.staggerTicks, pathB.staggerTicks) &&
            pathA.standbyRoomId !== map.hubNodeId &&
            pathB.standbyRoomId !== map.hubNodeId;

          if (!isNight1HubWait && !wasSameNodeLastTick) {
            const obscured = blackoutSet.has(currA);
            encounterSeq += 1;
            encounters.push({
              id: `enc_${round}_${encounterSeq}`,
              tick: t,
              kind: 'same_node',
              playerAId: idA,
              playerBId: idB,
              nodeId: currA,
              obscuredByBlackout: obscured
            });
          }
          wasSameNodeLastTick = !isNight1HubWait;
        } else {
          wasSameNodeLastTick = false;
        }
      }
    }
  }

  // 6b. Directional Explicit (doorway line-of-sight) & Implicit (indoor wall-adjacent audio) clues.
  const directionalClues: DirectionalClue[] = [];
  let clueSeq = 0;

  for (const observerId of aliveOrder) {
    const obsPath = pathsByPlayer[observerId]!;
    const obsLimit = obsPath.diedAtTick !== undefined ? obsPath.diedAtTick - 1 : maxTick;
    const seenDoorPairs = new Set<string>(); // `${roomId}::${subjectId}` consecutive dedup
    const seenWallRooms = new Set<string>(); // `${roomId}::${subjectsKey}` consecutive dedup

    for (let t = 1; t <= obsLimit; t++) {
      const obsNodeId = obsPath.positions[t]!;
      const obsNode = nodeLookup.get(obsNodeId);
      if (!obsNode) continue;

      const isNight1HubWait =
        round === 1 &&
        obsNodeId === map.hubNodeId &&
        t <= obsPath.staggerTicks &&
        obsPath.standbyRoomId !== map.hubNodeId;
      if (isNight1HubWait) continue;

      const nextDoorPairs = new Set<string>();
      const nextWallRooms = new Set<string>();

      // Explicit Doorway Sight: observer passes directly in front of room's doorway.
      for (const targetRoomId of obsNode.doorSightRoomIds ?? []) {
        const obscured = blackoutSet.has(obsNodeId) || blackoutSet.has(targetRoomId);
        for (const subjectId of aliveOrder) {
          if (subjectId === observerId) continue;
          const subPath = pathsByPlayer[subjectId]!;
          const subAlive = subPath.diedAtTick === undefined || t < subPath.diedAtTick;
          if (!subAlive) continue;
          if (subPath.positions[t] !== targetRoomId) continue;

          const pairKey = `${targetRoomId}::${subjectId}`;
          nextDoorPairs.add(pairKey);
          if (!seenDoorPairs.has(pairKey)) {
            clueSeq += 1;
            directionalClues.push({
              id: `clue_${round}_${clueSeq}`,
              observerId,
              tick: t,
              clueType: obscured ? 'implicit' : 'explicit',
              source: 'door_sight',
              roomId: targetRoomId,
              subjectPlayerIds: [subjectId],
              obscuredByBlackout: obscured
            });
          }
        }
      }

      // Implicit Wall Audio: strictly INDOOR ONLY (observer indoor + target room indoor).
      if (!obsNode.isOutdoor) {
        for (const adjRoomId of obsNode.wallAdjacentRoomIds ?? []) {
          const adjRoom = nodeLookup.get(adjRoomId);
          if (!adjRoom || adjRoom.isOutdoor) continue;

          const occupants: string[] = [];
          for (const subjectId of aliveOrder) {
            if (subjectId === observerId) continue;
            const subPath = pathsByPlayer[subjectId]!;
            const subAlive = subPath.diedAtTick === undefined || t < subPath.diedAtTick;
            if (!subAlive) continue;
            if (subPath.positions[t] === adjRoomId) {
              occupants.push(subjectId);
            }
          }

          if (occupants.length > 0) {
            occupants.sort();
            const wallKey = `${adjRoomId}::${occupants.join(',')}`;
            nextWallRooms.add(wallKey);
            if (!seenWallRooms.has(wallKey)) {
              clueSeq += 1;
              directionalClues.push({
                id: `clue_${round}_${clueSeq}`,
                observerId,
                tick: t,
                clueType: 'implicit',
                source: 'wall_audio',
                roomId: adjRoomId,
                subjectPlayerIds: occupants,
                obscuredByBlackout: blackoutSet.has(adjRoomId)
              });
            }
          }
        }
      }

      seenDoorPairs.clear();
      for (const k of nextDoorPairs) seenDoorPairs.add(k);
      seenWallRooms.clear();
      for (const k of nextWallRooms) seenWallRooms.add(k);
    }
  }

  // 7. Evaluate Selective Tasks & Amber Flags (next-night Sector Blackouts).
  const performedByPlayer: Record<string, boolean> = {};
  for (const playerId of aliveOrder) {
    performedByPlayer[playerId] = Boolean(resolvedIntents[playerId]?.performTask);
  }

  const taskEval = evaluateTasks({
    assignments: taskAssignments,
    pathsByPlayer,
    performedByPlayer,
    map,
    formatAdjacentFound,
    formatAdjacentQuiet
  });

  // 8. Generate Analyst (`Pengamat`) objective intel reports.
  const analystReports: Record<string, AnalystReport> = {};
  for (const playerId of aliveOrder) {
    const player = players[playerId]!;
    if (player.role !== 'analyst') continue;
    if (diedAtTickByPlayer.has(playerId)) continue;

    const intent = resolvedIntents[playerId]!;
    if (intent.inspectMode === 'room' && intent.inspectTargetId && nodeLookup.has(intent.inspectTargetId)) {
      const roomId = intent.inspectTargetId;
      const roomName = nodeLookup.get(roomId)?.name ?? roomId;
      const roomObscured = blackoutSet.has(roomId);
      const visitors: NonNullable<AnalystReport['visitors']> = [];

      for (const otherId of aliveOrder) {
        if (otherId === playerId) continue;
        const pPath = pathsByPlayer[otherId]!;
        const limit = pPath.diedAtTick ?? maxTick;
        let firstVisitTick: number | null = null;
        for (let t = 1; t <= limit; t++) {
          const isNight1HubPreDep =
            round === 1 &&
            roomId === map.hubNodeId &&
            t <= pPath.staggerTicks &&
            pPath.standbyRoomId !== map.hubNodeId;
          if (!isNight1HubPreDep && pPath.positions[t] === roomId) {
            firstVisitTick = t;
            break;
          }
        }
        if (firstVisitTick !== null) {
          visitors.push({
            playerId: roomObscured ? undefined : otherId,
            displayName: roomObscured ? unknownSilhouetteLabel : players[otherId]!.displayName,
            tick: firstVisitTick,
            obscured: roomObscured
          });
        }
      }
      visitors.sort((a, b) => a.tick - b.tick || a.displayName.localeCompare(b.displayName));

      const summary =
        visitors.length === 0
          ? `Sensor **${roomName}** mencatat 0 pengunjung semalam.`
          : `Sensor **${roomName}** mendeteksi: ${visitors.map((v) => `${v.displayName} (T${v.tick})`).join(', ')}.`;

      analystReports[playerId] = {
        analystId: playerId,
        mode: 'room',
        targetId: roomId,
        summary,
        visitors
      };
    } else if (
      intent.inspectMode === 'player' &&
      intent.inspectTargetId &&
      pathsByPlayer[intent.inspectTargetId]
    ) {
      const targetId = intent.inspectTargetId;
      const targetPlayer = players[targetId]!;
      const targetPath = pathsByPlayer[targetId]!;
      const trace: NonNullable<AnalystReport['playerTrace']> = [];

      let lastRecorded: string | null = null;
      const limit = targetPath.diedAtTick ?? maxTick;
      for (let t = 0; t <= limit; t++) {
        const room = targetPath.positions[t]!;
        if (room !== lastRecorded) {
          trace.push({ roomId: room, tick: t });
          lastRecorded = room;
        }
      }

      const traceText = trace
        .map((step) => `${nodeLookup.get(step.roomId)?.shortLabel ?? step.roomId} (T${step.tick})`)
        .join(' -> ');

      analystReports[playerId] = {
        analystId: playerId,
        mode: 'player',
        targetId,
        summary: `Jejak pergerakan **${targetPlayer.displayName}**: ${traceText}.`,
        playerTrace: trace
      };
    }
  }

  // 9. Synthesize Asymmetric Intel (Public, Good Raw Intel, Evil Cheat Sheet).
  const synthesized = synthesizeAsymmetricIntel({
    round,
    map,
    players,
    pathsByPlayer,
    encounters,
    directionalClues,
    deaths,
    blockedKills,
    taskOutcomes: taskEval.outcomes,
    analystReports,
    activeBlackoutNodeIds: [...activeBlackoutNodeIds],
    nextBlackoutNodeIds: taskEval.nextBlackoutNodeIds,
    tasksCompletedTotal: tasksCompletedBeforeNight + taskEval.completedCount,
    taskGoalTotal,
    noKillNight,
    unknownSilhouetteLabel
  });

  return {
    round,
    maxTick,
    pathsByPlayer,
    encounters,
    directionalClues,
    deaths,
    blockedKills,
    taskOutcomes: taskEval.outcomes,
    analystReports,
    activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort(),
    nextBlackoutNodeIds: taskEval.nextBlackoutNodeIds,
    publicIntel: synthesized.publicIntel,
    goodIntelByPlayer: synthesized.goodIntelByPlayer,
    evilIntelByPlayer: synthesized.evilIntelByPlayer
  };
}
