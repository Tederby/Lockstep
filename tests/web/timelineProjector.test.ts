import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../../src/config/defaults.js';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import {
  createInitialGameState,
  registerPlayer,
  resolveCurrentRoamingStep,
  startGame,
  startRoamingFromBriefing,
  submitStepIntent
} from '../../src/engine/gameState.js';
import {
  projectSessionSnapshot,
  projectStepForPlayer
} from '../../src/web/timelineProjector.js';

function createActiveRoamingGame() {
  const map = loadDefaultMap();
  const cfg = { ...createDefaultConfig(), evilCount: 1, minPlayers: 4 };
  let state = createInitialGameState(cfg, map, 42);
  state = registerPlayer(state, 'civ1', 'Alice', map.hubNodeId);
  state = registerPlayer(state, 'civ2', 'Bob', map.hubNodeId);
  state = registerPlayer(state, 'civ3', 'Cara', map.hubNodeId);
  state = registerPlayer(state, 'dev1', 'Dante', map.hubNodeId);
  state = startGame(state, map, {
    roleOverrides: {
      civ1: 'civilian',
      civ2: 'civilian',
      civ3: 'civilian',
      dev1: 'devil'
    }
  });
  state = startRoamingFromBriefing(state);
  return { map, state };
}

describe('timelineProjector (Strict Anti-Cheat Snapshot & Playback Projection)', () => {
  it('never leaks devilIntel, hidden roles, or hidden rooms to civilian snapshots', () => {
    const { map, state } = createActiveRoamingGame();
    // Place players in separate rooms on step 2
    const mutated = {
      ...state,
      step: 2,
      players: {
        ...state.players,
        civ1: { ...state.players['civ1']!, currentRoom: 'f1_dining_hall' },
        civ2: { ...state.players['civ2']!, currentRoom: 'f1_dining_hall' },
        civ3: { ...state.players['civ3']!, currentRoom: 'b1f_incinerator' },
        dev1: { ...state.players['dev1']!, currentRoom: 'f2_library' }
      }
    };

    const civSnap = projectSessionSnapshot(map, mutated, 'civ1', { guildId: 'g1' });
    expect(civSnap.self.role).toBe('civilian');
    expect(civSnap.self.devilIntel).toBeUndefined();
    expect(civSnap.self.visibleRoommates.map((r) => r.id)).toEqual(['civ2']);

    // Verify public player array has ZERO role/faction/currentRoom keys
    for (const p of civSnap.players) {
      expect('role' in p).toBe(false);
      expect('faction' in p).toBe(false);
      expect('currentRoom' in p).toBe(false);
    }

    // Devil snapshot receives devilIntel legally
    const devSnap = projectSessionSnapshot(map, mutated, 'dev1', { guildId: 'g1' });
    expect(devSnap.self.role).toBe('devil');
    expect(devSnap.self.devilIntel).toBeDefined();
    expect(Array.isArray(devSnap.self.devilIntel?.highRiskTaskRoomIds)).toBe(true);
  });

  it('omits hidden actors on other floors completely and preserves explicit sightings & last-seen trails', () => {
    const { map, state } = createActiveRoamingGame();
    // Step 2:
    // - civ1 starts at f1_lounge -> walks to f1_parlor (via f1_entrance_hall)
    // - civ2 starts at f1_parlor -> walks to f1_lounge (direct head-on pass at f1_entrance_hall, ends in different room -> MUST yield explicit trail!)
    // - civ3 starts at b1f_cell_block -> walks to b1f_incinerator (completely different floor -> MUST be 100% absent!)
    // - dev1 starts at f2_library -> stays at f2_library (different floor -> MUST be 100% absent!)
    let s = {
      ...state,
      step: 2,
      players: {
        ...state.players,
        civ1: { ...state.players['civ1']!, currentRoom: 'f1_lounge' },
        civ2: { ...state.players['civ2']!, currentRoom: 'f1_parlor' },
        civ3: { ...state.players['civ3']!, currentRoom: 'b1f_cell_block' },
        dev1: { ...state.players['dev1']!, currentRoom: 'f2_library' }
      }
    };

    s = submitStepIntent(s, { playerId: 'civ1', destinationRoomId: 'f1_parlor' }, map);
    s = submitStepIntent(s, { playerId: 'civ2', destinationRoomId: 'f1_lounge' }, map);
    s = submitStepIntent(s, { playerId: 'civ3', destinationRoomId: 'b1f_incinerator' }, map);
    s = submitStepIntent(s, { playerId: 'dev1', destinationRoomId: 'STAY' }, map);

    const { state: afterState, stepResult } = resolveCurrentRoamingStep(s, map);
    const projected = projectStepForPlayer(map, afterState, stepResult, 'civ1', { guildId: 'g1' });

    const serialized = JSON.stringify(projected);
    // Hidden actors on other floors MUST NOT leak any ID, name, or room
    expect(serialized).not.toContain('b1f_incinerator');
    expect(serialized).not.toContain('b1f_cell_block');
    expect(serialized).not.toContain('f2_library');

    // civ2 passed civ1 directly on 1F and ended in f1_lounge (not f1_parlor) -> explicit span + last-seen trail!
    const civ2Span = projected.timeline.detectedActors.find((a) => a.actorId === 'civ2');
    expect(civ2Span).toBeDefined();
    expect(civ2Span?.maxTier).toBe('explicit');
    expect(civ2Span?.displayName).toBe('Bob');

    const civ2Trail = projected.finalized.lastSeenTrails.find((t) => t.actorId === 'civ2');
    expect(civ2Trail).toBeDefined();
    expect(civ2Trail?.type).toBe('explicit');
    expect(civ2Trail?.floor).toBe('1F');
  });

  it('strips actorId and displayName from non-explicit door/wall detections', () => {
    const { map, state } = createActiveRoamingGame();
    // Step 2:
    // - civ1 stays in f1_dining_hall (wall-adjacent to f1_courtroom, NOT door-sight to f1_courtroom)
    // - civ2 stays in f1_courtroom -> wall-adjacent audio only!
    // - civ3 & dev1 far away on 2F/B1F
    let s = {
      ...state,
      step: 2,
      players: {
        ...state.players,
        civ1: { ...state.players['civ1']!, currentRoom: 'f1_dining_hall' },
        civ2: { ...state.players['civ2']!, currentRoom: 'f1_courtroom' },
        civ3: { ...state.players['civ3']!, currentRoom: 'b1f_disciplinary' },
        dev1: { ...state.players['dev1']!, currentRoom: 'f2_recreation' }
      }
    };

    s = submitStepIntent(s, { playerId: 'civ1', destinationRoomId: 'STAY' }, map);
    s = submitStepIntent(s, { playerId: 'civ2', destinationRoomId: 'STAY' }, map);
    s = submitStepIntent(s, { playerId: 'civ3', destinationRoomId: 'STAY' }, map);
    s = submitStepIntent(s, { playerId: 'dev1', destinationRoomId: 'STAY' }, map);

    const { state: afterState, stepResult } = resolveCurrentRoamingStep(s, map);
    const projected = projectStepForPlayer(map, afterState, stepResult, 'civ1', { guildId: 'g1' });

    expect(projected.timeline.detectedActors.length).toBeGreaterThan(0);
    for (const span of projected.timeline.detectedActors) {
      expect(span.maxTier).toBe('wall');
      expect(span.actorId).toBeUndefined();
      expect(span.displayName).toBeUndefined();
      expect(span.initials).toBeUndefined();
    }

    for (const trail of projected.finalized.lastSeenTrails) {
      expect(trail.type).toBe('wall');
      expect(trail.actorId).toBeUndefined();
      expect(trail.displayName).toBeUndefined();
    }
  });

  it('includes stepRecommendations only when stepAdvisorEnabled is true', () => {
    const { map, state } = createActiveRoamingGame();

    const enabledSnap = projectSessionSnapshot(
      map,
      { ...state, config: { ...state.config, stepAdvisorEnabled: true } },
      'civ1',
      { guildId: 'g1' }
    );
    expect(enabledSnap.self.stepRecommendations?.length).toBeGreaterThan(0);

    const disabledSnap = projectSessionSnapshot(
      map,
      { ...state, config: { ...state.config, stepAdvisorEnabled: false } },
      'civ1',
      { guildId: 'g1' }
    );
    expect(disabledSnap.self.stepRecommendations).toBeUndefined();
  });

  it('exposes avatarUrl only on explicit sightings and strictly enforces spectatorMapMode', () => {
    const { map, state } = createActiveRoamingGame();
    const avatarUrls = new Map([
      ['civ1', 'https://cdn.discordapp.com/avatars/1/a.png'],
      ['civ2', 'https://cdn.discordapp.com/avatars/2/b.png'],
      ['civ3', 'https://cdn.discordapp.com/avatars/3/c.png']
    ]);

    // Step 2: civ1 stays in f1_dining_hall, civ2 stays in f1_courtroom (wall-only audio!)
    let s = {
      ...state,
      step: 2,
      config: { ...state.config, spectatorMapMode: 'dead_only' as const },
      players: {
        ...state.players,
        civ1: { ...state.players['civ1']!, currentRoom: 'f1_dining_hall' },
        civ2: { ...state.players['civ2']!, currentRoom: 'f1_courtroom' },
        civ3: { ...state.players['civ3']!, alive: false, deathCycle: 1, currentRoom: 'b1f_disciplinary' },
        dev1: { ...state.players['dev1']!, currentRoom: 'f2_recreation' }
      }
    };
    s = submitStepIntent(s, { playerId: 'civ1', destinationRoomId: 'STAY' }, map);
    s = submitStepIntent(s, { playerId: 'civ2', destinationRoomId: 'STAY' }, map);
    s = submitStepIntent(s, { playerId: 'dev1', destinationRoomId: 'STAY' }, map);

    const { state: afterState, stepResult } = resolveCurrentRoamingStep(s, map);

    // Alive civilian sees wall audio only with NO avatarUrl leaked
    const civProjected = projectStepForPlayer(map, afterState, stepResult, 'civ1', {
      guildId: 'g1',
      avatarUrls
    });
    for (const span of civProjected.timeline.detectedActors) {
      expect(span.avatarUrl).toBeUndefined();
    }
    expect(civProjected.finalized.snapshot.canViewOmniscient).toBe(false);
    expect(civProjected.finalized.snapshot.spectatorIntel).toBeUndefined();

    // Dead player in dead_only mode gets full omniscient view with avatarUrls
    const deadSnap = projectSessionSnapshot(map, afterState, 'civ3', {
      guildId: 'g1',
      avatarUrls
    });
    expect(deadSnap.canViewOmniscient).toBe(true);
    expect(deadSnap.spectatorIntel?.actors.length).toBe(4);
    expect(deadSnap.spectatorIntel?.actors.find((a) => a.id === 'civ2')?.avatarUrl).toBe(
      'https://cdn.discordapp.com/avatars/2/b.png'
    );

    // Dead player in 'off' mode gets ZERO spectatorIntel
    const offSnap = projectSessionSnapshot(
      map,
      { ...afterState, config: { ...afterState.config, spectatorMapMode: 'off' } },
      'civ3',
      { guildId: 'g1', avatarUrls }
    );
    expect(offSnap.canViewOmniscient).toBe(false);
    expect(offSnap.spectatorIntel).toBeUndefined();
  });

  it('populates cycleStepSnapshots during DAY_REPORT and DISCUSSION_VOTE', () => {
    const { map, state } = createActiveRoamingGame();
    let s = {
      ...state,
      step: 2,
      players: {
        ...state.players,
        civ1: { ...state.players['civ1']!, currentRoom: 'f1_lounge' },
        civ2: { ...state.players['civ2']!, currentRoom: 'f1_parlor' },
        civ3: { ...state.players['civ3']!, currentRoom: 'b1f_cell_block' },
        dev1: { ...state.players['dev1']!, currentRoom: 'f2_library' }
      }
    };
    s = submitStepIntent(s, { playerId: 'civ1', destinationRoomId: 'f1_parlor' }, map);
    s = submitStepIntent(s, { playerId: 'civ2', destinationRoomId: 'f1_lounge' }, map);
    s = submitStepIntent(s, { playerId: 'civ3', destinationRoomId: 'STAY' }, map);
    s = submitStepIntent(s, { playerId: 'dev1', destinationRoomId: 'STAY' }, map);
    const step2 = resolveCurrentRoamingStep(s, map);

    const meetingState = { ...step2.state, phase: 'DISCUSSION_VOTE' as const };
    const snap = projectSessionSnapshot(map, meetingState, 'civ1', {
      guildId: 'g1',
      cycleStepResults: [step2.stepResult]
    });
    expect(snap.cycleStepSnapshots?.length).toBe(1);
    expect(snap.cycleStepSnapshots?.[0]?.step).toBe(2);
    expect(snap.cycleStepSnapshots?.[0]?.viewerPath.length).toBeGreaterThan(1);
  });
});
