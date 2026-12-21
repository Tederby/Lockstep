import type {
  AnalystReport,
  BlockedKill,
  Encounter,
  EvilTacticalIntel,
  GoodPersonalIntel,
  MapDefinition,
  NightDeath,
  PersonalSighting,
  PlayerState,
  PlayerTickPath,
  PublicIntel,
  SafeAlibiZones,
  TaskOutcome,
  WitnessAlert
} from './types.js';
import { canonicalEdge, canonicalEdgeKey } from './graph.js';

export interface SynthesizeIntelInput {
  round: number;
  map: MapDefinition;
  players: Record<string, PlayerState>;
  pathsByPlayer: Record<string, PlayerTickPath>;
  encounters: Encounter[];
  deaths: NightDeath[];
  blockedKills: BlockedKill[];
  taskOutcomes: TaskOutcome[];
  analystReports: Record<string, AnalystReport>;
  activeBlackoutNodeIds: string[];
  nextBlackoutNodeIds: string[];
  tasksCompletedTotal: number;
  taskGoalTotal: number;
  noKillNight: boolean;
  unknownSilhouetteLabel?: string;
}

export interface SynthesizedIntel {
  publicIntel: PublicIntel;
  goodIntelByPlayer: Record<string, GoodPersonalIntel>;
  evilIntelByPlayer: Record<string, EvilTacticalIntel>;
}

/**
 * Computes Safe Alibi Zones: every node with zero active visitors and every edge
 * with zero traversals across the entire night.
 */
export function computeSafeAlibiZones(
  round: number,
  map: MapDefinition,
  pathsByPlayer: Record<string, PlayerTickPath>,
  deaths: readonly NightDeath[]
): SafeAlibiZones {
  const visitedNodes = new Set<string>();
  const traversedEdges = new Set<string>();

  for (const death of deaths) {
    visitedNodes.add(death.roomId);
  }

  for (const path of Object.values(pathsByPlayer)) {
    const lastActiveTick =
      path.diedAtTick !== undefined
        ? Math.min(path.diedAtTick, path.positions.length - 1)
        : path.positions.length - 1;

    for (let t = 0; t <= lastActiveTick; t++) {
      const node = path.positions[t]!;
      // On Night 1, ignore initial hub spawn wait before departure when computing
      // whether anyone actually visited or stayed in the hub.
      const isNight1HubPreDeparture =
        round === 1 &&
        node === map.hubNodeId &&
        t <= path.staggerTicks &&
        path.standbyRoomId !== map.hubNodeId;

      if (!isNight1HubPreDeparture) {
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
    .map((n) => n.id)
    .filter((id) => !visitedNodes.has(id))
    .sort();

  const emptyEdges: Array<[string, string]> = map.edges
    .map((e) => canonicalEdge(e.from, e.to))
    .filter(([u, v]) => !traversedEdges.has(canonicalEdgeKey(u, v)))
    .sort((a, b) => `${a[0]}::${a[1]}`.localeCompare(`${b[0]}::${b[1]}`));

  return { emptyNodeIds, emptyEdges };
}

/**
 * Produces the three asymmetric intel layers from raw simulation output:
 * 1) PublicIntel (macro state only, zero routes/sightings)
 * 2) GoodPersonalIntel (own path, raw sightings, task clue, analyst/medic feedback)
 * 3) EvilTacticalIntel (own path, teammate positions, Red Witness Halos, Green Safe Alibi Zones)
 */
export function synthesizeAsymmetricIntel(input: SynthesizeIntelInput): SynthesizedIntel {
  const {
    round,
    map,
    players,
    pathsByPlayer,
    encounters,
    deaths,
    blockedKills,
    taskOutcomes,
    analystReports,
    activeBlackoutNodeIds,
    nextBlackoutNodeIds,
    tasksCompletedTotal,
    taskGoalTotal,
    noKillNight,
    unknownSilhouetteLabel = 'Sosok Tak Dikenal'
  } = input;

  const deadIds = new Set(deaths.map((d) => d.victimId));
  const taskByPlayer = new Map<string, TaskOutcome>();
  for (const outcome of taskOutcomes) {
    taskByPlayer.set(outcome.playerId, outcome);
  }

  const medicSavedIds = new Set(blockedKills.map((b) => b.medicId));

  const buildPersonalSightings = (playerId: string): PersonalSighting[] => {
    const list: PersonalSighting[] = [];
    for (const enc of encounters) {
      if (enc.playerAId !== playerId && enc.playerBId !== playerId) continue;
      const otherId = enc.playerAId === playerId ? enc.playerBId : enc.playerAId;
      const otherPlayer = players[otherId];
      list.push({
        encounterId: enc.id,
        tick: enc.tick,
        kind: enc.kind,
        otherPlayerId: enc.obscuredByBlackout ? undefined : otherId,
        otherDisplayName: enc.obscuredByBlackout
          ? unknownSilhouetteLabel
          : (otherPlayer?.displayName ?? otherId),
        nodeId: enc.nodeId,
        edge: enc.edge,
        obscuredByBlackout: enc.obscuredByBlackout
      });
    }
    return list.sort((a, b) => a.tick - b.tick || a.encounterId.localeCompare(b.encounterId));
  };

  const publicIntel: PublicIntel = {
    round,
    deaths: deaths.map((d) => ({
      victimId: d.victimId,
      victimName: d.victimName,
      roomId: d.roomId
    })),
    activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort(),
    nextBlackoutNodeIds: [...nextBlackoutNodeIds].sort(),
    systemAnomalyNodeIds: [...nextBlackoutNodeIds].sort(),
    taskProgress: {
      completedTotal: tasksCompletedTotal,
      targetTotal: taskGoalTotal
    },
    noKillNight
  };

  const safeAlibiZones = computeSafeAlibiZones(round, map, pathsByPlayer, deaths);

  const goodIntelByPlayer: Record<string, GoodPersonalIntel> = {};
  const evilIntelByPlayer: Record<string, EvilTacticalIntel> = {};

  const aliveEvilPlayers = Object.values(players).filter(
    (p) => p.alive && !p.spectator && p.faction === 'EVIL' && !deadIds.has(p.id)
  );

  for (const player of Object.values(players)) {
    if (!player.alive || player.spectator || deadIds.has(player.id)) continue;
    const path = pathsByPlayer[player.id];
    if (!path) continue;

    const sightings = buildPersonalSightings(player.id);

    if (player.faction === 'GOOD') {
      goodIntelByPlayer[player.id] = {
        playerId: player.id,
        round,
        path,
        sightings,
        taskOutcome: taskByPlayer.get(player.id),
        analystReport: analystReports[player.id],
        medicSavedTarget: medicSavedIds.has(player.id) ? true : undefined,
        activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort()
      };
    } else if (player.faction === 'EVIL') {
      // Red Witness Halos: ONLY alive Good players who actually crossed paths with this Evil player.
      const witnessAlerts: WitnessAlert[] = [];
      for (const enc of encounters) {
        if (enc.playerAId !== player.id && enc.playerBId !== player.id) continue;
        const otherId = enc.playerAId === player.id ? enc.playerBId : enc.playerAId;
        const other = players[otherId];
        if (!other || other.faction !== 'GOOD') continue;
        if (!other.alive || deadIds.has(other.id)) continue;

        witnessAlerts.push({
          witnessPlayerId: other.id,
          witnessDisplayName: other.displayName,
          tick: enc.tick,
          kind: enc.kind,
          nodeId: enc.nodeId,
          edge: enc.edge,
          obscuredByBlackout: enc.obscuredByBlackout
        });
      }
      witnessAlerts.sort(
        (a, b) => a.tick - b.tick || a.witnessPlayerId.localeCompare(b.witnessPlayerId)
      );

      const teammates = aliveEvilPlayers
        .filter((mate) => mate.id !== player.id && pathsByPlayer[mate.id] !== undefined)
        .map((mate) => ({
          playerId: mate.id,
          displayName: mate.displayName,
          standbyRoomId: pathsByPlayer[mate.id]!.standbyRoomId,
          path: pathsByPlayer[mate.id]!
        }));

      const myDeath = deaths.find((d) => d.killerId === player.id);
      const myBlocked = blockedKills.find((b) => b.killerId === player.id);
      let killSummary: EvilTacticalIntel['killSummary'];
      if (myDeath) {
        killSummary = {
          targetId: myDeath.victimId,
          targetName: myDeath.victimName,
          roomId: myDeath.roomId,
          blocked: false,
          tick: myDeath.tick
        };
      } else if (myBlocked) {
        killSummary = {
          targetId: myBlocked.targetId,
          targetName: players[myBlocked.targetId]?.displayName ?? myBlocked.targetId,
          roomId: myBlocked.roomId,
          blocked: true,
          tick: myBlocked.tick
        };
      }

      evilIntelByPlayer[player.id] = {
        playerId: player.id,
        round,
        path,
        sightings,
        teammates,
        witnessAlerts,
        safeAlibiZones,
        killSummary,
        activeBlackoutNodeIds: [...activeBlackoutNodeIds].sort()
      };
    }
  }

  return {
    publicIntel,
    goodIntelByPlayer,
    evilIntelByPlayer
  };
}
