import { getSelectableNodes, loadDefaultMap } from '../config/mapLoader.js';
import { createSeededRng } from './rng.js';
import { assignCycleTasks } from './tasks.js';
import { simulateRoamingStep } from './simulation.js';
import type { CorpseState, DevilHistoryEntry, PlayerState, RoleId, StepIntent } from './types.js';

interface CohortStats {
  playerCount: number;
  devilCount: number;
  cycles: number;
  avgExplicitPerGoodPerStep: number;
  avgExplicitPerGoodPerCycle: number;
  avgDoorCountPerGoodPerCycle: number;
  avgWallAudioPerGoodPerCycle: number;
  killerSeenOnKillStepPct: number;
  devilKillSuccessPct: number;
  avgSafeAlibiRooms: number;
  totalSelectableRooms: number;
}

function runCohort(playerCount: number, devilCount: number, cycles: number, seed: number): CohortStats {
  const map = loadDefaultMap();
  const rng = createSeededRng(seed);
  const selectableIds = getSelectableNodes(map).map((n) => n.id);
  const stepsPerCycle = 3;

  let totalGoodPlayerCycles = 0;
  let totalGoodPlayerSteps = 0;
  let totalExplicit = 0;
  let totalDoorCount = 0;
  let totalWallAudio = 0;
  let killSuccessCycles = 0;
  let killerSeenOnKillStep = 0;
  let totalSafeAlibiSum = 0;
  let totalStepsCounted = 0;

  for (let c = 0; c < cycles; c++) {
    const players: Record<string, PlayerState> = {};
    const playerOrder: string[] = [];

    for (let i = 0; i < playerCount; i++) {
      const id = `p${i + 1}`;
      const role: RoleId = i < devilCount ? 'devil' : 'civilian';
      players[id] = {
        id,
        displayName: id.toUpperCase(),
        alive: true,
        spectator: false,
        role,
        faction: role === 'devil' ? 'EVIL' : 'GOOD',
        currentRoom: map.hubNodeId,
        deathCycle: null,
        deathStep: null,
        deathCause: null
      };
      playerOrder.push(id);
    }

    const roster = playerOrder.map((id) => players[id]!);
    const tasks = assignCycleTasks(
      roster,
      map,
      { selectiveTaskRatio: 0.5, highRiskTaskCount: 2 },
      rng
    );
    let corpses: CorpseState[] = [];
    let cycleKillUsed = false;
    let devilStalkBlocked = false;
    let incineratorUsed = false;
    const devilHistory: DevilHistoryEntry[] = [];
    let prevTraffic: Record<string, number> = {};
    let prevSolo: string[] = [];

    const goodExplicitThisCycle = new Map<string, number>();
    const goodDoorThisCycle = new Map<string, number>();
    const goodWallThisCycle = new Map<string, number>();

    for (let step = 1; step <= stepsPerCycle; step++) {
      const aliveIds = playerOrder.filter((id) => players[id]!.alive);
      const aliveGoods = aliveIds.filter((id) => players[id]!.faction === 'GOOD');
      const highRiskRooms = Object.values(tasks)
        .filter((t) => !t.completed && t.risk === 'high' && players[t.playerId]?.alive)
        .map((t) => t.roomId);

      const intents: Record<string, StepIntent> = {};
      for (const pid of aliveIds) {
        const p = players[pid]!;
        if (p.faction === 'GOOD') {
          const myTask = tasks[pid];
          const dest =
            myTask && !myTask.completed && rng.next() < 0.7
              ? myTask.roomId
              : rng.pick(selectableIds);
          intents[pid] = { playerId: pid, destinationRoomId: dest };
        } else {
          if (!cycleKillUsed && step === 1) {
            if (highRiskRooms.length > 0 && rng.next() < 0.5) {
              intents[pid] = {
                playerId: pid,
                destinationRoomId: rng.pick(highRiskRooms),
                devilMode: 'ambush'
              };
            } else {
              intents[pid] = {
                playerId: pid,
                destinationRoomId: rng.pick(selectableIds),
                devilMode: 'none'
              };
            }
          } else if (!cycleKillUsed && highRiskRooms.length > 0 && rng.next() < 0.55) {
            intents[pid] = {
              playerId: pid,
              destinationRoomId: rng.pick(highRiskRooms),
              devilMode: 'ambush'
            };
          } else if (!cycleKillUsed && step >= 2 && aliveGoods.length > 0) {
            intents[pid] = {
              playerId: pid,
              destinationRoomId: rng.pick(selectableIds),
              devilMode: 'stalk',
              devilTargetId: rng.pick(aliveGoods)
            };
          } else {
            intents[pid] = {
              playerId: pid,
              destinationRoomId: rng.pick(selectableIds),
              devilMode: 'none'
            };
          }
        }
      }

      const res = simulateRoamingStep({
        cycle: 1,
        step,
        map,
        players,
        playerOrder,
        intents,
        cycleTasks: tasks,
        corpses,
        cycleKillUsed,
        devilStalkBlockedNextStep: devilStalkBlocked,
        incineratorUsedThisCycle: incineratorUsed,
        devilStepHistory: devilHistory,
        lastVoteByVoter: {},
        previousStepTraffic: prevTraffic,
        previousStepSoloRooms: prevSolo,
        activeBlackoutNodeIds: [],
        rng
      });

      corpses = res.nextCorpses;
      devilStalkBlocked = res.devilStalkBlockedNextStep;
      incineratorUsed = res.incineratorUsed;
      prevTraffic = res.trafficByRoom;
      prevSolo = res.soloGoodRoomsEnd;

      if (res.kills.length > 0) {
        cycleKillUsed = true;
        const kill = res.kills[0]!;
        const killerIntel = res.devilIntelByPlayer[kill.killerId];
        if (killerIntel?.witnessAlerts.some((w) => w.clueTier === 'explicit')) {
          killerSeenOnKillStep += 1;
        }
        for (const k of res.kills) {
          players[k.victimId]!.alive = false;
        }
      }

      for (const pid of aliveIds) {
        if (!players[pid]!.alive) continue;
        players[pid]!.currentRoom = res.pathsByPlayer[pid]!.endRoomId;
        if (players[pid]!.faction === 'EVIL') {
          devilHistory.push({ cycle: 1, step, roomId: players[pid]!.currentRoom, devilId: pid });
        }
      }

      for (const comp of res.taskCompletions) {
        if (tasks[comp.playerId]) tasks[comp.playerId]!.completed = true;
      }

      for (const [pid, gIntel] of Object.entries(res.goodIntelByPlayer)) {
        totalGoodPlayerSteps += 1;
        goodExplicitThisCycle.set(
          pid,
          (goodExplicitThisCycle.get(pid) ?? 0) +
            gIntel.sightings.filter((s) => s.clueTier === 'explicit').length
        );
        goodDoorThisCycle.set(
          pid,
          (goodDoorThisCycle.get(pid) ?? 0) +
            gIntel.sightings.filter((s) => s.clueTier === 'implicit_count').length
        );
        goodWallThisCycle.set(
          pid,
          (goodWallThisCycle.get(pid) ?? 0) +
            gIntel.sightings.filter((s) => s.clueTier === 'implicit_presence').length
        );
      }

      const devilIntels = Object.values(res.devilIntelByPlayer);
      if (devilIntels.length > 0) {
        totalSafeAlibiSum += devilIntels[0]!.safeAlibiZones.emptyNodeIds.length;
        totalStepsCounted += 1;
      }
    }

    if (cycleKillUsed) killSuccessCycles += 1;

    for (const id of playerOrder) {
      if (players[id]!.faction !== 'GOOD') continue;
      totalGoodPlayerCycles += 1;
      totalExplicit += goodExplicitThisCycle.get(id) ?? 0;
      totalDoorCount += goodDoorThisCycle.get(id) ?? 0;
      totalWallAudio += goodWallThisCycle.get(id) ?? 0;
    }
  }

  return {
    playerCount,
    devilCount,
    cycles,
    avgExplicitPerGoodPerStep: totalGoodPlayerSteps > 0 ? totalExplicit / totalGoodPlayerSteps : 0,
    avgExplicitPerGoodPerCycle: totalGoodPlayerCycles > 0 ? totalExplicit / totalGoodPlayerCycles : 0,
    avgDoorCountPerGoodPerCycle: totalGoodPlayerCycles > 0 ? totalDoorCount / totalGoodPlayerCycles : 0,
    avgWallAudioPerGoodPerCycle: totalGoodPlayerCycles > 0 ? totalWallAudio / totalGoodPlayerCycles : 0,
    killerSeenOnKillStepPct: killSuccessCycles > 0 ? (killerSeenOnKillStep / killSuccessCycles) * 100 : 0,
    devilKillSuccessPct: (killSuccessCycles / cycles) * 100,
    avgSafeAlibiRooms: totalStepsCounted > 0 ? totalSafeAlibiSum / totalStepsCounted : 0,
    totalSelectableRooms: selectableIds.length
  };
}

function main(): void {
  const cycles = 500;
  const cohorts = [
    runCohort(6, 1, cycles, 202611),
    runCohort(8, 2, cycles, 202612),
    runCohort(10, 2, cycles, 202613)
  ];

  console.log(`\nLockstep v2 Multi-Step Roaming Balance Telemetry (${cycles} cycles × 3 steps/cohort)\n`);
  console.log(
    '| Players (Devil) | Explicit/Step | Explicit/Cycle | Door-Count/Cycle | Wall-Audio/Cycle | Killer Seen (Kill-Step) | Kill Success | Safe Alibi/Step |'
  );
  console.log('| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const c of cohorts) {
    console.log(
      `| ${c.playerCount} (${c.devilCount} Devil) | ${c.avgExplicitPerGoodPerStep.toFixed(2)} | ${c.avgExplicitPerGoodPerCycle.toFixed(2)} | ${c.avgDoorCountPerGoodPerCycle.toFixed(2)} | ${c.avgWallAudioPerGoodPerCycle.toFixed(2)} | ${c.killerSeenOnKillStepPct.toFixed(1)}% | ${c.devilKillSuccessPct.toFixed(1)}% | ${c.avgSafeAlibiRooms.toFixed(2)} / ${c.totalSelectableRooms} |`
    );
  }
  console.log('');
}

main();
