import type {
  MapCatalogResponse,
  ServerToClientMessage,
  SubmitStepIntentInput
} from '../types/protocol';
import type { ClientSessionAdapter, SessionAdapterEvents } from './sessionAdapter';

function resolveApiBaseUrl(explicitApiUrl?: string): string {
  const candidate =
    explicitApiUrl?.trim() ||
    import.meta.env.VITE_API_URL?.trim() ||
    window.location.origin;
  try {
    const parsed = new URL(candidate, window.location.origin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // fallback to same-origin
  }
  return window.location.origin;
}

/**
 * Live WebSocket session adapter authenticating via `?t=<token>` against either
 * a same-origin local server or a cross-origin Cloudflare Tunnel backend (`?api=<url>` / `VITE_API_URL`)
 * when the frontend is hosted on Vercel.
 */
export class WebSocketSessionAdapter implements ClientSessionAdapter {
  public readonly mode = 'live' as const;
  public readonly assetBaseUrl: string;
  private readonly apiBaseUrl: string;
  private ws: WebSocket | null = null;
  private events: SessionAdapterEvents | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private closedManually = false;
  private reconnectAttempt = 0;

  constructor(private readonly token: string, explicitApiUrl?: string) {
    this.apiBaseUrl = resolveApiBaseUrl(explicitApiUrl);
    // Floorplans are bundled into Vercel `dist/assets/maps/` as well; use relative `.` when hosted on Vercel CDN
    // or fallback cleanly to same-origin/backend.
    this.assetBaseUrl = '.';
  }

  public getApiBaseUrl(): string {
    return this.apiBaseUrl;
  }

  public async loadMapCatalog(): Promise<MapCatalogResponse> {
    const res = await fetch(`${this.apiBaseUrl}/api/map`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Gagal memuat denah (/api/map): HTTP ${res.status}`);
    }
    return (await res.json()) as MapCatalogResponse;
  }

  public async connect(events: SessionAdapterEvents): Promise<void> {
    this.events = events;
    this.closedManually = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (!this.events) return;
    this.cleanupTimers();

    const parsedApi = new URL(this.apiBaseUrl);
    const proto = parsedApi.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${parsedApi.host}/ws?t=${encodeURIComponent(this.token)}`;
    this.events.onStatus(this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.addEventListener('open', () => {
      this.reconnectAttempt = 0;
      this.events?.onStatus('live', 'Terhubung');
      this.pingTimer = window.setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'PING', clientTimeMs: Date.now() }));
        }
      }, 20_000);
    });

    socket.addEventListener('message', (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as ServerToClientMessage;
        if (parsed.type === 'SESSION_STOPPED') {
          this.closedManually = true;
          this.cleanupTimers();
          this.events?.onStatus('error', 'Sesi dihentikan');
        }
        this.events?.onMessage(parsed);
      } catch {
        // ignore malformed frames
      }
    });

    socket.addEventListener('close', (ev) => {
      this.cleanupTimers();
      if (this.closedManually) return;
      if (ev.code === 4001 || ev.code === 4002) {
        this.events?.onStatus('error', 'Tautan kedaluwarsa — buka ulang dari Discord');
        return;
      }
      this.reconnectAttempt += 1;
      const delayMs = Math.min(10_000, 1000 * Math.pow(1.6, this.reconnectAttempt - 1));
      this.events?.onStatus('reconnecting', 'Menghubungkan ulang...');
      this.reconnectTimer = window.setTimeout(() => this.openSocket(), delayMs);
    });

    socket.addEventListener('error', () => {
      // close handler triggers reconnect
    });
  }

  private cleanupTimers(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  public disconnect(): void {
    this.closedManually = true;
    this.cleanupTimers();
    this.ws?.close(1000, 'Client disconnect');
    this.ws = null;
  }

  private sendJson(payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  public submitStepIntent(input: SubmitStepIntentInput): void {
    this.sendJson({
      type: 'SUBMIT_STEP_INTENT',
      ...input
    });
  }

  public castVote(targetId: string): void {
    this.sendJson({
      type: 'CAST_VOTE',
      targetId
    });
  }

  public toggleBriefingReady(): void {
    this.sendJson({ type: 'TOGGLE_BRIEFING_READY' });
  }

  public sendGraveyardChat(text: string): void {
    this.sendJson({
      type: 'SEND_CHAT',
      channel: 'graveyard',
      text
    });
  }
}
