import 'dotenv/config';
import { createLockstepBot, registerSlashCommands } from './discord/bot.js';
import { LockstepWebServer } from './web/webServer.js';

function resolveWebEnabled(): boolean {
  const args = new Set(process.argv.slice(2));
  if (args.has('--bot-only')) return false;
  if (args.has('--pwa') || args.has('--hybrid')) return true;
  return process.env['WEB_ENABLED'] !== 'false';
}

async function main(): Promise<void> {
  const token = process.env['DISCORD_TOKEN'];
  const clientId = process.env['DISCORD_CLIENT_ID'];
  const guildId = process.env['DISCORD_GUILD_ID'] || undefined;
  const webServerEnabled = resolveWebEnabled();

  if (!token || !clientId) {
    console.error(
      '[lockstep] Missing required environment variables: DISCORD_TOKEN and DISCORD_CLIENT_ID. Check .env.example.'
    );
    process.exit(1);
  }

  await registerSlashCommands({ token, clientId, guildId });

  const { client, controller, shutdown } = createLockstepBot({
    token,
    clientId,
    guildId,
    webServerEnabled
  });

  let webServer: LockstepWebServer | null = null;
  if (webServerEnabled) {
    const webPort = Number(process.env['WEB_PORT'] ?? '3000');
    webServer = new LockstepWebServer({
      controller,
      port: Number.isFinite(webPort) && webPort > 0 ? webPort : 3000
    });
    await webServer.start();
  } else {
    console.log('[lockstep] Running in exclusive Discord Bot mode (Web Companion server disabled).');
  }

  let shuttingDown = false;
  const handleSignal = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[lockstep] Received ${signal}`);
    const tasks: Array<Promise<unknown>> = [shutdown()];
    if (webServer) tasks.unshift(webServer.stop());
    void Promise.allSettled(tasks).finally(() => process.exit(0));
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  await client.login(token);
}

main().catch((err) => {
  console.error('[lockstep] Fatal startup error:', err);
  process.exit(1);
});
