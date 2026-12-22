import type {
  AbandonedTaskAnomaly,
  DevilHistoryEntry,
  FloorId,
  GameConfig,
  MapDefinition,
  PlayerState,
  PlayerTickPath,
  TaskAssignment,
  TaskCompletionOutcome
} from './types.js';
import type { SeededRng } from './rng.js';
import { getNodeMap } from './graph.js';

export interface TaskTemplate {
  title: string;
  description: string;
}

const DEFAULT_NORMAL_TEMPLATES: TaskTemplate[] = [
  { title: 'Kalibrasi Sekring', description: 'Periksa panel daya agar koridor tetap terang.' },
  { title: 'Cek Kunci Gerbang', description: 'Pastikan tuas kunci darurat aman.' },
  { title: 'Cek Ventilasi', description: 'Tutup katup udara yang berbunyi.' }
];

const DEFAULT_HIGH_RISK_TEMPLATES: TaskTemplate[] = [
  { title: 'Audit Arsip Utama', description: 'Tugas risiko tinggi: Devil mengetahui ruangan ini.' },
  { title: 'Sinkron Sensor Inti', description: 'Tugas risiko tinggi: berhadiah bukti jalur Devil.' },
  { title: 'Pindai Segel Manor', description: 'Tugas risiko tinggi: menghambat perburuan Devil.' }
];

/**
 * Assigns Cycle Enabler Tasks to ~50% of alive Good players.
 * At least `highRiskTaskCount` (capped by assigned count) are marked `risk: 'high'`
 * so Devil always has multiple potential high-value ambush sites on Radar.
 */
export function assignCycleTasks(
  players: readonly PlayerState[],
  map: MapDefinition,
  config: Pick<GameConfig, 'selectiveTaskRatio' | 'highRiskTaskCount'>,
  rng: SeededRng,
  normalTemplates: readonly TaskTemplate[] = DEFAULT_NORMAL_TEMPLATES,
  highRiskTemplates: readonly TaskTemplate[] = DEFAULT_HIGH_RISK_TEMPLATES
): Record<string, TaskAssignment> {
  const aliveGood = players.filter((p) => p.alive && !p.spectator && p.faction === 'GOOD');
  if (aliveGood.length === 0) return {};

  const clampedRatio = Math.max(0, Math.min(1, config.selectiveTaskRatio));
  const rawCount = Math.round(aliveGood.length * clampedRatio);
  const assignCount = clampedRatio > 0 ? Math.max(1, Math.min(aliveGood.length, rawCount)) : 0;
  if (assignCount === 0) return {};

  const chosenPlayers = rng.shuffle(aliveGood).slice(0, assignCount);
  const highRiskCount = Math.min(Math.max(1, config.highRiskTaskCount), chosenPlayers.length);

  const selectableNonHub = map.nodes.filter(
    (n) => n.selectable !== false && n.id !== map.hubNodeId
  );
  const candidatePool = rng.shuffle(selectableNonHub.length > 0 ? selectableNonHub : map.nodes);

  const assignments: Record<string, TaskAssignment> = {};
  const usedRooms = new Set<string>();

  chosenPlayers.forEach((player, idx) => {
    const isHighRisk = idx < highRiskCount;
    const room =
      candidatePool.find((n) => !usedRooms.has(n.id) && n.id !== player.currentRoom) ??
      candidatePool.find((n) => n.id !== player.currentRoom) ??
      candidatePool[0]!;
    usedRooms.add(room.id);

    const pool = isHighRisk
      ? highRiskTemplates.length > 0
        ? highRiskTemplates
        : DEFAULT_HIGH_RISK_TEMPLATES
      : normalTemplates.length > 0
        ? normalTemplates
        : DEFAULT_NORMAL_TEMPLATES;
    const tpl = rng.pick(pool);

    assignments[player.id] = {
      playerId: player.id,
      roomId: room.id,
      risk: isHighRisk ? 'high' : 'normal',
      taskTitle: tpl.title,
      taskDescription: tpl.description,
      completed: false
    };
  });

  return assignments;
}

export interface ResolveStepTasksInput {
  cycle: number;
  step: number;
  map: MapDefinition;
  players: Record<string, PlayerState>;
  pathsByPlayer: Record<string, PlayerTickPath>;
  tasks: Record<string, TaskAssignment>;
  devilStepHistory: readonly DevilHistoryEntry[];
  killedPlayerIds: ReadonlySet<string>;
  rng: SeededRng;
}

export interface ResolveStepTasksResult {
  updatedTasks: Record<string, TaskAssignment>;
  completions: TaskCompletionOutcome[];
  blockDevilStalkNextStep: boolean;
}

/**
 * Automatically completes a player's task when they end a roaming step in their assigned task room.
 * - Normal Task -> non-explicit safe floor clue.
 * - High-Risk Task -> concrete non-explicit Devil trail point OR blocks Devil `stalk` next step.
 */
export function resolveStepTaskCompletions(input: ResolveStepTasksInput): ResolveStepTasksResult {
  const {
    cycle,
    step,
    map,
    players,
    pathsByPlayer,
    tasks,
    devilStepHistory,
    killedPlayerIds,
    rng
  } = input;

  const nodeMap = getNodeMap(map);
  const updatedTasks: Record<string, TaskAssignment> = {};
  for (const [pid, t] of Object.entries(tasks)) {
    updatedTasks[pid] = { ...t };
  }

  const completions: TaskCompletionOutcome[] = [];
  let blockDevilStalkNextStep = false;

  // Current step devil end floors for safe-floor clue calculation
  const devilFloorsNow = new Set<FloorId>();
  const devilCurrentRooms: string[] = [];
  for (const [pid, p] of Object.entries(players)) {
    if (!p.alive || p.spectator || p.faction !== 'EVIL') continue;
    const endRoom = pathsByPlayer[pid]?.endRoomId;
    if (endRoom) {
      const node = nodeMap.get(endRoom);
      if (node) devilFloorsNow.add(node.floor);
      devilCurrentRooms.push(endRoom);
    }
  }

  const allFloors: FloorId[] = ['B1F', '1F', '2F'];
  const cleanFloors = allFloors.filter((f) => !devilFloorsNow.has(f));

  for (const [playerId, task] of Object.entries(updatedTasks)) {
    if (task.completed) continue;
    const player = players[playerId];
    if (!player || !player.alive || player.spectator || player.faction !== 'GOOD') continue;
    if (killedPlayerIds.has(playerId)) continue;

    const path = pathsByPlayer[playerId];
    if (!path || path.endRoomId !== task.roomId) continue;

    let rewardClue: string;
    let blockedStalk = false;

    if (task.risk === 'high') {
      // Combine prior cycle history with current step trail for a juicy non-explicit clue
      const recentDevilTrail = devilStepHistory.filter((h) => h.cycle === cycle);
      if (recentDevilTrail.length > 0 && rng.next() < 0.65) {
        const picked = rng.pick(recentDevilTrail);
        const roomName = nodeMap.get(picked.roomId)?.name ?? picked.roomId;
        rewardClue = `Catatan sensor: Sosok **Devil** sempat berada di **${roomName}** pada Langkah ${picked.step}.`;
      } else {
        blockedStalk = true;
        blockDevilStalkNextStep = true;
        if (devilCurrentRooms.length > 0) {
          const sampleRoom = rng.pick(devilCurrentRooms);
          const floor = nodeMap.get(sampleRoom)?.floor ?? '1F';
          rewardClue = `Sinyal keamanan aktif! Mode **Buru Target** Devil diblokir untuk langkah berikutnya, dan getaran terdeteksi di **Lantai ${floor}**.`;
        } else {
          rewardClue = 'Sinyal keamanan aktif! Mode **Buru Target** Devil diblokir untuk langkah berikutnya.';
        }
      }
    } else {
      if (cleanFloors.length > 0) {
        const safeFloor = rng.pick(cleanFloors);
        rewardClue = `Sistem stabil: Tidak ada tanda Devil mengakhiri langkah di **Lantai ${safeFloor}** pada langkah ini.`;
      } else {
        const roomName = nodeMap.get(task.roomId)?.shortLabel ?? task.roomId;
        rewardClue = `Tugas di **${roomName}** selesai; arus daya sektor tetap aman.`;
      }
    }

    task.completed = true;
    task.completedStep = step;
    task.rewardClue = rewardClue;

    completions.push({
      playerId,
      roomId: task.roomId,
      risk: task.risk,
      taskTitle: task.taskTitle,
      rewardClue,
      blockedDevilStalk: blockedStalk
    });
  }

  return {
    updatedTasks,
    completions,
    blockDevilStalkNextStep
  };
}

/**
 * Evaluates uncompleted tasks at the end of a roaming cycle.
 * Triggers Sector Blackout on the task room AND produces an ambiguous framing anomaly
 * listing the task owner alongside 1-2 other alive players (enabler Devil can weaponize).
 */
export function evaluateAbandonedCycleTasks(input: {
  tasks: Record<string, TaskAssignment>;
  players: Record<string, PlayerState>;
  playerOrder: readonly string[];
  map: MapDefinition;
  rng: SeededRng;
}): { anomalies: AbandonedTaskAnomaly[]; nextBlackoutNodeIds: string[] } {
  const { tasks, players, playerOrder, map, rng } = input;
  const nodeMap = getNodeMap(map);
  const anomalies: AbandonedTaskAnomaly[] = [];
  const blackoutSet = new Set<string>();

  const aliveList = playerOrder
    .map((id) => players[id]!)
    .filter((p) => p && p.alive && !p.spectator);

  for (const task of Object.values(tasks)) {
    if (task.completed) continue;
    const owner = players[task.playerId];
    if (!owner || !owner.alive || owner.spectator) continue;

    blackoutSet.add(task.roomId);
    const others = aliveList.filter((p) => p.id !== owner.id);
    const decoyCount = Math.min(others.length, others.length >= 4 ? 2 : 1);
    const decoys = rng.shuffle(others).slice(0, decoyCount);
    const suspectNames = [owner.displayName, ...decoys.map((d) => d.displayName)].sort((a, b) =>
      a.localeCompare(b)
    );

    anomalies.push({
      roomId: task.roomId,
      roomName: nodeMap.get(task.roomId)?.name ?? task.roomId,
      suspectNames,
      blackoutApplied: true
    });
  }

  anomalies.sort((a, b) => a.roomId.localeCompare(b.roomId));
  return {
    anomalies,
    nextBlackoutNodeIds: [...blackoutSet].sort()
  };
}
