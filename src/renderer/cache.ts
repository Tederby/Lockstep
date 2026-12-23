import type {
  CorpseDiscoveryEvent,
  GameResult,
  GameState,
  MapDefinition,
  MissingPlayerNotice,
  PlayerState,
  StepSimulationResult,
  VoteResolution
} from '../engine/types.js';
import {
  renderEvilTacticalMap,
  renderGoodPersonalMap,
  renderPublicMap,
  renderSpectatorOmniscientMap,
  type RenderMapOptions
} from './mapRenderer.js';
import {
  renderBriefingCard,
  renderCorpseEventCard,
  renderGameOverCard,
  renderPersonalEventCard,
  renderVoteVerdictCard,
  selectPersonalEventCardSpec
} from './eventCards.js';
import type { AvatarCache } from './avatarCache.js';

export const MAX_RECOMMENDED_BUFFER_BYTES = 450 * 1024; // 450 KB target for fast mobile loading
export const MAX_EVENT_CARD_BYTES = 100 * 1024; // 100 KB target for compact event cards

/**
 * Per-step in-memory RAM cache for pre-rendered 3-floor composite WebP folios and Event Cards.
 * Strictly enforces Discord's 3-second interaction deadline: zero rendering inside click handlers.
 */
export class RoundRenderCache {
  private cycleNumber: number | null = null;
  private stepNumber: number | null = null;
  private publicBuffer: Buffer | null = null;
  private spectatorBuffer: Buffer | null = null;
  private eventCardBuffer: Buffer | null = null;
  private playerBuffers = new Map<string, Buffer>();
  private playerCardBuffers = new Map<string, Buffer>();
  private format: 'webp' | 'png' = 'webp';

  public async preRenderStep(
    map: MapDefinition,
    simulation: StepSimulationResult,
    players: Record<string, PlayerState>,
    options: Omit<RenderMapOptions, 'playerDisplayName'> & { avatarCache?: AvatarCache } = {}
  ): Promise<void> {
    this.publicBuffer = null;
    this.spectatorBuffer = null;
    this.playerBuffers.clear();
    this.playerCardBuffers.clear();
    this.cycleNumber = simulation.cycle;
    this.stepNumber = simulation.step;
    this.format = options.format ?? 'webp';

    this.publicBuffer = await renderPublicMap(map, simulation.publicIntel, options);
    this.spectatorBuffer = await renderSpectatorOmniscientMap(map, simulation, players, options);

    for (const [playerId, goodIntel] of Object.entries(simulation.goodIntelByPlayer)) {
      const displayName = players[playerId]?.displayName ?? playerId;
      const buf = await renderGoodPersonalMap(map, goodIntel, {
        ...options,
        playerDisplayName: displayName
      });
      this.playerBuffers.set(playerId, buf);

      const cardSpec = selectPersonalEventCardSpec(map, simulation, playerId, options.themeTitle);
      if (cardSpec) {
        const cardBuf = await renderPersonalEventCard(cardSpec);
        this.playerCardBuffers.set(playerId, cardBuf);
      }
    }

    for (const [playerId, devilIntel] of Object.entries(simulation.devilIntelByPlayer)) {
      const displayName = players[playerId]?.displayName ?? playerId;
      const buf = await renderEvilTacticalMap(map, devilIntel, {
        ...options,
        playerDisplayName: displayName
      });
      this.playerBuffers.set(playerId, buf);

      const cardSpec = selectPersonalEventCardSpec(map, simulation, playerId, options.themeTitle);
      if (cardSpec) {
        const cardBuf = await renderPersonalEventCard(cardSpec);
        this.playerCardBuffers.set(playerId, cardBuf);
      }
    }
  }

  public async preRenderOverviewPublicMap(
    map: MapDefinition,
    params: {
      cycle: number;
      step: number;
      activeTaskCount: number;
      discoveredTkpRoomIds: string[];
      activeBlackoutNodeIds: string[];
      corpseNamesByRoom?: Record<string, string>;
      themeTitle?: string;
    }
  ): Promise<void> {
    this.format = 'webp';
    this.publicBuffer = await renderPublicMap(
      map,
      {
        cycle: params.cycle,
        step: params.step,
        isForcedReturn: false,
        discoveredTkpRoomIds: params.discoveredTkpRoomIds,
        activeBlackoutNodeIds: params.activeBlackoutNodeIds,
        activeTaskCount: params.activeTaskCount,
        corpseDiscoveries: [],
        missingNotices: [],
        abandonedAnomalies: []
      },
      { themeTitle: params.themeTitle, corpseNamesByRoom: params.corpseNamesByRoom, format: 'webp' }
    );
  }

  /**
   * Pre-renders Step-0 initial maps (Task room for Good, High-Risk Task Radar for Devil)
   * so players can inspect `🗺️ Buka Peta` during `BRIEFING_MEETING` and before Step 1.
   */
  public async preRenderInitialCycleMaps(
    map: MapDefinition,
    state: GameState,
    options: { themeTitle?: string; avatarCache?: AvatarCache; format?: 'webp' | 'png' } = {}
  ): Promise<void> {
    this.publicBuffer = null;
    this.spectatorBuffer = null;
    this.playerBuffers.clear();
    this.playerCardBuffers.clear();
    this.cycleNumber = state.cycle;
    this.stepNumber = 0;
    this.format = options.format ?? 'webp';

    const alivePlayers = state.playerOrder
      .map((id) => state.players[id]!)
      .filter((p) => p !== undefined && p.alive && !p.spectator);

    const activeTasks = Object.values(state.cycleTasks).filter(
      (t) => !t.completed && state.players[t.playerId]?.alive
    );
    const highRiskRoomIds = activeTasks
      .filter((t) => t.risk === 'high')
      .map((t) => t.roomId)
      .sort();
    const discoveredTkpRoomIds = state.corpses
      .filter((c) => c.discovered)
      .map((c) => c.roomId);

    const rosterBase = alivePlayers.map((p) => ({
      id: p.id,
      displayName: p.displayName
    }));

    this.publicBuffer = await renderPublicMap(
      map,
      {
        cycle: state.cycle,
        step: 0,
        isForcedReturn: false,
        discoveredTkpRoomIds,
        activeBlackoutNodeIds: state.activeBlackoutNodeIds,
        activeTaskCount: activeTasks.length,
        corpseDiscoveries: [],
        missingNotices: [],
        abandonedAnomalies: []
      },
      { ...options, initialPlayers: rosterBase }
    );

    for (const p of alivePlayers) {
      const initialPlayers = alivePlayers.map((ap) => ({
        id: ap.id,
        displayName: ap.displayName,
        isViewer: ap.id === p.id
      }));
      const dummyPath = {
        playerId: p.id,
        startRoomId: p.currentRoom,
        endRoomId: p.currentRoom,
        positions: [p.currentRoom]
      };
      if (p.faction === 'GOOD') {
        const buf = await renderGoodPersonalMap(
          map,
          {
            playerId: p.id,
            cycle: state.cycle,
            step: 0,
            isForcedReturn: false,
            path: dummyPath,
            sightings: [],
            currentTask: state.cycleTasks[p.id],
            activeBlackoutNodeIds: state.activeBlackoutNodeIds
          },
          { ...options, playerDisplayName: p.displayName, initialPlayers }
        );
        this.playerBuffers.set(p.id, buf);
      } else if (p.faction === 'EVIL') {
        const buf = await renderEvilTacticalMap(
          map,
          {
            playerId: p.id,
            cycle: state.cycle,
            step: 0,
            isForcedReturn: false,
            path: dummyPath,
            sightings: [],
            teammates: [],
            witnessAlerts: [],
            safeAlibiZones: { emptyNodeIds: [], emptyEdges: [] },
            highRiskTaskRoomIds: highRiskRoomIds,
            previousStepSoloRooms: [],
            activeBlackoutNodeIds: state.activeBlackoutNodeIds
          },
          { ...options, playerDisplayName: p.displayName, initialPlayers }
        );
        this.playerBuffers.set(p.id, buf);
      }
    }
  }

  public async preRenderBriefingCard(params: {
    cycle: number;
    activeTaskCount: number;
    highRiskCount: number;
    themeTitle?: string;
  }): Promise<void> {
    this.eventCardBuffer = await renderBriefingCard(params);
  }

  public async preRenderCorpseCard(params: {
    cycle: number;
    discoveries: readonly CorpseDiscoveryEvent[];
    missingNotices: readonly MissingPlayerNotice[];
    roomNameLookup: (roomId: string) => string;
    themeTitle?: string;
  }): Promise<void> {
    this.eventCardBuffer = await renderCorpseEventCard(params);
  }

  public async preRenderVoteVerdictCard(params: {
    cycle: number;
    resolution: VoteResolution;
    themeTitle?: string;
  }): Promise<void> {
    this.eventCardBuffer = await renderVoteVerdictCard(params);
  }

  public async preRenderGameOverCard(params: {
    result: GameResult;
    factionName: string;
    headline: string;
    subtext: string;
    themeTitle?: string;
  }): Promise<void> {
    this.eventCardBuffer = await renderGameOverCard(params);
  }

  public getFormat(): 'webp' | 'png' {
    return this.format;
  }

  public getCycle(): number | null {
    return this.cycleNumber;
  }

  public getStep(): number | null {
    return this.stepNumber;
  }

  public getPublicMap(): Buffer | null {
    return this.publicBuffer;
  }

  public getSpectatorMap(): Buffer | null {
    return this.spectatorBuffer;
  }

  public getEventCard(): Buffer | null {
    return this.eventCardBuffer;
  }

  public getPlayerMap(playerId: string): Buffer | null {
    return this.playerBuffers.get(playerId) ?? null;
  }

  public getPlayerCard(playerId: string): Buffer | null {
    return this.playerCardBuffers.get(playerId) ?? null;
  }

  public getCachedPlayerCount(): number {
    return this.playerBuffers.size;
  }

  public clear(): void {
    this.cycleNumber = null;
    this.stepNumber = null;
    this.publicBuffer = null;
    this.spectatorBuffer = null;
    this.eventCardBuffer = null;
    this.playerBuffers.clear();
    this.playerCardBuffers.clear();
  }
}
