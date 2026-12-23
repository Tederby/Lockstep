import { describe, expect, it, vi } from 'vitest';
import {
  ChannelType,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild
} from 'discord.js';
import { CUSTOM_IDS, DashboardManager } from '../../src/discord/dashboardManager.js';
import { GameController } from '../../src/discord/gameController.js';
import { handleButtonInteraction } from '../../src/discord/interactions.js';
import { handleLockstepControlCommand } from '../../src/discord/setupCommand.js';
import type { GuildBinding, GuildStore } from '../../src/discord/guildStore.js';
import type { PrivateThreadManager } from '../../src/discord/threadManager.js';
import type { VoiceManager } from '../../src/discord/voiceManager.js';

function createSetup() {
  const binding: GuildBinding = {
    guildId: 'g1',
    categoryId: 'cat1',
    voiceChannelId: 'vc1',
    dashboardChannelId: 'dash1'
  };
  const store = {
    get: vi.fn(() => binding),
    set: vi.fn(),
    patch: vi.fn((_gid: string, partial: Partial<GuildBinding>) => {
      Object.assign(binding, partial);
      return binding;
    }),
    listAll: vi.fn(() => [binding])
  } as unknown as GuildStore;
  const dashboard = new DashboardManager(store);
  vi.spyOn(dashboard, 'upsertDashboard').mockResolvedValue(null);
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
    getEvilThreadId: vi.fn(() => null),
    setEvilThreadLocked: vi.fn(async () => undefined),
    addEliminatedPlayer: vi.fn(async () => undefined),
    archiveAndReset: vi.fn(async () => undefined)
  } as unknown as PrivateThreadManager;
  const guild = {
    id: 'g1',
    channels: { fetch: vi.fn(async () => ({ id: 'dash1', type: ChannelType.GuildText })) }
  } as unknown as Guild;

  const controller = new GameController(store, dashboard, voice, threads);
  return { controller, store, dashboard, guild, binding };
}

describe('Discord Hybrid Web Companion Integration', () => {
  it('mints an ephemeral personal token link on OPEN_WEB_BOARD and supports runtime /lockstep web-url', async () => {
    const { controller, store, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    // Host updates URL via /lockstep web-url
    const cmd = {
      guild,
      user: { id: 'u1', username: 'P1' },
      memberPermissions: null,
      options: {
        getSubcommand: () => 'web-url',
        getString: () => 'https://demo-lockstep.trycloudflare.com/'
      },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    } as unknown as ChatInputCommandInteraction;

    await handleLockstepControlCommand(cmd, store, controller);
    expect(controller.getWebPublicUrl('g1')).toBe('https://demo-lockstep.trycloudflare.com');

    // Any player clicks 🌐 Buka Papan Web
    const btn = {
      guild,
      customId: CUSTOM_IDS.OPEN_WEB_BOARD,
      user: { id: 'u2' },
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;

    await handleButtonInteraction(btn, controller);
    expect(btn.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('https://demo-lockstep.trycloudflare.com/?t='),
        flags: MessageFlags.Ephemeral
      })
    );

    const replyArg = (btn.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { content: string };
    const tokenMatch = replyArg.content.match(/\?t=([A-Za-z0-9_-]+)/);
    expect(tokenMatch?.[1]).toBeTruthy();
    const record = controller.tokenStore.validate(tokenMatch![1]!);
    expect(record?.guildId).toBe('g1');
    expect(record?.userId).toBe('u2');
  });

  it('keeps Dashboard within Discord 5-row and 5-button limits even with Dev Test enabled during ROAMING_STEP', async () => {
    const { controller, dashboard, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.configureDevTest(guild, { enabled: true, targetTotalPlayers: 4 });
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);

    const session = controller.getSession('g1')!;
    const msg = dashboard.buildDashboardMessage({
      state: session.state,
      map: controller.map,
      renderCache: session.renderCache,
      voiceChannelId: 'vc1',
      devTest: session.devTest
    });

    expect(msg.components.length).toBeLessThanOrEqual(5);
    for (const row of msg.components) {
      expect(row.components.length).toBeLessThanOrEqual(5);
    }
    const allCustomIds = msg.components.flatMap((row) =>
      row.components.map((c) => ('custom_id' in c.data ? c.data.custom_id : undefined))
    );
    expect(allCustomIds).toContain(CUSTOM_IDS.OPEN_WEB_BOARD);
  });
});
