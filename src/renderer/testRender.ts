import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadDefaultMap } from '../config/mapLoader.js';
import { createSeededRng } from '../engine/rng.js';
import { simulateNight } from '../engine/simulation.js';
import type { NightIntent, PlayerState, TaskAssignment } from '../engine/types.js';
import { MAX_RECOMMENDED_BUFFER_BYTES, RoundRenderCache } from './cache.js';

function makeMockPlayer(id: string, displayName: string, role: PlayerState['role'], room: string): PlayerState {
  return {
    id,
    displayName,
    alive: true,
    spectator: false,
    role,
    faction: role === 'killer' ? 'EVIL' : 'GOOD',
    currentRoom: room,
    lastProtectedTargetId: null,
    deathRound: null,
    deathCause: null
  };
}

async function runVisualHarness(): Promise<void> {
  const map = loadDefaultMap();

  const players: Record<string, PlayerState> = {
    good1: makeMockPlayer('good1', 'Alya', 'civilian', 'f1_lounge'),
    good2: makeMockPlayer('good2', 'Bima', 'analyst', 'f1_courtyard'),
    good3: makeMockPlayer('good3', 'Nadia', 'civilian', 'f1_courtyard'),
    victim: makeMockPlayer('victim', 'Citra', 'civilian', 'f2_library'),
    medic: makeMockPlayer('medic', 'Dito', 'medic', 'ext_warehouse'),
    evil1: makeMockPlayer('evil1', 'Eka', 'killer', 'b1f_cell_block'),
    evil2: makeMockPlayer('evil2', 'Fajar', 'killer', 'ext_fire_room')
  };

  const taskAssignments: Record<string, TaskAssignment> = {
    good1: {
      playerId: 'good1',
      roomId: 'f1_infirmary',
      taskTitle: 'Kalibrasi Sekring',
      taskDescription: 'Periksa panel daya.'
    },
    medic: {
      playerId: 'medic',
      roomId: 'ext_sunroom',
      taskTitle: 'Cek Ventilasi',
      taskDescription: 'Tutup katup udara.'
    }
  };

  // good1 (Alya): f1_lounge -> f1_nw_corridor (sees Bima & Nadia through Courtyard door! EXPLICIT)
  // -> f1_infirmary (Task!) -> f1_nw_corridor -> f1_lounge (hears 2 people behind wall in Courtyard! IMPLICIT x2!)
  // -> f1_entrance_hall (crosses paths with Killer Eka climbing to 2F -> EXPLICIT Witness!)
  const intents: Record<string, NightIntent> = {
    good1: { playerId: 'good1', standbyRoomId: 'f1_entrance_hall', performTask: true },
    good2: {
      playerId: 'good2',
      standbyRoomId: 'f1_courtyard',
      inspectMode: 'room',
      inspectTargetId: 'f1_lounge'
    },
    good3: { playerId: 'good3', standbyRoomId: 'f1_courtyard' },
    victim: { playerId: 'victim', standbyRoomId: 'f2_library' },
    medic: { playerId: 'medic', standbyRoomId: 'ext_sunroom', performTask: false, protectTargetId: 'good1' },
    evil1: { playerId: 'evil1', standbyRoomId: 'f2_atelier', killTargetId: 'victim' },
    evil2: { playerId: 'evil2', standbyRoomId: 'ext_earth_room' }
  };

  const simulation = simulateNight({
    round: 2,
    map,
    players,
    playerOrder: Object.keys(players),
    intents,
    taskAssignments,
    activeBlackoutNodeIds: ['b1f_incinerator'],
    night1NoKill: true,
    tasksCompletedBeforeNight: 2,
    taskGoalTotal: 8,
    rng: createSeededRng(2026)
  });

  const cache = new RoundRenderCache();
  await cache.preRenderRound(map, simulation, players, {
    themeTitle: 'LOCKSTEP — Manosaba Manor',
    format: 'webp'
  });

  const outDir = resolve(process.cwd(), 'tmp-renders');
  mkdirSync(outDir, { recursive: true });

  const outputs: Array<{ filename: string; buf: Buffer | null }> = [
    { filename: 'public.webp', buf: cache.getPublicMap() },
    { filename: 'good_player.webp', buf: cache.getPlayerMap('good1') },
    { filename: 'evil_cheatsheet.webp', buf: cache.getPlayerMap('evil1') }
  ];

  let exceeded = false;
  for (const out of outputs) {
    if (!out.buf) {
      throw new Error(`Missing rendered buffer for ${out.filename}`);
    }
    const targetPath = resolve(outDir, out.filename);
    writeFileSync(targetPath, out.buf);
    const kb = (out.buf.byteLength / 1024).toFixed(1);
    const status = out.buf.byteLength <= MAX_RECOMMENDED_BUFFER_BYTES ? 'OK' : 'OVER 450 KB';
    if (out.buf.byteLength > MAX_RECOMMENDED_BUFFER_BYTES) {
      exceeded = true;
    }
    console.log(`[render] ${out.filename} -> ${kb} KB (${status}) at ${targetPath}`);
  }

  if (exceeded) {
    process.exitCode = 1;
  }
}

runVisualHarness().catch((err) => {
  console.error(err);
  process.exit(1);
});
