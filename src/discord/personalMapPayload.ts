import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder
} from 'discord.js';
import {
  canViewSpectatorMap,
  getAlivePlayers,
  getKillableGoodTargetsInRoom,
  hasFreshCorpseDiscoveryTrigger
} from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import {
  getStepRecommendationsForPlayer,
  type StepRecommendation
} from '../engine/stepAdvisor.js';
import type { AbortedKill, MapDefinition } from '../engine/types.js';
import { CUSTOM_IDS } from './dashboardManager.js';
import type { GuildSession } from './gameController.js';

export interface PersonalMapPayload {
  content?: string;
  embeds?: EmbedBuilder[];
  files: AttachmentBuilder[];
  components?: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
}

function appendAdvisorLines(
  lines: string[],
  recs: readonly StepRecommendation[],
  heading = '💡 Saran Langkah:'
): void {
  if (recs.length === 0) return;
  lines.push('', `**${heading}**`);
  for (const r of recs) {
    lines.push(`• **${r.badge}** → **${r.actionHint}** — *${r.reason}*`);
  }
}

export function formatAbortedKillReason(reason: AbortedKill['reason']): string {
  switch (reason) {
    case 'not_in_same_room':
      return 'Target tidak berada di ruangan yang sama denganmu';
    case 'clinic_protected':
      return 'Target terlindungi di Klinik (zona aman)';
    case 'hub_step1_protected':
      return 'Belum boleh membunuh di Ruang Sidang pada Langkah 1';
    case 'stalk_blocked':
      return 'Buntuti diblokir oleh Tugas Risiko Tinggi yang baru selesai';
    case 'quota_used':
      return 'Kuota 1 eliminasi siklus ini sudah terpakai';
    case 'invalid_target':
      return 'Target sudah tidak valid / gugur';
  }
}

/**
 * Builds the ephemeral personal / spectator map payload strictly from pre-rendered
 * RAM buffers inside `session.renderCache` (zero on-demand rendering).
 * Supports Step-0 initial maps (Task room for Good, Radar Tugas Tinggi for Devil)
 * and attaches direct `🗡️ Bunuh` button/dropdown below the Devil map when eligible.
 */
export function buildPersonalMapPayload(
  map: MapDefinition,
  session: GuildSession,
  userId: string
): PersonalMapPayload | null {
  const sim = session.state.lastStepResult;
  const player = session.state.players[userId];
  const nodeMap = getNodeMap(map);
  const ext = session.renderCache.getFormat();

  // Case 0: Step-0 Initial Map (during BRIEFING_MEETING or before Step 1 resolves)
  if (!sim) {
    const cachedBuf = player && !player.spectator && player.alive
      ? session.renderCache.getPlayerMap(player.id)
      : session.renderCache.getPublicMap();
    if (!cachedBuf) return null;

    if (!player || player.spectator || !player.alive) {
      const files = [new AttachmentBuilder(cachedBuf, { name: `lockstep-public.${ext}` })];
      return {
        content: '👀 Kamu melihat **Denah Publik** awal.',
        files
      };
    }

    const files = [new AttachmentBuilder(cachedBuf, { name: `lockstep-initial.${ext}` })];
    const lines: string[] = [];
    if (player.faction === 'EVIL') {
      const highRiskRooms = Object.values(session.state.cycleTasks)
        .filter((t) => !t.completed && t.risk === 'high' && session.state.players[t.playerId]?.alive)
        .map((t) => nodeMap.get(t.roomId)?.name ?? t.roomId);
      lines.push(
        highRiskRooms.length > 0
          ? `📡 **Radar Tugas Tinggi:** ${highRiskRooms.join(', ')}`
          : '📡 **Radar Tugas Tinggi:** Belum ada tugas risiko tinggi terdeteksi.',
        '💡 Pilih ruangan di dropdown untuk bergerak, atau tekan **🩸 Aksi Devil** untuk **Buntuti** target (1 langkah) / **Bunuh** saat berada di ruangan yang sama dengan Tahanan.'
      );
      if (session.state.config.stepAdvisorEnabled) {
        const recs = getStepRecommendationsForPlayer(session.state, map, player.id);
        appendAdvisorLines(lines, recs, '💡 Saran Langkah 1:');
      }
      const embed = new EmbedBuilder()
        .setColor(0x8b1e24)
        .setTitle(`📡 Radar Awal Devil — Siklus ${session.state.cycle}`)
        .setDescription(lines.join('\n'))
        .setImage(`attachment://lockstep-initial.${ext}`);
      return { embeds: [embed], files };
    }

    const task = session.state.cycleTasks[player.id];
    if (task && !task.completed) {
      const rName = nodeMap.get(task.roomId)?.name ?? task.roomId;
      lines.push(
        `🔧 **Tugas Siklus Ini:** **${task.taskTitle}** di **${rName}** [${task.risk === 'high' ? 'RISIKO TINGGI — terbaca Radar Devil' : 'Normal'}]`,
        '*Selesai otomatis begitu kamu mengakhiri langkah di ruangan tersebut.*'
      );
    } else {
      lines.push('🔧 **Tugas Siklus Ini:** Tidak ada tugas khusus — manfaatkan gimmick ruangan atau berpatroli!');
    }
    if (session.state.config.stepAdvisorEnabled) {
      const recs = getStepRecommendationsForPlayer(session.state, map, player.id);
      appendAdvisorLines(lines, recs, '💡 Saran Langkah 1:');
    }
    const embed = new EmbedBuilder()
      .setColor(0x3f6a58)
      .setTitle(`🗺️ Peta Tugas Awal — Siklus ${session.state.cycle}`)
      .setDescription(lines.join('\n'))
      .setImage(`attachment://lockstep-initial.${ext}`);
    return { embeds: [embed], files };
  }

  // Case 1: Player was just killed at Tick 0 on this step!
  const killedNotice = sim.killedNotices[userId];
  if (killedNotice) {
    const rName = nodeMap.get(killedNotice.roomId)?.name ?? killedNotice.roomId;
    const files: AttachmentBuilder[] = [];
    const showGod = canViewSpectatorMap(session.state, userId);
    const buf = showGod
      ? (session.renderCache.getSpectatorMap() ?? session.renderCache.getPublicMap())
      : session.renderCache.getPublicMap();
    if (buf) {
      files.push(new AttachmentBuilder(buf, { name: `lockstep-death.${ext}` }));
    }
    const embed = new EmbedBuilder()
      .setColor(0x8b1e24)
      .setTitle(`💀 Kamu Gugur — Siklus ${killedNotice.cycle} · Langkah ${killedNotice.step}`)
      .setDescription(
        `Kamu dibunuh di **${rName}** sebelum sempat berpindah ruangan!\n` +
          '*Pilihan langkahmu gagal dijalankan. Sekarang kamu bergabung ke Ruang Arwah dan mic VC di-mute.*'
      );
    if (buf) embed.setImage(`attachment://lockstep-death.${ext}`);
    return { embeds: [embed], files };
  }

  // Case 2: Dead / Spectator / Unregistered Observer
  if (!player || player.spectator || !player.alive) {
    if (canViewSpectatorMap(session.state, userId)) {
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
          lines.push(`⚠️ **Aksi Batal:** ${kName} — ${formatAbortedKillReason(ak.reason)}`);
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

      return { embeds: [embed], files };
    }

    const pubBuf = session.renderCache.getPublicMap();
    const files = pubBuf ? [new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` })] : [];
    return {
      content: '👀 Kamu hanya melihat **Denah Publik** *(Peta Pengamat tidak aktif untuk statusmu)*.',
      files
    };
  }

  // Case 3: Alive Player Personal Map
  const buf = session.renderCache.getPlayerMap(player.id);
  const files = buf ? [new AttachmentBuilder(buf, { name: `lockstep-personal.${ext}` })] : [];
  const lines: string[] = [];
  const components: Array<
    ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>
  > = [];
  const goodIntel = sim.goodIntelByPlayer[player.id];
  const devilIntel = sim.devilIntelByPlayer[player.id];

  if (goodIntel) {
    const startName = nodeMap.get(goodIntel.path.startRoomId)?.shortLabel ?? goodIntel.path.startRoomId;
    const endName = nodeMap.get(goodIntel.path.endRoomId)?.shortLabel ?? goodIntel.path.endRoomId;
    lines.push(`🧭 **Jejak Langkah Ini:** ${startName} → ${endName}`);

    // Explicit Murder Witnesses (auto-alarm!)
    for (const mw of goodIntel.murderWitnesses ?? []) {
      const rName = nodeMap.get(mw.roomId)?.name ?? mw.roomId;
      lines.push(
        `🩸 **SAKSI PEMBUNUHAN:** Kamu melihat **${mw.killerName}** membunuh **${mw.victimName}** di **${rName}**! *(Alarm otomatis berbunyi)*`
      );
    }

    // Implicit Murder Screams
    for (const sc of goodIntel.murderScreams ?? []) {
      const rName = nodeMap.get(sc.roomId)?.name ?? sc.roomId;
      lines.push(
        `😱 **Teriakan Terdengar:** Kamu mendengar teriakan dari arah **${rName}**!`
      );
    }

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
    const foundBySelf = sim.corpseDiscoveries.find((d) => d.finderId === player.id);
    if (foundBySelf) {
      const rName = nodeMap.get(foundBySelf.roomId)?.name ?? foundBySelf.roomId;
      const isFresh = foundBySelf.triggersEmergencyMeeting !== false;
      lines.push(
        isFresh
          ? `🚨 **Temuan Mayat Baru:** Kamu menemukan **${foundBySelf.victimName}** di **${rName}**! *(Alarm Ruang Sidang berbunyi)*`
          : `🕯️ **Temuan TKP Lama:** Kamu menemukan mayat **${foundBySelf.victimName}** (gugur siklus lalu) di **${rName}**. *(TKP tercatat, roaming tetap berlanjut)*`
      );
    }
  } else if (devilIntel) {
    const startName = nodeMap.get(devilIntel.path.startRoomId)?.shortLabel ?? devilIntel.path.startRoomId;
    const endName = nodeMap.get(devilIntel.path.endRoomId)?.shortLabel ?? devilIntel.path.endRoomId;
    lines.push(`🩸 **Jejak Aslimu:** ${startName} → ${endName}`);

    if (devilIntel.killSummary) {
      const roomName = nodeMap.get(devilIntel.killSummary.roomId)?.name ?? devilIntel.killSummary.roomId;
      lines.push(`🗡️ **Eliminasi Sukses:** **${devilIntel.killSummary.targetName}** gugur di **${roomName}**.`);
    } else if (devilIntel.abortedKill) {
      lines.push(`⚠️ **Aksi Batal:** ${formatAbortedKillReason(devilIntel.abortedKill.reason)}.`);
    }

    if (devilIntel.highRiskTaskRoomIds.length > 0) {
      const names = devilIntel.highRiskTaskRoomIds.map((rid) => nodeMap.get(rid)?.shortLabel ?? rid);
      lines.push(`📡 **Radar Tugas Tinggi:** ${names.join(', ')}`);
    }
    if (devilIntel.previousStepSoloRooms.length > 0) {
      const names = devilIntel.previousStepSoloRooms.map((rid) => nodeMap.get(rid)?.shortLabel ?? rid);
      lines.push(`🎯 **Tahanan Sendirian (Langkah Lalu):** ${names.join(', ')}`);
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
    const foundBySelfDevil = sim.corpseDiscoveries.find((d) => d.finderId === player.id);
    if (foundBySelfDevil) {
      const rName = nodeMap.get(foundBySelfDevil.roomId)?.name ?? foundBySelfDevil.roomId;
      const isFresh = foundBySelfDevil.triggersEmergencyMeeting !== false;
      lines.push(
        isFresh
          ? `🚨 **Temuan Mayat Baru:** Kamu menemukan **${foundBySelfDevil.victimName}** di **${rName}** *(alarm sidang aktif)*`
          : `🕯️ **Temuan TKP Lama:** Kamu menemukan **${foundBySelfDevil.victimName}** (siklus lalu) di **${rName}** *(roaming berlanjut)*`
      );
    }

    // Direct under-map `🗡️ Bunuh` button/dropdown when Devil shares a room with killable Good player(s)
    const hasFreshAlarm = hasFreshCorpseDiscoveryTrigger(
      session.state.lastStepResult?.corpseDiscoveries
    );
    const isPreReturnPause =
      session.state.phase === 'ROAMING_PAUSE' &&
      session.state.step >= session.state.config.roamingStepsPerCycle &&
      !hasFreshAlarm;
    if (session.state.phase === 'ROAMING_STEP' || isPreReturnPause) {
      const killTargets = getKillableGoodTargetsInRoom(
        session.state,
        map,
        player.id,
        isPreReturnPause
      );
      if (killTargets.length === 1) {
        const target = killTargets[0]!;
        lines.push(
          '',
          `🗡️ **Kesempatan Kill:** **${target.displayName}** sendirian bersamamu! Tekan tombol di bawah untuk membunuh sebelum melangkah.`
        );
        components.push(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(CUSTOM_IDS.DEVIL_KILL_BTN)
              .setLabel(`🗡️ Bunuh ${target.displayName}`)
              .setStyle(ButtonStyle.Danger)
          )
        );
      } else if (killTargets.length >= 2) {
        lines.push(
          '',
          `⚠️ **Kesempatan Kill (Ada Saksi!):** Ada **${killTargets.length} Tahanan** di ruanganmu — membunuh di depan saksi akan memicu alarm otomatis!`
        );
        components.push(
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(CUSTOM_IDS.DEVIL_KILL_SELECT)
              .setPlaceholder('Pilih target untuk dibunuh di ruangan ini')
              .addOptions(
                killTargets.slice(0, 25).map((t) => ({
                  label: `Bunuh ${t.displayName}`,
                  description: 'Dieksekusi sebelum langkah berikutnya dimulai',
                  value: t.id
                }))
              )
          )
        );
      }
    }
  }

  const hasFreshAlarm = hasFreshCorpseDiscoveryTrigger(
    session.state.lastStepResult?.corpseDiscoveries
  );
  const isPreReturnPause =
    session.state.phase === 'ROAMING_PAUSE' &&
    session.state.step >= session.state.config.roamingStepsPerCycle &&
    !hasFreshAlarm;
  const canAdviseNextMove =
    session.state.config.stepAdvisorEnabled &&
    (session.state.phase === 'ROAMING_STEP' ||
      (session.state.phase === 'ROAMING_PAUSE' && !hasFreshAlarm));

  if (canAdviseNextMove) {
    const recs = getStepRecommendationsForPlayer(session.state, map, player.id, {
      isPreReturnPause
    });
    appendAdvisorLines(
      lines,
      recs,
      isPreReturnPause ? '💡 Saran Pre-Return:' : '💡 Saran Langkah Berikutnya:'
    );
  }

  const mapEmbed = new EmbedBuilder()
    .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x5c4b3b)
    .setTitle(`🗺️ Peta & Catatan — Siklus ${sim.cycle} · Langkah ${sim.step}`)
    .setDescription(lines.join('\n'))
    .setImage(`attachment://lockstep-personal.${ext}`);

  const embeds: EmbedBuilder[] = [mapEmbed];
  const cardBuf = session.renderCache.getPlayerCard(player.id);
  if (cardBuf) {
    files.push(new AttachmentBuilder(cardBuf, { name: 'lockstep-event-card.webp' }));
    const eventEmbed = new EmbedBuilder()
      .setColor(player.faction === 'EVIL' ? 0x8b1e24 : 0x8c622b)
      .setImage('attachment://lockstep-event-card.webp');
    embeds.push(eventEmbed);
  }

  return { embeds, files, ...(components.length > 0 ? { components } : {}) };
}
