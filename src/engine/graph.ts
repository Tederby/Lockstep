import type { MapDefinition, MapNode } from './types.js';

export type AdjacencyMap = Map<string, string[]>;

/**
 * Canonical sorted edge key for undirected comparisons.
 */
export function canonicalEdge(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

export function canonicalEdgeKey(a: string, b: string): string {
  const [u, v] = canonicalEdge(a, b);
  return `${u}::${v}`;
}

/**
 * Builds a deterministic sorted adjacency list from a MapDefinition.
 */
export function buildAdjacency(map: MapDefinition): AdjacencyMap {
  const adj: AdjacencyMap = new Map();
  for (const node of map.nodes) {
    adj.set(node.id, []);
  }
  for (const edge of map.edges) {
    const fromNeighbors = adj.get(edge.from);
    const toNeighbors = adj.get(edge.to);
    if (!fromNeighbors || !toNeighbors) {
      throw new Error(`Invalid edge ${edge.from} <-> ${edge.to}`);
    }
    if (!fromNeighbors.includes(edge.to)) {
      fromNeighbors.push(edge.to);
    }
    if (!toNeighbors.includes(edge.from)) {
      toNeighbors.push(edge.from);
    }
  }
  for (const neighbors of adj.values()) {
    neighbors.sort();
  }
  return adj;
}

export function getNodeMap(map: MapDefinition): Map<string, MapNode> {
  const lookup = new Map<string, MapNode>();
  for (const node of map.nodes) {
    lookup.set(node.id, node);
  }
  return lookup;
}

/**
 * Deterministic BFS shortest path between `startId` and `targetId`.
 * Returns node sequence including both `startId` and `targetId`.
 * Ties are broken lexicographically by node ID.
 */
export function findShortestPath(
  map: MapDefinition,
  startId: string,
  targetId: string,
  adjacency?: AdjacencyMap
): string[] {
  const adj = adjacency ?? buildAdjacency(map);
  if (!adj.has(startId)) {
    throw new Error(`Unknown start node: ${startId}`);
  }
  if (!adj.has(targetId)) {
    throw new Error(`Unknown target node: ${targetId}`);
  }
  if (startId === targetId) {
    return [startId];
  }

  const visited = new Set<string>([startId]);
  const parent = new Map<string, string>();
  const queue: string[] = [startId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adj.get(current) ?? [];
    for (const next of neighbors) {
      if (visited.has(next)) continue;
      visited.add(next);
      parent.set(next, current);
      if (next === targetId) {
        const path: string[] = [targetId];
        let cursor = targetId;
        while (cursor !== startId) {
          cursor = parent.get(cursor)!;
          path.push(cursor);
        }
        path.reverse();
        return path;
      }
      queue.push(next);
    }
  }

  throw new Error(`No path exists between ${startId} and ${targetId}`);
}

/**
 * Concatenates shortest paths across an ordered list of waypoints without
 * duplicating junction nodes.
 */
export function buildMultiWaypointPath(
  map: MapDefinition,
  waypoints: readonly string[],
  adjacency?: AdjacencyMap
): string[] {
  if (waypoints.length === 0) {
    throw new Error('Waypoints must contain at least one node');
  }
  const adj = adjacency ?? buildAdjacency(map);
  const fullPath: string[] = [waypoints[0]!];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const segment = findShortestPath(map, waypoints[i]!, waypoints[i + 1]!, adj);
    for (let j = 1; j < segment.length; j++) {
      fullPath.push(segment[j]!);
    }
  }
  return fullPath;
}
