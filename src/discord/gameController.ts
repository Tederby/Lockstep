import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type Client,
  type Guild,
  type PermissionsBitField,
  type StringSelectMenuInteraction,
  type VoiceState
} from 'discord.js';
import { createDefaultConfig } from '../config/defaults.js';
import { loadDefaultMap } from '../config/mapLoader.js';
import { getTheme } from '../config/themes.js';
import {
  BOT_AI_NAMES,
  createBotAiId,
  generateBotPreReturnKillIntents,
  generateBotStepIntents,
  generateBotVotes,
  getBotBriefingReadyIds
} from '../engine/botAi.js';
import {
  advanceFromRoamingPause,
  advanceFromVoteResult,
  castVote,
  createInitialGameState,
  enterDiscussionVote,
  getAlivePlayers,
  hasFreshCorpseDiscoveryTrigger,
  haveAllAliveReadyToRoam,
  haveAllAliveSubmittedStepIntents,
  registerPlayer,
  resolveCurrentRoamingStep,
  resolveDayVote,
  startGame,
  startRoamingFromBriefing,
  submitPreReturnKillIntent,
  submitStepIntent,
  toggleReadyToRoam,
  toggleSpectatorInLobby,
  unregisterPlayerInLobby,
  updateLobbyConfig,
  voteTransferHost
} from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import { createSeededRng } from '../engine/rng.js';
import type {
  GameConfig,
  GameResult,
  GameState,
  MapDefinition,
  RoleId,
  StepIntent,
  StepSimulationResult
} from '../engine/types.js';
import type { WebChatMessage } from '../web/protocol.js';
import { WebTokenStore } from '../web/tokenStore.js';
import { AvatarCache } from '../renderer/avatarCache.js';
import { RoundRenderCache } from '../renderer/cache.js';
import type { DashboardManager } from './dashboardManager.js';
import type { GuildStore } from './guildStore.js';
import { buildPersonalMapPayload } from './personalMapPayload.js';
import type { SfxCue, VoiceSoundManager } from './soundManager.js';
import type { PrivateThreadManager } from './threadManager.js';
import { TutorialManager } from './tutorialManager.js';
import type { VoiceManager } from './voiceManager.js';

export type DevTestRoleOverride = 'random' | 'civilian' | 'devil';
export type DevTestPacingMode = 'manual' | 'auto';

export interface DevTestSettings {
  enabled: boolean;
  targetTotalPlayers: 4 | 6 | 8 | 10;
  humanRoleOverride: DevTestRoleOverride;
  pacingMode: DevTestPacingMode;
}

export interface TrackedEphemeral {
  interaction: ButtonInteraction | StringSelectMenuInteraction;
  createdAtMs: number;
}

function createDefaultDevTestSettings(): DevTestSettings {
  return {
    enabled: false,
    targetTotalPlayers: 6,
    humanRoleOverride: 'random',
    pacingMode: 'manual'
  };
}

export interface PlayerStepDraft {
  destinationRoomId: string;
  killTargetId?: string;
  stalkTargetId?: string;
  ignoreCorpse: boolean;
  gimmickTargetPlayerId?: string;
  gimmickTargetRoomId?: string;
}

export interface GuildSession {
  guildId: string;
  state: GameState;
  renderCache: RoundRenderCache;
  avatarCache: AvatarCache;
  avatarUrls: Map<string, string>;
  cycleStepResults: StepSimulationResult[];
  graveyardChat: WebChatMessage[];
  drafts: Map<string, PlayerStepDraft>;
  stepEphemerals: Map<string, TrackedEphemeral>;
  panelEphemerals: Map<string, TrackedEphemeral>;
  disconnectedPlayerIds: Set<string>;
  devTest: DevTestSettings;
  phaseTimer: NodeJS.Timeout | null;
  phaseEndsAtUnix?: number;
  transitioning: boolean;
  lastMuteFailures: string[];
  refreshRunning: boolean;
  refreshQueued: boolean;
  refreshWaiters: Array<() => void>;
}

export type GameControllerWebEvent =
  | { type: 'SESSION_RESET'; guildId: string; reason: 'reset' | 'stopped' | 'web_disabled' }
  | { type: 'SESSION_UPDATED'; guildId: string }
  | { type: 'PHASE_CHANGED'; guildId: string }
  | { type: 'STEP_RESOLVED'; guildId: string; stepResult: StepSimulationResult }
  | { type: 'CHAT_MESSAGE'; guildId: string; message: WebChatMessage }
  | { type: 'GAME_OVER'; guildId: string };

export class GameController {
  public readonly map: MapDefinition;
  public readonly tutorial: TutorialManager;
  public readonly tokenStore: WebTokenStore;
  public readonly webServerEnabled: boolean;
  private readonly sessions = new Map<string, GuildSession>();
  private readonly guildCache = new Map<string, Guild>();
  private readonly webEventListeners = new Set<(event: GameControllerWebEvent) => void>();
  private onGameOverCallback?: (guildId: string, result: GameResult) => void;

  constructor(
    private readonly store: GuildStore,
    private readonly dashboard: DashboardManager,
    private readonly voice: VoiceManager,
    private readonly threads: PrivateThreadManager,
    private readonly sound?: VoiceSoundManager,
    tokenStore?: WebTokenStore,
    options?: { webServerEnabled?: boolean }
  ) {
    this.map = loadDefaultMap();
    this.tutorial = new TutorialManager(this.map);
    this.tokenStore = tokenStore ?? new WebTokenStore();
    this.webServerEnabled = options?.webServerEnabled ?? process.env['WEB_ENABLED'] !== 'false';
  }

  public isWebCompanionActive(guildId: string): boolean {
    if (!this.webServerEnabled) return false;
    const session = this.sessions.get(guildId);
    if (!session) return true;
    return session.state.config.webCompanionEnabled;
  }

  public onWebEvent(cb: (event: GameControllerWebEvent) => void): () => void {
    this.webEventListeners.add(cb);
    return () => {
      this.webEventListeners.delete(cb);
    };
  }

  private emitWebEvent(event: GameControllerWebEvent): void {
    for (const listener of this.webEventListeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[web] Event listener error:', err);
      }
    }
  }

  public getWebPublicUrl(guildId: string): string {
    const guildOverride = this.store.get(guildId)?.webPublicUrl;
    const envUrl = process.env['WEB_PUBLIC_URL'];
    const fallbackPort = process.env['WEB_PORT'] ?? '3000';
    const raw = (guildOverride || envUrl || `http://localhost:${fallbackPort}`).trim();
    return raw.replace(/\/+$/, '');
  }

  public getWebFrontendUrl(guildId: string): string {
    const guildOverride = this.store.get(guildId)?.webFrontendUrl;
    const envFrontend = process.env['WEB_FRONTEND_URL'];
    const raw = (guildOverride || envFrontend || this.getWebPublicUrl(guildId)).trim();
    return raw.replace(/\/+$/, '');
  }

  public buildPersonalBoardUrl(guildId: string, token: string): string {
    const frontend = this.getWebFrontendUrl(guildId);
    const api = this.getWebPublicUrl(guildId);
    if (frontend !== api) {
      return `${frontend}/?t=${encodeURIComponent(token)}&api=${encodeURIComponent(api)}`;
    }
    return `${frontend}/?t=${encodeURIComponent(token)}`;
  }

  public setWebPublicUrl(guildId: string, rawUrl: string): { ok: boolean; url?: string; error?: string } {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return {
        ok: false,
        error: 'URL tidak valid. Gunakan format `https://xxxx.trycloudflare.com` atau `http://localhost:3000`.'
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'URL harus diawali `http://` atau `https://`.' };
    }
    this.store.patch(guildId, { webPublicUrl: trimmed });
    return { ok: true, url: trimmed };
  }

  public setWebFrontendUrl(guildId: string, rawUrl: string): { ok: boolean; url?: string; error?: string } {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return {
        ok: false,
        error: 'URL Frontend Vercel tidak valid. Gunakan format `https://lockstep.vercel.app`.'
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'URL Frontend harus diawali `http://` atau `https://`.' };
    }
    this.store.patch(guildId, { webFrontendUrl: trimmed });
    return { ok: true, url: trimmed };
  }

  public async submitWebStepIntent(
    guildId: string,
    playerId: string,
    payload: {
      destinationRoomId: string;
      killTargetId?: string;
      stalkTargetId?: string;
      ignoreCorpse?: boolean;
      gimmickTargetPlayerId?: string;
      gimmickTargetRoomId?: string;
    }
  ): Promise<{ ok: boolean; error?: string; stepResolved?: boolean }> {
    const guild = this.guildCache.get(guildId);
    const session = this.sessions.get(guildId);
    if (!guild || !session) {
      return { ok: false, error: 'Sesi belum aktif.' };
    }
    const player = session.state.players[playerId];
    if (!player || !player.alive || player.spectator) {
      return { ok: false, error: 'Hanya pemain hidup yang bisa menentukan langkah.' };
    }

    if (session.state.phase === 'ROAMING_PAUSE') {
      if (player.faction === 'EVIL' && payload.killTargetId !== undefined) {
        const ok = await this.setDevilKillTarget(guild, playerId, payload.killTargetId || undefined);
        return ok ? { ok: true, stepResolved: false } : { ok: false, error: 'Target kill tidak valid.' };
      }
      return { ok: false, error: 'Langkah sedang jeda.' };
    }

    if (session.state.phase !== 'ROAMING_STEP') {
      return { ok: false, error: 'Pemilihan langkah hanya aktif saat fase Roaming.' };
    }

    const draft = this.getOrCreateDraft(guildId, playerId);
    if (!draft) {
      return { ok: false, error: 'Draft langkah tidak tersedia.' };
    }

    if (player.faction === 'EVIL') {
      if (payload.killTargetId !== undefined) {
        draft.killTargetId = payload.killTargetId || undefined;
      }
      if (payload.ignoreCorpse !== undefined) {
        draft.ignoreCorpse = payload.ignoreCorpse;
      }
      if (payload.gimmickTargetRoomId !== undefined) {
        draft.gimmickTargetRoomId = payload.gimmickTargetRoomId || undefined;
      }
      if (payload.stalkTargetId) {
        const res = await this.submitDevilStalkChoice(guild, playerId, payload.stalkTargetId);
        return res.ok ? res : { ok: false, error: 'Tidak dapat mengunci Buntuti.' };
      }
    } else if (payload.gimmickTargetPlayerId !== undefined) {
      draft.gimmickTargetPlayerId = payload.gimmickTargetPlayerId || undefined;
    }

    const res = await this.submitRoamingChoice(guild, playerId, payload.destinationRoomId);
    return res.ok ? res : { ok: false, error: 'Tujuan langkah tidak valid.' };
  }

  public async submitWebVote(
    guildId: string,
    voterId: string,
    targetId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const guild = this.guildCache.get(guildId);
    if (!guild) return { ok: false, error: 'Sesi belum aktif.' };
    const res = await this.registerDayVote(guild, voterId, targetId);
    return res.ok ? { ok: true } : { ok: false, error: 'Voting tidak tersedia saat ini.' };
  }

  public async toggleWebBriefingReady(
    guildId: string,
    playerId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const guild = this.guildCache.get(guildId);
    const session = this.sessions.get(guildId);
    if (!guild || !session || session.state.phase !== 'BRIEFING_MEETING') {
      return { ok: false, error: 'Fase briefing tidak aktif.' };
    }
    await this.toggleBriefingReady(guild, playerId);
    return { ok: true };
  }

  private playPhaseSfx(guildId: string, session: GuildSession, cue: SfxCue): void {
    if (!this.sound || !session.state.config.voiceSfxEnabled) return;
    this.sound.playCue(guildId, cue);
  }

  private connectAndPlaySfx(
    guild: Guild,
    voiceChannelId: string,
    session: GuildSession,
    cue: SfxCue
  ): void {
    if (!this.sound || !session.state.config.voiceSfxEnabled) return;
    void this.sound.joinChannel(guild, voiceChannelId).then((ok) => {
      if (ok) {
        this.playPhaseSfx(guild.id, session, cue);
      }
    });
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

  public getGraveyardThreadId(guildId: string): string | null {
    return this.threads.getGraveyardThreadId(guildId);
  }

  private sanitizeChatText(rawText: string): string {
    return rawText
      .replace(/@everyone/gi, '@\u200beveryone')
      .replace(/@here/gi, '@\u200bhere')
      .trim()
      .slice(0, 300);
  }

  private pushGraveyardChat(session: GuildSession, message: WebChatMessage): void {
    session.graveyardChat.push(message);
    if (session.graveyardChat.length > 60) {
      session.graveyardChat.splice(0, session.graveyardChat.length - 60);
    }
  }

  public async sendWebGraveyardChat(
    guildId: string,
    userId: string,
    rawText: string
  ): Promise<{ ok: boolean; error?: string }> {
    const session = this.sessions.get(guildId);
    if (!session || session.state.phase === 'LOBBY') {
      return { ok: false, error: 'Chat Arwah hanya tersedia saat permainan berjalan.' };
    }
    const player = session.state.players[userId];
    if (player && player.alive && !player.spectator) {
      return { ok: false, error: 'Chat Arwah hanya untuk pemain yang sudah gugur atau penonton.' };
    }
    const cleanText = this.sanitizeChatText(rawText);
    if (!cleanText) {
      return { ok: false, error: 'Pesan tidak boleh kosong.' };
    }
    const senderName = player?.displayName ?? userId;
    const senderAvatarUrl = session.avatarUrls.get(userId);
    const msg: WebChatMessage = {
      id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      channel: 'graveyard',
      senderId: userId,
      senderName,
      ...(senderAvatarUrl ? { senderAvatarUrl } : {}),
      source: 'pwa',
      text: cleanText,
      timestampMs: Date.now()
    };
    this.pushGraveyardChat(session, msg);
    this.emitWebEvent({ type: 'CHAT_MESSAGE', guildId, message: msg });
    await this.threads.sendGraveyardRelay(guildId, senderName, cleanText);
    return { ok: true };
  }

  public handleDiscordGraveyardMessage(
    guildId: string,
    payload: {
      authorId: string;
      authorName: string;
      authorAvatarUrl?: string;
      text: string;
    }
  ): void {
    const session = this.sessions.get(guildId);
    if (!session) return;
    const cleanText = this.sanitizeChatText(payload.text);
    if (!cleanText) return;
    if (payload.authorAvatarUrl) {
      session.avatarUrls.set(payload.authorId, payload.authorAvatarUrl);
    }
    const msg: WebChatMessage = {
      id: `dc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      channel: 'graveyard',
      senderId: payload.authorId,
      senderName: payload.authorName,
      ...(payload.authorAvatarUrl ? { senderAvatarUrl: payload.authorAvatarUrl } : {}),
      source: 'discord',
      text: cleanText,
      timestampMs: Date.now()
    };
    this.pushGraveyardChat(session, msg);
    this.emitWebEvent({ type: 'CHAT_MESSAGE', guildId, message: msg });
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

  private isManualDevTest(session: GuildSession): boolean {
    return session.devTest.enabled && session.devTest.pacingMode === 'manual';
  }

  public registerStepEphemeral(
    guildId: string,
    playerId: string,
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): void {
    const session = this.sessions.get(guildId);
    if (!session) return;
    const prev = session.stepEphemerals.get(playerId);
    if (prev && prev.interaction !== interaction && typeof prev.interaction.deleteReply === 'function') {
      void prev.interaction.deleteReply().catch(() => undefined);
    }
    session.stepEphemerals.set(playerId, { interaction, createdAtMs: Date.now() });
  }

  public registerPanelEphemeral(
    guildId: string,
    playerId: string,
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): void {
    const session = this.sessions.get(guildId);
    if (!session) return;
    const prev = session.panelEphemerals.get(playerId);
    if (prev && prev.interaction !== interaction && typeof prev.interaction.deleteReply === 'function') {
      void prev.interaction.deleteReply().catch(() => undefined);
    }
    session.panelEphemerals.set(playerId, { interaction, createdAtMs: Date.now() });
  }

  private clearAllEphemerals(session: GuildSession): void {
    for (const tracked of session.stepEphemerals.values()) {
      if (typeof tracked.interaction.deleteReply === 'function') {
        void tracked.interaction.deleteReply().catch(() => undefined);
      }
    }
    for (const tracked of session.panelEphemerals.values()) {
      if (typeof tracked.interaction.deleteReply === 'function') {
        void tracked.interaction.deleteReply().catch(() => undefined);
      }
    }
    session.stepEphemerals.clear();
    session.panelEphemerals.clear();
  }

  private async pushStepEphemerals(session: GuildSession): Promise<void> {
    const now = Date.now();
    const maxAgeMs = 14 * 60_000;
    const entries = [...session.stepEphemerals.entries()];
    await Promise.allSettled(
      entries.map(async ([playerId, tracked]) => {
        if (now - tracked.createdAtMs > maxAgeMs) {
          session.stepEphemerals.delete(playerId);
          return;
        }
        const payload = buildPersonalMapPayload(this.map, session, playerId);
        if (!payload) return;
        try {
          await tracked.interaction.editReply({
            content: payload.content ?? null,
            embeds: payload.embeds ?? [],
            files: payload.files,
            attachments: [],
            components: payload.components ?? []
          });
        } catch {
          if (typeof tracked.interaction.followUp === 'function') {
            await tracked.interaction
              .followUp({ ...payload, flags: MessageFlags.Ephemeral })
              .catch(() => undefined);
          }
        }
      })
    );
  }

  private schedulePhaseTimer(guild: Guild, session: GuildSession): void {
    this.clearTimer(session);
    if (this.isManualDevTest(session)) return;
    const phase = session.state.phase;
    let ms = 0;
    let callback: (() => void) | null = null;

    if (phase === 'BRIEFING_MEETING') {
      ms = session.state.config.briefingDurationSeconds * 1000;
      callback = () => void this.enterRoamingFromBriefingPhase(guild);
    } else if (phase === 'ROAMING_STEP') {
      ms = session.state.config.roamingStepDurationSeconds * 1000;
      callback = () => void this.resolveCurrentStep(guild);
    } else if (phase === 'ROAMING_PAUSE') {
      const isPreReturn =
        session.state.step >= session.state.config.roamingStepsPerCycle &&
        !hasFreshCorpseDiscoveryTrigger(session.state.lastStepResult?.corpseDiscoveries);
      ms = (isPreReturn
        ? session.state.config.returnPrepPauseSeconds
        : session.state.config.roamingStepPauseSeconds) * 1000;
      callback = () => void this.advanceFromPause(guild);
    } else if (phase === 'DAY_REPORT') {
      ms = session.state.config.dayReportDurationSeconds * 1000;
      callback = () => void this.transitionToDiscussionVote(guild);
    } else if (phase === 'DISCUSSION_VOTE') {
      ms = session.state.config.discussionVoteDurationSeconds * 1000;
      callback = () => void this.resolveVoteAndPause(guild);
    } else if (phase === 'VOTE_RESULT') {
      ms = session.state.config.voteResultDurationSeconds * 1000;
      callback = () => void this.startNextRoamingCycle(guild);
    }

    if (callback && ms > 0) {
      session.phaseEndsAtUnix = Math.floor((Date.now() + ms) / 1000);
      session.phaseTimer = setTimeout(callback, ms);
    }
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
        avatarUrls: new Map(),
        cycleStepResults: [],
        graveyardChat: [],
        drafts: new Map(),
        stepEphemerals: new Map(),
        panelEphemerals: new Map(),
        disconnectedPlayerIds: new Set(),
        devTest: createDefaultDevTestSettings(),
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
    this.guildCache.set(guild.id, guild);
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
          disconnectedPlayerIds: currentSession.disconnectedPlayerIds,
          devTest: currentSession.devTest,
          webServerEnabled: this.webServerEnabled
        });
      } while (session.refreshQueued);
    } finally {
      session.refreshRunning = false;
      const waiters = session.refreshWaiters.splice(0, session.refreshWaiters.length);
      for (const resolve of waiters) resolve();
    }
  }

  public async openOrResetLobby(
    guild: Guild,
    resetReason: 'reset' | 'stopped' = 'reset'
  ): Promise<void> {
    this.guildCache.set(guild.id, guild);
    const binding = this.store.get(guild.id);
    if (!binding) return;

    this.tokenStore.revokeGuild(guild.id);
    this.emitWebEvent({ type: 'SESSION_RESET', guildId: guild.id, reason: resetReason });

    const existing = this.sessions.get(guild.id);
    if (existing) {
      this.clearTimer(existing);
      this.clearAllEphemerals(existing);
      existing.renderCache.clear();
      existing.avatarCache.clear();
      existing.avatarUrls.clear();
      existing.cycleStepResults = [];
      existing.graveyardChat = [];
      existing.drafts.clear();
      existing.disconnectedPlayerIds.clear();
    }

    this.sound?.leaveChannel(guild.id);
    await this.threads.archiveAndReset(guild.id);
    await this.voice.unmuteAllInChannel(guild, binding.voiceChannelId);

    const prevConfig = existing?.state.config ?? createDefaultConfig();
    const prevDevTest: DevTestSettings = existing
      ? { ...existing.devTest }
      : createDefaultDevTestSettings();
    const seed = (Date.now() ^ 0x51a7c3e9) >>> 0;
    const session: GuildSession = {
      guildId: guild.id,
      state: createInitialGameState(prevConfig, this.map, seed),
      renderCache: new RoundRenderCache(),
      avatarCache: new AvatarCache(),
      avatarUrls: new Map(),
      cycleStepResults: [],
      graveyardChat: [],
      drafts: new Map(),
      stepEphemerals: new Map(),
      panelEphemerals: new Map(),
      disconnectedPlayerIds: new Set(),
      devTest: prevDevTest,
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

  private syncDevTestBots(session: GuildSession): void {
    if (session.state.phase !== 'LOBBY') return;

    if (!session.devTest.enabled) {
      for (const pid of [...session.state.playerOrder]) {
        if (session.state.players[pid]?.isBotAi) {
          session.state = unregisterPlayerInLobby(session.state, pid);
        }
      }
      return;
    }

    const maxSeats = Math.min(session.state.config.maxPlayers, session.devTest.targetTotalPlayers);
    const humanActiveCount = session.state.playerOrder.filter((id) => {
      const p = session.state.players[id];
      return p !== undefined && !p.spectator && !p.isBotAi;
    }).length;
    const desiredBots = Math.max(0, maxSeats - humanActiveCount);

    // Trim extra bots first
    const existingBotIds = session.state.playerOrder.filter((id) => session.state.players[id]?.isBotAi);
    while (existingBotIds.length > desiredBots) {
      const removeId = existingBotIds.pop()!;
      session.state = unregisterPlayerInLobby(session.state, removeId);
    }

    // Add missing bots using deterministic IDs and names
    let botIndex = 1;
    let currentBotCount = existingBotIds.length;
    while (currentBotCount < desiredBots && botIndex <= BOT_AI_NAMES.length) {
      const botId = createBotAiId(botIndex);
      if (!session.state.players[botId]) {
        const botName = BOT_AI_NAMES[botIndex - 1] ?? `Bot ${botIndex}`;
        session.state = registerPlayer(session.state, botId, botName, this.map.hubNodeId, false, true);
        currentBotCount += 1;
      }
      botIndex += 1;
    }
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
      if (typeof member.displayAvatarURL === 'function') {
        session.avatarUrls.set(member.id, member.displayAvatarURL({ extension: 'png', size: 64 }));
      }
    }
    for (const existingId of [...session.state.playerOrder]) {
      const player = session.state.players[existingId];
      if (!player || player.isBotAi) continue;
      if (session.devTest.enabled && inVcIds.size === 0) continue;
      if (!inVcIds.has(existingId)) {
        session.state = unregisterPlayerInLobby(session.state, existingId);
      }
    }
    this.syncDevTestBots(session);
    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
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
        if (typeof member.displayAvatarURL === 'function') {
          session.avatarUrls.set(member.id, member.displayAvatarURL({ extension: 'png', size: 64 }));
        }
        await this.voice.setMemberMuteSafe(member, false, 'Lockstep Lobby open mic');
      } else if (left) {
        session.state = unregisterPlayerInLobby(session.state, member.id);
      }
      if (session.devTest.enabled) {
        this.syncDevTestBots(session);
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
    if (session.devTest.enabled) {
      this.syncDevTestBots(session);
    }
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

  public async updateLobbySettings(guild: Guild, patch: Partial<GameConfig>): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'LOBBY') return;
    const wasWebEnabled = session.state.config.webCompanionEnabled;
    session.state = updateLobbyConfig(session.state, patch);
    if (wasWebEnabled && !session.state.config.webCompanionEnabled) {
      this.tokenStore.revokeGuild(guild.id);
      this.emitWebEvent({ type: 'SESSION_RESET', guildId: guild.id, reason: 'web_disabled' });
    } else {
      this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
    }
    await this.refreshDashboard(guild);
  }

  public async configureDevTest(
    guild: Guild,
    patch: Partial<DevTestSettings>,
    invoker?: { id: string; displayName: string }
  ): Promise<void> {
    const session = this.ensureSession(guild.id);
    if (session.state.phase !== 'LOBBY') return;

    session.devTest = {
      ...session.devTest,
      ...patch
    };

    if (session.devTest.enabled && invoker && !session.state.players[invoker.id]) {
      session.state = registerPlayer(
        session.state,
        invoker.id,
        invoker.displayName,
        this.map.hubNodeId,
        false,
        false
      );
    }

    this.syncDevTestBots(session);
    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
  }

  public async startMatch(guild: Guild): Promise<{ ok: boolean; error?: string }> {
    const binding = this.store.get(guild.id);
    const session = this.sessions.get(guild.id);
    if (!binding || !session) return { ok: false, error: 'Lobby belum aktif.' };
    if (session.state.phase !== 'LOBBY') return { ok: false, error: 'Game sudah berjalan.' };

    if (session.devTest.enabled) {
      this.syncDevTestBots(session);
    }

    const theme = getTheme(session.state.config.themeId);
    let roleOverrides: Record<string, RoleId> | undefined;
    if (session.devTest.enabled && session.devTest.humanRoleOverride !== 'random') {
      roleOverrides = {};
      for (const pid of session.state.playerOrder) {
        const p = session.state.players[pid];
        if (p && !p.spectator && !p.isBotAi) {
          roleOverrides[pid] = session.devTest.humanRoleOverride;
        }
      }
    }

    try {
      session.state = startGame(session.state, this.map, {
        normalTaskTemplates: theme.ui.normalTaskTemplates,
        highRiskTaskTemplates: theme.ui.highRiskTaskTemplates,
        roleOverrides
      });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Gagal memulai game.' };
    }

    if (session.devTest.enabled) {
      session.state = {
        ...session.state,
        readyToRoamIds: getBotBriefingReadyIds(session.state)
      };
    }

    session.drafts.clear();
    session.renderCache.clear();
    session.avatarCache.clear();
    session.cycleStepResults = [];
    session.graveyardChat = [];
    session.disconnectedPlayerIds.clear();

    // Pre-fetch Discord avatars ONCE at match start into RAM (skip virtual Bot AI players)
    const vcMembers = await this.voice.listVoiceMembers(guild, binding.voiceChannelId);
    const avatarEntries = vcMembers
      .filter((m) => {
        const p = session.state.players[m.id];
        return p !== undefined && !p.isBotAi && typeof m.displayAvatarURL === 'function';
      })
      .map((m) => ({
        playerId: m.id,
        avatarUrl: m.displayAvatarURL({ extension: 'png', size: 64 })
      }));
    for (const entry of avatarEntries) {
      session.avatarUrls.set(entry.playerId, entry.avatarUrl);
    }
    if (avatarEntries.length > 0) {
      await session.avatarCache.prefetchFromUrls(avatarEntries);
    }

    // Provision threads (Devil thread created when 2+ Devils exist total, including bots in Dev Test;
    // only human Devil IDs are passed to members.add())
    const dashboardCh = await guild.channels.fetch(binding.dashboardChannelId).catch(() => null);
    if (dashboardCh && dashboardCh.type === ChannelType.GuildText) {
      const allDevils = getAlivePlayers(session.state).filter((p) => p.faction === 'EVIL');
      const humanDevilIds = allDevils.filter((p) => !p.isBotAi).map((p) => p.id);
      await this.threads.provisionForMatch(dashboardCh, humanDevilIds, theme, allDevils.length);
      await this.threads.setEvilThreadLocked(guild.id, true);
    }

    // Pre-render Briefing Event Card AND Step-0 initial maps (Task room / Devil Radar) into RAM
    const allTasks = Object.values(session.state.cycleTasks);
    await session.renderCache.preRenderInitialCycleMaps(this.map, session.state, {
      themeTitle: theme.title,
      avatarCache: session.avatarCache,
      format: 'webp'
    });
    await session.renderCache.preRenderBriefingCard({
      cycle: session.state.cycle,
      activeTaskCount: allTasks.length,
      highRiskCount: allTasks.filter((t) => t.risk === 'high').length,
      themeTitle: theme.title
    });

    session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);
    this.connectAndPlaySfx(guild, binding.voiceChannelId, session, 'briefing');

    this.clearTimer(session);
    if (!this.isManualDevTest(session)) {
      this.schedulePhaseTimer(guild, session);
    }

    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
    return { ok: true };
  }

  public async toggleBriefingReady(guild: Guild, playerId: string): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning || session.state.phase !== 'BRIEFING_MEETING') return;

    session.state = toggleReadyToRoam(session.state, playerId);
    if (!this.isManualDevTest(session) && haveAllAliveReadyToRoam(session.state)) {
      await this.enterRoamingFromBriefingPhase(guild);
      return;
    }
    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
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
      await session.renderCache.preRenderInitialCycleMaps(this.map, session.state, {
        themeTitle: getTheme(session.state.config.themeId).title,
        avatarCache: session.avatarCache,
        format: 'webp'
      });
      await this.threads.setEvilThreadLocked(guild.id, false);
      session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);
      this.playPhaseSfx(guild.id, session, 'roaming_start');
      this.scheduleRoamingStepTimer(guild, session);
      await this.refreshDashboard(guild);
      this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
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
        killTargetId: existing?.killTargetId,
        stalkTargetId: existing?.stalkTargetId,
        ignoreCorpse: existing?.ignoreCorpse ?? false,
        gimmickTargetPlayerId: existing?.gimmickTargetPlayerId,
        gimmickTargetRoomId: existing?.gimmickTargetRoomId
      };
      session.drafts.set(playerId, draft);
    }
    return draft;
  }

  public async setDevilKillTarget(
    guild: Guild,
    devilId: string,
    targetId: string | undefined
  ): Promise<boolean> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning) return false;
    const devil = session.state.players[devilId];
    if (!devil || !devil.alive || devil.spectator || devil.faction !== 'EVIL') return false;

    if (session.state.phase === 'ROAMING_PAUSE') {
      session.state = submitPreReturnKillIntent(session.state, devilId, targetId, this.map);
      this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
      return true;
    }

    if (session.state.phase === 'ROAMING_STEP') {
      const draft = this.getOrCreateDraft(guild.id, devilId);
      if (!draft) return false;
      draft.killTargetId = targetId;
      if (session.state.stepIntents[devilId]) {
        session.state = submitStepIntent(
          session.state,
          {
            playerId: devilId,
            destinationRoomId: draft.destinationRoomId,
            killTargetId: draft.killTargetId,
            stalkTargetId: draft.stalkTargetId,
            ignoreCorpse: draft.ignoreCorpse,
            gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
            gimmickTargetRoomId: draft.gimmickTargetRoomId
          },
          this.map
        );
      }
      this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
      return true;
    }

    return false;
  }

  public async submitDevilStalkChoice(
    guild: Guild,
    devilId: string,
    targetId: string,
    interaction?: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<{ ok: boolean; stepResolved: boolean }> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning || session.state.phase !== 'ROAMING_STEP') {
      return { ok: false, stepResolved: false };
    }
    const devil = session.state.players[devilId];
    if (!devil || !devil.alive || devil.spectator || devil.faction !== 'EVIL') {
      return { ok: false, stepResolved: false };
    }
    const draft = this.getOrCreateDraft(guild.id, devilId);
    if (!draft) return { ok: false, stepResolved: false };

    draft.stalkTargetId = targetId;
    const intent: StepIntent = {
      playerId: devilId,
      destinationRoomId: draft.destinationRoomId,
      killTargetId: draft.killTargetId,
      stalkTargetId: draft.stalkTargetId,
      ignoreCorpse: draft.ignoreCorpse,
      gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
      gimmickTargetRoomId: draft.gimmickTargetRoomId
    };
    session.state = submitStepIntent(session.state, intent, this.map);
    if (interaction) {
      this.registerStepEphemeral(guild.id, devilId, interaction);
    }

    if (session.devTest.enabled && session.devTest.pacingMode === 'auto') {
      const aliveHumans = getAlivePlayers(session.state).filter((p) => !p.isBotAi);
      if (aliveHumans.length > 0 && aliveHumans.every((p) => session.state.stepIntents[p.id] !== undefined)) {
        const rng = createSeededRng(session.state.seedState);
        const botIntents = generateBotStepIntents(session.state, this.map, rng);
        session.state = { ...session.state, seedState: rng.getState() };
        for (const botIntent of Object.values(botIntents)) {
          session.state = submitStepIntent(session.state, botIntent, this.map);
        }
      }
    }

    if (!this.isManualDevTest(session) && haveAllAliveSubmittedStepIntents(session.state)) {
      await this.resolveCurrentStep(guild);
      return { ok: true, stepResolved: true };
    }

    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
    return { ok: true, stepResolved: false };
  }

  public async submitRoamingChoice(
    guild: Guild,
    playerId: string,
    destinationRoomId: string,
    interaction?: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<{ ok: boolean; stepResolved: boolean }> {
    const session = this.sessions.get(guild.id);
    if (!session || session.transitioning || session.state.phase !== 'ROAMING_STEP') {
      return { ok: false, stepResolved: false };
    }
    const draft = this.getOrCreateDraft(guild.id, playerId);
    if (!draft) return { ok: false, stepResolved: false };

    draft.destinationRoomId = destinationRoomId;
    draft.stalkTargetId = undefined; // Explicit dropdown destination clears 1-step stalk
    const intent: StepIntent = {
      playerId,
      destinationRoomId: draft.destinationRoomId,
      killTargetId: draft.killTargetId,
      stalkTargetId: undefined,
      ignoreCorpse: draft.ignoreCorpse,
      gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
      gimmickTargetRoomId: draft.gimmickTargetRoomId
    };
    session.state = submitStepIntent(session.state, intent, this.map);
    if (interaction) {
      this.registerStepEphemeral(guild.id, playerId, interaction);
    }

    if (session.devTest.enabled && session.devTest.pacingMode === 'auto') {
      const aliveHumans = getAlivePlayers(session.state).filter((p) => !p.isBotAi);
      const allHumansSubmitted =
        aliveHumans.length > 0 &&
        aliveHumans.every((p) => session.state.stepIntents[p.id] !== undefined);
      if (allHumansSubmitted) {
        const rng = createSeededRng(session.state.seedState);
        const botIntents = generateBotStepIntents(session.state, this.map, rng);
        session.state = { ...session.state, seedState: rng.getState() };
        for (const botIntent of Object.values(botIntents)) {
          session.state = submitStepIntent(session.state, botIntent, this.map);
        }
      }
    }

    if (!this.isManualDevTest(session) && haveAllAliveSubmittedStepIntents(session.state)) {
      await this.resolveCurrentStep(guild);
      return { ok: true, stepResolved: true };
    }

    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
    return { ok: true, stepResolved: false };
  }

  private scheduleRoamingStepTimer(guild: Guild, session: GuildSession): void {
    this.schedulePhaseTimer(guild, session);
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
            killTargetId: draft.killTargetId,
            stalkTargetId: draft.stalkTargetId,
            ignoreCorpse: draft.ignoreCorpse,
            gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
            gimmickTargetRoomId: draft.gimmickTargetRoomId
          },
          this.map
        );
      }

      if (session.devTest.enabled) {
        const rng = createSeededRng(session.state.seedState);
        const botIntents = generateBotStepIntents(session.state, this.map, rng);
        session.state = { ...session.state, seedState: rng.getState() };
        for (const botIntent of Object.values(botIntents)) {
          session.state = submitStepIntent(session.state, botIntent, this.map);
        }
      }

      const { state: nextState, stepResult } = resolveCurrentRoamingStep(session.state, this.map, {
        unknownSilhouetteLabel: theme.ui.unknownSilhouette
      });
      session.state = nextState;
      session.cycleStepResults.push(stepResult);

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
        const isBot = Boolean(session.state.players[kill.victimId]?.isBotAi);
        await this.threads.addEliminatedPlayer(guild.id, kill.victimId, kill.victimName, isBot);
      }

      if (session.state.phase === 'GAME_OVER') {
        await this.finalizeGameOver(guild, session, binding.voiceChannelId);
        return;
      }

      this.playPhaseSfx(guild.id, session, 'footstep');
      await this.pushStepEphemerals(session);

      if (!this.isManualDevTest(session)) {
        this.schedulePhaseTimer(guild, session);
      }
      await this.refreshDashboard(guild);
      this.emitWebEvent({ type: 'STEP_RESOLVED', guildId: guild.id, stepResult });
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
      const willEnterMeeting =
        hasFreshCorpseDiscoveryTrigger(session.state.lastStepResult?.corpseDiscoveries) ||
        session.state.step >= session.state.config.roamingStepsPerCycle;

      // Dev Test bots may trigger a Tick-0 pre-return kill before Forced Return
      if (willEnterMeeting && session.devTest.enabled) {
        const rng = createSeededRng(session.state.seedState);
        const preKills = generateBotPreReturnKillIntents(session.state, this.map, rng);
        session.state = { ...session.state, seedState: rng.getState() };
        for (const [dId, targetId] of Object.entries(preKills)) {
          session.state = submitPreReturnKillIntent(session.state, dId, targetId, this.map);
        }
      }

      const { state: nextState, enteredMeeting, cycleReport } = advanceFromRoamingPause(
        session.state,
        this.map,
        { unknownSilhouetteLabel: theme.ui.unknownSilhouette }
      );
      session.state = nextState;

      if (!enteredMeeting) {
        session.drafts.clear();
        this.playPhaseSfx(guild.id, session, 'roaming_step');
        this.scheduleRoamingStepTimer(guild, session);
        await this.refreshDashboard(guild);
        this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
        return;
      }

      // Notify pre-return kill victims / explicit witnesses / scream hearers immediately!
      if (cycleReport && cycleReport.forcedReturnResult.kills.length > 0) {
        session.cycleStepResults.push(cycleReport.forcedReturnResult);
        for (const kill of cycleReport.forcedReturnResult.kills) {
          const isBot = Boolean(session.state.players[kill.victimId]?.isBotAi);
          await this.threads.addEliminatedPlayer(guild.id, kill.victimId, kill.victimName, isBot);
        }
        const corpseNamesByRoom: Record<string, string> = {};
        for (const c of session.state.corpses) {
          if (c.discovered) corpseNamesByRoom[c.roomId] = c.victimName;
        }
        await session.renderCache.preRenderStep(
          this.map,
          cycleReport.forcedReturnResult,
          session.state.players,
          {
            themeTitle: theme.title,
            avatarCache: session.avatarCache,
            corpseNamesByRoom,
            format: 'webp'
          }
        );
        await this.pushStepEphemerals(session);
      }

      // Forced return complete -> Pre-render Corpse/Missing Event Card BEFORE unmuting!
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
      this.playPhaseSfx(
        guild.id,
        session,
        (cycleReport?.corpseDiscoveries.length ?? 0) > 0 ? 'corpse_found' : 'day_report'
      );

      if (!this.isManualDevTest(session)) {
        this.schedulePhaseTimer(guild, session);
      }
      await this.refreshDashboard(guild);
      if (cycleReport) {
        this.emitWebEvent({
          type: 'STEP_RESOLVED',
          guildId: guild.id,
          stepResult: cycleReport.forcedReturnResult
        });
      }
      this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
    } finally {
      session.transitioning = false;
    }
  }

  public async transitionToDiscussionVote(guild: Guild): Promise<void> {
    const session = this.sessions.get(guild.id);
    if (!session || session.state.phase !== 'DAY_REPORT') return;

    this.clearTimer(session);
    session.state = enterDiscussionVote(session.state);
    this.playPhaseSfx(guild.id, session, 'vote_open');

    if (!this.isManualDevTest(session)) {
      this.schedulePhaseTimer(guild, session);
    }
    await this.refreshDashboard(guild);
    this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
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

      let effectiveMajority = majorityReached;
      if (session.devTest.enabled && session.devTest.pacingMode === 'auto') {
        const aliveHumans = getAlivePlayers(session.state).filter((p) => !p.isBotAi);
        const allHumansVoted =
          aliveHumans.length > 0 &&
          aliveHumans.every((p) => session.state.votes[p.id] !== undefined);
        if (allHumansVoted) {
          const rng = createSeededRng(session.state.seedState);
          const botVotes = generateBotVotes(session.state, rng);
          session.state = { ...session.state, seedState: rng.getState() };
          for (const [bId, choice] of Object.entries(botVotes)) {
            const res = castVote(session.state, bId, choice);
            session.state = res.state;
            if (res.majorityReached) effectiveMajority = true;
          }
        }
      }

      if (!this.isManualDevTest(session) && effectiveMajority) {
        await this.resolveVoteAndPause(guild);
        return { ok: true, majorityReached: true };
      }

      await this.refreshDashboard(guild);
      this.emitWebEvent({ type: 'SESSION_UPDATED', guildId: guild.id });
      return { ok: true, majorityReached: effectiveMajority };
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
      if (session.devTest.enabled) {
        const rng = createSeededRng(session.state.seedState);
        const botVotes = generateBotVotes(session.state, rng);
        session.state = { ...session.state, seedState: rng.getState() };
        for (const [bId, choice] of Object.entries(botVotes)) {
          session.state = castVote(session.state, bId, choice).state;
        }
      }

      const theme = getTheme(session.state.config.themeId);
      const { state: nextState, resolution } = resolveDayVote(session.state);
      session.state = nextState;

      if (resolution.executedPlayerId && resolution.executedDisplayName) {
        const isBot = Boolean(session.state.players[resolution.executedPlayerId]?.isBotAi);
        await this.threads.addEliminatedPlayer(
          guild.id,
          resolution.executedPlayerId,
          resolution.executedDisplayName,
          isBot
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
      this.playPhaseSfx(guild.id, session, 'vote_verdict');

      if (!this.isManualDevTest(session)) {
        this.schedulePhaseTimer(guild, session);
      }
      await this.refreshDashboard(guild);
      this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
    } finally {
      session.transitioning = false;
    }
  }

  public async toggleDevTestPacing(guild: Guild): Promise<DevTestPacingMode | null> {
    const session = this.sessions.get(guild.id);
    if (!session || !session.devTest.enabled) return null;
    const nextMode: DevTestPacingMode =
      session.devTest.pacingMode === 'manual' ? 'auto' : 'manual';
    session.devTest.pacingMode = nextMode;

    if (nextMode === 'manual') {
      this.clearTimer(session);
    } else {
      this.schedulePhaseTimer(guild, session);
    }
    await this.refreshDashboard(guild);
    return nextMode;
  }

  public async advanceDevTestPhase(guild: Guild): Promise<{ ok: boolean; error?: string }> {
    const session = this.sessions.get(guild.id);
    if (!session) return { ok: false, error: 'Lobby belum aktif.' };
    if (!session.devTest.enabled) {
      return { ok: false, error: 'Mode Dev Test tidak aktif.' };
    }
    if (session.transitioning) {
      return { ok: false, error: 'Transisi fase sedang berjalan.' };
    }

    const phase = session.state.phase;
    if (phase === 'BRIEFING_MEETING') {
      await this.enterRoamingFromBriefingPhase(guild);
      return { ok: true };
    }

    if (phase === 'ROAMING_STEP') {
      const rng = createSeededRng(session.state.seedState);
      const botIntents = generateBotStepIntents(session.state, this.map, rng);
      session.state = {
        ...session.state,
        seedState: rng.getState()
      };
      for (const intent of Object.values(botIntents)) {
        session.state = submitStepIntent(session.state, intent, this.map);
      }
      await this.resolveCurrentStep(guild);
      return { ok: true };
    }

    if (phase === 'ROAMING_PAUSE') {
      await this.advanceFromPause(guild);
      return { ok: true };
    }

    if (phase === 'DAY_REPORT') {
      await this.transitionToDiscussionVote(guild);
      return { ok: true };
    }

    if (phase === 'DISCUSSION_VOTE') {
      const rng = createSeededRng(session.state.seedState);
      const botVotes = generateBotVotes(session.state, rng);
      session.state = {
        ...session.state,
        seedState: rng.getState()
      };
      for (const [voterId, choice] of Object.entries(botVotes)) {
        session.state = castVote(session.state, voterId, choice).state;
      }
      await this.resolveVoteAndPause(guild);
      return { ok: true };
    }

    if (phase === 'VOTE_RESULT') {
      await this.startNextRoamingCycle(guild);
      return { ok: true };
    }

    return { ok: false, error: `Tidak dapat memajukan fase dari ${phase}.` };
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
      session.cycleStepResults = [];
      session.renderCache.clear();
      await session.renderCache.preRenderInitialCycleMaps(this.map, session.state, {
        themeTitle: theme.title,
        avatarCache: session.avatarCache,
        format: 'webp'
      });
      await this.threads.setEvilThreadLocked(guild.id, false);
      session.lastMuteFailures = await this.voice.syncPhaseMutes(guild, binding.voiceChannelId, session.state);
      this.playPhaseSfx(guild.id, session, 'roaming_start');
      this.scheduleRoamingStepTimer(guild, session);
      await this.refreshDashboard(guild);
      this.emitWebEvent({ type: 'PHASE_CHANGED', guildId: guild.id });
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
    this.clearAllEphemerals(session);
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
      this.playPhaseSfx(
        guild.id,
        session,
        session.state.result.winnerFaction === 'GOOD' ? 'gameover_good' : 'gameover_evil'
      );
      this.sound?.scheduleLeave(guild.id, 4000);
    }
    session.lastMuteFailures = [];
    await this.voice.unmuteAllInChannel(guild, voiceChannelId);
    await this.threads.archiveAndReset(guild.id);
    await this.refreshDashboard(guild);

    this.emitWebEvent({ type: 'GAME_OVER', guildId: guild.id });
    this.tokenStore.revokeGuild(guild.id);

    if (session.state.result && this.onGameOverCallback) {
      this.onGameOverCallback(guild.id, session.state.result);
    }
  }

  public async stopSession(guild: Guild): Promise<void> {
    await this.openOrResetLobby(guild, 'stopped');
  }

  public async shutdownAll(client: Client): Promise<void> {
    this.sound?.leaveAll();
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
