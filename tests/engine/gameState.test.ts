import { describe, expect, it } from 'vitest';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import { createDefaultConfig } from '../../src/config/defaults.js';
import {
  castVote,
  createInitialGameState,
  enterDiscussionVote,
  getAlivePlayers,
  registerPlayer,
  resolveDayVote,
  resolveNightPhase,
  startGame,
  submitNightIntent,
  toggleSpectatorInLobby,
  unregisterPlayerInLobby
} from '../../src/engine/gameState.js';

describe('Lockstep Game State Machine, Voting & Win Conditions', () => {
  const map = loadDefaultMap();

  function setupFourPlayerGame(seed = 1337) {
    const config = createDefaultConfig({
      evilCount: 1,
      night1NoKill: true,
      minPlayers: 4,
      seed
    });
    let state = createInitialGameState(config, map, seed);
    state = registerPlayer(state, 'u1', 'Alice', map.hubNodeId);
    state = registerPlayer(state, 'u2', 'Bob', map.hubNodeId);
    state = registerPlayer(state, 'u3', 'Chika', map.hubNodeId);
    state = registerPlayer(state, 'u4', 'Dito', map.hubNodeId);
    state = registerPlayer(state, 'spec1', 'Penonton', map.hubNodeId);
    state = toggleSpectatorInLobby(state, 'spec1');
    return startGame(state, map, { seed });
  }

  it('enforces LOBBY join/leave/spectator rules and Night 1 No-Kill', () => {
    const config = createDefaultConfig({ minPlayers: 4 });
    let state = createInitialGameState(config, map, 99);
    state = registerPlayer(state, 'u1', 'Alice', map.hubNodeId);
    state = registerPlayer(state, 'u2', 'Bob', map.hubNodeId);
    state = unregisterPlayerInLobby(state, 'u2');
    expect(state.playerOrder).toEqual(['u1']);

    let started = setupFourPlayerGame(1337);
    expect(started.phase).toBe('NIGHT_PREP');
    expect(started.round).toBe(1);
    expect(started.players['spec1']?.spectator).toBe(true);
    expect(getAlivePlayers(started)).toHaveLength(4);

    // Even if killer attempts to submit a kill target on Night 1 with night1NoKill=true, it is stripped
    const killer = getAlivePlayers(started).find((p) => p.faction === 'EVIL')!;
    const victim = getAlivePlayers(started).find((p) => p.faction === 'GOOD')!;
    started = submitNightIntent(
      started,
      { playerId: killer.id, standbyRoomId: 'f2_atelier', killTargetId: victim.id },
      map
    );
    expect(started.nightIntents[killer.id]?.killTargetId).toBeUndefined();

    const { state: dayState, simulation } = resolveNightPhase(started, map);
    expect(simulation.deaths).toHaveLength(0);
    expect(dayState.phase).toBe('DAY_REPORT');
  });

  it('resolves Day voting with strict majority lock-in and triggers Good Win when last Evil is executed', () => {
    let state = setupFourPlayerGame(1337);
    ({ state } = resolveNightPhase(state, map));
    state = enterDiscussionVote(state);

    const alive = getAlivePlayers(state);
    const killer = alive.find((p) => p.faction === 'EVIL')!;
    const goods = alive.filter((p) => p.faction === 'GOOD');

    // 4 alive -> majority threshold is 3 votes
    let maj = false;
    ({ state, majorityReached: maj } = castVote(state, goods[0]!.id, killer.id));
    expect(maj).toBe(false);
    ({ state, majorityReached: maj } = castVote(state, goods[1]!.id, killer.id));
    expect(maj).toBe(false);
    ({ state, majorityReached: maj } = castVote(state, goods[2]!.id, killer.id));
    expect(maj).toBe(true);

    const { state: afterVote, resolution } = resolveDayVote(state, map, {
      nowIso: '2026-12-22T00:00:00.000Z'
    });
    expect(resolution.executedPlayerId).toBe(killer.id);
    expect(resolution.reason).toBe('majority_execution');
    expect(afterVote.phase).toBe('GAME_OVER');
    expect(afterVote.result?.winnerFaction).toBe('GOOD');
    expect(afterVote.result?.reason).toBe('all_evil_eliminated');
  });

  it('triggers Evil Win when Evil reaches parity (aliveEvil >= aliveGood) and enforces Medic consecutive-night restriction', () => {
    let state = setupFourPlayerGame(2026);
    const alive = getAlivePlayers(state);
    const medic = alive.find((p) => p.role === 'medic')!;
    const killer = alive.find((p) => p.role === 'killer')!;
    const otherGood = alive.find((p) => p.faction === 'GOOD' && p.id !== medic.id)!;

    // Night 1: Medic protects otherGood
    state = submitNightIntent(
      state,
      { playerId: medic.id, standbyRoomId: 'f1_infirmary', protectTargetId: otherGood.id },
      map
    );
    ({ state } = resolveNightPhase(state, map));
    expect(state.players[medic.id]?.lastProtectedTargetId).toBe(otherGood.id);

    // Day 1: Tie vote -> no execution -> Night 2
    state = enterDiscussionVote(state);
    ({ state } = castVote(state, medic.id, killer.id));
    ({ state } = castVote(state, killer.id, medic.id));
    const { state: night2, resolution } = resolveDayVote(state, map);
    expect(resolution.reason).toBe('tie_no_execution');
    expect(night2.phase).toBe('NIGHT_ACTION');
    expect(night2.round).toBe(2);

    // Night 2: Medic tries to protect otherGood again -> rejected by rule!
    let nextNight2 = submitNightIntent(
      night2,
      { playerId: medic.id, standbyRoomId: 'f1_infirmary', protectTargetId: otherGood.id },
      map
    );
    expect(nextNight2.nightIntents[medic.id]?.protectTargetId).toBeUndefined();

    // Killer kills otherGood on Night 2 (1 Evil vs 2 Good left -> still continues to Day 2)
    nextNight2 = submitNightIntent(
      nextNight2,
      { playerId: killer.id, standbyRoomId: 'f1_dining_hall', killTargetId: otherGood.id },
      map
    );
    const { state: day2 } = resolveNightPhase(nextNight2, map);
    expect(day2.phase).toBe('DAY_REPORT');

    // Day 2: Execute a Good player -> 1 Evil vs 1 Good -> Evil Parity Win!
    let vote2 = enterDiscussionVote(day2);
    const aliveDay2 = getAlivePlayers(vote2);
    const goodToVoteOut = aliveDay2.find((p) => p.faction === 'GOOD')!;
    for (const voter of aliveDay2) {
      if (voter.id !== goodToVoteOut.id) {
        ({ state: vote2 } = castVote(vote2, voter.id, goodToVoteOut.id));
      }
    }
    const { state: ended } = resolveDayVote(vote2, map);
    expect(ended.phase).toBe('GAME_OVER');
    expect(ended.result?.winnerFaction).toBe('EVIL');
    expect(ended.result?.reason).toBe('evil_parity_reached');
  });
});
