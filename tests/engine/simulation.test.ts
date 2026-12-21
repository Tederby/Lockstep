import { describe, expect, it } from 'vitest';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import { createSeededRng } from '../../src/engine/rng.js';
import { assignSelectiveTasks } from '../../src/engine/tasks.js';
import { simulateNight } from '../../src/engine/simulation.js';
import type { NightIntent, PlayerState, TaskAssignment } from '../../src/engine/types.js';

function makePlayer(
  id: string,
  role: PlayerState['role'],
  currentRoom: string
): PlayerState {
  return {
    id,
    displayName: id.toUpperCase(),
    alive: true,
    spectator: false,
    role,
    faction: role === 'killer' ? 'EVIL' : 'GOOD',
    currentRoom,
    lastProtectedTargetId: null,
    deathRound: null,
    deathCause: null
  };
}

describe('Discrete-Tick Movement, Collisions, Tasks & Asymmetric Intel', () => {
  const map = loadDefaultMap();

  it('detects BOTH Same-Node collisions AND Edge-Swap hallway collisions', () => {
    // Night 2 so players depart immediately from distinct rooms with 0 stagger:
    // p1: main_corridor -> courtroom_lift (T0: main_corridor, T1: courtroom_lift)
    // p2: courtroom_lift -> main_corridor (T0: courtroom_lift, T1: main_corridor) -> EDGE SWAP on T1!
    // p3: cell_block -> main_corridor (T0: cell_block, T1: main_corridor) -> SAME NODE with p2 on T1!
    const players: Record<string, PlayerState> = {
      p1: makePlayer('p1', 'civilian', 'main_corridor'),
      p2: makePlayer('p2', 'civilian', 'courtroom_lift'),
      p3: makePlayer('p3', 'civilian', 'cell_block'),
      k1: makePlayer('k1', 'killer', 'incinerator')
    };
    const intents: Record<string, NightIntent> = {
      p1: { playerId: 'p1', standbyRoomId: 'courtroom_lift' },
      p2: { playerId: 'p2', standbyRoomId: 'main_corridor' },
      p3: { playerId: 'p3', standbyRoomId: 'main_corridor' },
      k1: { playerId: 'k1', standbyRoomId: 'incinerator' }
    };

    const result = simulateNight({
      round: 2,
      map,
      players,
      playerOrder: ['p1', 'p2', 'p3', 'k1'],
      intents,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 6,
      rng: createSeededRng(42)
    });

    const edgeSwap = result.encounters.find(
      (e) =>
        e.kind === 'edge_swap' &&
        ((e.playerAId === 'p1' && e.playerBId === 'p2') ||
          (e.playerAId === 'p2' && e.playerBId === 'p1'))
    );
    expect(edgeSwap).toBeDefined();
    expect(edgeSwap?.tick).toBe(1);
    expect(edgeSwap?.edge).toEqual(['courtroom_lift', 'main_corridor']);

    const sameNode = result.encounters.find(
      (e) =>
        e.kind === 'same_node' &&
        e.nodeId === 'main_corridor' &&
        ((e.playerAId === 'p2' && e.playerBId === 'p3') ||
          (e.playerAId === 'p3' && e.playerBId === 'p2'))
    );
    expect(sameNode).toBeDefined();
    expect(sameNode?.tick).toBe(1);
  });

  it('mitigates Night 1 rush-hour collisions via stagger and starts Night 2+ from previous standby room', () => {
    const players: Record<string, PlayerState> = {
      p1: makePlayer('p1', 'civilian', 'courtroom_lift'),
      p2: makePlayer('p2', 'civilian', 'courtroom_lift'),
      p3: makePlayer('p3', 'analyst', 'courtroom_lift'),
      k1: makePlayer('k1', 'killer', 'courtroom_lift')
    };
    const intents: Record<string, NightIntent> = {
      p1: { playerId: 'p1', standbyRoomId: 'cell_block' },
      p2: { playerId: 'p2', standbyRoomId: 'dining_hall' },
      p3: { playerId: 'p3', standbyRoomId: 'atelier' },
      k1: { playerId: 'k1', standbyRoomId: 'incinerator' }
    };

    const night1 = simulateNight({
      round: 1,
      map,
      players,
      playerOrder: ['p1', 'p2', 'p3', 'k1'],
      intents,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 6,
      rng: createSeededRng(7)
    });

    // Some players have 0 stagger, others 1 stagger; zero fake hub-wait collisions occur at courtroom_lift
    const staggers = Object.values(night1.pathsByPlayer).map((p) => p.staggerTicks);
    expect(staggers).toContain(0);
    expect(staggers).toContain(1);
    const hubCollisions = night1.encounters.filter(
      (e) => e.kind === 'same_node' && e.nodeId === 'courtroom_lift'
    );
    expect(hubCollisions).toHaveLength(0);

    // Night 2 starts from previous standby rooms with 0 stagger
    const night2Players: Record<string, PlayerState> = {
      p1: makePlayer('p1', 'civilian', 'cell_block'),
      p2: makePlayer('p2', 'civilian', 'dining_hall'),
      p3: makePlayer('p3', 'analyst', 'atelier'),
      k1: makePlayer('k1', 'killer', 'incinerator')
    };
    const night2 = simulateNight({
      round: 2,
      map,
      players: night2Players,
      playerOrder: ['p1', 'p2', 'p3', 'k1'],
      intents: {
        p1: { playerId: 'p1', standbyRoomId: 'infirmary' },
        p2: { playerId: 'p2', standbyRoomId: 'dining_hall' },
        p3: { playerId: 'p3', standbyRoomId: 'atelier' },
        k1: { playerId: 'k1', standbyRoomId: 'incinerator' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 6,
      rng: createSeededRng(8)
    });

    expect(night2.pathsByPlayer['p1']?.startRoomId).toBe('cell_block');
    expect(night2.pathsByPlayer['p1']?.staggerTicks).toBe(0);
    expect(night2.pathsByPlayer['k1']?.startRoomId).toBe('incinerator');
  });

  it('routes Killer via Target-Intercept (Start -> Victim Standby -> Killer Standby) and flags Red Witness Halos + Green Safe Alibi Zones', () => {
    // k1 starts at atelier, kills v1 (going cell_block -> main_corridor), then retreats to dining_hall.
    // Killer path: atelier -> courtroom_lift (T1) -> main_corridor (T2, kills v1!) -> courtroom_lift (T3) -> dining_hall (T4).
    // Witness w1 sits at courtroom_lift and sees k1 at T1!
    // Unvisited rooms (incinerator, disciplinary_cell, courtyard, infirmary) must be Safe Alibi Zones!
    const players: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'cell_block'),
      w1: makePlayer('w1', 'civilian', 'courtroom_lift'),
      k1: makePlayer('k1', 'killer', 'atelier')
    };
    const intents: Record<string, NightIntent> = {
      v1: { playerId: 'v1', standbyRoomId: 'main_corridor' },
      w1: { playerId: 'w1', standbyRoomId: 'courtroom_lift' },
      k1: { playerId: 'k1', standbyRoomId: 'dining_hall', killTargetId: 'v1' }
    };

    const result = simulateNight({
      round: 2,
      map,
      players,
      playerOrder: ['v1', 'w1', 'k1'],
      intents,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(101)
    });

    // Kill happened at main_corridor (v1's standby)
    expect(result.deaths).toHaveLength(1);
    expect(result.deaths[0]?.victimId).toBe('v1');
    expect(result.deaths[0]?.roomId).toBe('main_corridor');
    expect(result.deaths[0]?.tick).toBe(2);

    // Killer path physically traversed atelier -> courtroom_lift -> main_corridor -> courtroom_lift -> dining_hall
    expect(result.pathsByPlayer['k1']?.positions.slice(0, 5)).toEqual([
      'atelier',
      'courtroom_lift',
      'main_corridor',
      'courtroom_lift',
      'dining_hall'
    ]);

    // Public intel has corpse room only, zero routes/sightings
    expect(result.publicIntel.deaths).toEqual([
      { victimId: 'v1', victimName: 'V1', roomId: 'main_corridor' }
    ]);

    // Evil Cheat Sheet flags w1 as a Red Witness Halo (and does NOT list dead victim v1 as witness)
    const evilIntel = result.evilIntelByPlayer['k1'];
    expect(evilIntel).toBeDefined();
    expect(evilIntel?.witnessAlerts.some((w) => w.witnessPlayerId === 'w1')).toBe(true);
    expect(evilIntel?.witnessAlerts.some((w) => w.witnessPlayerId === 'v1')).toBe(false);

    // Green Safe Alibi Zones include completely empty rooms and exclude visited rooms
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).toContain('incinerator');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).toContain('disciplinary_cell');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).not.toContain('main_corridor');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).not.toContain('courtroom_lift');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).not.toContain('dining_hall');
  });

  it('blocks kill when Medic protects target while still routing Killer physically so witnesses can spot them', () => {
    const players: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'cell_block'),
      m1: makePlayer('m1', 'medic', 'courtroom_lift'),
      k1: makePlayer('k1', 'killer', 'atelier')
    };
    const intents: Record<string, NightIntent> = {
      v1: { playerId: 'v1', standbyRoomId: 'main_corridor' },
      m1: { playerId: 'm1', standbyRoomId: 'courtroom_lift', protectTargetId: 'v1' },
      k1: { playerId: 'k1', standbyRoomId: 'dining_hall', killTargetId: 'v1' }
    };

    const result = simulateNight({
      round: 2,
      map,
      players,
      playerOrder: ['v1', 'm1', 'k1'],
      intents,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(202)
    });

    expect(result.deaths).toHaveLength(0);
    expect(result.blockedKills).toHaveLength(1);
    expect(result.blockedKills[0]?.targetId).toBe('v1');
    expect(result.goodIntelByPlayer['m1']?.medicSavedTarget).toBe(true);

    // Killer still traversed courtroom_lift and main_corridor, so m1 witnessed k1!
    expect(result.evilIntelByPlayer['k1']?.witnessAlerts.some((w) => w.witnessPlayerId === 'm1')).toBe(true);
    expect(result.evilIntelByPlayer['k1']?.killSummary?.blocked).toBe(true);
  });

  it('assigns Selective Tasks at configured 40%-60% ratio and applies Amber Flag Sector Blackout silhouettes', () => {
    const goodRoster: PlayerState[] = [
      makePlayer('g1', 'civilian', 'cell_block'),
      makePlayer('g2', 'civilian', 'infirmary'),
      makePlayer('g3', 'civilian', 'dining_hall'),
      makePlayer('g4', 'analyst', 'atelier'),
      makePlayer('g5', 'medic', 'courtyard'),
      makePlayer('g6', 'civilian', 'disciplinary_cell'),
      makePlayer('k1', 'killer', 'incinerator')
    ];

    const tasks50 = assignSelectiveTasks(goodRoster, map, 0.5, createSeededRng(55));
    expect(Object.keys(tasks50)).toHaveLength(3); // 50% of 6 alive Good players
    expect(tasks50['k1']).toBeUndefined(); // Evil never gets Selective Tasks

    // Simulate Night 2 where g1 completes task at infirmary and g2 abandons task at main_corridor
    const playersRecord = Object.fromEntries(goodRoster.map((p) => [p.id, p]));
    const taskAssignments: Record<string, TaskAssignment> = {
      g1: { playerId: 'g1', roomId: 'infirmary', taskTitle: 'Kalibrasi', taskDescription: 'Desc' },
      g2: { playerId: 'g2', roomId: 'main_corridor', taskTitle: 'Sekring', taskDescription: 'Desc' }
    };

    const night2 = simulateNight({
      round: 2,
      map,
      players: playersRecord,
      playerOrder: goodRoster.map((p) => p.id),
      intents: {
        g1: { playerId: 'g1', standbyRoomId: 'cell_block', performTask: true },
        g2: { playerId: 'g2', standbyRoomId: 'infirmary', performTask: false }, // Abandoned -> Amber Flag!
        g3: { playerId: 'g3', standbyRoomId: 'dining_hall' },
        g4: {
          playerId: 'g4',
          standbyRoomId: 'atelier',
          inspectMode: 'room',
          inspectTargetId: 'infirmary'
        },
        g5: { playerId: 'g5', standbyRoomId: 'courtyard' },
        g6: { playerId: 'g6', standbyRoomId: 'disciplinary_cell' },
        k1: { playerId: 'k1', standbyRoomId: 'incinerator' }
      },
      taskAssignments,
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 8,
      rng: createSeededRng(77)
    });

    // Completed task grants local clue; abandoned task triggers Amber Flag blackout on main_corridor
    expect(night2.goodIntelByPlayer['g1']?.taskOutcome?.completed).toBe(true);
    expect(night2.goodIntelByPlayer['g1']?.taskOutcome?.localClue).toBeTruthy();
    expect(night2.nextBlackoutNodeIds).toEqual(['main_corridor']);
    expect(night2.publicIntel.systemAnomalyNodeIds).toEqual(['main_corridor']);
    expect(night2.analystReports['g4']?.visitors?.some((v) => v.playerId === 'g1')).toBe(true);

    // Next night with main_corridor blacked out obscures sightings inside/touching main_corridor
    const night3 = simulateNight({
      round: 3,
      map,
      players: {
        g1: makePlayer('g1', 'civilian', 'cell_block'),
        g2: makePlayer('g2', 'civilian', 'disciplinary_cell'),
        k1: makePlayer('k1', 'killer', 'incinerator')
      },
      playerOrder: ['g1', 'g2', 'k1'],
      intents: {
        g1: { playerId: 'g1', standbyRoomId: 'main_corridor' },
        g2: { playerId: 'g2', standbyRoomId: 'main_corridor' },
        k1: { playerId: 'k1', standbyRoomId: 'incinerator' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: ['main_corridor'],
      night1NoKill: true,
      tasksCompletedBeforeNight: 1,
      taskGoalTotal: 8,
      rng: createSeededRng(88),
      unknownSilhouetteLabel: 'Sosok Tak Dikenal'
    });

    const g1Sighting = night3.goodIntelByPlayer['g1']?.sightings[0];
    expect(g1Sighting).toBeDefined();
    expect(g1Sighting?.obscuredByBlackout).toBe(true);
    expect(g1Sighting?.otherPlayerId).toBeUndefined();
    expect(g1Sighting?.otherDisplayName).toBe('Sosok Tak Dikenal');
  });

  it('supports Analyst player movement trace, multi-killer consensus + teammate intel, and early killer wait at target standby', () => {
    // v1 starts at cell_block, performs task at disciplinary_cell (2 ticks: cell_block->main_corridor->disciplinary_cell),
    // then goes to courtyard (tick 3).
    // k1 starts at incinerator (1 tick away from courtyard!), so k1 arrives at T1 and waits until T3 to kill v1, then retreats to atelier!
    // k2 starts at dining_hall and votes for v1 too -> k2 stays at dining_hall and shows up as teammate on k1's Cheat Sheet.
    // a1 (Analyst) tracks player k1 -> receives exact room/tick trace!
    const players: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'cell_block'),
      a1: makePlayer('a1', 'analyst', 'infirmary'),
      k1: makePlayer('k1', 'killer', 'incinerator'),
      k2: makePlayer('k2', 'killer', 'dining_hall')
    };

    const taskAssignments: Record<string, TaskAssignment> = {
      v1: {
        playerId: 'v1',
        roomId: 'disciplinary_cell',
        taskTitle: 'Cek Kunci',
        taskDescription: 'Desc'
      }
    };

    const result = simulateNight({
      round: 2,
      map,
      players,
      playerOrder: ['v1', 'a1', 'k1', 'k2'],
      intents: {
        v1: { playerId: 'v1', standbyRoomId: 'courtyard', performTask: true },
        a1: {
          playerId: 'a1',
          standbyRoomId: 'infirmary',
          inspectMode: 'player',
          inspectTargetId: 'k1'
        },
        k1: { playerId: 'k1', standbyRoomId: 'atelier', killTargetId: 'v1' },
        k2: { playerId: 'k2', standbyRoomId: 'dining_hall', killTargetId: 'v1' }
      },
      taskAssignments,
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(909)
    });

    // Victim finished task at T2 before reaching courtyard at T3 where k1 waited and killed them at T3
    expect(result.deaths).toHaveLength(1);
    expect(result.deaths[0]?.tick).toBe(3);
    expect(result.deaths[0]?.roomId).toBe('courtyard');
    expect(result.taskOutcomes[0]?.completed).toBe(true);

    // k1 sees k2 as teammate; k2 sees k1 as teammate
    expect(result.evilIntelByPlayer['k1']?.teammates.map((t) => t.playerId)).toEqual(['k2']);
    expect(result.evilIntelByPlayer['k2']?.teammates.map((t) => t.playerId)).toEqual(['k1']);

    // Analyst player trace accurately lists k1's room transitions
    const trace = result.analystReports['a1']?.playerTrace;
    expect(trace).toBeDefined();
    expect(trace?.map((step) => step.roomId)).toEqual([
      'incinerator',
      'courtyard',
      'courtroom_lift',
      'atelier'
    ]);
  });

  it('selects the closest killer to target standby and rotates equidistant killers by round', () => {
    // v1 stays at cell_block.
    // k1 is at incinerator (3 hops from cell_block), k2 is at main_corridor (1 hop from cell_block).
    // Even though k1 is first in playerOrder, k2 MUST be selected as executor!
    const playersClosest: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'cell_block'),
      k1: makePlayer('k1', 'killer', 'incinerator'),
      k2: makePlayer('k2', 'killer', 'main_corridor')
    };

    const resClosest = simulateNight({
      round: 2,
      map,
      players: playersClosest,
      playerOrder: ['v1', 'k1', 'k2'],
      intents: {
        v1: { playerId: 'v1', standbyRoomId: 'cell_block' },
        k1: { playerId: 'k1', standbyRoomId: 'incinerator', killTargetId: 'v1' },
        k2: { playerId: 'k2', standbyRoomId: 'disciplinary_cell', killTargetId: 'v1' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(11)
    });
    expect(resClosest.deaths[0]?.killerId).toBe('k2');

    // Equidistant killers: both at 1 hop from courtroom_lift (main_corridor and atelier).
    // Round 2 -> index (2-1)%2 = 1 -> k2 executes; Round 3 -> index (3-1)%2 = 0 -> k1 executes.
    const playersEquidistant: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'courtroom_lift'),
      k1: makePlayer('k1', 'killer', 'main_corridor'),
      k2: makePlayer('k2', 'killer', 'atelier')
    };
    const intentsEq: Record<string, NightIntent> = {
      v1: { playerId: 'v1', standbyRoomId: 'courtroom_lift' },
      k1: { playerId: 'k1', standbyRoomId: 'main_corridor', killTargetId: 'v1' },
      k2: { playerId: 'k2', standbyRoomId: 'atelier', killTargetId: 'v1' }
    };

    const round2 = simulateNight({
      round: 2,
      map,
      players: playersEquidistant,
      playerOrder: ['v1', 'k1', 'k2'],
      intents: intentsEq,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(12)
    });
    const round3 = simulateNight({
      round: 3,
      map,
      players: playersEquidistant,
      playerOrder: ['v1', 'k1', 'k2'],
      intents: intentsEq,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(13)
    });

    expect(round2.deaths[0]?.killerId).toBe('k2');
    expect(round3.deaths[0]?.killerId).toBe('k1');
  });
});
