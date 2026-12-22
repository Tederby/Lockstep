import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type PermissionsBitField,
  type VoiceState
} from 'discord.js';
import { createDefaultConfig } from '../config/defaults.js';
import { loadDefaultMap } from '../config/mapLoader.js';
import { getTheme, listThemeIds } from '../config/themes.js';
import {
  advanceFromRoamingPause,
  advanceFromVoteResult,
  castVote,
  createInitialGameState,
  enterDiscussionVote,
  getAlivePlayers,
  haveAllAliveReadyToRoam,
  haveAllAliveSubmittedStepIntents,
  registerPlayer,
  resolveCurrentRoamingStep,
  resolveDayVote,
  startGame,
  startRoamingFromBriefing,
  submitStepIntent,
  toggleReadyToRoam,
  toggleSpectatorInLobby,
  unregisterPlayerInLobby,
  updateLobbyConfig,
  voteTransferHost
} from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import type { DevilActionMode, GameResult, GameState, MapDefinition, StepIntent } from '../engine/types.js';
import { AvatarCache } from '../renderer/avatarCache.js';
import { RoundRenderCache } from '../renderer/cache.js';
import type { DashboardManager } from './dashboardManager.js';
import type { GuildStore } from './guildStore.js';
import type { PrivateThreadManager } from './threadManager.js';
import type { VoiceManager } from './voiceManager.js';

export interface PlayerStepDraft {
  destinationRoomId: string;
  devilMode: DevilActionMode;
  devilTargetId?: string;
  ignoreCorpse: boolean;
  gimmickTargetPlayerId?: string;
  gimmickTargetRoomId?: string;
}

export interface GuildSession {
  guildId: string;
  state: GameState;
  renderCache: RoundRenderCache;
  avatarCache: AvatarCache;
  drafts: Map<string, PlayerStepDraft>;
  disconnectedPlayerIds: Set<string>;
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
  private onGameOverCallback?: (guildId: string, result: GameResult) => void;

  constructor(
    private readonly store: GuildStore,
    private readonly dashboard: DashboardManager,
    private readonly voice: VoiceManager,
    private readonly threads: PrivateThreadManager
  ) {
    this.map = loadDefaultMap();
  }

  public onGameOver(cb: (guildId: string, result: GameResult) => void): void {
    this.onGameOverCallback = cb;
  }

  public getSession(guildId: string): GuildSession | undefined {
    return this.sessions.get(guildId);
  }

  public getEvilThreadId(guildId: string): string | null {
    return this.threads.getEvilThreadId(guildId);
  }

  public canManageSession(
    guildId: string,
    userId: string,
    memberPermissions?: Readonly<PermissionsBitField> | null
  ): boolean {
    if (
      memberPermissions?.has(PermissionFlagsBits.ManageChannels) ||
      memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    ) {
      return true;
    }
    const session = this.sessions.get(guildId);
    if (!session) return false;
    return session.state.hostId === userId;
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
        disconnectedPlayerIds: new Set(),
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
          muteFailures: currentSession.lastMuteFailures,
          disconnectedPlayerIds: currentSession.disconnectedPlayerIds
        });
      } while (session.refreshQueued);
    } finally {
      session.refreshRunning = false;
      const waiters = session.refreshWaiters.splice(0, session.refreshWaiters.length);
      for (const resolve of waiters) resolve();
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
      existing.disconnectedPlayerIds.clear();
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
      disconnectedPlayerIds: new Set(),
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

    const joined =
      oldState.channelId !== binding.voiceChannelId &&
      newState.channelId === binding.voiceChannelId;
    const left =
      oldState.channelId === binding.voiceChannelId &&
      newState.channelId !== binding.voiceChannelId;
    if (!joined && !left) return;

    const session = this.sessions.get(guild.id);
    if (!session) return;

    if (session.state.phase === 'LOBBY') {
      if (joined) {
        session.state = registerPlayer(session.state, member.id, member.displayName, this.map.hubNodeId, false);
        await this.voice.setMemberMuteSafe(member, false, 'Lockstep Lobby open mic');
      } else if (left) {
        session.state = unregisterPlayerInLobby(session.state, member.id);
      }
      await this.refreshDashboard(guild);
      return;
    }

    if (session.state.phase !== 'GAME_OVER') {
      const existingPlayer = session.state.players[member.id];
      if (joined) {
        session.disconnectedPlayerIds.delete(member.id);
        if (!existingPlayer) {
          session.state = registerPlayer(session.state, member.id, member.displayName, this.map.hubNodeId, true);
          await this.voice.setMemberMuteSafe(member, true, 'Lockstep late joiner spectator mute');
        } else {
          const isRoaming =
            session.state.phase === 'ROAMING_STEP' || session.state.phase === 'ROAMING_PAUSE';
          const shouldMute = isRoaming || !existingPlayer.alive || existingPlayer.spectator;
          await this.voice.setMemberMuteSafe(member, shouldMute, 'Lockstep VC rejoin mute sync');
        }
        await this.refreshDashboard(guild);
      } else if (left && existingPlayer && existingPlayer.alive && !existingPlayer.spectator) {
        session.disconnectedPlayerIds.add(member.id);
        await this.refreshDashboard(guild);
      }
    }
  }

  public async toggleSpectator(guild: Guild, userId: string): Promise<boolean> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'LOBBY' || !session.state.players[userId]) return false;
    session.state = toggleSpectatorInLobby(session.state, userId);
    await this.refreshDashboard(guild);
    return session.state.players[userId]?.spectator ?? false;
  }

  public async castHostTransferVote(guild: Guild, voterId: string) {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'LOBBY') {
      return { transferred: false, newHostId: null as string | null, votes: 0, required: 0 };
    }
    const res = voteTransferHost(session.state, voterId);
    session.state = res.state;
    await this.refreshDashboard(guild);
    return {
      transferred: res.transferred,
      newHostId: res.newHostId,
      votes: res.votes,
      required: res.required
    };
  }

  public async cycleLobbyConfig(
    guild: Guild,
    setting: 'evilCount' | 'roamSteps' | 'stepDuration' | 'meetingDuration' | 'theme'
  ): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'LOBBY') return;
    const cfg = session.state.config;

    if (setting === 'evilCount') {
      session.state = updateLobbyConfig(session.state, { evilCount: cfg.evilCount >= 3 ? 1 : cfg.evilCount + 1 });
    } else if (setting === 'roamSteps') {
      session.state = updateLobbyConfig(session.state, {
        roamingStepsPerCycle: cfg.roamingStepsPerCycle === 3 ? 4 : 3
      });
    } else if (setting === 'stepDuration') {
      const steps = [15, 25, 40];
      const idx = steps.indexOf(cfg.roamingStepDurationSeconds);
      session.state = updateLobbyConfig(session.state, {
        roamingStepDurationSeconds: steps[(idx + 1) % steps.length]!
      });
    } else if (setting === 'meetingDuration') {
      const steps = [180, 300];
      const idx = steps.indexOf(cfg.briefingDurationSeconds);
      const next = steps[(idx + 1) % steps.length]!;
      session.state = updateLobbyConfig(session.state, {
        briefingDurationSeconds: next,
        discussionVoteDurationSeconds: next
      });
    } else if (setting === 'theme') {
      const ids = listThemeIds();
      const idx = ids.indexOf(cfg.themeId);
      session.state = updateLobbyConfig(session.state, { themeId: ids[(idx + 1) % ids.length]! });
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
        normalTaskTemplates: theme.ui.normalTaskTemplates,
        highRiskTaskTemplates: theme.ui.highRiskTaskTemplates
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Gagal memulai game.' };
    }

    session.drafts.clear();
    session.renderCache.clear();
    session.avatarCache.clear();
    session.disconnectedPlayerIds.clear();

    // Pre-fetch Discord avatars ONCE at match start into RAM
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

    // Provision threads (Devil thread created ONLY when 2+ Devils exist!)
    const dashboardCh = await guild.channels.fetch(binding.dashboardChannelId).catch(() => null);
    if (dashboardCh && dashboardCh.type === ChannelType.GuildText) {
      const devilIds = getAlivePlayers(session.state)
        .filter((p) => p.faction === 'EVIL')
        .map((p) => p.id);
      await this.threads.provisionForMatch(dashboardCh, devilIds, theme);
      await this.threads.setEvilThreadLocked(guild.id, true);
    }

    // Pre-render Briefing Event Card into RAM
    const allTasks = Object.values(session.state.cycleTasks);
    await session.renderCache.preRenderBriefingCard({
      cycle: session.state.cycle,
      activeTaskCount: allTasks.length,
      highRiskCount: allTasks.filter((t) => t.risk === 'high').length,
      themeTitle: theme.title
    });

    session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);

    const ms = session.state.config.briefingDurationSeconds * 1000;
    this.clearTimer(session);
    session.phaseEndsAtUnix = Math.floor((Date.now() + ms) / 1000);
    session.phaseTimer = setTimeout(() => {
      void this.enterRoamingFromBriefingPhase(guild);
    }, ms);

    await this.refreshDashboard(guild);
    return { ok: true };
  }

  public async toggleBriefingReady(guild: Guild, playerId: string): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning || session.state.phase !== 'BRIEFING_MEETING') return;

    session.state = toggleReadyToRoam(session.state, playerId);
    if (haveAllAliveReadyToRoam(session.state)) {
      await this.enterRoamingFromBriefingPhase(guild);
      return;
    }
    await this.refreshDashboard(guild);
  }

  public async enterRoamingFromBriefingPhase(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning || session.state.phase !== 'BRIEFING_MEETING') return;

    session.transitioning = true;
    this.clearTimer(session);
    try {
      session.state = startRoamingFromBriefing(session.state);
      session.drafts.clear();
      await this.preparePublicRoamingOverview(session);
      await this.threads.setEvilThreadLocked(guild.id, false);
      session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);
      this.scheduleRoamingStepTimer(guild, session);
      await this.refreshDashboard(guild);
    } finally {
      session.transitioning = false;
    }
  }

  private async preparePublicRoamingOverview(session: GuildSession): Promise<void> {
    const theme = getTheme(session.state.config.themeId);
    const corpseNamesByRoom: Record<string, string> = {};
    const discoveredRooms: string[] = [];
    for (const c of session.state.corpses) {
      if (c.discovered) {
        discoveredRooms.push(c.roomId);
        corpseNamesByRoom[c.roomId] = c.victimName;
      }
    }
    const activeTasks = Object.values(session.state.cycleTasks).filter(
      (t) => !t.completed && session.state.players[t.playerId]?.alive
    ).length;

    await session.renderCache.preRenderOverviewPublicMap(this.map, {
      cycle: session.state.cycle,
      step: session.state.step,
      activeTaskCount: activeTasks,
      discoveredTkpRoomIds: discoveredRooms,
      activeBlackoutNodeIds: session.state.activeBlackoutNodeIds,
      corpseNamesByRoom,
      themeTitle: theme.title
    });
  }

  public getOrCreateDraft(guildId: string, playerId: string): PlayerStepDraft | null {
    const session = this.sessions.get(guildId);
    if (!session) return null;
    const player = session.state.players[playerId];
    if (!player || !player.alive || player.spectator) return null;

    let draft = session.drafts.get(playerId);
    if (!draft) {
      const existing = session.state.stepIntents[playerId];
      draft = {
        destinationRoomId: existing?.destinationRoomId ?? 'STAY',
        devilMode: existing?.devilMode ?? 'none',
        devilTargetId: existing?.devilTargetId,
        ignoreCorpse: existing?.ignoreCorpse ?? false,
        gimmickTargetPlayerId: existing?.gimmickTargetPlayerId,
        gimmickTargetRoomId: existing?.gimmickTargetRoomId
      };
      session.drafts.set(playerId, draft);
    }
    return draft;
  }

  public async submitRoamingChoice(guild: Guild, playerId: string, destinationRoomId: string): Promise<boolean> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning || session.state.phase !== 'ROAMING_STEP') return false;
    const draft = this.getOrCreateDraft(guild.id, playerId);
    if (!draft) return false;

    draft.destinationRoomId = destinationRoomId;
    const intent: StepIntent = {
      playerId,
      destinationRoomId: draft.destinationRoomId,
      devilMode: draft.devilMode,
      devilTargetId: draft.devilTargetId,
      ignoreCorpse: draft.ignoreCorpse,
      gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
      gimmickTargetRoomId: draft.gimmickTargetRoomId
    };
    session.state = submitStepIntent(session.state, intent, this.map);
    await this.refreshDashboard(guild);

    if (haveAllAliveSubmittedStepIntents(session.state)) {
      await this.resolveCurrentStep(guild);
    }
    return true;
  }

  private scheduleRoamingStepTimer(guild: Guild, session: GuildSession): void {
    this.clearTimer(session);
    const ms = session.state.config.roamingStepDurationSeconds * 1000;
    session.phaseEndsAtUnix = Math.floor((Date.now() + ms) / 1000);
    session.phaseTimer = setTimeout(() => {
      void this.resolveCurrentStep(guild);
    }, ms);
  }

  public async resolveCurrentStep(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning || session.state.phase !== 'ROAMING_STEP') return;

    session.transitioning = true;
    this.clearTimer(session);
    try {
      const theme = getTheme(session.state.config.themeId);

      // Sync latest draft flags (Devil mode/ignoreCorpse/gimmick targets) even if player didn't re-pick destination
      for (const p of getAlivePlayers(session.state)) {
        const draft = session.drafts.get(p.id);
        if (!draft) continue;
        session.state = submitStepIntent(
          session.state,
          {
            playerId: p.id,
            destinationRoomId: draft.destinationRoomId,
            devilMode: draft.devilMode,
            devilTargetId: draft.devilTargetId,
            ignoreCorpse: draft.ignoreCorpse,
            gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
            gimmickTargetRoomId: draft.gimmickTargetRoomId
          },
          this.map
        );
      }

      const { state: nextState, stepResult } = resolveCurrentRoamingStep(session.state, this.map, {
        unknownSilhouetteLabel: theme.ui.unknownSilhouette
      });
      session.state = nextState;

      // Pre-render all personal 3-tier WebP folios into RAM
      const corpseNamesByRoom: Record<string, string> = {};
      for (const c of session.state.corpses) {
        if (c.discovered) corpseNamesByRoom[c.roomId] = c.victimName;
      }
      await session.renderCache.preRenderStep(this.map, stepResult, session.state.players, {
        themeTitle: theme.title,
        avatarCache: session.avatarCache,
        corpseNamesByRoom,
        format: 'webp'
      });

      for (const kill of stepResult.kills) {
        await this.threads.addEliminatedPlayer(guild.id, kill.victimId, kill.victimName);
      }

      if (session.state.phase === 'GAME_OVER') {
        await this.finalizeGameOver(guild, session, binding.voiceChannelId);
        return;
      }

      const pauseMs = session.state.config.roamingStepPauseSeconds * 1000;
      session.phaseEndsAtUnix = Math.floor((Date.now() + pauseMs) / 1000);
      await this.refreshDashboard(guild);

      session.phaseTimer = setTimeout(() => {
        void this.advanceFromPause(guild);
      }, pauseMs);
    } finally {
      session.transitioning = false;
    }
  }

  public async advanceFromPause(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning || session.state.phase !== 'ROAMING_PAUSE') return;

    session.transitioning = true;
    this.clearTimer(session);
    try {
      const theme = getTheme(session.state.config.themeId);
      const { state: nextState, enteredMeeting, cycleReport } = advanceFromRoamingPause(
        session.state,
        this.map,
        { unknownSilhouetteLabel: theme.ui.unknownSilhouette }
      );
      session.state = nextState;

      if (!enteredMeeting) {
        session.drafts.clear();
        this.scheduleRoamingStepTimer(guild, session);
        await this.refreshDashboard(guild);
        return;
      }

      // Forced return complete -> Pre-render personal maps & Corpse/Missing Event Card BEFORE unmuting!
      const nodeMap = getNodeMap(this.map);
      if (cycleReport) {
        await session.renderCache.preRenderCorpseCard({
          cycle: cycleReport.cycle,
          discoveries: cycleReport.corpseDiscoveries,
          missingNotices: cycleReport.missingNotices,
          roomNameLookup: (rid) => nodeMap.get(rid)?.name ?? rid,
          themeTitle: theme.title
        });
      }

      if (session.state.phase === 'GAME_OVER') {
        await this.finalizeGameOver(guild, session, binding.voiceChannelId);
        return;
      }

      await this.threads.setEvilThreadLocked(guild.id, true);
      session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);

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
      void this.resolveVoteAndPause(guild);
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
      const { state: nextState, majorityReached } = castVote(session.state, voterId, targetIdOrSkip);
      session.state = nextState;
      await this.refreshDashboard(guild);
      if (majorityReached) {
        await this.resolveVoteAndPause(guild);
      }
      return { ok: true, majorityReached };
    } catch {
      return { ok: false, majorityReached: false };
    }
  }

  public async resolveVoteAndPause(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning || session.state.phase !== 'DISCUSSION_VOTE') return;

    session.transitioning = true;
    this.clearTimer(session);
    try {
      const theme = getTheme(session.state.config.themeId);
      const { state: nextState, resolution } = resolveDayVote(session.state);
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

      await session.renderCache.preRenderVoteVerdictCard({
        cycle: session.state.cycle,
        resolution,
        themeTitle: theme.title
      });

      const verdictMs = session.state.config.voteResultDurationSeconds * 1000;
      session.phaseEndsAtUnix = Math.floor((Date.now() + verdictMs) / 1000);
      await this.refreshDashboard(guild);

      session.phaseTimer = setTimeout(() => {
        void this.startNextRoamingCycle(guild);
      }, verdictMs);
    } finally {
      session.transitioning = false;
    }
  }

  public async startNextRoamingCycle(guild: Guild): Promise<void> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session || session.transitioning || session.state.phase !== 'VOTE_RESULT') return;

    session.transitioning = true;
    this.clearTimer(session);
    try {
      const theme = getTheme(session.state.config.themeId);
      session.state = advanceFromVoteResult(session.state, this.map, {
        normalTaskTemplates: theme.ui.normalTaskTemplates,
        highRiskTaskTemplates: theme.ui.highRiskTaskTemplates
      });
      session.drafts.clear();
      session.renderCache.clear();
      await this.preparePublicRoamingOverview(session);
      await this.threads.setEvilThreadLocked(guild.id, false);
      session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);
      this.scheduleRoamingStepTimer(guild, session);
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
    const theme = getTheme(session.state.config.themeId);
    if (session.state.result) {
      const winInfo = theme.factions[session.state.result.winnerFaction];
      await session.renderCache.preRenderGameOverCard({
        result: session.state.result,
        factionName: winInfo.name,
        headline: winInfo.winHeadline,
        subtext: winInfo.winSubtext,
        themeTitle: theme.title
      });
    }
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
