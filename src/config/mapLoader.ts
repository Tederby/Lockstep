import rawMap from './map.json' with { type: 'json' };
import { ROOM_GIMMICKS } from './gimmicks.js';
import type { MapDefinition, MapNode } from '../engine/types.js';

export function getSelectableNodes(map: MapDefinition): MapNode[] {
  return map.nodes.filter((n) => n.selectable !== false);
}

export function validateMapDefinition(map: MapDefinition): void {
  if (map.width <= 0 || map.height <= 0) {
    throw new Error(`Invalid map dimensions: ${map.width}x${map.height}`);
  }
  if (map.nodes.length === 0) {
    throw new Error('Map must define at least one node');
  }

  const nodeMap = new Map<string, MapNode>();
  for (const node of map.nodes) {
    if (nodeMap.has(node.id)) {
      throw new Error(`Duplicate map node id: ${node.id}`);
    }
    nodeMap.set(node.id, node);
  }

  if (!nodeMap.has(map.hubNodeId)) {
    throw new Error(`Hub node "${map.hubNodeId}" does not exist in map nodes`);
  }

  // Validate doorSightRoomIds & indoor-only wallAdjacentRoomIds references
  for (const node of map.nodes) {
    for (const targetId of node.doorSightRoomIds ?? []) {
      if (!nodeMap.has(targetId)) {
        throw new Error(`Node "${node.id}" doorSightRoomIds references unknown node: ${targetId}`);
      }
    }
    for (const targetId of node.wallAdjacentRoomIds ?? []) {
      const target = nodeMap.get(targetId);
      if (!target) {
        throw new Error(`Node "${node.id}" wallAdjacentRoomIds references unknown node: ${targetId}`);
      }
      if (node.isOutdoor || target.isOutdoor) {
        throw new Error(
          `Implicit wallAdjacentRoomIds is indoor-only, invalid pair: ${node.id} -> ${targetId}`
        );
      }
    }
  }

  const adj = new Map<string, Set<string>>();
  for (const id of nodeMap.keys()) {
    adj.set(id, new Set<string>());
  }

  for (const edge of map.edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) {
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

  if (visited.size !== nodeMap.size) {
    const unreachable = [...nodeMap.keys()].filter((id) => !visited.has(id));
    throw new Error(`Map graph is disconnected; unreachable nodes: ${unreachable.join(', ')}`);
  }
}

export function loadDefaultMap(): MapDefinition {
  const map = rawMap as MapDefinition;
  validateMapDefinition(map);
  const nodeIds = new Set(map.nodes.map((n) => n.id));
  for (const gimmick of Object.values(ROOM_GIMMICKS)) {
    if (!nodeIds.has(gimmick.roomId)) {
      throw new Error(`Room gimmick "${gimmick.id}" references unknown node: ${gimmick.roomId}`);
    }
  }
  return map;
}
