import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { canViewSpectatorMap, getAlivePlayers } from '../engine/gameState.js';
import { getNodeMap } from '../engine/graph.js';
import type { MapDefinition } from '../engine/types.js';
import type { GuildSession } from './gameController.js';

export interface PersonalMapPayload {
  content?: string;
  embeds?: EmbedBuilder[];
  files: AttachmentBuilder[];
}

/**
 * Builds the ephemeral personal / spectator map payload strictly from pre-rendered
 * RAM buffers inside `session.renderCache` (zero on-demand rendering).
 */
export function buildPersonalMapPayload(
  map: MapDefinition,
  session: GuildSession,
  userId: string
): PersonalMapPayload | null {
  const sim = session.state.lastStepResult;
  if (!sim) return null;

  const player = session.state.players[userId];
  const nodeMap = getNodeMap(map);
  const ext = session.renderCache.getFormat();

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

      return { embeds: [embed], files };
    }

    const pubBuf = session.renderCache.getPublicMap();
    const files = pubBuf ? [new AttachmentBuilder(pubBuf, { name: `lockstep-public.${ext}` })] : [];
    return {
      content: '👀 Kamu hanya melihat **Denah Publik** *(Peta Pengamat tidak aktif untuk statusmu)*.',
      files
    };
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
    .setTitle(`🗺️ Jejak & Catatan — Siklus ${sim.cycle} · Langkah ${sim.step}`)
    .setDescription(lines.join('\n'))
    .setImage(`attachment://lockstep-personal.${ext}`);

  return { embeds: [embed], files };
}
