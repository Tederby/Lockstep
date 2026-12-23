import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../../src/config/defaults.js';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import {
  createInitialGameState,
  registerPlayer,
  startGame,
  startRoamingFromBriefing
} from '../../src/engine/gameState.js';
import { getStepRecommendationsForPlayer } from '../../src/engine/stepAdvisor.js';
import type { GameState } from '../../src/engine/types.js';

function createActiveRoamingState(playerCount = 6): GameState {
  const map = loadDefaultMap();
  const cfg = createDefaultConfig({ seed: 2026, evilCount: 1 });
  let state = createInitialGameState(cfg);
  for (let i = 1; i <= playerCount; i++) {
    state = registerPlayer(state, `p${i}`, `Pemain ${i}`, map.hubNodeId);
  }
  state = startGame(state, map, {
    roleOverrides: { p1: 'devil', p2: 'civilian' }
  });
  return startRoamingFromBriefing(state);
}

describe('StepAdvisor (Zero-Leak Multi-Option Tactical Advisor)', () => {
  it('enforces strict zero info-leak: mutating other players intents, hidden tasks, undiscovered corpses, and external rooms does not change recommendations', () => {
    const map = loadDefaultMap();
    const base = createActiveRoamingState(6);

    // Move p2 (Good) to f2_hall and p1 (Devil) to f1_dining_hall so neither shares a room with others
    const stateA: GameState = {
      ...base,
      step: 2,
      players: {
        ...base.players,
        p1: { ...base.players['p1']!, currentRoom: 'f1_dining_hall' },
        p2: { ...base.players['p2']!, currentRoom: 'f2_hall' },
        p3: { ...base.players['p3']!, currentRoom: 'f1_parlor' },
        p4: { ...base.players['p4']!, currentRoom: 'b1f_cell_block' }
      },
      cycleTasks: {
        p2: {
          playerId: 'p2',
          roomId: 'f2_library',
          risk: 'normal',
          taskTitle: 'Kalibrasi Sekring',
          taskDescription: 'Normal task.',
          completed: false
        },
        p3: {
          playerId: 'p3',
          roomId: 'f1_storage',
          risk: 'normal',
          taskTitle: 'Cek Kunci',
          taskDescription: 'Hidden normal task of p3.',
          completed: false
        }
      },
      stepIntents: {},
      corpses: []
    };

    const goodRecsA = getStepRecommendationsForPlayer(stateA, map, 'p2');
    const devilRecsA = getStepRecommendationsForPlayer(stateA, map, 'p1');

    // Mutate other players' live intents, p3's hidden normal task, other rooms, and an undiscovered corpse
    const stateB: GameState = {
      ...stateA,
      players: {
        ...stateA.players,
        p3: { ...stateA.players['p3']!, currentRoom: 'ext_fire_room' },
        p4: { ...stateA.players['p4']!, currentRoom: 'f1_kitchen' }
      },
      cycleTasks: {
        ...stateA.cycleTasks,
        p3: {
          playerId: 'p3',
          roomId: 'ext_water_room',
          risk: 'normal',
          taskTitle: 'Cek Kunci',
          taskDescription: 'Mutated hidden normal task.',
          completed: false
        }
      },
      stepIntents: {
        p3: { playerId: 'p3', destinationRoomId: 'f2_library' },
        p4: { playerId: 'p4', destinationRoomId: 'f1_infirmary' },
        p5: { playerId: 'p5', destinationRoomId: 'f2_atelier' },
        p6: { playerId: 'p6', destinationRoomId: 'f2_recreation' }
      },
      corpses: [
        {
          id: 'hidden_c1',
          victimId: 'p6',
          victimName: 'Pemain 6',
          killerId: 'p1',
          roomId: 'f1_shower',
          floor: '1F',
          killedCycle: 1,
          killedStep: 1,
          discovered: false,
          incineratedTamper: false,
          tkpRevisitActive: false,
          forensicWipedByDevil: false,
          investigatedByIds: []
        }
      ]
    };

    expect(getStepRecommendationsForPlayer(stateB, map, 'p2')).toEqual(goodRecsA);
    expect(getStepRecommendationsForPlayer(stateB, map, 'p1')).toEqual(devilRecsA);
  });

  it('diversifies recommendations naturally across multiple Good players without clumping into one single room', () => {
    const map = loadDefaultMap();
    const base = createActiveRoamingState(8);
    // Clear all tasks so all 7 Good players rely purely on intel & safe/alibi recommendations
    const state: GameState = {
      ...base,
      step: 2,
      cycleTasks: {}
    };

    const goodIds = state.playerOrder.filter((id) => state.players[id]?.faction === 'GOOD');
    const primaryRooms = new Set<string>();

    for (const gid of goodIds) {
      const recs = getStepRecommendationsForPlayer(state, map, gid);
      expect(recs.length).toBeGreaterThanOrEqual(2);
      // Every recommendation for a single player must suggest distinct rooms
      const ownRooms = recs.map((r) => r.roomId).filter((r): r is string => Boolean(r));
      expect(new Set(ownRooms).size).toBe(ownRooms.length);
      if (ownRooms[0]) primaryRooms.add(ownRooms[0]);
    }

    // Across 7 Good players, primary recommendations spread across multiple rooms
    expect(primaryRooms.size).toBeGreaterThanOrEqual(2);
  });

  it('gives context-aware Good recommendations for tasks, TKP revisit, Blackout, Klinik safety, and empty on Pre-Return', () => {
    const map = loadDefaultMap();
    const base = createActiveRoamingState(6);

    // 1. Uncompleted own task -> Objektif points to task room
    const taskState: GameState = {
      ...base,
      cycleTasks: {
        p2: {
          playerId: 'p2',
          roomId: 'f2_library',
          risk: 'high',
          taskTitle: 'Audit Arsip Utama',
          taskDescription: 'High risk',
          completed: false
        }
      }
    };
    const taskRecs = getStepRecommendationsForPlayer(taskState, map, 'p2');
    expect(taskRecs[0]?.category).toBe('objective');
    expect(taskRecs[0]?.roomId).toBe('f2_library');
    expect(taskRecs.some((r) => r.roomId === 'f1_infirmary')).toBe(true);

    // 2. Active discovered TKP revisit when no pending task
    const tkpState: GameState = {
      ...base,
      cycleTasks: {},
      corpses: [
        {
          id: 'c1',
          victimId: 'p6',
          victimName: 'Pemain 6',
          killerId: 'p1',
          roomId: 'f1_kitchen',
          floor: '1F',
          killedCycle: 1,
          killedStep: 2,
          discovered: true,
          incineratedTamper: false,
          tkpRevisitActive: true,
          forensicWipedByDevil: false,
          investigatedByIds: []
        }
      ]
    };
    const tkpRecs = getStepRecommendationsForPlayer(tkpState, map, 'p2');
    expect(tkpRecs[0]?.roomId).toBe('f1_kitchen');
    expect(tkpRecs[0]?.reason).toContain('TKP');

    // 3. Active Blackout when no task or TKP
    const blackoutState: GameState = {
      ...base,
      cycleTasks: {},
      activeBlackoutNodeIds: ['f1_lounge']
    };
    const blackoutRecs = getStepRecommendationsForPlayer(blackoutState, map, 'p2');
    expect(['ext_warehouse', 'ext_sunroom']).toContain(blackoutRecs[0]?.roomId);

    // 4. Pre-Return pause -> Good has no roaming action
    expect(getStepRecommendationsForPlayer(taskState, map, 'p2', { isPreReturnPause: true })).toEqual(
      []
    );
  });

  it('gives context-aware Devil recommendations for Tick-0 solo kill + escape, multi-witness warning, post-kill Insinerator, and Pre-Return', () => {
    const map = loadDefaultMap();
    const base = createActiveRoamingState(6);

    // 1. Solo killable Good in Devil's room -> Tick-0 Kill + safe alibi escape
    const soloKillState: GameState = {
      ...base,
      step: 2,
      players: {
        ...base.players,
        p1: { ...base.players['p1']!, currentRoom: 'f2_library' },
        p2: { ...base.players['p2']!, currentRoom: 'f2_library' },
        p3: { ...base.players['p3']!, currentRoom: 'f1_lounge' },
        p4: { ...base.players['p4']!, currentRoom: 'f1_dining_hall' },
        p5: { ...base.players['p5']!, currentRoom: 'f1_parlor' },
        p6: { ...base.players['p6']!, currentRoom: 'b1f_cell_block' }
      }
    };
    const soloRecs = getStepRecommendationsForPlayer(soloKillState, map, 'p1');
    expect(soloRecs[0]?.badge).toContain('Eksekusi');
    expect(soloRecs[0]?.actionHint).toContain('Bunuh Pemain 2');
    expect(soloRecs[0]?.roomId).not.toBe('f2_library');

    // Pre-Return solo kill
    const preReturnRecs = getStepRecommendationsForPlayer(soloKillState, map, 'p1', {
      isPreReturnPause: true
    });
    expect(preReturnRecs).toHaveLength(1);
    expect(preReturnRecs[0]?.badge).toContain('Pre-Return');
    expect(preReturnRecs[0]?.actionHint).toContain('Bunuh Pemain 2');

    // 2. Multiple Good players in Devil's room -> warns against witness alarm
    const crowdState: GameState = {
      ...soloKillState,
      players: {
        ...soloKillState.players,
        p3: { ...soloKillState.players['p3']!, currentRoom: 'f2_library' }
      }
    };
    const crowdRecs = getStepRecommendationsForPlayer(crowdState, map, 'p1');
    expect(crowdRecs[0]?.badge).toContain('Pindah Buru');
    const preReturnCrowd = getStepRecommendationsForPlayer(crowdState, map, 'p1', {
      isPreReturnPause: true
    });
    expect(preReturnCrowd[0]?.badge).toContain('Tahan Kill');

    // 3. After cycleKillUsed -> prioritizes Insinerator to cool corpse
    const postKillState: GameState = {
      ...soloKillState,
      cycleKillUsed: true,
      incineratorUsedThisCycle: false
    };
    const postKillRecs = getStepRecommendationsForPlayer(postKillState, map, 'p1');
    expect(postKillRecs.some((r) => r.roomId === 'b1f_incinerator')).toBe(true);
  });
});
