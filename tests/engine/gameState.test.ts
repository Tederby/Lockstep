import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../../src/config/defaults.js';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import {
  advanceFromRoamingPause,
  advanceFromVoteResult,
  canViewSpectatorMap,
  castVote,
  createInitialGameState,
  enterDiscussionVote,
  registerPlayer,
  resolveCurrentRoamingStep,
  resolveDayVote,
  startGame,
  startRoamingFromBriefing,
  submitStepIntent,
  toggleReadyToRoam,
  unregisterPlayerInLobby,
  voteTransferHost
} from '../../src/engine/gameState.js';

describe('Lockstep v2 GameState Machine & Host Lobby', () => {
  const map = loadDefaultMap();

  it('assigns host to first active player, auto-handoffs on leave, and supports AFK transfer vote', () => {
    let state = createInitialGameState(createDefaultConfig(), map, 123);
    state = registerPlayer(state, 'p1', 'Alice', map.hubNodeId);
    state = registerPlayer(state, 'p2', 'Bob', map.hubNodeId);
    state = registerPlayer(state, 'p3', 'Citra', map.hubNodeId);
    state = registerPlayer(state, 'p4', 'Dito', map.hubNodeId);
    expect(state.hostId).toBe('p1');

    // Vote transfer host (majority of 4 = 3)
    let tv = voteTransferHost(state, 'p2', 'p3');
    state = tv.state;
    expect(tv.transferred).toBe(false);
    tv = voteTransferHost(state, 'p3', 'p3');
    state = tv.state;
    expect(tv.transferred).toBe(false);
    tv = voteTransferHost(state, 'p4', 'p3');
    state = tv.state;
    expect(tv.transferred).toBe(true);
    expect(state.hostId).toBe('p3');

    // Leaving lobby auto-handoffs host
    state = unregisterPlayerInLobby(state, 'p3');
    expect(state.hostId).not.toBe('p3');
    expect(state.hostId).toBe('p1');
  });

  it('runs BRIEFING_MEETING -> ROAMING_STEP/PAUSE -> DAY_REPORT -> DISCUSSION_VOTE -> VOTE_RESULT -> next Cycle', () => {
    let state = createInitialGameState(
      createDefaultConfig({ roamingStepsPerCycle: 2, evilCount: 1 }),
      map,
      77
    );
    for (const [id, name] of [
      ['p1', 'A'],
      ['p2', 'B'],
      ['p3', 'C'],
      ['p4', 'D']
    ] as const) {
      state = registerPlayer(state, id, name, map.hubNodeId);
    }

    state = startGame(state, map, { seed: 77 });
    expect(state.phase).toBe('BRIEFING_MEETING');
    expect(state.cycle).toBe(1);
    expect(Object.values(state.players).every((p) => p.currentRoom === 'f1_courtroom')).toBe(true);

    // Toggle ready & enter roaming
    state = toggleReadyToRoam(state, 'p1');
    state = startRoamingFromBriefing(state);
    expect(state.phase).toBe('ROAMING_STEP');
    expect(state.step).toBe(1);

    // Step 1 -> Pause -> Step 2 -> Pause -> Forced Return -> DAY_REPORT
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      state = submitStepIntent(state, { playerId: id, destinationRoomId: 'f1_lounge' }, map);
    }
    state = resolveCurrentRoamingStep(state, map).state;
    expect(state.phase).toBe('ROAMING_PAUSE');

    const adv1 = advanceFromRoamingPause(state, map);
    state = adv1.state;
    expect(adv1.enteredMeeting).toBe(false);
    expect(state.phase).toBe('ROAMING_STEP');
    expect(state.step).toBe(2);

    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      state = submitStepIntent(state, { playerId: id, destinationRoomId: 'f1_parlor' }, map);
    }
    state = resolveCurrentRoamingStep(state, map).state;
    const adv2 = advanceFromRoamingPause(state, map);
    state = adv2.state;
    expect(adv2.enteredMeeting).toBe(true);
    expect(state.phase).toBe('DAY_REPORT');
    expect(Object.values(state.players).every((p) => p.currentRoom === 'f1_courtroom')).toBe(true);

    // Anonymous voting -> VOTE_RESULT pause (not immediate roaming!)
    state = enterDiscussionVote(state);
    state = castVote(state, 'p1', 'SKIP').state;
    state = castVote(state, 'p2', 'SKIP').state;
    const third = castVote(state, 'p3', 'SKIP');
    state = third.state;
    expect(third.majorityReached).toBe(true);

    const voteOut = resolveDayVote(state);
    state = voteOut.state;
    expect(state.phase).toBe('VOTE_RESULT');
    expect(state.lastVoteByVoter['p1']).toBe('SKIP');

    state = advanceFromVoteResult(state, map);
    expect(state.phase).toBe('ROAMING_STEP');
    expect(state.cycle).toBe(2);
    expect(state.step).toBe(1);
    expect(state.cycleKillUsed).toBe(false);
  });

  it('reaches GAME_OVER when Devil is voted out', () => {
    let state = createInitialGameState(createDefaultConfig({ evilCount: 1 }), map, 88);
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      state = registerPlayer(state, id, id.toUpperCase(), map.hubNodeId);
    }
    state = startGame(state, map, { seed: 88 });
    state = startRoamingFromBriefing(state);
    state = resolveCurrentRoamingStep(state, map).state;
    state = { ...state, step: state.config.roamingStepsPerCycle };
    state = advanceFromRoamingPause(state, map).state;
    state = enterDiscussionVote(state);

    const devilId = Object.values(state.players).find((p) => p.faction === 'EVIL')!.id;
    const goods = Object.values(state.players)
      .filter((p) => p.faction === 'GOOD')
      .map((p) => p.id);

    state = castVote(state, goods[0]!, devilId).state;
    state = castVote(state, goods[1]!, devilId).state;
    state = castVote(state, goods[2]!, devilId).state;

    const end = resolveDayVote(state).state;
    expect(end.phase).toBe('GAME_OVER');
    expect(end.result?.winnerFaction).toBe('GOOD');
  });

  it('enforces canViewSpectatorMap across off, dead_only, and all modes', () => {
    let state = createInitialGameState(createDefaultConfig({ spectatorMapMode: 'dead_only' }), map, 55);
    state = registerPlayer(state, 'alive1', 'Alive', map.hubNodeId, false);
    state = registerPlayer(state, 'dead1', 'Dead', map.hubNodeId, false);
    state = registerPlayer(state, 'spec1', 'Spec', map.hubNodeId, true);
    state = {
      ...state,
      players: {
        ...state.players,
        dead1: { ...state.players['dead1']!, alive: false, deathCycle: 1, deathCause: 'devil_kill' }
      }
    };

    // dead_only
    expect(canViewSpectatorMap(state, 'alive1')).toBe(false);
    expect(canViewSpectatorMap(state, 'dead1')).toBe(true);
    expect(canViewSpectatorMap(state, 'spec1')).toBe(false);
    expect(canViewSpectatorMap(state, 'unregistered')).toBe(false);

    // all
    const allMode = { ...state, config: { ...state.config, spectatorMapMode: 'all' as const } };
    expect(canViewSpectatorMap(allMode, 'alive1')).toBe(false);
    expect(canViewSpectatorMap(allMode, 'dead1')).toBe(true);
    expect(canViewSpectatorMap(allMode, 'spec1')).toBe(true);
    expect(canViewSpectatorMap(allMode, 'unregistered')).toBe(true);

    // off
    const offMode = { ...state, config: { ...state.config, spectatorMapMode: 'off' as const } };
    expect(canViewSpectatorMap(offMode, 'alive1')).toBe(false);
    expect(canViewSpectatorMap(offMode, 'dead1')).toBe(false);
    expect(canViewSpectatorMap(offMode, 'spec1')).toBe(false);
    expect(canViewSpectatorMap(offMode, 'unregistered')).toBe(false);
  });

  it('triggers emergency courtroom return ONLY for fresh current-cycle corpses, not older undiscovered corpses from prior cycles', () => {
    let state = createInitialGameState(
      createDefaultConfig({ evilCount: 1, roamingStepsPerCycle: 3 }),
      map,
      777
    );
    for (let i = 1; i <= 6; i++) {
      state = registerPlayer(state, `p${i}`, `P${i}`, map.hubNodeId);
    }
    state = startGame(state, map, { roleOverrides: { p1: 'devil' } });
    state = startRoamingFromBriefing(state);

    // Simulate Cycle 2 Step 1 with an undiscovered corpse left over from Cycle 1 (killedCycle: 1)
    state = {
      ...state,
      cycle: 2,
      step: 1,
      players: {
        ...state.players,
        p6: { ...state.players['p6']!, alive: false, deathCycle: 1, deathStep: 2, deathCause: 'devil_kill' }
      },
      corpses: [
        {
          id: 'old_corpse_c1',
          victimId: 'p6',
          victimName: 'P6',
          killerId: 'p1',
          roomId: 'f2_library',
          floor: '2F',
          killedCycle: 1,
          killedStep: 2,
          discovered: false,
          incineratedTamper: false,
          tkpRevisitActive: false,
          forensicWipedByDevil: false,
          investigatedByIds: []
        }
      ],
      cycleDiscoveredCorpses: []
    };

    // p2 enters f2_library on Cycle 2 Step 1 and discovers the OLD Cycle 1 corpse
    state = submitStepIntent(state, { playerId: 'p2', destinationRoomId: 'f2_library' }, map);
    const step1 = resolveCurrentRoamingStep(state, map);
    state = step1.state;

    expect(step1.stepResult.corpseDiscoveries).toHaveLength(1);
    expect(step1.stepResult.corpseDiscoveries[0]?.corpseId).toBe('old_corpse_c1');
    expect(step1.stepResult.corpseDiscoveries[0]?.triggersEmergencyMeeting).toBe(false);
    expect(state.corpses[0]?.discovered).toBe(true);
    expect(state.cycleDiscoveredCorpses).toHaveLength(1);

    // Advancing from pause must NOT drag players back to courtroom — roaming continues to Step 2!
    const afterOldCorpse = advanceFromRoamingPause(state, map);
    expect(afterOldCorpse.enteredMeeting).toBe(false);
    expect(afterOldCorpse.state.phase).toBe('ROAMING_STEP');
    expect(afterOldCorpse.state.step).toBe(2);

    // Now test a FRESH Cycle 2 victim discovered on Cycle 2 Step 2 -> MUST trigger immediate return!
    state = {
      ...afterOldCorpse.state,
      corpses: [
        ...afterOldCorpse.state.corpses,
        {
          id: 'fresh_corpse_c2',
          victimId: 'p5',
          victimName: 'P5',
          killerId: 'p1',
          roomId: 'f1_dining_hall',
          floor: '1F',
          killedCycle: 2,
          killedStep: 1,
          discovered: false,
          incineratedTamper: false,
          tkpRevisitActive: false,
          forensicWipedByDevil: false,
          investigatedByIds: []
        }
      ],
      players: {
        ...afterOldCorpse.state.players,
        p5: { ...afterOldCorpse.state.players['p5']!, alive: false, deathCycle: 2, deathStep: 1, deathCause: 'devil_kill' }
      }
    };
    state = submitStepIntent(state, { playerId: 'p3', destinationRoomId: 'f1_dining_hall' }, map);
    const step2 = resolveCurrentRoamingStep(state, map);
    state = step2.state;
    expect(step2.stepResult.corpseDiscoveries[0]?.triggersEmergencyMeeting).toBe(true);

    const afterFreshCorpse = advanceFromRoamingPause(state, map);
    expect(afterFreshCorpse.enteredMeeting).toBe(true);
    expect(afterFreshCorpse.state.phase).toBe('DAY_REPORT');
    // Both the earlier Cycle 1 corpse discovery AND the fresh Cycle 2 corpse appear in DAY_REPORT
    const reportedIds = afterFreshCorpse.cycleReport?.corpseDiscoveries.map((d) => d.corpseId) ?? [];
    expect(reportedIds).toContain('old_corpse_c1');
    expect(reportedIds).toContain('fresh_corpse_c2');
  });
});
