import { ChannelType, type Guild, type GuildMember, type VoiceChannel } from 'discord.js';
import type { GameState } from '../engine/types.js';

/**
 * Manages Voice Channel membership scanning, automated Server Mute rules,
 * and graceful unmute recovery on game end or process shutdown.
 */
export class VoiceManager {
  public async fetchVoiceChannel(guild: Guild, voiceChannelId: string): Promise<VoiceChannel | null> {
    try {
      const ch = await guild.channels.fetch(voiceChannelId);
      if (ch && ch.type === ChannelType.GuildVoice) {
        return ch;
      }
    } catch {
      return null;
    }
    return null;
  }

  public async listVoiceMembers(guild: Guild, voiceChannelId: string): Promise<GuildMember[]> {
    const vc = await this.fetchVoiceChannel(guild, voiceChannelId);
    if (!vc) return [];
    return [...vc.members.values()].filter((m) => !m.user.bot);
  }

  public async setMemberMuteSafe(member: GuildMember, muted: boolean, reason: string): Promise<void> {
    if (!member.voice.channelId) return;
    if (member.voice.serverMute === muted) return;
    try {
      await member.voice.setMute(muted, reason);
    } catch (err) {
      console.warn(`[voice] Failed to set mute=${muted} for ${member.user.tag}:`, err);
    }
  }

  /**
   * Synchronizes Server Mute state across everyone currently in the Lockstep Voice Channel:
   * - LOBBY / GAME_OVER: everyone unmuted
   * - NIGHT_PREP / NIGHT_ACTION: everyone muted
   * - DAY_REPORT / DISCUSSION_VOTE: alive active players unmuted; dead & spectators muted
   */
  public async syncPhaseMutes(
    guild: Guild,
    voiceChannelId: string,
    state: GameState
  ): Promise<void> {
    const members = await this.listVoiceMembers(guild, voiceChannelId);
    const ops: Array<Promise<void>> = [];

    for (const member of members) {
      if (state.phase === 'LOBBY' || state.phase === 'GAME_OVER') {
        ops.push(this.setMemberMuteSafe(member, false, `Lockstep ${state.phase} open mic`));
        continue;
      }

      if (state.phase === 'NIGHT_PREP' || state.phase === 'NIGHT_ACTION') {
        ops.push(this.setMemberMuteSafe(member, true, `Lockstep Night ${state.round} silence`));
        continue;
      }

      // DAY_REPORT or DISCUSSION_VOTE
      const player = state.players[member.id];
      const shouldSpeak = Boolean(player && player.alive && !player.spectator);
      ops.push(
        this.setMemberMuteSafe(
          member,
          !shouldSpeak,
          shouldSpeak
            ? `Lockstep Day ${state.round} alive discussion`
            : `Lockstep Day ${state.round} dead/spectator mute`
        )
      );
    }

    await Promise.allSettled(ops);
  }

  /**
   * Emergency/graceful cleanup: unmute everyone inside the game Voice Channel.
   */
  public async unmuteAllInChannel(guild: Guild, voiceChannelId: string): Promise<void> {
    const members = await this.listVoiceMembers(guild, voiceChannelId);
    await Promise.allSettled(
      members.map((m) => this.setMemberMuteSafe(m, false, 'Lockstep graceful unmute cleanup'))
    );
  }
}
