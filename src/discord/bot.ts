import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  MessageFlags
} from 'discord.js';
import { GuildStore } from './guildStore.js';
import { DashboardManager } from './dashboardManager.js';
import { VoiceManager } from './voiceManager.js';
import { VoiceSoundManager } from './soundManager.js';
import { PrivateThreadManager } from './threadManager.js';
import { GameController } from './gameController.js';
import {
  buildSlashCommands,
  handleLockstepControlCommand,
  handleSetupCommand
} from './setupCommand.js';
import { handleButtonInteraction, handleSelectMenuInteraction } from './interactions.js';

export interface BotEnvConfig {
  token: string;
  clientId: string;
  guildId?: string;
  webServerEnabled?: boolean;
}

export async function registerSlashCommands(cfg: BotEnvConfig): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(cfg.token);
  const body = buildSlashCommands();

  if (cfg.guildId) {
    await rest.put(Routes.applicationGuildCommands(cfg.clientId, cfg.guildId), { body });
    console.log(`[discord] Registered guild slash commands for guild ${cfg.guildId}`);
  } else {
    await rest.put(Routes.applicationCommands(cfg.clientId), { body });
    console.log('[discord] Registered global slash commands');
  }
}

/**
 * Startup VC auto-unmute sweep: prevents participants from remaining permanently
 * Server-Muted if the bot process previously crashed or restarted mid-match.
 */
export async function sweepStartupVoiceUnmute(
  client: Client,
  store: GuildStore,
  voice: VoiceManager
): Promise<void> {
  for (const binding of store.listAll()) {
    const guild = await client.guilds.fetch(binding.guildId).catch(() => null);
    if (!guild) continue;
    await voice.unmuteAllInChannel(guild, binding.voiceChannelId).catch((err) => {
      console.warn(`[voice] Startup unmute sweep failed for guild ${binding.guildId}:`, err);
    });
  }
}

export function createLockstepBot(cfg: BotEnvConfig): {
  client: Client;
  controller: GameController;
  shutdown: () => Promise<void>;
} {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent
    ]
  });

  const store = new GuildStore();
  const dashboard = new DashboardManager(store);
  const voice = new VoiceManager();
  const sound = new VoiceSoundManager();
  const threads = new PrivateThreadManager();
  const controller = new GameController(store, dashboard, voice, threads, sound, undefined, {
    webServerEnabled: cfg.webServerEnabled
  });

  controller.onGameOver((guildId, result) => {
    console.log(
      `[game] Guild ${guildId} finished: winner=${result.winnerFaction} (${result.reason}) cycles=${result.cyclesPlayed}`
    );
  });

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`[discord] Lockstep online as ${readyClient.user.tag}`);
    void sweepStartupVoiceUnmute(readyClient, store, voice);
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    void controller.handleVoiceStateUpdate(oldState, newState);
  });

  client.on(Events.MessageCreate, (message) => {
    if (message.author.bot || !message.guildId) return;
    if (message.channelId !== controller.getGraveyardThreadId(message.guildId)) return;
    if (!message.content.trim()) return;
    controller.handleDiscordGraveyardMessage(message.guildId, {
      authorId: message.author.id,
      authorName: message.member?.displayName ?? message.author.username,
      authorAvatarUrl: message.author.displayAvatarURL({ extension: 'png', size: 64 }),
      text: message.content
    });
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        if (interaction.commandName === 'lockstep-setup') {
          await handleSetupCommand(interaction, store, controller);
        } else if (interaction.commandName === 'lockstep') {
          await handleLockstepControlCommand(interaction, store, controller);
        }
        return;
      }

      if (interaction.isButton()) {
        await handleButtonInteraction(interaction, controller);
        return;
      }

      if (interaction.isStringSelectMenu()) {
        await handleSelectMenuInteraction(interaction, controller);
      }
    } catch (err) {
      console.error('[discord] Interaction error:', err);
      if (interaction.isRepliable()) {
        const payload = {
          content: '⚠️ Terjadi kendala saat memproses interaksi. Coba tekan tombolnya lagi.',
          flags: MessageFlags.Ephemeral as const
        };
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp(payload).catch(() => undefined);
        } else {
          await interaction.reply(payload).catch(() => undefined);
        }
      }
    }
  });

  const shutdown = async (): Promise<void> => {
    console.log('[lockstep] Shutting down gracefully — unmuting active VC participants...');
    await controller.shutdownAll(client).catch((err) => {
      console.error('[lockstep] Cleanup error:', err);
    });
    await client.destroy();
  };

  return { client, controller, shutdown };
}
