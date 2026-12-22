import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  type Guild,
  type Message,
  type MessageEditOptions,
  type MessageCreateOptions,
  type TextChannel
} from 'discord.js';
import type { GameState, MapDefinition } from '../engine/types.js';
import { getActivePlayers, getAlivePlayers } from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import { getTheme } from '../config/themes.js';
import type { GuildStore } from './guildStore.js';
import type { RoundRenderCache } from '../renderer/cache.js';

export const CUSTOM_IDS = {
  START_GAME: 'ls:start',
  TOGGLE_SPECTATOR: 'ls:toggle_spec',
  CFG_NIGHT1_NOKILL: 'ls:cfg_n1',
  CFG_EVIL_COUNT: 'ls:cfg_evil',
  CFG_TASK_RATIO: 'ls:cfg_task_ratio',
  CFG_THEME: 'ls:cfg_theme',
  CFG_NIGHT_DURATION: 'ls:cfg_night_dur',
  RESET_LOBBY: 'ls:reset_lobby',
  CHECK_ROLE: 'ls:check_role',
  NIGHT_PANEL: 'ls:night_panel',
  MORNING_MAP: 'ls:morning_map',
  VOTE_PANEL: 'ls:vote_panel',
  NIGHT_STANDBY: 'ls:night_standby',
  NIGHT_KILL: 'ls:night_kill',
  NIGHT_PROTECT: 'ls:night_protect',
  NIGHT_INSPECT_ROOM: 'ls:night_inspect_room',
  NIGHT_INSPECT_PLAYER: 'ls:night_inspect_player',
  NIGHT_TASK_TOGGLE: 'ls:night_task_toggle',
  NIGHT_SUBMIT: 'ls:night_submit',
  VOTE_SELECT: 'ls:vote_select'
} as const;

export interface DashboardRenderPayload {
  state: GameState;
  map: MapDefinition;
  renderCache: RoundRenderCache;
  phaseEndsAtUnix?: number;
  voiceChannelId: string;
  muteFailures?: string[];
}

/**
 * Single-Message Dashboard controller: edits ONE persistent anchor message in-place
 * so mobile players only ever need to keep a single text channel open.
 */
export class DashboardManager {
  constructor(private readonly store: GuildStore) {}

  private async fetchDashboardChannel(guild: Guild, channelId: string): Promise<TextChannel | null> {
    try {
      const ch = await guild.channels.fetch(channelId);
      if (ch && ch.type === ChannelType.GuildText) {
        return ch;
      }
    } catch {
      return null;
    }
    return null;
  }

  public buildDashboardMessage(payload: DashboardRenderPayload): {
    embeds: EmbedBuilder[];
    components: ActionRowBuilder<ButtonBuilder>[];
    files: AttachmentBuilder[];
  } {
    const { state, map, renderCache, phaseEndsAtUnix, voiceChannelId, muteFailures = [] } = payload;
    const theme = getTheme(state.config.themeId);
    const nodeMap = getNodeMap(map);
    const activePlayers = getActivePlayers(state);
    const alivePlayers = getAlivePlayers(state);
    const spectators = state.playerOrder
      .map((id) => state.players[id]!)
      .filter((p) => p.spectator);

    const files: AttachmentBuilder[] = [];
    const embed = new EmbedBuilder().setFooter({
      text: `${theme.title} • ${theme.subtitle}`
    });

    const timerLine = phaseEndsAtUnix ? `⏳ Berakhir <t:${phaseEndsAtUnix}:R>` : '';

    if (state.phase === 'LOBBY') {
      embed
        .setColor(0x38bdf8)
        .setTitle(`🏛️ ${theme.ui.dashboardTitle} — LOBBY`)
        .setDescription(
          `${theme.ui.lobbyWaiting}\n` +
            `🎙️ Voice Arena: <#${voiceChannelId}>\n` +
            `👥 Pemain Siap: **${activePlayers.length}/${state.config.maxPlayers}** (Min. ${state.config.minPlayers})`
        )
        .addFields(
          {
            name: 'Daftar Pemain Aktif',
            value:
              activePlayers.length > 0
                ? activePlayers.map((p, i) => `${i + 1}. **${p.displayName}**`).join('\n')
                : '_Belum ada pemain di VC._',
            inline: true
          },
          {
            name: 'Penonton (Spectator)',
            value:
              spectators.length > 0
                ? spectators.map((p) => `👀 ${p.displayName}`).join('\n')
                : '_Kosong_',
            inline: true
          },
          {
            name: 'Pengaturan Sesi',
            value: [
              `• Jumlah ${theme.factions.EVIL.name}: **${state.config.evilCount}**`,
              `• Malam 1 Tanpa Bunuh: **${state.config.night1NoKill ? 'Aktif' : 'Nonaktif'}**`,
              `• Rasio Tugas Selektif: **${Math.round(state.config.selectiveTaskRatio * 100)}%**`,
              `• Durasi Malam: **${state.config.nightDurationSeconds}d** | Diskusi: **${state.config.discussionVoteDurationSeconds}d**`,
              `• Tema: **${theme.title}**`
            ].join('\n')
          }
        );

      const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.START_GAME)
          .setLabel(theme.ui.buttons.startGame)
          .setStyle(ButtonStyle.Success)
          .setDisabled(activePlayers.length < state.config.minPlayers),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.TOGGLE_SPECTATOR)
          .setLabel(theme.ui.buttons.toggleSpectator)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CFG_NIGHT1_NOKILL)
          .setLabel(`M1 No-Kill: ${state.config.night1NoKill ? 'ON' : 'OFF'}`)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CFG_EVIL_COUNT)
          .setLabel(`${theme.factions.EVIL.name}: ${state.config.evilCount}`)
          .setStyle(ButtonStyle.Secondary)
      );

      const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CFG_TASK_RATIO)
          .setLabel(`Tugas: ${Math.round(state.config.selectiveTaskRatio * 100)}%`)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CFG_NIGHT_DURATION)
          .setLabel(`Malam: ${state.config.nightDurationSeconds}d`)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CFG_THEME)
          .setLabel('Ganti Tema')
          .setStyle(ButtonStyle.Primary)
      );

      return { embeds: [embed], components: [row1, row2], files };
    }

    if (state.phase === 'GAME_OVER' && state.result) {
      const winInfo = theme.factions[state.result.winnerFaction];
      embed
        .setColor(state.result.winnerFaction === 'GOOD' ? 0x10b981 : 0xf43f5e)
        .setTitle(`🏁 ${theme.ui.gameOverTitle} — ${winInfo.winHeadline}`)
        .setDescription(
          `${winInfo.winSubtext}\n` +
            `• Total Ronde: **${state.result.roundsPlayed}**\n` +
            `• Progres Tugas: **${state.result.taskProgress.completedTotal}/${state.result.taskProgress.targetTotal}**`
        )
        .addFields({
          name: 'Rekap Peran Pemain',
          value: state.result.players
            .map((p) => {
              const roleName = theme.roles[p.role].name;
              const status = p.alive ? '🟢 Hidup' : `💀 Gugur (Ronde ${p.deathRound ?? '?'})`;
              return `• **${p.displayName}** — \`${roleName}\` (${status})`;
            })
            .join('\n')
        });

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.RESET_LOBBY)
          .setLabel(theme.ui.buttons.resetLobby)
          .setStyle(ButtonStyle.Primary)
      );

      return { embeds: [embed], components: [row], files };
    }

    // Active In-Game Phases: NIGHT_PREP, NIGHT_ACTION, DAY_REPORT, DISCUSSION_VOTE
    const isNight = state.phase === 'NIGHT_PREP' || state.phase === 'NIGHT_ACTION';
    const isDay = state.phase === 'DAY_REPORT' || state.phase === 'DISCUSSION_VOTE';

    let phaseTitle = theme.ui.nightActionTitle;
    let color = 0x6366f1;
    if (state.phase === 'NIGHT_PREP') {
      phaseTitle = theme.ui.nightPrepTitle;
      color = 0x4f46e5;
    } else if (state.phase === 'DAY_REPORT') {
      phaseTitle = theme.ui.dayReportTitle;
      color = 0xf59e0b;
    } else if (state.phase === 'DISCUSSION_VOTE') {
      phaseTitle = theme.ui.discussionVoteTitle;
      color = 0x0ea5e9;
    }

    const submittedCount = alivePlayers.filter((p) => state.nightIntents[p.id] !== undefined).length;
    const voteCount = Object.keys(state.votes).length;

    const descLines: string[] = [];
    if (timerLine) descLines.push(timerLine);
    if (muteFailures.length > 0) {
      descLines.push(
        `⚠️ **Gagal auto-mute VC:** ${muteFailures.join(', ')} — mohon self-mute/unmute manual & cek izin bot.`
      );
    }

    if (isNight) {
      descLines.push(
        `🔇 Semua mic di <#${voiceChannelId}> sedang di-mute.`,
        `📝 Aksi malam terkirim: **${submittedCount}/${alivePlayers.length}**`,
        state.phase === 'NIGHT_PREP' && state.config.night1NoKill
          ? '🛡️ **Malam 1 Tanpa Eliminasi** aktif — tetap pilih ruang standby biar pagi pertama punya jejak peta!'
          : 'Klik **Aksi Malam** di bawah buat pilih ruang standby & aksi peranmu (100% privat / ephemeral).'
      );
      if (state.activeBlackoutNodeIds.length > 0) {
        const names = state.activeBlackoutNodeIds.map((id) => nodeMap.get(id)?.name ?? id);
        descLines.push(`⚠️ **Sektor Blackout Malam Ini:** ${names.join(', ')}`);
      }
    } else if (state.lastNightResult) {
      const pub = state.lastNightResult.publicIntel;
      descLines.push(`🎙️ Pemain hidup sudah di-unmute di <#${voiceChannelId}>.`);
      if (pub.deaths.length > 0) {
        for (const d of pub.deaths) {
          const roomName = nodeMap.get(d.roomId)?.name ?? d.roomId;
          descLines.push(`🩸 **Korban Ditemukan:** **${d.victimName}** di **${roomName}**!`);
        }
      } else {
        descLines.push('✨ **Tidak ada korban jiwa semalam.**');
      }

      if (pub.systemAnomalyNodeIds.length > 0) {
        for (const id of pub.systemAnomalyNodeIds) {
          const roomName = nodeMap.get(id)?.name ?? id;
          descLines.push(`⚠️ ${theme.ui.anomalyWarning(roomName)}`);
        }
      }

      descLines.push(
        `📊 Progres Tugas: **${pub.taskProgress.completedTotal}/${pub.taskProgress.targetTotal}**`,
        state.phase === 'DISCUSSION_VOTE'
          ? `🗳️ Suara masuk: **${voteCount}/${alivePlayers.length}** (Mayoritas langsung kunci eksekusi/skip)`
          : 'Klik **Lihat Peta & Log Pagi** untuk membuka peta pribadimu.'
      );

      // Attach pre-rendered Public Map buffer from RAM cache (ZERO on-demand rendering!)
      const pubBuf = renderCache.getPublicMap();
      if (pubBuf) {
        const ext = renderCache.getFormat();
        files.push(new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` }));
        embed.setImage(`attachment://lockstep-public.${ext}`);
      }
    }

    const aliveList = alivePlayers
      .map((p) => {
        if (isNight) {
          const ready = state.nightIntents[p.id] ? '✅' : '⏳';
          return `${ready} **${p.displayName}**`;
        }
        const voted = state.votes[p.id] ? '🗳️' : '•';
        return `${voted} **${p.displayName}**`;
      })
      .join('\n');

    const deadPlayers = activePlayers.filter((p) => !p.alive);
    const deadList =
      deadPlayers.length > 0
        ? deadPlayers.map((p) => `💀 ~~${p.displayName}~~ (R${p.deathRound ?? '?'})`).join('\n')
        : '_Belum ada_';

    embed
      .setColor(color)
      .setTitle(`🕯️ Ronde ${state.round} — ${phaseTitle}`)
      .setDescription(descLines.join('\n'))
      .addFields(
        {
          name: `Hidup (${alivePlayers.length})`,
          value: aliveList || '_Kosong_',
          inline: true
        },
        {
          name: `Gugur (${deadPlayers.length})`,
          value: deadList,
          inline: true
        }
      );

    if (spectators.length > 0) {
      embed.addFields({
        name: `Penonton (${spectators.length})`,
        value: spectators.map((s) => `👀 ${s.displayName}`).join(', '),
        inline: false
      });
    }

    // Core 4 persistent mobile-first buttons
    const coreRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.CHECK_ROLE)
        .setLabel(theme.ui.buttons.checkRole)
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.NIGHT_PANEL)
        .setLabel(theme.ui.buttons.nightAction)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!isNight),
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.MORNING_MAP)
        .setLabel(theme.ui.buttons.viewMorningMap)
        .setStyle(ButtonStyle.Success)
        .setDisabled(!isDay || !renderCache.getPublicMap()),
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.VOTE_PANEL)
        .setLabel(theme.ui.buttons.vote)
        .setStyle(ButtonStyle.Danger)
        .setDisabled(state.phase !== 'DISCUSSION_VOTE')
    );

    return { embeds: [embed], components: [coreRow], files };
  }

  public async upsertDashboard(guild: Guild, payload: DashboardRenderPayload): Promise<Message | null> {
    const binding = this.store.get(guild.id);
    if (!binding) return null;

    const channel = await this.fetchDashboardChannel(guild, binding.dashboardChannelId);
    if (!channel) return null;

    const rendered = this.buildDashboardMessage(payload);

    if (binding.dashboardMessageId) {
      try {
        const existing = await channel.messages.fetch(binding.dashboardMessageId);
        const editOptions: MessageEditOptions = {
          embeds: rendered.embeds,
          components: rendered.components,
          files: rendered.files,
          attachments: []
        };
        return await existing.edit(editOptions);
      } catch {
        // Anchor message was deleted; fall through to create a fresh anchor message.
      }
    }

    const createOptions: MessageCreateOptions = {
      embeds: rendered.embeds,
      components: rendered.components,
      files: rendered.files
    };
    const sent = await channel.send(createOptions);
    this.store.patch(guild.id, { dashboardMessageId: sent.id });
    return sent;
  }
}
