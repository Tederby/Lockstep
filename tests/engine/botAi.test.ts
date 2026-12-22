import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../../src/config/defaults.js';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import {
  BOT_AI_NAMES,
  createBotAiId,
  generateBotStepIntents,
  generateBotVotes,
  getBotBriefingReadyIds
} from '../../src/engine/botAi.js';
import {
  createInitialGameState,
  registerPlayer,
  startGame,
  startRoamingFromBriefing,
  unregisterPlayerInLobby
} from '../../src/engine/gameState.js';
import { createSeededRng } from '../../src/engine/rng.js';

describe('Pure Heuristic Bot AI, roleOverrides & Human Host Priority', () => {
  const map = loadDefaultMap();

  it('prefers human active players as Host over Bot AI players', () => {
    let state = createInitialGameState(createDefaultConfig(), map, 101);
    state = registerPlayer(state, createBotAiId(1), BOT_AI_NAMES[0], map.hubNodeId, false, true);
    expect(state.hostId).toBe('bot_ai_1');

    state = registerPlayer(state, 'human_1', 'Raka', map.hubNodeId, false, false);
    expect(state.hostId).toBe('human_1');

    state = unregisterPlayerInLobby(state, 'human_1');
    expect(state.hostId).toBe('bot_ai_1');
  });

  it('applies roleOverrides deterministically without exceeding maxAllowedEvil', () => {
    let state = createInitialGameState(createDefaultConfig({ evilCount: 2 }), map, 202);
    state = registerPlayer(state, 'h1', 'Tester', map.hubNodeId, false, false);
    for (let i = 1; i <= 5; i++) {
      state = registerPlayer(state, createBotAiId(i), BOT_AI_NAMES[i - 1]!, map.hubNodeId, false, true);
    }

    const started = startGame(state, map, {
      seed: 202,
      roleOverrides: { h1: 'devil' }
    });
    expect(started.players['h1']?.role).toBe('devil');
    expect(started.players['h1']?.faction).toBe('EVIL');
    const devils = Object.values(started.players).filter((p) => p.faction === 'EVIL');
    expect(devils.length).toBe(2);
    expect(getBotBriefingReadyIds(started)).toHaveLength(5);

    const civilStarted = startGame(state, map, {
      seed: 202,
      roleOverrides: { h1: 'civilian' }
    });
    expect(civilStarted.players['h1']?.role).toBe('civilian');
    expect(civilStarted.players['h1']?.faction).toBe('GOOD');
    expect(Object.values(civilStarted.players).filter((p) => p.faction === 'EVIL').length).toBe(2);
  });

  it('generates deterministic Good task intents and Devil Step 1 ambush vs Step 2+ stalk/tamper', () => {
    let state = createInitialGameState(createDefaultConfig({ evilCount: 2 }), map, 303);
    state = registerPlayer(state, 'h1', 'Tester', map.hubNodeId, false, false);
    for (let i = 1; i <= 5; i++) {
      state = registerPlayer(state, createBotAiId(i), BOT_AI_NAMES[i - 1]!, map.hubNodeId, false, true);
    }
    state = startGame(state, map, { seed: 303, roleOverrides: { h1: 'devil' } });
    state = startRoamingFromBriefing(state);

    const intentsA = generateBotStepIntents(state, map, createSeededRng(777));
    const intentsB = generateBotStepIntents(state, map, createSeededRng(777));
    expect(intentsA).toEqual(intentsB);
    expect(intentsA['h1']).toBeUndefined();

    // Devil bot never stalks on Step 1
    const devilBot = Object.values(state.players).find((p) => p.isBotAi && p.faction === 'EVIL')!;
    expect(intentsA[devilBot.id]?.devilMode).not.toBe('stalk');

    // Step 1: Good bots prioritize assigned task across many seeds
    let taskTargeted = 0;
    let totalTaskedChecks = 0;
    for (let s = 1; s <= 40; s++) {
      const gen = generateBotStepIntents(state, map, createSeededRng(s * 97));
      for (const p of Object.values(state.players)) {
        if (!p.isBotAi || p.faction !== 'GOOD') continue;
        const task = state.cycleTasks[p.id];
        if (!task || task.completed) continue;
        totalTaskedChecks += 1;
        const dest = gen[p.id]?.destinationRoomId;
        if (dest === task.roomId || (dest === 'STAY' && task.roomId === p.currentRoom)) {
          taskTargeted += 1;
        }
      }
    }
    expect(totalTaskedChecks).toBeGreaterThan(0);
    expect(taskTargeted / totalTaskedChecks).toBeGreaterThan(0.5);

    // Step 2+: Devil bot can choose stalk when kill quota unused & unblocked
    const step2 = { ...state, step: 2 };
    let sawStalk = false;
    for (let s = 1; s <= 40; s++) {
      const gen = generateBotStepIntents(step2, map, createSeededRng(s * 31));
      if (gen[devilBot.id]?.devilMode === 'stalk') {
        sawStalk = true;
        break;
      }
    }
    expect(sawStalk).toBe(true);
  });

  it('generates deterministic votes where Devil bots never vote fellow Devils', () => {
    let state = createInitialGameState(createDefaultConfig({ evilCount: 2 }), map, 404);
    state = registerPlayer(state, 'h1', 'Tester', map.hubNodeId, false, false);
    for (let i = 1; i <= 5; i++) {
      state = registerPlayer(state, createBotAiId(i), BOT_AI_NAMES[i - 1]!, map.hubNodeId, false, true);
    }
    state = startGame(state, map, { seed: 404, roleOverrides: { h1: 'devil' } });
    state = { ...state, phase: 'DISCUSSION_VOTE' };

    const devilBot = Object.values(state.players).find((p) => p.isBotAi && p.faction === 'EVIL')!;
    const votes1 = generateBotVotes(state, createSeededRng(555));
    const votes2 = generateBotVotes(state, createSeededRng(555));
    expect(votes1).toEqual(votes2);
    expect(votes1['h1']).toBeUndefined();

    for (let s = 1; s <= 50; s++) {
      const votes = generateBotVotes(state, createSeededRng(s * 17));
      expect(votes[devilBot.id]).not.toBe('h1');
      expect(votes[devilBot.id]).not.toBe(devilBot.id);
    }
  });
});
