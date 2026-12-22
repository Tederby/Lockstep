import { describe, expect, it, vi } from 'vitest';
import { ChannelType, type Client, type Guild, type GuildMember } from 'discord.js';
import { VoiceManager } from '../../src/discord/voiceManager.js';
import { sweepStartupVoiceUnmute } from '../../src/discord/bot.js';
import type { GuildStore } from '../../src/discord/guildStore.js';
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
  const voice = { channelId: 'vc_1', serverMute, setMute };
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
  const vc = { id: 'vc_1', type: ChannelType.GuildVoice, members: memberMap };
  return {
    id: 'guild_1',
    channels: { fetch: vi.fn(async () => vc) }
  } as unknown as Guild;
}

describe('VoiceManager v2 Mute Matrix & Startup Recovery', () => {
  const map = loadDefaultMap();

  it('mutes everyone during ROAMING_STEP, unmutes only alive active players during meetings, and reports failed mutes', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const alive = createMockMember('p1', 'Alice', false);
    const dead = createMockMember('p2', 'Bob', false);
    const spec = createMockMember('p3', 'Penonton', false);
    const blocked = createMockMember('p4', 'OwnerFail', false, { failMute: true });
    const bot = createMockMember('bot1', 'LockstepBot', false, { bot: true });

    const guild = createMockGuild([alive.member, dead.member, spec.member, blocked.member, bot.member]);
    const vm = new VoiceManager();

    const state: GameState = {
      ...createInitialGameState(createDefaultConfig(), map, 1),
      phase: 'ROAMING_STEP',
      cycle: 1,
      step: 1,
      players: {
        p1: {
          id: 'p1', displayName: 'Alice', alive: true, spectator: false,
          role: 'civilian', faction: 'GOOD', currentRoom: 'f1_courtroom',
          deathCycle: null, deathStep: null, deathCause: null
        },
        p2: {
          id: 'p2', displayName: 'Bob', alive: false, spectator: false,
          role: 'civilian', faction: 'GOOD', currentRoom: 'f1_infirmary',
          deathCycle: 1, deathStep: 1, deathCause: 'devil_kill'
        },
        p3: {
          id: 'p3', displayName: 'Penonton', alive: false, spectator: true,
          role: null, faction: null, currentRoom: 'f1_courtroom',
          deathCycle: null, deathStep: null, deathCause: null
        },
        p4: {
          id: 'p4', displayName: 'OwnerFail', alive: true, spectator: false,
          role: 'devil', faction: 'EVIL', currentRoom: 'f2_atelier',
          deathCycle: null, deathStep: null, deathCause: null
        }
      },
      playerOrder: ['p1', 'p2', 'p3', 'p4']
    };

    const failures = await vm.syncPhaseMutes(guild, 'vc_1', state);
    expect(failures).toEqual(['OwnerFail']);
    expect(alive.setMute).toHaveBeenCalledWith(true, expect.stringContaining('roaming silence'));
    expect(bot.setMute).not.toHaveBeenCalled();

    alive.setMute.mockClear();
    dead.setMute.mockClear();
    await vm.syncPhaseMutes(guild, 'vc_1', { ...state, phase: 'VOTE_RESULT' });
    expect(alive.setMute).toHaveBeenCalledWith(false, expect.stringContaining('meeting discussion'));
    expect(dead.setMute).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('unmutes all stored guild VCs on bot startup recovery sweep', async () => {
    const muted = createMockMember('p1', 'StuckMuted', true);
    const guild = createMockGuild([muted.member]);
    const vm = new VoiceManager();
    const store = {
      listAll: vi.fn(() => [{ guildId: 'guild_1', voiceChannelId: 'vc_1' }])
    } as unknown as GuildStore;
    const client = {
      guilds: { fetch: vi.fn(async () => guild) }
    } as unknown as Client;

    await sweepStartupVoiceUnmute(client, store, vm);
    expect(muted.setMute).toHaveBeenCalledWith(false, expect.stringContaining('cleanup'));
  });
});
