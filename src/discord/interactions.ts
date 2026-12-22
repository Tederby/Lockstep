import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type StringSelectMenuInteraction
} from 'discord.js';
import { getRoomGimmick, listRoomGimmicks } from '../config/gimmicks.js';
import { getSelectableNodes } from '../config/mapLoader.js';
import { getTheme, listThemeIds } from '../config/themes.js';
import { canViewSpectatorMap, getAlivePlayers, submitStepIntent } from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import type { DevilActionMode, SpectatorMapMode } from '../engine/types.js';
import { CUSTOM_IDS } from './dashboardManager.js';
import type {
  DevTestRoleOverride,
  GameController,
  GuildSession,
  PlayerStepDraft
} from './gameController.js';

function formatSpectatorModeLabel(mode: SpectatorMapMode): string {
  if (mode === 'all') return 'Arwah & Penonton';
  if (mode === 'dead_only') return 'Arwah Saja';
  return 'Mati (Denah Publik)';
}

function buildLobbySettingsPanel(session: GuildSession): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<StringSelectMenuBuilder>>;
} {
  const cfg = session.state.config;
  const theme = getTheme(cfg.themeId);
  const roamingValue = `${cfg.roamingStepsPerCycle}:${cfg.roamingStepDurationSeconds}`;
  const taskValue = `${cfg.selectiveTaskRatio}:${cfg.highRiskTaskCount}`;
  const themeSpecValue = `${cfg.themeId}:${cfg.spectatorMapMode}`;

  const embed = new EmbedBuilder()
    .setColor(0x8c622b)
    .setTitle('⚙️ Pengaturan Sesi Lockstep')
    .setDescription(
      [
        `• Jumlah ${theme.factions.EVIL.name}: **${cfg.evilCount}**`,
        `• Roaming: **${cfg.roamingStepsPerCycle} step × ${cfg.roamingStepDurationSeconds}d**`,
        `• Durasi Rapat / Voting: **${cfg.briefingDurationSeconds}d**`,
        `• Tugas: **${Math.round(cfg.selectiveTaskRatio * 100)}%** (${cfg.highRiskTaskCount} Risiko Tinggi)`,
        `• Peta Pengamat: **${formatSpectatorModeLabel(cfg.spectatorMapMode)}**`,
        `• Tema: **${theme.title}**`
      ].join('\n')
    );

  // Exactly 5 ActionRows (Discord limit!)
  const evilMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.CFG_SELECT_EVIL)
    .setPlaceholder(`Jumlah ${theme.factions.EVIL.name}`)
    .addOptions([1, 2, 3].map((n) => ({
      label: `${n} ${theme.factions.EVIL.name}`,
      value: String(n),
      default: cfg.evilCount === n
    })));

  const roamingOptions: Array<[number, number]> = [
    [3, 15],
    [3, 25],
    [3, 40],
    [3, 60],
    [4, 15],
    [4, 25],
    [4, 40],
    [4, 60]
  ];
  const roamingMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.CFG_SELECT_ROAMING)
    .setPlaceholder('Langkah & Durasi Roaming')
    .addOptions(
      roamingOptions.map(([steps, dur]) => {
        const val = `${steps}:${dur}`;
        return {
          label: `${steps} Step × ${dur} detik`,
          value: val,
          default: roamingValue === val
        };
      })
    );

  const meetingMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.CFG_SELECT_MEETING)
    .setPlaceholder('Durasi Rapat & Voting')
    .addOptions(
      [120, 180, 300].map((sec) => ({
        label: `${Math.round(sec / 60)} menit (${sec}d)`,
        value: String(sec),
        default: cfg.briefingDurationSeconds === sec
      }))
    );

  const taskOptions: Array<[number, number]> = [];
  for (const ratio of [0.4, 0.5, 0.6]) {
    for (const high of [1, 2, 3]) {
      taskOptions.push([ratio, high]);
    }
  }
  const taskMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.CFG_SELECT_TASKS)
    .setPlaceholder('Rasio Tugas & Tugas Risiko Tinggi')
    .addOptions(
      taskOptions.map(([ratio, high]) => {
        const val = `${ratio}:${high}`;
        return {
          label: `${Math.round(ratio * 100)}% Pemain • ${high} Risiko Tinggi`,
          value: val,
          default: taskValue === val
        };
      })
    );

  const spectatorModes: SpectatorMapMode[] = ['dead_only', 'all', 'off'];
  const themeSpecOptions = listThemeIds().flatMap((tid) => {
    const t = getTheme(tid);
    const shortTitle = t.id === 'lockstep_manor' ? 'Prison Manor' : 'Bangsal Abu';
    return spectatorModes.map((mode) => {
      const val = `${tid}:${mode}`;
      return {
        label: `${shortTitle} • Pengamat: ${formatSpectatorModeLabel(mode)}`,
        description:
          mode === 'all'
            ? 'Arwah & penonton melihat semua pemain'
            : mode === 'dead_only'
              ? 'Hanya pemain gugur melihat semua pemain'
              : 'Pengamat hanya melihat denah publik',
        value: val,
        default: themeSpecValue === val
      };
    });
  });

  const themeSpectatorMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.CFG_SELECT_THEME_SPECTATOR)
    .setPlaceholder('Pilih Preset Tema & Peta Pengamat')
    .addOptions(themeSpecOptions);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(evilMenu),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(roamingMenu),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(meetingMenu),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(taskMenu),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(themeSpectatorMenu)
    ]
  };
}

function buildDevTestPanel(session: GuildSession): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
} {
  const dt = session.devTest;
  const theme = getTheme(session.state.config.themeId);
  const roleLabel =
    dt.humanRoleOverride === 'devil'
      ? 'Devil'
      : dt.humanRoleOverride === 'civilian'
        ? theme.factions.GOOD.name
        : 'Acak';

  const embed = new EmbedBuilder()
    .setColor(dt.enabled ? 0x3f6a58 : 0x5c4b3b)
    .setTitle('🧪 Pengaturan Mode Dev Test (Bot AI)')
    .setDescription(
      [
        `• Status: **${dt.enabled ? 'AKTIF' : 'NONAKTIF'}**`,
        `• Total Pemain (termasuk Bot AI): **${dt.targetTotalPlayers}**`,
        `• Override Peran Manusia: **${roleLabel}**`,
        '',
        '*Saat aktif, kursi kosong diisi Bot AI heuristik (deterministik) dan seluruh timer otomatis dimatikan. Gunakan tombol **⏭️ Next Phase** untuk memajukan fase.*'
      ].join('\n')
    );

  const toggleRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.DEV_TEST_TOGGLE)
      .setLabel(dt.enabled ? 'Matikan Dev Test' : 'Aktifkan Dev Test')
      .setStyle(dt.enabled ? ButtonStyle.Danger : ButtonStyle.Success)
  );

  const playersMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.DEV_TEST_PLAYERS)
    .setPlaceholder('Pilih Total Kursi Pemain')
    .addOptions(
      ([4, 6, 8, 10] as const).map((n) => ({
        label: `${n} Pemain`,
        description: 'Kursi kosong otomatis diisi Bot AI',
        value: String(n),
        default: dt.targetTotalPlayers === n
      }))
    );

  const roleMenu = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.DEV_TEST_ROLE)
    .setPlaceholder('Override Peran Tester Manusia')
    .addOptions([
      {
        label: 'Acak',
        description: 'Peran diacak normal',
        value: 'random',
        default: dt.humanRoleOverride === 'random'
      },
      {
        label: theme.factions.GOOD.name,
        description: `Paksa pemain manusia menjadi ${theme.factions.GOOD.name}`,
        value: 'civilian',
        default: dt.humanRoleOverride === 'civilian'
      },
      {
        label: 'Devil',
        description: 'Paksa pemain manusia menjadi Devil',
        value: 'devil',
        default: dt.humanRoleOverride === 'devil'
      }
    ]);

  return {
    embeds: [embed],
    components: [
      toggleRow,
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(playersMenu),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(roleMenu)
    ]
  };
}

function buildGimmickGuideEmbed(controller: GameController): EmbedBuilder {
  const nodeMap = getNodeMap(controller.map);
  const gimmicks = listRoomGimmicks();
  const lines = gimmicks.map((g) => {
    const node = nodeMap.get(g.roomId);
    const roomName = node?.name ?? g.roomId;
    const floor = node?.floor ?? '?';
    return `• **[${floor}] ${roomName} — ${g.name}**\n  ${g.shortDesc}`;
  });

  return new EmbedBuilder()
    .setColor(0x5c4b3b)
    .setTitle('📖 Panduan 8 Gimmick Ruangan Lockstep')
    .setDescription(
      'Setiap pemain hidup yang **mengakhiri langkah Roaming** di ruangan berikut otomatis memicu gimmicknya:\n\n' +
        lines.join('\n\n')
    );
}

function buildSpecialActionPanel(
  controller: GameController,
  session: GuildSession,
  playerId: string,
  draft: PlayerStepDraft
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>>;
} {
  const state = session.state;
  const player = state.players[playerId]!;
  const nodeMap = getNodeMap(controller.map);
  const currentRoomName = nodeMap.get(player.currentRoom)?.name ?? player.currentRoom;
  const hasSubmittedIntent = state.stepIntents[playerId] !== undefined;
  const destLabel =
    draft.destinationRoomId === 'STAY'
      ? 'Diam di Tempat'
      : (nodeMap.get(draft.destinationRoomId)?.name ?? draft.destinationRoomId);
  const destStatus = hasSubmittedIntent
    ? 'terkunci'
    : 'belum dipilih di dropdown';

  const task = state.cycleTasks[playerId];
  const alive = getAlivePlayers(state);
  const lines: string[] = [
    `📍 Lokasi Saat Ini: **${currentRoomName}**`,
    `🧭 Tujuan Langkah Ini: **${destLabel}** *(${destStatus})*`
  ];
  const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];

  if (player.faction === 'EVIL') {
    const modeLabel =
      draft.devilMode === 'ambush'
        ? '🗡️ Sergap Ruangan (Ambush)'
        : draft.devilMode === 'stalk'
          ? '👣 Buru Target (Stalk)'
          : '👁️ Jalan Normal';
    lines.push(
      `🩸 Kuota Eliminasi Siklus ${state.cycle}: ${state.cycleKillUsed ? '**Sudah Terpakai**' : '**Tersedia (1 kill)**'}`,
      `⚙️ Mode Langkah Ini: **${modeLabel}**`,
      `🙈 Abaikan Mayat: **${draft.ignoreCorpse ? 'ON (Lewati tanpa alarm)' : 'OFF (Lapor otomatis)'}**`
    );

    if (draft.devilMode === 'stalk' && !draft.devilTargetId) {
      lines.push(
        '⚠️ **Peringatan:** Mode **Buru Target** aktif, tetapi kamu **belum memilih pemain target** di dropdown bawah!'
      );
    }

    if (state.step <= 1) {
      lines.push('ℹ️ *Buru Target aktif mulai Langkah 2; di Langkah 1 gunakan Sergap Ruangan.*');
    } else if (state.devilStalkBlockedNextStep) {
      lines.push('⚠️ *Mode Buru Target sedang diblokir tugas risiko tinggi pada langkah ini.*');
    }

    // Live High-Risk Task Radar for Devil
    const highRiskRooms = Object.values(state.cycleTasks)
      .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
      .map((t) => nodeMap.get(t.roomId)?.shortLabel ?? t.roomId);
    lines.push(
      highRiskRooms.length > 0
        ? `📡 **Radar Tugas Tinggi:** ${highRiskRooms.join(', ')}`
        : '📡 **Radar Tugas Tinggi:** Tidak ada tugas risiko tinggi tersisa.'
    );

    // Multi-Devil live teammate visibility + private thread link
    const mates = alive.filter((p) => p.faction === 'EVIL' && p.id !== playerId);
    if (mates.length > 0) {
      const evilThreadId = controller.getEvilThreadId(session.guildId);
      if (evilThreadId) {
        lines.push(`💬 **Koordinasi Devil:** <#${evilThreadId}>`);
      }
      for (const mate of mates) {
        const mateDraft = session.drafts.get(mate.id);
        const mateRoom = nodeMap.get(mate.currentRoom)?.shortLabel ?? mate.currentRoom;
        const destLabel =
          !mateDraft || mateDraft.destinationRoomId === 'STAY'
            ? 'Diam / belum pilih'
            : (nodeMap.get(mateDraft.destinationRoomId)?.shortLabel ?? mateDraft.destinationRoomId);
        const mateMode = mateDraft?.devilMode ?? 'none';
        lines.push(`🤝 **${mate.displayName}** (di ${mateRoom}) → **${destLabel}** [${mateMode}]`);
      }
    }

    // Mode dropdown
    const modeMenu = new StringSelectMenuBuilder()
      .setCustomId(CUSTOM_IDS.DEVIL_MODE_SELECT)
      .setPlaceholder('Pilih Mode Devil Langkah Ini')
      .addOptions([
        { label: 'Jalan Normal', description: 'Berpindah biasa tanpa eliminasi', value: 'none', default: draft.devilMode === 'none' },
        { label: 'Sergap Ruangan (Ambush)', description: 'Bunuh jika berakhir bersama tepat 1 Manusia (tidak buang kuota bila gagal)', value: 'ambush', default: draft.devilMode === 'ambush' },
        { label: 'Buru Target (Stalk)', description: 'Kejar BFS ke ruangan tujuan target langkah ini', value: 'stalk', default: draft.devilMode === 'stalk' }
      ]);
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(modeMenu));

    if (draft.devilMode === 'stalk') {
      const goodTargets = alive.filter((p) => p.faction === 'GOOD');
      if (goodTargets.length > 0) {
        const targetMenu = new StringSelectMenuBuilder()
          .setCustomId(CUSTOM_IDS.DEVIL_TARGET_SELECT)
          .setPlaceholder('Pilih Target Buru')
          .addOptions(
            goodTargets.slice(0, 25).map((t) => ({
              label: t.displayName,
              value: t.id,
              default: draft.devilTargetId === t.id
            }))
          );
        components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(targetMenu));
      }
    }

    // Blackout switch target selector for Devil (ext_warehouse / ext_sunroom)
    const selectableRooms = getSelectableNodes(controller.map).slice(0, 25);
    const blackoutMenu = new StringSelectMenuBuilder()
      .setCustomId(CUSTOM_IDS.GIMMICK_ROOM_SELECT)
      .setPlaceholder('Target Saklar Blackout (jika masuk Gudang Luar / Sunroom)')
      .addOptions(
        selectableRooms.map((r) => ({
          label: r.name,
          value: r.id,
          default: draft.gimmickTargetRoomId === r.id
        }))
      );
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(blackoutMenu));

    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.DEVIL_IGNORE_CORPSE_TOGGLE)
          .setLabel(draft.ignoreCorpse ? '✅ Abaikan Mayat: ON' : '🙈 Abaikan Mayat: OFF')
          .setStyle(draft.ignoreCorpse ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
    );
  } else {
    // Good player panel: Task status + current room gimmick + vote-box target selector
    if (task) {
      const taskRoom = nodeMap.get(task.roomId)?.name ?? task.roomId;
      const riskLabel = task.risk === 'high' ? '⚠️ RISIKO TINGGI (Terbaca Radar Devil)' : 'Normal';
      lines.push(
        `🔧 **Tugas Siklus Ini:** **${task.taskTitle}** di **${taskRoom}** [${riskLabel}]`,
        `Status: ${task.completed ? `✅ Selesai (${task.rewardClue ?? ''})` : '⏳ Belum dikerjakan — otomatis selesai saat kamu mengakhiri langkah di ruangan itu.'}`
      );
    } else {
      lines.push('🔧 **Tugas Siklus Ini:** Tidak ada tugas khusus (bebas berpatroli atau cek gimmick).');
    }

    const activeGimmick = getRoomGimmick(player.currentRoom);
    if (activeGimmick) {
      lines.push(`✨ **Gimmick Ruangan Ini (${activeGimmick.name}):** ${activeGimmick.shortDesc}`);
    }

    const otherPlayers = alive.filter((p) => p.id !== playerId);
    if (otherPlayers.length > 0) {
      const targetMenu = new StringSelectMenuBuilder()
        .setCustomId(CUSTOM_IDS.GIMMICK_PLAYER_SELECT)
        .setPlaceholder('Target Kotak Suara (jika berakhir di Ruang Sidang)')
        .addOptions(
          otherPlayers.slice(0, 25).map((p) => ({
            label: p.displayName,
            description: 'Cek pilihan voting anonim pemain ini di rapat terakhir',
            value: p.id,
            default: draft.gimmickTargetPlayerId === p.id
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(targetMenu));
    }
  }

  const embed = new EmbedBuilder()
    .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x5c4b3b)
    .setTitle(
      player.faction === 'EVIL'
        ? `🩸 Aksi Khusus Devil — Siklus ${state.cycle} · Langkah ${state.step}`
        : `⚡ Aksi Khusus & Tugas — Siklus ${state.cycle} · Langkah ${state.step}`
    )
    .setDescription(lines.join('\n'));

  return { embeds: [embed], components };
}

export async function handleButtonInteraction(
  interaction: ButtonInteraction,
  controller: GameController
): Promise<void> {
  if (!interaction.guild) return;
  const guild = interaction.guild;
  const session = controller.getSession(guild.id);
  const id = interaction.customId;

  if (!session) {
    await interaction.reply({
      content: 'Belum ada sesi Lockstep aktif. Jalankan `/lockstep lobby` dulu.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  const isManager = controller.canManageSession(guild.id, interaction.user.id, interaction.memberPermissions);

  // Lobby Host-gated controls
  if (
    id === CUSTOM_IDS.RESET_LOBBY ||
    id === CUSTOM_IDS.LOBBY_SETTINGS ||
    id === CUSTOM_IDS.DEV_TEST_PANEL ||
    id === CUSTOM_IDS.DEV_TEST_TOGGLE ||
    id === CUSTOM_IDS.DEV_NEXT_PHASE ||
    id === CUSTOM_IDS.TOGGLE_VOICE_SFX ||
    id === CUSTOM_IDS.START_GAME
  ) {
    if (!isManager) {
      await interaction.reply({
        content: '⛔ Hanya **Host Lobby** atau admin server yang bisa mengatur/memulai sesi.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
  }

  if (id === CUSTOM_IDS.GIMMICK_GUIDE) {
    await interaction.reply({
      embeds: [buildGimmickGuideEmbed(controller)],
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  if (id === CUSTOM_IDS.TOGGLE_VOICE_SFX) {
    await interaction.deferUpdate();
    await controller.updateLobbySettings(guild, {
      voiceSfxEnabled: !session.state.config.voiceSfxEnabled
    });
    return;
  }

  if (id === CUSTOM_IDS.RESET_LOBBY) {
    await interaction.deferUpdate();
    await controller.openOrResetLobby(guild);
    return;
  }

  if (id === CUSTOM_IDS.LOBBY_SETTINGS) {
    if (session.state.phase !== 'LOBBY') {
      await interaction.reply({
        content: 'Pengaturan sesi hanya bisa diubah saat fase **LOBBY**.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const panel = buildLobbySettingsPanel(session);
    await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    return;
  }

  if (id === CUSTOM_IDS.DEV_TEST_PANEL) {
    if (session.state.phase !== 'LOBBY') {
      await interaction.reply({
        content: 'Pengaturan Dev Test hanya bisa dibuka saat fase **LOBBY**.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const panel = buildDevTestPanel(session);
    await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    return;
  }

  if (id === CUSTOM_IDS.DEV_TEST_TOGGLE) {
    await interaction.deferUpdate();
    const displayName =
      interaction.member && 'displayName' in interaction.member && typeof interaction.member.displayName === 'string'
        ? interaction.member.displayName
        : interaction.user.username;
    await controller.configureDevTest(
      guild,
      { enabled: !session.devTest.enabled },
      { id: interaction.user.id, displayName }
    );
    const panel = buildDevTestPanel(session);
    await interaction.editReply(panel);
    return;
  }

  if (id === CUSTOM_IDS.DEV_NEXT_PHASE) {
    await interaction.deferUpdate();
    const res = await controller.advanceDevTestPhase(guild);
    if (!res.ok) {
      await interaction.followUp({
        content: `⚠️ ${res.error ?? 'Tidak bisa memajukan fase.'}`,
        flags: MessageFlags.Ephemeral
      });
    }
    return;
  }

  if (id === CUSTOM_IDS.TOGGLE_SPECTATOR) {
    const isSpec = await controller.toggleSpectator(guild, interaction.user.id);
    await interaction.reply({
      content: isSpec ? '👀 Kamu masuk **Mode Penonton**.' : '🎮 Kamu kembali jadi **Pemain Aktif**.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  if (id === CUSTOM_IDS.VOTE_TRANSFER_HOST) {
    const res = await controller.castHostTransferVote(guild, interaction.user.id);
    if (res.required === 0) {
      await interaction.reply({
        content: 'Vote ganti Host hanya tersedia saat ada minimal 2 pemain aktif di Lobby.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const newHostName = res.newHostId ? (session.state.players[res.newHostId]?.displayName ?? res.newHostId) : '?';
    await interaction.reply({
      content: res.transferred
        ? `👑 Host berhasil dipindahkan ke **${newHostName}**!`
        : `🔁 Suara ganti Host tercatat (**${res.votes}/${res.required}**).`,
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  if (id === CUSTOM_IDS.START_GAME) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await controller.startMatch(guild);
    await interaction.editReply(
      res.ok
        ? '🕯️ Permainan dimulai! Rapat awal dibuka di **Ruang Sidang**.'
        : `⚠️ ${res.error ?? 'Tidak bisa memulai game.'}`
    );
    return;
  }

  if (id === CUSTOM_IDS.BRIEFING_READY) {
    // Immediate deferUpdate() before heavy transition (VC mute + overview pre-render)
    await interaction.deferUpdate();
    await controller.toggleBriefingReady(guild, interaction.user.id);
    return;
  }

  // Persistent identity card (clickable anytime)
  if (id === CUSTOM_IDS.CHECK_ROLE) {
    const player = session.state.players[interaction.user.id];
    const theme = getTheme(session.state.config.themeId);
    if (!player || player.spectator || !player.role || !player.faction) {
      await interaction.reply({
        content: '👀 Kamu berstatus **Penonton (Spectator)**.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const roleCopy = theme.roles[player.role];
    const factionCopy = theme.factions[player.faction];
    const nodeMap = getNodeMap(controller.map);
    const roomName = nodeMap.get(player.currentRoom)?.name ?? player.currentRoom;

    const lines = [
      `🎭 **Identitas:** ${roleCopy.name} (${factionCopy.name})`,
      `📖 ${roleCopy.shortDesc}`,
      `🧭 ${roleCopy.stepInstruction}`,
      `📍 **Lokasi Terakhir:** ${roomName}`,
      `❤️ **Status:** ${player.alive ? 'Hidup' : `Gugur (Siklus ${player.deathCycle ?? '?'})`}`
    ];

    if (player.faction === 'EVIL') {
      const mates = Object.values(session.state.players)
        .filter((p) => p.faction === 'EVIL' && p.id !== player.id)
        .map((p) => p.displayName);
      if (mates.length > 0) {
        lines.push(`🤝 **Rekan Devil:** ${mates.join(', ')}`);
      }
      const evilThreadId = controller.getEvilThreadId(guild.id);
      if (evilThreadId) {
        lines.push(`💬 **Thread Koordinasi:** <#${evilThreadId}>`);
      }
    } else {
      const task = session.state.cycleTasks[player.id];
      if (task) {
        const taskRoom = nodeMap.get(task.roomId)?.name ?? task.roomId;
        lines.push(
          `🔧 **Tugas Siklus ${session.state.cycle}:** **${task.taskTitle}** di **${taskRoom}** [${task.risk === 'high' ? 'RISIKO TINGGI' : 'Normal'}] — ${task.completed ? '✅ Selesai' : '⏳ Belum'}`
        );
      }
    }

    const embed = new EmbedBuilder()
      .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x3f6a58)
      .setTitle(`Kartu Identitas — ${player.displayName}`)
      .setDescription(lines.join('\n'));
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  // Ephemeral Special Action Panel (Devil dual-mode / Good task & gimmick target)
  if (id === CUSTOM_IDS.SPECIAL_ACTION) {
    if (session.state.phase !== 'ROAMING_STEP' && session.state.phase !== 'BRIEFING_MEETING') {
      await interaction.reply({
        content: 'Aksi Khusus hanya tersedia saat Briefing atau langkah Roaming.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.reply({
        content: 'Kamu tidak bisa memakai Aksi Khusus (Penonton atau sudah gugur).',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const panel = buildSpecialActionPanel(controller, session, interaction.user.id, draft);
    await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    return;
  }

  if (id === CUSTOM_IDS.DEVIL_IGNORE_CORPSE_TOGGLE) {
    if (session.transitioning || session.state.phase !== 'ROAMING_STEP') {
      await interaction.update({ content: '⚠️ Langkah sudah selesai.', embeds: [], components: [] });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.update({ content: '⚠️ Sesi tidak aktif.', embeds: [], components: [] });
      return;
    }
    draft.ignoreCorpse = !draft.ignoreCorpse;
    if (session.state.stepIntents[interaction.user.id]) {
      session.state = submitStepIntent(
        session.state,
        {
          playerId: interaction.user.id,
          destinationRoomId: draft.destinationRoomId,
          devilMode: draft.devilMode,
          devilTargetId: draft.devilTargetId,
          ignoreCorpse: draft.ignoreCorpse,
          gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
          gimmickTargetRoomId: draft.gimmickTargetRoomId
        },
        controller.map
      );
    }
    const panel = buildSpecialActionPanel(controller, session, interaction.user.id, draft);
    await interaction.update(panel);
    return;
  }

  // VIEW_PERSONAL_MAP — STRICTLY serves pre-rendered RAM buffer (ZERO on-demand rendering!)
  if (id === CUSTOM_IDS.VIEW_PERSONAL_MAP) {
    const sim = session.state.lastStepResult;
    if (!sim) {
      await interaction.reply({
        content: 'Belum ada hasil langkah yang selesai.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const player = session.state.players[interaction.user.id];
    const nodeMap = getNodeMap(controller.map);
    const ext = session.renderCache.getFormat();

    if (!player || player.spectator || !player.alive) {
      if (canViewSpectatorMap(session.state, interaction.user.id)) {
        const specBuf =
          session.renderCache.getSpectatorMap() ?? session.renderCache.getPublicMap();
        const files = specBuf
          ? [new AttachmentBuilder(specBuf, { name: `lockstep-spectator.${ext}` })]
          : [];
        const lines: string[] = [];

        const aliveDevils = getAlivePlayers(session.state)
          .filter((p) => p.faction === 'EVIL')
          .map((p) => `**${p.displayName}**`);
        lines.push(
          aliveDevils.length > 0
            ? `🔴 **Devil Hidup:** ${aliveDevils.join(', ')}`
            : '🔴 **Devil Hidup:** _Tidak ada_'
        );

        if (sim.kills.length > 0) {
          for (const k of sim.kills) {
            const rName = nodeMap.get(k.roomId)?.shortLabel ?? k.roomId;
            lines.push(`🗡️ **Eliminasi:** **${k.victimName}** di **${rName}** (${k.mode})`);
          }
        } else if (sim.abortedKills.length > 0) {
          for (const ak of sim.abortedKills) {
            const kName = session.state.players[ak.killerId]?.displayName ?? ak.killerId;
            const rName = nodeMap.get(ak.roomId)?.shortLabel ?? ak.roomId;
            lines.push(`⚠️ **Kill Batal:** ${kName} di **${rName}** (${ak.reason})`);
          }
        }

        const hiddenCorpses = sim.nextCorpses.filter((c) => !c.discovered);
        if (hiddenCorpses.length > 0) {
          const items = hiddenCorpses.map((c) => {
            const rName = nodeMap.get(c.roomId)?.shortLabel ?? c.roomId;
            return `**${c.victimName}** (${rName})`;
          });
          lines.push(`🩸 **Mayat Tersembunyi:** ${items.join(', ')}`);
        }

        if (sim.taskCompletions.length > 0) {
          const items = sim.taskCompletions.map((tc) => {
            const pName = session.state.players[tc.playerId]?.displayName ?? tc.playerId;
            const rName = nodeMap.get(tc.roomId)?.shortLabel ?? tc.roomId;
            return `${pName} (${tc.taskTitle} @ ${rName})`;
          });
          lines.push(`✅ **Tugas Selesai:** ${items.join(', ')}`);
        }

        const eventLines: string[] = [];
        for (const g of sim.gimmickOutcomes) {
          const pName = session.state.players[g.playerId]?.displayName ?? g.playerId;
          eventLines.push(`• ${pName} — *${g.gimmickName}*`);
        }
        for (const rev of sim.tkpRevisits) {
          const pName = session.state.players[rev.playerId]?.displayName ?? rev.playerId;
          eventLines.push(`• ${pName} — TKP ${rev.victimName} (${rev.action})`);
        }
        if (eventLines.length > 0) {
          lines.push(`✨ **Gimmick/TKP:**\n${eventLines.join('\n')}`);
        }

        const embed = new EmbedBuilder()
          .setColor(0x3f6a58)
          .setTitle(`👁️ Peta Pengamat (Omniscient) — Siklus ${sim.cycle} · Langkah ${sim.step}`)
          .setDescription(lines.join('\n'))
          .setImage(`attachment://lockstep-spectator.${ext}`);

        await interaction.reply({ embeds: [embed], files, flags: MessageFlags.Ephemeral });
        return;
      }

      const pubBuf = session.renderCache.getPublicMap();
      const files = pubBuf ? [new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` })] : [];
      await interaction.reply({
        content: '👀 Kamu hanya melihat **Denah Publik** *(Peta Pengamat tidak aktif untuk statusmu)*.',
        files,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const buf = session.renderCache.getPlayerMap(player.id);
    const files = buf ? [new AttachmentBuilder(buf, { name: `lockstep-personal.${ext}` })] : [];
    const lines: string[] = [];
    const goodIntel = sim.goodIntelByPlayer[player.id];
    const devilIntel = sim.devilIntelByPlayer[player.id];

    if (goodIntel) {
      const startName = nodeMap.get(goodIntel.path.startRoomId)?.shortLabel ?? goodIntel.path.startRoomId;
      const endName = nodeMap.get(goodIntel.path.endRoomId)?.shortLabel ?? goodIntel.path.endRoomId;
      lines.push(`🧭 **Jejak Langkah Ini:** ${startName} → ${endName}`);

      if (goodIntel.sightings.length === 0) {
        lines.push('👁️ **Petunjuk 3 Tingkat:** Tidak melihat atau mendengar siapa pun.');
      } else {
        lines.push('👁️ **Petunjuk 3 Tingkat:**');
        for (const s of goodIntel.sightings) {
          const where =
            s.source === 'edge_swap' && s.edge
              ? `koridor ${nodeMap.get(s.edge[0])?.shortLabel ?? s.edge[0]} ↔ ${nodeMap.get(s.edge[1])?.shortLabel ?? s.edge[1]}`
              : (nodeMap.get(s.nodeId ?? '')?.name ?? s.nodeId ?? 'koridor');
          if (s.clueTier === 'explicit') {
            lines.push(`• Di **${where}**: berpapasan/sekamar dengan **${s.otherDisplayName}** *(Eksplisit)*`);
          } else if (s.clueTier === 'implicit_count') {
            lines.push(`• Lewat pintu **${where}**: terlihat **${s.count} orang** *(Implisit Lv2)*`);
          } else {
            lines.push(`• Dekat **${where}**: ada **suara/kehadiran orang** *(Implisit Lv1)*`);
          }
        }
      }

      if (goodIntel.gimmickOutcome) {
        lines.push(`✨ **${goodIntel.gimmickOutcome.gimmickName}:** ${goodIntel.gimmickOutcome.summary}`);
      }
      if (goodIntel.taskCompletion) {
        lines.push(`✅ **Tugas Selesai (${goodIntel.taskCompletion.taskTitle}):** ${goodIntel.taskCompletion.rewardClue}`);
      }
      if (goodIntel.tkpRevisit) {
        lines.push(`🔍 **Investigasi TKP:** ${goodIntel.tkpRevisit.summary}`);
      }
    } else if (devilIntel) {
      const startName = nodeMap.get(devilIntel.path.startRoomId)?.shortLabel ?? devilIntel.path.startRoomId;
      const endName = nodeMap.get(devilIntel.path.endRoomId)?.shortLabel ?? devilIntel.path.endRoomId;
      lines.push(`🩸 **Jejak Aslimu:** ${startName} → ${endName}`);

      if (devilIntel.killSummary) {
        const roomName = nodeMap.get(devilIntel.killSummary.roomId)?.name ?? devilIntel.killSummary.roomId;
        lines.push(`🗡️ **Eliminasi Sukses (${devilIntel.killSummary.mode}):** **${devilIntel.killSummary.targetName}** di **${roomName}**.`);
      } else if (devilIntel.abortedKill) {
        lines.push(`⚠️ **Aksi Kill Batal (${devilIntel.abortedKill.reason}):** Kuota kill siklus ini masih utuh.`);
      }

      if (devilIntel.highRiskTaskRoomIds.length > 0) {
        const names = devilIntel.highRiskTaskRoomIds.map((rid) => nodeMap.get(rid)?.shortLabel ?? rid);
        lines.push(`📡 **Radar Tugas Tinggi:** ${names.join(', ')}`);
      }

      const expW = devilIntel.witnessAlerts.filter((w) => w.clueTier === 'explicit');
      const impW = devilIntel.witnessAlerts.filter((w) => w.clueTier !== 'explicit');
      if (devilIntel.witnessAlerts.length === 0) {
        lines.push('🟢 **Saksi:** 0 saksi langkah ini.');
      } else {
        if (expW.length > 0) {
          lines.push(`🔴 **Saksi Eksplisit (Identitas Terlihat):** ${expW.map((w) => `**${w.witnessDisplayName}**`).join(', ')}`);
        }
        if (impW.length > 0) {
          lines.push(`🟡 **Saksi Implisit (Identitas Aman):** ${impW.map((w) => `${w.witnessDisplayName} [${w.clueTier === 'implicit_count' ? 'pintu' : 'dinding'}]`).join(', ')}`);
        }
      }

      if (devilIntel.gimmickOutcome) {
        lines.push(`✨ **${devilIntel.gimmickOutcome.gimmickName}:** ${devilIntel.gimmickOutcome.summary}`);
      }
      if (devilIntel.tkpRevisit) {
        lines.push(`🧪 **Manipulasi TKP:** ${devilIntel.tkpRevisit.summary}`);
      }
    }

    const embed = new EmbedBuilder()
      .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x5c4b3b)
      .setTitle(`🗺️ Peta & Catatan — Siklus ${sim.cycle} · Langkah ${sim.step}`)
      .setDescription(lines.join('\n'))
      .setImage(`attachment://lockstep-personal.${ext}`);

    await interaction.reply({ embeds: [embed], files, flags: MessageFlags.Ephemeral });
    return;
  }

  // Voting Panel (anonymous tally)
  if (id === CUSTOM_IDS.VOTE_PANEL) {
    if (session.state.phase !== 'DISCUSSION_VOTE') {
      await interaction.reply({ content: 'Voting belum dibuka.', flags: MessageFlags.Ephemeral });
      return;
    }
    const voter = session.state.players[interaction.user.id];
    if (!voter || !voter.alive || voter.spectator) {
      await interaction.reply({ content: 'Hanya pemain hidup yang boleh ikut voting.', flags: MessageFlags.Ephemeral });
      return;
    }
    const alive = getAlivePlayers(session.state);
    const select = new StringSelectMenuBuilder()
      .setCustomId(CUSTOM_IDS.VOTE_SELECT)
      .setPlaceholder('Pilih target voting anonim (atau Skip)')
      .addOptions([
        { label: 'Lewati Voting (Skip)', value: 'SKIP', default: session.state.votes[voter.id] === 'SKIP' },
        ...alive.map((p) => ({
          label: p.displayName,
          value: p.id,
          default: session.state.votes[voter.id] === p.id
        }))
      ]);
    await interaction.reply({
      content: '🗳️ Pilihanmu bersifat **anonim** (hanya jumlah suara yang ditampilkan di putusan):',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      flags: MessageFlags.Ephemeral
    });
  }
}

export async function handleSelectMenuInteraction(
  interaction: StringSelectMenuInteraction,
  controller: GameController
): Promise<void> {
  if (!interaction.guild) return;
  const guild = interaction.guild;
  const session = controller.getSession(guild.id);
  const id = interaction.customId;
  const value = interaction.values[0];
  if (!session || !value) return;

  // CRITICAL: Public Dashboard dropdown! Always deferReply ephemeral (NEVER update the shared Dashboard!)
  if (id === CUSTOM_IDS.ROAMING_DEST_SELECT) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ok = await controller.submitRoamingChoice(guild, interaction.user.id, value);
    if (!ok) {
      await interaction.editReply('⚠️ Langkah ini sudah berakhir atau kamu tidak berstatus pemain hidup.');
      return;
    }
    const nodeMap = getNodeMap(controller.map);
    const destLabel = value === 'STAY' ? 'Diam di Tempat' : (nodeMap.get(value)?.name ?? value);
    await interaction.editReply(
      `✅ Pilihan **Langkah ${session.state.step}** tercatat (rahasia): **${destLabel}**.`
    );
    return;
  }

  if (id === CUSTOM_IDS.VOTE_SELECT) {
    await interaction.deferUpdate();
    const res = await controller.registerDayVote(guild, interaction.user.id, value);
    if (!res.ok) {
      await interaction.editReply({ content: '⚠️ Voting sudah ditutup.', components: [] });
      return;
    }
    const label = value === 'SKIP' ? 'Skip' : (session.state.players[value]?.displayName ?? value);
    await interaction.editReply({
      content: res.majorityReached
        ? `🗳️ Suaramu (**${label}**) tercatat — **mayoritas tercapai**, putusan langsung diumumkan!`
        : `🗳️ Suara anonimmu (**${label}**) tercatat.`,
      components: []
    });
    return;
  }

  // Host-gated Lobby Settings select menus
  if (
    id === CUSTOM_IDS.CFG_SELECT_EVIL ||
    id === CUSTOM_IDS.CFG_SELECT_ROAMING ||
    id === CUSTOM_IDS.CFG_SELECT_MEETING ||
    id === CUSTOM_IDS.CFG_SELECT_TASKS ||
    id === CUSTOM_IDS.CFG_SELECT_THEME_SPECTATOR
  ) {
    const isManager = controller.canManageSession(guild.id, interaction.user.id, interaction.memberPermissions);
    if (!isManager) {
      await interaction.reply({
        content: '⛔ Hanya **Host Lobby** atau admin server yang bisa mengubah pengaturan sesi.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    await interaction.deferUpdate();
    if (session.state.phase !== 'LOBBY') {
      await interaction.editReply({ content: '⚠️ Pengaturan sesi hanya bisa diubah saat Lobby.', embeds: [], components: [] });
      return;
    }

    if (id === CUSTOM_IDS.CFG_SELECT_EVIL) {
      await controller.updateLobbySettings(guild, { evilCount: Number(value) });
    } else if (id === CUSTOM_IDS.CFG_SELECT_ROAMING) {
      const [stepsStr, durStr] = value.split(':');
      const steps = Number(stepsStr);
      const dur = Number(durStr);
      if (Number.isFinite(steps) && Number.isFinite(dur)) {
        await controller.updateLobbySettings(guild, {
          roamingStepsPerCycle: steps,
          roamingStepDurationSeconds: dur
        });
      }
    } else if (id === CUSTOM_IDS.CFG_SELECT_MEETING) {
      const sec = Number(value);
      if (Number.isFinite(sec)) {
        await controller.updateLobbySettings(guild, {
          briefingDurationSeconds: sec,
          discussionVoteDurationSeconds: sec
        });
      }
    } else if (id === CUSTOM_IDS.CFG_SELECT_TASKS) {
      const [ratioStr, highStr] = value.split(':');
      const ratio = Number(ratioStr);
      const high = Number(highStr);
      if (Number.isFinite(ratio) && Number.isFinite(high)) {
        await controller.updateLobbySettings(guild, {
          selectiveTaskRatio: ratio,
          highRiskTaskCount: high
        });
      }
    } else if (id === CUSTOM_IDS.CFG_SELECT_THEME_SPECTATOR) {
      const [themeId, modeStr] = value.split(':');
      if (themeId && (modeStr === 'off' || modeStr === 'dead_only' || modeStr === 'all')) {
        await controller.updateLobbySettings(guild, {
          themeId,
          spectatorMapMode: modeStr as SpectatorMapMode
        });
      }
    }

    await interaction.editReply(buildLobbySettingsPanel(session));
    return;
  }

  // Host-gated Dev Test select menus
  if (id === CUSTOM_IDS.DEV_TEST_PLAYERS || id === CUSTOM_IDS.DEV_TEST_ROLE) {
    const isManager = controller.canManageSession(guild.id, interaction.user.id, interaction.memberPermissions);
    if (!isManager) {
      await interaction.reply({
        content: '⛔ Hanya **Host Lobby** atau admin server yang bisa mengatur mode Dev Test.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    await interaction.deferUpdate();
    if (session.state.phase !== 'LOBBY') {
      await interaction.editReply({ content: '⚠️ Dev Test hanya bisa diubah saat Lobby.', embeds: [], components: [] });
      return;
    }
    const displayName =
      interaction.member && 'displayName' in interaction.member && typeof interaction.member.displayName === 'string'
        ? interaction.member.displayName
        : interaction.user.username;

    if (id === CUSTOM_IDS.DEV_TEST_PLAYERS) {
      const num = Number(value);
      if (num === 4 || num === 6 || num === 8 || num === 10) {
        await controller.configureDevTest(
          guild,
          { targetTotalPlayers: num },
          { id: interaction.user.id, displayName }
        );
      }
    } else if (id === CUSTOM_IDS.DEV_TEST_ROLE) {
      if (value === 'random' || value === 'civilian' || value === 'devil') {
        await controller.configureDevTest(
          guild,
          { humanRoleOverride: value as DevTestRoleOverride },
          { id: interaction.user.id, displayName }
        );
      }
    }

    await interaction.editReply(buildDevTestPanel(session));
    return;
  }

  // Ephemeral Special Action select menus
  if (
    session.transitioning ||
    (session.state.phase !== 'ROAMING_STEP' && session.state.phase !== 'BRIEFING_MEETING')
  ) {
    await interaction.update({ content: '⚠️ Fase sudah berganti.', embeds: [], components: [] });
    return;
  }

  const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
  if (!draft) {
    await interaction.update({ content: '⚠️ Tidak dapat mengubah aksi.', embeds: [], components: [] });
    return;
  }

  if (id === CUSTOM_IDS.DEVIL_MODE_SELECT) {
    draft.devilMode = value as DevilActionMode;
  } else if (id === CUSTOM_IDS.DEVIL_TARGET_SELECT) {
    draft.devilTargetId = value;
  } else if (id === CUSTOM_IDS.GIMMICK_PLAYER_SELECT) {
    draft.gimmickTargetPlayerId = value;
  } else if (id === CUSTOM_IDS.GIMMICK_ROOM_SELECT) {
    draft.gimmickTargetRoomId = value;
  }

  if (session.state.phase === 'ROAMING_STEP' && session.state.stepIntents[interaction.user.id]) {
    session.state = submitStepIntent(
      session.state,
      {
        playerId: interaction.user.id,
        destinationRoomId: draft.destinationRoomId,
        devilMode: draft.devilMode,
        devilTargetId: draft.devilTargetId,
        ignoreCorpse: draft.ignoreCorpse,
        gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
        gimmickTargetRoomId: draft.gimmickTargetRoomId
      },
      controller.map
    );
  }

  const panel = buildSpecialActionPanel(controller, session, interaction.user.id, draft);
  await interaction.update(panel);
}
