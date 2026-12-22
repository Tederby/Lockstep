import { getSelectableNodes, loadDefaultMap } from '../config/mapLoader.js';
import { createSeededRng } from './rng.js';
import { assignSelectiveTasks } from './tasks.js';
import { simulateNight } from './simulation.js';
import type { NightIntent, PlayerState, RoleId } from './types.js';

interface CohortStats {
  playerCount: number;
  evilCount: number;
  nights: number;
  avgExplicitPerGood: number;
  avgImplicitPerGood: number;
  killerExplicitWitnessRatePct: number;
  killerImplicitOnlyRatePct: number;
  edgeSwapSharePct: number;
  avgSafeAlibiRooms: number;
  totalSelectableRooms: number;
}

function runCohort(playerCount: number, evilCount: number, nights: number, seed: number): CohortStats {
  const map = loadDefaultMap();
  const rng = createSeededRng(seed);
  const selectableIds = getSelectableNodes(map).map((n) => n.id);

  let totalGoodPlayerNights = 0;
  let totalGoodExplicit = 0;
  let totalGoodImplicit = 0;
  let totalEncounters = 0;
  let totalEdgeSwaps = 0;
  let killerExplicitSeenNights = 0;
  let killerImplicitOnlyNights = 0;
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
        currentRoom: rng.pick(selectableIds),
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
      const standbyRoomId = rng.pick(selectableIds);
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
        intent.inspectTargetId = rng.pick(selectableIds);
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
      totalGoodExplicit += goodIntel.sightings.filter((s) => s.clueType === 'explicit').length;
      totalGoodImplicit += goodIntel.sightings.filter((s) => s.clueType === 'implicit').length;
    }

    const executingEvil = Object.values(sim.evilIntelByPlayer).find(
      (intel) => intel.killSummary !== undefined
    );
    if (executingEvil) {
      totalSafeAlibiRooms += executingEvil.safeAlibiZones.emptyNodeIds.length;
      const hasExplicit = executingEvil.witnessAlerts.some((w) => w.clueType === 'explicit');
      const hasImplicit = executingEvil.witnessAlerts.some((w) => w.clueType === 'implicit');
      if (hasExplicit) {
        killerExplicitSeenNights += 1;
      } else if (hasImplicit) {
        killerImplicitOnlyNights += 1;
      }
    }
  }

  return {
    playerCount,
    evilCount,
    nights,
    avgExplicitPerGood: totalGoodPlayerNights > 0 ? totalGoodExplicit / totalGoodPlayerNights : 0,
    avgImplicitPerGood: totalGoodPlayerNights > 0 ? totalGoodImplicit / totalGoodPlayerNights : 0,
    killerExplicitWitnessRatePct: (killerExplicitSeenNights / nights) * 100,
    killerImplicitOnlyRatePct: (killerImplicitOnlyNights / nights) * 100,
    edgeSwapSharePct: totalEncounters > 0 ? (totalEdgeSwaps / totalEncounters) * 100 : 0,
    avgSafeAlibiRooms: totalSafeAlibiRooms / nights,
    totalSelectableRooms: selectableIds.length
  };
}

function main(): void {
  const nights = 500;
  const cohorts = [
    runCohort(6, 1, nights, 202601),
    runCohort(8, 2, nights, 202602),
    runCohort(10, 2, nights, 202603)
  ];

  console.log(`\nLockstep 3-Floor Manosaba Spatial Balance Telemetry (${nights} simulated Night 2+ rounds/cohort)\n`);
  console.log(
    '| Players (Evil) | Explicit/Good | Implicit/Good | Killer Seen (Explicit) | Killer Heard Only | Edge-Swap | Safe Alibi Rooms |'
  );
  console.log('| :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const c of cohorts) {
    console.log(
      `| ${c.playerCount} (${c.evilCount} Evil) | ${c.avgExplicitPerGood.toFixed(2)} | ${c.avgImplicitPerGood.toFixed(2)} | ${c.killerExplicitWitnessRatePct.toFixed(1)}% | ${c.killerImplicitOnlyRatePct.toFixed(1)}% | ${c.edgeSwapSharePct.toFixed(1)}% | ${c.avgSafeAlibiRooms.toFixed(2)} / ${c.totalSelectableRooms} |`
    );
  }
  console.log('');
}

main();
