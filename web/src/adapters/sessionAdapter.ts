import type {
  MapCatalogResponse,
  ServerToClientMessage,
  SubmitStepIntentInput
} from '../types/protocol';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'mock' | 'error';

export interface SessionAdapterEvents {
  onStatus: (status: ConnectionStatus, detail?: string) => void;
  onMessage: (msg: ServerToClientMessage) => void;
}

/**
 * Transport & auth abstraction isolating the Lockstep board UI from the underlying
 * session source. Designed so `@discord/embedded-app-sdk` OAuth2 (Discord Activities)
 * can plug in later without rewriting any board rendering or UX logic.
 */
export interface ClientSessionAdapter {
  readonly mode: 'live' | 'mock';
  /** Base URL for floorplan map assets ('.' for same-origin/Vercel CDN or backend tunnel origin). */
  readonly assetBaseUrl: string;
  getApiBaseUrl?(): string;
  loadMapCatalog(): Promise<MapCatalogResponse>;
  connect(events: SessionAdapterEvents): Promise<void>;
  disconnect(): void;
  submitStepIntent(input: SubmitStepIntentInput): void;
  castVote(targetId: string): void;
  toggleBriefingReady(): void;
  sendGraveyardChat(text: string): void;
  /** Optional mock-only helpers for standalone dev preview. */
  toggleMockRole?(): void;
  resetMockMatch?(): void;
  advanceMockCycle?(): void;
}
