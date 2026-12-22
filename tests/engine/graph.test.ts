import { describe, expect, it } from 'vitest';
import { getSelectableNodes, loadDefaultMap, validateMapDefinition } from '../../src/config/mapLoader.js';
import { buildMultiWaypointPath, findShortestPath } from '../../src/engine/graph.js';
import type { MapDefinition } from '../../src/engine/types.js';

describe('Authentic 3-Floor Manosaba Graph & Map Integrity', () => {
  it('loads and validates the 3-floor + exterior Manosaba map (24 selectable rooms <= Discord 25 limit)', () => {
    const map = loadDefaultMap();
    expect(map.hubNodeId).toBe('f1_entrance_hall');
    const selectable = getSelectableNodes(map);
    expect(selectable.length).toBe(24);
    expect(selectable.length).toBeLessThanOrEqual(25);
    expect(selectable.some((n) => n.id === 'ext_front_yard' && n.isOutdoor)).toBe(true);
    expect(selectable.some((n) => n.id === 'ext_warehouse' && n.isOutdoor)).toBe(true);
    expect(selectable.some((n) => n.id === 'ext_sunroom' && n.isOutdoor)).toBe(true);
    expect(selectable.some((n) => n.id === 'ext_fire_room' && n.isOutdoor)).toBe(true);
    expect(selectable.some((n) => n.id === 'ext_water_room' && n.isOutdoor)).toBe(true);
    expect(selectable.some((n) => n.id === 'ext_earth_room' && n.isOutdoor)).toBe(true);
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

  it('computes deterministic cross-floor BFS shortest paths through staircases and doorways', () => {
    const map = loadDefaultMap();
    // B1F Blok Sel -> 2F Atelier Noa: climbs B1F stairs -> 1F Lorong Sidang -> Lobi Utama -> 2F stairs -> Aula 2F -> Koridor Selatan 2F -> Atelier Noa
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

    expect(findShortestPath(map, 'f2_library', 'f2_library')).toEqual(['f2_library']);
  });

  it('builds multi-waypoint paths without duplicating junction nodes', () => {
    const map = loadDefaultMap();
    const path = buildMultiWaypointPath(map, ['b1f_cell_block', 'b1f_landing', 'b1f_incinerator']);
    expect(path).toEqual(['b1f_cell_block', 'b1f_landing', 'b1f_incinerator']);
  });
});
