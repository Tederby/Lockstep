import type {
  AbandonedTaskAnomaly,
  CorpseDiscoveryEvent,
  DevilStepIntel,
  DirectionalClue,
  Encounter,
  GimmickOutcome,
  GoodStepIntel,
  MapDefinition,
  MissingPlayerNotice,
  MurderScreamNotice,
  MurderWitnessNotice,
  PersonalSighting,
  PlayerState,
  PlayerTickPath,
  PublicStepIntel,
  SafeAlibiZones,
  StepKill,
  AbortedKill,
  TaskAssignment,
  TaskCompletionOutcome,
  TkpRevisitOutcome,
  WitnessAlert
} from './types.js';
import { canonicalEdge, canonicalEdgeKey } from './graph.js';

export interface SynthesizeStepIntelInput {
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  map: MapDefinition;
  players: Record<string, PlayerState>;
  aliveOrder: readonly string[];
  pathsByPlayer: Record<string, PlayerTickPath>;
  encounters: Encounter[];
  directionalClues: DirectionalClue[];
  kills: StepKill[];
  abortedKills: AbortedKill[];
  murderWitnessesByPlayer?: Record<string, MurderWitnessNotice[]>;
  murderScreamsByPlayer?: Record<string, MurderScreamNotice[]>;
  corpseDiscoveries: CorpseDiscoveryEvent[];
  missingNotices: MissingPlayerNotice[];
  abandonedAnomalies: AbandonedTaskAnomaly[];
  gimmickOutcomes: GimmickOutcome[];
  taskCompletions: TaskCompletionOutcome[];
  tkpRevisits: TkpRevisitOutcome[];
  discoveredTkpRoomIds: string[];
  activeBlackoutNodeIds: string[];
  cycleTasks: Record<string, TaskAssignment>;
  previousStepSoloRooms: string[];
  unknownSilhouetteLabel?: string;
}

export interface SynthesizedStepIntel {
  publicIntel: PublicStepIntel;
  goodIntelByPlayer: Record<string, GoodStepIntel>;
  devilIntelByPlayer: Record<string, DevilStepIntel>;
}

/**
 * Computes Safe Alibi Zones: every selectable room with zero active visitors and every edge
 * with zero traversals across the current step.
 */
export function computeSafeAlibiZones(
  map: MapDefinition,
  pathsByPlayer: Record<string, PlayerTickPath>,
  extraOccupiedRooms: readonly string[] = []
): SafeAlibiZones {
  const visitedNodes = new Set<string>(extraOccupiedRooms);
  const traversedEdges = new Set<string>();

  for (const path of Object.values(pathsByPlayer)) {
    for (let t = 0; t < path.positions.length; t++) {
      const node = path.positions[t]!;
      if (t > 0 || path.positions.every((p) => p === node)) {
        visitedNodes.add(node);
      }
      if (t >= 1) {
        const prev = path.positions[t - 1]!;
        if (prev !== node) {
          traversedEdges.add(canonicalEdgeKey(prev, node));
        }
      }
    }
  }

  const emptyNodeIds = map.nodes
    .filter((n) => n.selectable !== false && !visitedNodes.has(n.id))
    .map((n) => n.id)
    .sort();

  const emptyEdges: Array<[string, string]> = map.edges
    .map((e) => canonicalEdge(e.from, e.to))
    .filter(([u, v]) => !traversedEdges.has(canonicalEdgeKey(u, v)))
    .sort((a, b) => `${a[0]}::${a[1]}`.localeCompare(`${b[0]}::${b[1]}`));

  return { emptyNodeIds, emptyEdges };
}

/**
 * Synthesizes 3-tier asymmetric intel layers for every alive player:
 * - PublicStepIntel (no private routes or identities)
 * - GoodStepIntel (own route, 3-tier sightings, gimmick, task, TKP revisit)
 * - DevilStepIntel (own route, teammates, 3-tier Witness Alerts, Safe Alibi, High-Risk Task Radar, Solo Scent)
 */
export function synthesizeStepIntel(input: SynthesizeStepIntelInput): SynthesizedStepIntel {
  const {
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
    murderWitnessesByPlayer = {},
    murderScreamsByPlayer = {},
    corpseDiscoveries,
    missingNotices,
    abandonedAnomalies,
    gimmickOutcomes,
    taskCompletions,
    tkpRevisits,
    discoveredTkpRoomIds,
    activeBlackoutNodeIds,
    cycleTasks,
    previousStepSoloRooms,
    unknownSilhouetteLabel = 'Sosok Tak Dikenal'
  } = input;

  const deadThisStep = new Set(kills.map((k) => k.victimId));
  const gimmickByPlayer = new Map(gimmickOutcomes.map((g) => [g.playerId, g]));
  const taskCompByPlayer = new Map(taskCompletions.map((t) => [t.playerId, t]));
  const tkpByPlayer = new Map(tkpRevisits.map((r) => [r.playerId, r]));

  const buildPersonalSightings = (playerId: string): PersonalSighting[] => {
    const list: PersonalSighting[] = [];

    for (const enc of encounters) {
      if (enc.playerAId !== playerId && enc.playerBId !== playerId) continue;
      const otherId = enc.playerAId === playerId ? enc.playerBId : enc.playerAId;
      const otherPlayer = players[otherId];
      const obscured = enc.obscuredByBlackout;

      list.push({
        encounterId: enc.id,
        tick: enc.tick,
        clueTier: obscured ? 'implicit_presence' : 'explicit',
        source: enc.kind,
        otherPlayerId: obscured ? undefined : otherId,
        otherDisplayName: obscured
          ? unknownSilhouetteLabel
          : (otherPlayer?.displayName ?? otherId),
        count: obscured ? undefined : 1,
        nodeId: enc.nodeId,
        edge: enc.edge,
        obscuredByBlackout: obscured
      });
    }

    for (const clue of directionalClues) {
      if (clue.observerId !== playerId) continue;
      list.push({
        encounterId: clue.id,
        tick: clue.tick,
        clueTier: clue.clueTier,
        source: clue.source,
        otherPlayerId: undefined,
        otherDisplayName: unknownSilhouetteLabel,
        count: clue.clueTier === 'implicit_count' ? clue.count : undefined,
        nodeId: clue.roomId,
        obscuredByBlackout: clue.obscuredByBlackout
      });
    }

    return list.sort((a, b) => a.tick - b.tick || a.encounterId.localeCompare(b.encounterId));
  };

  const activeTasksList = Object.values(cycleTasks).filter((t) => {
    const owner = players[t.playerId];
    return !t.completed && owner && owner.alive && !deadThisStep.has(t.playerId);
  });

  const highRiskTaskRoomIds = activeTasksList
    .filter((t) => t.risk === 'high')
    .map((t) => t.roomId)
    .sort();

  const publicIntel: PublicStepIntel = {
    cycle,
    step,
    isForcedReturn,
    discoveredTkpRoomIds: [...new Set(discoveredTkpRoomIds)].sort(),
    activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort(),
    activeTaskCount: activeTasksList.length,
    corpseDiscoveries,
    missingNotices,
    abandonedAnomalies
  };

  const safeAlibiZones = computeSafeAlibiZones(
    map,
    pathsByPlayer,
    kills.map((k) => k.roomId)
  );

  const survivingDevils = aliveOrder
    .map((id) => players[id]!)
    .filter((p) => p && p.alive && !p.spectator && p.faction === 'EVIL' && !deadThisStep.has(p.id));

  const goodIntelByPlayer: Record<string, GoodStepIntel> = {};
  const devilIntelByPlayer: Record<string, DevilStepIntel> = {};

  for (const playerId of aliveOrder) {
    if (deadThisStep.has(playerId)) continue;
    const player = players[playerId];
    const path = pathsByPlayer[playerId];
    if (!player || !path) continue;

    const sightings = buildPersonalSightings(playerId);

    if (player.faction === 'GOOD') {
      const mWitnesses = murderWitnessesByPlayer[playerId];
      const mScreams = murderScreamsByPlayer[playerId];
      goodIntelByPlayer[playerId] = {
        playerId,
        cycle,
        step,
        isForcedReturn,
        path,
        sightings,
        ...(mWitnesses && mWitnesses.length > 0 ? { murderWitnesses: mWitnesses } : {}),
        ...(mScreams && mScreams.length > 0 ? { murderScreams: mScreams } : {}),
        gimmickOutcome: gimmickByPlayer.get(playerId),
        taskCompletion: taskCompByPlayer.get(playerId),
        tkpRevisit: tkpByPlayer.get(playerId),
        currentTask: cycleTasks[playerId],
        activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort()
      };
    } else if (player.faction === 'EVIL') {
      const witnessAlerts: WitnessAlert[] = [];

      // Explicit tick-0 murder witnesses (auto-alarm witnesses who saw this Devil kill)
      for (const [wPid, notices] of Object.entries(murderWitnessesByPlayer)) {
        for (const n of notices) {
          if (n.killerId !== playerId) continue;
          const wPlayer = players[wPid];
          if (!wPlayer || !wPlayer.alive || deadThisStep.has(wPid)) continue;
          witnessAlerts.push({
            witnessPlayerId: wPlayer.id,
            witnessDisplayName: wPlayer.displayName,
            clueTier: 'explicit',
            source: 'final_room',
            tick: 0,
            nodeId: n.roomId,
            obscuredByBlackout: false
          });
        }
      }

      for (const enc of encounters) {
        if (enc.playerAId !== playerId && enc.playerBId !== playerId) continue;
        const otherId = enc.playerAId === playerId ? enc.playerBId : enc.playerAId;
        const other = players[otherId];
        if (!other || other.faction !== 'GOOD' || !other.alive || deadThisStep.has(otherId)) continue;

        witnessAlerts.push({
          witnessPlayerId: other.id,
          witnessDisplayName: other.displayName,
          clueTier: enc.obscuredByBlackout ? 'implicit_presence' : 'explicit',
          source: enc.kind,
          tick: enc.tick,
          nodeId: enc.nodeId,
          edge: enc.edge,
          obscuredByBlackout: enc.obscuredByBlackout
        });
      }

      for (const clue of directionalClues) {
        if (!clue.subjectPlayerIds.includes(playerId)) continue;
        const observer = players[clue.observerId];
        if (!observer || observer.faction !== 'GOOD' || !observer.alive || deadThisStep.has(observer.id)) {
          continue;
        }
        witnessAlerts.push({
          witnessPlayerId: observer.id,
          witnessDisplayName: observer.displayName,
          clueTier: clue.clueTier,
          source: clue.source,
          tick: clue.tick,
          nodeId: clue.roomId,
          obscuredByBlackout: clue.obscuredByBlackout
        });
      }

      witnessAlerts.sort(
        (a, b) => a.tick - b.tick || a.witnessPlayerId.localeCompare(b.witnessPlayerId)
      );

      const teammates = survivingDevils
        .filter((mate) => mate.id !== playerId && pathsByPlayer[mate.id] !== undefined)
        .map((mate) => ({
          playerId: mate.id,
          displayName: mate.displayName,
          endRoomId: pathsByPlayer[mate.id]!.endRoomId,
          path: pathsByPlayer[mate.id]!
        }));

      const myKill = kills.find((k) => k.killerId === playerId);
      const myAbort = abortedKills.find((a) => a.killerId === playerId);

      devilIntelByPlayer[playerId] = {
        playerId,
        cycle,
        step,
        isForcedReturn,
        path,
        sightings,
        teammates,
        witnessAlerts,
        safeAlibiZones,
        highRiskTaskRoomIds,
        previousStepSoloRooms: [...previousStepSoloRooms].sort(),
        killSummary: myKill
          ? {
              targetId: myKill.victimId,
              targetName: myKill.victimName,
              roomId: myKill.roomId,
              mode: myKill.mode
            }
          : undefined,
        abortedKill: myAbort,
        gimmickOutcome: gimmickByPlayer.get(playerId),
        tkpRevisit: tkpByPlayer.get(playerId),
        activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort()
      };
    }
  }

  return {
    publicIntel,
    goodIntelByPlayer,
    devilIntelByPlayer
  };
}
