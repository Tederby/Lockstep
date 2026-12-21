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
    good1: makeMockPlayer('good1', 'Alya', 'civilian', 'cell_block'),
    good2: makeMockPlayer('good2', 'Bima', 'analyst', 'courtroom_lift'),
    victim: makeMockPlayer('victim', 'Citra', 'civilian', 'dining_hall'),
    medic: makeMockPlayer('medic', 'Dito', 'medic', 'infirmary'),
    evil1: makeMockPlayer('evil1', 'Eka', 'killer', 'atelier'),
    evil2: makeMockPlayer('evil2', 'Fajar', 'killer', 'incinerator')
  };

  const taskAssignments: Record<string, TaskAssignment> = {
    good1: {
      playerId: 'good1',
      roomId: 'main_corridor',
      taskTitle: 'Kalibrasi Sekring',
      taskDescription: 'Periksa panel daya.'
    },
    medic: {
      playerId: 'medic',
      roomId: 'courtyard',
      taskTitle: 'Cek Ventilasi',
      taskDescription: 'Tutup katup udara.'
    }
  };

  // good1 does task in main_corridor -> ends at courtroom_lift (swaps edge with good2!)
  // good2 goes courtroom_lift -> main_corridor
  // victim goes dining_hall -> infirmary
  // evil1 intercepts victim at infirmary (passing courtroom_lift where good1/good2 cross!) -> retreats to dining_hall
  // medic abandons task at courtyard -> triggers Amber Flag anomaly on courtyard
  // disciplinary_cell & courtyard remain empty -> Green Safe Alibi Zones for Evil!
  const intents: Record<string, NightIntent> = {
    good1: { playerId: 'good1', standbyRoomId: 'courtroom_lift', performTask: true },
    good2: {
      playerId: 'good2',
      standbyRoomId: 'main_corridor',
      inspectMode: 'room',
      inspectTargetId: 'courtroom_lift'
    },
    victim: { playerId: 'victim', standbyRoomId: 'infirmary' },
    medic: { playerId: 'medic', standbyRoomId: 'cell_block', performTask: false, protectTargetId: 'good1' },
    evil1: { playerId: 'evil1', standbyRoomId: 'dining_hall', killTargetId: 'victim' },
    evil2: { playerId: 'evil2', standbyRoomId: 'incinerator' }
  };

  const simulation = simulateNight({
    round: 2,
    map,
    players,
    playerOrder: Object.keys(players),
    intents,
    taskAssignments,
    activeBlackoutNodeIds: ['cell_block'],
    night1NoKill: true,
    tasksCompletedBeforeNight: 2,
    taskGoalTotal: 8,
    rng: createSeededRng(2026)
  });

  const cache = new RoundRenderCache();
  await cache.preRenderRound(map, simulation, players, {
    themeTitle: 'LOCKSTEP — Prison Manor'
  });

  const outDir = resolve(process.cwd(), 'tmp-renders');
  mkdirSync(outDir, { recursive: true });

  const outputs: Array<{ filename: string; buf: Buffer | null }> = [
    { filename: 'public.png', buf: cache.getPublicMap() },
    { filename: 'good_player.png', buf: cache.getPlayerMap('good1') },
    { filename: 'evil_cheatsheet.png', buf: cache.getPlayerMap('evil1') }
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
