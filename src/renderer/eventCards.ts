import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type {
  CorpseDiscoveryEvent,
  GameResult,
  MissingPlayerNotice,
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
  | 'gameover_evil';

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
