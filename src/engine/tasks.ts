import type {
  MapDefinition,
  PlayerState,
  PlayerTickPath,
  TaskAssignment,
  TaskOutcome
} from './types.js';
import type { SeededRng } from './rng.js';
import { buildAdjacency, getNodeMap } from './graph.js';

export interface TaskTemplate {
  title: string;
  description: string;
}

const DEFAULT_TASK_TEMPLATES: TaskTemplate[] = [
  { title: 'Kalibrasi Sekring', description: 'Periksa panel daya di sektor ini.' },
  { title: 'Cek Kunci Gerbang', description: 'Pastikan tuas kunci darurat aman.' },
  { title: 'Audit Log Kamera', description: 'Sinkronkan ulang stempel waktu sensor.' },
  { title: 'Cek Ventilasi', description: 'Tutup katup udara yang berisik.' }
];

/**
 * Randomly assigns Selective Tasks to 40%-60% (configurable ratio) of alive Good players.
 * Players without tasks legitimately travel directly to their Standby Room.
 */
export function assignSelectiveTasks(
  players: readonly PlayerState[],
  map: MapDefinition,
  ratio: number,
  rng: SeededRng,
  templates: readonly TaskTemplate[] = DEFAULT_TASK_TEMPLATES
): Record<string, TaskAssignment> {
  const aliveGood = players.filter((p) => p.alive && !p.spectator && p.faction === 'GOOD');
  if (aliveGood.length === 0) {
    return {};
  }

  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const rawCount = Math.round(aliveGood.length * clampedRatio);
  const assignCount = clampedRatio > 0 ? Math.max(1, Math.min(aliveGood.length, rawCount)) : 0;

  const chosenPlayers = rng.shuffle(aliveGood).slice(0, assignCount);
  const assignments: Record<string, TaskAssignment> = {};
  const selectableNonHub = map.nodes.filter(
    (n) => n.selectable !== false && n.id !== map.hubNodeId
  );
  const candidatePool = selectableNonHub.length > 0 ? selectableNonHub : map.nodes;

  for (const player of chosenPlayers) {
    const distinctRooms = candidatePool.filter((n) => n.id !== player.currentRoom);
    const room = rng.pick(distinctRooms.length > 0 ? distinctRooms : candidatePool);
    const template = rng.pick(templates.length > 0 ? templates : DEFAULT_TASK_TEMPLATES);

    assignments[player.id] = {
      playerId: player.id,
      roomId: room.id,
      taskTitle: template.title,
      taskDescription: template.description
    };
  }

  return assignments;
}

export interface EvaluateTasksInput {
  assignments: Record<string, TaskAssignment>;
  pathsByPlayer: Record<string, PlayerTickPath>;
  performedByPlayer: Record<string, boolean>;
  map: MapDefinition;
  formatAdjacentFound?: (roomNames: string[]) => string;
  formatAdjacentQuiet?: string;
}

export interface EvaluateTasksResult {
  outcomes: TaskOutcome[];
  nextBlackoutNodeIds: string[];
  completedCount: number;
}

/**
 * Evaluates Selective Task outcomes after tick simulation.
 * Completed tasks yield a local adjacent-footsteps clue.
 * Abandoned tasks trigger an Amber Flag (next-night Sector Blackout) without naming the player.
 */
export function evaluateTasks(input: EvaluateTasksInput): EvaluateTasksResult {
  const {
    assignments,
    pathsByPlayer,
    performedByPlayer,
    map,
    formatAdjacentFound = (names) =>
      `Saat selesai tugas, terdengar langkah kaki samar di sekitar: ${names.join(', ')}.`,
    formatAdjacentQuiet = 'Saat selesai tugas, semua ruangan di sebelahmu terdengar sepi.'
  } = input;

  const adj = buildAdjacency(map);
  const nodeLookup = getNodeMap(map);
  const outcomes: TaskOutcome[] = [];
  const blackoutSet = new Set<string>();
  let completedCount = 0;

  for (const assignment of Object.values(assignments)) {
    const path = pathsByPlayer[assignment.playerId];
    const attempted = Boolean(performedByPlayer[assignment.playerId]);

    if (!attempted || !path) {
      outcomes.push({
        playerId: assignment.playerId,
        roomId: assignment.roomId,
        taskTitle: assignment.taskTitle,
        completed: false,
        reason: 'abandoned'
      });
      blackoutSet.add(assignment.roomId);
      continue;
    }

    const taskWaypoint = path.waypoints.find((w) => w.kind === 'task' && w.roomId === assignment.roomId);
    const diedBeforeOrAtTask =
      path.diedAtTick !== undefined &&
      (taskWaypoint === undefined || path.diedAtTick <= taskWaypoint.tick);

    if (diedBeforeOrAtTask || !taskWaypoint) {
      outcomes.push({
        playerId: assignment.playerId,
        roomId: assignment.roomId,
        taskTitle: assignment.taskTitle,
        completed: false,
        reason: 'interrupted_by_death'
      });
      continue;
    }

    // Compute local adjacent-footsteps clue around the tick the player finished the task.
    const neighbors = adj.get(assignment.roomId) ?? [];
    const activeNeighborIds = new Set<string>();
    const checkTicks = [Math.max(1, taskWaypoint.tick - 1), taskWaypoint.tick, taskWaypoint.tick + 1];

    for (const [otherId, otherPath] of Object.entries(pathsByPlayer)) {
      if (otherId === assignment.playerId) continue;
      for (const t of checkTicks) {
        if (t >= otherPath.positions.length) continue;
        if (otherPath.diedAtTick !== undefined && t > otherPath.diedAtTick) continue;
        const pos = otherPath.positions[t];
        if (pos && neighbors.includes(pos)) {
          activeNeighborIds.add(pos);
        }
      }
    }

    const activeNeighborNames = [...activeNeighborIds]
      .sort()
      .map((id) => nodeLookup.get(id)?.name ?? id);

    const localClue =
      activeNeighborNames.length > 0
        ? formatAdjacentFound(activeNeighborNames)
        : formatAdjacentQuiet;

    completedCount += 1;
    outcomes.push({
      playerId: assignment.playerId,
      roomId: assignment.roomId,
      taskTitle: assignment.taskTitle,
      completed: true,
      reason: 'completed',
      localClue
    });
  }

  return {
    outcomes,
    nextBlackoutNodeIds: [...blackoutSet].sort(),
    completedCount
  };
}
