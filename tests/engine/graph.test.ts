import { describe, expect, it } from 'vitest';
import { getSelectableNodes, loadDefaultMap, validateMapDefinition } from '../../src/config/mapLoader.js';
import { ROOM_GIMMICKS } from '../../src/config/gimmicks.js';
import { buildMultiWaypointPath, findShortestPath } from '../../src/engine/graph.js';
import type { MapDefinition } from '../../src/engine/types.js';

describe('Authentic 3-Floor Manosaba Graph & Gimmick Integrity (v2)', () => {
  it('loads and validates hub = f1_courtroom, 24 selectable rooms (<= 24 so + STAY fits 25 Discord limit), and all gimmicks', () => {
    const map = loadDefaultMap();
    expect(map.hubNodeId).toBe('f1_courtroom');
    const selectable = getSelectableNodes(map);
    expect(selectable.length).toBe(24);
    expect(selectable.length + 1).toBeLessThanOrEqual(25);
    expect(Object.keys(ROOM_GIMMICKS)).toHaveLength(8);
    expect(() => validateMapDefinition(map)).not.toThrow();
  });

  it('rejects disconnected graphs, self-loops, and outdoor wallAdjacentRoomIds', () => {
    const disconnected: MapDefinition = {
      id: 'bad',
      name: 'Bad',
      width: 100,
      height: 100,
      hubNodeId: 'a',
      nodes: [
        { id: 'a', name: 'A', shortLabel: 'A', floor: '1F', x: 10, y: 10, wing: 'W' },
        { id: 'b', name: 'B', shortLabel: 'B', floor: '1F', x: 20, y: 20, wing: 'W' }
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

    const outdoorWall: MapDefinition = {
      ...disconnected,
      nodes: [
        {
          id: 'a',
          name: 'A',
          shortLabel: 'A',
          floor: '1F',
          x: 10,
          y: 10,
          wing: 'W',
          isOutdoor: true,
          wallAdjacentRoomIds: ['b']
        },
        { id: 'b', name: 'B', shortLabel: 'B', floor: '1F', x: 20, y: 20, wing: 'W', isOutdoor: false }
      ],
      edges: [{ from: 'a', to: 'b' }]
    };
    expect(() => validateMapDefinition(outdoorWall)).toThrow(/indoor-only/i);
  });

  it('computes deterministic cross-floor BFS shortest paths', () => {
    const map = loadDefaultMap();
    const path = findShortestPath(map, 'b1f_cell_block', 'f2_atelier');
    expect(path).toEqual([
      'b1f_cell_block',
      'b1f_landing',
      'f1_courtroom_passage',
      'f1_entrance_hall',
      'f2_hall',
      'f2_south_corridor',
      'f2_atelier'
    ]);
    expect(findShortestPath(map, 'f1_courtroom', 'f1_courtroom')).toEqual(['f1_courtroom']);
  });

  it('builds multi-waypoint paths without duplicating junction nodes', () => {
    const map = loadDefaultMap();
    expect(buildMultiWaypointPath(map, ['b1f_cell_block', 'b1f_landing', 'b1f_incinerator'])).toEqual([
      'b1f_cell_block',
      'b1f_landing',
      'b1f_incinerator'
    ]);
  });
});
