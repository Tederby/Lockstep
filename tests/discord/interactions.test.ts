import { describe, expect, it, vi } from 'vitest';
import {
  ChannelType,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type StringSelectMenuInteraction
} from 'discord.js';
import { CUSTOM_IDS, DashboardManager } from '../../src/discord/dashboardManager.js';
import { GameController } from '../../src/discord/gameController.js';
import {
  handleButtonInteraction,
  handleSelectMenuInteraction
} from '../../src/discord/interactions.js';
import { buildPersonalMapPayload } from '../../src/discord/personalMapPayload.js';
import {
  buildSlashCommands,
  handleLockstepControlCommand
} from '../../src/discord/setupCommand.js';
import { encodeTutorialId } from '../../src/discord/tutorialManager.js';
import type { GuildStore } from '../../src/discord/guildStore.js';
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
      return { ok: true, stepResolved: false };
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

  it('opens Host-gated 5-row Lobby Settings dropdown panel and updates config via deferUpdate()', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    const nonHostBtn = {
      guild,
      customId: CUSTOM_IDS.LOBBY_SETTINGS,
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

    const hostBtn = {
      guild,
      customId: CUSTOM_IDS.LOBBY_SETTINGS,
      user: { id: 'u1' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(hostBtn, controller);
    const panelPayload = (hostBtn.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(panelPayload.components).toHaveLength(5);
    expect(panelPayload.flags).toBe(MessageFlags.Ephemeral);

    const taskSelect = {
      guild,
      customId: CUSTOM_IDS.CFG_SELECT_TASKS,
      user: { id: 'u1' },
      memberPermissions: null,
      values: ['0.6:3'],
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(taskSelect, controller);
    expect(taskSelect.deferUpdate).toHaveBeenCalled();
    const session = controller.getSession('g1')!;
    expect(session.state.config.selectiveTaskRatio).toBe(0.6);
    expect(session.state.config.highRiskTaskCount).toBe(3);
  });

  it('gates DEV_NEXT_PHASE to Host, calls deferUpdate() before advanceDevTestPhase, and serves GIMMICK_GUIDE', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    const guideBtn = {
      guild,
      customId: CUSTOM_IDS.GIMMICK_GUIDE,
      user: { id: 'u2' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(guideBtn, controller);
    expect(guideBtn.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.Ephemeral,
        embeds: expect.any(Array)
      })
    );

    const nonHostNext = {
      guild,
      customId: CUSTOM_IDS.DEV_NEXT_PHASE,
      user: { id: 'u2' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(nonHostNext, controller);
    expect(nonHostNext.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('Host Lobby'),
        flags: MessageFlags.Ephemeral
      })
    );

    const order: string[] = [];
    vi.spyOn(controller, 'advanceDevTestPhase').mockImplementation(async () => {
      order.push('advanceDevTestPhase');
      return { ok: true };
    });
    const hostNext = {
      guild,
      customId: CUSTOM_IDS.DEV_NEXT_PHASE,
      user: { id: 'u1' },
      memberPermissions: null,
      deferUpdate: vi.fn(async () => {
        order.push('deferUpdate');
      }),
      followUp: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(hostNext, controller);
    expect(order).toEqual(['deferUpdate', 'advanceDevTestPhase']);
  });

  it('shows synced destination and stalk missing-target warning inside SPECIAL_ACTION', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);

    const session = controller.getSession('g1')!;
    const devilId = Object.values(session.state.players).find((p) => p.faction === 'EVIL')!.id;
    const goodId = Object.values(session.state.players).find((p) => p.faction === 'GOOD')!.id;
    const goodSpecialBtn = {
      guild,
      customId: CUSTOM_IDS.SPECIAL_ACTION,
      user: { id: goodId },
      memberPermissions: null,
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(goodSpecialBtn, controller);
    expect(goodSpecialBtn.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('hanya untuk Devil'),
        flags: MessageFlags.Ephemeral
      })
    );

    await controller.submitRoamingChoice(guild, devilId, 'f2_library');
    const specialBtn = {
      guild,
      customId: CUSTOM_IDS.SPECIAL_ACTION,
      user: { id: devilId },
      memberPermissions: null,
      reply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(specialBtn, controller);
    const payload = (specialBtn.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    const desc = payload.embeds[0].data.description as string;
    expect(desc).toContain('Arah Langkah Ini:');
    expect(desc).toContain('Perpustakaan');
    expect(desc).toContain('Radar Tugas Tinggi:');
  });

  it('updates themeId and spectatorMapMode via CFG_SELECT_THEME_SPECTATOR and serves omniscient map by mode', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    const themeSpecSelect = {
      guild,
      customId: CUSTOM_IDS.CFG_SELECT_THEME_SPECTATOR,
      user: { id: 'u1' },
      memberPermissions: null,
      values: ['ashen_ward:all'],
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(themeSpecSelect, controller);
    const session = controller.getSession('g1')!;
    expect(session.state.config.themeId).toBe('ashen_ward');
    expect(session.state.config.spectatorMapMode).toBe('all');

    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);
    await controller.resolveCurrentStep(guild);

    const specGetSpy = vi.spyOn(session.renderCache, 'getSpectatorMap');
    const pubGetSpy = vi.spyOn(session.renderCache, 'getPublicMap');

    // Mode 'all': unregistered spectator sees omniscient map
    const specBtn = {
      guild,
      customId: CUSTOM_IDS.VIEW_PERSONAL_MAP,
      user: { id: 'spectator_99' },
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(specBtn, controller);
    expect(specGetSpy).toHaveBeenCalledTimes(1);
    const specPayload = (specBtn.reply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(specPayload.embeds[0].data.title).toContain('Peta Pengamat');

    // Mode 'dead_only': spectator falls back to public map, dead player sees omniscient map
    session.state.config.spectatorMapMode = 'dead_only';
    specGetSpy.mockClear();
    pubGetSpy.mockClear();
    await handleButtonInteraction(specBtn, controller);
    expect(specGetSpy).not.toHaveBeenCalled();
    expect(pubGetSpy).toHaveBeenCalledTimes(1);

    session.state.players['u2']!.alive = false;
    specGetSpy.mockClear();
    const deadBtn = {
      guild,
      customId: CUSTOM_IDS.VIEW_PERSONAL_MAP,
      user: { id: 'u2' },
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(deadBtn, controller);
    expect(specGetSpy).toHaveBeenCalledTimes(1);

    // Mode 'off': dead player sees public map only
    session.state.config.spectatorMapMode = 'off';
    specGetSpy.mockClear();
    pubGetSpy.mockClear();
    await handleButtonInteraction(deadBtn, controller);
    expect(specGetSpy).not.toHaveBeenCalled();
    expect(pubGetSpy).toHaveBeenCalledTimes(1);
  });

  it('gates TOGGLE_VOICE_SFX to Host and flips voiceSfxEnabled via deferUpdate()', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    const session = controller.getSession('g1')!;
    expect(session.state.config.voiceSfxEnabled).toBe(true);

    const nonHostBtn = {
      guild,
      customId: CUSTOM_IDS.TOGGLE_VOICE_SFX,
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
    expect(session.state.config.voiceSfxEnabled).toBe(true);

    const hostBtn = {
      guild,
      customId: CUSTOM_IDS.TOGGLE_VOICE_SFX,
      user: { id: 'u1' },
      memberPermissions: null,
      deferUpdate: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(hostBtn, controller);
    expect(hostBtn.deferUpdate).toHaveBeenCalledTimes(1);
    expect(session.state.config.voiceSfxEnabled).toBe(false);
  });

  it('auto-deletes previous panel ephemeral when opening a new panel and gates DEV_PACING_TOGGLE to Host', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    const firstPanelBtn = {
      guild,
      customId: CUSTOM_IDS.GIMMICK_GUIDE,
      user: { id: 'u2' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    const secondPanelBtn = {
      guild,
      customId: CUSTOM_IDS.CHECK_ROLE,
      user: { id: 'u2' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;

    await handleButtonInteraction(firstPanelBtn, controller);
    await handleButtonInteraction(secondPanelBtn, controller);
    expect(firstPanelBtn.deleteReply).toHaveBeenCalledTimes(1);

    const nonHostPacing = {
      guild,
      customId: CUSTOM_IDS.DEV_PACING_TOGGLE,
      user: { id: 'u2' },
      memberPermissions: null,
      reply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(nonHostPacing, controller);
    expect(nonHostPacing.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('Host Lobby'),
        flags: MessageFlags.Ephemeral
      })
    );

    await controller.configureDevTest(guild, { enabled: true, pacingMode: 'manual' });
    const hostPacing = {
      guild,
      customId: CUSTOM_IDS.DEV_PACING_TOGGLE,
      user: { id: 'u1' },
      memberPermissions: null,
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(hostPacing, controller);
    expect(hostPacing.deferUpdate).toHaveBeenCalledTimes(1);
    expect(controller.getSession('g1')?.devTest.pacingMode).toBe('auto');
  });

  it('shows 3 floor dropdowns (1F/2F/B1F) with gimmick hints (<=100 chars), 1-click STAY button, Buka Peta label, and inline STEP_* controls', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.configureDevTest(guild, { enabled: true, targetTotalPlayers: 4 });
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);
    const session = controller.getSession('g1')!;

    const dm = new DashboardManager({ get: vi.fn(), patch: vi.fn() } as unknown as GuildStore);
    const msg = dm.buildDashboardMessage({
      state: session.state,
      map: controller.map,
      renderCache: session.renderCache,
      voiceChannelId: 'vc1',
      devTest: session.devTest
    });

    // 3 floor dropdowns + 1 button row (5/5 buttons) + 1 Dev Test row = exact 5 ActionRows max
    expect(msg.components).toHaveLength(5);

    const floorMenus = msg.components.slice(0, 3).map(
      (row) =>
        (
          row.toJSON() as {
            components: Array<{ custom_id: string; options: Array<{ value: string; description?: string }> }>;
          }
        ).components[0]!
    );
    expect(floorMenus.map((m) => m.custom_id)).toEqual([
      CUSTOM_IDS.ROAMING_DEST_1F,
      CUSTOM_IDS.ROAMING_DEST_2F,
      CUSTOM_IDS.ROAMING_DEST_B1F
    ]);

    const allOptions = floorMenus.flatMap((m) => m.options);
    expect(allOptions).toHaveLength(24);
    for (const opt of allOptions) {
      expect((opt.description ?? '').length).toBeLessThanOrEqual(100);
    }
    const courtroomOpt = allOptions.find((o) => o.value === 'f1_courtroom');
    expect(courtroomOpt?.description).toContain('Kotak Suara');

    const btnRowJson = msg.components[3]!.toJSON() as {
      components: Array<{ custom_id: string; label?: string }>;
    };
    expect(btnRowJson.components).toHaveLength(5);
    expect(btnRowJson.components.find((b) => b.custom_id === CUSTOM_IDS.ROAMING_STAY_BTN)?.label).toBe('🧍 Diam');
    const mapBtn = btnRowJson.components.find((b) => b.custom_id === CUSTOM_IDS.VIEW_PERSONAL_MAP);
    expect(mapBtn?.label).toBe('🗺️ Buka Peta');

    // 1-click STAY button uses deferReply(ephemeral) on public dashboard
    const goodId = Object.values(session.state.players).find((p) => p.faction === 'GOOD')!.id;
    const stayBtn = {
      guild,
      customId: CUSTOM_IDS.ROAMING_STAY_BTN,
      user: { id: goodId },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(stayBtn, controller);
    expect(stayBtn.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(session.state.stepIntents[goodId]?.destinationRoomId).toBe('STAY');

    // Good picks f1_courtroom via 1F dropdown -> inline STEP_GIMMICK_PLAYER select menu
    const goodSelect = {
      guild,
      customId: CUSTOM_IDS.ROAMING_DEST_1F,
      user: { id: goodId },
      values: ['f1_courtroom'],
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(goodSelect, controller);
    const goodPayload = (goodSelect.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    const goodCompJson = goodPayload.components[0].toJSON() as {
      components: Array<{ custom_id: string }>;
    };
    expect(goodCompJson.components[0]!.custom_id).toBe(CUSTOM_IDS.STEP_GIMMICK_PLAYER);

    // Devil picks f2_library via 2F dropdown -> inline STEP_IGNORE_CORPSE button
    const devilId = Object.values(session.state.players).find((p) => p.faction === 'EVIL')!.id;
    const devilSelect = {
      guild,
      customId: CUSTOM_IDS.ROAMING_DEST_2F,
      user: { id: devilId },
      values: ['f2_library'],
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(devilSelect, controller);
    const devilPayload = (devilSelect.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    const devilBtnJson = devilPayload.components[0].toJSON() as {
      components: Array<{ custom_id: string }>;
    };
    expect(devilBtnJson.components.map((b) => b.custom_id)).toEqual([
      CUSTOM_IDS.STEP_IGNORE_CORPSE
    ]);

    const ignoreBtn = {
      guild,
      customId: CUSTOM_IDS.STEP_IGNORE_CORPSE,
      user: { id: devilId },
      memberPermissions: null,
      update: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(ignoreBtn, controller);
    expect(controller.getOrCreateDraft('g1', devilId)?.ignoreCorpse).toBe(true);
    expect(session.state.stepIntents[devilId]?.ignoreCorpse).toBe(true);
    expect(ignoreBtn.update).toHaveBeenCalledTimes(1);
  });

  it('exposes Lobby Tutorial button and allows /lockstep tutorial + ls:tut_* for non-Host without active session', async () => {
    const { controller, guild } = createSetup();

    // Verify slash command includes `tutorial` subcommand
    const commands = buildSlashCommands() as Array<{
      name: string;
      options?: Array<{ name: string }>;
    }>;
    const lockstepCmd = commands.find((c) => c.name === 'lockstep');
    expect(lockstepCmd?.options?.some((o) => o.name === 'tutorial')).toBe(true);

    // Non-host member invokes `/lockstep tutorial` with NO active session and NO guild binding
    const emptyStore = { get: vi.fn(() => undefined) } as unknown as GuildStore;
    const slashInteraction = {
      guild,
      guildId: guild.id,
      user: { id: 'random_member' },
      memberPermissions: null,
      options: { getSubcommand: () => 'tutorial' },
      reply: vi.fn(async () => undefined)
    } as unknown as ChatInputCommandInteraction;
    await handleLockstepControlCommand(slashInteraction, emptyStore, controller);
    expect(slashInteraction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral })
    );
    const nonce = controller.tutorial.getSession(guild.id, 'random_member')!.nonce;

    // Button & select tutorial interactions also work with NO active GuildSession
    const stubFixtures = {
      goodStep0: Buffer.from('a'),
      goodStep2: Buffer.from('b'),
      goodStep3: Buffer.from('c'),
      evilStep0: Buffer.from('d'),
      evilStep2: Buffer.from('e')
    };
    vi.spyOn(controller.tutorial, 'ensureFixtures').mockResolvedValue(stubFixtures);

    const trackBtn = {
      guild,
      guildId: guild.id,
      customId: encodeTutorialId('track_good', nonce),
      user: { id: 'random_member' },
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(trackBtn, controller);
    expect(trackBtn.deferUpdate).toHaveBeenCalledTimes(1);
    expect(controller.tutorial.getSession(guild.id, 'random_member')?.step).toBe(1);

    const destSelect = {
      guild,
      guildId: guild.id,
      customId: encodeTutorialId('good_s1_dest', nonce),
      user: { id: 'random_member' },
      values: ['f2_library'],
      deferUpdate: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;
    await handleSelectMenuInteraction(destSelect, controller);
    expect(destSelect.deferUpdate).toHaveBeenCalledTimes(1);
    expect(controller.tutorial.getSession(guild.id, 'random_member')?.step).toBe(2);

    // Lobby Dashboard Row 2 mounts `🎓 Tutorial` within Discord's 5-button row limit
    await controller.openOrResetLobby(guild);
    const session = controller.getSession('g1')!;
    const dm = new DashboardManager({ get: vi.fn(), patch: vi.fn() } as unknown as GuildStore);
    const lobbyMsg = dm.buildDashboardMessage({
      state: session.state,
      map: controller.map,
      renderCache: session.renderCache,
      voiceChannelId: 'vc1'
    });
    const row2Json = lobbyMsg.components[1]!.toJSON() as {
      components: Array<{ custom_id: string; label?: string }>;
    };
    expect(row2Json.components.length).toBeLessThanOrEqual(5);
    expect(row2Json.components.some((b) => b.custom_id === CUSTOM_IDS.TUTORIAL_START)).toBe(true);
    expect(row2Json.components.some((b) => b.custom_id === CUSTOM_IDS.TOGGLE_STEP_ADVISOR)).toBe(true);
  });

  it('gates TOGGLE_STEP_ADVISOR to Host and toggles 💡 Saran Langkah inside personalMapPayload', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);

    // Non-host cannot toggle
    const nonHostBtn = {
      guild,
      customId: CUSTOM_IDS.TOGGLE_STEP_ADVISOR,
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
    expect(controller.getSession('g1')?.state.config.stepAdvisorEnabled).toBe(true);

    // Host toggles advisor OFF
    const hostBtn = {
      guild,
      customId: CUSTOM_IDS.TOGGLE_STEP_ADVISOR,
      user: { id: 'u1' },
      memberPermissions: null,
      deferUpdate: vi.fn(async () => undefined)
    } as unknown as ButtonInteraction;
    await handleButtonInteraction(hostBtn, controller);
    expect(hostBtn.deferUpdate).toHaveBeenCalledTimes(1);
    expect(controller.getSession('g1')?.state.config.stepAdvisorEnabled).toBe(false);

    // Start match & inspect Step-0 personal map payload with advisor OFF vs ON
    await controller.startMatch(guild);
    const session = controller.getSession('g1')!;
    const aliveId = Object.values(session.state.players).find((p) => p.alive)!.id;

    const payloadOff = buildPersonalMapPayload(controller.map, session, aliveId);
    expect(payloadOff?.embeds?.[0]?.data.description).not.toContain('Saran Langkah');

    session.state.config.stepAdvisorEnabled = true;
    const payloadOn = buildPersonalMapPayload(controller.map, session, aliveId);
    expect(payloadOn?.embeds?.[0]?.data.description).toContain('Saran Langkah 1');
  });

  it('attaches general-purpose Personal Event Card as Embed #2 alongside Personal Map when a room gimmick/event triggers', async () => {
    const { controller, guild } = createSetup();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);
    const session = controller.getSession('g1')!;

    const goodPlayers = Object.values(session.state.players).filter((p) => p.faction === 'GOOD');
    const gimmickPlayer = goodPlayers[0]!;
    const quietPlayer = goodPlayers[1]!;

    // Clear tasks so quietPlayer has zero events while gimmickPlayer triggers f2_atelier Sensor B1F
    session.state.cycleTasks = {};
    await controller.submitRoamingChoice(guild, gimmickPlayer.id, 'f2_atelier');
    await controller.submitRoamingChoice(guild, quietPlayer.id, 'f1_parlor');
    await controller.resolveCurrentStep(guild);

    const gimmickPayload = buildPersonalMapPayload(controller.map, session, gimmickPlayer.id);
    expect(gimmickPayload?.embeds).toHaveLength(2);
    expect(gimmickPayload?.files).toHaveLength(2);
    expect(gimmickPayload?.files.map((f) => f.name)).toEqual([
      'lockstep-personal.webp',
      'lockstep-event-card.webp'
    ]);

    const quietPayload = buildPersonalMapPayload(controller.map, session, quietPlayer.id);
    expect(quietPayload?.embeds).toHaveLength(1);
    expect(quietPayload?.files).toHaveLength(1);
  });
});
