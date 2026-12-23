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

  const encounterSourceRank = (kind: Encounter['kind']): number =>
    kind === 'final_room' ? 3 : kind === 'same_node' ? 2 : 1;

  const witnessTierRank = (tier: WitnessAlert['clueTier']): number =>
    tier === 'explicit' ? 3 : tier === 'implicit_count' ? 2 : 1;

  const witnessSourceRank = (source: WitnessAlert['source']): number =>
    source === 'final_room'
      ? 5
      : source === 'same_node'
        ? 4
        : source === 'edge_swap'
          ? 3
          : source === 'door_sight'
            ? 2
            : 1;

  const buildPersonalSightings = (playerId: string): PersonalSighting[] => {
    const explicitByOther = new Map<string, PersonalSighting>();
    const explicitSubjectsByRoom = new Map<string, Set<string>>();
    const implicitByRoom = new Map<string, PersonalSighting>();
    const ownEndRoom = pathsByPlayer[playerId]?.endRoomId;

    const upsertImplicitRoom = (roomKey: string, candidate: PersonalSighting) => {
      const existing = implicitByRoom.get(roomKey);
      if (!existing) {
        implicitByRoom.set(roomKey, candidate);
        return;
      }
      const existingIsCount = existing.clueTier === 'implicit_count';
      const candidateIsCount = candidate.clueTier === 'implicit_count';
      if (candidateIsCount && !existingIsCount) {
        implicitByRoom.set(roomKey, candidate);
      } else if (candidateIsCount && existingIsCount) {
        if ((candidate.count ?? 1) > (existing.count ?? 1)) {
          implicitByRoom.set(roomKey, candidate);
        }
      }
    };

    for (const enc of encounters) {
      if (enc.playerAId !== playerId && enc.playerBId !== playerId) continue;
      const otherId = enc.playerAId === playerId ? enc.playerBId : enc.playerAId;
      const otherPlayer = players[otherId];
      const obscured = enc.obscuredByBlackout;

      if (obscured) {
        const roomKey = enc.nodeId ?? (enc.edge ? `${enc.edge[0]}::${enc.edge[1]}` : enc.id);
        upsertImplicitRoom(roomKey, {
          encounterId: enc.id,
          tick: enc.tick,
          clueTier: 'implicit_presence',
          source: enc.kind,
          otherPlayerId: undefined,
          otherDisplayName: unknownSilhouetteLabel,
          count: undefined,
          nodeId: enc.nodeId,
          edge: enc.edge,
          obscuredByBlackout: true
        });
        continue;
      }

      if (enc.nodeId) {
        let set = explicitSubjectsByRoom.get(enc.nodeId);
        if (!set) {
          set = new Set<string>();
          explicitSubjectsByRoom.set(enc.nodeId, set);
        }
        set.add(otherId);
      }

      const candidate: PersonalSighting = {
        encounterId: enc.id,
        tick: enc.tick,
        clueTier: 'explicit',
        source: enc.kind,
        otherPlayerId: otherId,
        otherDisplayName: otherPlayer?.displayName ?? otherId,
        count: 1,
        nodeId: enc.nodeId,
        edge: enc.edge,
        obscuredByBlackout: false
      };

      const prev = explicitByOther.get(otherId);
      if (!prev) {
        explicitByOther.set(otherId, candidate);
      } else {
        const prevRank = encounterSourceRank(prev.source as Encounter['kind']);
        const nextRank = encounterSourceRank(enc.kind);
        if (nextRank > prevRank || (nextRank === prevRank && candidate.tick > prev.tick)) {
          explicitByOther.set(otherId, candidate);
        }
      }
    }

    for (const clue of directionalClues) {
      if (clue.observerId !== playerId) continue;
      const seenExplicitInRoom = explicitSubjectsByRoom.get(clue.roomId);
      const remainingSubjects = clue.subjectPlayerIds.filter((subId) => {
        if (seenExplicitInRoom?.has(subId)) return false;
        // If this room is the observer's own final room and not obscured, anyone explicitly seen there is already known
        if (clue.roomId === ownEndRoom && !clue.obscuredByBlackout && explicitByOther.has(subId)) {
          return false;
        }
        return true;
      });
      if (remainingSubjects.length === 0) continue;

      const tier = clue.obscuredByBlackout ? 'implicit_presence' : clue.clueTier;
      upsertImplicitRoom(clue.roomId, {
        encounterId: clue.id,
        tick: clue.tick,
        clueTier: tier,
        source: clue.source,
        otherPlayerId: undefined,
        otherDisplayName: unknownSilhouetteLabel,
        count: tier === 'implicit_count' ? remainingSubjects.length : undefined,
        nodeId: clue.roomId,
        obscuredByBlackout: clue.obscuredByBlackout
      });
    }

    const list: PersonalSighting[] = [
      ...explicitByOther.values(),
      ...implicitByRoom.values()
    ];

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

      // Deduplicate witness alerts per witnessPlayerId keeping highest-severity tier & source
      const dedupedWitnessByPlayer = new Map<string, WitnessAlert>();
      for (const alert of witnessAlerts) {
        const prev = dedupedWitnessByPlayer.get(alert.witnessPlayerId);
        if (!prev) {
          dedupedWitnessByPlayer.set(alert.witnessPlayerId, alert);
          continue;
        }
        const prevTier = witnessTierRank(prev.clueTier);
        const nextTier = witnessTierRank(alert.clueTier);
        const prevSrc = witnessSourceRank(prev.source);
        const nextSrc = witnessSourceRank(alert.source);
        if (
          nextTier > prevTier ||
          (nextTier === prevTier && (nextSrc > prevSrc || (nextSrc === prevSrc && alert.tick > prev.tick)))
        ) {
          dedupedWitnessByPlayer.set(alert.witnessPlayerId, alert);
        }
      }

      const finalWitnessAlerts = [...dedupedWitnessByPlayer.values()].sort(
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
        witnessAlerts: finalWitnessAlerts,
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
