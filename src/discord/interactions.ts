import {
  ActionRowBuilder,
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
import {
  getAlivePlayers,
  getKillableGoodTargetsInRoom,
  hasFreshCorpseDiscoveryTrigger,
  submitStepIntent
} from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import type { SpectatorMapMode } from '../engine/types.js';
import { CUSTOM_IDS } from './dashboardManager.js';
import type {
  DevTestRoleOverride,
  GameController,
  GuildSession,
  PlayerStepDraft
} from './gameController.js';
import { buildPersonalMapPayload } from './personalMapPayload.js';
import { isTutorialCustomId } from './tutorialManager.js';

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

  const isAuto = dt.pacingMode === 'auto';
  const embed = new EmbedBuilder()
    .setColor(dt.enabled ? 0x3f6a58 : 0x5c4b3b)
    .setTitle('🧪 Pengaturan Mode Dev Test (Bot AI)')
    .setDescription(
      [
        `• Status: **${dt.enabled ? 'AKTIF' : 'NONAKTIF'}**`,
        `• Total Pemain (termasuk Bot AI): **${dt.targetTotalPlayers}**`,
        `• Override Peran Manusia: **${roleLabel}**`,
        `• Pacing: **${isAuto ? 'Auto (Timer aktif seperti match asli)' : 'Manual (Next Phase)'}**`,
        '',
        '*Saat aktif, kursi kosong diisi Bot AI heuristik (deterministik). Pacing Manual/Auto dapat diubah live kapan saja di tengah game.*'
      ].join('\n')
    );

  const toggleRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.DEV_TEST_TOGGLE)
      .setLabel(dt.enabled ? 'Matikan Dev Test' : 'Aktifkan Dev Test')
      .setStyle(dt.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.DEV_PACING_TOGGLE)
      .setLabel(isAuto ? '⚡ Pacing: Auto' : '⏱️ Pacing: Manual')
      .setStyle(isAuto ? ButtonStyle.Success : ButtonStyle.Secondary)
      .setDisabled(!dt.enabled)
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

function buildStepConfirmationPayload(
  controller: GameController,
  session: GuildSession,
  playerId: string,
  destinationRoomId: string
): {
  content: string | null;
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
} {
  const state = session.state;
  const player = state.players[playerId]!;
  const draft = controller.getOrCreateDraft(session.guildId, playerId)!;
  const nodeMap = getNodeMap(controller.map);
  const alive = getAlivePlayers(state);
  const effectiveRoomId =
    destinationRoomId === 'STAY' ? player.currentRoom : destinationRoomId;
  const destLabel =
    destinationRoomId === 'STAY'
      ? `Diam di Tempat (${nodeMap.get(player.currentRoom)?.name ?? player.currentRoom})`
      : (nodeMap.get(destinationRoomId)?.name ?? destinationRoomId);

  const lines: string[] = [
    `⏳ **Langkah ${state.step} terkunci:** **${destLabel}**`,
    '*Peta & hasil langkah akan muncul otomatis di pesan ini begitu langkah selesai.*'
  ];

  // Automatic Task preview
  const task = state.cycleTasks[playerId];
  if (player.faction === 'GOOD' && task && !task.completed && task.roomId === effectiveRoomId) {
    lines.push(
      `🔧 **Tugas Otomatis:** **${task.taskTitle}** akan otomatis diselesaikan di akhir langkah.`
    );
  }

  // Automatic Room Gimmick preview
  const gimmick = getRoomGimmick(effectiveRoomId);
  if (gimmick) {
    lines.push(`✨ **Gimmick Otomatis (${gimmick.name}):** ${gimmick.shortDesc}`);
  }

  // Active TKP revisit preview
  const activeCorpse = state.corpses.find(
    (c) => c.discovered && c.tkpRevisitActive && c.roomId === effectiveRoomId
  );
  if (activeCorpse) {
    lines.push(
      player.faction === 'EVIL'
        ? `🔍 **TKP Aktif (${activeCorpse.victimName}):** Otomatis hapus jejak & tanam benang palsu.`
        : `🔍 **TKP Aktif (${activeCorpse.victimName}):** Otomatis periksa forensik arah pelarian.`
    );
  }

  const components: Array<
    ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>
  > = [];

  if (player.faction === 'EVIL') {
    const isPreReturnPause =
      state.phase === 'ROAMING_PAUSE' &&
      state.step >= state.config.roamingStepsPerCycle &&
      !hasFreshCorpseDiscoveryTrigger(state.lastStepResult?.corpseDiscoveries);
    const highRiskRooms = Object.values(state.cycleTasks)
      .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
      .map((t) => nodeMap.get(t.roomId)?.shortLabel ?? t.roomId);
    const killTargets = getKillableGoodTargetsInRoom(state, controller.map, playerId, isPreReturnPause);
    const armedKillName = draft.killTargetId
      ? (state.players[draft.killTargetId]?.displayName ?? draft.killTargetId)
      : null;

    lines.push(
      '',
      `🩸 Kuota Kill: ${state.cycleKillUsed ? '**Terpakai**' : '**Tersedia**'} · Abaikan Mayat: **${draft.ignoreCorpse ? 'ON' : 'OFF'}**` +
        (armedKillName ? ` · 🗡️ Target Kill: **${armedKillName}**` : '')
    );
    if (highRiskRooms.length > 0) {
      lines.push(`📡 **Radar Tugas Tinggi:** ${highRiskRooms.join(', ')}`);
    }

    const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.STEP_IGNORE_CORPSE)
        .setLabel('🙈 Abaikan Mayat')
        .setStyle(draft.ignoreCorpse ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
    if (killTargets.length === 1) {
      const target = killTargets[0]!;
      actionRow.addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.DEVIL_KILL_BTN)
          .setLabel(`🗡️ Bunuh ${target.displayName}`)
          .setStyle(ButtonStyle.Danger)
      );
    }
    if (armedKillName) {
      actionRow.addComponents(
        new ButtonBuilder()
          .setCustomId(CUSTOM_IDS.DEVIL_CLEAR_KILL)
          .setLabel('Batalkan Kill')
          .setStyle(ButtonStyle.Secondary)
      );
    }
    components.push(actionRow);

    if (killTargets.length >= 2) {
      components.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(CUSTOM_IDS.DEVIL_KILL_SELECT)
            .setPlaceholder('Pilih target kill di ruangan ini (ada saksi!)')
            .addOptions(
              killTargets.slice(0, 25).map((t) => ({
                label: `Bunuh ${t.displayName}`,
                description: 'Dieksekusi sebelum perpindahan langkah ini',
                value: t.id,
                default: draft.killTargetId === t.id
              }))
            )
        )
      );
    }

    if (effectiveRoomId === 'ext_warehouse' || effectiveRoomId === 'ext_sunroom') {
      const selectableRooms = getSelectableNodes(controller.map).slice(0, 25);
      const roomMenu = new StringSelectMenuBuilder()
        .setCustomId(CUSTOM_IDS.STEP_GIMMICK_ROOM)
        .setPlaceholder('Pilih Ruangan Target Blackout')
        .addOptions(
          selectableRooms.map((r) => ({
            label: r.name,
            value: r.id,
            default: draft.gimmickTargetRoomId === r.id
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(roomMenu));
    }
  } else if (effectiveRoomId === 'f1_courtroom') {
    const others = alive.filter((p) => p.id !== playerId);
    if (others.length > 0) {
      const voteBoxMenu = new StringSelectMenuBuilder()
        .setCustomId(CUSTOM_IDS.STEP_GIMMICK_PLAYER)
        .setPlaceholder('Kotak Suara: Pilih pemain yang ingin dicek (opsional)')
        .addOptions(
          others.slice(0, 25).map((p) => ({
            label: p.displayName,
            description: 'Cek pilihan voting anonim rapat terakhir',
            value: p.id,
            default: draft.gimmickTargetPlayerId === p.id
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(voteBoxMenu));
    }
  }

  const embed = new EmbedBuilder()
    .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x5c4b3b)
    .setTitle(`🔒 Langkah ${state.step} Terkunci`)
    .setDescription(lines.join('\n'));

  return { content: null, embeds: [embed], components };
}

function buildDevilActionPanel(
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
  const alive = getAlivePlayers(state);
  const isPreReturnPause =
    state.phase === 'ROAMING_PAUSE' &&
    state.step >= state.config.roamingStepsPerCycle &&
    !hasFreshCorpseDiscoveryTrigger(state.lastStepResult?.corpseDiscoveries);

  const armedKillId = isPreReturnPause
    ? state.stepIntents[playerId]?.killTargetId
    : draft.killTargetId;
  const armedKillName = armedKillId
    ? (state.players[armedKillId]?.displayName ?? armedKillId)
    : null;
  const stalkName = draft.stalkTargetId
    ? (state.players[draft.stalkTargetId]?.displayName ?? draft.stalkTargetId)
    : null;
  const destLabel =
    draft.stalkTargetId && stalkName
      ? `👣 Buntuti ${stalkName} (1 langkah)`
      : state.stepIntents[playerId]
        ? (draft.destinationRoomId === 'STAY'
            ? 'Diam di Tempat'
            : (nodeMap.get(draft.destinationRoomId)?.name ?? draft.destinationRoomId))
        : 'Belum dipilih';

  const lines: string[] = [
    `📍 Lokasi Saat Ini: **${currentRoomName}**`,
    `🧭 Arah Langkah Ini: **${destLabel}**`,
    `🩸 Kuota Kill Siklus ${state.cycle}: ${state.cycleKillUsed ? '**Sudah Terpakai**' : '**Tersedia (1 kill)**'}`,
    `🙈 Abaikan Mayat: **${draft.ignoreCorpse ? 'ON (Lewati tanpa alarm)' : 'OFF (Lapor otomatis)'}**`
  ];

  if (armedKillName) {
    lines.push(`🗡️ **Kill Terkunci:** **${armedKillName}** akan dibunuh sebelum perpindahan dimulai!`);
  }
  if (state.devilStalkBlockedNextStep) {
    lines.push('⚠️ *Buntuti sedang diblokir tugas risiko tinggi pada langkah ini.*');
  }

  const highRiskRooms = Object.values(state.cycleTasks)
    .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
    .map((t) => nodeMap.get(t.roomId)?.shortLabel ?? t.roomId);
  lines.push(
    highRiskRooms.length > 0
      ? `📡 **Radar Tugas Tinggi:** ${highRiskRooms.join(', ')}`
      : '📡 **Radar Tugas Tinggi:** Tidak ada tugas risiko tinggi tersisa.'
  );
  if (state.previousStepSoloRooms.length > 0) {
    const soloNames = state.previousStepSoloRooms.map((rid) => nodeMap.get(rid)?.shortLabel ?? rid);
    lines.push(`🎯 **Tahanan Sendirian (Langkah Lalu):** ${soloNames.join(', ')}`);
  }

  // Multi-Devil live teammate visibility + private thread link
  const mates = alive.filter((p) => p.faction === 'EVIL' && p.id !== playerId);
  if (mates.length > 0) {
    const evilThreadId = controller.getEvilThreadId(session.guildId);
    if (evilThreadId) lines.push(`💬 **Koordinasi Devil:** <#${evilThreadId}>`);
    for (const mate of mates) {
      const mateDraft = session.drafts.get(mate.id);
      const mateRoom = nodeMap.get(mate.currentRoom)?.shortLabel ?? mate.currentRoom;
      const mateDest =
        mateDraft?.stalkTargetId
          ? `Buntuti ${state.players[mateDraft.stalkTargetId]?.displayName ?? mateDraft.stalkTargetId}`
          : !mateDraft || mateDraft.destinationRoomId === 'STAY'
            ? 'Diam / belum pilih'
            : (nodeMap.get(mateDraft.destinationRoomId)?.shortLabel ?? mateDraft.destinationRoomId);
      const mateKill = mateDraft?.killTargetId ? ' [KILL]' : '';
      lines.push(`🤝 **${mate.displayName}** (di ${mateRoom}) → **${mateDest}**${mateKill}`);
    }
  }

  const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
  const killTargets = getKillableGoodTargetsInRoom(state, controller.map, playerId, isPreReturnPause);

  // Row 1: Quick buttons (Bunuh if solo target, Batalkan Kill if armed, Abaikan Mayat)
  const btnRow = new ActionRowBuilder<ButtonBuilder>();
  if (killTargets.length === 1) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.DEVIL_KILL_BTN)
        .setLabel(`🗡️ Bunuh ${killTargets[0]!.displayName}`)
        .setStyle(ButtonStyle.Danger)
    );
  }
  if (armedKillName) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.DEVIL_CLEAR_KILL)
        .setLabel('Batalkan Kill')
        .setStyle(ButtonStyle.Secondary)
    );
  }
  if (!isPreReturnPause) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.DEVIL_IGNORE_CORPSE_TOGGLE)
        .setLabel(draft.ignoreCorpse ? '✅ Abaikan Mayat: ON' : '🙈 Abaikan Mayat: OFF')
        .setStyle(draft.ignoreCorpse ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
  }
  if (btnRow.components.length > 0) components.push(btnRow);

  // Row 2: Dropdown kill target if >=2 Good players in room
  if (killTargets.length >= 2) {
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(CUSTOM_IDS.DEVIL_KILL_SELECT)
          .setPlaceholder('Pilih target kill di ruangan ini (ada saksi!)')
          .addOptions(
            killTargets.slice(0, 25).map((t) => ({
              label: `Bunuh ${t.displayName}`,
              description: 'Otomatis memicu alarm saksi di ruangan ini',
              value: t.id,
              default: armedKillId === t.id
            }))
          )
      )
    );
  }

  // Row 3: 1-step pure-movement Stalk dropdown (active from Step 1; no auto-kill)
  if (state.phase === 'ROAMING_STEP' && !state.devilStalkBlockedNextStep) {
    const stalkTargets = alive.filter((p) => p.id !== playerId);
    if (stalkTargets.length > 0) {
      components.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(CUSTOM_IDS.DEVIL_STALK_SELECT)
            .setPlaceholder('👣 Buntuti Target (1 langkah — ikut pindah tanpa bunuh)')
            .addOptions(
              stalkTargets.slice(0, 25).map((t) => ({
                label: t.displayName,
                description: 'Ikut menuju ruangan pilihan target langkah ini',
                value: t.id,
                default: draft.stalkTargetId === t.id
              }))
            )
        )
      );
    }
  }

  // Row 4: Blackout target room selector when entering breaker rooms
  if (!isPreReturnPause && state.phase === 'ROAMING_STEP') {
    const selectableRooms = getSelectableNodes(controller.map).slice(0, 25);
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(CUSTOM_IDS.GIMMICK_ROOM_SELECT)
          .setPlaceholder('Target Saklar Blackout (jika masuk Gudang Luar / Sunroom)')
          .addOptions(
            selectableRooms.map((r) => ({
              label: r.name,
              value: r.id,
              default: draft.gimmickTargetRoomId === r.id
            }))
          )
      )
    );
  }

  const embed = new EmbedBuilder()
    .setColor(0x8b1e24)
    .setTitle(`🩸 Aksi Devil — Siklus ${state.cycle} · Langkah ${state.step}`)
    .setDescription(lines.join('\n'));

  return { embeds: [embed], components };
}

export async function handleButtonInteraction(
  interaction: ButtonInteraction,
  controller: GameController
): Promise<void> {
  if (!interaction.guild) return;
  const guild = interaction.guild;
  const id = interaction.customId;

  if (id === CUSTOM_IDS.TUTORIAL_START || isTutorialCustomId(id)) {
    await controller.tutorial.handleButtonInteraction(interaction);
    return;
  }

  const session = controller.getSession(guild.id);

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
    id === CUSTOM_IDS.DEV_PACING_TOGGLE ||
    id === CUSTOM_IDS.DEV_NEXT_PHASE ||
    id === CUSTOM_IDS.TOGGLE_VOICE_SFX ||
    id === CUSTOM_IDS.TOGGLE_STEP_ADVISOR ||
    id === CUSTOM_IDS.TOGGLE_WEB_COMPANION ||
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
    controller.registerPanelEphemeral(guild.id, interaction.user.id, interaction);
    await interaction.reply({
      embeds: [buildGimmickGuideEmbed(controller)],
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  if (id === CUSTOM_IDS.OPEN_WEB_BOARD) {
    if (!controller.isWebCompanionActive(guild.id)) {
      await interaction.reply({
        content: '🤖 Mode Papan Web (PWA) sedang dimatikan untuk match ini. Mainkan langsung lewat dropdown `#papan-kontrol`.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const tokenRec = controller.tokenStore.issue(guild.id, interaction.user.id);
    const boardUrl = controller.buildPersonalBoardUrl(guild.id, tokenRec.token);
    const frontendUrl = controller.getWebFrontendUrl(guild.id);
    const apiUrl = controller.getWebPublicUrl(guild.id);
    const localhostWarning =
      frontendUrl.startsWith('https://') && apiUrl.includes('localhost')
        ? `\n⚠️ *API masih mengarah ke \`${apiUrl}\` — jalankan \`/lockstep web-url <url_cloudflare>\` agar bisa dibuka di HP & perangkat pemain lain.*`
        : '';
    const linkRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setLabel('🌐 Buka Papan Web Pribadimu')
        .setStyle(ButtonStyle.Link)
        .setURL(boardUrl)
    );
    await interaction.reply({
      content:
        `🗺️ **Tautan Papan Web Pribadi** siap dibuka:\n` +
        `${boardUrl}\n` +
        `*(Jangan bagikan tautan ini ke pemain lain — token terikat ke akun & peranmu untuk match ini.)*` +
        localhostWarning,
      components: [linkRow],
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  if (id === CUSTOM_IDS.TOGGLE_WEB_COMPANION) {
    if (session.state.phase !== 'LOBBY') {
      await interaction.reply({
        content: 'Mode Papan Web (PWA) hanya bisa diubah saat fase **LOBBY**.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    await interaction.deferUpdate();
    await controller.updateLobbySettings(guild, {
      webCompanionEnabled: !session.state.config.webCompanionEnabled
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

  if (id === CUSTOM_IDS.TOGGLE_STEP_ADVISOR) {
    await interaction.deferUpdate();
    await controller.updateLobbySettings(guild, {
      stepAdvisorEnabled: !session.state.config.stepAdvisorEnabled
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
    controller.registerPanelEphemeral(guild.id, interaction.user.id, interaction);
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
    controller.registerPanelEphemeral(guild.id, interaction.user.id, interaction);
    const panel = buildDevTestPanel(session);
    await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    return;
  }

  if (id === CUSTOM_IDS.DEV_PACING_TOGGLE) {
    await interaction.deferUpdate();
    await controller.toggleDevTestPacing(guild);
    if (session.state.phase === 'LOBBY') {
      await interaction.editReply(buildDevTestPanel(session)).catch(() => undefined);
    }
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
    controller.registerPanelEphemeral(guild.id, interaction.user.id, interaction);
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

  // Dedicated Devil Action Panel (rejects non-Devil ephemerally without leaking identity)
  if (id === CUSTOM_IDS.SPECIAL_ACTION) {
    const isPreReturnPause =
      session.state.phase === 'ROAMING_PAUSE' &&
      session.state.step >= session.state.config.roamingStepsPerCycle &&
      !hasFreshCorpseDiscoveryTrigger(session.state.lastStepResult?.corpseDiscoveries);
    if (
      session.state.phase !== 'ROAMING_STEP' &&
      session.state.phase !== 'BRIEFING_MEETING' &&
      !isPreReturnPause
    ) {
      await interaction.reply({
        content: 'Aksi Devil hanya tersedia saat Briefing, langkah Roaming, atau jeda kembali ke sidang.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const actor = session.state.players[interaction.user.id];
    if (!actor || !actor.alive || actor.spectator || actor.faction !== 'EVIL') {
      await interaction.reply({
        content: '🔒 Tombol **Aksi Devil** hanya untuk Devil. Gunakan dropdown ruangan & tombol **🗺️ Buka Peta**.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.reply({
        content: 'Tidak dapat membuka Aksi Devil saat ini.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    controller.registerPanelEphemeral(guild.id, interaction.user.id, interaction);
    const panel = buildDevilActionPanel(controller, session, interaction.user.id, draft);
    await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    return;
  }

  if (id === CUSTOM_IDS.DEVIL_KILL_BTN || id === CUSTOM_IDS.DEVIL_CLEAR_KILL) {
    const isPreReturnPause =
      session.state.phase === 'ROAMING_PAUSE' &&
      session.state.step >= session.state.config.roamingStepsPerCycle &&
      !hasFreshCorpseDiscoveryTrigger(session.state.lastStepResult?.corpseDiscoveries);
    if (session.transitioning || (session.state.phase !== 'ROAMING_STEP' && !isPreReturnPause)) {
      await interaction.reply({
        content: '⚠️ Jendela kill sudah tertutup.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const targetId =
      id === CUSTOM_IDS.DEVIL_CLEAR_KILL
        ? undefined
        : getKillableGoodTargetsInRoom(
            session.state,
            controller.map,
            interaction.user.id,
            isPreReturnPause
          )[0]?.id;
    const ok = await controller.setDevilKillTarget(guild, interaction.user.id, targetId);
    if (!ok) {
      await interaction.reply({
        content: '⚠️ Tidak dapat mengunci target kill saat ini.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const msgTitle = interaction.message?.embeds?.[0]?.title ?? '';
    if (msgTitle.startsWith('🗺️')) {
      const targetName = targetId ? (session.state.players[targetId]?.displayName ?? targetId) : null;
      await interaction.deferUpdate();
      await interaction.followUp({
        content: targetName
          ? `🗡️ **Kill terkunci:** **${targetName}** akan dibunuh sebelum perpindahan langkah dimulai!`
          : '↩️ Target kill dibatalkan.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.deferUpdate();
      return;
    }
    if (msgTitle.startsWith('🔒')) {
      await interaction.update(
        buildStepConfirmationPayload(controller, session, interaction.user.id, draft.destinationRoomId)
      );
      return;
    }
    await interaction.update(buildDevilActionPanel(controller, session, interaction.user.id, draft));
    return;
  }

  if (id === CUSTOM_IDS.STEP_IGNORE_CORPSE) {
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
    session.state = submitStepIntent(
      session.state,
      {
        playerId: interaction.user.id,
        destinationRoomId: draft.destinationRoomId,
        killTargetId: draft.killTargetId,
        stalkTargetId: draft.stalkTargetId,
        ignoreCorpse: draft.ignoreCorpse,
        gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
        gimmickTargetRoomId: draft.gimmickTargetRoomId
      },
      controller.map
    );
    await interaction.update(
      buildStepConfirmationPayload(controller, session, interaction.user.id, draft.destinationRoomId)
    );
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
          killTargetId: draft.killTargetId,
          stalkTargetId: draft.stalkTargetId,
          ignoreCorpse: draft.ignoreCorpse,
          gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
          gimmickTargetRoomId: draft.gimmickTargetRoomId
        },
        controller.map
      );
    }
    await interaction.update(buildDevilActionPanel(controller, session, interaction.user.id, draft));
    return;
  }

  // Public 1-click STAY button on Dashboard -> ALWAYS deferReply ephemeral (NEVER update Dashboard!)
  if (id === CUSTOM_IDS.ROAMING_STAY_BTN) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await controller.submitRoamingChoice(guild, interaction.user.id, 'STAY', interaction);
    if (!res.ok) {
      await interaction.editReply('⚠️ Langkah ini sudah berakhir atau kamu tidak berstatus pemain hidup.');
      return;
    }
    if (res.stepResolved) {
      return;
    }
    await interaction.editReply(
      buildStepConfirmationPayload(controller, session, interaction.user.id, 'STAY')
    );
    return;
  }

  // VIEW_PERSONAL_MAP — STRICTLY serves pre-rendered RAM buffer (ZERO on-demand rendering!)
  if (id === CUSTOM_IDS.VIEW_PERSONAL_MAP) {
    const payload = buildPersonalMapPayload(controller.map, session, interaction.user.id);
    if (!payload) {
      await interaction.reply({
        content: 'Belum ada hasil langkah yang selesai.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    controller.registerStepEphemeral(guild.id, interaction.user.id, interaction);
    await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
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
    controller.registerPanelEphemeral(guild.id, interaction.user.id, interaction);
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
  const id = interaction.customId;
  const value = interaction.values[0];
  if (!value) return;

  if (isTutorialCustomId(id)) {
    await controller.tutorial.handleSelectMenuInteraction(interaction);
    return;
  }

  const session = controller.getSession(guild.id);
  if (!session) return;

  // CRITICAL: Public Dashboard floor dropdowns! Always deferReply ephemeral (NEVER update the shared Dashboard!)
  if (
    id === CUSTOM_IDS.ROAMING_DEST_1F ||
    id === CUSTOM_IDS.ROAMING_DEST_2F ||
    id === CUSTOM_IDS.ROAMING_DEST_B1F ||
    id === CUSTOM_IDS.ROAMING_DEST_SELECT
  ) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await controller.submitRoamingChoice(guild, interaction.user.id, value, interaction);
    if (!res.ok) {
      await interaction.editReply('⚠️ Langkah ini sudah berakhir atau kamu tidak berstatus pemain hidup.');
      return;
    }
    if (res.stepResolved) {
      // resolveCurrentStep() already replaced this exact ephemeral with the personal map & log!
      return;
    }
    await interaction.editReply(
      buildStepConfirmationPayload(controller, session, interaction.user.id, value)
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

  if (id === CUSTOM_IDS.DEVIL_KILL_SELECT) {
    const isPreReturnPause =
      session.state.phase === 'ROAMING_PAUSE' &&
      session.state.step >= session.state.config.roamingStepsPerCycle &&
      !hasFreshCorpseDiscoveryTrigger(session.state.lastStepResult?.corpseDiscoveries);
    if (session.transitioning || (session.state.phase !== 'ROAMING_STEP' && !isPreReturnPause)) {
      await interaction.reply({ content: '⚠️ Jendela kill sudah tertutup.', flags: MessageFlags.Ephemeral });
      return;
    }
    const ok = await controller.setDevilKillTarget(guild, interaction.user.id, value);
    if (!ok) {
      await interaction.reply({ content: '⚠️ Target kill tidak valid.', flags: MessageFlags.Ephemeral });
      return;
    }
    const targetName = session.state.players[value]?.displayName ?? value;
    const msgTitle = interaction.message?.embeds?.[0]?.title ?? '';
    if (msgTitle.startsWith('🗺️')) {
      await interaction.deferUpdate();
      await interaction.followUp({
        content: `🗡️ **Kill terkunci:** **${targetName}** akan dibunuh sebelum perpindahan langkah dimulai! *(Perhatian: ada saksi di ruangan ini)*`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.deferUpdate();
      return;
    }
    if (msgTitle.startsWith('🔒')) {
      await interaction.update(
        buildStepConfirmationPayload(controller, session, interaction.user.id, draft.destinationRoomId)
      );
      return;
    }
    await interaction.update(buildDevilActionPanel(controller, session, interaction.user.id, draft));
    return;
  }

  if (id === CUSTOM_IDS.DEVIL_STALK_SELECT) {
    if (session.transitioning || session.state.phase !== 'ROAMING_STEP') {
      await interaction.update({ content: '⚠️ Langkah sudah selesai.', embeds: [], components: [] });
      return;
    }
    await interaction.deferUpdate();
    const res = await controller.submitDevilStalkChoice(guild, interaction.user.id, value, interaction);
    if (!res.ok) {
      await interaction.editReply({ content: '⚠️ Gagal mengunci Buntuti.', embeds: [], components: [] });
      return;
    }
    if (res.stepResolved) {
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (draft) {
      await interaction.editReply(buildDevilActionPanel(controller, session, interaction.user.id, draft));
    }
    return;
  }

  if (id === CUSTOM_IDS.STEP_GIMMICK_PLAYER || id === CUSTOM_IDS.STEP_GIMMICK_ROOM) {
    if (session.transitioning || session.state.phase !== 'ROAMING_STEP') {
      await interaction.update({ content: '⚠️ Langkah sudah selesai.', embeds: [], components: [] });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.update({ content: '⚠️ Sesi tidak aktif.', embeds: [], components: [] });
      return;
    }
    if (id === CUSTOM_IDS.STEP_GIMMICK_PLAYER) draft.gimmickTargetPlayerId = value;
    else if (id === CUSTOM_IDS.STEP_GIMMICK_ROOM) draft.gimmickTargetRoomId = value;

    session.state = submitStepIntent(
      session.state,
      {
        playerId: interaction.user.id,
        destinationRoomId: draft.destinationRoomId,
        killTargetId: draft.killTargetId,
        stalkTargetId: draft.stalkTargetId,
        ignoreCorpse: draft.ignoreCorpse,
        gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
        gimmickTargetRoomId: draft.gimmickTargetRoomId
      },
      controller.map
    );
    await interaction.update(
      buildStepConfirmationPayload(controller, session, interaction.user.id, draft.destinationRoomId)
    );
    return;
  }

  // Devil panel Blackout room select
  if (id === CUSTOM_IDS.GIMMICK_ROOM_SELECT) {
    if (session.transitioning || (session.state.phase !== 'ROAMING_STEP' && session.state.phase !== 'BRIEFING_MEETING')) {
      await interaction.update({ content: '⚠️ Fase sudah berganti.', embeds: [], components: [] });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.update({ content: '⚠️ Tidak dapat mengubah aksi.', embeds: [], components: [] });
      return;
    }
    draft.gimmickTargetRoomId = value;
    if (session.state.phase === 'ROAMING_STEP' && session.state.stepIntents[interaction.user.id]) {
      session.state = submitStepIntent(
        session.state,
        {
          playerId: interaction.user.id,
          destinationRoomId: draft.destinationRoomId,
          killTargetId: draft.killTargetId,
          stalkTargetId: draft.stalkTargetId,
          ignoreCorpse: draft.ignoreCorpse,
          gimmickTargetPlayerId: draft.gimmickTargetPlayerId,
          gimmickTargetRoomId: draft.gimmickTargetRoomId
        },
        controller.map
      );
    }
    await interaction.update(buildDevilActionPanel(controller, session, interaction.user.id, draft));
    return;
  }
}
