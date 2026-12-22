import { createReadStream, existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import {
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  type AudioPlayer,
  type VoiceConnection
} from '@discordjs/voice';
import { ChannelType, type Guild } from 'discord.js';

export type SfxCue =
  | 'briefing'
  | 'roaming_start'
  | 'roaming_step'
  | 'footstep'
  | 'corpse_found'
  | 'day_report'
  | 'vote_open'
  | 'vote_verdict'
  | 'gameover_good'
  | 'gameover_evil';

export interface SfxCueMeta {
  cue: SfxCue;
  label: string;
  trigger: string;
  recommendedStyle: string;
}

export const SFX_CATALOG: readonly SfxCueMeta[] = [
  {
    cue: 'briefing',
    label: 'Mulai Game / Briefing',
    trigger: 'Saat pertandingan dimulai (BRIEFING_MEETING)',
    recommendedStyle: 'Dentang lonceng manor gothic dalam (~1.5–2.5 detik)'
  },
  {
    cue: 'roaming_start',
    label: 'Mulai Roaming (Mic Mute)',
    trigger: 'Saat masuk siklus Roaming baru (Langkah 1)',
    recommendedStyle: 'Bunyi pintu/kunci berat atau chime rendah (~1–1.5 detik)'
  },
  {
    cue: 'roaming_step',
    label: 'Ganti Langkah Roaming',
    trigger: 'Saat berpindah ke Langkah 2, 3, 4 dst.',
    recommendedStyle: 'Chime jam saku atau lonceng tipis singkat (~0.5–1 detik)'
  },
  {
    cue: 'footstep',
    label: 'Langkah Kaki Roaming',
    trigger: 'Saat langkah Roaming selesai dan masuk jeda (ROAMING_PAUSE)',
    recommendedStyle: 'Derap langkah kaki di lorong manor (~1–2 detik)'
  },
  {
    cue: 'corpse_found',
    label: 'Mayat Ditemukan',
    trigger: 'Kembali ke sidang karena mayat ditemukan',
    recommendedStyle: 'Dentang lonceng darurat tegang / disonan (~2 detik)'
  },
  {
    cue: 'day_report',
    label: 'Kembali ke Sidang (Aman)',
    trigger: 'Kembali ke sidang tanpa penemuan mayat baru',
    recommendedStyle: 'Lonceng pembuka sidang yang jelas (~1–1.5 detik)'
  },
  {
    cue: 'vote_open',
    label: 'Voting Dibuka',
    trigger: 'Saat fase DISCUSSION_VOTE dimulai',
    recommendedStyle: 'Ping lonceng ruang sidang halus dua kali (~0.8–1.2 detik)'
  },
  {
    cue: 'vote_verdict',
    label: 'Putusan Sidang',
    trigger: 'Saat hasil voting diumumkan (VOTE_RESULT)',
    recommendedStyle: 'Dua ketukan palu sidang kayu (gavel) (~0.8–1.2 detik)'
  },
  {
    cue: 'gameover_good',
    label: 'Kemenangan Tahanan / Pasien',
    trigger: 'GAME_OVER dimenangkan kubu Good',
    recommendedStyle: 'Akor mayor hangat penutup (~2–3 detik)'
  },
  {
    cue: 'gameover_evil',
    label: 'Kemenangan Devil',
    trigger: 'GAME_OVER dimenangkan kubu Evil',
    recommendedStyle: 'Akor minor/gelap mencekam penutup (~2–3 detik)'
  }
];

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const MAX_AMPLITUDE = 0.28;
const pcmMemo = new Map<SfxCue, Buffer>();

function clampSample(value: number): number {
  const scaled = Math.max(-1, Math.min(1, value));
  return Math.round(scaled * 32767);
}

function writeStereoPcm(
  durationSeconds: number,
  sampleAt: (t: number, sampleIdx: number) => number
): Buffer {
  const totalFrames = Math.max(1, Math.floor(durationSeconds * SAMPLE_RATE));
  const buf = Buffer.allocUnsafe(totalFrames * CHANNELS * BYTES_PER_SAMPLE);
  for (let i = 0; i < totalFrames; i++) {
    const t = i / SAMPLE_RATE;
    const raw = sampleAt(t, i) * MAX_AMPLITUDE;
    // Soft global fade-in / fade-out to avoid DC clicks
    const fadeIn = Math.min(1, t / 0.01);
    const fadeOut = Math.min(1, (durationSeconds - t) / 0.04);
    const s = clampSample(raw * fadeIn * Math.max(0, fadeOut));
    const offset = i * CHANNELS * BYTES_PER_SAMPLE;
    buf.writeInt16LE(s, offset);
    buf.writeInt16LE(s, offset + 2);
  }
  return buf;
}

function bellTone(t: number, start: number, freq: number, decay: number): number {
  const dt = t - start;
  if (dt < 0) return 0;
  const env = Math.exp(-dt * decay);
  return (
    Math.sin(2 * Math.PI * freq * dt) * 0.65 +
    Math.sin(2 * Math.PI * freq * 2.0 * dt) * 0.25 +
    Math.sin(2 * Math.PI * freq * 2.38 * dt) * 0.1
  ) * env;
}

function gavelKnock(t: number, start: number, seed: number): number {
  const dt = t - start;
  if (dt < 0 || dt > 0.18) return 0;
  const env = Math.exp(-dt * 42);
  // Deterministic wood knock using layered low/mid resonant tones + pseudo-noise burst
  const body =
    Math.sin(2 * Math.PI * 165 * dt) * 0.6 +
    Math.sin(2 * Math.PI * 410 * dt) * 0.3 +
    Math.sin(2 * Math.PI * 820 * dt) * 0.15;
  const noise = Math.sin((dt * 12345.67 + seed) * 19.31) * Math.exp(-dt * 95) * 0.35;
  return (body + noise) * env;
}

/**
 * Pure deterministic procedural gothic PCM synthesizer (48 kHz, stereo, 16-bit LE).
 * Used automatically whenever no custom file exists at `assets/sfx/<cue>.{ogg,mp3,wav}`.
 */
export function synthesizeCuePcm(cue: SfxCue): Buffer {
  const cached = pcmMemo.get(cue);
  if (cached) return cached;

  let buf: Buffer;
  switch (cue) {
    case 'briefing':
      buf = writeStereoPcm(1.8, (t) =>
        bellTone(t, 0, 220, 1.9) * 0.8 + bellTone(t, 0, 440, 2.5) * 0.35 + bellTone(t, 0, 523.25, 2.8) * 0.2
      );
      break;
    case 'roaming_start':
      buf = writeStereoPcm(1.3, (t) =>
        bellTone(t, 0, 196, 3.2) * 0.75 + bellTone(t, 0.22, 146.83, 2.6) * 0.85
      );
      break;
    case 'roaming_step':
      buf = writeStereoPcm(0.7, (t) =>
        bellTone(t, 0, 587.33, 5.2) * 0.6 + bellTone(t, 0.06, 880, 6.2) * 0.35
      );
      break;
    case 'footstep':
      buf = writeStereoPcm(1.4, (t) =>
        gavelKnock(t, 0.04, 2.1) * 0.55 +
        gavelKnock(t, 0.38, 3.4) * 0.5 +
        gavelKnock(t, 0.72, 5.7) * 0.45 +
        gavelKnock(t, 1.06, 7.2) * 0.4
      );
      break;
    case 'corpse_found':
      buf = writeStereoPcm(2.2, (t) => {
        const hit1 = bellTone(t, 0, 185, 2.1) * 0.75 + bellTone(t, 0, 261.63, 2.1) * 0.65;
        const hit2 = bellTone(t, 0.48, 174.61, 1.6) * 0.75 + bellTone(t, 0.48, 246.94, 1.6) * 0.6;
        return (hit1 + hit2) * 0.72;
      });
      break;
    case 'day_report':
      buf = writeStereoPcm(1.4, (t) =>
        bellTone(t, 0, 392, 3.0) * 0.65 + bellTone(t, 0.24, 523.25, 2.4) * 0.75
      );
      break;
    case 'vote_open':
      buf = writeStereoPcm(0.95, (t) =>
        bellTone(t, 0, 440, 4.6) * 0.6 + bellTone(t, 0.18, 554.37, 4.0) * 0.65
      );
      break;
    case 'vote_verdict':
      buf = writeStereoPcm(1.0, (t) =>
        gavelKnock(t, 0.05, 1.7) * 0.9 + gavelKnock(t, 0.38, 4.3) * 0.95
      );
      break;
    case 'gameover_good':
      buf = writeStereoPcm(2.2, (t) =>
        (bellTone(t, 0.0, 261.63, 1.6) +
          bellTone(t, 0.14, 329.63, 1.6) +
          bellTone(t, 0.28, 392.0, 1.5) +
          bellTone(t, 0.44, 523.25, 1.4)) *
        0.55
      );
      break;
    case 'gameover_evil':
      buf = writeStereoPcm(2.4, (t) =>
        (bellTone(t, 0.0, 110.0, 1.2) +
          bellTone(t, 0.12, 130.81, 1.25) +
          bellTone(t, 0.24, 164.81, 1.3) +
          bellTone(t, 0.36, 155.56, 1.2)) *
        0.6
      );
      break;
  }

  pcmMemo.set(cue, buf);
  return buf;
}

interface GuildVoiceEntry {
  channelId: string;
  connection: VoiceConnection;
  player: AudioPlayer;
  leaveTimer: NodeJS.Timeout | null;
}

const SUPPORTED_EXTS = ['.ogg', '.mp3', '.wav'] as const;

/**
 * Non-blocking Voice Channel SFX manager.
 * Joins VC silently (`selfDeaf: true`) during active matches to play phase cues.
 * Uses custom files in `assets/sfx/<cue>.{ogg,mp3,wav}` when present, falling back
 * to built-in procedural gothic PCM buffers otherwise.
 */
export class VoiceSoundManager {
  private readonly entries = new Map<string, GuildVoiceEntry>();

  constructor(private readonly sfxDir: string = resolve(process.cwd(), 'assets/sfx')) {}

  public resolveCustomAssetPath(cue: SfxCue): string | null {
    for (const ext of SUPPORTED_EXTS) {
      const candidate = resolve(this.sfxDir, `${cue}${ext}`);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  public async joinChannel(guild: Guild, voiceChannelId: string): Promise<boolean> {
    const existing = this.entries.get(guild.id);
    if (existing) {
      if (existing.leaveTimer) {
        clearTimeout(existing.leaveTimer);
        existing.leaveTimer = null;
      }
      if (
        existing.channelId === voiceChannelId &&
        existing.connection.state.status !== VoiceConnectionStatus.Destroyed
      ) {
        return true;
      }
      this.leaveChannel(guild.id);
    }

    try {
      const ch = await guild.channels.fetch(voiceChannelId);
      if (!ch || ch.type !== ChannelType.GuildVoice) {
        return false;
      }

      const connection = joinVoiceChannel({
        channelId: ch.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: true,
        selfMute: false
      });

      const player = createAudioPlayer({
        behaviors: {
          noSubscriber: NoSubscriberBehavior.Pause
        }
      });

      player.on('error', (err) => {
        console.warn(`[sound] AudioPlayer error in guild ${guild.id}:`, err.message);
      });

      connection.on('error', (err) => {
        console.warn(`[sound] VoiceConnection error in guild ${guild.id}:`, err.message);
      });

      connection.on(VoiceConnectionStatus.Disconnected, () => {
        void Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 3_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 3_000)
        ]).catch(() => {
          this.leaveChannel(guild.id);
        });
      });

      connection.subscribe(player);
      this.entries.set(guild.id, {
        channelId: ch.id,
        connection,
        player,
        leaveTimer: null
      });

      await entersState(connection, VoiceConnectionStatus.Ready, 4_000);
      return true;
    } catch (err) {
      console.warn(`[sound] Failed to join VC ${voiceChannelId} in guild ${guild.id}:`, err);
      this.leaveChannel(guild.id);
      return false;
    }
  }

  public playCue(guildId: string, cue: SfxCue): void {
    const entry = this.entries.get(guildId);
    if (!entry) return;
    if (entry.connection.state.status === VoiceConnectionStatus.Destroyed) {
      this.entries.delete(guildId);
      return;
    }

    try {
      const customPath = this.resolveCustomAssetPath(cue);
      if (customPath) {
        const ext = extname(customPath).toLowerCase();
        const resource =
          ext === '.ogg'
            ? createAudioResource(createReadStream(customPath), { inputType: StreamType.OggOpus })
            : createAudioResource(customPath, { inputType: StreamType.Arbitrary });
        entry.player.play(resource);
        return;
      }

      const pcm = synthesizeCuePcm(cue);
      const resource = createAudioResource(Readable.from([pcm]), {
        inputType: StreamType.Raw
      });
      entry.player.play(resource);
    } catch (err) {
      console.warn(`[sound] Failed to play cue=${cue} in guild ${guildId}:`, err);
    }
  }

  public scheduleLeave(guildId: string, delayMs = 4000): void {
    const entry = this.entries.get(guildId);
    if (!entry) return;
    if (entry.leaveTimer) clearTimeout(entry.leaveTimer);
    entry.leaveTimer = setTimeout(() => {
      this.leaveChannel(guildId);
    }, delayMs);
    entry.leaveTimer.unref();
  }

  public leaveChannel(guildId: string): void {
    const entry = this.entries.get(guildId);
    if (!entry) return;
    if (entry.leaveTimer) {
      clearTimeout(entry.leaveTimer);
      entry.leaveTimer = null;
    }
    try {
      entry.player.stop(true);
    } catch {
      // Ignore player cleanup error
    }
    try {
      if (entry.connection.state.status !== VoiceConnectionStatus.Destroyed) {
        entry.connection.destroy();
      }
    } catch {
      // Ignore connection cleanup error
    }
    this.entries.delete(guildId);
  }

  public leaveAll(): void {
    for (const guildId of [...this.entries.keys()]) {
      this.leaveChannel(guildId);
    }
  }
}
