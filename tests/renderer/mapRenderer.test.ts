import { describe, expect, it } from 'vitest';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import { createSeededRng } from '../../src/engine/rng.js';
import { simulateNight } from '../../src/engine/simulation.js';
import { MAX_RECOMMENDED_BUFFER_BYTES, RoundRenderCache } from '../../src/renderer/cache.js';
import type { NightIntent, PlayerState } from '../../src/engine/types.js';

function makePlayer(id: string, name: string, role: PlayerState['role'], room: string): PlayerState {
  return {
    id,
    displayName: name,
    alive: true,
    spectator: false,
    role,
    faction: role === 'killer' ? 'EVIL' : 'GOOD',
    currentRoom: room,
    lastProtectedTargetId: null,
    deathRound: null,
    deathCause: null
  };
}

describe('Diegetic 3-Floor Folio Renderer & RoundRenderCache', () => {
  it('pre-renders public, good, and evil WebP folio buffers under 450 KB each', async () => {
    const map = loadDefaultMap();
    const players: Record<string, PlayerState> = {
      g1: makePlayer('g1', 'Alya', 'civilian', 'f1_entrance_hall'),
      g2: makePlayer('g2', 'Bima', 'analyst', 'f1_shower'),
      v1: makePlayer('v1', 'Citra', 'civilian', 'f2_library'),
      k1: makePlayer('k1', 'Eka', 'killer', 'b1f_cell_block')
    };
    const intents: Record<string, NightIntent> = {
      g1: { playerId: 'g1', standbyRoomId: 'f1_lounge' },
      g2: { playerId: 'g2', standbyRoomId: 'f1_shower' },
      v1: { playerId: 'v1', standbyRoomId: 'f2_library' },
      k1: { playerId: 'k1', standbyRoomId: 'f2_atelier', killTargetId: 'v1' }
    };

    const simulation = simulateNight({
      round: 2,
      map,
      players,
      playerOrder: ['g1', 'g2', 'v1', 'k1'],
      intents,
      taskAssignments: {},
      activeBlackoutNodeIds: [],
      night1NoKill: true,
      tasksCompletedBeforeNight: 1,
      taskGoalTotal: 6,
      rng: createSeededRng(404)
    });

    const cache = new RoundRenderCache();
    await cache.preRenderRound(map, simulation, players, { format: 'webp' });

    const riffHeader = Buffer.from('RIFF');
    const webpTag = Buffer.from('WEBP');
    const pub = cache.getPublicMap();
    const good = cache.getPlayerMap('g1');
    const evil = cache.getPlayerMap('k1');
    const deadVictim = cache.getPlayerMap('v1');

    expect(pub).not.toBeNull();
    expect(good).not.toBeNull();
    expect(evil).not.toBeNull();
    expect(deadVictim).toBeNull();

    for (const buf of [pub!, good!, evil!]) {
      expect(buf.subarray(0, 4).equals(riffHeader)).toBe(true);
      expect(buf.subarray(8, 12).equals(webpTag)).toBe(true);
      expect(buf.byteLength).toBeGreaterThan(15_000);
      expect(buf.byteLength).toBeLessThan(MAX_RECOMMENDED_BUFFER_BYTES);
    }

    cache.clear();
    expect(cache.getPublicMap()).toBeNull();
    expect(cache.getCachedPlayerCount()).toBe(0);
  });
});
