import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type InteractionEditReplyOptions,
  type InteractionReplyOptions,
  type StringSelectMenuInteraction
} from 'discord.js';
import { getRoomGimmick } from '../config/gimmicks.js';
import { findShortestPath, getNodeMap } from '../engine/graph.js';
import type {
  DevilStepIntel,
  GoodStepIntel,
  MapDefinition,
  PublicStepIntel
} from '../engine/types.js';
import {
  renderEvilTacticalMap,
  renderGoodPersonalMap,
  renderPublicMap
} from '../renderer/mapRenderer.js';

export type TutorialTrack = 'good' | 'evil';

export interface TutorialSession {
  key: string;
  nonce: string;
  track: TutorialTrack | null;
  step: number;
  devilKillLocked: boolean;
  feedback?: string;
  updatedAtMs: number;
}

export interface TutorialFixtures {
  goodStep0: Buffer;
  goodStep2: Buffer;
  goodStep3: Buffer;
  evilStep0: Buffer;
  evilStep2: Buffer;
}

export type TutorialFixtureLoader = (map: MapDefinition) => Promise<TutorialFixtures>;

export const TUTORIAL_CUSTOM_ID_PREFIX = 'ls:tut_';
export const TUTORIAL_START_CUSTOM_ID = 'ls:tut_start';

const SESSION_TTL_MS = 30 * 60 * 1000;

/**
 * Process-level RAM cache keyed by map.id so tutorial WebP fixtures are rendered
 * at most once sequentially per map definition across all TutorialManager instances.
 */
const sharedFixturePromises = new Map<string, Promise<TutorialFixtures>>();

function clampDescription(text: string): string {
  return text.length <= 100 ? text : `${text.slice(0, 99)}…`;
}

export function isTutorialCustomId(customId: string): boolean {
  return customId.startsWith(TUTORIAL_CUSTOM_ID_PREFIX);
}

export function encodeTutorialId(action: string, nonce: string): string {
  return `${TUTORIAL_CUSTOM_ID_PREFIX}${action}:${nonce}`;
}

export function parseTutorialId(customId: string): { action: string; nonce: string } | null {
  if (!customId.startsWith(TUTORIAL_CUSTOM_ID_PREFIX) || customId === TUTORIAL_START_CUSTOM_ID) {
    return null;
  }
  const rest = customId.slice(TUTORIAL_CUSTOM_ID_PREFIX.length);
  const sepIdx = rest.lastIndexOf(':');
  if (sepIdx <= 0 || sepIdx === rest.length - 1) return null;
  return {
    action: rest.slice(0, sepIdx),
    nonce: rest.slice(sepIdx + 1)
  };
}

/**
 * Strictly sequential WebP rendering of all 5 tutorial map fixtures.
 * NEVER uses Promise.all over @napi-rs/canvas encodes to avoid Windows Node v24 native crashes.
 */
export async function renderTutorialFixturesSequentially(
  map: MapDefinition
): Promise<TutorialFixtures> {
  const goodPath = findShortestPath(map, 'f1_courtroom', 'f2_library');
  const devilPath = findShortestPath(map, 'f1_courtroom', 'f2_library');

  const goodStep0Intel: GoodStepIntel = {
    playerId: 'tut_good',
    cycle: 1,
    step: 0,
    isForcedReturn: false,
    path: {
      playerId: 'tut_good',
      startRoomId: 'f1_courtroom',
      endRoomId: 'f1_courtroom',
      positions: ['f1_courtroom']
    },
    sightings: [],
    currentTask: {
      playerId: 'tut_good',
      roomId: 'f2_library',
      risk: 'normal',
      taskTitle: 'Kalibrasi Sekring',
      taskDescription: 'Periksa panel daya di Perpustakaan.',
      completed: false
    },
    activeBlackoutNodeIds: []
  };

  const goodStep2Intel: GoodStepIntel = {
    playerId: 'tut_good',
    cycle: 1,
    step: 1,
    isForcedReturn: false,
    path: {
      playerId: 'tut_good',
      startRoomId: 'f1_courtroom',
      endRoomId: 'f2_library',
      positions: goodPath
    },
    sightings: [
      {
        encounterId: 'tut_enc_1',
        tick: 2,
        clueTier: 'explicit',
        source: 'same_node',
        otherPlayerId: 'tut_alya',
        otherDisplayName: 'Alya',
        count: 1,
        nodeId: 'f1_entrance_hall',
        obscuredByBlackout: false
      },
      {
        encounterId: 'tut_enc_2',
        tick: 4,
        clueTier: 'implicit_count',
        source: 'door_sight',
        otherDisplayName: '2 Sosok',
        count: 2,
        nodeId: 'f2_atelier',
        obscuredByBlackout: false
      },
      {
        encounterId: 'tut_enc_3',
        tick: 5,
        clueTier: 'implicit_presence',
        source: 'wall_audio',
        otherDisplayName: 'Sosok Tak Dikenal',
        nodeId: 'f2_hall',
        obscuredByBlackout: false
      }
    ],
    activeBlackoutNodeIds: []
  };

  const goodStep3Intel: PublicStepIntel = {
    cycle: 1,
    step: 2,
    isForcedReturn: false,
    discoveredTkpRoomIds: ['f2_library'],
    activeBlackoutNodeIds: ['b1f_incinerator'],
    activeTaskCount: 3,
    corpseDiscoveries: [
      {
        corpseId: 'tut_corpse_1',
        victimId: 'tut_citra',
        victimName: 'Citra',
        roomId: 'f2_library',
        floor: '2F',
        finderId: 'tut_good',
        finderName: 'Kamu',
        temperature: 'warm',
        cycle: 1,
        step: 2
      }
    ],
    missingNotices: [],
    abandonedAnomalies: []
  };

  const evilStep0Intel: DevilStepIntel = {
    playerId: 'tut_devil',
    cycle: 1,
    step: 0,
    isForcedReturn: false,
    path: {
      playerId: 'tut_devil',
      startRoomId: 'f1_courtroom',
      endRoomId: 'f1_courtroom',
      positions: ['f1_courtroom']
    },
    sightings: [],
    teammates: [],
    witnessAlerts: [],
    safeAlibiZones: { emptyNodeIds: [], emptyEdges: [] },
    highRiskTaskRoomIds: ['f2_library', 'f1_infirmary'],
    previousStepSoloRooms: [],
    activeBlackoutNodeIds: []
  };

  const evilStep2Intel: DevilStepIntel = {
    playerId: 'tut_devil',
    cycle: 1,
    step: 2,
    isForcedReturn: false,
    path: {
      playerId: 'tut_devil',
      startRoomId: 'f1_courtroom',
      endRoomId: 'f2_library',
      positions: devilPath
    },
    sightings: [
      {
        encounterId: 'tut_devil_enc_1',
        tick: 5,
        clueTier: 'explicit',
        source: 'final_room',
        otherPlayerId: 'tut_citra',
        otherDisplayName: 'Citra',
        count: 1,
        nodeId: 'f2_library',
        obscuredByBlackout: false
      }
    ],
    teammates: [],
    witnessAlerts: [
      {
        witnessPlayerId: 'tut_bima',
        witnessDisplayName: 'Bima',
        clueTier: 'implicit_count',
        source: 'door_sight',
        tick: 4,
        nodeId: 'f2_south_corridor',
        obscuredByBlackout: false
      }
    ],
    safeAlibiZones: {
      emptyNodeIds: ['b1f_cell_block', 'f1_dining_hall'],
      emptyEdges: []
    },
    highRiskTaskRoomIds: ['ext_sunroom'],
    previousStepSoloRooms: ['f2_library', 'f1_storage'],
    activeBlackoutNodeIds: []
  };

  const tutRoster = [
    { id: 'tut_self', displayName: 'Kamu', isViewer: true },
    { id: 'tut_alya', displayName: 'Alya' },
    { id: 'tut_bima', displayName: 'Bima' },
    { id: 'tut_citra', displayName: 'Citra' },
    { id: 'tut_eka', displayName: 'Eka' }
  ];

  const goodStep0 = await renderGoodPersonalMap(map, goodStep0Intel, {
    playerDisplayName: 'Kamu',
    initialPlayers: tutRoster,
    format: 'webp'
  });
  const goodStep2 = await renderGoodPersonalMap(map, goodStep2Intel, {
    playerDisplayName: 'Kamu',
    format: 'webp'
  });
  const goodStep3 = await renderPublicMap(map, goodStep3Intel, {
    themeTitle: 'LOCKSTEP — Latihan TKP',
    format: 'webp'
  });
  const evilStep0 = await renderEvilTacticalMap(map, evilStep0Intel, {
    playerDisplayName: 'Kamu',
    initialPlayers: tutRoster,
    format: 'webp'
  });
  const evilStep2 = await renderEvilTacticalMap(map, evilStep2Intel, {
    playerDisplayName: 'Kamu',
    format: 'webp'
  });

  return {
    goodStep0,
    goodStep2,
    goodStep3,
    evilStep0,
    evilStep2
  };
}

interface BuiltTutorialPayload {
  content?: string;
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
  files: AttachmentBuilder[];
}

export class TutorialManager {
  private readonly sessions = new Map<string, TutorialSession>();
  private instanceFixturePromise: Promise<TutorialFixtures> | null = null;

  constructor(
    private readonly map: MapDefinition,
    private readonly fixtureLoader?: TutorialFixtureLoader
  ) {}

  private makeKey(guildId: string, userId: string): string {
    return `${guildId}:${userId}`;
  }

  private generateNonce(): string {
    return randomBytes(4).toString('hex');
  }

  private pruneStaleSessions(nowMs = Date.now()): void {
    for (const [key, session] of this.sessions.entries()) {
      if (nowMs - session.updatedAtMs > SESSION_TTL_MS) {
        this.sessions.delete(key);
      }
    }
  }

  public getSession(guildId: string, userId: string): TutorialSession | undefined {
    return this.sessions.get(this.makeKey(guildId, userId));
  }

  /**
   * Starts (or hard-resets) a user's tutorial session to Step 0 with a brand-new nonce.
   * Ensures closing/reopening always starts fresh and invalidates buttons from older messages.
   */
  public startSession(guildId: string, userId: string): TutorialSession {
    const nowMs = Date.now();
    this.pruneStaleSessions(nowMs);
    const key = this.makeKey(guildId, userId);
    const session: TutorialSession = {
      key,
      nonce: this.generateNonce(),
      track: null,
      step: 0,
      devilKillLocked: false,
      feedback: undefined,
      updatedAtMs: nowMs
    };
    this.sessions.set(key, session);
    return session;
  }

  public async ensureFixtures(): Promise<TutorialFixtures> {
    if (this.fixtureLoader) {
      if (!this.instanceFixturePromise) {
        this.instanceFixturePromise = this.fixtureLoader(this.map).catch((err) => {
          this.instanceFixturePromise = null;
          throw err;
        });
      }
      return this.instanceFixturePromise;
    }

    let shared = sharedFixturePromises.get(this.map.id);
    if (!shared) {
      shared = renderTutorialFixturesSequentially(this.map).catch((err) => {
        sharedFixturePromises.delete(this.map.id);
        throw err;
      });
      sharedFixturePromises.set(this.map.id, shared);
    }
    return shared;
  }

  private buildRoomMenuOptions(): Array<{ label: string; value: string; description: string }> {
    const nodeMap = getNodeMap(this.map);
    const roomIds = [
      'STAY',
      'f2_library',
      'f1_infirmary',
      'f1_courtroom',
      'f2_atelier',
      'b1f_incinerator'
    ];
    return roomIds.map((rid) => {
      if (rid === 'STAY') {
        return {
          label: 'Diam di Tempat (STAY)',
          value: 'STAY',
          description: clampDescription('Tetap di Ruang Sidang (1F) tanpa berpindah')
        };
      }
      const node = nodeMap.get(rid);
      const gimmick = getRoomGimmick(rid);
      const floor = node?.floor ?? '1F';
      const label = node?.name ?? rid;
      const hint = gimmick?.dropdownHint ?? node?.wing ?? 'Ruangan manor';
      return {
        label,
        value: rid,
        description: clampDescription(`[${floor}] ${hint}`)
      };
    });
  }

  public buildPayload(
    session: TutorialSession,
    fixtures?: TutorialFixtures
  ): BuiltTutorialPayload {
    const n = session.nonce;
    const feedbackBlock = session.feedback ? `\n\n> ${session.feedback}` : '';

    // Step 0: Entry / Track Selector
    if (session.track === null || session.step === 0) {
      const embed = new EmbedBuilder()
        .setColor(0x8c622b)
        .setTitle('🎓 Tutorial Interaktif LOCKSTEP')
        .setDescription(
          'Pilih peran yang ingin kamu latih lewat simulasi peta & tombol asli (100% privat).\n' +
            'Jika pesan ini ditutup lalu dibuka ulang, latihan otomatis mulai dari awal.' +
            feedbackBlock
        );

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('track_good', n))
          .setLabel('🛡️ Latihan Tahanan')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('track_evil', n))
          .setLabel('🩸 Latihan Devil')
          .setStyle(ButtonStyle.Danger)
      );

      return { embeds: [embed], components: [row], files: [] };
    }

    // ==========================
    // TRACK A — TAHANAN (GOOD)
    // ==========================
    if (session.track === 'good') {
      if (session.step === 1) {
        const files = fixtures
          ? [new AttachmentBuilder(fixtures.goodStep0, { name: 'tut-good-s1.webp' })]
          : [];
        const embed = new EmbedBuilder()
          .setColor(0x3f6a58)
          .setTitle('🛡️ Tahanan (1/4) — Peta Tugas Awal & Pilih Ruangan')
          .setDescription(
            'Di Rapat Awal (Step 0), tekan **🗺️ Buka Peta** untuk melihat lokasi tugasmu.\n' +
              'Tugasmu (**Kalibrasi Sekring**) ditandai hijau di **Perpustakaan (2F)** — selesai otomatis begitu kamu mengakhiri langkah di sana.\n' +
              '👉 **Aksi:** Pilih ruangan tugasmu lewat dropdown di bawah!' +
              feedbackBlock
          );
        if (fixtures) embed.setImage('attachment://tut-good-s1.webp');

        const menu = new StringSelectMenuBuilder()
          .setCustomId(encodeTutorialId('good_s1_dest', n))
          .setPlaceholder('Pilih ruangan tujuan (seperti dropdown Papan Kontrol)...')
          .addOptions(this.buildRoomMenuOptions());

        return {
          embeds: [embed],
          components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
          files
        };
      }

      if (session.step === 2) {
        const files = fixtures
          ? [new AttachmentBuilder(fixtures.goodStep2, { name: 'tut-good-s2.webp' })]
          : [];
        const embed = new EmbedBuilder()
          .setColor(0x3f6a58)
          .setTitle('🛡️ Tahanan (2/4) — Jejak 3 Tingkat & Gimmick Otomatis')
          .setDescription(
            '✅ Tugas selesai! Saat langkah berakhir, peta pribadimu muncul otomatis:\n' +
              '• **Eksplisit (Lingkaran Merah + Nama):** Berpapasan/sekamar → kamu bertemu **Alya** di Lobi Utama.\n' +
              '• **Implisit Pintu (Siluet Bertumpuk):** Mengintip pintu saat lewat → ada 2 orang di Atelier Noa (tanpa nama).\n' +
              '• **Implisit Dinding (Siluet Gelombang Suara):** Suara balik dinding indoor di Aula 2F (tanpa nama/jumlah).\n' +
              '• **Gimmick Otomatis (`Arsip Sensor Manor`):** Ruangan teramai langkah lalu adalah **Lobi Utama (1F)**.\n' +
              '👉 **Aksi:** Pilih bukti yang **100% memastikan identitas pemain**!' +
              feedbackBlock
          );
        if (fixtures) embed.setImage('attachment://tut-good-s2.webp');

        const menu = new StringSelectMenuBuilder()
          .setCustomId(encodeTutorialId('good_s2_clue', n))
          .setPlaceholder('Pilih jenis petunjuk yang pasti mengungkap identitas...')
          .addOptions([
            {
              label: 'Alya di Lobi Utama (Lingkaran Merah + Nama)',
              value: 'explicit_alya',
              description: 'Bukti Eksplisit: berpapasan langsung atau berakhir di ruangan yang sama'
            },
            {
              label: '×2 di Atelier Noa (Siluet Pintu)',
              value: 'implicit_count',
              description: 'Bukti Implisit Lv2: hanya menampilkan jumlah orang di dalam ruangan'
            },
            {
              label: '? di Aula 2F (Siluet Dinding)',
              value: 'implicit_presence',
              description: 'Bukti Implisit Lv1: hanya suara balik dinding indoor tanpa nama/jumlah'
            }
          ]);

        return {
          embeds: [embed],
          components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
          files
        };
      }

      if (session.step === 3) {
        const files = fixtures
          ? [new AttachmentBuilder(fixtures.goodStep3, { name: 'tut-good-s3.webp' })]
          : [];
        const embed = new EmbedBuilder()
          .setColor(0x3f6a58)
          .setTitle('🛡️ Tahanan (3/4) — TKP, Saksi & Voting Anonim')
          .setDescription(
            '🚨 **Mayat Citra** ditemukan di **Perpustakaan (2F)** dengan suhu **Hangat** (gugur 0–1 langkah lalu)!\n' +
              '• **Bima** di **Aula 2F** mendengar **teriakan implisit** (dinding sebelah — tanpa nama & tanpa auto-alarm).\n' +
              '• **Alya** berlindung di **Klinik (1F)** (kebal kill) dan melihat **Eka** baru turun dari tangga 2F.\n' +
              '• *(Catatan: Jika ada Tahanan lain sekamar saat kill, ia jadi **Saksi Langsung** — tahu nama pelaku & langsung memicu alarm TKP!)*\n' +
              '👉 **Aksi:** Tentukan pilihan **Voting Anonim** berdasarkan bukti di atas!' +
              feedbackBlock
          );
        if (fixtures) embed.setImage('attachment://tut-good-s3.webp');

        const menu = new StringSelectMenuBuilder()
          .setCustomId(encodeTutorialId('good_s3_vote', n))
          .setPlaceholder('Pilih tersangka untuk Voting Anonim...')
          .addOptions([
            {
              label: 'Vote Eka',
              value: 'eka',
              description: 'Terlihat Alya baru turun dari tangga 2F tepat saat mayat masih Hangat'
            },
            {
              label: 'Vote Bima',
              value: 'bima',
              description: 'Berada di Aula 2F saat mendengar teriakan dari balik dinding'
            },
            {
              label: 'Vote Alya',
              value: 'alya',
              description: 'Berada di Klinik (1F) sepanjang langkah ini'
            },
            {
              label: 'Lewati Voting (Skip)',
              value: 'skip',
              description: 'Tidak mengeksekusi siapa pun pada sidang ini'
            }
          ]);

        return {
          embeds: [embed],
          components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
          files
        };
      }

      // Step 4: Good Completion
      const embed = new EmbedBuilder()
        .setColor(0x3f6a58)
        .setTitle('🏆 Tutorial Tahanan Selesai!')
        .setDescription(
          'Kamu siap bertahan hidup & membongkar Devil di Manor. Ringkasan cepat:\n' +
            '• **Step 0:** Buka **🗺️ Buka Peta** saat Rapat Awal untuk cek ruangan tugasmu.\n' +
            '• **3 Tingkat Jejak:** Bedakan **Eksplisit** (nama pasti), **Pintu (`×N`)** (jumlah), dan **Dinding (`?`)** (suara indoor).\n' +
            '• **Zona Aman & Gimmick:** **Klinik (1F)** kebal kill 1 langkah; **Kotak Suara** di Ruang Sidang cek vote rapat lalu; **Tugas Risiko Tinggi** membantu kubu Tahanan tapi terbaca Radar Devil.\n' +
            '• **Suhu TKP:** **Hangat** = baru gugur (0–1 langkah), **Dingin** = lama atau didinginkan Insinerator.'
        );

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('track_evil', n))
          .setLabel('🩸 Coba Tutorial Devil')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('reset', n))
          .setLabel('🔁 Ulangi dari Awal')
          .setStyle(ButtonStyle.Secondary)
      );

      return { embeds: [embed], components: [row], files: [] };
    }

    // ==========================
    // TRACK B — DEVIL (EVIL)
    // ==========================
    if (session.step === 1) {
      const files = fixtures
        ? [new AttachmentBuilder(fixtures.evilStep0, { name: 'tut-evil-s1.webp' })]
        : [];
      const embed = new EmbedBuilder()
        .setColor(0x8b1e24)
        .setTitle('🩸 Devil (1/4) — Radar Tugas Tinggi & Buntuti (1 Langkah)')
        .setDescription(
          'Di Step 0, tekan **🗺️ Buka Peta** untuk melihat **Radar Tugas Tinggi** (kotak kuning putus-putus di **Perpustakaan 2F** & **Klinik 1F**).\n' +
            'Tekan **🩸 Aksi Devil** untuk memakai **👣 Buntuti** — aktif sejak **Langkah 1**, mengikuti tujuan target selama **1 langkah saja** (murni bergerak, tanpa auto-kill).\n' +
            '👉 **Aksi:** Pilih target **Buntuti** yang paling efektif di Langkah 1!' +
            feedbackBlock
        );
      if (fixtures) embed.setImage('attachment://tut-evil-s1.webp');

      const menu = new StringSelectMenuBuilder()
        .setCustomId(encodeTutorialId('evil_s1_stalk', n))
        .setPlaceholder('👣 Pilih target Buntuti (1 langkah)...')
        .addOptions([
          {
            label: '👣 Buntuti Citra (mengarah ke Perpustakaan 2F)',
            value: 'stalk_citra',
            description: 'Ikuti Citra ke ruangan Tugas Tinggi yang rawan & bukan zona aman'
          },
          {
            label: '👣 Buntuti Alya (mengarah ke Klinik 1F)',
            value: 'stalk_alya',
            description: 'Ikuti Alya menuju Klinik (1F) di lantai satu'
          },
          {
            label: 'Diam di Ruang Sidang (1F)',
            value: 'stay_hub',
            description: 'Tetap menunggu di Ruang Sidang pada Langkah 1'
          }
        ]);

      return {
        embeds: [embed],
        components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
        files
      };
    }

    if (session.step === 2) {
      const files = fixtures
        ? [new AttachmentBuilder(fixtures.evilStep2, { name: 'tut-evil-s2.webp' })]
        : [];
      const embed = new EmbedBuilder()
        .setColor(0x8b1e24)
        .setTitle('🩸 Devil (2/4) — Jejak Solo Lalu, Tick-0 Kill & Kabur')
        .setDescription(
          'Kamu sekarang sekamar dengan **Citra** di **Perpustakaan (2F)**! Garis merah putus-putus **Solo Lalu** menandai kamar Tahanan yang sendirian di langkah lalu.\n' +
            'Saat sekamar dengan target, tombol **🗡️ Bunuh** muncul langsung di bawah petamu:\n' +
            '• **Tick-0 Kill** berjalan **sebelum** perpindahan (korban gagal jalan).\n' +
            '• Di langkah yang **sama**, kamu langsung **kabur via BFS** ke ruangan lain.\n' +
            '👉 **Aksi:** 1) Tekan **🗡️ Bunuh Citra**, lalu 2) pilih ruangan **Alibi Aman (hijau)** untuk kabur!' +
            feedbackBlock
        );
      if (fixtures) embed.setImage('attachment://tut-evil-s2.webp');

      const killBtnRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('evil_s2_kill', n))
          .setLabel(session.devilKillLocked ? '✅ Kill Terkunci: Citra (Tick-0)' : '🗡️ Bunuh Citra')
          .setStyle(session.devilKillLocked ? ButtonStyle.Success : ButtonStyle.Danger)
      );

      const escapeMenu = new StringSelectMenuBuilder()
        .setCustomId(encodeTutorialId('evil_s2_escape', n))
        .setPlaceholder('Pilih ruangan kabur BFS di langkah yang sama...')
        .addOptions([
          {
            label: 'Kamar (B1F) — Alibi Aman',
            value: 'b1f_cell_block',
            description: '[B1F] Ruangan kosong (wash hijau) di lantai bawah untuk menjauh dari 2F'
          },
          {
            label: 'Ruang Makan (1F) — Alibi Aman',
            value: 'f1_dining_hall',
            description: '[1F] Ruangan kosong (wash hijau) di sayap timur lantai satu'
          },
          {
            label: 'Atelier Noa (2F) — Dekat Saksi Bima',
            value: 'f2_atelier',
            description: '[2F] Melewati Koridor Selatan 2F tempat Bima baru saja terlihat'
          },
          {
            label: 'Diam di Perpustakaan (2F)',
            value: 'STAY',
            description: 'Tetap tinggal di dalam TKP bersama mayat Citra'
          }
        ]);

      return {
        embeds: [embed],
        components: [
          killBtnRow,
          new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(escapeMenu)
        ],
        files
      };
    }

    if (session.step === 3) {
      const embed = new EmbedBuilder()
        .setColor(0x8b1e24)
        .setTitle('🩸 Devil (3/4) — Risiko Saksi & Pre-Return Kill (n + 1)')
        .setDescription(
          'Langkah terakhir roaming baru selesai! Jeda **10 detik Pre-Return** sebelum semua ditarik kembali ke **Ruang Sidang** sedang berjalan, dan kuota **1 kill/siklus** masih tersedia.\n' +
            'Pilih keputusan eliminasi yang paling aman:' +
            feedbackBlock
        );

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('evil_s3_crowd', n))
          .setLabel('👥 Bunuh di kamar 3 orang')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('evil_s3_prereturn', n))
          .setLabel('⏳ Pre-Return Kill (Target Solo)')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(encodeTutorialId('evil_s3_clinic', n))
          .setLabel('🏥 Bunuh target di Klinik')
          .setStyle(ButtonStyle.Secondary)
      );

      return { embeds: [embed], components: [row], files: [] };
    }

    // Step 4: Devil Completion
    const embed = new EmbedBuilder()
      .setColor(0x8b1e24)
      .setTitle('🏆 Tutorial Devil Selesai!')
      .setDescription(
        'Cheat-sheet cepat Devil sebelum mulai berburu:\n' +
          '• **Kuota & Zona Aman:** Maksimal **1 kill per siklus**. Kill diblokir di **Klinik (1F)** dan di **Ruang Sidang pada Langkah 1**.\n' +
          '• **Buntuti (1 Langkah):** Aktif sejak Langkah 1 (reset tiap langkah, tanpa auto-kill). Diblokir 1 langkah bila Tahanan menuntaskan **Tugas Risiko Tinggi**.\n' +
          '• **Saksi vs Teriakan:** Tahanan lain sekamar saat kill = **Saksi Langsung** (tahu namamu & auto-alarm); ruang indoor sebelah hanya dengar **teriakan tanpa nama**.\n' +
          '• **Pre-Return & Aksi Devil:** Manfaatkan jeda **10d Pre-Return (`n + 1`)**, jejak **Solo Lalu**, toggle **Abaikan Mayat**, serta **Saklar Blackout** di `🩸 Aksi Devil`.'
      );

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(encodeTutorialId('track_good', n))
        .setLabel('🛡️ Coba Tutorial Tahanan')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(encodeTutorialId('reset', n))
        .setLabel('🔁 Ulangi dari Awal')
        .setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row], files: [] };
  }

  public async handleStartInteraction(
    interaction: ButtonInteraction | ChatInputCommandInteraction
  ): Promise<void> {
    const guildId = interaction.guildId ?? 'dm';
    const session = this.startSession(guildId, interaction.user.id);
    const payload = this.buildPayload(session);
    const replyOpts: InteractionReplyOptions = {
      embeds: payload.embeds,
      components: payload.components,
      files: payload.files,
      flags: MessageFlags.Ephemeral
    };
    await interaction.reply(replyOpts);
  }

  private async rejectStaleInteraction(
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<void> {
    const expiredPayload = {
      content:
        '⏳ Sesi tutorial pada pesan ini sudah berakhir atau kamu sudah membuka tutorial baru. Klik **🎓 Tutorial** atau jalankan `/lockstep tutorial` untuk mulai ulang dari awal.',
      embeds: [],
      components: [],
      files: [],
      attachments: []
    };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(expiredPayload);
    } else {
      await interaction.update(expiredPayload);
    }
  }

  private needsFixturesForStep(session: TutorialSession): boolean {
    if (session.track === 'good') {
      return session.step === 1 || session.step === 2 || session.step === 3;
    }
    if (session.track === 'evil') {
      return session.step === 1 || session.step === 2;
    }
    return false;
  }

  private toEditReplyOptions(payload: BuiltTutorialPayload): InteractionEditReplyOptions {
    return {
      content: payload.content ?? null,
      embeds: payload.embeds,
      components: payload.components,
      files: payload.files,
      attachments: []
    };
  }

  public async handleButtonInteraction(interaction: ButtonInteraction): Promise<void> {
    if (interaction.customId === TUTORIAL_START_CUSTOM_ID) {
      await this.handleStartInteraction(interaction);
      return;
    }

    const parsed = parseTutorialId(interaction.customId);
    if (!parsed) return;

    const guildId = interaction.guildId ?? 'dm';
    const session = this.getSession(guildId, interaction.user.id);
    if (!session || session.nonce !== parsed.nonce) {
      await this.rejectStaleInteraction(interaction);
      return;
    }

    session.updatedAtMs = Date.now();
    session.feedback = undefined;

    switch (parsed.action) {
      case 'track_good':
        session.track = 'good';
        session.step = 1;
        session.devilKillLocked = false;
        break;
      case 'track_evil':
        session.track = 'evil';
        session.step = 1;
        session.devilKillLocked = false;
        break;
      case 'reset':
        session.track = null;
        session.step = 0;
        session.devilKillLocked = false;
        break;
      case 'evil_s2_kill':
        if (session.track === 'evil' && session.step === 2) {
          session.devilKillLocked = !session.devilKillLocked;
          session.feedback = session.devilKillLocked
            ? '🗡️ **Kill Tick-0 terkunci pada Citra!** Sekarang pilih ruangan **Alibi Aman (hijau)** di dropdown bawah untuk kabur di langkah yang sama.'
            : '↩️ Target kill dibatalkan. Tekan **🗡️ Bunuh Citra** lagi untuk mengunci Tick-0 Kill.';
        }
        break;
      case 'evil_s3_crowd':
        if (session.track === 'evil' && session.step === 3) {
          session.feedback =
            '❌ **Terlalu berisiko!** Tahanan lain yang mulai di kamar sama akan jadi **Saksi Langsung** — mereka langsung melihat namamu membunuh & memicu alarm TKP!';
        }
        break;
      case 'evil_s3_clinic':
        if (session.track === 'evil' && session.step === 3) {
          session.feedback =
            '❌ **Diblokir!** **Klinik (1F)** adalah zona aman — setiap upaya kill di Klinik otomatis gagal.';
        }
        break;
      case 'evil_s3_prereturn':
        if (session.track === 'evil' && session.step === 3) {
          session.step = 4;
        }
        break;
      default:
        return;
    }

    await interaction.deferUpdate();
    const fixtures = this.needsFixturesForStep(session) ? await this.ensureFixtures() : undefined;
    const payload = this.buildPayload(session, fixtures);
    await interaction.editReply(this.toEditReplyOptions(payload));
  }

  public async handleSelectMenuInteraction(
    interaction: StringSelectMenuInteraction
  ): Promise<void> {
    const parsed = parseTutorialId(interaction.customId);
    const value = interaction.values[0];
    if (!parsed || !value) return;

    const guildId = interaction.guildId ?? 'dm';
    const session = this.getSession(guildId, interaction.user.id);
    if (!session || session.nonce !== parsed.nonce) {
      await this.rejectStaleInteraction(interaction);
      return;
    }

    session.updatedAtMs = Date.now();
    session.feedback = undefined;

    if (parsed.action === 'good_s1_dest' && session.track === 'good' && session.step === 1) {
      if (value === 'f2_library') {
        session.step = 2;
      } else if (value === 'f1_infirmary') {
        session.feedback =
          '💡 **Klinik (1F)** memang zona kebal kill, tapi tugas **Kalibrasi Sekring** ada di **Perpustakaan (2F)** (kotak hijau di peta). Coba pilih **Perpustakaan (2F)**!';
      } else if (value === 'STAY') {
        session.feedback =
          '💡 Jika memilih **Diam di Tempat**, kamu tidak berpindah ke ruangan tugas. Pilih **Perpustakaan (2F)** untuk menyelesaikan tugasmu!';
      } else {
        session.feedback =
          '💡 Ruangan itu punya gimmick menarik, tapi tugasmu di peta ada di **Perpustakaan (2F)**. Pilih **Perpustakaan (2F)** di dropdown!';
      }
    } else if (parsed.action === 'good_s2_clue' && session.track === 'good' && session.step === 2) {
      if (value === 'explicit_alya') {
        session.step = 3;
      } else if (value === 'implicit_count') {
        session.feedback =
          '💡 **`×2` (Implisit Pintu)** hanya memberi tahu *jumlah* orang saat kamu melewati pintu ruangan, bukan identitasnya. Cari lingkaran merah dengan nama pemain!';
      } else {
        session.feedback =
          '💡 **`?` (Implisit Dinding)** hanya tanda suara dari balik dinding ruangan indoor — tanpa nama maupun jumlah. Cari bukti **Eksplisit**!';
      }
    } else if (parsed.action === 'good_s3_vote' && session.track === 'good' && session.step === 3) {
      if (value === 'eka') {
        session.step = 4;
      } else if (value === 'bima') {
        session.feedback =
          '💡 **Bima** berada di **Aula 2F** saat mendengar teriakan dari balik dinding (bukan di dalam Perpustakaan). Cek siapa yang baru kabur turun dari tangga 2F!';
      } else if (value === 'alya') {
        session.feedback =
          '💡 **Alya** berlindung di **Klinik (1F)** sepanjang langkah dan justru melihat pelaku turun dari tangga 2F. Siapa yang dilihat Alya?';
      } else {
        session.feedback =
          '💡 Buktinya sudah sangat kuat: mayat masih **Hangat** di 2F dan **Alya** berpapasan langsung dengan **Eka** yang turun dari tangga 2F. Coba vote **Eka**!';
      }
    } else if (parsed.action === 'evil_s1_stalk' && session.track === 'evil' && session.step === 1) {
      if (value === 'stalk_citra') {
        session.step = 2;
      } else if (value === 'stalk_alya') {
        session.feedback =
          '❌ **Alya** menuju **Klinik (1F)** — zona kebal kill! Memburunya ke Klinik hanya membuang langkah. Coba buntuti **Citra** ke Perpustakaan!';
      } else {
        session.feedback =
          '💡 Pada **Langkah 1**, membunuh di **Ruang Sidang (1F)** diblokir! Manfaatkan **👣 Buntuti** ke target Tugas Tinggi seperti **Citra**.';
      }
    } else if (parsed.action === 'evil_s2_escape' && session.track === 'evil' && session.step === 2) {
      if (!session.devilKillLocked) {
        session.feedback =
          '⚠️ Tekan dulu tombol **🗡️ Bunuh Citra** di atas agar **Tick-0 Kill** terkunci sebelum kamu memilih rute kabur!';
      } else if (value === 'b1f_cell_block' || value === 'f1_dining_hall') {
        session.step = 3;
      } else if (value === 'STAY') {
        session.feedback =
          '❌ Jangan diam di TKP! Setelah Tick-0 Kill, kamu bebas langsung kabur via BFS ke ruangan **Alibi Aman (hijau)** seperti **Kamar (B1F)** atau **Ruang Makan (1F)**.';
      } else {
        session.feedback =
          '⚠️ **Bima** baru saja terlihat di Koridor Selatan 2F! Pilih ruangan **Alibi Aman (hijau)** seperti **Kamar (B1F)** atau **Ruang Makan (1F)** untuk kabur bersih.';
      }
    } else {
      return;
    }

    await interaction.deferUpdate();
    const fixtures = this.needsFixturesForStep(session) ? await this.ensureFixtures() : undefined;
    const payload = this.buildPayload(session, fixtures);
    await interaction.editReply(this.toEditReplyOptions(payload));
  }
}
