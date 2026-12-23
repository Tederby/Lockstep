import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type Guild,
  type Message,
  type MessageCreateOptions,
  type MessageEditOptions,
  type TextChannel
} from 'discord.js';
import { getRoomGimmick } from '../config/gimmicks.js';
import { getSelectableNodes } from '../config/mapLoader.js';
import { getTheme } from '../config/themes.js';
import {
  getActivePlayers,
  getAlivePlayers,
  hasFreshCorpseDiscoveryTrigger
} from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import type { GameState, MapDefinition } from '../engine/types.js';
import type { RoundRenderCache } from '../renderer/cache.js';
import type { DevTestSettings } from './gameController.js';
import type { GuildStore } from './guildStore.js';

export const CUSTOM_IDS = {
  // Lobby controls
  START_GAME: 'ls:start',
  TOGGLE_SPECTATOR: 'ls:toggle_spec',
  VOTE_TRANSFER_HOST: 'ls:vote_host',
  LOBBY_SETTINGS: 'ls:lobby_settings',
  CFG_SELECT_EVIL: 'ls:cfg_sel_evil',
  CFG_SELECT_ROAMING: 'ls:cfg_sel_roam',
  CFG_SELECT_MEETING: 'ls:cfg_sel_meet',
  CFG_SELECT_TASKS: 'ls:cfg_sel_tasks',
  CFG_SELECT_THEME_SPECTATOR: 'ls:cfg_sel_theme_spec',
  DEV_TEST_PANEL: 'ls:dev_test',
  DEV_TEST_TOGGLE: 'ls:dev_toggle',
  DEV_TEST_PLAYERS: 'ls:dev_players',
  DEV_TEST_ROLE: 'ls:dev_role',
  DEV_NEXT_PHASE: 'ls:dev_next_phase',
  DEV_PACING_TOGGLE: 'ls:dev_pacing',
  GIMMICK_GUIDE: 'ls:gimmick_guide',
  TUTORIAL_START: 'ls:tut_start',
  TOGGLE_VOICE_SFX: 'ls:toggle_sfx',
  TOGGLE_STEP_ADVISOR: 'ls:toggle_advisor',
  RESET_LOBBY: 'ls:reset_lobby',
  // Briefing & Persistent
  BRIEFING_READY: 'ls:briefing_ready',
  CHECK_ROLE: 'ls:check_role',
  // Roaming (3 floor-grouped dropdowns + 1-click STAY button directly on Dashboard!)
  ROAMING_DEST_SELECT: 'ls:roam_dest',
  ROAMING_DEST_1F: 'ls:roam_dest_1f',
  ROAMING_DEST_2F: 'ls:roam_dest_2f',
  ROAMING_DEST_B1F: 'ls:roam_dest_b1f',
  ROAMING_STAY_BTN: 'ls:roam_stay',
  VIEW_PERSONAL_MAP: 'ls:view_map',
  SPECIAL_ACTION: 'ls:special_action',
  // Ephemeral Devil Action panel & under-map quick controls
  DEVIL_KILL_BTN: 'ls:devil_kill_btn',
  DEVIL_KILL_SELECT: 'ls:devil_kill_sel',
  DEVIL_CLEAR_KILL: 'ls:devil_clear_kill',
  DEVIL_STALK_SELECT: 'ls:devil_stalk_sel',
  DEVIL_IGNORE_CORPSE_TOGGLE: 'ls:devil_ignore_corpse',
  GIMMICK_PLAYER_SELECT: 'ls:gimmick_player',
  GIMMICK_ROOM_SELECT: 'ls:gimmick_room',
  // Inline ephemeral step controls (attached directly on ROAMING_DEST_SELECT reply)
  STEP_IGNORE_CORPSE: 'ls:step_ignore_corpse',
  STEP_GIMMICK_PLAYER: 'ls:step_gimmick_player',
  STEP_GIMMICK_ROOM: 'ls:step_gimmick_room',
  // Day / Vote controls
  VOTE_PANEL: 'ls:vote_panel',
  VOTE_SELECT: 'ls:vote_select',
  // Hybrid Web Companion board launcher & Lobby toggle
  OPEN_WEB_BOARD: 'ls:open_web_board',
  TOGGLE_WEB_COMPANION: 'ls:toggle_web'
} as const;

export interface DashboardRenderPayload {
  state: GameState;
  map: MapDefinition;
  renderCache: RoundRenderCache;
  phaseEndsAtUnix?: number;
  voiceChannelId: string;
  muteFailures?: string[];
  disconnectedPlayerIds?: ReadonlySet<string>;
  devTest?: DevTestSettings;
  webServerEnabled?: boolean;
}

/**
 * Single-Message Dashboard controller (Lockstep v2):
 * Keeps players inside ONE text channel (`#papan-kontrol`) on mobile.
 * During `ROAMING_STEP`, places the 25-option destination dropdown directly on the Dashboard;
 * during `ROAMING_PAUSE`, removes it cleanly so old menus can never be clicked.
 */
export class DashboardManager {
  constructor(private readonly store: GuildStore) {}

  private async fetchDashboardChannel(guild: Guild, channelId: string): Promise<TextChannel | null> {
    try {
      const ch = await guild.channels.fetch(channelId);
      if (ch && ch.type === ChannelType.GuildText) return ch;
    } catch {
      return null;
    }
    return null;
  }

  public buildDashboardMessage(payload: DashboardRenderPayload): {
    embeds: EmbedBuilder[];
    components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
    files: AttachmentBuilder[];
  } {
    const {
      state,
      map,
      renderCache,
      phaseEndsAtUnix,
      voiceChannelId,
      muteFailures = [],
      disconnectedPlayerIds = new Set<string>(),
      devTest,
      webServerEnabled = true
    } = payload;
    const webActive = webServerEnabled && state.config.webCompanionEnabled;

    const theme = getTheme(state.config.themeId);
    const nodeMap = getNodeMap(map);
    const activePlayers = getActivePlayers(state);
    const alivePlayers = getAlivePlayers(state);
    const spectators = state.playerOrder.map((id) => state.players[id]!).filter((p) => p.spectator);
    const files: AttachmentBuilder[] = [];
    const embed = new EmbedBuilder().setFooter({ text: `${theme.title} • ${theme.subtitle}` });
    const isManualDevTest = Boolean(devTest?.enabled && devTest.pacingMode === 'manual');
    const timerLine = phaseEndsAtUnix && !isManualDevTest ? `⏳ Berakhir <t:${phaseEndsAtUnix}:R>` : '';
    const formatBotTag = (isBotAi?: boolean): string => (isBotAi ? '🤖 ' : '');

    const buildWebBoardButton = (): ButtonBuilder =>
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.OPEN_WEB_BOARD)
        .setLabel('🌐 Buka Papan Web')
        .setStyle(ButtonStyle.Primary);

    const buildDevTestControlRow = (includeWebBoard = false): ActionRowBuilder<ButtonBuilder> | null => {
      const showWeb = includeWebBoard && webActive;
      if (!devTest?.enabled) {
        if (!showWeb) return null;
        return new ActionRowBuilder<ButtonBuilder>().addComponents(buildWebBoardButton());
      }
      const isAuto = devTest.pacingMode === 'auto';
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.DEV_NEXT_PHASE)
          .setLabel(`⏭️ ${theme.ui.buttons.nextPhase}`)
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.DEV_PACING_TOGGLE)
          .setLabel(isAuto ? '⚡ Pacing: Auto' : '⏱️ Pacing: Manual')
          .setStyle(isAuto ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
      if (showWeb) {
        row.addComponents(buildWebBoardButton());
      }
      return row;
    };

    // 1. LOBBY
    if (state.phase === 'LOBBY') {
      const hostName = state.hostId ? (state.players[state.hostId]?.displayName ?? state.hostId) : '_Belum ada_';
      const transferVotesCount = Object.keys(state.hostTransferVotes).length;
      const transferLine =
        transferVotesCount > 0
          ? `\n🔁 Vote ganti Host berjalan: **${transferVotesCount}/${Math.floor(activePlayers.length / 2) + 1}**`
          : '';

      const devTestRoleLabel =
        devTest?.humanRoleOverride === 'devil'
          ? 'Devil'
          : devTest?.humanRoleOverride === 'civilian'
            ? theme.factions.GOOD.name
            : 'Acak';
      const devTestLine = devTest?.enabled
        ? `\n🧪 Mode Dev Test: **AKTIF** (Target ${devTest.targetTotalPlayers}p • Peran manusia: **${devTestRoleLabel}** • Pacing: **${devTest.pacingMode === 'auto' ? 'Auto' : 'Manual'}**)`
        : '';

      const spectatorModeLabel =
        state.config.spectatorMapMode === 'all'
          ? 'Arwah & Penonton'
          : state.config.spectatorMapMode === 'dead_only'
            ? 'Arwah Saja'
            : 'Mati (Denah Publik)';

      embed
        .setColor(0x8c622b)
        .setTitle(`🏛️ ${theme.ui.dashboardTitle} — LOBBY`)
        .setDescription(
          `${theme.ui.lobbyWaiting}\n` +
            `🎙️ Voice Arena: <#${voiceChannelId}>\n` +
            `👑 Host Lobby: **${hostName}**${transferLine}${devTestLine}\n` +
            `👥 Pemain Siap: **${activePlayers.length}/${state.config.maxPlayers}** (Min. ${state.config.minPlayers})`
        )
        .addFields(
          {
            name: 'Daftar Pemain Aktif',
            value:
              activePlayers.length > 0
                ? activePlayers
                    .map(
                      (p, i) =>
                        `${i + 1}. ${p.id === state.hostId ? '👑 ' : ''}${formatBotTag(p.isBotAi)}**${p.displayName}**`
                    )
                    .join('\n')
                : '_Belum ada pemain di VC._',
            inline: true
          },
          {
            name: 'Penonton (Spectator)',
            value: spectators.length > 0 ? spectators.map((p) => `👀 ${p.displayName}`).join('\n') : '_Kosong_',
            inline: true
          },
          {
            name: 'Pengaturan Sesi',
            value: [
              `• Jumlah ${theme.factions.EVIL.name}: **${state.config.evilCount}**`,
              `• Langkah Roaming: **${state.config.roamingStepsPerCycle} step × ${state.config.roamingStepDurationSeconds}d**`,
              `• Durasi Rapat Awal / Voting: **${state.config.briefingDurationSeconds}d / ${state.config.discussionVoteDurationSeconds}d**`,
              `• Rasio Tugas: **${Math.round(state.config.selectiveTaskRatio * 100)}%** (${state.config.highRiskTaskCount} Risiko Tinggi)`,
              `• Peta Pengamat: **${spectatorModeLabel}**`,
              `• Mode Papan Web (PWA): **${!webServerEnabled ? 'Nonaktif (Mode Bot Saja)' : state.config.webCompanionEnabled ? 'Aktif (PWA + Discord)' : 'Mati (Eksklusif Bot)'}**`,
              `• SFX Voice Channel: **${state.config.voiceSfxEnabled ? 'Aktif' : 'Mati'}**`,
              `• Saran Langkah Taktis: **${state.config.stepAdvisorEnabled ? 'Aktif' : 'Mati'}**`,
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
          .setCustomId(CUSTOM_IDS.LOBBY_SETTINGS)
          .setLabel(`⚙️ ${theme.ui.buttons.sessionSettings}`)
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.DEV_TEST_PANEL)
          .setLabel(
            devTest?.enabled
              ? `🧪 ${theme.ui.buttons.devTest}: ON (${devTest.targetTotalPlayers}p)`
              : `🧪 ${theme.ui.buttons.devTest}`
          )
          .setStyle(devTest?.enabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.TOGGLE_SPECTATOR)
          .setLabel(theme.ui.buttons.toggleSpectator)
          .setStyle(ButtonStyle.Secondary)
      );

      const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.VOTE_TRANSFER_HOST)
          .setLabel(theme.ui.buttons.voteTransferHost)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(activePlayers.length < 2),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.TOGGLE_VOICE_SFX)
          .setLabel(state.config.voiceSfxEnabled ? '🔊 SFX VC: ON' : '🔇 SFX VC: OFF')
          .setStyle(state.config.voiceSfxEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.TOGGLE_STEP_ADVISOR)
          .setLabel(state.config.stepAdvisorEnabled ? '💡 Saran: ON' : '💡 Saran: OFF')
          .setStyle(state.config.stepAdvisorEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.GIMMICK_GUIDE)
          .setLabel(`📖 ${theme.ui.buttons.gimmickGuide}`)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.TUTORIAL_START)
          .setLabel(`🎓 ${theme.ui.buttons.tutorial}`)
          .setStyle(ButtonStyle.Secondary)
      );

      const lobbyComponents: ActionRowBuilder<ButtonBuilder>[] = [row1, row2];
      if (webServerEnabled) {
        const row3 = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(CUSTOM_IDS.TOGGLE_WEB_COMPANION)
            .setLabel(state.config.webCompanionEnabled ? '🌐 Mode PWA: ON' : '🤖 Mode Bot Saja (PWA: OFF)')
            .setStyle(state.config.webCompanionEnabled ? ButtonStyle.Success : ButtonStyle.Secondary)
        );
        if (webActive) {
          row3.addComponents(buildWebBoardButton());
        }
        lobbyComponents.push(row3);
      }

      return { embeds: [embed], components: lobbyComponents, files };
    }

    // 2. GAME_OVER
    if (state.phase === 'GAME_OVER' && state.result) {
      const winInfo = theme.factions[state.result.winnerFaction];
      const eventCard = renderCache.getEventCard();
      if (eventCard) {
        files.push(new AttachmentBuilder(eventCard, { name: 'lockstep-gameover.webp' }));
        embed.setImage('attachment://lockstep-gameover.webp');
      }

      embed
        .setColor(state.result.winnerFaction === 'GOOD' ? 0x3f6a58 : 0x8b1e24)
        .setTitle(`🏁 ${theme.ui.gameOverTitle} — ${winInfo.winHeadline}`)
        .setDescription(
          `${winInfo.winSubtext}\n` +
            `• Total Siklus: **${state.result.cyclesPlayed}**\n` +
            `• Total Tugas Selesai: **${state.result.taskProgress.completedTotal}**`
        )
        .addFields({
          name: 'Rekap Peran Asli Pemain',
          value: state.result.players
            .map((p) => {
              const roleName = theme.roles[p.role].name;
              const status = p.alive ? '🟢 Hidup' : `💀 Gugur (S${p.deathCycle ?? '?'})`;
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

    // Shared warnings
    const descLines: string[] = [];
    if (devTest?.enabled) {
      descLines.push(
        devTest.pacingMode === 'auto'
          ? `🧪 **Dev Test (Auto)** — Timer aktif seperti match asli. Bisa beralih ke Manual kapan saja di baris bawah.`
          : `🧪 **Dev Test (Manual)** — Timer mati. Tekan **⏭️ ${theme.ui.buttons.nextPhase}** untuk lanjut atau ubah ke **Auto**.`
      );
    }
    if (timerLine) descLines.push(timerLine);
    if (muteFailures.length > 0) {
      descLines.push(
        `⚠️ **Gagal auto-mute VC:** ${muteFailures.join(', ')} — mohon self-mute/unmute manual & cek izin bot.`
      );
    }

    // 3. BRIEFING_MEETING (Cycle 1 opening discussion at Ruang Sidang)
    if (state.phase === 'BRIEFING_MEETING') {
      const allTasks = Object.values(state.cycleTasks);
      const highRiskCount = allTasks.filter((t) => t.risk === 'high').length;
      const readyCount = alivePlayers.filter((p) => state.readyToRoamIds.includes(p.id)).length;

      const card = renderCache.getEventCard();
      if (card) {
        files.push(new AttachmentBuilder(card, { name: 'lockstep-briefing.webp' }));
        embed.setImage('attachment://lockstep-briefing.webp');
      }

      descLines.push(
        `🎙️ Semua mic terbuka di <#${voiceChannelId}>. Diskusikan rencana awal di **Ruang Sidang**!`,
        `📋 Tugas aktif di manor: **${allTasks.length} tugas** (${highRiskCount} Risiko Tinggi — lokasi dirahasiakan).`,
        `💡 Klik **🗺️ ${theme.ui.buttons.viewMap}** dulu sebelum melangkah untuk melihat tugas / radar.`,
        `✅ Siap mulai Roaming: **${readyCount}/${alivePlayers.length}**`
      );

      embed
        .setColor(0x8c622b)
        .setTitle(`🕯️ Siklus ${state.cycle} — ${theme.ui.briefingTitle}`)
        .setDescription(descLines.join('\n'))
        .addFields({
          name: `Status Pemain (${alivePlayers.length})`,
          value: alivePlayers
            .map((p) => {
              const ready = state.readyToRoamIds.includes(p.id) ? '✅' : '⏳';
              const dc = disconnectedPlayerIds.has(p.id) ? '🔌' : '';
              return `${ready} ${formatBotTag(p.isBotAi)}**${p.displayName}**${dc}`;
            })
            .join(' · ')
        });

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.BRIEFING_READY)
          .setLabel(`${theme.ui.buttons.readyToRoam} (${readyCount}/${alivePlayers.length})`)
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.VIEW_PERSONAL_MAP)
          .setLabel(`🗺️ ${theme.ui.buttons.viewMap}`)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(!renderCache.getPublicMap() && renderCache.getCachedPlayerCount() === 0),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CHECK_ROLE)
          .setLabel(theme.ui.buttons.checkRole)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.SPECIAL_ACTION)
          .setLabel(`🩸 ${theme.ui.buttons.specialAction}`)
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.GIMMICK_GUIDE)
          .setLabel(`📖 ${theme.ui.buttons.gimmickGuide}`)
          .setStyle(ButtonStyle.Secondary)
      );
      const components = [row];
      const devRow = buildDevTestControlRow(true);
      if (devRow) components.push(devRow);

      return { embeds: [embed], components, files };
    }

    // 4. ROAMING_STEP & ROAMING_PAUSE
    if (state.phase === 'ROAMING_STEP' || state.phase === 'ROAMING_PAUSE') {
      const isStep = state.phase === 'ROAMING_STEP';
      const submittedCount = alivePlayers.filter((p) => state.stepIntents[p.id] !== undefined).length;
      const pubBuf = renderCache.getPublicMap();
      if (pubBuf) {
        const ext = renderCache.getFormat();
        files.push(new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` }));
        embed.setImage(`attachment://lockstep-public.${ext}`);
      }

      const isPreReturnPause =
        !isStep &&
        state.step >= state.config.roamingStepsPerCycle &&
        !hasFreshCorpseDiscoveryTrigger(state.lastStepResult?.corpseDiscoveries);

      descLines.push(
        `🔇 Semua mic di <#${voiceChannelId}> sedang di-mute.`,
        isStep
          ? `🧭 Pilih tujuan **Langkah ${state.step}/${state.config.roamingStepsPerCycle}** langsung dari dropdown di bawah (hasil & peta otomatis muncul setelah langkah selesai).`
          : isPreReturnPause
            ? `👣 Langkah terakhir selesai! Semua pemain bersiap kembali ke **Ruang Sidang**...`
            : `👣 Langkah **${state.step}/${state.config.roamingStepsPerCycle}** selesai! Hasil & peta dikirim otomatis ke pesan pribadimu (atau klik **🗺️ ${theme.ui.buttons.viewMap}**).`,
        `📝 Pilihan masuk: **${submittedCount}/${alivePlayers.length}**`
      );
      if (isStep && state.step === 1) {
        descLines.push(
          `💡 Klik **🗺️ ${theme.ui.buttons.viewMap}** dulu sebelum melangkah untuk melihat tugas / radar.`
        );
      }
      if (state.activeBlackoutNodeIds.length > 0) {
        const names = state.activeBlackoutNodeIds.map((id) => nodeMap.get(id)?.shortLabel ?? id);
        descLines.push(`⚠️ **Sektor Gelap (Blackout):** ${names.join(', ')}`);
      }

      embed
        .setColor(0x5c4b3b)
        .setTitle(
          `🕯️ Siklus ${state.cycle} • Langkah ${state.step}/${state.config.roamingStepsPerCycle} — ${
            isStep ? theme.ui.roamingStepTitle : theme.ui.roamingPauseTitle
          }`
        )
        .setDescription(descLines.join('\n'))
        .addFields({
          name: `Status Langkah (${alivePlayers.length})`,
          value: alivePlayers
            .map((p) => {
              const mark = state.stepIntents[p.id] ? '✅' : '⏳';
              const dc = disconnectedPlayerIds.has(p.id) ? '🔌' : '';
              return `${mark} ${formatBotTag(p.isBotAi)}**${p.displayName}**${dc}`;
            })
            .join(' · ')
        });

      const components: Array<
        ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>
      > = [];

      // 3 Floor-Grouped Public Dropdowns DIRECTLY on Dashboard during ROAMING_STEP (1F, 2F, B1F)
      if (isStep) {
        const selectableRooms = getSelectableNodes(map);
        const activeTkpRoomIds = new Set(
          state.corpses
            .filter((c) => c.discovered && c.tkpRevisitActive)
            .map((c) => c.roomId)
        );
        const blackoutSet = new Set(state.activeBlackoutNodeIds);

        const toRoomOption = (node: (typeof selectableRooms)[number]) => {
          const floorTag = node.isOutdoor ? `[Luar]` : `[${node.floor}]`;
          const prefixes: string[] = [];
          if (activeTkpRoomIds.has(node.id)) prefixes.push('🔍 TKP');
          if (blackoutSet.has(node.id)) prefixes.push('⚠️ Blackout');
          const gimmick = getRoomGimmick(node.id);
          const detail = gimmick ? gimmick.dropdownHint : node.wing;
          const prefixStr = prefixes.length > 0 ? `${prefixes.join(' · ')} · ` : '';
          return {
            label: node.name,
            description: `${floorTag} ${prefixStr}${detail}`.slice(0, 100),
            value: node.id
          };
        };

        const rooms1F = selectableRooms
          .filter((n) => n.floor === '1F')
          .sort((a, b) => Number(Boolean(a.isOutdoor)) - Number(Boolean(b.isOutdoor)));
        const rooms2F = selectableRooms.filter((n) => n.floor === '2F');
        const roomsB1F = selectableRooms.filter((n) => n.floor === 'B1F');

        const floorMenus: Array<{ customId: string; placeholder: string; rooms: typeof selectableRooms }> = [
          {
            customId: CUSTOM_IDS.ROAMING_DEST_1F,
            placeholder: `Langkah ${state.step} · 🏢 Lantai 1 & Halaman (${rooms1F.length} ruang)`,
            rooms: rooms1F
          },
          {
            customId: CUSTOM_IDS.ROAMING_DEST_2F,
            placeholder: `Langkah ${state.step} · 🏛️ Lantai 2 (${rooms2F.length} ruang)`,
            rooms: rooms2F
          },
          {
            customId: CUSTOM_IDS.ROAMING_DEST_B1F,
            placeholder: `Langkah ${state.step} · 🕳️ Bawah Tanah B1F (${roomsB1F.length} ruang)`,
            rooms: roomsB1F
          }
        ];

        for (const fm of floorMenus) {
          if (fm.rooms.length === 0) continue;
          const menu = new StringSelectMenuBuilder()
            .setCustomId(fm.customId)
            .setPlaceholder(fm.placeholder)
            .addOptions(fm.rooms.slice(0, 25).map(toRoomOption));
          components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
        }
      }

      const btnRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.ROAMING_STAY_BTN)
          .setLabel('🧍 Diam')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!isStep),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.VIEW_PERSONAL_MAP)
          .setLabel(`🗺️ ${theme.ui.buttons.viewMap}`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(!renderCache.getPublicMap() && renderCache.getCachedPlayerCount() === 0),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.SPECIAL_ACTION)
          .setLabel(`🩸 ${theme.ui.buttons.specialAction}`)
          .setStyle(ButtonStyle.Danger)
          .setDisabled(!isStep && !isPreReturnPause),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CHECK_ROLE)
          .setLabel(theme.ui.buttons.checkRole)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.GIMMICK_GUIDE)
          .setLabel(`📖 ${theme.ui.buttons.gimmickGuide}`)
          .setStyle(ButtonStyle.Secondary)
      );
      components.push(btnRow);
      const devRow = buildDevTestControlRow(true);
      if (devRow) components.push(devRow);

      return { embeds: [embed], components, files };
    }

    // 5. VOTE_RESULT (pause showing anonymous verdict card before next Roaming cycle)
    if (state.phase === 'VOTE_RESULT' && state.lastVoteResolution) {
      const verdictCard = renderCache.getEventCard();
      if (verdictCard) {
        files.push(new AttachmentBuilder(verdictCard, { name: 'lockstep-verdict.webp' }));
        embed.setImage('attachment://lockstep-verdict.webp');
      }

      const res = state.lastVoteResolution;
      if (res.executedDisplayName) {
        descLines.push(`⚖️ Sidang memutuskan: **${res.executedDisplayName}** dieksekusi.`);
      } else if (res.reason === 'tie_no_execution') {
        descLines.push('⚖️ Hasil suara seri — **tidak ada yang dieksekusi**.');
      } else {
        descLines.push('⚖️ Sidang sepakat **Skip Voting**.');
      }

      const tallyLines = Object.entries(res.tally)
        .sort((a, b) => b[1] - a[1])
        .map(([target, count]) => {
          const label = target === 'SKIP' ? 'Skip' : (state.players[target]?.displayName ?? target);
          return `• **${label}**: ${count} suara`;
        });
      descLines.push(
        tallyLines.length > 0 ? tallyLines.join('\n') : '_Tidak ada suara masuk._',
        '*(Voting bersifat anonim. Peran asli hanya dibuka saat game berakhir.)*'
      );

      embed
        .setColor(res.executedPlayerId ? 0x8b1e24 : 0x3f6a58)
        .setTitle(`⚖️ Siklus ${state.cycle} — ${theme.ui.voteResultTitle}`)
        .setDescription(descLines.join('\n'));

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.CHECK_ROLE)
          .setLabel(theme.ui.buttons.checkRole)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.GIMMICK_GUIDE)
          .setLabel(`📖 ${theme.ui.buttons.gimmickGuide}`)
          .setStyle(ButtonStyle.Secondary)
      );
      if (webActive) {
        row.addComponents(buildWebBoardButton());
      }
      const components = [row];
      const devRow = buildDevTestControlRow();
      if (devRow) components.push(devRow);

      return { embeds: [embed], components, files };
    }

    // 6. DAY_REPORT & DISCUSSION_VOTE
    const report = state.lastCycleReport;
    const cardBuf = renderCache.getEventCard();
    if (cardBuf) {
      files.push(new AttachmentBuilder(cardBuf, { name: 'lockstep-report.webp' }));
      embed.setImage('attachment://lockstep-report.webp');
    }

    const voteCount = Object.keys(state.votes).length;
    descLines.push(`🎙️ Pemain hidup sudah di-unmute di <#${voiceChannelId}> (kembali ke **Ruang Sidang**).`);

    if (report) {
      if (report.corpseDiscoveries.length > 0) {
        for (const d of report.corpseDiscoveries) {
          const rName = nodeMap.get(d.roomId)?.name ?? d.roomId;
          const temp = d.temperature === 'warm' ? 'hangat' : 'dingin';
          descLines.push(
            `🩸 **Mayat Ditemukan:** **${d.victimName}** di **${rName}** oleh **${d.finderName}** (kondisi: *${temp}*).`
          );
        }
      }
      if (report.missingNotices.length > 0) {
        for (const m of report.missingNotices) {
          descLines.push(
            `❓ **Tidak Kembali:** **${m.victimName}** hilang — jejak terakhir terputus di **Lantai ${m.lastFloor}** (TKP belum ditemukan).`
          );
        }
      }
      if (report.corpseDiscoveries.length === 0 && report.missingNotices.length === 0) {
        descLines.push('✨ Tidak ada korban jiwa yang dilaporkan pada siklus ini.');
      }
      if (report.abandonedAnomalies.length > 0) {
        for (const anom of report.abandonedAnomalies) {
          descLines.push(`⚠️ ${theme.ui.anomalyWarning(anom.roomName, anom.suspectNames)}`);
        }
      }
      descLines.push(`📊 Tugas selesai siklus ini: **${report.tasksCompletedThisCycle}**`);
    }

    if (state.phase === 'DISCUSSION_VOTE') {
      descLines.push(
        `🗳️ Voting anonim masuk: **${voteCount}/${alivePlayers.length}** (mayoritas langsung mengunci putusan).`
      );
    }

    const aliveList = alivePlayers
      .map((p) => {
        const voted = state.phase === 'DISCUSSION_VOTE' && state.votes[p.id] ? '🗳️' : '•';
        const dc = disconnectedPlayerIds.has(p.id) ? '🔌' : '';
        return `${voted} ${formatBotTag(p.isBotAi)}**${p.displayName}**${dc}`;
      })
      .join(' · ');

    const deadPlayers = activePlayers.filter((p) => !p.alive);
    const deadList =
      deadPlayers.length > 0
        ? deadPlayers
            .map((p) => `💀 ${formatBotTag(p.isBotAi)}~~${p.displayName}~~ (S${p.deathCycle ?? '?'})`)
            .join(' · ')
        : '_Belum ada_';

    embed
      .setColor(state.phase === 'DAY_REPORT' ? 0x9e2a2b : 0x5c4b3b)
      .setTitle(
        `🕯️ Siklus ${state.cycle} — ${
          state.phase === 'DAY_REPORT' ? theme.ui.dayReportTitle : theme.ui.discussionVoteTitle
        }`
      )
      .setDescription(descLines.join('\n'))
      .addFields(
        { name: `Hidup (${alivePlayers.length})`, value: aliveList || '_Kosong_' },
        { name: `Gugur (${deadPlayers.length})`, value: deadList }
      );

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.CHECK_ROLE)
        .setLabel(theme.ui.buttons.checkRole)
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.VIEW_PERSONAL_MAP)
        .setLabel(`🗺️ ${theme.ui.buttons.viewMap}`)
        .setStyle(ButtonStyle.Success)
        .setDisabled(!state.lastStepResult),
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.VOTE_PANEL)
        .setLabel(theme.ui.buttons.vote)
        .setStyle(ButtonStyle.Danger)
        .setDisabled(state.phase !== 'DISCUSSION_VOTE'),
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.GIMMICK_GUIDE)
        .setLabel(`📖 ${theme.ui.buttons.gimmickGuide}`)
        .setStyle(ButtonStyle.Secondary)
    );
    if (webActive) {
      row.addComponents(buildWebBoardButton());
    }
    const components = [row];
    const devRow = buildDevTestControlRow();
    if (devRow) components.push(devRow);

    return { embeds: [embed], components, files };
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
        // Recreate anchor message if deleted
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
