import type { MapDefinition, NightSimulationResult, PlayerState } from '../engine/types.js';
import {
  renderEvilTacticalMap,
  renderGoodPersonalMap,
  renderPublicMap,
  type RenderMapOptions
} from './mapRenderer.js';

export const MAX_RECOMMENDED_BUFFER_BYTES = 450 * 1024; // 450 KB target for fast mobile loading

/**
 * Per-round in-memory RAM cache for pre-rendered PNG buffers.
 * Enforces the Discord 3-second interaction latency invariant:
 * ALL buffers are generated during the Night -> Day transition and served directly from RAM.
 */
export class RoundRenderCache {
  private roundNumber: number | null = null;
  private publicBuffer: Buffer | null = null;
  private playerBuffers = new Map<string, Buffer>();

  public async preRenderRound(
    map: MapDefinition,
    simulation: NightSimulationResult,
    players: Record<string, PlayerState>,
    options: Omit<RenderMapOptions, 'playerDisplayName'> = {}
  ): Promise<void> {
    this.clear();
    this.roundNumber = simulation.round;

    const tasks: Array<Promise<void>> = [];

    tasks.push(
      renderPublicMap(map, simulation.publicIntel, options).then((buf) => {
        this.publicBuffer = buf;
      })
    );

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

    for (const [playerId, evilIntel] of Object.entries(simulation.evilIntelByPlayer)) {
      const displayName = players[playerId]?.displayName ?? playerId;
      tasks.push(
        renderEvilTacticalMap(map, evilIntel, { ...options, playerDisplayName: displayName }).then(
          (buf) => {
            this.playerBuffers.set(playerId, buf);
          }
        )
      );
    }

    await Promise.all(tasks);
  }

  public getRound(): number | null {
    return this.roundNumber;
  }

  public getPublicMap(): Buffer | null {
    return this.publicBuffer;
  }

  public getPlayerMap(playerId: string): Buffer | null {
    return this.playerBuffers.get(playerId) ?? null;
  }

  public getCachedPlayerCount(): number {
    return this.playerBuffers.size;
  }

  public clear(): void {
    this.roundNumber = null;
    this.publicBuffer = null;
    this.playerBuffers.clear();
  }
}
