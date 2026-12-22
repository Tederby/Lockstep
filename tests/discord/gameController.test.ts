import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelType, type Guild, type StringSelectMenuInteraction, type VoiceState } from 'discord.js';
import { GameController } from '../../src/discord/gameController.js';
import type { GuildStore } from '../../src/discord/guildStore.js';
import type { DashboardManager } from '../../src/discord/dashboardManager.js';
import type { VoiceManager } from '../../src/discord/voiceManager.js';
import { PrivateThreadManager } from '../../src/discord/threadManager.js';
import type { SfxCue, VoiceSoundManager } from '../../src/discord/soundManager.js';
import { RoundRenderCache } from '../../src/renderer/cache.js';
import type { GameResult } from '../../src/engine/types.js';

function createHarness(playerCount = 4) {
  const binding = {
    guildId: 'g1',
    categoryId: 'cat1',
    voiceChannelId: 'vc1',
    dashboardChannelId: 'dash1'
  };

  const store = {
    get: vi.fn((id: string) => (id === 'g1' ? binding : undefined)),
    set: vi.fn(),
    patch: vi.fn(),
    listAll: vi.fn(() => [binding])
  } as unknown as GuildStore;

  let dashboardDelayMs = 0;
  const dashboard = {
    upsertDashboard: vi.fn(async () => {
      if (dashboardDelayMs > 0) await new Promise((r) => setTimeout(r, dashboardDelayMs));
      return null;
    })
  } as unknown as DashboardManager;

  const vcMembers = Array.from({ length: playerCount }, (_, idx) => ({
    id: `u${idx + 1}`,
    displayName: `Player${idx + 1}`,
    user: { bot: false, tag: `Player${idx + 1}#0001` },
    voice: { channelId: 'vc1', serverMute: false, setMute: vi.fn(async () => undefined) }
  }));

  const eventsOrder: string[] = [];
  const voice = {
    listVoiceMembers: vi.fn(async () => vcMembers),
    setMemberMuteSafe: vi.fn(async () => true),
    syncPhaseMutes: vi.fn(async (_g: Guild, _vcId: string, state: { phase: string }) => {
      eventsOrder.push(`syncMutes:${state.phase}`);
      return [];
    }),
    unmuteAllInChannel: vi.fn(async () => {
      eventsOrder.push('unmuteAll');
    })
  } as unknown as VoiceManager;

  const threads = {
    provisionForMatch: vi.fn(async () => ({ evilThread: null, graveyardThread: null })),
    getEvilThreadId: vi.fn(() => null),
    setEvilThreadLocked: vi.fn(async (_gid: string, locked: boolean) => {
      eventsOrder.push(`evilLocked:${locked}`);
    }),
    addEliminatedPlayer: vi.fn(async () => undefined),
    archiveAndReset: vi.fn(async () => undefined)
  } as unknown as PrivateThreadManager;

  const guild = {
    id: 'g1',
    channels: {
      fetch: vi.fn(async () => ({ id: 'dash1', type: ChannelType.GuildText }))
    }
  } as unknown as Guild;

  const sfxCalls: string[] = [];
  const sound = {
    joinChannel: vi.fn(async () => {
      sfxCalls.push('join');
      return true;
    }),
    playCue: vi.fn((_gid: string, cue: SfxCue) => {
      sfxCalls.push(`cue:${cue}`);
    }),
    scheduleLeave: vi.fn(() => {
      sfxCalls.push('scheduleLeave');
    }),
    leaveChannel: vi.fn(() => {
      sfxCalls.push('leave');
    }),
    leaveAll: vi.fn(() => {
      sfxCalls.push('leaveAll');
    })
  } as unknown as VoiceSoundManager;

  const controller = new GameController(store, dashboard, voice, threads, sound);

  return {
    controller,
    guild,
    dashboard,
    voice,
    threads,
    sound,
    sfxCalls,
    eventsOrder,
    setDashboardDelay: (ms: number) => {
      dashboardDelayMs = ms;
    }
  };
}

describe('GameController v2 Lifecycle, Host Auth, DC Tracking & Concurrency', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('runs BRIEFING_MEETING -> ROAMING_STEP -> ROAMING_PAUSE -> DAY_REPORT -> DISCUSSION_VOTE -> VOTE_RESULT -> next cycle', async () => {
    vi.useFakeTimers();
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    const { controller, guild, eventsOrder } = createHarness(4);

    await controller.openOrResetLobby(guild);
    const session = controller.getSession('g1')!;
    expect(session.state.hostId).toBe('u1');
    expect(controller.canManageSession('g1', 'u1', null)).toBe(true);
    expect(controller.canManageSession('g1', 'u2', null)).toBe(false);

    const startRes = await controller.startMatch(guild);
    expect(startRes.ok).toBe(true);
    expect(session.state.phase).toBe('BRIEFING_MEETING');

    // All 4 click ready -> enters ROAMING_STEP 1
    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      await controller.toggleBriefingReady(guild, id);
    }
    expect(session.state.phase).toBe('ROAMING_STEP');
    expect(session.state.step).toBe(1);

    // Track in-game VC disconnect & rejoin
    const memberU2 = {
      id: 'u2',
      displayName: 'Player2',
      user: { bot: false, tag: 'P2#0001' },
      voice: { channelId: null, serverMute: false }
    };
    await controller.handleVoiceStateUpdate(
      { channelId: 'vc1', guild, member: memberU2 } as unknown as VoiceState,
      { channelId: null, guild, member: memberU2 } as unknown as VoiceState
    );
    expect(session.disconnectedPlayerIds.has('u2')).toBe(true);

    // Spy on pre-rendering to verify ordering (pre-render BEFORE Day unmute) and avoid native threadpool race under fake timers
    vi.spyOn(session.renderCache, 'preRenderStep').mockImplementation(async () => {
      eventsOrder.push('preRenderStep');
      (session.renderCache as unknown as { publicBuffer: Buffer }).publicBuffer = Buffer.from('webp');
    });
    vi.spyOn(session.renderCache, 'preRenderCorpseCard').mockImplementation(async () => {
      eventsOrder.push('preRenderCorpseCard');
    });
    vi.spyOn(session.renderCache, 'preRenderVoteVerdictCard').mockImplementation(async () => {
      eventsOrder.push('preRenderVoteVerdictCard');
    });

    // Submit all 4 choices -> ROAMING_PAUSE
    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      await controller.submitRoamingChoice(guild, id, 'f1_lounge');
    }
    expect(session.state.phase).toBe('ROAMING_PAUSE');

    // Force final step so advancing enters DAY_REPORT
    session.state.step = session.state.config.roamingStepsPerCycle;
    await vi.advanceTimersByTimeAsync(session.state.config.roamingStepPauseSeconds * 1000);
    expect(session.state.phase).toBe('DAY_REPORT');
    expect(eventsOrder.indexOf('preRenderCorpseCard')).toBeGreaterThan(-1);
    expect(eventsOrder.indexOf('syncMutes:DAY_REPORT')).toBeGreaterThan(
      eventsOrder.indexOf('preRenderCorpseCard')
    );

    // Advance DAY_REPORT -> DISCUSSION_VOTE
    await vi.advanceTimersByTimeAsync(session.state.config.dayReportDurationSeconds * 1000);
    expect(session.state.phase).toBe('DISCUSSION_VOTE');

    // Majority SKIP -> enters VOTE_RESULT pause -> advances to Cycle 2 ROAMING_STEP
    await controller.registerDayVote(guild, 'u1', 'SKIP');
    await controller.registerDayVote(guild, 'u2', 'SKIP');
    await controller.registerDayVote(guild, 'u3', 'SKIP');
    expect(session.state.phase).toBe('VOTE_RESULT');

    await vi.advanceTimersByTimeAsync(session.state.config.voteResultDurationSeconds * 1000);
    expect(session.state.phase).toBe('ROAMING_STEP');
    expect(session.state.cycle).toBe(2);
    expect(session.state.step).toBe(1);
  });

  it('coalesces concurrent dashboard refreshes and emits GameResult on elimination victory', async () => {
    const { controller, guild, dashboard, setDashboardDelay } = createHarness(4);
    let finalResult: GameResult | null = null;
    controller.onGameOver((_gid, res) => {
      finalResult = res;
    });

    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    const session = controller.getSession('g1')!;

    (dashboard.upsertDashboard as ReturnType<typeof vi.fn>).mockClear();
    setDashboardDelay(15);
    await Promise.all([
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild)
    ]);
    expect(dashboard.upsertDashboard).toHaveBeenCalledTimes(2);

    // Jump cleanly to voting and vote out Devil
    session.state.phase = 'DISCUSSION_VOTE';
    const devilId = Object.values(session.state.players).find((p) => p.faction === 'EVIL')!.id;
    const goods = Object.values(session.state.players)
      .filter((p) => p.faction === 'GOOD')
      .map((p) => p.id);

    await controller.registerDayVote(guild, goods[0]!, devilId);
    await controller.registerDayVote(guild, goods[1]!, devilId);
    await controller.registerDayVote(guild, goods[2]!, devilId);

    expect(session.state.phase).toBe('GAME_OVER');
    expect(finalResult).not.toBeNull();
    expect((finalResult as unknown as GameResult).winnerFaction).toBe('GOOD');
  });

  it('runs Dev Test mode manually with 1 human + 5 Bot AI, zero timers, and Ruang Gelap human-only member add', async () => {
    vi.useFakeTimers();
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    const { controller, guild, threads } = createHarness(1);
    await controller.openOrResetLobby(guild);
    await controller.configureDevTest(
      guild,
      { enabled: true, targetTotalPlayers: 6, humanRoleOverride: 'devil' },
      { id: 'u1', displayName: 'Player1' }
    );
    await controller.updateLobbySettings(guild, { evilCount: 2 });

    const session = controller.getSession('g1')!;
    expect(Object.keys(session.state.players)).toHaveLength(6);
    expect(Object.values(session.state.players).filter((p) => p.isBotAi)).toHaveLength(5);
    expect(session.state.hostId).toBe('u1');

    const startRes = await controller.startMatch(guild);
    expect(startRes.ok).toBe(true);
    expect(session.state.phase).toBe('BRIEFING_MEETING');
    expect(session.state.players['u1']?.role).toBe('devil');
    expect(session.phaseTimer).toBeNull();
    expect(threads.provisionForMatch).toHaveBeenCalledWith(
      expect.anything(),
      ['u1'],
      expect.anything(),
      2
    );

    vi.spyOn(session.renderCache, 'preRenderStep').mockImplementation(async () => {
      (session.renderCache as unknown as { publicBuffer: Buffer }).publicBuffer = Buffer.from('webp');
    });
    vi.spyOn(session.renderCache, 'preRenderCorpseCard').mockImplementation(async () => undefined);
    vi.spyOn(session.renderCache, 'preRenderVoteVerdictCard').mockImplementation(async () => undefined);

    // BRIEFING -> ROAMING_STEP (manual only)
    const r1 = await controller.advanceDevTestPhase(guild);
    expect(r1.ok).toBe(true);
    expect(session.state.phase).toBe('ROAMING_STEP');
    expect(session.phaseTimer).toBeNull();

    // ROAMING_STEP -> ROAMING_PAUSE (auto-generates bot intents)
    await controller.advanceDevTestPhase(guild);
    expect(session.state.phase).toBe('ROAMING_PAUSE');
    expect(session.phaseTimer).toBeNull();

    // Force final step so ROAMING_PAUSE -> DAY_REPORT
    session.state.step = session.state.config.roamingStepsPerCycle;
    await controller.advanceDevTestPhase(guild);
    expect(session.state.phase).toBe('DAY_REPORT');
    expect(session.phaseTimer).toBeNull();

    // DAY_REPORT -> DISCUSSION_VOTE -> VOTE_RESULT -> Cycle 2 ROAMING_STEP
    await controller.advanceDevTestPhase(guild);
    expect(session.state.phase).toBe('DISCUSSION_VOTE');
    await controller.advanceDevTestPhase(guild);
    if ((session.state.phase as string) !== 'GAME_OVER') {
      expect(session.state.phase).toBe('VOTE_RESULT');
      await controller.advanceDevTestPhase(guild);
      expect(session.state.phase).toBe('ROAMING_STEP');
      expect(session.state.cycle).toBe(2);
    }
  });

  it('plays phase SFX cues in sequence and skips voice join/play when voiceSfxEnabled is false', async () => {
    vi.useFakeTimers();
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    const { controller, guild, sfxCalls, sound } = createHarness(4);

    // Disabled mode -> zero join/play calls
    await controller.openOrResetLobby(guild);
    await controller.updateLobbySettings(guild, { voiceSfxEnabled: false });
    await controller.startMatch(guild);
    await Promise.resolve();
    expect(sound.joinChannel).not.toHaveBeenCalled();
    expect(sound.playCue).not.toHaveBeenCalled();

    // Enabled mode -> plays cues across lifecycle and schedules leave on GAME_OVER
    sfxCalls.length = 0;
    await controller.openOrResetLobby(guild);
    await controller.updateLobbySettings(guild, { voiceSfxEnabled: true });
    await controller.startMatch(guild);
    await Promise.resolve();
    await controller.enterRoamingFromBriefingPhase(guild);

    const session = controller.getSession('g1')!;
    vi.spyOn(session.renderCache, 'preRenderStep').mockImplementation(async () => {
      (session.renderCache as unknown as { publicBuffer: Buffer }).publicBuffer = Buffer.from('webp');
    });
    vi.spyOn(session.renderCache, 'preRenderCorpseCard').mockImplementation(async () => undefined);
    vi.spyOn(session.renderCache, 'preRenderVoteVerdictCard').mockImplementation(async () => undefined);

    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      await controller.submitRoamingChoice(guild, id, 'f1_lounge');
    }
    // Step 1 -> Step 2
    await vi.advanceTimersByTimeAsync(session.state.config.roamingStepPauseSeconds * 1000);
    // Force final step -> DAY_REPORT
    session.state.step = session.state.config.roamingStepsPerCycle;
    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      await controller.submitRoamingChoice(guild, id, 'f1_lounge');
    }
    await vi.advanceTimersByTimeAsync(session.state.config.returnPrepPauseSeconds * 1000);
    await vi.advanceTimersByTimeAsync(session.state.config.dayReportDurationSeconds * 1000);

    // Non-eliminating majority SKIP -> vote_verdict
    await controller.registerDayVote(guild, 'u1', 'SKIP');
    await controller.registerDayVote(guild, 'u2', 'SKIP');
    await controller.registerDayVote(guild, 'u3', 'SKIP');

    expect(sfxCalls).toEqual(
      expect.arrayContaining([
        'join',
        'cue:briefing',
        'cue:roaming_start',
        'cue:footstep',
        'cue:roaming_step',
        'cue:vote_open',
        'cue:vote_verdict'
      ])
    );

    // Trigger GAME_OVER -> gameover cue + scheduleLeave
    session.state.phase = 'DISCUSSION_VOTE';
    const devilId = Object.values(session.state.players).find((p) => p.faction === 'EVIL')!.id;
    const goods = Object.values(session.state.players)
      .filter((p) => p.faction === 'GOOD')
      .map((p) => p.id);
    await controller.registerDayVote(guild, goods[0]!, devilId);
    await controller.registerDayVote(guild, goods[1]!, devilId);
    await controller.registerDayVote(guild, goods[2]!, devilId);

    expect(sfxCalls).toContain('cue:gameover_good');
    expect(sfxCalls).toContain('scheduleLeave');
  });

  it('auto-pushes personal maps into step ephemerals, deletes stale replies, and toggles Dev Test pacing live', async () => {
    vi.useFakeTimers();
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    const { controller, guild, sfxCalls } = createHarness(1);
    await controller.openOrResetLobby(guild);
    await controller.configureDevTest(
      guild,
      { enabled: true, targetTotalPlayers: 6, humanRoleOverride: 'civilian', pacingMode: 'auto' },
      { id: 'u1', displayName: 'Player1' }
    );
    await controller.startMatch(guild);
    const session = controller.getSession('g1')!;

    // Auto mode schedules timer immediately
    expect(session.phaseTimer).not.toBeNull();
    // Live toggle to manual clears timer immediately
    const toggledManual = await controller.toggleDevTestPacing(guild);
    expect(toggledManual).toBe('manual');
    expect(session.phaseTimer).toBeNull();
    // Live toggle back to auto restarts timer immediately
    const toggledAuto = await controller.toggleDevTestPacing(guild);
    expect(toggledAuto).toBe('auto');
    expect(session.phaseTimer).not.toBeNull();

    await controller.enterRoamingFromBriefingPhase(guild);
    vi.spyOn(session.renderCache, 'preRenderStep').mockImplementation(async () => {
      (session.renderCache as unknown as { publicBuffer: Buffer }).publicBuffer = Buffer.from('webp');
    });

    const firstInteraction = {
      editReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined),
      followUp: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;

    const secondInteraction = {
      editReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined),
      followUp: vi.fn(async () => undefined)
    } as unknown as StringSelectMenuInteraction;

    // Register an older ephemeral and confirm submitting replaces & deletes it
    controller.registerStepEphemeral('g1', 'u1', firstInteraction);
    sfxCalls.length = 0;

    // Auto mode: once the only human submits, bot intents auto-generate & step resolves immediately!
    const res = await controller.submitRoamingChoice(guild, 'u1', 'f1_lounge', secondInteraction);
    expect(res).toEqual({ ok: true, stepResolved: true });
    expect(firstInteraction.deleteReply).toHaveBeenCalledTimes(1);
    expect(secondInteraction.editReply).toHaveBeenCalledTimes(1);
    expect(sfxCalls).toContain('cue:footstep');
    expect(session.state.phase).toBe('ROAMING_PAUSE');
  });

  it('supports pre-return Tick-0 kill during final-step ROAMING_PAUSE and 1-step stalk locking', async () => {
    vi.useFakeTimers();
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    const { controller, guild } = createHarness(4);
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    const session = controller.getSession('g1')!;

    await controller.enterRoamingFromBriefingPhase(guild);
    vi.spyOn(session.renderCache, 'preRenderStep').mockImplementation(async () => {
      (session.renderCache as unknown as { publicBuffer: Buffer }).publicBuffer = Buffer.from('webp');
    });
    vi.spyOn(session.renderCache, 'preRenderCorpseCard').mockImplementation(async () => undefined);

    const devilId = Object.values(session.state.players).find((p) => p.faction === 'EVIL')!.id;
    const goods = Object.values(session.state.players)
      .filter((p) => p.faction === 'GOOD')
      .map((p) => p.id);

    // Devil locks step 1 immediately via 1-step Stalk targeting goods[0]
    const stalkRes = await controller.submitDevilStalkChoice(guild, devilId, goods[0]!);
    expect(stalkRes.ok).toBe(true);
    expect(session.state.stepIntents[devilId]?.stalkTargetId).toBe(goods[0]!);

    // Force final step & send everyone to f2_library so Devil and goods[0] share room on final pause
    session.state.step = session.state.config.roamingStepsPerCycle;
    await controller.submitRoamingChoice(guild, goods[0]!, 'f2_library');
    await controller.submitRoamingChoice(guild, goods[1]!, 'f1_parlor');
    await controller.submitRoamingChoice(guild, goods[2]!, 'f1_dining_hall');
    expect(session.state.phase).toBe('ROAMING_PAUSE');

    // Devil arms Tick-0 pre-return kill on goods[0] during final-step pause!
    const armed = await controller.setDevilKillTarget(guild, devilId, goods[0]!);
    expect(armed).toBe(true);

    await vi.advanceTimersByTimeAsync(session.state.config.returnPrepPauseSeconds * 1000);
    expect(session.state.phase).toBe('DAY_REPORT');
    expect(session.state.players[goods[0]!]?.alive).toBe(false);
    expect(session.state.cycleKillUsed).toBe(true);
  });
});
