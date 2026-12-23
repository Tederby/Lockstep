import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelType, type Guild } from 'discord.js';
import WebSocket from 'ws';
import { DashboardManager } from '../../src/discord/dashboardManager.js';
import { GameController } from '../../src/discord/gameController.js';
import type { GuildBinding, GuildStore } from '../../src/discord/guildStore.js';
import type { PrivateThreadManager } from '../../src/discord/threadManager.js';
import type { VoiceManager } from '../../src/discord/voiceManager.js';
import { RoundRenderCache } from '../../src/renderer/cache.js';
import type { ServerToClientMessage } from '../../src/web/protocol.js';
import { LockstepWebServer } from '../../src/web/webServer.js';

function createHarness() {
  const binding: GuildBinding = {
    guildId: 'g1',
    categoryId: 'cat1',
    voiceChannelId: 'vc1',
    dashboardChannelId: 'dash1'
  };
  const store = {
    get: vi.fn(() => binding),
    set: vi.fn(),
    patch: vi.fn((_gid: string, partial: Partial<GuildBinding>) => {
      Object.assign(binding, partial);
      return binding;
    }),
    listAll: vi.fn(() => [binding])
  } as unknown as GuildStore;

  const dashboard = new DashboardManager(store);
  vi.spyOn(dashboard, 'upsertDashboard').mockResolvedValue(null);

  const vcMembers = ['u1', 'u2', 'u3', 'u4'].map((id, idx) => ({
    id,
    displayName: `P${idx + 1}`,
    user: { bot: false, tag: `P${idx + 1}#0001` },
    voice: { channelId: 'vc1', serverMute: false, setMute: vi.fn(async () => undefined) }
  }));

  const voice = {
    listVoiceMembers: vi.fn(async () => vcMembers),
    setMemberMuteSafe: vi.fn(async () => true),
    syncPhaseMutes: vi.fn(async () => []),
    unmuteAllInChannel: vi.fn(async () => undefined)
  } as unknown as VoiceManager;

  const threads = {
    provisionForMatch: vi.fn(async () => ({ evilThread: null, graveyardThread: null })),
    getEvilThreadId: vi.fn(() => null),
    getGraveyardThreadId: vi.fn(() => 'thread_grave_1'),
    sendGraveyardRelay: vi.fn(async () => true),
    setEvilThreadLocked: vi.fn(async () => undefined),
    addEliminatedPlayer: vi.fn(async () => undefined),
    archiveAndReset: vi.fn(async () => undefined)
  } as unknown as PrivateThreadManager;

  const guild = {
    id: 'g1',
    channels: { fetch: vi.fn(async () => ({ id: 'dash1', type: ChannelType.GuildText })) }
  } as unknown as Guild;

  const controller = new GameController(store, dashboard, voice, threads);
  const webServer = new LockstepWebServer({
    controller,
    port: 0,
    host: '127.0.0.1',
    heartbeatIntervalMs: 60_000
  });

  return { controller, webServer, guild, threads };
}

function waitForUpgradeError(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? null);
      res.resume();
    });
    ws.once('open', () => {
      ws.close();
      resolve(101);
    });
    ws.once('error', () => {
      // handled by unexpected-response
    });
  });
}

function createMessageQueue(ws: WebSocket) {
  const queue: ServerToClientMessage[] = [];
  const waiters: Array<(msg: ServerToClientMessage) => void> = [];

  ws.on('message', (raw) => {
    const parsed = JSON.parse(raw.toString()) as ServerToClientMessage;
    const waiter = waiters.shift();
    if (waiter) waiter(parsed);
    else queue.push(parsed);
  });

  const next = (timeoutMs = 5_000): Promise<ServerToClientMessage> => {
    const immediate = queue.shift();
    if (immediate) return Promise.resolve(immediate);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(onMsg);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
      }, timeoutMs);
      const onMsg = (msg: ServerToClientMessage) => {
        clearTimeout(timer);
        resolve(msg);
      };
      waiters.push(onMsg);
    });
  };

  return { next };
}

describe('LockstepWebServer End-to-End HTTP/CORS & WebSocket Integration', () => {
  let activeServer: LockstepWebServer | null = null;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (activeServer) {
      await activeServer.stop();
      activeServer = null;
    }
  });

  it('serves /api/health, CORS-enabled /api/map, /assets/maps/1f.png, and rejects invalid WS tokens with 401', async () => {
    const { webServer } = createHarness();
    activeServer = webServer;
    await webServer.start();
    const port = webServer.getPort();
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, clients: 0 });

    const preflightRes = await fetch(`${base}/api/map`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://lockstep.vercel.app' }
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('access-control-allow-origin')).toBe('https://lockstep.vercel.app');

    const mapRes = await fetch(`${base}/api/map`, {
      headers: { Origin: 'https://lockstep.vercel.app' }
    });
    expect(mapRes.status).toBe(200);
    expect(mapRes.headers.get('access-control-allow-origin')).toBe('https://lockstep.vercel.app');
    const catalog = (await mapRes.json()) as { map: { nodes: unknown[] }; gimmicks: unknown[] };
    expect(catalog.map.nodes.length).toBeGreaterThan(20);
    expect(catalog.gimmicks.length).toBe(8);

    const pngRes = await fetch(`${base}/assets/maps/1f.png`);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('content-type')).toBe('image/png');
    expect(pngRes.headers.get('cache-control')).toContain('max-age=');

    const badWsStatus = await waitForUpgradeError(`ws://127.0.0.1:${port}/ws?t=invalid_token`);
    expect(badWsStatus).toBe(401);
  });

  it('authenticates valid WS token, emits sanitized SESSION_SNAPSHOT with stepRecommendations, and streams STEP_PLAYBACK_TIMELINE + STEP_FINALIZED', async () => {
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    vi.spyOn(RoundRenderCache.prototype, 'preRenderBriefingCard').mockResolvedValue(undefined);
    vi.spyOn(RoundRenderCache.prototype, 'preRenderStep').mockResolvedValue(undefined);

    const { controller, webServer, guild } = createHarness();
    activeServer = webServer;
    await webServer.start();
    const port = webServer.getPort();

    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);

    const tokenRec = controller.tokenStore.issue('g1', 'u1');
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?t=${encodeURIComponent(tokenRec.token)}`);
    const mq = createMessageQueue(ws);

    const firstMsg = await mq.next();
    expect(firstMsg.type).toBe('SESSION_SNAPSHOT');
    if (firstMsg.type !== 'SESSION_SNAPSHOT') return;

    expect(firstMsg.payload.phase).toBe('ROAMING_STEP');
    expect(firstMsg.payload.self.id).toBe('u1');
    expect(firstMsg.payload.self.stepRecommendations?.length).toBeGreaterThan(0);
    for (const p of firstMsg.payload.players) {
      expect('role' in p).toBe(false);
      expect('currentRoom' in p).toBe(false);
    }

    // Submit u1 via WebSocket, and u2-u4 via Discord controller to trigger step resolution
    ws.send(JSON.stringify({ type: 'SUBMIT_STEP_INTENT', destinationRoomId: 'f1_dining_hall' }));
    await new Promise((r) => setTimeout(r, 80));

    await controller.submitRoamingChoice(guild, 'u2', 'f1_lounge');
    await controller.submitRoamingChoice(guild, 'u3', 'f1_parlor');
    await controller.submitRoamingChoice(guild, 'u4', 'STAY');

    const received: ServerToClientMessage[] = [];
    for (let i = 0; i < 6; i++) {
      try {
        received.push(await mq.next(1500));
        if (
          received.some((m) => m.type === 'STEP_PLAYBACK_TIMELINE') &&
          received.some((m) => m.type === 'STEP_FINALIZED')
        ) {
          break;
        }
      } catch {
        break;
      }
    }

    expect(received.some((m) => m.type === 'STEP_PLAYBACK_TIMELINE')).toBe(true);
    expect(received.some((m) => m.type === 'STEP_FINALIZED')).toBe(true);
    ws.close();
  });

  it('sends SESSION_STOPPED before closing with 4002 and rejects new upgrades with 403 when Host toggles Lobby PWA OFF', async () => {
    const { controller, webServer, guild } = createHarness();
    activeServer = webServer;
    await webServer.start();
    const port = webServer.getPort();

    await controller.openOrResetLobby(guild);
    const tokenRec = controller.tokenStore.issue('g1', 'u1');

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?t=${encodeURIComponent(tokenRec.token)}`);
    const mq = createMessageQueue(ws);
    const initial = await mq.next();
    expect(initial.type).toBe('SESSION_SNAPSHOT');

    const closeCodePromise = new Promise<number>((resolve) => {
      ws.once('close', (code) => resolve(code));
    });

    await controller.updateLobbySettings(guild, { webCompanionEnabled: false });

    const stoppedMsg = await mq.next();
    expect(stoppedMsg.type).toBe('SESSION_STOPPED');
    if (stoppedMsg.type === 'SESSION_STOPPED') {
      expect(stoppedMsg.reason).toBe('web_disabled');
    }
    const closeCode = await closeCodePromise;
    expect(closeCode).toBe(4002);

    // Newly issued token is rejected while guild PWA mode is OFF
    const freshToken = controller.tokenStore.issue('g1', 'u2');
    const rejectedStatus = await waitForUpgradeError(
      `ws://127.0.0.1:${port}/ws?t=${encodeURIComponent(freshToken.token)}`
    );
    expect(rejectedStatus).toBe(403);
  });

  it('relays 2-way graveyard chat strictly between dead/spectator PWA sockets and Discord thread', async () => {
    vi.spyOn(RoundRenderCache.prototype, 'preRenderInitialCycleMaps').mockResolvedValue(undefined);
    vi.spyOn(RoundRenderCache.prototype, 'preRenderBriefingCard').mockResolvedValue(undefined);

    const { controller, webServer, guild, threads } = createHarness();
    activeServer = webServer;
    await webServer.start();
    const port = webServer.getPort();

    await controller.openOrResetLobby(guild);
    await controller.startMatch(guild);
    await controller.enterRoamingFromBriefingPhase(guild);

    // Mark u2 as dead
    const session = controller.getSession('g1')!;
    session.state = {
      ...session.state,
      players: {
        ...session.state.players,
        u2: { ...session.state.players['u2']!, alive: false, deathCycle: 1 }
      }
    };

    const aliveToken = controller.tokenStore.issue('g1', 'u1');
    const deadToken = controller.tokenStore.issue('g1', 'u2');

    const aliveWs = new WebSocket(`ws://127.0.0.1:${port}/ws?t=${encodeURIComponent(aliveToken.token)}`);
    const deadWs = new WebSocket(`ws://127.0.0.1:${port}/ws?t=${encodeURIComponent(deadToken.token)}`);
    const aliveMq = createMessageQueue(aliveWs);
    const deadMq = createMessageQueue(deadWs);

    await aliveMq.next(); // SESSION_SNAPSHOT
    await deadMq.next(); // SESSION_SNAPSHOT

    // Alive player cannot send graveyard chat
    aliveWs.send(JSON.stringify({ type: 'SEND_CHAT', channel: 'graveyard', text: 'halo' }));
    const rejected = await aliveMq.next();
    expect(rejected.type).toBe('ERROR');

    // Dead player sends graveyard chat -> relayed to Discord + received by dead socket only
    deadWs.send(JSON.stringify({ type: 'SEND_CHAT', channel: 'graveyard', text: 'halo arwah' }));
    const deadReceived = await deadMq.next();
    expect(deadReceived.type).toBe('CHAT_MESSAGE');
    if (deadReceived.type === 'CHAT_MESSAGE') {
      expect(deadReceived.payload.text).toBe('halo arwah');
      expect(deadReceived.payload.source).toBe('pwa');
    }
    expect(threads.sendGraveyardRelay).toHaveBeenCalledWith('g1', 'P2', 'halo arwah');

    // Discord thread message relayed back to dead PWA socket
    controller.handleDiscordGraveyardMessage('g1', {
      authorId: 'dc_user',
      authorName: 'ArwahDC',
      text: 'balasan discord'
    });
    const discordRelay = await deadMq.next();
    expect(discordRelay.type).toBe('CHAT_MESSAGE');
    if (discordRelay.type === 'CHAT_MESSAGE') {
      expect(discordRelay.payload.source).toBe('discord');
      expect(discordRelay.payload.text).toBe('balasan discord');
    }

    // Confirm alive socket never received any CHAT_MESSAGE
    let aliveSawChat = false;
    try {
      const maybe = await aliveMq.next(150);
      if (maybe.type === 'CHAT_MESSAGE') aliveSawChat = true;
    } catch {
      // Expected timeout
    }
    expect(aliveSawChat).toBe(false);

    aliveWs.close();
    deadWs.close();
  });
});
