import { describe, expect, it, vi } from 'vitest';
import { ChannelType, type Guild, type GuildMember } from 'discord.js';
import { VoiceManager } from '../../src/discord/voiceManager.js';
import type { GameState } from '../../src/engine/types.js';
import { createDefaultConfig } from '../../src/config/defaults.js';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import { createInitialGameState } from '../../src/engine/gameState.js';

function createMockMember(
  id: string,
  displayName: string,
  serverMute: boolean,
  opts: { bot?: boolean; failMute?: boolean } = {}
): { member: GuildMember; setMute: ReturnType<typeof vi.fn> } {
  const setMute = vi.fn(async (muted: boolean) => {
    if (opts.failMute) {
      throw new Error('DiscordAPIError[50013]: Missing Permissions');
    }
    voice.serverMute = muted;
  });

  const voice = {
    channelId: 'vc_1',
    serverMute,
    setMute
  };

  const member = {
    id,
    displayName,
    user: { tag: `${displayName}#0001`, bot: Boolean(opts.bot) },
    voice
  } as unknown as GuildMember;

  return { member, setMute };
}

function createMockGuild(members: GuildMember[]): Guild {
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const vc = {
    id: 'vc_1',
    type: ChannelType.GuildVoice,
    members: memberMap
  };
  return {
    id: 'guild_1',
    channels: {
      fetch: vi.fn(async () => vc)
    }
  } as unknown as Guild;
}

describe('VoiceManager Mute Matrix & Error Resilience', () => {
  const map = loadDefaultMap();

  it('mutes everyone at Night, unmutes only alive active players at Day, and reports failed mutes without aborting others', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const alive = createMockMember('p1', 'Alice', false);
    const dead = createMockMember('p2', 'Bob', false);
    const spec = createMockMember('p3', 'Penonton', false);
    const blocked = createMockMember('p4', 'OwnerFail', false, { failMute: true });
    const bot = createMockMember('bot1', 'LockstepBot', false, { bot: true });

    const guild = createMockGuild([
      alive.member,
      dead.member,
      spec.member,
      blocked.member,
      bot.member
    ]);
    const vm = new VoiceManager();

    const baseState: GameState = {
      ...createInitialGameState(createDefaultConfig(), map, 1),
      phase: 'NIGHT_ACTION',
      round: 2,
      players: {
        p1: {
          id: 'p1',
          displayName: 'Alice',
          alive: true,
          spectator: false,
          role: 'civilian',
          faction: 'GOOD',
          currentRoom: 'b1f_cell_block',
          lastProtectedTargetId: null,
          deathRound: null,
          deathCause: null
        },
        p2: {
          id: 'p2',
          displayName: 'Bob',
          alive: false,
          spectator: false,
          role: 'civilian',
          faction: 'GOOD',
          currentRoom: 'f1_infirmary',
          lastProtectedTargetId: null,
          deathRound: 1,
          deathCause: 'night_kill'
        },
        p3: {
          id: 'p3',
          displayName: 'Penonton',
          alive: false,
          spectator: true,
          role: null,
          faction: null,
          currentRoom: 'f1_entrance_hall',
          lastProtectedTargetId: null,
          deathRound: null,
          deathCause: null
        },
        p4: {
          id: 'p4',
          displayName: 'OwnerFail',
          alive: true,
          spectator: false,
          role: 'killer',
          faction: 'EVIL',
          currentRoom: 'f2_atelier',
          lastProtectedTargetId: null,
          deathRound: null,
          deathCause: null
        }
      },
      playerOrder: ['p1', 'p2', 'p3', 'p4']
    };

    // NIGHT_ACTION: everyone muted except bot ignored; OwnerFail throws but does not block others
    const nightFailures = await vm.syncPhaseMutes(guild, 'vc_1', baseState);
    expect(nightFailures).toEqual(['OwnerFail']);
    expect(alive.setMute).toHaveBeenCalledWith(true, expect.stringContaining('Night 2'));
    expect(dead.setMute).toHaveBeenCalledWith(true, expect.stringContaining('Night 2'));
    expect(spec.setMute).toHaveBeenCalledWith(true, expect.stringContaining('Night 2'));
    expect(bot.setMute).not.toHaveBeenCalled();

    // DAY_REPORT: alive unmuted; dead & spec remain muted (no redundant API call since already muted)
    alive.setMute.mockClear();
    dead.setMute.mockClear();
    spec.setMute.mockClear();

    const dayState: GameState = { ...baseState, phase: 'DAY_REPORT' };
    await vm.syncPhaseMutes(guild, 'vc_1', dayState);
    expect(alive.setMute).toHaveBeenCalledWith(false, expect.stringContaining('Day 2 alive'));
    expect(dead.setMute).not.toHaveBeenCalled(); // already serverMute=true
    expect(spec.setMute).not.toHaveBeenCalled(); // already serverMute=true

    // GAME_OVER: everyone unmuted
    const endState: GameState = { ...baseState, phase: 'GAME_OVER' };
    await vm.syncPhaseMutes(guild, 'vc_1', endState);
    expect(dead.setMute).toHaveBeenCalledWith(false, expect.stringContaining('GAME_OVER'));
    expect(spec.setMute).toHaveBeenCalledWith(false, expect.stringContaining('GAME_OVER'));

    warnSpy.mockRestore();
  });
});
