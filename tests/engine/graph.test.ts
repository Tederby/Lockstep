import { describe, expect, it } from 'vitest';
import { loadDefaultMap, validateMapDefinition } from '../../src/config/mapLoader.js';
import { buildMultiWaypointPath, findShortestPath } from '../../src/engine/graph.js';
import type { MapDefinition } from '../../src/engine/types.js';

describe('Graph & Map Integrity', () => {
  it('loads and validates the default 9-node Prison Manor map', () => {
    const map = loadDefaultMap();
    expect(map.nodes).toHaveLength(9);
    expect(map.hubNodeId).toBe('courtroom_lift');
    expect(map.nodes.some((n) => n.id === 'main_corridor' && n.isChokepoint)).toBe(true);
    expect(() => validateMapDefinition(map)).not.toThrow();
  });

  it('rejects disconnected graphs and self-loops', () => {
    const disconnected: MapDefinition = {
      id: 'bad',
      name: 'Bad',
      width: 100,
      height: 100,
      hubNodeId: 'a',
      nodes: [
        { id: 'a', name: 'A', shortLabel: 'A', x: 10, y: 10, wing: 'W' },
        { id: 'b', name: 'B', shortLabel: 'B', x: 20, y: 20, wing: 'W' }
      ],
      edges: []
    };
    expect(() => validateMapDefinition(disconnected)).toThrow(/disconnected/i);

    const selfLoop: MapDefinition = {
      ...disconnected,
      edges: [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'a' }
      ]
    };
    expect(() => validateMapDefinition(selfLoop)).toThrow(/self-loop/i);
  });

  it('computes deterministic BFS shortest paths with lexicographical tie-breaking', () => {
    const map = loadDefaultMap();
    // cell_block -> atelier: shortest is 3 edges via main_corridor -> courtroom_lift -> atelier
    // or infirmary -> courtroom_lift -> atelier. 'infirmary' < 'main_corridor' lexicographically!
    const path = findShortestPath(map, 'cell_block', 'atelier');
    expect(path).toEqual(['cell_block', 'infirmary', 'courtroom_lift', 'atelier']);

    // Same-node path returns single node
    expect(findShortestPath(map, 'atelier', 'atelier')).toEqual(['atelier']);
  });

  it('builds multi-waypoint paths without duplicating junction nodes', () => {
    const map = loadDefaultMap();
    const path = buildMultiWaypointPath(map, ['cell_block', 'main_corridor', 'disciplinary_cell']);
    expect(path).toEqual(['cell_block', 'main_corridor', 'disciplinary_cell']);
  });
});
