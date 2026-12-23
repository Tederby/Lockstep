import { describe, expect, it } from 'vitest';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import { createSeededRng } from '../../src/engine/rng.js';
import { simulateRoamingStep } from '../../src/engine/simulation.js';
import { assignCycleTasks, evaluateAbandonedCycleTasks } from '../../src/engine/tasks.js';
import type { CorpseState, PlayerState, StepIntent, TaskAssignment } from '../../src/engine/types.js';

function makePlayer(id: string, name: string, role: PlayerState['role'], room: string): PlayerState {
  return {
    id,
    displayName: name,
    alive: true,
    spectator: false,
    role,
    faction: role === 'devil' ? 'EVIL' : 'GOOD',
    currentRoom: room,
    deathCycle: null,
    deathStep: null,
    deathCause: null
  };
}

describe('Lockstep v2 Multi-Step Roaming Simulation Engine (Tick-0 Kill & 1-Step Stalk)', () => {
  const map = loadDefaultMap();

  it('emits 3-tier clues: wall_audio = implicit_presence (indoor only), door_sight = implicit_count, direct pass/final room = explicit', () => {
    const players: Record<string, PlayerState> = {
      obs: makePlayer('obs', 'Alya', 'civilian', 'f1_lounge'),
      b: makePlayer('b', 'Bima', 'civilian', 'f1_courtyard'),
      c: makePlayer('c', 'Citra', 'civilian', 'f1_courtyard'),
      d: makePlayer('d', 'Dito', 'civilian', 'f1_entrance_hall'),
      e: makePlayer('e', 'Eka', 'civilian', 'f1_parlor')
    };

    const intents: Record<string, StepIntent> = {
      obs: { playerId: 'obs', destinationRoomId: 'f1_parlor' },
      b: { playerId: 'b', destinationRoomId: 'STAY' },
      c: { playerId: 'c', destinationRoomId: 'STAY' },
      d: { playerId: 'd', destinationRoomId: 'STAY' },
      e: { playerId: 'e', destinationRoomId: 'STAY' }
    };

    const res = simulateRoamingStep({
      cycle: 2,
      step: 1,
      map,
      players,
      playerOrder: Object.keys(players),
      intents,
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(101)
    });

    const obsSightings = res.goodIntelByPlayer['obs']!.sightings;
    expect(obsSightings.some((s) => s.clueTier === 'explicit' && s.otherPlayerId === 'e')).toBe(true);
    expect(obsSightings.some((s) => s.clueTier === 'explicit' && s.otherPlayerId === 'd')).toBe(true);
    const wall = obsSightings.find((s) => s.source === 'wall_audio' && s.nodeId === 'f1_courtyard');
    if (wall) {
      expect(wall.clueTier).toBe('implicit_presence');
      expect(wall.count).toBeUndefined();
      expect(wall.otherPlayerId).toBeUndefined();
    }

    const doorRes = simulateRoamingStep({
      cycle: 2,
      step: 1,
      map,
      players: {
        walker: makePlayer('walker', 'Walker', 'civilian', 'f1_lounge'),
        h1: makePlayer('h1', 'H1', 'civilian', 'f1_courtyard'),
        h2: makePlayer('h2', 'H2', 'civilian', 'f1_courtyard')
      },
      playerOrder: ['walker', 'h1', 'h2'],
      intents: {
        walker: { playerId: 'walker', destinationRoomId: 'f1_infirmary' },
        h1: { playerId: 'h1', destinationRoomId: 'STAY' },
        h2: { playerId: 'h2', destinationRoomId: 'STAY' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(102)
    });
    const doorClue = doorRes.goodIntelByPlayer['walker']!.sightings.find(
      (s) => s.source === 'door_sight' && s.nodeId === 'f1_courtyard'
    );
    expect(doorClue).toBeDefined();
    expect(doorClue!.clueTier).toBe('implicit_count');
    expect(doorClue!.count).toBe(2);
    expect(doorClue!.otherPlayerId).toBeUndefined();
  });

  it('executes Tick-0 same-room kill: victim fails to move, explicit witness triggers auto-alarm, adjacent room hears scream, killer escapes with forensic trail', () => {
    const players: Record<string, PlayerState> = {
      d1: makePlayer('d1', 'Eka', 'devil', 'f1_lounge'),
      v1: makePlayer('v1', 'Citra', 'civilian', 'f1_lounge'),
      w1: makePlayer('w1', 'Bima', 'civilian', 'f1_lounge'),
      s1: makePlayer('s1', 'Alya', 'civilian', 'f1_courtyard')
    };

    const res = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players,
      playerOrder: ['d1', 'v1', 'w1', 's1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'b1f_cell_block', killTargetId: 'v1' },
        v1: { playerId: 'v1', destinationRoomId: 'f1_parlor' },
        w1: { playerId: 'w1', destinationRoomId: 'f2_library' },
        s1: { playerId: 's1', destinationRoomId: 'STAY' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(10)
    });

    // Victim killed at tick 0 in f1_lounge and never reached f1_parlor
    expect(res.kills).toHaveLength(1);
    expect(res.kills[0]!.victimId).toBe('v1');
    expect(res.kills[0]!.roomId).toBe('f1_lounge');
    expect(res.killedNotices['v1']).toBeDefined();
    expect(res.pathsByPlayer['v1']!.endRoomId).toBe('f1_lounge');
    expect(res.pathsByPlayer['v1']!.diedAtEnd).toBe(true);

    // Killer escaped to B1F -> recorded as forensic escape floor on corpse
    expect(res.pathsByPlayer['d1']!.endRoomId).toBe('b1f_cell_block');
    expect(res.nextCorpses[0]!.killerEscapeFloor).toBe('B1F');

    // Explicit witness Bima saw Eka kill Citra AND auto-triggered corpse discovery alarm!
    expect(res.goodIntelByPlayer['w1']!.murderWitnesses).toEqual([
      { killerId: 'd1', killerName: 'Eka', victimId: 'v1', victimName: 'Citra', roomId: 'f1_lounge' }
    ]);
    expect(res.corpseDiscoveries).toHaveLength(1);
    expect(res.corpseDiscoveries[0]!.temperature).toBe('warm');
    expect(res.devilIntelByPlayer['d1']!.witnessAlerts.some((w) => w.witnessPlayerId === 'w1' && w.clueTier === 'explicit')).toBe(true);

    // Adjacent room Alya (f1_courtyard wall-adjacent to f1_lounge) heard implicit scream
    expect(res.goodIntelByPlayer['s1']!.murderScreams).toEqual([{ roomId: 'f1_lounge' }]);
  });

  it('blocks Tick-0 kill in Step-1 hub and Klinik, and supports 1-step pure-movement Stalk from Step 1', () => {
    // Step 1 hub protection
    const hubRes = simulateRoamingStep({
      cycle: 1,
      step: 1,
      map,
      players: {
        d1: makePlayer('d1', 'Devil', 'devil', map.hubNodeId),
        g1: makePlayer('g1', 'Good', 'civilian', map.hubNodeId)
      },
      playerOrder: ['d1', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'f1_lounge', killTargetId: 'g1', stalkTargetId: 'g1' },
        g1: { playerId: 'g1', destinationRoomId: 'f2_library' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(7)
    });
    expect(hubRes.kills).toHaveLength(0);
    expect(hubRes.abortedKills.some((a) => a.reason === 'hub_step1_protected')).toBe(true);
    // Pure-movement Stalk STILL works on Step 1 -> follows g1 to f2_library without auto-kill!
    expect(hubRes.pathsByPlayer['d1']!.endRoomId).toBe('f2_library');

    // Klinik protection
    const clinicRes = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players: {
        d1: makePlayer('d1', 'Devil', 'devil', 'f1_infirmary'),
        g1: makePlayer('g1', 'Good', 'civilian', 'f1_infirmary')
      },
      playerOrder: ['d1', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'STAY', killTargetId: 'g1' },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(7)
    });
    expect(clinicRes.kills).toHaveLength(0);
    expect(clinicRes.abortedKills.some((a) => a.reason === 'clinic_protected')).toBe(true);

    // High-Risk Task stalk block
    const blockedRes = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players: {
        d1: makePlayer('d1', 'Devil', 'devil', 'f1_lounge'),
        g1: makePlayer('g1', 'Good', 'civilian', 'f1_parlor')
      },
      playerOrder: ['d1', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'f1_dining_hall', stalkTargetId: 'g1' },
        g1: { playerId: 'g1', destinationRoomId: 'f2_atelier' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: true,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(7)
    });
    expect(blockedRes.abortedKills.some((a) => a.mode === 'stalk' && a.reason === 'stalk_blocked')).toBe(true);
    expect(blockedRes.pathsByPlayer['d1']!.endRoomId).toBe('f1_dining_hall');
  });

  it('handles persistent corpse discovery (warm vs cold, Devil ignoreCorpse) and post-meeting TKP revisit (forensic vs tamper)', () => {
    const corpse: CorpseState = {
      id: 'c1',
      victimId: 'v1',
      victimName: 'Citra',
      killerId: 'd1',
      roomId: 'f2_library',
      floor: '2F',
      killedCycle: 1,
      killedStep: 1,
      killerEscapeFloor: 'B1F',
      killerEscapeWing: 'B1F',
      discovered: false,
      incineratedTamper: false,
      tkpRevisitActive: false,
      forensicWipedByDevil: false,
      investigatedByIds: []
    };

    const ignoreRes = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players: {
        d1: makePlayer('d1', 'Devil', 'devil', 'f2_library'),
        g1: makePlayer('g1', 'Good', 'civilian', 'f1_courtroom')
      },
      playerOrder: ['d1', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'STAY', ignoreCorpse: true },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' }
      },
      cycleTasks: {},
      corpses: [corpse],
      cycleKillUsed: true,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(5)
    });
    expect(ignoreRes.corpseDiscoveries).toHaveLength(0);

    const findRes = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players: {
        d1: makePlayer('d1', 'Devil', 'devil', 'b1f_cell_block'),
        g1: makePlayer('g1', 'Alya', 'civilian', 'f2_library')
      },
      playerOrder: ['d1', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'STAY' },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' }
      },
      cycleTasks: {},
      corpses: [corpse],
      cycleKillUsed: true,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(5)
    });
    expect(findRes.corpseDiscoveries).toHaveLength(1);
    expect(findRes.corpseDiscoveries[0]!.temperature).toBe('warm');

    const activeTkp: CorpseState = {
      ...findRes.nextCorpses[0]!,
      tkpRevisitActive: true
    };
    const revisitRes = simulateRoamingStep({
      cycle: 2,
      step: 1,
      map,
      players: {
        d1: makePlayer('d1', 'Devil', 'devil', 'b1f_cell_block'),
        g1: makePlayer('g1', 'Alya', 'civilian', 'f2_library')
      },
      playerOrder: ['d1', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'STAY' },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' }
      },
      cycleTasks: {},
      corpses: [activeTkp],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(5)
    });
    expect(revisitRes.tkpRevisits[0]?.action).toBe('investigated');
    expect(revisitRes.tkpRevisits[0]?.summary).toContain('B1F');
  });

  it('triggers Kotak Suara vote lookup at f1_courtroom, High-Risk Task Devil radar & abandoned framing anomalies', () => {
    const players: Record<string, PlayerState> = {
      g1: makePlayer('g1', 'Alya', 'civilian', 'f1_courtroom'),
      g2: makePlayer('g2', 'Bima', 'civilian', 'f1_parlor'),
      g3: makePlayer('g3', 'Citra', 'civilian', 'f1_lounge'),
      d1: makePlayer('d1', 'Devil', 'devil', 'b1f_cell_block')
    };

    const assigned = assignCycleTasks(
      Object.values(players),
      map,
      { selectiveTaskRatio: 0.5, highRiskTaskCount: 2 },
      createSeededRng(12)
    );
    expect(Object.values(assigned).filter((t) => t.risk === 'high').length).toBeGreaterThanOrEqual(1);

    const voteBoxRes = simulateRoamingStep({
      cycle: 2,
      step: 1,
      map,
      players,
      playerOrder: ['g1', 'g2', 'g3', 'd1'],
      intents: {
        g1: { playerId: 'g1', destinationRoomId: 'STAY', gimmickTargetPlayerId: 'g2' },
        g2: { playerId: 'g2', destinationRoomId: 'STAY' },
        g3: { playerId: 'g3', destinationRoomId: 'STAY' },
        d1: { playerId: 'd1', destinationRoomId: 'STAY' }
      },
      cycleTasks: assigned,
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: { g2: 'd1', g3: 'SKIP' },
      previousStepTraffic: { f1_entrance_hall: 5 },
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(9)
    });

    const gimmick = voteBoxRes.goodIntelByPlayer['g1']?.gimmickOutcome;
    expect(gimmick?.gimmickName).toBe('Kotak Suara Sidang');
    expect(gimmick?.summary).toContain('Bima');
    expect(gimmick?.summary).toContain('Devil');
    expect(voteBoxRes.devilIntelByPlayer['d1']!.highRiskTaskRoomIds.length).toBeGreaterThanOrEqual(1);

    const task: Record<string, TaskAssignment> = {
      g2: {
        playerId: 'g2',
        roomId: 'f2_atelier',
        risk: 'normal',
        taskTitle: 'Cek Ventilasi',
        taskDescription: 'desc',
        completed: false
      }
    };
    const abandoned = evaluateAbandonedCycleTasks({
      tasks: task,
      players,
      playerOrder: ['g1', 'g2', 'g3', 'd1'],
      map,
      rng: createSeededRng(3)
    });
    expect(abandoned.nextBlackoutNodeIds).toEqual(['f2_atelier']);
    expect(abandoned.anomalies[0]!.suspectNames).toContain('Bima');
    expect(abandoned.anomalies[0]!.suspectNames.length).toBeGreaterThanOrEqual(2);
  });

  it('deduplicates explicit sightings per player, suppresses redundant implicit clues for explicitly seen subjects, avoids Step-1 hub stagger spam, and deduplicates Devil witnessAlerts', () => {
    // Reproduces exact live playtest scenario:
    // Ted walks Klinik -> f1_nw_corridor -> R. Mandi (arrives t=2 while maxTick is longer due to longWalker)
    // jozu is already in R. Mandi (STAY); Bima crosses f1_nw_corridor at t=1.
    const res = simulateRoamingStep({
      cycle: 4,
      step: 2,
      map,
      players: {
        ted: makePlayer('ted', 'Ted', 'civilian', 'f1_infirmary'),
        jozu: makePlayer('jozu', 'jozu', 'civilian', 'f1_shower'),
        bima: makePlayer('bima', 'Bot Bima', 'civilian', 'f1_lounge'),
        longWalker: makePlayer('longWalker', 'Far', 'devil', 'b1f_incinerator')
      },
      playerOrder: ['ted', 'jozu', 'bima', 'longWalker'],
      intents: {
        ted: { playerId: 'ted', destinationRoomId: 'f1_shower' },
        jozu: { playerId: 'jozu', destinationRoomId: 'STAY' },
        bima: { playerId: 'bima', destinationRoomId: 'f1_storage' },
        longWalker: { playerId: 'longWalker', destinationRoomId: 'f2_recreation' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(42)
    });

    const tedSightings = res.goodIntelByPlayer['ted']!.sightings;
    // jozu must appear ONCE (final_room in f1_shower), NOT twice (same_node + final_room)
    const jozuExplicit = tedSightings.filter(
      (s) => s.clueTier === 'explicit' && s.otherPlayerId === 'jozu'
    );
    expect(jozuExplicit).toHaveLength(1);
    expect(jozuExplicit[0]?.source).toBe('final_room');
    expect(jozuExplicit[0]?.nodeId).toBe('f1_shower');

    // No redundant door_sight silhouette on f1_shower for jozu since Ted saw jozu explicitly in f1_shower
    const showerImplicit = tedSightings.filter(
      (s) => s.clueTier !== 'explicit' && s.nodeId === 'f1_shower'
    );
    expect(showerImplicit).toHaveLength(0);

    // Every explicit sighting has a unique otherPlayerId, and every implicit room appears at most once
    const explicitIds = tedSightings
      .filter((s) => s.clueTier === 'explicit' && s.otherPlayerId)
      .map((s) => s.otherPlayerId!);
    expect(new Set(explicitIds).size).toBe(explicitIds.length);
    const implicitRooms = tedSightings
      .filter((s) => s.clueTier !== 'explicit' && s.nodeId)
      .map((s) => s.nodeId!);
    expect(new Set(implicitRooms).size).toBe(implicitRooms.length);

    // Step-1 hub departure stagger must NOT produce bogus door_sight of waiting players in f1_courtroom
    const step1Stagger = simulateRoamingStep({
      cycle: 1,
      step: 1,
      map,
      players: {
        p1: makePlayer('p1', 'A', 'civilian', 'f1_courtroom'),
        p2: makePlayer('p2', 'B', 'civilian', 'f1_courtroom'),
        p3: makePlayer('p3', 'C', 'civilian', 'f1_courtroom'),
        d1: makePlayer('d1', 'D', 'devil', 'f1_courtroom')
      },
      playerOrder: ['p1', 'p2', 'p3', 'd1'],
      intents: {
        p1: { playerId: 'p1', destinationRoomId: 'f1_lounge' },
        p2: { playerId: 'p2', destinationRoomId: 'f1_dining_hall' },
        p3: { playerId: 'p3', destinationRoomId: 'f2_library' },
        d1: { playerId: 'd1', destinationRoomId: 'f1_entrance_hall' }
      },
      cycleTasks: {},
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(11)
    });
    for (const pid of ['p1', 'p2', 'p3']) {
      const hubDoorSight = step1Stagger.goodIntelByPlayer[pid]!.sightings.filter(
        (s) => s.nodeId === 'f1_courtroom' && s.clueTier !== 'explicit'
      );
      expect(hubDoorSight).toHaveLength(0);
    }

    // Devil witnessAlerts must be deduplicated per witnessPlayerId directly in engine intel
    const devilWitnessIds = step1Stagger.devilIntelByPlayer['d1']!.witnessAlerts.map(
      (w) => w.witnessPlayerId
    );
    expect(new Set(devilWitnessIds).size).toBe(devilWitnessIds.length);
  });
});
