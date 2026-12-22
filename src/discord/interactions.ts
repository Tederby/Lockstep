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
import { getRoomGimmick } from '../config/gimmicks.js';
import { getSelectableNodes } from '../config/mapLoader.js';
import { getTheme } from '../config/themes.js';
import { getAlivePlayers } from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import type { DevilActionMode } from '../engine/types.js';
import { CUSTOM_IDS } from './dashboardManager.js';
import type { GameController, GuildSession, PlayerStepDraft } from './gameController.js';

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
  const task = state.cycleTasks[playerId];
  const alive = getAlivePlayers(state);
  const lines: string[] = [`📍 Lokasi Saat Ini: **${currentRoomName}**`];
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
    id === CUSTOM_IDS.CFG_EVIL_COUNT ||
    id === CUSTOM_IDS.CFG_ROAM_STEPS ||
    id === CUSTOM_IDS.CFG_STEP_DURATION ||
    id === CUSTOM_IDS.CFG_MEETING_DURATION ||
    id === CUSTOM_IDS.CFG_THEME ||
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

  if (id === CUSTOM_IDS.RESET_LOBBY) {
    await interaction.deferUpdate();
    await controller.openOrResetLobby(guild);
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

  if (id === CUSTOM_IDS.CFG_EVIL_COUNT) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'evilCount');
    return;
  }
  if (id === CUSTOM_IDS.CFG_ROAM_STEPS) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'roamSteps');
    return;
  }
  if (id === CUSTOM_IDS.CFG_STEP_DURATION) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'stepDuration');
    return;
  }
  if (id === CUSTOM_IDS.CFG_MEETING_DURATION) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'meetingDuration');
    return;
  }
  if (id === CUSTOM_IDS.CFG_THEME) {
    await interaction.deferUpdate();
    await controller.cycleLobbyConfig(guild, 'theme');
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
      const pubBuf = session.renderCache.getPublicMap();
      const files = pubBuf ? [new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` })] : [];
      await interaction.reply({
        content: '👀 Kamu hanya melihat **Denah Publik** (Penonton / Gugur).',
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
            lines.push(`• **t${s.tick}** di **${where}**: berpapasan/sekamar dengan **${s.otherDisplayName}** *(Eksplisit)*`);
          } else if (s.clueTier === 'implicit_count') {
            lines.push(`• **t${s.tick}** lewat pintu **${where}**: terlihat **${s.count} orang** *(Implisit Lv2)*`);
          } else {
            lines.push(`• **t${s.tick}** dekat **${where}**: ada **suara/kehadiran orang** *(Implisit Lv1)*`);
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
          lines.push(`🔴 **Saksi Eksplisit (Identitas Terlihat):** ${expW.map((w) => `**${w.witnessDisplayName}** (t${w.tick})`).join(', ')}`);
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

  const panel = buildSpecialActionPanel(controller, session, interaction.user.id, draft);
  await interaction.update(panel);
}
