import rawMap from './map.json' with { type: 'json' };
import type { MapDefinition } from '../engine/types.js';

export function validateMapDefinition(map: MapDefinition): void {
  if (map.width <= 0 || map.height <= 0) {
    throw new Error(`Invalid map dimensions: ${map.width}x${map.height}`);
  }
  if (map.nodes.length === 0) {
    throw new Error('Map must define at least one node');
  }

  const nodeIds = new Set<string>();
  for (const node of map.nodes) {
    if (nodeIds.has(node.id)) {
      throw new Error(`Duplicate map node id: ${node.id}`);
    }
    nodeIds.add(node.id);
  }

  if (!nodeIds.has(map.hubNodeId)) {
    throw new Error(`Hub node "${map.hubNodeId}" does not exist in map nodes`);
  }

  const adj = new Map<string, Set<string>>();
  for (const id of nodeIds) {
    adj.set(id, new Set<string>());
  }

  for (const edge of map.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      throw new Error(`Edge references unknown node: ${edge.from} -> ${edge.to}`);
    }
    if (edge.from === edge.to) {
      throw new Error(`Self-loop edge not allowed on node: ${edge.from}`);
    }
    adj.get(edge.from)!.add(edge.to);
    adj.get(edge.to)!.add(edge.from);
  }

  // Connectivity check via BFS from hubNodeId
  const visited = new Set<string>([map.hubNodeId]);
  const queue: string[] = [map.hubNodeId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const neighbor of adj.get(current) ?? []) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  if (visited.size !== nodeIds.size) {
    const unreachable = [...nodeIds].filter((id) => !visited.has(id));
    throw new Error(`Map graph is disconnected; unreachable nodes: ${unreachable.join(', ')}`);
  }
}

export function loadDefaultMap(): MapDefinition {
  const map = rawMap as MapDefinition;
  validateMapDefinition(map);
  return map;
}
