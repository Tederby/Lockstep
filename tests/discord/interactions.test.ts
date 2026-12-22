import { describe, expect, it, vi } from 'vitest';
import {
  ChannelType,
  MessageFlags,
  type ButtonInteraction,
  type Guild,
  type StringSelectMenuInteraction
} from 'discord.js';
import { CUSTOM_IDS } from '../../src/discord/dashboardManager.js';
import { GameController } from '../../src/discord/gameController.js';
import {
  handleButtonInteraction,
  handleSelectMenuInteraction
} from '../../src/discord/interactions.js';
import type { GuildStore } from '../../src/discord/guildStore.js';
import type { DashboardManager } from '../../src/discord/dashboardManager.js';
import type { VoiceManager } from '../../src/discord/voiceManager.js';
import type { PrivateThreadManager } from '../../src/discord/threadManager.js';

function createSetup() {
  const binding = {
    guildId: 'g1',
    categoryId: 'cat1',
    voiceChannelId: 'vc1',
    dashboardChannelId: 'dash1'
  };

  const store = {
    get: vi.fn(() => binding),
    set: vi.fn(),
    patch: vi.fn(),
    listAll: vi.fn(() => [binding])
  } as unknown as GuildStore;

  const dashboard = {
    upsertDashboard: vi.fn(async () => null)
  } as unknown as DashboardManager;

  const vcMembers = ['u1', 'u2', 'u3', 'u4'].map((id, idx) => ({
    id,
    displayName: `P${idx + 1}`,
    user: { bot: false, tag: `P${idx + 1}#0001` },
    voice: { channelId: 'vc1', serverMute: false, setMute: vi.fn(async () => undefined) }
  }));

  const voice = {
    listVoiceMembers: vi.fn(async () => vcMembers),
    setMemberMuteSafe: vi.fn(async () => true),
    syncPhaseMutes: vi.fn(async () => []),
    unmuteAllInChannel: vi.fn(async () => undefined)
  } as unknown as VoiceManager;

  const threads = {
    provisionForMatch: vi.fn(async () => ({ evilThread: null, graveyardThread: null })),
    setEvilThreadLocked: vi.fn(async () => undefined),
    addEliminatedPlayer: vi.fn(async () => undefined),
    archiveAndReset: vi.fn(async () => undefined)
  } as unknown as PrivateThreadManager;

  const guild = {
    id: 'g1',
    channels: {
      fetch: vi.fn(async () => ({ id: 'dash1', type: ChannelType.GuildText }))
    }
  } as unknown as Guild;

  const controller = new GameController(store, dashboard, voice, threads);
  return { controller, guild };
}

describe('Discord Ephemeral Interaction Safety (3s Deadline, Stale Panels, RAM Cache)', () => {
  it('calls deferUpdate() BEFORE heavy lockPlayerNightIntent on NIGHT_SUBMIT', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);

    const callOrder: string[] = [];
    vi.spyOn(controller, 'lockPlayerNightIntent').mockImplementation(async () => {
      callOrder.push('lockPlayerNightIntent');
      return true;
    });

    const interaction = {
      guild,
      customId: CUSTOM_IDS.NIGHT_SUBMIT,
      user: { id: 'u1' },
      deferUpdate: vi.fn(async () => {
        callOrder.push('deferUpdate');
      }),
      editReply: vi.fn(async () => {
        callOrder.push('editReply');
      })
    } as unknown as ButtonInteraction;

    await handleButtonInteraction(interaction, controller);
    expect(callOrder).toEqual(['deferUpdate', 'lockPlayerNightIntent', 'editReply']);
  });

  it('calls deferUpdate() BEFORE registerDayVote on VOTE_SELECT', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.resolveNightAndTransitionToDay(guild);
    const session = controller.getSession('g1')!;
    session.state.phase = 'DISCUSSION_VOTE';

    const callOrder: string[] = [];
    vi.spyOn(controller, 'registerDayVote').mockImplementation(async () => {
      callOrder.push('registerDayVote');
      return { ok: true, majorityReached: true };
    });

    const interaction = {
      guild,
      customId: CUSTOM_IDS.VOTE_SELECT,
      user: { id: 'u1' },
      values: ['SKIP'],
      deferUpdate: vi.fn(async () => {
        callOrder.push('deferUpdate');
      }),
      editReply: vi.fn(async () => {
        callOrder.push('editReply');
      })
    } as unknown as StringSelectMenuInteraction;

    await handleSelectMenuInteraction(interaction, controller);
    expect(callOrder).toEqual(['deferUpdate', 'registerDayVote', 'editReply']);
  });

  it('rejects stale Night Action select/toggle clicks during DAY_REPORT and serves pre-rendered RAM buffer on MORNING_MAP', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.resolveNightAndTransitionToDay(guild);

    const session = controller.getSession('g1')!;
    expect(session.state.phase).toBe('DAY_REPORT');

    // Stale NIGHT_STANDBY menu click during Day is rejected cleanly
    const staleSelect = {
      guild,
      customId: CUSTOM_IDS.NIGHT_STANDBY,
      user: { id: 'u1' },
      values: ['f2_atelier'],
      update: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(staleSelect, controller);
    expect(staleSelect.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('sudah selesai'), components: [] })
    );

    // MORNING_MAP reads directly from RoundRenderCache with ephemeral reply
    const getPlayerMapSpy = vi.spyOn(session.renderCache, 'getPlayerMap');
    const mapBtn = {
      guild,
      customId: CUSTOM_IDS.MORNING_MAP,
      user: { id: 'u1' },
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;

    await handleButtonInteraction(mapBtn, controller);
    expect(getPlayerMapSpy).toHaveBeenCalledWith('u1');
    expect(mapBtn.reply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral })
    );
  });
});
