import { loadDefaultMap } from '../config/mapLoader.js';
import { createSeededRng } from './rng.js';
import { assignSelectiveTasks } from './tasks.js';
import { simulateNight } from './simulation.js';
import type { NightIntent, PlayerState, RoleId } from './types.js';

interface CohortStats {
  playerCount: number;
  evilCount: number;
  nights: number;
  avgGoodEncountersPerNight: number;
  killerWitnessRatePct: number;
  avgWitnessesWhenSeen: number;
  edgeSwapSharePct: number;
  avgSafeAlibiRooms: number;
}

function runCohort(playerCount: number, evilCount: number, nights: number, seed: number): CohortStats {
  const map = loadDefaultMap();
  const rng = createSeededRng(seed);
  const nodeIds = map.nodes.map((n) => n.id);

  let totalGoodPlayerNights = 0;
  let totalGoodSightings = 0;
  let totalEncounters = 0;
  let totalEdgeSwaps = 0;
  let killerSeenNights = 0;
  let totalWitnessesWhenSeen = 0;
  let totalSafeAlibiRooms = 0;

  for (let n = 0; n < nights; n++) {
    const players: Record<string, PlayerState> = {};
    const playerOrder: string[] = [];

    for (let i = 0; i < playerCount; i++) {
      const id = `p${i + 1}`;
      let role: RoleId = 'civilian';
      if (i < evilCount) role = 'killer';
      else if (i === evilCount) role = 'analyst';
      else if (i === evilCount + 1) role = 'medic';

      players[id] = {
        id,
        displayName: id.toUpperCase(),
        alive: true,
        spectator: false,
        role,
        faction: role === 'killer' ? 'EVIL' : 'GOOD',
        currentRoom: rng.pick(nodeIds),
        lastProtectedTargetId: null,
        deathRound: null,
        deathCause: null
      };
      playerOrder.push(id);
    }

    const roster = playerOrder.map((id) => players[id]!);
    const taskAssignments = assignSelectiveTasks(roster, map, 0.5, rng);
    const goodIds = roster.filter((p) => p.faction === 'GOOD').map((p) => p.id);
    const consensusTarget = rng.pick(goodIds);

    const intents: Record<string, NightIntent> = {};
    for (const p of roster) {
      const standbyRoomId = rng.pick(nodeIds);
      const intent: NightIntent = {
        playerId: p.id,
        standbyRoomId,
        performTask: Boolean(taskAssignments[p.id])
      };
      if (p.role === 'killer') {
        intent.killTargetId = consensusTarget;
      } else if (p.role === 'medic') {
        intent.protectTargetId = rng.pick(playerOrder);
      } else if (p.role === 'analyst') {
        intent.inspectMode = 'room';
        intent.inspectTargetId = rng.pick(nodeIds);
      }
      intents[p.id] = intent;
    }

    const sim = simulateNight({
      round: 2 + (n % 4),
      map,
      players,
      playerOrder,
      intents,
      taskAssignments,
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: goodIds.length * 2,
      rng
    });

    totalEncounters += sim.encounters.length;
    totalEdgeSwaps += sim.encounters.filter((e) => e.kind === 'edge_swap').length;

    for (const goodIntel of Object.values(sim.goodIntelByPlayer)) {
      totalGoodPlayerNights += 1;
      totalGoodSightings += goodIntel.sightings.length;
    }

    // Track the executing killer (one who has a killSummary)
    const executingEvil = Object.values(sim.evilIntelByPlayer).find(
      (intel) => intel.killSummary !== undefined
    );
    if (executingEvil) {
      totalSafeAlibiRooms += executingEvil.safeAlibiZones.emptyNodeIds.length;
      if (executingEvil.witnessAlerts.length > 0) {
        killerSeenNights += 1;
        totalWitnessesWhenSeen += executingEvil.witnessAlerts.length;
      }
    }
  }

  return {
    playerCount,
    evilCount,
    nights,
    avgGoodEncountersPerNight: totalGoodPlayerNights > 0 ? totalGoodSightings / totalGoodPlayerNights : 0,
    killerWitnessRatePct: (killerSeenNights / nights) * 100,
    avgWitnessesWhenSeen: killerSeenNights > 0 ? totalWitnessesWhenSeen / killerSeenNights : 0,
    edgeSwapSharePct: totalEncounters > 0 ? (totalEdgeSwaps / totalEncounters) * 100 : 0,
    avgSafeAlibiRooms: totalSafeAlibiRooms / nights
  };
}

function main(): void {
  const nights = 500;
  const cohorts = [
    runCohort(6, 1, nights, 202601),
    runCohort(8, 2, nights, 202602),
    runCohort(10, 2, nights, 202603)
  ];

  console.log(`\nLockstep Monte Carlo Spatial Balance Telemetry (${nights} simulated Night 2+ rounds/cohort)\n`);
  console.log(
    '| Players (Evil) | Avg Sightings/Good | Killer Witness Rate | Avg Witnesses (if seen) | Edge-Swap Share | Avg Safe Alibi Rooms |'
  );
  console.log(
    '| :--- | ---: | ---: | ---: | ---: | ---: |'
  );
  for (const c of cohorts) {
    console.log(
      `| ${c.playerCount} (${c.evilCount} Evil) | ${c.avgGoodEncountersPerNight.toFixed(2)} | ${c.killerWitnessRatePct.toFixed(1)}% | ${c.avgWitnessesWhenSeen.toFixed(2)} | ${c.edgeSwapSharePct.toFixed(1)}% | ${c.avgSafeAlibiRooms.toFixed(2)} / 9 |`
    );
  }
  console.log('');
}

main();
