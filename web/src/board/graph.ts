import type { FloorId, MapDefinition, MapNode } from '../types/protocol';

/**
 * Exact cross-floor staircase coordinates matching `src/renderer/mapRenderer.ts`
 * so visual routes and animated actor tokens walk directly into/out of the stairs.
 */
export const STAIR_ANCHORS: Record<string, [number, number]> = {
  'b1f_landing->1F': [666, 218],
  'f1_courtroom_passage->B1F': [672, 224],
  'f1_entrance_hall->2F': [600, 274],
  'f1_lounge->2F': [600, 274],
  'f2_hall->1F': [596, 274]
};

export interface ClientMapIndex {
  map: MapDefinition;
  nodeMap: Map<string, MapNode>;
  adjacency: Map<string, string[]>;
  edgeWaypoints: Map<string, Array<[number, number]>>;
  selectableIds: string[];
}

export interface FloorRouteRun {
  floor: FloorId;
  points: Array<[number, number]>;
  lengths: number[];
  totalLen: number;
  startTick: number;
  endTick: number;
  stationary: boolean;
  exitFloor?: FloorId;
}

export interface ActorPolylineTimeline {
  path: string[];
  runs: FloorRouteRun[];
  /** Total tick span (`Math.max(0, path.length - 1)`). */
  tickCount: number;
}

export interface SampledActorPose {
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  floor: FloorId;
  nodeId: string;
  nextNodeId?: string;
  moving: boolean;
}

export function buildClientMapIndex(map: MapDefinition): ClientMapIndex {
  const nodeMap = new Map<string, MapNode>();
  const adjacency = new Map<string, string[]>();
  const edgeWaypoints = new Map<string, Array<[number, number]>>();

  for (const node of map.nodes) {
    nodeMap.set(node.id, node);
    adjacency.set(node.id, []);
  }

  for (const edge of map.edges) {
    adjacency.get(edge.from)?.push(edge.to);
    adjacency.get(edge.to)?.push(edge.from);
    const wps = edge.waypoints ?? [];
    edgeWaypoints.set(`${edge.from}->${edge.to}`, wps);
    edgeWaypoints.set(`${edge.to}->${edge.from}`, [...wps].reverse());
  }

  for (const list of adjacency.values()) {
    list.sort();
  }

  const selectableIds = map.nodes.filter((n) => n.selectable !== false).map((n) => n.id);
  return { map, nodeMap, adjacency, edgeWaypoints, selectableIds };
}

export function findClientShortestPath(
  index: ClientMapIndex,
  startId: string,
  endId: string
): string[] {
  if (startId === endId) return [startId];
  const visited = new Set<string>([startId]);
  const queue: string[][] = [[startId]];

  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1]!;
    for (const next of index.adjacency.get(last) ?? []) {
      if (visited.has(next)) continue;
      const nextPath = [...path, next];
      if (next === endId) return nextPath;
      visited.add(next);
      queue.push(nextPath);
    }
  }
  return [startId];
}

/**
 * Collapses redundant 180-degree collinear U-turn spikes and straight intermediate points,
 * matching `src/renderer/mapRenderer.ts` and `src/web/timelineProjector.ts`.
 */
export function simplifyCorridorHairpins(
  rawPoints: ReadonlyArray<[number, number]>
): Array<[number, number]> {
  const deduped: Array<[number, number]> = [];
  for (const pt of rawPoints) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 1.5) {
      deduped.push([pt[0], pt[1]]);
    }
  }
  if (deduped.length <= 2) return deduped;

  let pts = [...deduped];
  let changed = true;
  let guard = 0;
  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    const next: Array<[number, number]> = [pts[0]!];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = next[next.length - 1]!;
      const b = pts[i]!;
      const c = pts[i + 1]!;
      const v1x = b[0] - a[0];
      const v1y = b[1] - a[1];
      const v2x = c[0] - b[0];
      const v2y = c[1] - b[1];
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 < 1.5 || len2 < 1.5) {
        changed = true;
        continue;
      }
      const sinTheta = Math.abs(v1x * v2y - v1y * v2x) / (len1 * len2);
      const dot = v1x * v2x + v1y * v2y;
      if (sinTheta < 0.08 && (dot < 0 || sinTheta < 0.03)) {
        changed = true;
        continue;
      }
      next.push(b);
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
  }
  return pts;
}

function measurePolyline(points: ReadonlyArray<[number, number]>): {
  lengths: number[];
  totalLen: number;
} {
  const lengths = [0];
  let totalLen = 0;
  for (let k = 1; k < points.length; k++) {
    const p0 = points[k - 1]!;
    const p1 = points[k]!;
    totalLen += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    lengths.push(totalLen);
  }
  return { lengths, totalLen };
}

/**
 * Builds continuous whole-floor simplified route runs with Discord-parity `STAIR_ANCHORS`.
 * Both visual route polylines and animated actor movement sample from these exact runs
 * so moving tokens never deviate from the drawn route.
 */
export function buildFloorRouteRuns(
  index: ClientMapIndex,
  path: readonly string[]
): FloorRouteRun[] {
  const runs: FloorRouteRun[] = [];
  let runFloor: FloorId | null = null;
  let runPts: Array<[number, number]> = [];
  let runStartTick = 0;
  let runEndTick = 0;

  const flushRun = (exitFloor?: FloorId) => {
    if (runFloor && runPts.length >= 2) {
      let simplified = simplifyCorridorHairpins(runPts);
      if (simplified.length < 2) {
        simplified = [runPts[0]!, runPts[runPts.length - 1]!];
      }
      const { lengths, totalLen } = measurePolyline(simplified);
      runs.push({
        floor: runFloor,
        points: simplified,
        lengths,
        totalLen,
        startTick: runStartTick,
        endTick: runEndTick,
        stationary: totalLen < 1.5,
        ...(exitFloor ? { exitFloor } : {})
      });
    }
    runFloor = null;
    runPts = [];
  };

  for (let i = 0; i < path.length - 1; i++) {
    const fromId = path[i]!;
    const toId = path[i + 1]!;
    const fromN = index.nodeMap.get(fromId);
    const toN = index.nodeMap.get(toId);
    if (!fromN || !toN) continue;

    if (fromId === toId) {
      flushRun();
      runs.push({
        floor: fromN.floor,
        points: [
          [fromN.x, fromN.y],
          [fromN.x, fromN.y]
        ],
        lengths: [0, 0],
        totalLen: 0,
        startTick: i,
        endTick: i + 1,
        stationary: true
      });
      continue;
    }

    if (fromN.floor !== toN.floor) {
      const fromStair = STAIR_ANCHORS[`${fromN.id}->${toN.floor}`];
      const toStair = STAIR_ANCHORS[`${toN.id}->${fromN.floor}`];

      if (fromStair) {
        if (runFloor !== fromN.floor) {
          flushRun();
          runFloor = fromN.floor;
          runStartTick = i;
          runPts = [[fromN.x, fromN.y]];
        }
        runPts.push(fromStair);
        runEndTick = i + 0.5;
      } else if (runFloor === fromN.floor) {
        runEndTick = i + 0.5;
      } else {
        runs.push({
          floor: fromN.floor,
          points: [
            [fromN.x, fromN.y],
            [fromN.x, fromN.y]
          ],
          lengths: [0, 0],
          totalLen: 0,
          startTick: i,
          endTick: i + 0.5,
          stationary: false,
          exitFloor: toN.floor
        });
      }
      flushRun(toN.floor);

      runFloor = toN.floor;
      runStartTick = i + 0.5;
      runEndTick = i + 1;
      runPts = toStair
        ? [toStair, [toN.x, toN.y]]
        : [
            [toN.x, toN.y],
            [toN.x, toN.y]
          ];
      continue;
    }

    const wps = index.edgeWaypoints.get(`${fromId}->${toId}`) ?? [];
    if (runFloor !== fromN.floor) {
      flushRun();
      runFloor = fromN.floor;
      runStartTick = i;
      runPts = [[fromN.x, fromN.y], ...wps, [toN.x, toN.y]];
    } else {
      runPts.push(...wps, [toN.x, toN.y]);
    }
    runEndTick = i + 1;
  }

  flushRun();
  return runs;
}

export function buildActorPolylineTimeline(
  index: ClientMapIndex,
  path: readonly string[]
): ActorPolylineTimeline {
  return {
    path: [...path],
    runs: buildFloorRouteRuns(index, path),
    tickCount: Math.max(0, path.length - 1)
  };
}

export function sampleActorPoseAt(
  index: ClientMapIndex,
  timeline: ActorPolylineTimeline,
  u: number
): SampledActorPose {
  const fallbackNode = index.nodeMap.get(timeline.path[0] ?? index.map.hubNodeId)!;
  if (timeline.tickCount === 0 || timeline.runs.length === 0 || u <= 0) {
    return {
      x: fallbackNode.x,
      y: fallbackNode.y,
      dirX: 0,
      dirY: 0,
      floor: fallbackNode.floor,
      nodeId: fallbackNode.id,
      moving: false
    };
  }
  if (u >= timeline.tickCount) {
    const endN =
      index.nodeMap.get(timeline.path[timeline.path.length - 1] ?? fallbackNode.id) ?? fallbackNode;
    return {
      x: endN.x,
      y: endN.y,
      dirX: 0,
      dirY: 0,
      floor: endN.floor,
      nodeId: endN.id,
      moving: false
    };
  }

  const segIdx = Math.min(timeline.tickCount - 1, Math.max(0, Math.floor(u)));
  const segFrac = u - segIdx;
  const fromId = timeline.path[segIdx] ?? fallbackNode.id;
  const toId = timeline.path[segIdx + 1] ?? fromId;
  const logicalNodeId = segFrac < 0.5 ? fromId : toId;

  let run = timeline.runs[timeline.runs.length - 1]!;
  for (const candidate of timeline.runs) {
    if (u >= candidate.startTick && u <= candidate.endTick) {
      run = candidate;
      break;
    }
  }

  const span = run.endTick - run.startTick;
  const rawFrac = span > 0 ? Math.max(0, Math.min(1, (u - run.startTick) / span)) : 0;
  const frac =
    rawFrac < 0.5 ? 2 * rawFrac * rawFrac : 1 - Math.pow(-2 * rawFrac + 2, 2) / 2;

  if (run.stationary || run.totalLen < 1.5) {
    const p0 = run.points[0] ?? [fallbackNode.x, fallbackNode.y];
    return {
      x: p0[0],
      y: p0[1],
      dirX: 0,
      dirY: 0,
      floor: run.floor,
      nodeId: logicalNodeId,
      ...(fromId !== toId ? { nextNodeId: toId } : {}),
      moving: fromId !== toId
    };
  }

  const targetDist = frac * run.totalLen;
  let k = 1;
  while (k < run.lengths.length - 1 && run.lengths[k]! < targetDist) {
    k += 1;
  }
  const d0 = run.lengths[k - 1] ?? 0;
  const d1 = run.lengths[k] ?? d0;
  const localT = d1 > d0 ? (targetDist - d0) / (d1 - d0) : 0;
  const p0 = run.points[k - 1]!;
  const p1 = run.points[k]!;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const segDist = Math.hypot(dx, dy) || 1;

  return {
    x: p0[0] + dx * localT,
    y: p0[1] + dy * localT,
    dirX: dx / segDist,
    dirY: dy / segDist,
    floor: run.floor,
    nodeId: logicalNodeId,
    nextNodeId: toId,
    moving: true
  };
}
