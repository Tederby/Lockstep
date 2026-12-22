import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SFX_CATALOG,
  synthesizeCuePcm,
  VoiceSoundManager
} from '../../src/discord/soundManager.js';

describe('VoiceSoundManager & Procedural Gothic SFX', () => {
  it('synthesizes deterministic stereo 16-bit LE PCM buffers for all 10 cues', () => {
    expect(SFX_CATALOG).toHaveLength(10);
    expect(SFX_CATALOG.some((c) => c.cue === 'footstep')).toBe(true);
    for (const meta of SFX_CATALOG) {
      const pcmA = synthesizeCuePcm(meta.cue);
      const pcmB = synthesizeCuePcm(meta.cue);
      expect(pcmA.byteLength).toBeGreaterThan(0);
      expect(pcmA.byteLength % 4).toBe(0);
      expect(pcmA.equals(pcmB)).toBe(true);
    }
  });

  it('resolves custom asset files with priority .ogg > .mp3 > .wav > null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lockstep-sfx-'));
    try {
      const mgr = new VoiceSoundManager(dir);
      expect(mgr.resolveCustomAssetPath('briefing')).toBeNull();

      const wavPath = join(dir, 'briefing.wav');
      const mp3Path = join(dir, 'briefing.mp3');
      const oggPath = join(dir, 'briefing.ogg');

      writeFileSync(wavPath, Buffer.from('wav'));
      expect(mgr.resolveCustomAssetPath('briefing')).toBe(wavPath);

      writeFileSync(mp3Path, Buffer.from('mp3'));
      expect(mgr.resolveCustomAssetPath('briefing')).toBe(mp3Path);

      writeFileSync(oggPath, Buffer.from('ogg'));
      expect(mgr.resolveCustomAssetPath('briefing')).toBe(oggPath);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
