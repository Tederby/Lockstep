import type { FloorId, MapDefinition, MapNode } from '../types/protocol';

export interface ClientMapIndex {
  map: MapDefinition;
  nodeMap: Map<string, MapNode>;
  adjacency: Map<string, string[]>;
  edgeWaypoints: Map<string, Array<[number, number]>>;
  selectableIds: string[];
}

export interface PolySegment {
  fromId: string;
  toId: string;
  fromFloor: FloorId;
  toFloor: FloorId;
  sameFloor: boolean;
  points: Array<[number, number]>;
  lengths: number[];
  totalLen: number;
}

export interface ActorPolylineTimeline {
  path: string[];
  segments: PolySegment[];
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

export function buildActorPolylineTimeline(
  index: ClientMapIndex,
  path: readonly string[]
): ActorPolylineTimeline {
  const segments: PolySegment[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const fromId = path[i]!;
    const toId = path[i + 1]!;
    const fromN = index.nodeMap.get(fromId);
    const toN = index.nodeMap.get(toId);
    if (!fromN || !toN) continue;
    const sameFloor = fromN.floor === toN.floor;
    let points: Array<[number, number]>;
    if (fromId === toId) {
      points = [[fromN.x, fromN.y], [fromN.x, fromN.y]];
    } else if (sameFloor) {
      const wps = index.edgeWaypoints.get(`${fromId}->${toId}`) ?? [];
      points = simplifyCorridorHairpins([[fromN.x, fromN.y], ...wps, [toN.x, toN.y]]);
      if (points.length < 2) {
        points = [
          [fromN.x, fromN.y],
          [toN.x, toN.y]
        ];
      }
    } else {
      points = [[fromN.x, fromN.y], [toN.x, toN.y]];
    }

    const lengths = [0];
    let totalLen = 0;
    for (let k = 1; k < points.length; k++) {
      const p0 = points[k - 1]!;
      const p1 = points[k]!;
      totalLen += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      lengths.push(totalLen);
    }
    segments.push({
      fromId,
      toId,
      fromFloor: fromN.floor,
      toFloor: toN.floor,
      sameFloor,
      points,
      lengths,
      totalLen
    });
  }
  return { path: [...path], segments };
}

export function sampleActorPoseAt(
  index: ClientMapIndex,
  timeline: ActorPolylineTimeline,
  u: number
): SampledActorPose {
  const fallbackNode = index.nodeMap.get(timeline.path[0] ?? index.map.hubNodeId)!;
  if (timeline.segments.length === 0 || u <= 0) {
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
  if (u >= timeline.segments.length) {
    const endN = index.nodeMap.get(timeline.path[timeline.path.length - 1] ?? fallbackNode.id) ?? fallbackNode;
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

  const segIdx = Math.floor(u);
  const rawFrac = u - segIdx;
  const frac = rawFrac < 0.5 ? 2 * rawFrac * rawFrac : 1 - Math.pow(-2 * rawFrac + 2, 2) / 2;
  const seg = timeline.segments[segIdx]!;

  if (seg.fromId === seg.toId) {
    const n = index.nodeMap.get(seg.fromId) ?? fallbackNode;
    return {
      x: n.x,
      y: n.y,
      dirX: 0,
      dirY: 0,
      floor: n.floor,
      nodeId: n.id,
      moving: false
    };
  }

  if (!seg.sameFloor) {
    const useTo = frac >= 0.5;
    const n = index.nodeMap.get(useTo ? seg.toId : seg.fromId) ?? fallbackNode;
    return {
      x: n.x,
      y: n.y,
      dirX: 0,
      dirY: 0,
      floor: n.floor,
      nodeId: n.id,
      nextNodeId: seg.toId,
      moving: true
    };
  }

  const targetDist = frac * seg.totalLen;
  let k = 1;
  while (k < seg.lengths.length - 1 && seg.lengths[k]! < targetDist) {
    k += 1;
  }
  const d0 = seg.lengths[k - 1] ?? 0;
  const d1 = seg.lengths[k] ?? d0;
  const localT = d1 > d0 ? (targetDist - d0) / (d1 - d0) : 0;
  const p0 = seg.points[k - 1]!;
  const p1 = seg.points[k]!;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const segDist = Math.hypot(dx, dy) || 1;

  return {
    x: p0[0] + dx * localT,
    y: p0[1] + dy * localT,
    dirX: dx / segDist,
    dirY: dy / segDist,
    floor: seg.fromFloor,
    nodeId: frac < 0.5 ? seg.fromId : seg.toId,
    nextNodeId: seg.toId,
    moving: true
  };
}
