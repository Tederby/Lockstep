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

describe('Discrete-Tick Movement, Collisions, Explicit/Implicit Clues & Asymmetric Intel', () => {
  const map = loadDefaultMap();

  it('detects BOTH Same-Node collisions AND Edge-Swap hallway collisions', () => {
    // p1: f1_entrance_hall -> f1_lounge (T0->T1)
    // p2: f1_lounge -> f1_entrance_hall (T0->T1) -> EDGE SWAP on T1!
    // p3: f1_parlor -> f1_entrance_hall (T0->T1) -> SAME NODE with p2 on T1!
    const players: Record<string, PlayerState> = {
      p1: makePlayer('p1', 'civilian', 'f1_entrance_hall'),
      p2: makePlayer('p2', 'civilian', 'f1_lounge'),
      p3: makePlayer('p3', 'civilian', 'f1_parlor'),
      k1: makePlayer('k1', 'killer', 'b1f_incinerator')
    };
    const intents: Record<string, NightIntent> = {
      p1: { playerId: 'p1', standbyRoomId: 'f1_lounge' },
      p2: { playerId: 'p2', standbyRoomId: 'f1_entrance_hall' },
      p3: { playerId: 'p3', standbyRoomId: 'f1_entrance_hall' },
      k1: { playerId: 'k1', standbyRoomId: 'b1f_incinerator' }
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
    expect(edgeSwap?.edge).toEqual(['f1_entrance_hall', 'f1_lounge']);

    const sameNode = result.encounters.find(
      (e) =>
        e.kind === 'same_node' &&
        e.nodeId === 'f1_entrance_hall' &&
        ((e.playerAId === 'p2' && e.playerBId === 'p3') ||
          (e.playerAId === 'p3' && e.playerBId === 'p2'))
    );
    expect(sameNode).toBeDefined();
    expect(sameNode?.tick).toBe(1);
  });

  it('produces Explicit doorway sightings (PFP+Name) and Indoor-Only Implicit wall-audio clues (blank silhouette xN)', () => {
    // g1 walks f1_entrance_hall -> f1_ws_corridor (T1, wallAdjacent to f1_shower where g2 & g3 are!) -> f1_nw_corridor (T2, doorSight to f1_infirmary where k1 is!) -> f1_infirmary
    // ext1 walks outdoors ext_front_yard -> ext_west_path -> ext_warehouse -> ZERO indoor wall_audio clues outdoors!
    const players: Record<string, PlayerState> = {
      g1: makePlayer('g1', 'civilian', 'f1_entrance_hall'),
      g2: makePlayer('g2', 'civilian', 'f1_shower'),
      g3: makePlayer('g3', 'civilian', 'f1_shower'),
      ext1: makePlayer('ext1', 'civilian', 'ext_front_yard'),
      k1: makePlayer('k1', 'killer', 'f1_infirmary')
    };

    const result = simulateNight({
      round: 2,
      map,
      players,
      playerOrder: ['g1', 'g2', 'g3', 'ext1', 'k1'],
      intents: {
        g1: { playerId: 'g1', standbyRoomId: 'f1_storage' }, // shortest: f1_entrance_hall -> f1_lounge -> f1_nw_corridor -> f1_storage
        g2: { playerId: 'g2', standbyRoomId: 'f1_shower' },
        g3: { playerId: 'g3', standbyRoomId: 'f1_shower' },
        ext1: { playerId: 'ext1', standbyRoomId: 'ext_warehouse' },
        k1: { playerId: 'k1', standbyRoomId: 'f1_infirmary' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 6,
      rng: createSeededRng(303)
    });

    // At T2, g1 passes f1_nw_corridor (doorSight to f1_infirmary & f1_shower) -> Explicit sightings of k1, g2, g3!
    const g1Sightings = result.goodIntelByPlayer['g1']?.sightings ?? [];
    const doorSawKiller = g1Sightings.find(
      (s) => s.source === 'door_sight' && s.clueType === 'explicit' && s.otherPlayerId === 'k1'
    );
    expect(doorSawKiller).toBeDefined();
    expect(doorSawKiller?.otherDisplayName).toBe('K1');

    // Outdoor player ext1 gets ZERO wall_audio clues (implicit is indoor-only!)
    const extWallAudio = (result.goodIntelByPlayer['ext1']?.sightings ?? []).filter(
      (s) => s.source === 'wall_audio'
    );
    expect(extWallAudio).toHaveLength(0);

    // Now test explicit indoor wall_audio with 2 people inside f1_shower while w1 passes f1_ws_corridor (behind solid wall)
    const wallTest = simulateNight({
      round: 2,
      map,
      players: {
        w1: makePlayer('w1', 'civilian', 'f1_ws_corridor'),
        s1: makePlayer('s1', 'civilian', 'f1_shower'),
        s2: makePlayer('s2', 'killer', 'f1_shower')
      },
      playerOrder: ['w1', 's1', 's2'],
      intents: {
        w1: { playerId: 'w1', standbyRoomId: 'f1_ws_corridor' },
        s1: { playerId: 's1', standbyRoomId: 'f1_shower' },
        s2: { playerId: 's2', standbyRoomId: 'f1_shower' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(304)
    });

    const w1WallClue = wallTest.goodIntelByPlayer['w1']?.sightings.find(
      (s) => s.source === 'wall_audio' && s.nodeId === 'f1_shower'
    );
    expect(w1WallClue).toBeDefined();
    expect(w1WallClue?.clueType).toBe('implicit');
    expect(w1WallClue?.otherPlayerId).toBeUndefined();
    expect(w1WallClue?.count).toBe(2);

    // Killer s2 receives an IMPLICIT witness alert (heard only, identity NOT leaked)
    const killerImplicitAlert = wallTest.evilIntelByPlayer['s2']?.witnessAlerts.find(
      (w) => w.witnessPlayerId === 'w1' && w.source === 'wall_audio'
    );
    expect(killerImplicitAlert?.clueType).toBe('implicit');
  });

  it('mitigates Night 1 rush-hour collisions via stagger and starts Night 2+ from previous standby room', () => {
    const players: Record<string, PlayerState> = {
      p1: makePlayer('p1', 'civilian', 'f1_entrance_hall'),
      p2: makePlayer('p2', 'civilian', 'f1_entrance_hall'),
      p3: makePlayer('p3', 'analyst', 'f1_entrance_hall'),
      k1: makePlayer('k1', 'killer', 'f1_entrance_hall')
    };
    const intents: Record<string, NightIntent> = {
      p1: { playerId: 'p1', standbyRoomId: 'f1_parlor' },
      p2: { playerId: 'p2', standbyRoomId: 'f1_dining_hall' },
      p3: { playerId: 'p3', standbyRoomId: 'f2_atelier' },
      k1: { playerId: 'k1', standbyRoomId: 'b1f_incinerator' }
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

    const staggers = Object.values(night1.pathsByPlayer).map((p) => p.staggerTicks);
    expect(staggers).toContain(0);
    expect(staggers).toContain(1);
    const hubCollisions = night1.encounters.filter(
      (e) => e.kind === 'same_node' && e.nodeId === 'f1_entrance_hall'
    );
    expect(hubCollisions).toHaveLength(0);

    const night2Players: Record<string, PlayerState> = {
      p1: makePlayer('p1', 'civilian', 'f1_parlor'),
      p2: makePlayer('p2', 'civilian', 'f1_dining_hall'),
      p3: makePlayer('p3', 'analyst', 'f2_atelier'),
      k1: makePlayer('k1', 'killer', 'b1f_incinerator')
    };
    const night2 = simulateNight({
      round: 2,
      map,
      players: night2Players,
      playerOrder: ['p1', 'p2', 'p3', 'k1'],
      intents: {
        p1: { playerId: 'p1', standbyRoomId: 'f1_parlor' },
        p2: { playerId: 'p2', standbyRoomId: 'f1_dining_hall' },
        p3: { playerId: 'p3', standbyRoomId: 'f2_atelier' },
        k1: { playerId: 'k1', standbyRoomId: 'b1f_incinerator' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 6,
      rng: createSeededRng(8)
    });

    expect(night2.pathsByPlayer['p1']?.startRoomId).toBe('f1_parlor');
    expect(night2.pathsByPlayer['p1']?.staggerTicks).toBe(0);
    expect(night2.pathsByPlayer['k1']?.startRoomId).toBe('b1f_incinerator');
  });

  it('routes Killer via Target-Intercept (Start -> Victim Standby -> Killer Standby) and flags Red Witness Halos + Green Safe Alibi Zones', () => {
    // k1 starts at f1_dining_hall, kills v1 (going f1_parlor -> f1_entrance_hall), then retreats to f1_courtroom.
    // Killer path: f1_dining_hall -> f1_courtroom_passage (T1) -> f1_entrance_hall (T2, kills v1!) -> f1_courtroom_passage (T3) -> f1_courtroom (T4).
    // Witness w1 sits at f1_courtroom_passage and explicitly sees k1 at T1!
    const players: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'f1_parlor'),
      w1: makePlayer('w1', 'civilian', 'f1_courtroom_passage'),
      k1: makePlayer('k1', 'killer', 'f1_dining_hall')
    };
    const intents: Record<string, NightIntent> = {
      v1: { playerId: 'v1', standbyRoomId: 'f1_entrance_hall' },
      w1: { playerId: 'w1', standbyRoomId: 'f1_courtroom_passage' },
      k1: { playerId: 'k1', standbyRoomId: 'f1_courtroom', killTargetId: 'v1' }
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

    expect(result.deaths).toHaveLength(1);
    expect(result.deaths[0]?.victimId).toBe('v1');
    expect(result.deaths[0]?.roomId).toBe('f1_entrance_hall');
    expect(result.deaths[0]?.tick).toBe(2);

    expect(result.pathsByPlayer['k1']?.positions.slice(0, 5)).toEqual([
      'f1_dining_hall',
      'f1_courtroom_passage',
      'f1_entrance_hall',
      'f1_courtroom_passage',
      'f1_courtroom'
    ]);

    const evilIntel = result.evilIntelByPlayer['k1'];
    expect(evilIntel).toBeDefined();
    expect(evilIntel?.witnessAlerts.some((w) => w.witnessPlayerId === 'w1' && w.clueType === 'explicit')).toBe(true);
    expect(evilIntel?.witnessAlerts.some((w) => w.witnessPlayerId === 'v1')).toBe(false);

    // Safe Alibi Zones include unvisited selectable rooms and exclude visited rooms
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).toContain('b1f_incinerator');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).toContain('f2_library');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).not.toContain('f1_entrance_hall');
    expect(evilIntel?.safeAlibiZones.emptyNodeIds).not.toContain('f1_courtroom');
  });

  it('blocks kill when Medic protects target while still routing Killer physically so witnesses can spot them', () => {
    const players: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'f1_parlor'),
      m1: makePlayer('m1', 'medic', 'f1_courtroom_passage'),
      k1: makePlayer('k1', 'killer', 'f1_dining_hall')
    };
    const intents: Record<string, NightIntent> = {
      v1: { playerId: 'v1', standbyRoomId: 'f1_entrance_hall' },
      m1: { playerId: 'm1', standbyRoomId: 'f1_courtroom_passage', protectTargetId: 'v1' },
      k1: { playerId: 'k1', standbyRoomId: 'f1_courtroom', killTargetId: 'v1' }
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
    expect(result.goodIntelByPlayer['m1']?.medicSavedTarget).toBe(true);
    expect(result.evilIntelByPlayer['k1']?.witnessAlerts.some((w) => w.witnessPlayerId === 'm1')).toBe(true);
    expect(result.evilIntelByPlayer['k1']?.killSummary?.blocked).toBe(true);
  });

  it('assigns Selective Tasks at configured ratio and applies Amber Flag Sector Blackout silhouettes', () => {
    const goodRoster: PlayerState[] = [
      makePlayer('g1', 'civilian', 'b1f_cell_block'),
      makePlayer('g2', 'civilian', 'f1_infirmary'),
      makePlayer('g3', 'civilian', 'f1_dining_hall'),
      makePlayer('g4', 'analyst', 'f2_atelier'),
      makePlayer('g5', 'medic', 'f1_courtyard'),
      makePlayer('g6', 'civilian', 'b1f_disciplinary'),
      makePlayer('k1', 'killer', 'b1f_incinerator')
    ];

    const tasks50 = assignSelectiveTasks(goodRoster, map, 0.5, createSeededRng(55));
    expect(Object.keys(tasks50)).toHaveLength(3);
    expect(tasks50['k1']).toBeUndefined();

    const playersRecord = Object.fromEntries(goodRoster.map((p) => [p.id, p]));
    const taskAssignments: Record<string, TaskAssignment> = {
      g1: { playerId: 'g1', roomId: 'f1_dining_hall', taskTitle: 'Kalibrasi', taskDescription: 'Desc' },
      g2: { playerId: 'g2', roomId: 'f1_lounge', taskTitle: 'Sekring', taskDescription: 'Desc' }
    };

    const night2 = simulateNight({
      round: 2,
      map,
      players: playersRecord,
      playerOrder: goodRoster.map((p) => p.id),
      intents: {
        g1: { playerId: 'g1', standbyRoomId: 'b1f_cell_block', performTask: true },
        g2: { playerId: 'g2', standbyRoomId: 'f1_infirmary', performTask: false },
        g3: { playerId: 'g3', standbyRoomId: 'f1_dining_hall' },
        g4: {
          playerId: 'g4',
          standbyRoomId: 'f2_atelier',
          inspectMode: 'room',
          inspectTargetId: 'f1_dining_hall'
        },
        g5: { playerId: 'g5', standbyRoomId: 'f1_courtyard' },
        g6: { playerId: 'g6', standbyRoomId: 'b1f_disciplinary' },
        k1: { playerId: 'k1', standbyRoomId: 'b1f_incinerator' }
      },
      taskAssignments,
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 8,
      rng: createSeededRng(77)
    });

    expect(night2.goodIntelByPlayer['g1']?.taskOutcome?.completed).toBe(true);
    expect(night2.nextBlackoutNodeIds).toEqual(['f1_lounge']);
    expect(night2.analystReports['g4']?.visitors?.some((v) => v.playerId === 'g1')).toBe(true);

    // Blackout obscures same-node sighting into implicit silhouette
    const night3 = simulateNight({
      round: 3,
      map,
      players: {
        g1: makePlayer('g1', 'civilian', 'f1_entrance_hall'),
        g2: makePlayer('g2', 'civilian', 'f1_nw_corridor'),
        k1: makePlayer('k1', 'killer', 'b1f_incinerator')
      },
      playerOrder: ['g1', 'g2', 'k1'],
      intents: {
        g1: { playerId: 'g1', standbyRoomId: 'f1_lounge' },
        g2: { playerId: 'g2', standbyRoomId: 'f1_lounge' },
        k1: { playerId: 'k1', standbyRoomId: 'b1f_incinerator' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: ['f1_lounge'],
      night1NoKill: true,
      tasksCompletedBeforeNight: 1,
      taskGoalTotal: 8,
      rng: createSeededRng(88),
      unknownSilhouetteLabel: 'Sosok Tak Dikenal'
    });

    const g1Sighting = night3.goodIntelByPlayer['g1']?.sightings.find((s) => s.nodeId === 'f1_lounge');
    expect(g1Sighting).toBeDefined();
    expect(g1Sighting?.clueType).toBe('implicit');
    expect(g1Sighting?.obscuredByBlackout).toBe(true);
    expect(g1Sighting?.otherPlayerId).toBeUndefined();
  });

  it('selects the closest killer to target standby and rotates equidistant killers by round', () => {
    // v1 stays at b1f_cell_block.
    // k1 is at f2_library (far), k2 is at b1f_incinerator (2 hops). k2 MUST execute!
    const playersClosest: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'b1f_cell_block'),
      k1: makePlayer('k1', 'killer', 'f2_library'),
      k2: makePlayer('k2', 'killer', 'b1f_incinerator')
    };

    const resClosest = simulateNight({
      round: 2,
      map,
      players: playersClosest,
      playerOrder: ['v1', 'k1', 'k2'],
      intents: {
        v1: { playerId: 'v1', standbyRoomId: 'b1f_cell_block' },
        k1: { playerId: 'k1', standbyRoomId: 'f2_library', killTargetId: 'v1' },
        k2: { playerId: 'k2', standbyRoomId: 'b1f_disciplinary', killTargetId: 'v1' }
      },
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 0,
      taskGoalTotal: 4,
      rng: createSeededRng(11)
    });
    expect(resClosest.deaths[0]?.killerId).toBe('k2');

    // Equidistant killers: both at 1 hop from f1_entrance_hall (f1_parlor and f1_lounge).
    const playersEquidistant: Record<string, PlayerState> = {
      v1: makePlayer('v1', 'civilian', 'f1_entrance_hall'),
      k1: makePlayer('k1', 'killer', 'f1_parlor'),
      k2: makePlayer('k2', 'killer', 'f1_lounge')
    };
    const intentsEq: Record<string, NightIntent> = {
      v1: { playerId: 'v1', standbyRoomId: 'f1_entrance_hall' },
      k1: { playerId: 'k1', standbyRoomId: 'f1_parlor', killTargetId: 'v1' },
      k2: { playerId: 'k2', standbyRoomId: 'f1_lounge', killTargetId: 'v1' }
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
