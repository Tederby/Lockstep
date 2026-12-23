import { describe, expect, it, vi } from 'vitest';
import {
  MessageFlags,
  type ButtonInteraction,
  type StringSelectMenuInteraction
} from 'discord.js';
import { loadDefaultMap } from '../../src/config/mapLoader.js';
import {
  encodeTutorialId,
  renderTutorialFixturesSequentially,
  TUTORIAL_START_CUSTOM_ID,
  TutorialManager,
  type TutorialFixtures
} from '../../src/discord/tutorialManager.js';
import { MAX_RECOMMENDED_BUFFER_BYTES } from '../../src/renderer/cache.js';

function makeStubFixtures(): TutorialFixtures {
  return {
    goodStep0: Buffer.from('good-s0'),
    goodStep2: Buffer.from('good-s2'),
    goodStep3: Buffer.from('good-s3'),
    evilStep0: Buffer.from('evil-s0'),
    evilStep2: Buffer.from('evil-s2')
  };
}

function makeButton(customId: string, userId = 'u1', guildId = 'g1') {
  return {
    guildId,
    customId,
    user: { id: userId },
    deferred: false,
    replied: false,
    reply: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined)
  } as unknown as ButtonInteraction;
}

function makeSelect(customId: string, value: string, userId = 'u1', guildId = 'g1') {
  return {
    guildId,
    customId,
    user: { id: userId },
    values: [value],
    deferred: false,
    replied: false,
    deferUpdate: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined)
  } as unknown as StringSelectMenuInteraction;
}

describe('TutorialManager (Interactive Ephemeral Tutorial)', () => {
  it('completes Track A (Tahanan) with in-place coaching, attachment swaps, and completion checklist', async () => {
    const map = loadDefaultMap();
    const loader = vi.fn(async () => makeStubFixtures());
    const tm = new TutorialManager(map, loader);

    // Step 0: Start
    const startBtn = makeButton(TUTORIAL_START_CUSTOM_ID);
    await tm.handleButtonInteraction(startBtn);
    expect(startBtn.reply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral, files: [] })
    );
    const nonce = tm.getSession('g1', 'u1')!.nonce;

    // Pick Track A (Good) -> Step 1
    const goodTrackBtn = makeButton(encodeTutorialId('track_good', nonce));
    await tm.handleButtonInteraction(goodTrackBtn);
    expect(goodTrackBtn.deferUpdate).toHaveBeenCalledTimes(1);
    const s1Payload = (goodTrackBtn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s1Payload.attachments).toEqual([]);
    expect(s1Payload.files).toHaveLength(1);
    expect(s1Payload.files[0].name).toBe('tut-good-s1.webp');
    const menuJson = s1Payload.components[0].toJSON() as {
      components: Array<{ options: Array<{ description?: string }> }>;
    };
    for (const opt of menuJson.components[0]!.options) {
      expect((opt.description ?? '').length).toBeLessThanOrEqual(100);
    }

    // Wrong destination (Klinik) -> stays Step 1 with coaching
    const wrongDest = makeSelect(encodeTutorialId('good_s1_dest', nonce), 'f1_infirmary');
    await tm.handleSelectMenuInteraction(wrongDest);
    expect(tm.getSession('g1', 'u1')?.step).toBe(1);
    const wrongS1 = (wrongDest.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(wrongS1.embeds[0].data.description).toContain('Klinik (1F)');

    // Correct destination (f2_library) -> Step 2 with swapped WebP
    const rightDest = makeSelect(encodeTutorialId('good_s1_dest', nonce), 'f2_library');
    await tm.handleSelectMenuInteraction(rightDest);
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);
    const s2Payload = (rightDest.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s2Payload.attachments).toEqual([]);
    expect(s2Payload.files[0].name).toBe('tut-good-s2.webp');

    // Wrong clue -> stays Step 2
    const wrongClue = makeSelect(encodeTutorialId('good_s2_clue', nonce), 'implicit_count');
    await tm.handleSelectMenuInteraction(wrongClue);
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);

    // Correct clue (explicit_alya) -> Step 3 with TKP map
    const rightClue = makeSelect(encodeTutorialId('good_s2_clue', nonce), 'explicit_alya');
    await tm.handleSelectMenuInteraction(rightClue);
    expect(tm.getSession('g1', 'u1')?.step).toBe(3);
    const s3Payload = (rightClue.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s3Payload.attachments).toEqual([]);
    expect(s3Payload.files[0].name).toBe('tut-good-s3.webp');

    // Wrong vote -> stays Step 3
    const wrongVote = makeSelect(encodeTutorialId('good_s3_vote', nonce), 'bima');
    await tm.handleSelectMenuInteraction(wrongVote);
    expect(tm.getSession('g1', 'u1')?.step).toBe(3);

    // Correct vote (eka) -> Step 4 with image cleared
    const rightVote = makeSelect(encodeTutorialId('good_s3_vote', nonce), 'eka');
    await tm.handleSelectMenuInteraction(rightVote);
    expect(tm.getSession('g1', 'u1')?.step).toBe(4);
    const s4Payload = (rightVote.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s4Payload.attachments).toEqual([]);
    expect(s4Payload.files).toEqual([]);
    expect(s4Payload.embeds[0].data.title).toContain('Tutorial Tahanan Selesai');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('completes Track B (Devil) including Tick-0 Kill lock + escape + Pre-Return decision', async () => {
    const map = loadDefaultMap();
    const tm = new TutorialManager(map, async () => makeStubFixtures());

    await tm.handleButtonInteraction(makeButton(TUTORIAL_START_CUSTOM_ID));
    const nonce = tm.getSession('g1', 'u1')!.nonce;

    // Pick Track B -> Step 1
    const evilTrackBtn = makeButton(encodeTutorialId('track_evil', nonce));
    await tm.handleButtonInteraction(evilTrackBtn);
    expect(tm.getSession('g1', 'u1')?.track).toBe('evil');
    expect(tm.getSession('g1', 'u1')?.step).toBe(1);
    const s1 = (evilTrackBtn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s1.files[0].name).toBe('tut-evil-s1.webp');

    // Wrong stalk (Klinik) -> stays Step 1
    const wrongStalk = makeSelect(encodeTutorialId('evil_s1_stalk', nonce), 'stalk_alya');
    await tm.handleSelectMenuInteraction(wrongStalk);
    expect(tm.getSession('g1', 'u1')?.step).toBe(1);

    // Correct stalk (Citra) -> Step 2 (Solo Lalu + Tick-0 Kill)
    const rightStalk = makeSelect(encodeTutorialId('evil_s1_stalk', nonce), 'stalk_citra');
    await tm.handleSelectMenuInteraction(rightStalk);
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);
    const s2 = (rightStalk.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s2.attachments).toEqual([]);
    expect(s2.files[0].name).toBe('tut-evil-s2.webp');

    // Picking escape before locking Tick-0 kill -> stays Step 2 with coaching
    const prematureEscape = makeSelect(encodeTutorialId('evil_s2_escape', nonce), 'b1f_cell_block');
    await tm.handleSelectMenuInteraction(prematureEscape);
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);
    expect(tm.getSession('g1', 'u1')?.devilKillLocked).toBe(false);

    // Click direct Tick-0 kill button
    const killBtn = makeButton(encodeTutorialId('evil_s2_kill', nonce));
    await tm.handleButtonInteraction(killBtn);
    expect(tm.getSession('g1', 'u1')?.devilKillLocked).toBe(true);
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);

    // Wrong escape (STAY at TKP) -> stays Step 2
    const stayEscape = makeSelect(encodeTutorialId('evil_s2_escape', nonce), 'STAY');
    await tm.handleSelectMenuInteraction(stayEscape);
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);

    // Safe alibi escape -> Step 3
    const safeEscape = makeSelect(encodeTutorialId('evil_s2_escape', nonce), 'b1f_cell_block');
    await tm.handleSelectMenuInteraction(safeEscape);
    expect(tm.getSession('g1', 'u1')?.step).toBe(3);
    const s3 = (safeEscape.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s3.files).toEqual([]);
    expect(s3.attachments).toEqual([]);

    // Wrong Step 3 choices -> stay Step 3
    await tm.handleButtonInteraction(makeButton(encodeTutorialId('evil_s3_crowd', nonce)));
    expect(tm.getSession('g1', 'u1')?.step).toBe(3);
    await tm.handleButtonInteraction(makeButton(encodeTutorialId('evil_s3_clinic', nonce)));
    expect(tm.getSession('g1', 'u1')?.step).toBe(3);

    // Correct Step 3 choice (Pre-Return solo kill) -> Step 4
    const preReturnBtn = makeButton(encodeTutorialId('evil_s3_prereturn', nonce));
    await tm.handleButtonInteraction(preReturnBtn);
    expect(tm.getSession('g1', 'u1')?.step).toBe(4);
    const s4 = (preReturnBtn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(s4.embeds[0].data.title).toContain('Tutorial Devil Selesai');
  });

  it('resets to Step 0 on reopen and rejects interactions from stale nonces', async () => {
    const map = loadDefaultMap();
    const tm = new TutorialManager(map, async () => makeStubFixtures());

    await tm.handleButtonInteraction(makeButton(TUTORIAL_START_CUSTOM_ID));
    const oldNonce = tm.getSession('g1', 'u1')!.nonce;

    // Advance to Track A Step 2
    await tm.handleButtonInteraction(makeButton(encodeTutorialId('track_good', oldNonce)));
    await tm.handleSelectMenuInteraction(
      makeSelect(encodeTutorialId('good_s1_dest', oldNonce), 'f2_library')
    );
    expect(tm.getSession('g1', 'u1')?.step).toBe(2);

    // Reopen tutorial (simulating user dismissed old ephemeral and reopened)
    await tm.handleButtonInteraction(makeButton(TUTORIAL_START_CUSTOM_ID));
    const newSession = tm.getSession('g1', 'u1')!;
    expect(newSession.step).toBe(0);
    expect(newSession.track).toBeNull();
    expect(newSession.nonce).not.toBe(oldNonce);

    // Clicking a button or select menu from the old ephemeral is rejected without mutating new session
    const staleBtn = makeButton(encodeTutorialId('track_evil', oldNonce));
    await tm.handleButtonInteraction(staleBtn);
    expect(staleBtn.update).toHaveBeenCalledWith(
      expect.objectContaining({
        embeds: [],
        components: [],
        files: [],
        attachments: []
      })
    );
    expect(tm.getSession('g1', 'u1')?.step).toBe(0);
    expect(tm.getSession('g1', 'u1')?.track).toBeNull();

    const staleSelect = makeSelect(encodeTutorialId('good_s2_clue', oldNonce), 'explicit_alya');
    await tm.handleSelectMenuInteraction(staleSelect);
    expect(staleSelect.update).toHaveBeenCalledWith(
      expect.objectContaining({ components: [], attachments: [] })
    );
    expect(tm.getSession('g1', 'u1')?.step).toBe(0);
  });

  it('memoizes concurrent ensureFixtures calls and renders all 5 real WebP fixtures sequentially under budget', async () => {
    const map = loadDefaultMap();

    // Verify single-flight memoization on concurrent calls
    let loaderCalls = 0;
    const tm = new TutorialManager(map, async () => {
      loaderCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return makeStubFixtures();
    });
    const [a, b] = await Promise.all([tm.ensureFixtures(), tm.ensureFixtures()]);
    expect(loaderCalls).toBe(1);
    expect(a).toBe(b);

    // Verify real sequential WebP canvas renders
    const fixtures = await renderTutorialFixturesSequentially(map);
    const buffers = [
      fixtures.goodStep0,
      fixtures.goodStep2,
      fixtures.goodStep3,
      fixtures.evilStep0,
      fixtures.evilStep2
    ];
    for (const buf of buffers) {
      expect(buf.byteLength).toBeGreaterThan(10_000);
      expect(buf.byteLength).toBeLessThanOrEqual(MAX_RECOMMENDED_BUFFER_BYTES);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP');
    }
  });
});
