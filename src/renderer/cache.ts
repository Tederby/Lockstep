import type {
  CorpseDiscoveryEvent,
  GameResult,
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
  renderVoteVerdictCard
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
    this.cycleNumber = simulation.cycle;
    this.stepNumber = simulation.step;
    this.format = options.format ?? 'webp';

    const tasks: Array<Promise<void>> = [
      renderPublicMap(map, simulation.publicIntel, options).then((buf) => {
        this.publicBuffer = buf;
      }),
      renderSpectatorOmniscientMap(map, simulation, players, options).then((buf) => {
        this.spectatorBuffer = buf;
      })
    ];

    for (const [playerId, goodIntel] of Object.entries(simulation.goodIntelByPlayer)) {
      const displayName = players[playerId]?.displayName ?? playerId;
      tasks.push(
        renderGoodPersonalMap(map, goodIntel, { ...options, playerDisplayName: displayName }).then(
          (buf) => {
            this.playerBuffers.set(playerId, buf);
          }
        )
      );
    }

    for (const [playerId, devilIntel] of Object.entries(simulation.devilIntelByPlayer)) {
      const displayName = players[playerId]?.displayName ?? playerId;
      tasks.push(
        renderEvilTacticalMap(map, devilIntel, { ...options, playerDisplayName: displayName }).then(
          (buf) => {
            this.playerBuffers.set(playerId, buf);
          }
        )
      );
    }

    await Promise.all(tasks);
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
  }
}
