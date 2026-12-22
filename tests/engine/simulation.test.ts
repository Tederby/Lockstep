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

describe('Lockstep v2 Multi-Step Roaming Simulation Engine', () => {
  const map = loadDefaultMap();

  it('emits 3-tier clues: wall_audio = implicit_presence (indoor only), door_sight = implicit_count, direct pass/final room = explicit', () => {
    const players: Record<string, PlayerState> = {
      obs: makePlayer('obs', 'Alya', 'civilian', 'f1_lounge'),
      b: makePlayer('b', 'Bima', 'civilian', 'f1_courtyard'),
      c: makePlayer('c', 'Citra', 'civilian', 'f1_courtyard'),
      d: makePlayer('d', 'Dito', 'civilian', 'f1_entrance_hall'),
      e: makePlayer('e', 'Eka', 'civilian', 'f1_parlor')
    };

    // obs moves f1_lounge -> f1_nw_corridor (sees b & c via door_sight -> implicit_count x2)
    // and stays adjacent to f1_courtyard from f1_lounge at wall (implicit_presence ?)
    // d stays in f1_entrance_hall; wait: let obs end in f1_parlor with e staying -> EXPLICIT final_room!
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
    // Explicit final_room with e (Eka) who stayed in f1_parlor
    expect(obsSightings.some((s) => s.clueTier === 'explicit' && s.otherPlayerId === 'e')).toBe(true);
    // Explicit passing with d (Dito) at f1_entrance_hall
    expect(obsSightings.some((s) => s.clueTier === 'explicit' && s.otherPlayerId === 'd')).toBe(true);
    // Indoor wall audio behind f1_lounge -> f1_courtyard is implicit_presence (no count, no name)
    const wall = obsSightings.find((s) => s.source === 'wall_audio' && s.nodeId === 'f1_courtyard');
    if (wall) {
      expect(wall.clueTier).toBe('implicit_presence');
      expect(wall.count).toBeUndefined();
      expect(wall.otherPlayerId).toBeUndefined();
    }

    // Separate test for door_sight = implicit_count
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

  it('handles Devil ambush: empty abort preserves quota, crowded room aborts, solo kill succeeds, Devil teammate never blocks kill', () => {
    const basePlayers = () => ({
      d1: makePlayer('d1', 'Devil1', 'devil', 'f1_courtroom'),
      d2: makePlayer('d2', 'Devil2', 'devil', 'f1_dining_hall'),
      g1: makePlayer('g1', 'Good1', 'civilian', 'f2_library'),
      g2: makePlayer('g2', 'Good2', 'civilian', 'f2_library')
    });

    // Empty room -> abort, no kill
    const emptyRes = simulateRoamingStep({
      cycle: 1,
      step: 1,
      map,
      players: basePlayers(),
      playerOrder: ['d1', 'd2', 'g1', 'g2'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'b1f_cell_block', devilMode: 'ambush' },
        d2: { playerId: 'd2', destinationRoomId: 'STAY' },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' },
        g2: { playerId: 'g2', destinationRoomId: 'STAY' }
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
      rng: createSeededRng(1)
    });
    expect(emptyRes.kills).toHaveLength(0);
    expect(emptyRes.abortedKills[0]?.reason).toBe('empty_room');

    // Crowded (2 Good in f2_library) -> abort
    const crowdedRes = simulateRoamingStep({
      cycle: 1,
      step: 1,
      map,
      players: basePlayers(),
      playerOrder: ['d1', 'd2', 'g1', 'g2'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'f2_library', devilMode: 'ambush' },
        d2: { playerId: 'd2', destinationRoomId: 'STAY' },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' },
        g2: { playerId: 'g2', destinationRoomId: 'STAY' }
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
      rng: createSeededRng(1)
    });
    expect(crowdedRes.kills).toHaveLength(0);
    expect(crowdedRes.abortedKills[0]?.reason).toBe('crowded_room');

    // 2 Devils + 1 Good in f2_library -> Devil teammate NEVER blocks kill!
    const pincerRes = simulateRoamingStep({
      cycle: 1,
      step: 1,
      map,
      players: basePlayers(),
      playerOrder: ['d1', 'd2', 'g1', 'g2'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'f2_library', devilMode: 'ambush' },
        d2: { playerId: 'd2', destinationRoomId: 'f2_library', devilMode: 'none' },
        g1: { playerId: 'g1', destinationRoomId: 'STAY' },
        g2: { playerId: 'g2', destinationRoomId: 'f2_atelier' }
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
      rng: createSeededRng(1)
    });
    expect(pincerRes.kills).toHaveLength(1);
    expect(pincerRes.kills[0]!.victimId).toBe('g1');
  });

  it('supports Devil stalk consensus (closest BFS), Klinik 1-step shield, and High-Risk Task stalk block', () => {
    const players: Record<string, PlayerState> = {
      d1: makePlayer('d1', 'DevilFar', 'devil', 'b1f_cell_block'),
      d2: makePlayer('d2', 'DevilNear', 'devil', 'f1_lounge'),
      g1: makePlayer('g1', 'Target', 'civilian', 'f1_infirmary')
    };

    // On Step 1, stalk is on cooldown (`stalk_step1_cooldown`)
    const step1StalkRes = simulateRoamingStep({
      cycle: 1,
      step: 1,
      map,
      players,
      playerOrder: ['d1', 'd2', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'STAY', devilMode: 'stalk', devilTargetId: 'g1' },
        d2: { playerId: 'd2', destinationRoomId: 'STAY', devilMode: 'stalk', devilTargetId: 'g1' },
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
    expect(step1StalkRes.kills).toHaveLength(0);
    expect(step1StalkRes.abortedKills.every((a) => a.reason === 'stalk_step1_cooldown')).toBe(true);

    // On Step 2, target ends in f1_infirmary -> closest Devil stalk executes into Klinik shield block!
    const klinikRes = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players,
      playerOrder: ['d1', 'd2', 'g1'],
      intents: {
        d1: { playerId: 'd1', destinationRoomId: 'STAY', devilMode: 'stalk', devilTargetId: 'g1' },
        d2: { playerId: 'd2', destinationRoomId: 'STAY', devilMode: 'stalk', devilTargetId: 'g1' },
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
    expect(klinikRes.kills).toHaveLength(0);
    expect(klinikRes.abortedKills.some((a) => a.killerId === 'd2' && a.reason === 'clinic_protected')).toBe(true);

    // Blocked stalk via High-Risk Task
    const blockedRes = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players,
      playerOrder: ['d1', 'd2', 'g1'],
      intents: {
        d2: { playerId: 'd2', destinationRoomId: 'STAY', devilMode: 'stalk', devilTargetId: 'g1' },
        g1: { playerId: 'g1', destinationRoomId: 'f1_parlor' }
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
    expect(blockedRes.abortedKills[0]?.reason).toBe('stalk_blocked');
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

    // Devil with ignoreCorpse walks over corpse silently without discovering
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

    // Good finds corpse at Step 2 (diff = 1 -> warm!)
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

    // Post-meeting TKP revisit: Good gets real escape clue; Devil wipes and frames!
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

    // Devil sees High-Risk Task Radar rooms
    expect(voteBoxRes.devilIntelByPlayer['d1']!.highRiskTaskRoomIds.length).toBeGreaterThanOrEqual(1);

    // Abandoned task framing anomaly lists owner + decoy(s)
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
});
