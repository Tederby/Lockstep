import { ChannelType, type Client, type Guild, type VoiceState } from 'discord.js';
import { createDefaultConfig } from '../config/defaults.js';
import { getSelectableNodes, loadDefaultMap } from '../config/mapLoader.js';
import { getTheme, listThemeIds } from '../config/themes.js';
import {
  castVote,
  createInitialGameState,
  enterDiscussionVote,
  getAlivePlayers,
  haveAllAliveSubmittedNightIntents,
  registerPlayer,
  resolveDayVote,
  resolveNightPhase,
  startGame,
  submitNightIntent,
  toggleSpectatorInLobby,
  unregisterPlayerInLobby,
  updateLobbyConfig
} from '../engine/gameState.js';
import type { GameResult, GameState, MapDefinition, NightIntent } from '../engine/types.js';
import { AvatarCache } from '../renderer/avatarCache.js';
import { RoundRenderCache } from '../renderer/cache.js';
import type { GuildStore } from './guildStore.js';
import type { DashboardManager } from './dashboardManager.js';
import type { VoiceManager } from './voiceManager.js';
import type { PrivateThreadManager } from './threadManager.js';

export interface NightActionDraft {
  standbyRoomId: string;
  performTask: boolean;
  killTargetId?: string;
  protectTargetId?: string;
  inspectMode?: 'room' | 'player';
  inspectTargetId?: string;
}

export interface GuildSession {
  guildId: string;
  state: GameState;
  renderCache: RoundRenderCache;
  avatarCache: AvatarCache;
  drafts: Map<string, NightActionDraft>;
  phaseTimer: NodeJS.Timeout | null;
  phaseEndsAtUnix?: number;
  transitioning: boolean;
  lastMuteFailures: string[];
  refreshRunning: boolean;
  refreshQueued: boolean;
  refreshWaiters: Array<() => void>;
}

export class GameController {
  public readonly map: MapDefinition;
  private readonly sessions = new Map<string, GuildSession>();
  private readonly baseMapPath: string | undefined;
  private onGameOverCallback?: (guildId: string, result: GameResult) => void;

  constructor(
    private readonly store: GuildStore,
    private readonly dashboard: DashboardManager,
    private readonly voice: VoiceManager,
    private readonly threads: PrivateThreadManager,
    baseMapPath?: string
  ) {
    this.map = loadDefaultMap();
    this.baseMapPath = baseMapPath;
  }

  public onGameOver(cb: (guildId: string, result: GameResult) => void): void {
    this.onGameOverCallback = cb;
  }

  public getSession(guildId: string): GuildSession | undefined {
    return this.sessions.get(guildId);
  }

  private clearTimer(session: GuildSession): void {
    if (session.phaseTimer) {
      clearTimeout(session.phaseTimer);
      session.phaseTimer = null;
    }
    session.phaseEndsAtUnix = undefined;
  }

  private ensureSession(guildId: string): GuildSession {
    let session = this.sessions.get(guildId);
    if (!session) {
      const seed = (Date.now() ^ 0x9e3779b9) >>> 0;
      session = {
        guildId,
        state: createInitialGameState(createDefaultConfig(), this.map, seed),
        renderCache: new RoundRenderCache(),
        avatarCache: new AvatarCache(),
        drafts: new Map(),
        phaseTimer: null,
        transitioning: false,
        lastMuteFailures: [],
        refreshRunning: false,
        refreshQueued: false,
        refreshWaiters: []
      };
      this.sessions.set(guildId, session);
    }
    return session;
  }

  /**
   * Coalesced serialized Dashboard refresh per guild: prevents out-of-order message edits
   * and reduces Discord rate-limit bursts when 6-10 players click concurrently.
   */
  public async refreshDashboard(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session) return;

    if (session.refreshRunning) {
      session.refreshQueued = true;
      await new Promise<void>((resolve) => {
        session.refreshWaiters.push(resolve);
      });
      return;
    }

    session.refreshRunning = true;
    try {
      do {
        session.refreshQueued = false;
        const currentSession = this.sessions.get(guild.id);
        const currentBinding = this.store.get(guild.id);
        if (!currentSession || !currentBinding) break;
        await this.dashboard.upsertDashboard(guild, {
          state: currentSession.state,
          map: this.map,
          renderCache: currentSession.renderCache,
          phaseEndsAtUnix: currentSession.phaseEndsAtUnix,
          voiceChannelId: currentBinding.voiceChannelId,
          muteFailures: currentSession.lastMuteFailures
        });
      } while (session.refreshQueued);
    } finally {
      session.refreshRunning = false;
      const waiters = session.refreshWaiters.splice(0, session.refreshWaiters.length);
      for (const resolve of waiters) {
        resolve();
      }
    }
  }

  public async openOrResetLobby(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    if (!binding) return;

    const existing = this.sessions.get(guild.id);
    if (existing) {
      this.clearTimer(existing);
      existing.renderCache.clear();
      existing.avatarCache.clear();
      existing.drafts.clear();
    }

    await this.threads.archiveAndReset(guild.id);
    await this.voice.unmuteAllInChannel(guild, binding.voiceChannelId);

    const prevConfig = existing?.state.config ?? createDefaultConfig();
    const seed = (Date.now() ^ 0x51a7c3e9) >>> 0;
    const session: GuildSession = {
      guildId: guild.id,
      state: createInitialGameState(prevConfig, this.map, seed),
      renderCache: new RoundRenderCache(),
      avatarCache: new AvatarCache(),
      drafts: new Map(),
      phaseTimer: null,
      transitioning: false,
      lastMuteFailures: [],
      refreshRunning: false,
      refreshQueued: false,
      refreshWaiters: []
    };
    this.sessions.set(guild.id, session);

    await this.syncLobbyFromVoice(guild);
  }

  public async syncLobbyFromVoice(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    if (!binding) return;
    const session = this.ensureSession(guild.id);
    if (session.state.phase !== 'LOBBY') return;

    const members = await this.voice.listVoiceMembers(guild, binding.voiceChannelId);
    const inVcIds = new Set(members.map((m) => m.id));

    for (const member of members) {
      session.state = registerPlayer(
        session.state,
        member.id,
        member.displayName,
        this.map.hubNodeId,
        false
      );
    }

    for (const existingId of [...session.state.playerOrder]) {
      if (!inVcIds.has(existingId)) {
        session.state = unregisterPlayerInLobby(session.state, existingId);
      }
    }

    await this.refreshDashboard(guild);
  }

  public async handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): Promise<void> {
    const guild = newState.guild;
    const binding = this.store.get(guild.id);
    if (!binding) return;

    const member = newState.member ?? oldState.member;
    if (!member || member.user.bot) return;

    const joinedGameVc =
      oldState.channelId !== binding.voiceChannelId &&
      newState.channelId === binding.voiceChannelId;
    const leftGameVc =
      oldState.channelId === binding.voiceChannelId &&
      newState.channelId !== binding.voiceChannelId;

    if (!joinedGameVc && !leftGameVc) return;

    const session = this.sessions.get(guild.id);
    if (!session) return;

    if (session.state.phase === 'LOBBY') {
      if (joinedGameVc) {
        session.state = registerPlayer(
          session.state,
          member.id,
          member.displayName,
          this.map.hubNodeId,
          false
        );
        await this.voice.setMemberMuteSafe(member, false, 'Lockstep Lobby open mic');
      } else if (leftGameVc) {
        session.state = unregisterPlayerInLobby(session.state, member.id);
      }
      await this.refreshDashboard(guild);
      return;
    }

    // IN_GAME joiner rules: late joiner becomes Spectator & Server-Muted; returning player synced
    if (joinedGameVc && session.state.phase !== 'GAME_OVER') {
      const existingPlayer = session.state.players[member.id];
      if (!existingPlayer) {
        session.state = registerPlayer(
          session.state,
          member.id,
          member.displayName,
          this.map.hubNodeId,
          true
        );
        await this.voice.setMemberMuteSafe(member, true, 'Lockstep late joiner spectator mute');
        await this.refreshDashboard(guild);
      } else {
        const isNight =
          session.state.phase === 'NIGHT_PREP' || session.state.phase === 'NIGHT_ACTION';
        const shouldMute = isNight || !existingPlayer.alive || existingPlayer.spectator;
        await this.voice.setMemberMuteSafe(member, shouldMute, 'Lockstep VC rejoin mute sync');
      }
    }
  }

  public async toggleSpectator(guild: Guild, userId: string): Promise<boolean> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'LOBBY') return false;
    if (!session.state.players[userId]) return false;

    session.state = toggleSpectatorInLobby(session.state, userId);
    await this.refreshDashboard(guild);
    return session.state.players[userId]?.spectator ?? false;
  }

  public async cycleLobbyConfig(
    guild: Guild,
    setting: 'night1NoKill' | 'evilCount' | 'taskRatio' | 'theme' | 'nightDuration'
  ): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'LOBBY') return;

    const cfg = session.state.config;
    if (setting === 'night1NoKill') {
      session.state = updateLobbyConfig(session.state, { night1NoKill: !cfg.night1NoKill });
    } else if (setting === 'evilCount') {
      const next = cfg.evilCount >= 3 ? 1 : cfg.evilCount + 1;
      session.state = updateLobbyConfig(session.state, { evilCount: next });
    } else if (setting === 'taskRatio') {
      const steps = [0.4, 0.5, 0.6];
      const idx = steps.findIndex((r) => Math.abs(r - cfg.selectiveTaskRatio) < 0.01);
      const next = steps[(idx + 1) % steps.length]!;
      session.state = updateLobbyConfig(session.state, { selectiveTaskRatio: next });
    } else if (setting === 'theme') {
      const ids = listThemeIds();
      const idx = ids.indexOf(cfg.themeId);
      const next = ids[(idx + 1) % ids.length]!;
      session.state = updateLobbyConfig(session.state, { themeId: next });
    } else if (setting === 'nightDuration') {
      const steps = [45, 60, 90];
      const idx = steps.indexOf(cfg.nightDurationSeconds);
      const next = steps[(idx + 1) % steps.length]!;
      session.state = updateLobbyConfig(session.state, { nightDurationSeconds: next });
    }

    await this.refreshDashboard(guild);
  }

  public async startMatch(guild: Guild): Promise<{ ok: boolean; error?: string }> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session) return { ok: false, error: 'Lobby belum aktif.' };
    if (session.state.phase !== 'LOBBY') return { ok: false, error: 'Game sudah berjalan.' };

    const theme = getTheme(session.state.config.themeId);
    try {
      session.state = startGame(session.state, this.map, {
        taskTemplates: theme.ui.taskTemplates
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Gagal memulai game.' };
    }

    session.drafts.clear();
    session.renderCache.clear();
    session.avatarCache.clear();

    // Pre-fetch Discord avatars ONCE at match start into RAM so Night -> Day render makes zero network calls
    const vcMembers = await this.voice.listVoiceMembers(guild, binding.voiceChannelId);
    const avatarEntries = vcMembers
      .filter((m) => session.state.players[m.id] && typeof m.displayAvatarURL === 'function')
      .map((m) => ({
        playerId: m.id,
        avatarUrl: m.displayAvatarURL({ extension: 'png', size: 64 })
      }));
    if (avatarEntries.length > 0) {
      await session.avatarCache.prefetchFromUrls(avatarEntries);
    }

    // Provision Evil & Graveyard private threads inside Dashboard channel
    const dashboardCh = await guild.channels.fetch(binding.dashboardChannelId).catch(() => null);
    if (dashboardCh && dashboardCh.type === ChannelType.GuildText) {
      const evilIds = getAlivePlayers(session.state)
        .filter((p) => p.faction === 'EVIL')
        .map((p) => p.id);
      await this.threads.provisionForMatch(dashboardCh, evilIds, theme);
    }

    session.lastMuteFailures = await this.voice.syncPhaseMutes(
      guild,
      binding.voiceChannelId,
      session.state
    );
    this.scheduleNightTimer(guild, session);
    await this.refreshDashboard(guild);
    return { ok: true };
  }

  public getOrCreateDraft(guildId: string, playerId: string): NightActionDraft | null {
    const session = this.sessions.get(guildId);
    if (!session) return null;
    const player = session.state.players[playerId];
    if (!player || !player.alive || player.spectator) return null;

    let draft = session.drafts.get(playerId);
    if (!draft) {
      const existingIntent = session.state.nightIntents[playerId];
      const fallbackRoom =
        getSelectableNodes(this.map).find((n) => n.id !== this.map.hubNodeId)?.id ??
        this.map.hubNodeId;
      draft = {
        standbyRoomId:
          existingIntent?.standbyRoomId ??
          (session.state.round === 1 ? fallbackRoom : player.currentRoom),
        performTask: existingIntent?.performTask ?? false,
        killTargetId: existingIntent?.killTargetId,
        protectTargetId: existingIntent?.protectTargetId,
        inspectMode: existingIntent?.inspectMode,
        inspectTargetId: existingIntent?.inspectTargetId
      };
      session.drafts.set(playerId, draft);
    }
    return draft;
  }

  public async lockPlayerNightIntent(guild: Guild, playerId: string): Promise<boolean> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning) return false;
    if (session.state.phase !== 'NIGHT_PREP' && session.state.phase !== 'NIGHT_ACTION') {
      return false;
    }

    const draft = this.getOrCreateDraft(guild.id, playerId);
    if (!draft) return false;

    const intent: NightIntent = {
      playerId,
      standbyRoomId: draft.standbyRoomId,
      performTask: draft.performTask,
      killTargetId: draft.killTargetId,
      protectTargetId: draft.protectTargetId,
      inspectMode: draft.inspectMode,
      inspectTargetId: draft.inspectTargetId
    };

    session.state = submitNightIntent(session.state, intent, this.map);
    await this.refreshDashboard(guild);

    if (haveAllAliveSubmittedNightIntents(session.state)) {
      await this.resolveNightAndTransitionToDay(guild);
    }

    return true;
  }

  private scheduleNightTimer(guild: Guild, session: GuildSession): void {
    this.clearTimer(session);
    const ms = session.state.config.nightDurationSeconds * 1000;
    session.phaseEndsAtUnix = Math.floor((Date.now() + ms) / 1000);
    session.phaseTimer = setTimeout(() => {
      void this.resolveNightAndTransitionToDay(guild);
    }, ms);
  }

  public async resolveNightAndTransitionToDay(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning) return;
    if (session.state.phase !== 'NIGHT_PREP' && session.state.phase !== 'NIGHT_ACTION') return;

    session.transitioning = true;
    this.clearTimer(session);

    try {
      const theme = getTheme(session.state.config.themeId);

      // 1. Pure engine simulation
      const { state: nextState, simulation } = resolveNightPhase(session.state, this.map, {
        unknownSilhouetteLabel: theme.ui.unknownSilhouette,
        formatAdjacentFound: theme.ui.adjacentFootstepsFound,
        formatAdjacentQuiet: theme.ui.adjacentFootstepsQuiet
      });
      session.state = nextState;
      session.drafts.clear();

      // 2. PRE-RENDER ALL 3-FLOOR FOLIO WEBP MAPS INTO RAM BEFORE UNMUTING FOR DAY (3-second latency invariant!)
      await session.renderCache.preRenderRound(this.map, simulation, session.state.players, {
        baseMapPath: this.baseMapPath,
        themeTitle: theme.title,
        avatarCache: session.avatarCache,
        format: 'webp'
      });

      // 3. Move night victims to Graveyard thread & lock Evil thread for Day
      for (const death of simulation.deaths) {
        await this.threads.addEliminatedPlayer(guild.id, death.victimId, death.victimName);
      }

      if (session.state.phase === 'GAME_OVER') {
        await this.finalizeGameOver(guild, session, binding.voiceChannelId);
        return;
      }

      await this.threads.setEvilThreadLocked(guild.id, true);

      // 4. Unmute alive players (dead & spectators stay muted) and publish Public Map on Dashboard
      session.lastMuteFailures = await this.voice.syncPhaseMutes(
        guild,
        binding.voiceChannelId,
        session.state
      );

      const reportMs = session.state.config.dayReportDurationSeconds * 1000;
      session.phaseEndsAtUnix = Math.floor((Date.now() + reportMs) / 1000);
      await this.refreshDashboard(guild);

      session.phaseTimer = setTimeout(() => {
        void this.transitionToDiscussionVote(guild);
      }, reportMs);
    } finally {
      session.transitioning = false;
    }
  }

  private async transitionToDiscussionVote(guild: Guild): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'DAY_REPORT') return;

    this.clearTimer(session);
    session.state = enterDiscussionVote(session.state);

    const voteMs = session.state.config.discussionVoteDurationSeconds * 1000;
    session.phaseEndsAtUnix = Math.floor((Date.now() + voteMs) / 1000);
    await this.refreshDashboard(guild);

    session.phaseTimer = setTimeout(() => {
      void this.resolveVoteAndAdvance(guild);
    }, voteMs);
  }

  public async registerDayVote(
    guild: Guild,
    voterId: string,
    targetIdOrSkip: string
  ): Promise<{ ok: boolean; majorityReached: boolean }> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning || session.state.phase !== 'DISCUSSION_VOTE') {
      return { ok: false, majorityReached: false };
    }

    try {
      const { state: nextState, majorityReached } = castVote(
        session.state,
        voterId,
        targetIdOrSkip
      );
      session.state = nextState;
      await this.refreshDashboard(guild);

      if (majorityReached) {
        await this.resolveVoteAndAdvance(guild);
      }
      return { ok: true, majorityReached };
    } catch {
      return { ok: false, majorityReached: false };
    }
  }

  public async resolveVoteAndAdvance(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning) return;
    if (session.state.phase !== 'DISCUSSION_VOTE') return;

    session.transitioning = true;
    this.clearTimer(session);

    try {
      const theme = getTheme(session.state.config.themeId);
      const { state: nextState, resolution } = resolveDayVote(session.state, this.map, {
        taskTemplates: theme.ui.taskTemplates
      });
      session.state = nextState;

      if (resolution.executedPlayerId && resolution.executedDisplayName) {
        await this.threads.addEliminatedPlayer(
          guild.id,
          resolution.executedPlayerId,
          resolution.executedDisplayName
        );
      }

      if (session.state.phase === 'GAME_OVER') {
        await this.finalizeGameOver(guild, session, binding.voiceChannelId);
        return;
      }

      // Entering NIGHT_ACTION: clear previous day cache, unlock Evil thread, mute everyone
      session.renderCache.clear();
      session.drafts.clear();
      await this.threads.setEvilThreadLocked(guild.id, false);
      session.lastMuteFailures = await this.voice.syncPhaseMutes(
        guild,
        binding.voiceChannelId,
        session.state
      );
      this.scheduleNightTimer(guild, session);
      await this.refreshDashboard(guild);
    } finally {
      session.transitioning = false;
    }
  }

  private async finalizeGameOver(
    guild: Guild,
    session: GuildSession,
    voiceChannelId: string
  ): Promise<void> {
    this.clearTimer(session);
    session.renderCache.clear();
    session.lastMuteFailures = [];
    await this.voice.unmuteAllInChannel(guild, voiceChannelId);
    await this.threads.archiveAndReset(guild.id);
    await this.refreshDashboard(guild);

    if (session.state.result && this.onGameOverCallback) {
      this.onGameOverCallback(guild.id, session.state.result);
    }
  }

  public async stopSession(guild: Guild): Promise<void> {
    await this.openOrResetLobby(guild);
  }

  /**
   * Graceful shutdown cleanup: cancels all timers and unmutes everyone in active game VCs.
   */
  public async shutdownAll(client: Client): Promise<void> {
    for (const [guildId, session] of this.sessions.entries()) {
      this.clearTimer(session);
      const binding = this.store.get(guildId);
      if (!binding) continue;
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      if (guild) {
        await this.voice.unmuteAllInChannel(guild, binding.voiceChannelId);
      }
    }
  }
}
