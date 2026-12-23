import { describe, expect, it } from 'vitest';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import { createSeededRng } from '../../src/engine/rng.js';
import { simulateRoamingStep } from '../../src/engine/simulation.js';
import {
  MAX_EVENT_CARD_BYTES,
  MAX_RECOMMENDED_BUFFER_BYTES,
  RoundRenderCache
} from '../../src/renderer/cache.js';
import {
  renderBriefingCard,
  renderCorpseEventCard,
  renderGameOverCard,
  renderPersonalEventCard,
  renderVoteVerdictCard
} from '../../src/renderer/eventCards.js';
import type { PlayerState, StepIntent } from '../../src/engine/types.js';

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

describe('Diegetic 3-Floor Folio Renderer & Event Cards (v2)', () => {
  it('pre-renders 3-tier folio WebP buffers (< 450 KB) and all 4 Diegetic Event Cards (< 100 KB)', async () => {
    const map = loadDefaultMap();
    const players: Record<string, PlayerState> = {
      g1: makePlayer('g1', 'Alya', 'civilian', 'f1_courtroom'),
      g2: makePlayer('g2', 'Bima', 'civilian', 'f1_courtyard'),
      v1: makePlayer('v1', 'Citra', 'civilian', 'f2_library'),
      d1: makePlayer('d1', 'Eka', 'devil', 'f2_library')
    };
    const intents: Record<string, StepIntent> = {
      g1: { playerId: 'g1', destinationRoomId: 'f1_lounge' },
      g2: { playerId: 'g2', destinationRoomId: 'STAY' },
      v1: { playerId: 'v1', destinationRoomId: 'STAY' },
      d1: { playerId: 'd1', destinationRoomId: 'b1f_cell_block', killTargetId: 'v1' }
    };

    const sim = simulateRoamingStep({
      cycle: 1,
      step: 2,
      map,
      players,
      playerOrder: Object.keys(players),
      intents,
      cycleTasks: {
        g1: {
          playerId: 'g1',
          roomId: 'f1_infirmary',
          risk: 'high',
          taskTitle: 'Audit Arsip',
          taskDescription: 'desc',
          completed: false
        }
      },
      corpses: [],
      cycleKillUsed: false,
      devilStalkBlockedNextStep: false,
      incineratorUsedThisCycle: false,
      devilStepHistory: [],
      lastVoteByVoter: {},
      previousStepTraffic: {},
      previousStepSoloRooms: [],
      activeBlackoutNodeIds: [],
      rng: createSeededRng(404)
    });

    const cache = new RoundRenderCache();
    await cache.preRenderStep(map, sim, players, { format: 'webp' });

    const riff = Buffer.from('RIFF');
    const webp = Buffer.from('WEBP');

    for (const buf of [
      cache.getPublicMap(),
      cache.getSpectatorMap(),
      cache.getPlayerMap('g1'),
      cache.getPlayerMap('d1')
    ]) {
      expect(buf).not.toBeNull();
      expect(buf!.subarray(0, 4).equals(riff)).toBe(true);
      expect(buf!.subarray(8, 12).equals(webp)).toBe(true);
      expect(buf!.byteLength).toBeLessThan(MAX_RECOMMENDED_BUFFER_BYTES);
    }
    expect(cache.getPlayerMap('v1')).toBeNull();
    // d1 executed a kill so cache pre-rendered a personal event card for d1; g1 walked quietly to f1_lounge (no gimmick/task) -> null
    const d1Card = cache.getPlayerCard('d1');
    expect(d1Card).not.toBeNull();
    expect(d1Card!.subarray(0, 4).equals(riff)).toBe(true);
    expect(d1Card!.subarray(8, 12).equals(webp)).toBe(true);
    expect(d1Card!.byteLength).toBeLessThan(MAX_EVENT_CARD_BYTES);
    expect(cache.getPlayerCard('g1')).toBeNull();

    const cards = [
      await renderPersonalEventCard({
        kind: 'gimmick',
        eyebrow: 'LOCKSTEP · Gimmick Ruangan',
        title: 'Arsip Sensor Manor',
        bodyLines: ['Ruangan: Perpustakaan (2F).', 'Lalu-lintas tertinggi langkah lalu di Lobi Utama (1F).'],
        footer: 'Efek ruangan aktif otomatis',
        accent: 'brass'
      }),
      await renderBriefingCard({ cycle: 1, activeTaskCount: 2, highRiskCount: 1 }),
      await renderCorpseEventCard({
        cycle: 1,
        discoveries: [],
        missingNotices: [{ corpseId: 'c1', victimId: 'v1', victimName: 'Citra', lastFloor: '2F' }],
        roomNameLookup: (r) => r
      }),
      await renderVoteVerdictCard({
        cycle: 1,
        resolution: {
          executedPlayerId: null,
          executedDisplayName: null,
          skipped: true,
          reason: 'tie_no_execution',
          tally: { g1: 2, d1: 2 }
        }
      }),
      await renderGameOverCard({
        result: {
          winnerFaction: 'GOOD',
          reason: 'all_evil_eliminated',
          cyclesPlayed: 2,
          players: [],
          taskProgress: { completedTotal: 3 },
          endedAtIso: new Date().toISOString()
        },
        factionName: 'Tahanan',
        headline: 'Kubu Tahanan Menang!',
        subtext: 'Semua Devil diamankan.'
      })
    ];

    for (const card of cards) {
      expect(card.subarray(0, 4).equals(riff)).toBe(true);
      expect(card.subarray(8, 12).equals(webp)).toBe(true);
      expect(card.byteLength).toBeLessThan(MAX_EVENT_CARD_BYTES);
    }

    cache.clear();
    expect(cache.getPublicMap()).toBeNull();
    expect(cache.getSpectatorMap()).toBeNull();
    expect(cache.getCachedPlayerCount()).toBe(0);
  });
});
