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
  const dashboard = { upsertDashboard: vi.fn(async () => null) } as unknown as DashboardManager;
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
    getEvilThreadId: vi.fn(() => 'thread_devil_1'),
    setEvilThreadLocked: vi.fn(async () => undefined),
    addEliminatedPlayer: vi.fn(async () => undefined),
    archiveAndReset: vi.fn(async () => undefined)
  } as unknown as PrivateThreadManager;
  const guild = {
    id: 'g1',
    channels: { fetch: vi.fn(async () => ({ id: 'dash1', type: ChannelType.GuildText })) }
  } as unknown as Guild;

  const controller = new GameController(store, dashboard, voice, threads);
  return { controller, guild };
}

describe('Discord v2 Interactions (Public Dropdown Safety, Host Gating, 3s Deadline)', () => {
  it('blocks non-host START_GAME clicks', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    const nonHostBtn = {
      guild,
      customId: CUSTOM_IDS.START_GAME,
      user: { id: 'u2' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;

    await handleButtonInteraction(nonHostBtn, controller);
    expect(nonHostBtn.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('Host Lobby'),
        flags: MessageFlags.Ephemeral
      })
    );
  });

  it('calls deferReply(ephemeral) on public ROAMING_DEST_SELECT before submitRoamingChoice', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);

    const order: string[] = [];
    vi.spyOn(controller, 'submitRoamingChoice').mockImplementation(async () => {
      order.push('submitRoamingChoice');
      return true;
    });

    const select = {
      guild,
      customId: CUSTOM_IDS.ROAMING_DEST_SELECT,
      user: { id: 'u1' },
      values: ['f2_atelier'],
      deferReply: vi.fn(async () => {
        order.push('deferReply');
      }),
      editReply: vi.fn(async () => {
        order.push('editReply');
      })
    } as unknown as StringSelectMenuInteraction;

    await handleSelectMenuInteraction(select, controller);
    expect(order).toEqual(['deferReply', 'submitRoamingChoice', 'editReply']);
  });

  it('calls deferUpdate() before toggleBriefingReady and registerDayVote', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);

    const bOrder: string[] = [];
    vi.spyOn(controller, 'toggleBriefingReady').mockImplementation(async () => {
      bOrder.push('toggleBriefingReady');
    });
    const readyBtn = {
      guild,
      customId: CUSTOM_IDS.BRIEFING_READY,
      user: { id: 'u1' },
      deferUpdate: vi.fn(async () => {
        bOrder.push('deferUpdate');
      })
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(readyBtn, controller);
    expect(bOrder).toEqual(['deferUpdate', 'toggleBriefingReady']);

    const session = controller.getSession('g1')!;
    session.state.phase = 'DISCUSSION_VOTE';
    const vOrder: string[] = [];
    vi.spyOn(controller, 'registerDayVote').mockImplementation(async () => {
      vOrder.push('registerDayVote');
      return { ok: true, majorityReached: true };
    });
    const voteSelect = {
      guild,
      customId: CUSTOM_IDS.VOTE_SELECT,
      user: { id: 'u1' },
      values: ['SKIP'],
      deferUpdate: vi.fn(async () => {
        vOrder.push('deferUpdate');
      }),
      editReply: vi.fn(async () => {
        vOrder.push('editReply');
      })
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(voteSelect, controller);
    expect(vOrder).toEqual(['deferUpdate', 'registerDayVote', 'editReply']);
  });

  it('reads pre-rendered RAM cache on VIEW_PERSONAL_MAP without on-demand rendering', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);
    await controller.resolveCurrentStep(guild);

    const session = controller.getSession('g1')!;
    const getSpy = vi.spyOn(session.renderCache, 'getPlayerMap');
    const mapBtn = {
      guild,
      customId: CUSTOM_IDS.VIEW_PERSONAL_MAP,
      user: { id: 'u1' },
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;

    await handleButtonInteraction(mapBtn, controller);
    expect(getSpy).toHaveBeenCalledWith('u1');
    expect(mapBtn.reply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral })
    );
  });
});
