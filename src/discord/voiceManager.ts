import { ChannelType, type Guild, type GuildMember, type VoiceChannel } from 'discord.js';
import type { GameState } from '../engine/types.js';

/**
 * Manages Voice Channel membership scanning, automated Server Mute rules,
 * and graceful unmute recovery on game end, bot restart, or process shutdown.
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

  public async setMemberMuteSafe(member: GuildMember, muted: boolean, reason: string): Promise<boolean> {
    if (!member.voice.channelId) return true;
    if (member.voice.serverMute === muted) return true;
    try {
      await member.voice.setMute(muted, reason);
      return true;
    } catch (err) {
      console.warn(`[voice] Failed to set mute=${muted} for ${member.user.tag}:`, err);
      return false;
    }
  }

  /**
   * Synchronizes Server Mute state across everyone currently in the Lockstep Voice Channel:
   * - LOBBY / GAME_OVER: everyone unmuted
   * - ROAMING_STEP / ROAMING_PAUSE: everyone muted
   * - BRIEFING_MEETING / DAY_REPORT / DISCUSSION_VOTE / VOTE_RESULT: alive active players unmuted; dead & spectators muted
   *
   * Returns display names of any members whose mute state failed to update.
   */
  public async syncPhaseMutes(
    guild: Guild,
    voiceChannelId: string,
    state: GameState
  ): Promise<string[]> {
    const members = await this.listVoiceMembers(guild, voiceChannelId);
    const isRoaming = state.phase === 'ROAMING_STEP' || state.phase === 'ROAMING_PAUSE';
    const isMeeting =
      state.phase === 'BRIEFING_MEETING' ||
      state.phase === 'DAY_REPORT' ||
      state.phase === 'DISCUSSION_VOTE' ||
      state.phase === 'VOTE_RESULT';

    const results = await Promise.all(
      members.map(async (member) => {
        let targetMute = false;
        let reason = `Lockstep ${state.phase} open mic`;

        if (isRoaming) {
          targetMute = true;
          reason = `Lockstep Cycle ${state.cycle} Step ${state.step} roaming silence`;
        } else if (isMeeting) {
          const player = state.players[member.id];
          const shouldSpeak = Boolean(player && player.alive && !player.spectator);
          targetMute = !shouldSpeak;
          reason = shouldSpeak
            ? `Lockstep Cycle ${state.cycle} meeting discussion`
            : `Lockstep Cycle ${state.cycle} dead/spectator mute`;
        }

        const ok = await this.setMemberMuteSafe(member, targetMute, reason);
        return ok ? null : member.displayName;
      })
    );

    return results.filter((name): name is string => name !== null);
  }

  public async unmuteAllInChannel(guild: Guild, voiceChannelId: string): Promise<void> {
    const members = await this.listVoiceMembers(guild, voiceChannelId);
    await Promise.allSettled(
      members.map((m) => this.setMemberMuteSafe(m, false, 'Lockstep graceful unmute cleanup'))
    );
  }
}
