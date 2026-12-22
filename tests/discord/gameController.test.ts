import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelType, type Guild, type VoiceState } from 'discord.js';
import { GameController } from '../../src/discord/gameController.js';
import type { GuildStore } from '../../src/discord/guildStore.js';
import type { DashboardManager } from '../../src/discord/dashboardManager.js';
import type { VoiceManager } from '../../src/discord/voiceManager.js';
import type { PrivateThreadManager } from '../../src/discord/threadManager.js';
import type { GameResult } from '../../src/engine/types.js';

function createHarness() {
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

  const dashboardCalls: string[] = [];
  let dashboardDelayMs = 0;
  const dashboard = {
    upsertDashboard: vi.fn(async (_guild: Guild, payload: { state: { phase: string } }) => {
      if (dashboardDelayMs > 0) {
        await new Promise((r) => setTimeout(r, dashboardDelayMs));
      }
      dashboardCalls.push(payload.state.phase);
      return null;
    })
  } as unknown as DashboardManager;

  const vcMembers = ['u1', 'u2', 'u3', 'u4'].map((id, idx) => ({
    id,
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
    setEvilThreadLocked: vi.fn(async (_gid: string, locked: boolean) => {
      eventsOrder.push(`evilThreadLocked:${locked}`);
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

  const controller = new GameController(store, dashboard, voice, threads);

  return {
    controller,
    guild,
    dashboard,
    voice,
    threads,
    eventsOrder,
    dashboardCalls,
    setDashboardDelay: (ms: number) => {
      dashboardDelayMs = ms;
    }
  };
}

describe('GameController Lifecycle, Concurrency & Timers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs LOBBY -> NIGHT_PREP -> pre-render before Day unmute -> DISCUSSION_VOTE -> majority GAME_OVER', async () => {
    vi.useFakeTimers();
    const { controller, guild, voice, eventsOrder } = createHarness();
    let finalResult: GameResult | null = null;
    controller.onGameOver((_gid, res) => {
      finalResult = res;
    });

    await controller.openOrResetLobby(guild);
    const session = controller.getSession('g1')!;
    expect(session.state.phase).toBe('LOBBY');
    expect(session.state.playerOrder).toHaveLength(4);

    // Start match -> enters NIGHT_PREP (Night 1)
    const startRes = await controller.startMatch(guild);
    expect(startRes.ok).toBe(true);
    expect(session.state.phase).toBe('NIGHT_PREP');

    // Spy on preRenderRound to prove maps are pre-rendered BEFORE Day unmute
    const preRenderSpy = vi.spyOn(session.renderCache, 'preRenderRound').mockImplementation(async () => {
      eventsOrder.push('preRenderRound');
      // Populate minimal public map marker
      (session.renderCache as unknown as { publicBuffer: Buffer }).publicBuffer = Buffer.from('png');
    });

    // All 4 alive players lock their night intents -> final submit auto-transitions to DAY_REPORT
    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      controller.getOrCreateDraft('g1', id)!.standbyRoomId = 'f2_atelier';
      await controller.lockPlayerNightIntent(guild, id);
    }

    expect(session.state.phase).toBe('DAY_REPORT');
    expect(preRenderSpy).toHaveBeenCalledTimes(1);
    const preIdx = eventsOrder.indexOf('preRenderRound');
    const dayUnmuteIdx = eventsOrder.indexOf('syncMutes:DAY_REPORT');
    expect(preIdx).toBeGreaterThan(-1);
    expect(dayUnmuteIdx).toBeGreaterThan(preIdx);

    // Advance DAY_REPORT timer (10s default) -> enters DISCUSSION_VOTE
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.state.phase).toBe('DISCUSSION_VOTE');

    // Late joiner during IN_GAME becomes Spectator and gets Server-Muted
    const lateMember = {
      id: 'late1',
      displayName: 'LateSpectator',
      user: { bot: false, tag: 'Late#0001' },
      voice: { channelId: 'vc1', serverMute: false }
    };
    await controller.handleVoiceStateUpdate(
      { channelId: null, guild, member: lateMember } as unknown as VoiceState,
      { channelId: 'vc1', guild, member: lateMember } as unknown as VoiceState
    );
    expect(session.state.players['late1']?.spectator).toBe(true);
    expect(voice.setMemberMuteSafe).toHaveBeenCalledWith(
      lateMember,
      true,
      expect.stringContaining('spectator')
    );

    // Majority votes out the Evil player -> immediate GAME_OVER + GameResult emitted + unmuteAll
    const evilId = Object.values(session.state.players).find((p) => p.faction === 'EVIL')!.id;
    const goodIds = Object.values(session.state.players)
      .filter((p) => p.faction === 'GOOD' && p.alive)
      .map((p) => p.id);

    await controller.registerDayVote(guild, goodIds[0]!, evilId);
    await controller.registerDayVote(guild, goodIds[1]!, evilId);
    const third = await controller.registerDayVote(guild, goodIds[2]!, evilId);
    expect(third.majorityReached).toBe(true);
    expect(session.state.phase).toBe('GAME_OVER');
    expect(finalResult).not.toBeNull();
    expect((finalResult as unknown as GameResult).winnerFaction).toBe('GOOD');
    expect(eventsOrder).toContain('unmuteAll');
  });

  it('coalesces concurrent refreshDashboard calls and blocks mutations during transitioning', async () => {
    const { controller, guild, dashboard, setDashboardDelay } = createHarness();
    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);

    const session = controller.getSession('g1')!;
    (dashboard.upsertDashboard as ReturnType<typeof vi.fn>).mockClear();
    setDashboardDelay(15);

    // Fire 5 concurrent dashboard refreshes -> coalesced into at most 2 sequential edits (first + 1 coalesced tail)
    await Promise.all([
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild),
      controller.refreshDashboard(guild)
    ]);
    expect(dashboard.upsertDashboard).toHaveBeenCalledTimes(2);

    // Guard blocks submissions while transitioning is true
    session.transitioning = true;
    const locked = await controller.lockPlayerNightIntent(guild, 'u1');
    expect(locked).toBe(false);
    session.transitioning = false;
  });
});
