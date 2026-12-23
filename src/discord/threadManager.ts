import {
  ChannelType,
  ThreadAutoArchiveDuration,
  type TextChannel,
  type ThreadChannel
} from 'discord.js';
import type { ThemeDefinition } from '../config/themes.js';

export interface SessionThreads {
  evilThread: ThreadChannel | null;
  graveyardThread: ThreadChannel | null;
}

/**
 * Manages Private Threads inside the Main Dashboard channel:
 * 1. Devil Private Thread (created ONLY when 2+ Devils exist, unlocked during Roaming, locked during Meetings)
 * 2. Graveyard Thread (eliminated players added upon death to spectate/chat while VC-muted)
 */
export class PrivateThreadManager {
  private threadsByGuild = new Map<string, SessionThreads>();

  public getThreads(guildId: string): SessionThreads {
    return this.threadsByGuild.get(guildId) ?? { evilThread: null, graveyardThread: null };
  }

  public getEvilThreadId(guildId: string): string | null {
    return this.threadsByGuild.get(guildId)?.evilThread?.id ?? null;
  }

  public getGraveyardThreadId(guildId: string): string | null {
    return this.threadsByGuild.get(guildId)?.graveyardThread?.id ?? null;
  }

  public async sendGraveyardRelay(
    guildId: string,
    senderName: string,
    text: string
  ): Promise<boolean> {
    const { graveyardThread } = this.getThreads(guildId);
    if (!graveyardThread) return false;
    try {
      if (graveyardThread.archived) {
        await graveyardThread.setArchived(false);
      }
      await graveyardThread.send({
        content: `🕯️ **${senderName}:** ${text}`,
        allowedMentions: { parse: [] }
      });
      return true;
    } catch (err) {
      console.error(`[threads] Failed to relay graveyard chat in guild ${guildId}:`, err);
      return false;
    }
  }

  public async provisionForMatch(
    dashboardChannel: TextChannel,
    devilPlayerIds: string[],
    theme: ThemeDefinition,
    totalDevilCount?: number
  ): Promise<SessionThreads> {
    await this.archiveAndReset(dashboardChannel.guildId);

    const evilLabel = theme.factions.EVIL.name;
    let evilThread: ThreadChannel | null = null;
    let graveyardThread: ThreadChannel | null = null;

    if ((totalDevilCount ?? devilPlayerIds.length) >= 2) {
      try {
        evilThread = await dashboardChannel.threads.create({
          name: `${evilLabel} — Ruang Gelap`,
          type: ChannelType.PrivateThread,
          autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
          invitable: false,
          reason: 'Lockstep Multi-Devil Private Thread'
        });

        for (const userId of devilPlayerIds) {
          await evilThread.members.add(userId).catch(() => undefined);
        }

        await evilThread.send(
          `Selamat datang di **Ruang Gelap (${evilLabel})**.\n` +
            `Thread ini **terbuka saat fase Roaming** buat koordinasi Sergap/Buru Target dan **terkunci saat Rapat/Sidang**.`
        );
      } catch (err) {
        console.error('[threads] Failed to create Devil private thread:', err);
      }
    }

    try {
      graveyardThread = await dashboardChannel.threads.create({
        name: 'Makam — Ruang Arwah',
        type: ChannelType.PrivateThread,
        autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
        invitable: false,
        reason: 'Lockstep Graveyard Private Thread'
      });

      await graveyardThread.send(
        'Ruang arwah untuk pemain yang sudah tereliminasi. Kalian tetap di-mute di VC, tapi bebas ngobrol dan nonton di sini.'
      );
    } catch (err) {
      console.error('[threads] Failed to create Graveyard private thread:', err);
    }

    const entry: SessionThreads = { evilThread, graveyardThread };
    this.threadsByGuild.set(dashboardChannel.guildId, entry);
    return entry;
  }

  public async setEvilThreadLocked(guildId: string, locked: boolean): Promise<void> {
    const { evilThread } = this.getThreads(guildId);
    if (!evilThread) return;
    try {
      if (evilThread.archived) {
        await evilThread.setArchived(false);
      }
      await evilThread.setLocked(locked);
      await evilThread.send(
        locked
          ? '☀️ **Rapat dimulai.** Ruang Gelap dikunci sampai roaming berikutnya.'
          : '🌙 **Roaming dimulai.** Ruang Gelap dibuka untuk koordinasi Devil.'
      );
    } catch (err) {
      console.error('[threads] Failed to toggle Devil thread lock:', err);
    }
  }

  public async addEliminatedPlayer(
    guildId: string,
    playerId: string,
    displayName: string,
    isBotAi = false
  ): Promise<void> {
    const { graveyardThread } = this.getThreads(guildId);
    if (!graveyardThread) return;
    try {
      if (graveyardThread.archived) {
        await graveyardThread.setArchived(false);
      }
      if (!isBotAi) {
        await graveyardThread.members.add(playerId);
      }
      await graveyardThread.send(`🕯️ **${displayName}** bergabung ke Ruang Arwah.`);
    } catch (err) {
      console.error(`[threads] Failed to add ${playerId} to graveyard thread:`, err);
    }
  }

  public async archiveAndReset(guildId: string): Promise<void> {
    const existing = this.threadsByGuild.get(guildId);
    if (!existing) return;

    for (const thread of [existing.evilThread, existing.graveyardThread]) {
      if (!thread) continue;
      try {
        if (!thread.archived) {
          await thread.setLocked(true);
          await thread.setArchived(true);
        }
      } catch {
        // Ignore if thread was manually deleted
      }
    }

    this.threadsByGuild.delete(guildId);
  }
}
