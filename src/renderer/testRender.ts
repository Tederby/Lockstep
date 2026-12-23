import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadDefaultMap } from '../config/mapLoader.js';
import { createSeededRng } from '../engine/rng.js';
import { simulateRoamingStep } from '../engine/simulation.js';
import type { PlayerState, StepIntent, TaskAssignment } from '../engine/types.js';
import { MAX_EVENT_CARD_BYTES, MAX_RECOMMENDED_BUFFER_BYTES, RoundRenderCache } from './cache.js';
import {
  renderBriefingCard,
  renderCorpseEventCard,
  renderPersonalEventCard,
  renderVoteVerdictCard
} from './eventCards.js';

function makePlayer(id: string, displayName: string, role: PlayerState['role'], room: string): PlayerState {
  return {
    id,
    displayName,
    alive: true,
    spectator: false,
    role,
    faction: role === 'devil' ? 'EVIL' : 'GOOD',
    currentRoom: room,
    deathCycle: null,
    deathStep: null,
    deathCause: null
  };
}

async function runVisualHarness(): Promise<void> {
  const map = loadDefaultMap();
  const players: Record<string, PlayerState> = {
    good1: makePlayer('good1', 'Alya', 'civilian', 'f1_lounge'),
    good2: makePlayer('good2', 'Bima', 'civilian', 'f1_courtyard'),
    good3: makePlayer('good3', 'Nadia', 'civilian', 'f1_courtyard'),
    victim: makePlayer('victim', 'Citra', 'civilian', 'f2_library'),
    devil1: makePlayer('devil1', 'Eka', 'devil', 'f2_library'),
    devil2: makePlayer('devil2', 'Fajar', 'devil', 'ext_fire_room')
  };

  const tasks: Record<string, TaskAssignment> = {
    good1: {
      playerId: 'good1',
      roomId: 'f1_infirmary',
      risk: 'high',
      taskTitle: 'Audit Arsip Utama',
      taskDescription: 'Tugas risiko tinggi.',
      completed: false
    },
    good2: {
      playerId: 'good2',
      roomId: 'ext_sunroom',
      risk: 'high',
      taskTitle: 'Sinkron Sensor Inti',
      taskDescription: 'Tugas risiko tinggi.',
      completed: false
    }
  };

  const intents: Record<string, StepIntent> = {
    good1: { playerId: 'good1', destinationRoomId: 'f1_entrance_hall' },
    good2: { playerId: 'good2', destinationRoomId: 'STAY' },
    good3: { playerId: 'good3', destinationRoomId: 'STAY' },
    victim: { playerId: 'victim', destinationRoomId: 'STAY' },
    devil1: { playerId: 'devil1', destinationRoomId: 'b1f_cell_block', killTargetId: 'victim' },
    devil2: { playerId: 'devil2', destinationRoomId: 'ext_earth_room', stalkTargetId: 'good1' }
  };

  const sim = simulateRoamingStep({
    cycle: 2,
    step: 1,
    map,
    players,
    playerOrder: Object.keys(players),
    intents,
    cycleTasks: tasks,
    corpses: [],
    cycleKillUsed: false,
    devilStalkBlockedNextStep: false,
    incineratorUsedThisCycle: false,
    devilStepHistory: [],
    lastVoteByVoter: {},
    previousStepTraffic: {},
    previousStepSoloRooms: ['f1_courtyard'],
    activeBlackoutNodeIds: ['b1f_incinerator'],
    rng: createSeededRng(2026)
  });

  const cache = new RoundRenderCache();
  await cache.preRenderStep(map, sim, players, {
    themeTitle: 'LOCKSTEP — Manosaba Manor',
    format: 'webp'
  });

  const briefingBuf = await renderBriefingCard({
    cycle: 1,
    activeTaskCount: 3,
    highRiskCount: 2,
    themeTitle: 'LOCKSTEP — Manosaba Manor'
  });
  const corpseBuf = await renderCorpseEventCard({
    cycle: 2,
    discoveries: [
      {
        corpseId: 'c1',
        victimId: 'victim',
        victimName: 'Citra',
        roomId: 'f2_library',
        floor: '2F',
        finderId: 'good1',
        finderName: 'Alya',
        temperature: 'warm',
        cycle: 2,
        step: 2
      }
    ],
    missingNotices: [],
    roomNameLookup: (rid) => map.nodes.find((n) => n.id === rid)?.name ?? rid,
    themeTitle: 'LOCKSTEP — Manosaba Manor'
  });
  const verdictBuf = await renderVoteVerdictCard({
    cycle: 2,
    resolution: {
      executedPlayerId: 'devil1',
      executedDisplayName: 'Eka',
      skipped: false,
      reason: 'majority_execution',
      tally: { devil1: 4, SKIP: 1 }
    },
    themeTitle: 'LOCKSTEP — Manosaba Manor'
  });

  const personalCardBuf = await renderPersonalEventCard({
    kind: 'task_completed',
    eyebrow: 'LOCKSTEP — Manosaba Manor · Siklus 2 · Langkah 1 · Tugas Risiko Tinggi',
    title: 'Selesai: Audit Arsip Utama',
    bodyLines: [
      'Lokasi: Klinik (1F).',
      'Jejak Devil terdeteksi melintasi Perpustakaan (2F) pada langkah sebelumnya dan mode Buntuti Devil diblokir 1 langkah.'
    ],
    footer: 'Efek khusus aktif • Mode Buntuti Devil diblokir pada langkah berikutnya',
    accent: 'brass'
  });

  const outDir = resolve(process.cwd(), 'tmp-renders');
  mkdirSync(outDir, { recursive: true });

  const outputs: Array<{ filename: string; buf: Buffer | null; limit: number }> = [
    { filename: 'public.webp', buf: cache.getPublicMap(), limit: MAX_RECOMMENDED_BUFFER_BYTES },
    { filename: 'good_player.webp', buf: cache.getPlayerMap('good1'), limit: MAX_RECOMMENDED_BUFFER_BYTES },
    { filename: 'devil_cheatsheet.webp', buf: cache.getPlayerMap('devil1'), limit: MAX_RECOMMENDED_BUFFER_BYTES },
    { filename: 'spectator_godview.webp', buf: cache.getSpectatorMap(), limit: MAX_RECOMMENDED_BUFFER_BYTES },
    { filename: 'event_briefing.webp', buf: briefingBuf, limit: MAX_EVENT_CARD_BYTES },
    { filename: 'event_corpse.webp', buf: corpseBuf, limit: MAX_EVENT_CARD_BYTES },
    { filename: 'event_verdict.webp', buf: verdictBuf, limit: MAX_EVENT_CARD_BYTES },
    { filename: 'event_personal.webp', buf: personalCardBuf, limit: MAX_EVENT_CARD_BYTES }
  ];

  let exceeded = false;
  for (const out of outputs) {
    if (!out.buf) throw new Error(`Missing rendered buffer for ${out.filename}`);
    const targetPath = resolve(outDir, out.filename);
    writeFileSync(targetPath, out.buf);
    const kb = (out.buf.byteLength / 1024).toFixed(1);
    const status = out.buf.byteLength <= out.limit ? 'OK' : `OVER ${Math.round(out.limit / 1024)} KB`;
    if (out.buf.byteLength > out.limit) exceeded = true;
    console.log(`[render] ${out.filename} -> ${kb} KB (${status}) at ${targetPath}`);
  }
  if (exceeded) process.exitCode = 1;
}

runVisualHarness().catch((err) => {
  console.error(err);
  process.exit(1);
});
