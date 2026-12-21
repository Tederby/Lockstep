import 'dotenv/config';
import { createLockstepBot, registerSlashCommands } from './discord/bot.js';

async function main(): Promise<void> {
  const token = process.env['DISCORD_TOKEN'];
  const clientId = process.env['DISCORD_CLIENT_ID'];
  const guildId = process.env['DISCORD_GUILD_ID'] || undefined;
  const baseMapPath = process.env['LOCKSTEP_BASE_MAP_PATH'] || 'assets/map-base.png';

  if (!token || !clientId) {
    console.error(
      '[lockstep] Missing required environment variables: DISCORD_TOKEN and DISCORD_CLIENT_ID. Check .env.example.'
    );
    process.exit(1);
  }

  await registerSlashCommands({ token, clientId, guildId, baseMapPath });

  const { client, shutdown } = createLockstepBot({ token, clientId, guildId, baseMapPath });

  let shuttingDown = false;
  const handleSignal = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[lockstep] Received ${signal}`);
    void shutdown().finally(() => process.exit(0));
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  await client.login(token);
}

main().catch((err) => {
  console.error('[lockstep] Fatal startup error:', err);
  process.exit(1);
});
