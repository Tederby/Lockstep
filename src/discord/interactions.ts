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
import { getSelectableNodes } from '../config/mapLoader.js';
import { getTheme } from '../config/themes.js';
import { getAlivePlayers } from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import { CUSTOM_IDS } from './dashboardManager.js';
import type { GameController, GuildSession, NightActionDraft } from './gameController.js';

function buildNightActionPanel(
  controller: GameController,
  session: GuildSession,
  playerId: string,
  draft: NightActionDraft
): {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>>;
} {
  const state = session.state;
  const player = state.players[playerId]!;
  const theme = getTheme(state.config.themeId);
  const roleCopy = theme.roles[player.role ?? 'civilian'];
  const nodeMap = getNodeMap(controller.map);
  const task = state.currentNightTasks[playerId];
  const isSubmitted = state.nightIntents[playerId] !== undefined;

  const standbyName = nodeMap.get(draft.standbyRoomId)?.name ?? draft.standbyRoomId;
  const startName =
    nodeMap.get(state.round === 1 ? controller.map.hubNodeId : player.currentRoom)?.name ??
    player.currentRoom;

  const lines: string[] = [
    `🎭 Peran: **${roleCopy.name}**`,
    `📍 Posisi Awal Malam Ini: **${startName}**`,
    `🛏️ Ruang Standby Pilihan: **${standbyName}**`,
    isSubmitted ? '✅ Status: **Terkunci** (masih bisa diubah sebelum malam berakhir).' : '⏳ Status: **Belum Dikunci** — tekan **Kunci & Kirim Aksi** di bawah.'
  ];

  if (task) {
    const taskRoom = nodeMap.get(task.roomId)?.name ?? task.roomId;
    lines.push(
      `🔧 **Tugas Selektif:** **${task.taskTitle}** di **${taskRoom}** — Status: ${
        draft.performTask ? '✅ Akan Dikerjakan' : '⚠️ Dilewati (Beresiko Anomali Sektor)'
      }`
    );
  }

  if (player.role === 'killer') {
    const noKill = state.round === 1 && state.config.night1NoKill;
    if (noKill) {
      lines.push('🛡️ **Malam 1 Tanpa Eliminasi** — pilih ruang standby untuk membangun jejak awal.');
    } else {
      const targetName = draft.killTargetId
        ? state.players[draft.killTargetId]?.displayName ?? draft.killTargetId
        : '_Belum dipilih_';
      lines.push(`🗡️ Target Cegat: **${targetName}**`);
    }
  } else if (player.role === 'medic') {
    const targetName = draft.protectTargetId
      ? state.players[draft.protectTargetId]?.displayName ?? draft.protectTargetId
      : '_Belum dipilih_';
    const forbiddenName = player.lastProtectedTargetId
      ? state.players[player.lastProtectedTargetId]?.displayName
      : null;
    lines.push(`🛡️ Target Perlindungan: **${targetName}**`);
    if (forbiddenName) {
      lines.push(`_(Tidak bisa melindungi **${forbiddenName}** dua malam berturut-turut)_`);
    }
  } else if (player.role === 'analyst') {
    let inspectLabel = '_Belum dipilih_';
    if (draft.inspectMode === 'room' && draft.inspectTargetId) {
      inspectLabel = `Ruang ${nodeMap.get(draft.inspectTargetId)?.name ?? draft.inspectTargetId}`;
    } else if (draft.inspectMode === 'player' && draft.inspectTargetId) {
      inspectLabel = `Pemain ${state.players[draft.inspectTargetId]?.displayName ?? draft.inspectTargetId}`;
    }
    lines.push(`🔍 Target Pantauan: **${inspectLabel}**`);
  }

  const embed = new EmbedBuilder()
    .setColor(player.faction === 'EVIL' ? 0xf43f5e : 0x22d3ee)
    .setTitle(`🌙 Panel Aksi Malam ${state.round}`)
    .setDescription(lines.join('\n'));

  const components: Array<
    ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>
  > = [];

  // 1. Standby Room selector (all 24 selectable destination rooms across B1F, 1F, Exterior, and 2F)
  const selectableRooms = getSelectableNodes(controller.map);
  const standbySelect = new StringSelectMenuBuilder()
    .setCustomId(CUSTOM_IDS.NIGHT_STANDBY)
    .setPlaceholder('Pilih Ruang Standby Malam Ini')
    .addOptions(
      selectableRooms.slice(0, 25).map((node) => ({
        label: node.name,
        description: node.isOutdoor ? `${node.wing} • Area Luar` : node.wing,
        value: node.id,
        default: draft.standbyRoomId === node.id
      }))
    );
  components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(standbySelect));

  // 2. Role-specific selector
  const alive = getAlivePlayers(state);
  if (player.role === 'killer' && !(state.round === 1 && state.config.night1NoKill)) {
    const validTargets = alive.filter((p) => p.faction !== 'EVIL');
    if (validTargets.length > 0) {
      const killSelect = new StringSelectMenuBuilder()
        .setCustomId(CUSTOM_IDS.NIGHT_KILL)
        .setPlaceholder('Pilih Target Eliminasi (Cegat Ruang Tujuan)')
        .addOptions(
          validTargets.map((t) => ({
            label: t.displayName,
            value: t.id,
            default: draft.killTargetId === t.id
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(killSelect));
    }
  } else if (player.role === 'medic') {
    const validTargets = alive.filter((p) => p.id !== player.lastProtectedTargetId);
    if (validTargets.length > 0) {
      const protectSelect = new StringSelectMenuBuilder()
        .setCustomId(CUSTOM_IDS.NIGHT_PROTECT)
        .setPlaceholder('Pilih Pemain untuk Dilindungi')
        .addOptions(
          validTargets.map((t) => ({
            label: t.id === playerId ? `${t.displayName} (Diri Sendiri)` : t.displayName,
            value: t.id,
            default: draft.protectTargetId === t.id
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(protectSelect));
    }
  } else if (player.role === 'analyst') {
    const roomSelect = new StringSelectMenuBuilder()
      .setCustomId(CUSTOM_IDS.NIGHT_INSPECT_ROOM)
      .setPlaceholder('Pantau 1 Ruangan (Lihat Pengunjung)')
      .addOptions(
        selectableRooms.slice(0, 25).map((n) => ({
          label: n.name,
          description: 'Lihat siapa saja yang melintas di ruangan ini',
          value: n.id,
          default: draft.inspectMode === 'room' && draft.inspectTargetId === n.id
        }))
      );
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(roomSelect));

    const otherAlive = alive.filter((p) => p.id !== playerId);
    if (otherAlive.length > 0) {
      const playerSelect = new StringSelectMenuBuilder()
        .setCustomId(CUSTOM_IDS.NIGHT_INSPECT_PLAYER)
        .setPlaceholder('ATAU Pantau 1 Pemain (Lacak Jejak)')
        .addOptions(
          otherAlive.slice(0, 25).map((p) => ({
            label: p.displayName,
            description: 'Lacak jejak pergerakan ruangan pemain ini',
            value: p.id,
            default: draft.inspectMode === 'player' && draft.inspectTargetId === p.id
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(playerSelect));
    }
  }

  // 3. Action buttons (Task 1-click toggle + Submit Lock)
  const buttonRow = new ActionRowBuilder<ButtonBuilder>();
  if (task) {
    const taskRoomShort = nodeMap.get(task.roomId)?.shortLabel ?? task.roomId;
    buttonRow.addComponents(
      new ButtonBuilder()
        .setCustomId(CUSTOM_IDS.NIGHT_TASK_TOGGLE)
        .setLabel(
          draft.performTask
            ? `✅ Kerjakan: ${task.taskTitle} (${taskRoomShort})`
            : `🔧 Mampir Tugas: ${task.taskTitle} (${taskRoomShort})`
        )
        .setStyle(draft.performTask ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
  }

  buttonRow.addComponents(
    new ButtonBuilder()
      .setCustomId(CUSTOM_IDS.NIGHT_SUBMIT)
      .setLabel('Kunci & Kirim Aksi Malam')
      .setStyle(ButtonStyle.Primary)
  );
  components.push(buttonRow);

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

  // Lobby & Game-Over controls
  if (id === CUSTOM_IDS.RESET_LOBBY) {
    await interaction.deferUpdate();
    await controller.openOrResetLobby(guild);
    return;
  }

  if (id === CUSTOM_IDS.TOGGLE_SPECTATOR) {
    const isSpec = await controller.toggleSpectator(guild, interaction.user.id);
    await interaction.reply({
      content: isSpec
        ? '👀 Kamu sekarang masuk **Mode Penonton** (tidak ikut dapat role).'
        : '🎮 Kamu kembali jadi **Pemain Aktif** di Lobby.',
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  if (id === CUSTOM_IDS.CFG_NIGHT1_NOKILL) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'night1NoKill');
    return;
  }
  if (id === CUSTOM_IDS.CFG_EVIL_COUNT) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'evilCount');
    return;
  }
  if (id === CUSTOM_IDS.CFG_TASK_RATIO) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'taskRatio');
    return;
  }
  if (id === CUSTOM_IDS.CFG_THEME) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'theme');
    return;
  }
  if (id === CUSTOM_IDS.CFG_NIGHT_DURATION) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'nightDuration');
    return;
  }

  if (id === CUSTOM_IDS.START_GAME) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await controller.startMatch(guild);
    await interaction.editReply(
      res.ok
        ? '🕯️ Game dimulai! Semua mic VC sudah di-mute. Tekan **Cek Role & Info** atau **Aksi Malam**.'
        : `⚠️ ${res.error ?? 'Tidak bisa memulai game.'}`
    );
    return;
  }

  // Persistent Check Role & Info (clickable ANYTIME during match)
  if (id === CUSTOM_IDS.CHECK_ROLE) {
    const player = session.state.players[interaction.user.id];
    const theme = getTheme(session.state.config.themeId);
    if (!player || player.spectator || !player.role || !player.faction) {
      await interaction.reply({
        content: '👀 Kamu berstatus **Penonton (Spectator)** di sesi ini.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const roleCopy = theme.roles[player.role];
    const factionCopy = theme.factions[player.faction];
    const nodeMap = getNodeMap(controller.map);
    const roomName = nodeMap.get(player.currentRoom)?.name ?? player.currentRoom;

    const lines = [
      `🎭 **Peran:** ${roleCopy.name} (${factionCopy.name})`,
      `📖 ${roleCopy.shortDesc}`,
      `🧭 **Instruksi Malam:** ${roleCopy.nightInstruction}`,
      `📍 **Posisi Terakhir:** ${roomName}`,
      `❤️ **Status:** ${player.alive ? 'Hidup' : `Gugur (Ronde ${player.deathRound ?? '?'})`}`
    ];

    if (player.faction === 'EVIL') {
      const teammates = Object.values(session.state.players)
        .filter((p) => p.faction === 'EVIL' && p.id !== player.id)
        .map((p) => p.displayName);
      if (teammates.length > 0) {
        lines.push(`🤝 **Rekan ${factionCopy.name}:** ${teammates.join(', ')}`);
      }
    }

    const embed = new EmbedBuilder()
      .setColor(player.faction === 'EVIL' ? 0xf43f5e : 0x38bdf8)
      .setTitle(`Kartu Identitas — ${player.displayName}`)
      .setDescription(lines.join('\n'));

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  // Ephemeral Night Action Panel
  if (id === CUSTOM_IDS.NIGHT_PANEL) {
    if (session.state.phase !== 'NIGHT_PREP' && session.state.phase !== 'NIGHT_ACTION') {
      await interaction.reply({
        content: 'Aksi Malam hanya tersedia saat fase Malam.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.reply({
        content: 'Kamu tidak bisa mengirim aksi malam (Penonton atau sudah gugur).',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const panel = buildNightActionPanel(controller, session, interaction.user.id, draft);
    await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    return;
  }

  if (id === CUSTOM_IDS.NIGHT_TASK_TOGGLE) {
    if (
      session.transitioning ||
      (session.state.phase !== 'NIGHT_PREP' && session.state.phase !== 'NIGHT_ACTION')
    ) {
      await interaction.update({
        content: '⚠️ Fase malam sudah berakhir.',
        embeds: [],
        components: []
      });
      return;
    }
    const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
    if (!draft) {
      await interaction.reply({ content: 'Sesi malam sudah berakhir.', flags: MessageFlags.Ephemeral });
      return;
    }
    draft.performTask = !draft.performTask;
    const panel = buildNightActionPanel(controller, session, interaction.user.id, draft);
    await interaction.update(panel);
    return;
  }

  if (id === CUSTOM_IDS.NIGHT_SUBMIT) {
    // Acknowledge immediately to respect Discord's 3-second interaction deadline
    // even when this final submission triggers pre-rendering + bulk VC unmuting.
    await interaction.deferUpdate();
    const ok = await controller.lockPlayerNightIntent(guild, interaction.user.id);
    await interaction.editReply({
      content: ok
        ? '✅ **Aksi malam kamu sudah terkunci!** Tunggu pemain lain atau timer selesai.'
        : '⚠️ Fase malam sudah ditutup.',
      embeds: [],
      components: []
    });
    return;
  }

  // View Morning Map & Log — STRICTLY serves pre-rendered RAM Buffer (ZERO on-demand rendering!)
  if (id === CUSTOM_IDS.MORNING_MAP) {
    const sim = session.state.lastNightResult;
    if (!sim || (session.state.phase !== 'DAY_REPORT' && session.state.phase !== 'DISCUSSION_VOTE')) {
      await interaction.reply({
        content: 'Peta pagi belum tersedia saat ini.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const player = session.state.players[interaction.user.id];
    const nodeMap = getNodeMap(controller.map);

    const ext = session.renderCache.getFormat();
    if (!player || player.spectator || !player.alive) {
      const pubBuf = session.renderCache.getPublicMap();
      const files = pubBuf
        ? [new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` })]
        : [];
      await interaction.reply({
        content: '👀 Kamu hanya melihat **Peta Publik** karena berstatus Penonton / sudah gugur.',
        files,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const buf = session.renderCache.getPlayerMap(player.id);
    const files = buf
      ? [new AttachmentBuilder(buf, { name: `lockstep-personal.${ext}` })]
      : [];

    const goodIntel = sim.goodIntelByPlayer[player.id];
    const evilIntel = sim.evilIntelByPlayer[player.id];
    const logLines: string[] = [];

    if (goodIntel) {
      const routeNodes = goodIntel.path.waypoints
        .map((w) => `${nodeMap.get(w.roomId)?.shortLabel ?? w.roomId} (t${w.tick})`)
        .join(' → ');
      logLines.push(`🧭 **Rute Kamu:** ${routeNodes}`);

      if (goodIntel.sightings.length === 0) {
        logLines.push('👁️ **Petunjuk Malam:** Tidak melihat atau mendengar siapa pun semalam.');
      } else {
        logLines.push('👁️ **Petunjuk Malam:**');
        for (const s of goodIntel.sightings) {
          const where =
            s.kind === 'same_node' && s.nodeId
              ? nodeMap.get(s.nodeId)?.name ?? s.nodeId
              : s.edge
                ? `koridor ${nodeMap.get(s.edge[0])?.shortLabel ?? s.edge[0]} ↔ ${nodeMap.get(s.edge[1])?.shortLabel ?? s.edge[1]}`
                : 'koridor';
          if (s.clueType === 'explicit') {
            const verb = s.source === 'door_sight' ? 'melihat lewat pintu' : 'berpapasan dengan';
            logLines.push(`• **t${s.tick}** di **${where}**: ${verb} **${s.otherDisplayName}** *(Eksplisit)*`);
          } else if (s.source === 'wall_audio') {
            logLines.push(
              `• **t${s.tick}** dari balik dinding **${where}**: terdengar suara **${s.count} orang** *(Implisit — tanpa identitas)*`
            );
          } else {
            logLines.push(`• **t${s.tick}** di **${where}**: siluet gelap tanpa identitas *(Implisit)*`);
          }
        }
      }

      if (goodIntel.taskOutcome) {
        if (goodIntel.taskOutcome.completed) {
          logLines.push(`✅ **Tugas Selesai:** ${goodIntel.taskOutcome.localClue ?? ''}`);
        } else {
          logLines.push(`⚠️ **Tugas Tidak Selesai:** ${goodIntel.taskOutcome.taskTitle}`);
        }
      }

      if (goodIntel.analystReport) {
        logLines.push(`🔍 **Laporan Pengamat:** ${goodIntel.analystReport.summary}`);
      }

      if (goodIntel.medicSavedTarget) {
        logLines.push('🛡️ **Perlindungan Berhasil!** Target yang kamu jaga lolos dari eliminasi malam tadi.');
      }
    } else if (evilIntel) {
      const routeNodes = evilIntel.path.waypoints
        .map((w) => `${nodeMap.get(w.roomId)?.shortLabel ?? w.roomId} (t${w.tick})`)
        .join(' → ');
      logLines.push(`🩸 **Rute Aslimu:** ${routeNodes}`);

      if (evilIntel.killSummary) {
        const roomName = nodeMap.get(evilIntel.killSummary.roomId)?.name ?? evilIntel.killSummary.roomId;
        logLines.push(
          evilIntel.killSummary.blocked
            ? `🛡️ **Cegat Tertangkis:** Serangan ke **${evilIntel.killSummary.targetName}** di **${roomName}** (t${evilIntel.killSummary.tick}) ditahan Pengawal!`
            : `🗡️ **Eliminasi Sukses:** **${evilIntel.killSummary.targetName}** di **${roomName}** (t${evilIntel.killSummary.tick}).`
        );
      }

      const explicitW = evilIntel.witnessAlerts.filter((w) => w.clueType === 'explicit');
      const implicitW = evilIntel.witnessAlerts.filter((w) => w.clueType === 'implicit');

      if (evilIntel.witnessAlerts.length === 0) {
        logLines.push('🟢 **Saksi Hidup:** 0 saksi! Tidak ada kubu baik yang melihat atau mendengarmu.');
      } else {
        if (explicitW.length > 0) {
          logLines.push('🔴 **Saksi Langsung (Identitasmu Terlihat!):**');
          for (const w of explicitW) {
            const loc =
              w.kind === 'same_node' && w.nodeId
                ? nodeMap.get(w.nodeId)?.name ?? w.nodeId
                : w.edge
                  ? `koridor ${nodeMap.get(w.edge[0])?.shortLabel ?? w.edge[0]} ↔ ${nodeMap.get(w.edge[1])?.shortLabel ?? w.edge[1]}`
                  : 'koridor';
            logLines.push(`• **${w.witnessDisplayName}** melihatmu di **${loc}** pada **t${w.tick}**`);
          }
        }
        if (implicitW.length > 0) {
          logLines.push('🟡 **Hanya Terdengar / Siluet (Identitasmu Aman):**');
          for (const w of implicitW) {
            const loc = w.nodeId ? nodeMap.get(w.nodeId)?.name ?? w.nodeId : 'koridor';
            logLines.push(`• **${w.witnessDisplayName}** hanya mendengar/melihat siluet di **${loc}** (t${w.tick})`);
          }
        }
      }

      const emptyNames = evilIntel.safeAlibiZones.emptyNodeIds
        .slice(0, 8)
        .map((nid) => nodeMap.get(nid)?.shortLabel ?? nid);
      logLines.push(
        emptyNames.length > 0
          ? `🟢 **Zona Alibi Aman (0 Pengunjung):** ${emptyNames.join(', ')}${evilIntel.safeAlibiZones.emptyNodeIds.length > 8 ? ` (+${evilIntel.safeAlibiZones.emptyNodeIds.length - 8} lainnya di peta)` : ''}`
          : '🟡 **Zona Alibi Aman:** Semua ruangan sempat dikunjungi semalam.'
      );
    }

    const embed = new EmbedBuilder()
      .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x5c4b3b)
      .setTitle(`🗺️ Peta & Catatan Investigasi — Ronde ${sim.round}`)
      .setDescription(logLines.join('\n'))
      .setImage(`attachment://lockstep-personal.${ext}`);

    await interaction.reply({
      embeds: [embed],
      files,
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  // Ephemeral Voting Panel
  if (id === CUSTOM_IDS.VOTE_PANEL) {
    if (session.state.phase !== 'DISCUSSION_VOTE') {
      await interaction.reply({
        content: 'Voting belum dibuka.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    const voter = session.state.players[interaction.user.id];
    if (!voter || !voter.alive || voter.spectator) {
      await interaction.reply({
        content: 'Hanya pemain yang masih hidup yang boleh ikut voting.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const alive = getAlivePlayers(session.state);
    const currentChoice = session.state.votes[voter.id];
    const select = new StringSelectMenuBuilder()
      .setCustomId(CUSTOM_IDS.VOTE_SELECT)
      .setPlaceholder('Pilih siapa yang mau dieksekusi (atau Skip)')
      .addOptions([
        {
          label: 'Lewati Voting (Skip)',
          description: 'Tidak mengeksekusi siapa pun hari ini',
          value: 'SKIP',
          default: currentChoice === 'SKIP'
        },
        ...alive.map((p) => ({
          label: p.displayName,
          description: 'Vote untuk eksekusi pemain ini',
          value: p.id,
          default: currentChoice === p.id
        }))
      ]);

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
    await interaction.reply({
      content: '🗳️ Pilih target voting kamu di bawah (suara mayoritas langsung mengunci hasil):',
      components: [row],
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

  if (id === CUSTOM_IDS.VOTE_SELECT) {
    // Acknowledge immediately so majority lock-in + thread/mute transition never hits Discord 3s timeout.
    await interaction.deferUpdate();
    const res = await controller.registerDayVote(guild, interaction.user.id, value);
    if (!res.ok) {
      await interaction.editReply({
        content: '⚠️ Voting sudah ditutup atau target tidak valid.',
        components: []
      });
      return;
    }
    const targetLabel =
      value === 'SKIP'
        ? 'Lewati Voting (Skip)'
        : (session.state.players[value]?.displayName ?? value);
    await interaction.editReply({
      content: res.majorityReached
        ? `🗳️ Suaramu untuk **${targetLabel}** tercatat — **mayoritas tercapai**, hasil langsung diproses!`
        : `🗳️ Suaramu untuk **${targetLabel}** tercatat. Kamu masih bisa ganti pilihan sebelum waktu habis.`,
      components: []
    });
    return;
  }

  // Reject stale Night Action menu selections if phase already moved on
  if (
    session.transitioning ||
    (session.state.phase !== 'NIGHT_PREP' && session.state.phase !== 'NIGHT_ACTION')
  ) {
    await interaction.update({
      content: '⚠️ Fase malam sudah selesai.',
      embeds: [],
      components: []
    });
    return;
  }

  // Night Action draft selections
  const draft = controller.getOrCreateDraft(guild.id, interaction.user.id);
  if (!draft) {
    await interaction.update({
      content: '⚠️ Fase malam sudah selesai.',
      embeds: [],
      components: []
    });
    return;
  }

  if (id === CUSTOM_IDS.NIGHT_STANDBY) {
    draft.standbyRoomId = value;
  } else if (id === CUSTOM_IDS.NIGHT_KILL) {
    draft.killTargetId = value;
  } else if (id === CUSTOM_IDS.NIGHT_PROTECT) {
    draft.protectTargetId = value;
  } else if (id === CUSTOM_IDS.NIGHT_INSPECT_ROOM) {
    draft.inspectMode = 'room';
    draft.inspectTargetId = value;
  } else if (id === CUSTOM_IDS.NIGHT_INSPECT_PLAYER) {
    draft.inspectMode = 'player';
    draft.inspectTargetId = value;
  }

  const panel = buildNightActionPanel(controller, session, interaction.user.id, draft);
  await interaction.update(panel);
}
