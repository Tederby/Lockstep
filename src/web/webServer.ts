import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { listRoomGimmicks } from '../config/gimmicks.js';
import type { GameController, GameControllerWebEvent } from '../discord/gameController.js';
import type {
  ClientToServerMessage,
  ServerToClientMessage
} from './protocol.js';
import { projectSessionSnapshot, projectStepForPlayer } from './timelineProjector.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg'
};

interface AuthedSocketMeta {
  ws: WebSocket;
  token: string;
  guildId: string;
  userId: string;
  isAlive: boolean;
}

export interface LockstepWebServerOptions {
  controller: GameController;
  port?: number;
  host?: string;
  webDistDir?: string;
  assetsMapsDir?: string;
  heartbeatIntervalMs?: number;
}

function resolveAllowedOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  const rawList = process.env['ALLOWED_ORIGINS']?.trim();
  if (rawList) {
    const allowed = rawList.split(',').map((s) => s.trim()).filter(Boolean);
    if (allowed.includes('*')) return '*';
    if (allowed.includes(origin)) return origin;
    return null;
  }

  // Default policy: allow configured WEB_FRONTEND_URL, Vercel deployments, and localhost dev origins.
  const frontendUrl = process.env['WEB_FRONTEND_URL']?.trim();
  if (frontendUrl) {
    try {
      if (new URL(frontendUrl).origin === origin) return origin;
    } catch {
      // ignore invalid env
    }
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.vercel.app')
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function buildCorsHeaders(req: IncomingMessage): Record<string, string> {
  const allowed = resolveAllowedOrigin(req.headers.origin);
  if (!allowed) return {};
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin'
  };
}

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  cacheControl = 'no-store'
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    'Content-Length': Buffer.byteLength(payload),
    ...buildCorsHeaders(req)
  });
  res.end(payload);
}

function safeResolveSubpath(baseDir: string, urlPath: string): string | null {
  const decoded = decodeURIComponent(urlPath.split('?')[0] ?? '');
  const cleanRel = decoded.replace(/^\/+/, '');
  const candidate = resolve(baseDir, normalize(cleanRel));
  const baseWithSep = baseDir.endsWith(sep) ? baseDir : `${baseDir}${sep}`;
  if (candidate !== baseDir && !candidate.startsWith(baseWithSep)) {
    return null;
  }
  return candidate;
}

function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  cacheControl: string
): boolean {
  if (!existsSync(filePath)) return false;
  let stats;
  try {
    stats = statSync(filePath);
  } catch {
    return false;
  }
  if (!stats.isFile()) return false;

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const buf = readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Content-Length': buf.length,
    ...buildCorsHeaders(req)
  });
  res.end(buf);
  return true;
}

/**
 * Lightweight same-port HTTP + WebSocket server for Lockstep Web Companion.
 * Serves built `web/dist/`, cached `/assets/maps/*`, `/api/map`, and `WS /ws?t=<token>`
 * inside the same Node.js process as the Discord bot so `cloudflared tunnel --url http://localhost:3000`
 * works out of the box with zero CORS configuration.
 */
export class LockstepWebServer {
  private readonly controller: GameController;
  private readonly port: number;
  private readonly host: string | undefined;
  private readonly webDistDir: string;
  private readonly assetsMapsDir: string;
  private readonly heartbeatIntervalMs: number;

  private readonly server: Server;
  private readonly wss: WebSocketServer;
  private readonly socketsByGuild = new Map<string, Set<AuthedSocketMeta>>();
  private readonly allSockets = new Set<AuthedSocketMeta>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private unsubscribeController: (() => void) | null = null;

  constructor(options: LockstepWebServerOptions) {
    this.controller = options.controller;
    this.port = options.port ?? Number(process.env['WEB_PORT'] ?? '3000');
    this.host = options.host;
    this.webDistDir = options.webDistDir ?? resolve(process.cwd(), 'web', 'dist');
    this.assetsMapsDir = options.assetsMapsDir ?? resolve(process.cwd(), 'assets', 'maps');
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;

    this.server = createServer((req, res) => this.handleHttpRequest(req, res));
    this.wss = new WebSocketServer({ noServer: true });

    this.server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });

    this.unsubscribeController = this.controller.onWebEvent((event) => {
      this.handleControllerEvent(event);
    });
  }

  public getPort(): number {
    const addr = this.server.address();
    if (addr && typeof addr === 'object') {
      return addr.port;
    }
    return this.port;
  }

  public async start(): Promise<void> {
    await new Promise<void>((resolveListen, rejectListen) => {
      this.server.once('error', rejectListen);
      const onListening = () => {
        this.server.off('error', rejectListen);
        resolveListen();
      };
      if (this.host) {
        this.server.listen(this.port, this.host, onListening);
      } else {
        this.server.listen(this.port, onListening);
      }
    });

    this.heartbeatTimer = setInterval(() => {
      this.controller.tokenStore.pruneExpired();
      for (const meta of this.allSockets) {
        if (!meta.isAlive) {
          meta.ws.terminate();
          continue;
        }
        meta.isAlive = false;
        if (meta.ws.readyState === WebSocket.OPEN) {
          meta.ws.ping();
        }
      }
    }, this.heartbeatIntervalMs);

    const displayHost = this.host ?? 'localhost (dual-stack)';
    console.log(
      `[web] Lockstep Web Companion listening on http://${displayHost}:${this.getPort()} (WS /ws)`
    );
  }

  public async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubscribeController) {
      this.unsubscribeController();
      this.unsubscribeController = null;
    }
    for (const meta of this.allSockets) {
      try {
        meta.ws.close(1001, 'Server shutting down');
      } catch {
        // ignore close race
      }
    }
    this.allSockets.clear();
    this.socketsByGuild.clear();

    await new Promise<void>((resolveClose) => {
      this.wss.close(() => {
        if (!this.server.listening) {
          resolveClose();
          return;
        }
        this.server.close(() => resolveClose());
      });
    });
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204, buildCorsHeaders(req));
      res.end();
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(req, res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const rawUrl = req.url ?? '/';
    const urlPath = rawUrl.split('?')[0] ?? '/';

    if (urlPath === '/api/health') {
      sendJson(req, res, 200, { ok: true, clients: this.allSockets.size });
      return;
    }

    if (urlPath === '/api/map') {
      sendJson(
        req,
        res,
        200,
        {
          map: this.controller.map,
          gimmicks: listRoomGimmicks()
        },
        'public, max-age=300'
      );
      return;
    }

    if (urlPath.startsWith('/assets/maps/')) {
      const rel = urlPath.slice('/assets/maps/'.length);
      const target = safeResolveSubpath(this.assetsMapsDir, rel);
      if (target && serveStaticFile(req, res, target, 'public, max-age=86400')) {
        return;
      }
      sendJson(req, res, 404, { error: 'Map asset not found' });
      return;
    }

    // Serve built frontend static files from web/dist/
    if (existsSync(this.webDistDir)) {
      const requested = urlPath === '/' ? 'index.html' : urlPath;
      const target = safeResolveSubpath(this.webDistDir, requested);
      const isHashedAsset = urlPath.startsWith('/assets/');
      if (
        target &&
        serveStaticFile(
          req,
          res,
          target,
          isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache'
        )
      ) {
        return;
      }

      // SPA fallback to web/dist/index.html for non-API/non-asset paths
      if (!urlPath.startsWith('/api/') && !urlPath.startsWith('/assets/')) {
        const indexHtml = resolve(this.webDistDir, 'index.html');
        if (serveStaticFile(req, res, indexHtml, 'no-cache')) {
          return;
        }
      }
    }

    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Lockstep Web Companion frontend not built yet. Run `npm run web:build`.');
  }

  private handleUpgrade(
    req: IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer
  ): void {
    const rawUrl = req.url ?? '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, 'http://localhost');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (parsed.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = parsed.searchParams.get('t') ?? '';
    const record = this.controller.tokenStore.validate(token);
    if (!record) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!this.controller.isWebCompanionActive(record.guildId)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.attachClient(ws, record.token, record.guildId, record.userId);
    });
  }

  private attachClient(ws: WebSocket, token: string, guildId: string, userId: string): void {
    const meta: AuthedSocketMeta = {
      ws,
      token,
      guildId,
      userId,
      isAlive: true
    };
    this.allSockets.add(meta);
    let set = this.socketsByGuild.get(guildId);
    if (!set) {
      set = new Set();
      this.socketsByGuild.set(guildId, set);
    }
    set.add(meta);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', (data) => {
      void this.handleClientMessage(meta, data.toString());
    });

    ws.on('close', () => {
      this.detachClient(meta);
    });

    ws.on('error', () => {
      this.detachClient(meta);
    });

    // Push initial strictly projected snapshot for this viewer
    const session = this.controller.getSession(guildId);
    if (!session) {
      this.send(meta, {
        type: 'ERROR',
        code: 'NO_ACTIVE_SESSION',
        message: 'Belum ada sesi Lockstep aktif di server Discord ini.'
      });
      return;
    }

    const snapshot = projectSessionSnapshot(this.controller.map, session.state, userId, {
      guildId,
      phaseEndsAtUnix: session.phaseEndsAtUnix,
      isManualDevTest: session.devTest.enabled && session.devTest.pacingMode === 'manual',
      avatarUrls: session.avatarUrls,
      cycleStepResults: session.cycleStepResults,
      draft: session.drafts.get(userId)
    });
    this.send(meta, { type: 'SESSION_SNAPSHOT', payload: snapshot });

    const player = session.state.players[userId];
    if ((!player || !player.alive || player.spectator) && session.graveyardChat.length > 0) {
      this.send(meta, { type: 'CHAT_HISTORY', payload: session.graveyardChat });
    }
  }

  private detachClient(meta: AuthedSocketMeta): void {
    this.allSockets.delete(meta);
    const set = this.socketsByGuild.get(meta.guildId);
    if (set) {
      set.delete(meta);
      if (set.size === 0) {
        this.socketsByGuild.delete(meta.guildId);
      }
    }
  }

  private send(meta: AuthedSocketMeta, msg: ServerToClientMessage): void {
    if (meta.ws.readyState !== WebSocket.OPEN) return;
    meta.ws.send(JSON.stringify(msg));
  }

  private async handleClientMessage(meta: AuthedSocketMeta, raw: string): Promise<void> {
    let msg: ClientToServerMessage;
    try {
      msg = JSON.parse(raw) as ClientToServerMessage;
    } catch {
      this.send(meta, { type: 'ERROR', code: 'INVALID_JSON', message: 'Payload JSON tidak valid.' });
      return;
    }

    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      this.send(meta, { type: 'ERROR', code: 'INVALID_MESSAGE', message: 'Format pesan tidak dikenali.' });
      return;
    }

    // Re-validate token on every mutating action
    if (msg.type !== 'PING' && !this.controller.tokenStore.validate(meta.token)) {
      this.send(meta, {
        type: 'ERROR',
        code: 'TOKEN_EXPIRED',
        message: 'Sesi tautan sudah kedaluwarsa. Klik 🌐 Buka Papan Web di Discord untuk tautan baru.'
      });
      meta.ws.close(4001, 'Token expired');
      return;
    }

    if (msg.type === 'PING') {
      meta.isAlive = true;
      this.send(meta, { type: 'PONG', serverTimeMs: Date.now() });
      return;
    }

    if (msg.type === 'SUBMIT_STEP_INTENT') {
      const res = await this.controller.submitWebStepIntent(meta.guildId, meta.userId, {
        destinationRoomId: msg.destinationRoomId,
        killTargetId: msg.killTargetId,
        stalkTargetId: msg.stalkTargetId,
        ignoreCorpse: msg.ignoreCorpse,
        gimmickTargetPlayerId: msg.gimmickTargetPlayerId,
        gimmickTargetRoomId: msg.gimmickTargetRoomId
      });
      if (!res.ok) {
        this.send(meta, {
          type: 'ERROR',
          code: 'INTENT_REJECTED',
          message: res.error ?? 'Langkah tidak dapat dikunci saat ini.'
        });
      }
      return;
    }

    if (msg.type === 'CAST_VOTE') {
      const res = await this.controller.submitWebVote(meta.guildId, meta.userId, msg.targetId);
      if (!res.ok) {
        this.send(meta, {
          type: 'ERROR',
          code: 'VOTE_REJECTED',
          message: res.error ?? 'Voting tidak dapat diproses saat ini.'
        });
      }
      return;
    }

    if (msg.type === 'TOGGLE_BRIEFING_READY') {
      const res = await this.controller.toggleWebBriefingReady(meta.guildId, meta.userId);
      if (!res.ok) {
        this.send(meta, {
          type: 'ERROR',
          code: 'READY_REJECTED',
          message: res.error ?? 'Tidak bisa mengubah status siap saat ini.'
        });
      }
      return;
    }

    if (msg.type === 'SEND_CHAT' && msg.channel === 'graveyard') {
      const res = await this.controller.sendWebGraveyardChat(meta.guildId, meta.userId, msg.text);
      if (!res.ok) {
        this.send(meta, {
          type: 'ERROR',
          code: 'CHAT_REJECTED',
          message: res.error ?? 'Pesan tidak dapat dikirim saat ini.'
        });
      }
    }
  }

  private handleControllerEvent(event: GameControllerWebEvent): void {
    const guildSockets = this.socketsByGuild.get(event.guildId);
    if (!guildSockets || guildSockets.size === 0) return;

    const session = this.controller.getSession(event.guildId);

    if (event.type === 'SESSION_RESET') {
      const message =
        event.reason === 'web_disabled'
          ? 'Host mematikan Mode Papan Web (PWA) untuk match ini. Lanjutkan bermain lewat Discord #papan-kontrol.'
          : event.reason === 'stopped'
            ? 'Permainan dihentikan oleh Host / Admin. Klik 🌐 Buka Papan Web lagi di Discord saat sesi baru dimulai.'
            : 'Lobby di-reset. Klik 🌐 Buka Papan Web lagi di Discord untuk masuk sesi baru.';
      for (const meta of [...guildSockets]) {
        this.send(meta, {
          type: 'SESSION_STOPPED',
          reason: event.reason,
          message
        });
        meta.ws.close(4002, 'Session reset');
      }
      return;
    }

    if (!session) return;

    if (event.type === 'CHAT_MESSAGE') {
      for (const meta of guildSockets) {
        const player = session.state.players[meta.userId];
        if (player && player.alive && !player.spectator) continue;
        this.send(meta, { type: 'CHAT_MESSAGE', payload: event.message });
      }
      return;
    }

    const isManualDevTest = session.devTest.enabled && session.devTest.pacingMode === 'manual';

    if (event.type === 'STEP_RESOLVED') {
      for (const meta of guildSockets) {
        const projected = projectStepForPlayer(
          this.controller.map,
          session.state,
          event.stepResult,
          meta.userId,
          {
            guildId: event.guildId,
            phaseEndsAtUnix: session.phaseEndsAtUnix,
            isManualDevTest,
            avatarUrls: session.avatarUrls,
            cycleStepResults: session.cycleStepResults,
            draft: session.drafts.get(meta.userId)
          }
        );
        this.send(meta, { type: 'STEP_PLAYBACK_TIMELINE', payload: projected.timeline });
        this.send(meta, { type: 'STEP_FINALIZED', payload: projected.finalized });
      }
      return;
    }

    if (event.type === 'PHASE_CHANGED' || event.type === 'GAME_OVER') {
      for (const meta of guildSockets) {
        const snapshot = projectSessionSnapshot(this.controller.map, session.state, meta.userId, {
          guildId: event.guildId,
          phaseEndsAtUnix: session.phaseEndsAtUnix,
          isManualDevTest,
          avatarUrls: session.avatarUrls,
          cycleStepResults: session.cycleStepResults,
          draft: session.drafts.get(meta.userId)
        });
        this.send(meta, {
          type: 'PHASE_CHANGED',
          payload: {
            phase: session.state.phase,
            cycle: session.state.cycle,
            step: session.state.step,
            maxSteps: session.state.config.roamingStepsPerCycle,
            ...(session.phaseEndsAtUnix !== undefined
              ? { phaseEndsAtUnix: session.phaseEndsAtUnix }
              : {}),
            snapshot
          }
        });
      }
      return;
    }

    if (event.type === 'SESSION_UPDATED') {
      for (const meta of guildSockets) {
        const snapshot = projectSessionSnapshot(this.controller.map, session.state, meta.userId, {
          guildId: event.guildId,
          phaseEndsAtUnix: session.phaseEndsAtUnix,
          isManualDevTest,
          avatarUrls: session.avatarUrls,
          cycleStepResults: session.cycleStepResults,
          draft: session.drafts.get(meta.userId)
        });
        this.send(meta, { type: 'SESSION_SNAPSHOT', payload: snapshot });
      }
    }
  }
}
