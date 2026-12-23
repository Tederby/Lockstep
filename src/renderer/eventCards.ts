import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { getNodeMap } from '../engine/graph.js';
import type {
  CorpseDiscoveryEvent,
  GameResult,
  MapDefinition,
  MissingPlayerNotice,
  StepSimulationResult,
  VoteResolution
} from '../engine/types.js';

export const EVENT_CARD_WIDTH = 760;
export const EVENT_CARD_HEIGHT = 340;

const PALETTE = {
  parchmentTop: '#ece3d5',
  parchmentBot: '#d9cbb6',
  ink: '#221a15',
  sepia: '#5c4b3b',
  crimson: '#8b1e24',
  waxRed: '#9e2a2b',
  brass: '#8c622b',
  verdigris: '#3f6a58',
  paperLight: '#f4ede2'
} as const;

type SealEmblem =
  | 'briefing'
  | 'corpse'
  | 'missing'
  | 'verdict_exec'
  | 'verdict_skip'
  | 'gameover_good'
  | 'gameover_evil'
  | 'task'
  | 'gimmick'
  | 'tkp'
  | 'scream'
  | 'dagger';

function drawSealEmblem(ctx: SKRSContext2D, sx: number, sy: number, emblem: SealEmblem): void {
  ctx.save();
  ctx.strokeStyle = PALETTE.paperLight;
  ctx.fillStyle = PALETTE.paperLight;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (emblem === 'briefing') {
    ctx.font = 'bold 22px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('I', sx, sy + 1);
  } else if (emblem === 'missing') {
    ctx.font = 'bold 22px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', sx, sy + 1);
  } else if (emblem === 'corpse' || emblem === 'gameover_evil') {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx - 8, sy - 8);
    ctx.lineTo(sx + 8, sy + 8);
    ctx.moveTo(sx + 8, sy - 8);
    ctx.lineTo(sx - 8, sy + 8);
    ctx.stroke();
    if (emblem === 'gameover_evil') {
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, 14, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (emblem === 'verdict_exec') {
    // Diegetic ink balance scales (font-independent, zero missing-glyph tofu box)
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 11);
    ctx.lineTo(sx, sy + 10);
    ctx.moveTo(sx - 7, sy + 10);
    ctx.lineTo(sx + 7, sy + 10);
    ctx.moveTo(sx - 11, sy - 6);
    ctx.lineTo(sx + 11, sy - 6);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx - 11, sy - 6);
    ctx.lineTo(sx - 14, sy + 2);
    ctx.lineTo(sx - 8, sy + 2);
    ctx.closePath();
    ctx.moveTo(sx + 11, sy - 6);
    ctx.lineTo(sx + 8, sy + 2);
    ctx.lineTo(sx + 14, sy + 2);
    ctx.closePath();
    ctx.stroke();
  } else if (emblem === 'verdict_skip') {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy);
    ctx.lineTo(sx + 9, sy);
    ctx.stroke();
  } else if (emblem === 'gameover_good') {
    // 4-point compass star polygon
    ctx.beginPath();
    ctx.moveTo(sx, sy - 12);
    ctx.lineTo(sx + 3.5, sy - 3.5);
    ctx.lineTo(sx + 12, sy);
    ctx.lineTo(sx + 3.5, sy + 3.5);
    ctx.lineTo(sx, sy + 12);
    ctx.lineTo(sx - 3.5, sy + 3.5);
    ctx.lineTo(sx - 12, sy);
    ctx.lineTo(sx - 3.5, sy - 3.5);
    ctx.closePath();
    ctx.fill();
  } else if (emblem === 'task') {
    // Crisp vector checkmark
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy + 1);
    ctx.lineTo(sx - 2, sy + 8);
    ctx.lineTo(sx + 10, sy - 7);
    ctx.stroke();
  } else if (emblem === 'gimmick') {
    // Compass diamond + center dot
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 11);
    ctx.lineTo(sx + 9, sy);
    ctx.lineTo(sx, sy + 11);
    ctx.lineTo(sx - 9, sy);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (emblem === 'tkp') {
    // Magnifying lens
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(sx - 2, sy - 2, 7.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx + 3.5, sy + 3.5);
    ctx.lineTo(sx + 10.5, sy + 10.5);
    ctx.stroke();
  } else if (emblem === 'scream') {
    // Concentric acoustic wave arcs
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    for (const r of [7, 12]) {
      ctx.beginPath();
      ctx.arc(sx, sy, r, -0.7, 0.7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sx, sy, r, Math.PI - 0.7, Math.PI + 0.7);
      ctx.stroke();
    }
  } else if (emblem === 'dagger') {
    // Vector blade + crossguard
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(sx + 9, sy - 9);
    ctx.lineTo(sx - 6, sy + 6);
    ctx.moveTo(sx - 8, sy + 8);
    ctx.lineTo(sx - 10, sy + 10);
    ctx.moveTo(sx - 6, sy - 1);
    ctx.lineTo(sx + 1, sy + 6);
    ctx.stroke();
  }

  ctx.restore();
}

function createParchmentCard(accentColor: string, emblem: SealEmblem): {
  canvas: Canvas;
  ctx: SKRSContext2D;
} {
  const canvas = createCanvas(EVENT_CARD_WIDTH, EVENT_CARD_HEIGHT);
  const ctx = canvas.getContext('2d');

  // Aged parchment gradient backdrop
  const grad = ctx.createLinearGradient(0, 0, EVENT_CARD_WIDTH, EVENT_CARD_HEIGHT);
  grad.addColorStop(0, PALETTE.parchmentTop);
  grad.addColorStop(1, PALETTE.parchmentBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, EVENT_CARD_WIDTH, EVENT_CARD_HEIGHT);

  // Subtle deterministic paper grain speckles
  ctx.fillStyle = 'rgba(78, 60, 44, 0.045)';
  for (let i = 0; i < 420; i++) {
    const px = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % EVENT_CARD_WIDTH;
    const py = Math.abs(Math.sin(i * 78.233) * 24634.6345) % EVENT_CARD_HEIGHT;
    const sz = (i % 3) + 1;
    ctx.fillRect(px, py, sz, sz);
  }

  // Soft corner vignette
  const vig = ctx.createRadialGradient(
    EVENT_CARD_WIDTH / 2,
    EVENT_CARD_HEIGHT / 2,
    180,
    EVENT_CARD_WIDTH / 2,
    EVENT_CARD_HEIGHT / 2,
    520
  );
  vig.addColorStop(0, 'rgba(62, 46, 32, 0)');
  vig.addColorStop(1, 'rgba(62, 46, 32, 0.24)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, EVENT_CARD_WIDTH, EVENT_CARD_HEIGHT);

  // Double hand-ruled ink border
  ctx.strokeStyle = 'rgba(42, 32, 24, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, EVENT_CARD_WIDTH - 28, EVENT_CARD_HEIGHT - 28);
  ctx.strokeStyle = 'rgba(42, 32, 24, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(20, 20, EVENT_CARD_WIDTH - 40, EVENT_CARD_HEIGHT - 40);

  // Diegetic wax seal stamp on top-right
  const sx = EVENT_CARD_WIDTH - 68;
  const sy = 68;
  ctx.save();
  ctx.shadowColor = 'rgba(28, 20, 14, 0.35)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.arc(sx, sy, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = 'rgba(244, 237, 226, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(sx, sy, 22, 0, Math.PI * 2);
  ctx.stroke();

  drawSealEmblem(ctx, sx, sy, emblem);

  return { canvas, ctx };
}

function drawLines(
  ctx: SKRSContext2D,
  eyebrow: string,
  title: string,
  bodyLines: string[],
  footer: string,
  accentColor: string
): void {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = accentColor;
  ctx.font = 'italic bold 14px Georgia, "Times New Roman", serif';
  ctx.fillText(eyebrow, 44, 42);

  ctx.fillStyle = PALETTE.ink;
  ctx.font = 'bold 31px Georgia, "Times New Roman", serif';
  ctx.fillText(title, 44, 68);

  // Hand-drawn horizontal rule
  ctx.strokeStyle = accentColor;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(44, 114);
  ctx.lineTo(EVENT_CARD_WIDTH - 44, 114);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#332721';
  ctx.font = '19px Georgia, "Times New Roman", serif';
  let y = 136;
  for (const line of bodyLines.slice(0, 4)) {
    ctx.fillText(line, 44, y);
    y += 33;
  }

  ctx.fillStyle = PALETTE.sepia;
  ctx.font = 'italic 13px Georgia, "Times New Roman", serif';
  ctx.fillText(footer, 44, EVENT_CARD_HEIGHT - 46);
}

export async function renderBriefingCard(params: {
  cycle: number;
  activeTaskCount: number;
  highRiskCount: number;
  themeTitle?: string;
}): Promise<Buffer> {
  const { canvas, ctx } = createParchmentCard(PALETTE.brass, 'briefing');
  drawLines(
    ctx,
    `${params.themeTitle ?? 'LOCKSTEP'} · Catatan Sidang`,
    `Rapat Awal — Siklus ${params.cycle}`,
    [
      'Seluruh penghuni berkumpul di Ruang Sidang.',
      `Tercatat ${params.activeTaskCount} tugas aktif tersebar di dalam manor.`,
      params.highRiskCount > 0
        ? `${params.highRiskCount} di antaranya berisiko tinggi dan terbaca radar Devil.`
        : 'Tetap waspada ketika menjelajah lorong sendirian.',
      'Tekan Selesai Rapat untuk mulai menjelajah.'
    ],
    'Diskusi suara aktif • Lokasi tugas tidak dibuka secara publik',
    PALETTE.brass
  );
  return canvas.encode('webp', 84);
}

export async function renderCorpseEventCard(params: {
  cycle: number;
  discoveries: readonly CorpseDiscoveryEvent[];
  missingNotices: readonly MissingPlayerNotice[];
  roomNameLookup: (roomId: string) => string;
  themeTitle?: string;
}): Promise<Buffer> {
  const hasDiscovery = params.discoveries.length > 0;
  const accent = hasDiscovery ? PALETTE.waxRed : PALETTE.sepia;
  const { canvas, ctx } = createParchmentCard(accent, hasDiscovery ? 'corpse' : 'missing');

  let title = `Laporan Siklus ${params.cycle}`;
  const lines: string[] = [];

  if (hasDiscovery) {
    const first = params.discoveries[0]!;
    title = `Mayat Ditemukan: ${first.victimName}`;
    const roomName = params.roomNameLookup(first.roomId);
    const temp = first.temperature === 'warm' ? 'Masih Hangat (0–1 langkah)' : 'Sudah Dingin (≥ 2 langkah)';
    lines.push(`Lokasi TKP: ${roomName}`);
    lines.push(`Ditemukan oleh: ${first.finderName}`);
    lines.push(`Kondisi tubuh: ${temp}`);
    if (params.missingNotices.length > 0) {
      lines.push(`Juga hilang: ${params.missingNotices.map((m) => `${m.victimName} (${m.lastFloor})`).join(', ')}`);
    } else {
      lines.push('TKP ini akan menyimpan petunjuk pada siklus berikutnya.');
    }
  } else if (params.missingNotices.length > 0) {
    const first = params.missingNotices[0]!;
    title = `${first.victimName} Tidak Kembali`;
    lines.push(`Jejak terakhir terputus di sekitar Lantai ${first.lastFloor}.`);
    lines.push('Lokasi ruangan pasti belum diketahui — mayat masih di manor.');
    if (params.missingNotices.length > 1) {
      lines.push(`Hilang lainnya: ${params.missingNotices.slice(1).map((m) => `${m.victimName} (${m.lastFloor})`).join(', ')}`);
    }
    lines.push('Temukan TKP saat fase roaming berikutnya untuk memastikan.');
  } else {
    title = 'Tidak Ada Korban Terlapor';
    lines.push('Semua penghuni berhasil kembali ke Ruang Sidang.');
    lines.push('Periksa log anomali dan bandingkan kesaksian langkah tadi.');
  }

  drawLines(
    ctx,
    `${params.themeTitle ?? 'LOCKSTEP'} · Laporan Siklus ${params.cycle}`,
    title,
    lines,
    'Gunakan tombol Hasil & Peta Pribadi untuk melihat catatan pribadi',
    accent
  );
  return canvas.encode('webp', 84);
}

export async function renderVoteVerdictCard(params: {
  cycle: number;
  resolution: VoteResolution;
  themeTitle?: string;
}): Promise<Buffer> {
  const { resolution } = params;
  const executed = Boolean(resolution.executedPlayerId && resolution.executedDisplayName);
  const accent = executed ? PALETTE.crimson : PALETTE.verdigris;
  const { canvas, ctx } = createParchmentCard(accent, executed ? 'verdict_exec' : 'verdict_skip');

  const title = executed
    ? `${resolution.executedDisplayName} Dieksekusi`
    : resolution.reason === 'tie_no_execution'
      ? 'Hasil Seri — Tidak Ada Eksekusi'
      : 'Sidang Sepakat Melewati Voting';

  const totalVotes = Object.values(resolution.tally).reduce((acc, n) => acc + n, 0);
  const skipVotes = resolution.tally['SKIP'] ?? 0;
  const topVote = Object.values(resolution.tally).reduce((m, n) => Math.max(m, n), 0);

  drawLines(
    ctx,
    `${params.themeTitle ?? 'LOCKSTEP'} · Putusan Siklus ${params.cycle}`,
    title,
    [
      `Total suara masuk: ${totalVotes} (Skip: ${skipVotes}, Tertinggi: ${topVote}).`,
      executed
        ? 'Peran asli dirahasiakan hingga permainan berakhir.'
        : 'Seluruh penghuni bersiap kembali menjelajahi manor.',
      'Siklus roaming berikutnya dimulai setelah jeda singkat.'
    ],
    'Voting bersifat anonim • Arsip suara tersimpan di Ruang Sidang',
    accent
  );
  return canvas.encode('webp', 84);
}

export async function renderGameOverCard(params: {
  result: GameResult;
  factionName: string;
  headline: string;
  subtext: string;
  themeTitle?: string;
}): Promise<Buffer> {
  const accent = params.result.winnerFaction === 'GOOD' ? PALETTE.verdigris : PALETTE.crimson;
  const { canvas, ctx } = createParchmentCard(
    accent,
    params.result.winnerFaction === 'GOOD' ? 'gameover_good' : 'gameover_evil'
  );
  const devils = params.result.players.filter((p) => p.faction === 'EVIL').map((p) => p.displayName);
  drawLines(
    ctx,
    `${params.themeTitle ?? 'LOCKSTEP'} · Akhir Berkas`,
    params.headline,
    [
      params.subtext,
      `Kubu Devil: ${devils.join(', ') || '-'}.`,
      `Total siklus dimainkan: ${params.result.cyclesPlayed} · Tugas selesai: ${params.result.taskProgress.completedTotal}.`
    ],
    `Pemenang: ${params.factionName} • Seluruh identitas kini dibuka di papan kontrol`,
    accent
  );
  return canvas.encode('webp', 84);
}

export type PersonalEventCardKind =
  | 'murder_witness'
  | 'murder_scream'
  | 'devil_kill'
  | 'corpse_found'
  | 'task_completed'
  | 'tkp_revisit'
  | 'gimmick';

export interface PersonalEventCardSpec {
  kind: PersonalEventCardKind;
  eyebrow: string;
  title: string;
  bodyLines: string[];
  footer: string;
  accent?: 'crimson' | 'brass' | 'verdigris' | 'sepia';
}

function stripCanvasMarkdown(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`(.+?)`/g, '$1');
}

function wrapCardParagraphs(
  ctx: SKRSContext2D,
  paragraphs: readonly string[],
  maxWidth: number,
  maxLines = 4
): string[] {
  const result: string[] = [];
  for (const rawPara of paragraphs) {
    const para = stripCanvasMarkdown(rawPara);
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        if (line) result.push(line);
        line = word;
        if (result.length >= maxLines) break;
      }
    }
    if (result.length >= maxLines) break;
    if (line) result.push(line);
    if (result.length >= maxLines) break;
  }
  return result.slice(0, maxLines);
}

function truncateCardTitle(ctx: SKRSContext2D, title: string, maxWidth: number): string {
  if (ctx.measureText(title).width <= maxWidth) return title;
  let trimmed = title;
  while (trimmed.length > 4 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * General-purpose Diegetic Parchment Personal Event Card (760x340 WebP, < 100 KB).
 * Attached as Embed #2 alongside the personal map whenever a notable personal event
 * occurs during a roaming step (task completion, room gimmick, TKP revisit, witness, kill, etc.).
 */
export async function renderPersonalEventCard(spec: PersonalEventCardSpec): Promise<Buffer> {
  const accentColor =
    spec.accent === 'crimson'
      ? PALETTE.waxRed
      : spec.accent === 'verdigris'
        ? PALETTE.verdigris
        : spec.accent === 'sepia'
          ? PALETTE.sepia
          : PALETTE.brass;

  const emblem: SealEmblem =
    spec.kind === 'murder_witness' || spec.kind === 'corpse_found'
      ? 'corpse'
      : spec.kind === 'devil_kill'
        ? 'dagger'
        : spec.kind === 'murder_scream'
          ? 'scream'
          : spec.kind === 'task_completed'
            ? 'task'
            : spec.kind === 'tkp_revisit'
              ? 'tkp'
              : 'gimmick';

  const { canvas, ctx } = createParchmentCard(accentColor, emblem);

  ctx.font = 'bold 28px Georgia, "Times New Roman", serif';
  const fittedTitle = truncateCardTitle(ctx, spec.title, EVENT_CARD_WIDTH - 160);

  ctx.font = '18px Georgia, "Times New Roman", serif';
  const wrappedBody = wrapCardParagraphs(ctx, spec.bodyLines, EVENT_CARD_WIDTH - 88, 4);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = accentColor;
  ctx.font = 'italic bold 14px Georgia, "Times New Roman", serif';
  ctx.fillText(spec.eyebrow, 44, 42);

  ctx.fillStyle = PALETTE.ink;
  ctx.font = 'bold 28px Georgia, "Times New Roman", serif';
  ctx.fillText(fittedTitle, 44, 68);

  ctx.strokeStyle = accentColor;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(44, 112);
  ctx.lineTo(EVENT_CARD_WIDTH - 44, 112);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#332721';
  ctx.font = '18px Georgia, "Times New Roman", serif';
  let y = 132;
  for (const line of wrappedBody) {
    ctx.fillText(line, 44, y);
    y += 32;
  }

  ctx.fillStyle = PALETTE.sepia;
  ctx.font = 'italic 13px Georgia, "Times New Roman", serif';
  ctx.fillText(spec.footer, 44, EVENT_CARD_HEIGHT - 46);

  return canvas.encode('webp', 84);
}

/**
 * Selects the highest-priority notable personal event card for a player on the resolved step,
 * or returns `null` if the step was a quiet movement with no special interaction/event.
 */
export function selectPersonalEventCardSpec(
  map: MapDefinition,
  simulation: StepSimulationResult,
  playerId: string,
  themeTitle = 'LOCKSTEP'
): PersonalEventCardSpec | null {
  const nodeMap = getNodeMap(map);
  const roomName = (rid: string) => nodeMap.get(rid)?.name ?? rid;
  const goodIntel = simulation.goodIntelByPlayer[playerId];
  const devilIntel = simulation.devilIntelByPlayer[playerId];
  const stepTag = `${themeTitle} · Siklus ${simulation.cycle} · Langkah ${simulation.step}`;

  // 1. Explicit Murder Witness (Good)
  const witness = goodIntel?.murderWitnesses?.[0];
  if (witness) {
    return {
      kind: 'murder_witness',
      eyebrow: `${stepTag} · Kesaksian Langsung`,
      title: 'Saksi Pembunuhan!',
      bodyLines: [
        `Kamu melihat langsung ${witness.killerName} membunuh ${witness.victimName} di ${roomName(witness.roomId)}.`,
        'Alarm TKP otomatis berbunyi dan seluruh penghuni segera ditarik ke Ruang Sidang.'
      ],
      footer: 'Bukti langsung • Sampaikan kesaksianmu saat rapat sidang dibuka',
      accent: 'crimson'
    };
  }

  // 2. Devil Kill Success
  if (devilIntel?.killSummary) {
    const k = devilIntel.killSummary;
    return {
      kind: 'devil_kill',
      eyebrow: `${stepTag} · Eksekusi Devil`,
      title: `Eliminasi: ${k.targetName}`,
      bodyLines: [
        `${k.targetName} berhasil dilumpuhkan di ${roomName(k.roomId)} sebelum sempat berpindah.`,
        'Kuota 1 eliminasi siklus ini terpakai. Bangun alibi bersih atau dinginkan suhu mayat di Insinerator.'
      ],
      footer: 'Jejak rahasia Devil • Jangan tinggalkan saksi eksplisit',
      accent: 'crimson'
    };
  }

  // 3. Corpse Found by This Player
  const found = simulation.corpseDiscoveries.find((d) => d.finderId === playerId);
  if (found) {
    const isFresh = found.triggersEmergencyMeeting !== false;
    const tempText = found.temperature === 'warm' ? 'Hangat (0–1 langkah)' : 'Dingin (>= 2 langkah / Insinerator)';
    return {
      kind: 'corpse_found',
      eyebrow: `${stepTag} · Temuan Mayat`,
      title: isFresh ? `Mayat Baru: ${found.victimName}` : `TKP Lama: ${found.victimName}`,
      bodyLines: [
        `Lokasi: ${roomName(found.roomId)} · Kondisi tubuh: ${tempText}.`,
        isFresh
          ? 'Korban baru gugur pada siklus ini — alarm berbunyi dan semua ditarik ke Ruang Sidang!'
          : 'Korban sudah gugur sejak siklus sebelumnya. TKP tercatat untuk rapat nanti, fase roaming tetap berlanjut.'
      ],
      footer: isFresh ? 'Alarm Ruang Sidang aktif' : 'Roaming berlanjut • TKP kini terbuka di denah publik',
      accent: isFresh ? 'crimson' : 'sepia'
    };
  }

  // 4. Murder Scream Heard (Good)
  const scream = goodIntel?.murderScreams?.[0];
  if (scream) {
    return {
      kind: 'murder_scream',
      eyebrow: `${stepTag} · Suara Mencurigakan`,
      title: 'Teriakan Terdengar!',
      bodyLines: [
        `Terdengar teriakan dari arah ${roomName(scream.roomId)} di balik dinding/pintu terdekat.`,
        'Identitas pelaku tidak terlihat dan alarm tidak berbunyi otomatis. Waspadai jalur keluar ruangan tersebut.'
      ],
      footer: 'Petunjuk implisit • Catat siapa yang baru keluar dari sekitar lokasi itu',
      accent: 'crimson'
    };
  }

  // 5. Task Completed (Good)
  if (goodIntel?.taskCompletion) {
    const tc = goodIntel.taskCompletion;
    return {
      kind: 'task_completed',
      eyebrow: `${stepTag} · ${tc.risk === 'high' ? 'Tugas Risiko Tinggi' : 'Tugas Manor'}`,
      title: `Selesai: ${tc.taskTitle}`,
      bodyLines: [
        `Lokasi: ${roomName(tc.roomId)}.`,
        tc.rewardClue
      ],
      footer: tc.blockedDevilStalk
        ? 'Efek khusus aktif • Mode Buntuti Devil diblokir pada langkah berikutnya'
        : 'Tugas selesai otomatis • Gunakan petunjuk ini saat diskusi',
      accent: tc.risk === 'high' ? 'brass' : 'verdigris'
    };
  }

  // 6. Post-Meeting TKP Revisit (Good or Devil)
  const tkp = goodIntel?.tkpRevisit ?? devilIntel?.tkpRevisit;
  if (tkp) {
    const isTamper = tkp.action === 'tampered';
    return {
      kind: 'tkp_revisit',
      eyebrow: `${stepTag} · ${isTamper ? 'Manipulasi TKP' : 'Investigasi TKP'}`,
      title: isTamper ? `Bukti Dihapus: ${tkp.victimName}` : `Forensik TKP: ${tkp.victimName}`,
      bodyLines: [
        `Lokasi: ${roomName(tkp.roomId)}.`,
        tkp.summary
      ],
      footer: isTamper
        ? 'Forensik TKP telah dikaburkan untuk mengacaukan deduksi Tahanan'
        : 'Hasil forensik pribadi • Cocokkan dengan alibi lantai para pemain',
      accent: isTamper ? 'crimson' : 'brass'
    };
  }

  // 7. Room Gimmick Activated (Good or Devil)
  const gimmick = goodIntel?.gimmickOutcome ?? devilIntel?.gimmickOutcome;
  if (gimmick) {
    return {
      kind: 'gimmick',
      eyebrow: `${stepTag} · Gimmick Ruangan`,
      title: gimmick.gimmickName,
      bodyLines: [
        `Ruangan: ${roomName(gimmick.roomId)}.`,
        gimmick.summary
      ],
      footer: 'Efek ruangan aktif otomatis saat mengakhiri langkah di ruangan ini',
      accent: 'brass'
    };
  }

  return null;
}
