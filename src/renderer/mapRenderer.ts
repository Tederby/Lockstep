import type { Canvas, Image, SKRSContext2D } from '@napi-rs/canvas';
import type {
  DevilStepIntel,
  FloorId,
  GoodStepIntel,
  MapDefinition,
  MapEdge,
  MapNode,
  PersonalSighting,
  PlayerTickPath,
  PublicStepIntel,
  SightingSource
} from '../engine/types.js';
import { canonicalEdgeKey, getNodeMap } from '../engine/graph.js';
import {
  createDiegeticFolioCanvas,
  drawDiegeticText,
  FOLIO_WIDTH,
  LabelPlacer,
  projectToFolio,
  type BaseMapOptions
} from './baseMap.js';
import type { AvatarCache } from './avatarCache.js';

export interface RenderMapOptions extends BaseMapOptions {
  playerDisplayName?: string;
  themeTitle?: string;
  avatarCache?: AvatarCache;
  format?: 'webp' | 'png';
  corpseNamesByRoom?: Record<string, string>;
}

const INK = {
  crimson: '#8B1E24',
  driedBlood: '#9E2A2B',
  waxRed: '#B91C1C',
  charcoal: '#1C1917',
  sepia: '#5C4B3B',
  brass: '#946B35',
  verdigris: '#3F6A58',
  parchmentLight: '#E8DFD1'
} as const;

function buildEdgeLookup(map: MapDefinition): Map<string, MapEdge> {
  const lookup = new Map<string, MapEdge>();
  for (const edge of map.edges) {
    lookup.set(canonicalEdgeKey(edge.from, edge.to), edge);
  }
  return lookup;
}

function resolveEdgePolyline(
  map: MapDefinition,
  from: MapNode,
  to: MapNode,
  edgeLookup: Map<string, MapEdge>
): Array<{ x: number; y: number }> {
  const edge = edgeLookup.get(canonicalEdgeKey(from.id, to.id));
  const raw: Array<[number, number]> = [[from.x, from.y]];
  if (edge?.waypoints && edge.waypoints.length > 0) {
    const pts = edge.from === from.id ? edge.waypoints : [...edge.waypoints].reverse();
    for (const wp of pts) raw.push(wp);
  }
  raw.push([to.x, to.y]);
  return raw.map(([lx, ly]) => {
    const p = projectToFolio(map, from.floor, lx, ly);
    return { x: p.x, y: p.y };
  });
}

function jitterPoint(x: number, y: number, seed: number, amp = 1.2): { x: number; y: number } {
  return {
    x: x + Math.sin(seed * 12.9898) * amp,
    y: y + Math.cos(seed * 78.233) * amp
  };
}

function drawInkWashHalo(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  radius: number,
  rgb: [number, number, number],
  peakAlpha = 0.36
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const grad = ctx.createRadialGradient(x, y, radius * 0.15, x, y, radius);
  grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${peakAlpha})`);
  grad.addColorStop(0.65, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${peakAlpha * 0.45})`);
  grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSketchedPolyline(
  ctx: SKRSContext2D,
  points: Array<{ x: number; y: number }>,
  color: string,
  lineWidth: number,
  options: { dashed?: boolean; alpha?: number; offsetPx?: number; seedBase?: number } = {}
): void {
  if (points.length < 2) return;
  const { dashed = false, alpha = 0.84, offsetPx = 0, seedBase = 1 } = options;

  const shifted = points.map((p, idx) => {
    if (offsetPx === 0) return p;
    const prev = points[Math.max(0, idx - 1)]!;
    const next = points[Math.min(points.length - 1, idx + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p.x + (-dy / len) * offsetPx, y: p.y + (dx / len) * offsetPx };
  });

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  if (dashed) ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(shifted[0]!.x, shifted[0]!.y);
  for (let i = 1; i < shifted.length; i++) {
    const jp = jitterPoint(shifted[i]!.x, shifted[i]!.y, seedBase + i * 3.1, 0.9);
    ctx.lineTo(jp.x, jp.y);
  }
  ctx.stroke();

  if (!dashed) {
    ctx.globalAlpha = alpha * 0.35;
    ctx.lineWidth = Math.max(1.2, lineWidth * 0.55);
    ctx.beginPath();
    ctx.moveTo(shifted[0]!.x, shifted[0]!.y);
    for (let i = 1; i < shifted.length; i++) {
      const jp = jitterPoint(shifted[i]!.x, shifted[i]!.y, seedBase + i * 7.7, 1.8);
      ctx.lineTo(jp.x, jp.y);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  let bestIdx = 0;
  let bestLen = 0;
  for (let i = 0; i < shifted.length - 1; i++) {
    const segLen = Math.hypot(shifted[i + 1]!.x - shifted[i]!.x, shifted[i + 1]!.y - shifted[i]!.y);
    if (segLen > bestLen) {
      bestLen = segLen;
      bestIdx = i;
    }
  }
  if (bestLen >= 18) {
    const p1 = shifted[bestIdx]!;
    const p2 = shifted[bestIdx + 1]!;
    const ax = p1.x + (p2.x - p1.x) * 0.55;
    const ay = p1.y + (p2.y - p1.y) * 0.55;
    const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const head = Math.min(13, Math.max(8.5, lineWidth * 3.1));

    ctx.globalAlpha = Math.min(0.95, alpha + 0.08);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(ax + Math.cos(ang) * (head * 0.5), ay + Math.sin(ang) * (head * 0.5));
    ctx.lineTo(ax - head * Math.cos(ang - 0.42), ay - head * Math.sin(ang - 0.42));
    ctx.lineTo(ax - head * 0.65 * Math.cos(ang), ay - head * 0.65 * Math.sin(ang));
    ctx.lineTo(ax - head * Math.cos(ang + 0.42), ay - head * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

const STAIR_ANCHORS: Record<string, [number, number]> = {
  'b1f_landing->1F': [666, 218],
  'f1_courtroom_passage->B1F': [672, 224],
  'f1_entrance_hall->2F': [600, 274],
  'f1_lounge->2F': [600, 274],
  'f2_hall->1F': [596, 274]
};

function drawStairTransitionStamp(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  targetFloor: FloorId,
  scale: number,
  placer: LabelPlacer
): void {
  const r = Math.max(6, 9 * scale);
  placer.reserveCircle(x, y, r + 3);
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = INK.brass;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.88;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(x, y, r + 3, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const fontSize = Math.max(9, Math.round(11 * scale));
  drawDiegeticText(ctx, `ke ${targetFloor}`, x, y - r - 11, {
    font: `italic bold ${fontSize}px Georgia, "Times New Roman", serif`,
    color: '#6b471c',
    placer,
    fontSizeHint: fontSize
  });
}

function drawRouteStartEndMarkers(
  ctx: SKRSContext2D,
  map: MapDefinition,
  path: PlayerTickPath,
  nodeMap: Map<string, MapNode>,
  color: string,
  placer: LabelPlacer
): { startRoomId: string; endRoomId: string } {
  const startNode = nodeMap.get(path.startRoomId);
  const endNode = nodeMap.get(path.endRoomId);
  let endTick = path.positions.length - 1;
  for (let t = endTick; t >= 1; t--) {
    if (path.positions[t] !== path.positions[t - 1]) {
      endTick = t;
      break;
    }
  }
  const stationary = path.startRoomId === path.endRoomId && path.positions.every((p) => p === path.startRoomId);
  if (stationary) endTick = 0;

  if (startNode && stationary) {
    const pos = projectToFolio(map, startNode.floor, startNode.x, startNode.y);
    const r = startNode.floor === '1F' ? 9.5 : 7;
    placer.reserveCircle(pos.x, pos.y, r + 3);
    drawInkWashHalo(ctx, pos.x, pos.y, r * 2.4, [139, 30, 36], 0.28);
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = INK.parchmentLight;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK.parchmentLight;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const fSize = startNode.floor === '1F' ? 12 : 9.5;
    drawDiegeticText(ctx, 'DIAM', pos.x, pos.y - r - 10, {
      font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
      color: INK.charcoal,
      placer,
      fontSizeHint: fSize
    });
    return { startRoomId: path.startRoomId, endRoomId: path.endRoomId };
  }

  if (startNode) {
    const pos = projectToFolio(map, startNode.floor, startNode.x, startNode.y);
    const r = startNode.floor === '1F' ? 9 : 6.5;
    placer.reserveCircle(pos.x, pos.y, r + 3);
    ctx.save();
    ctx.fillStyle = INK.parchmentLight;
    ctx.strokeStyle = INK.charcoal;
    ctx.lineWidth = startNode.floor === '1F' ? 3 : 2.2;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r + 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    const fSize = startNode.floor === '1F' ? 12 : 9.5;
    drawDiegeticText(ctx, 'MULAI (t0)', pos.x, pos.y - r - 10, {
      font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
      color: INK.charcoal,
      placer,
      fontSizeHint: fSize
    });
  }

  if (endNode) {
    const pos = projectToFolio(map, endNode.floor, endNode.x, endNode.y);
    const r = endNode.floor === '1F' ? 10 : 7.5;
    placer.reserveCircle(pos.x, pos.y, r + 3);
    drawInkWashHalo(ctx, pos.x, pos.y, r * 2.8, [158, 42, 43], 0.36);
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = INK.charcoal;
    ctx.lineWidth = endNode.floor === '1F' ? 2 : 1.6;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK.parchmentLight;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const fSize = endNode.floor === '1F' ? 12 : 9.5;
    drawDiegeticText(ctx, `AKHIR (t${endTick})`, pos.x, pos.y + r + 11, {
      font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
      color,
      placer,
      fontSizeHint: fSize
    });
  }
  return { startRoomId: path.startRoomId, endRoomId: path.endRoomId };
}

function drawDiegeticRoute(
  ctx: SKRSContext2D,
  map: MapDefinition,
  path: PlayerTickPath,
  nodeMap: Map<string, MapNode>,
  edgeLookup: Map<string, MapEdge>,
  color: string,
  baseWidth: number,
  placer: LabelPlacer,
  dashed = false,
  highlightEndpoints = true
): void {
  const edgeUseCount = new Map<string, number>();
  for (let t = 1; t < path.positions.length; t++) {
    const fromId = path.positions[t - 1]!;
    const toId = path.positions[t]!;
    if (fromId === toId) continue;
    const from = nodeMap.get(fromId);
    const to = nodeMap.get(toId);
    if (!from || !to) continue;

    const key = canonicalEdgeKey(fromId, toId);
    const edge = edgeLookup.get(key);
    if (from.floor !== to.floor || edge?.isStairs) {
      const fromStairLocal = STAIR_ANCHORS[`${from.id}->${to.floor}`];
      const toStairLocal = STAIR_ANCHORS[`${to.id}->${from.floor}`];
      const pFromNode = projectToFolio(map, from.floor, from.x, from.y);
      const pFromStair = fromStairLocal
        ? projectToFolio(map, from.floor, fromStairLocal[0], fromStairLocal[1])
        : pFromNode;
      const pToNode = projectToFolio(map, to.floor, to.x, to.y);
      const pToStair = toStairLocal
        ? projectToFolio(map, to.floor, toStairLocal[0], toStairLocal[1])
        : pToNode;

      if (fromStairLocal) {
        drawSketchedPolyline(ctx, [pFromNode, pFromStair], color, baseWidth * (from.floor === '1F' ? 0.9 : 0.65), { dashed, seedBase: t * 19 });
      }
      if (toStairLocal) {
        drawSketchedPolyline(ctx, [pToStair, pToNode], color, baseWidth * (to.floor === '1F' ? 0.9 : 0.65), { dashed, seedBase: t * 23 });
      }
      drawStairTransitionStamp(ctx, pFromStair.x, pFromStair.y, to.floor, pFromStair.scale, placer);
      drawStairTransitionStamp(ctx, pToStair.x, pToStair.y, from.floor, pToStair.scale, placer);
      continue;
    }

    const count = edgeUseCount.get(key) ?? 0;
    edgeUseCount.set(key, count + 1);
    const scale = from.floor === '1F' ? 1 : 0.68;
    const offset = count === 0 ? 0 : count % 2 === 1 ? 5 * scale : -5 * scale;
    const pts = resolveEdgePolyline(map, from, to, edgeLookup);
    drawSketchedPolyline(ctx, pts, color, baseWidth * scale, { dashed, offsetPx: offset, seedBase: t * 13 + count });
  }

  if (highlightEndpoints) {
    drawRouteStartEndMarkers(ctx, map, path, nodeMap, color, placer);
  }
}

function drawExplicitPfpClue(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  displayName: string,
  tick: number,
  avatar: Image | undefined,
  radius: number,
  placer: LabelPlacer,
  ringColor: string = INK.crimson,
  prefix?: string
): void {
  placer.reserveCircle(x, y, radius + 2);
  ctx.save();
  ctx.shadowColor = 'rgba(28, 22, 18, 0.42)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = INK.parchmentLight;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius - 1.5, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) {
    ctx.drawImage(avatar, x - radius, y - radius, radius * 2, radius * 2);
    ctx.fillStyle = 'rgba(120, 96, 72, 0.20)';
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = '#d4c8ba';
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    const initial = (displayName.trim()[0] ?? '?').toUpperCase();
    ctx.fillStyle = '#332721';
    ctx.font = `bold ${Math.round(radius * 1.1)}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initial, x, y + 1);
  }
  ctx.restore();

  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const label = prefix ? `${prefix} ${displayName} · t${tick}` : `${displayName} · t${tick}`;
  const fSize = radius >= 15 ? 11 : 9;
  drawDiegeticText(ctx, label, x, y + radius + 10, {
    font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: INK.charcoal,
    placer,
    fontSizeHint: fSize
  });
}

function drawBlankSilhouetteCircle(ctx: SKRSContext2D, x: number, y: number, radius: number, borderColor: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(28, 22, 18, 0.35)';
  ctx.shadowBlur = 4;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#cfc4b7';
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius - 1.5, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = 'rgba(46, 38, 33, 0.78)';
  ctx.beginPath();
  ctx.arc(x, y - radius * 0.22, radius * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y + radius * 0.78, radius * 0.68, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/**
 * 3-tier implicit silhouette marker:
 * - `implicit_presence` (Lv1): `?` (someone is behind the wall / blackout, NO count/name)
 * - `implicit_count` (Lv2): `×N` (doorway glimpse, count only, NO name)
 */
function drawImplicitSilhouetteClue(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  sighting: PersonalSighting,
  radius: number,
  placer: LabelPlacer
): void {
  const isCount = sighting.clueTier === 'implicit_count';
  const count = isCount ? (sighting.count ?? 1) : 1;
  const visibleIcons = isCount ? Math.min(3, Math.max(1, count)) : 1;
  const step = Math.round(radius * 0.72);
  const startX = x - ((visibleIcons - 1) * step) / 2;

  for (let i = 0; i < visibleIcons; i++) {
    placer.reserveCircle(startX + i * step, y, radius + 2);
  }

  if (sighting.source === 'wall_audio') {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.sepia;
    ctx.globalAlpha = 0.52;
    ctx.lineWidth = 1.4;
    for (const rOff of [5, 10]) {
      ctx.beginPath();
      ctx.arc(x, y, radius + rOff, -0.55, 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, radius + rOff, Math.PI - 0.55, Math.PI + 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  const borderColor = isCount ? INK.brass : INK.sepia;
  for (let i = 0; i < visibleIcons; i++) {
    drawBlankSilhouetteCircle(ctx, startX + i * step, y, radius, borderColor);
  }

  const tag = isCount ? `×${count} · t${sighting.tick}` : `? · t${sighting.tick}`;
  const fSize = radius >= 14 ? 11 : 9;
  drawDiegeticText(ctx, tag, x, y + radius + 10, {
    font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: borderColor,
    placer,
    fontSizeHint: fSize
  });
}

function drawBlackoutInkHatch(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  scale: number,
  caption: string,
  placer: LabelPlacer
): void {
  const rx = 44 * scale;
  const ry = 22 * scale;
  drawInkWashHalo(ctx, x, y, 48 * scale, [72, 56, 40], 0.38);
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = 'rgba(68, 52, 36, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let dx = -rx; dx <= rx; dx += 10 * scale) {
    ctx.moveTo(x + dx - 8 * scale, y + ry * 0.7);
    ctx.lineTo(x + dx + 8 * scale, y - ry * 0.7);
  }
  ctx.stroke();
  ctx.restore();

  const fSize = scale >= 0.9 ? 11 : 9;
  drawDiegeticText(ctx, caption, x, y - ry - 6, {
    font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: '#6b471c',
    placer,
    fontSizeHint: fSize
  });
}

function drawFolioMarginHeader(ctx: SKRSContext2D, leftTitle: string, rightNote: string): void {
  drawDiegeticText(ctx, leftTitle, 40, 34, {
    font: 'bold 20px Georgia, "Times New Roman", serif',
    color: '#221a15',
    align: 'left'
  });
  drawDiegeticText(ctx, rightNote, FOLIO_WIDTH - 40, 35, {
    font: 'italic 13px Georgia, "Times New Roman", serif',
    color: '#4e3e32',
    align: 'right'
  });
  ctx.save();
  ctx.strokeStyle = 'rgba(66, 51, 40, 0.40)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(40, 48);
  ctx.lineTo(FOLIO_WIDTH - 40, 48);
  ctx.stroke();
  ctx.restore();
}

function drawHighRiskRadarRing(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  scale: number,
  placer: LabelPlacer
): void {
  const r = 24 * scale;
  drawInkWashHalo(ctx, x, y, r * 1.6, [148, 107, 53], 0.35);
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = INK.brass;
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const fSize = scale >= 0.9 ? 11 : 9;
  drawDiegeticText(ctx, '! Tugas Tinggi', x, y - r - 8, {
    font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: '#6b471c',
    placer,
    fontSizeHint: fSize
  });
}

function resolveSightingFolioCoords(
  map: MapDefinition,
  nodeMap: Map<string, MapNode>,
  edgeLookup: Map<string, MapEdge>,
  source: SightingSource,
  nodeId?: string,
  edge?: [string, string]
): { x: number; y: number; scale: number } | null {
  if (source === 'edge_swap' && edge) {
    const a = nodeMap.get(edge[0]);
    const b = nodeMap.get(edge[1]);
    if (!a || !b) return null;
    if (a.floor !== b.floor) return projectToFolio(map, a.floor, a.x, a.y);
    const pts = resolveEdgePolyline(map, a, b, edgeLookup);
    const mid = pts[Math.floor(pts.length / 2)]!;
    const pA = projectToFolio(map, a.floor, a.x, a.y);
    return { x: mid.x, y: mid.y, scale: pA.scale };
  }
  if (nodeId) {
    const n = nodeMap.get(nodeId);
    return n ? projectToFolio(map, n.floor, n.x, n.y) : null;
  }
  return null;
}

function drawSightingsOnFolio(
  ctx: SKRSContext2D,
  map: MapDefinition,
  nodeMap: Map<string, MapNode>,
  edgeLookup: Map<string, MapEdge>,
  sightings: readonly PersonalSighting[],
  placer: LabelPlacer,
  avatarCache?: AvatarCache
): void {
  const stackCounts = new Map<string, number>();
  const resolved: Array<{ sighting: PersonalSighting; px: number; py: number; radius: number }> = [];

  for (const sighting of sightings) {
    const coords = resolveSightingFolioCoords(map, nodeMap, edgeLookup, sighting.source, sighting.nodeId, sighting.edge);
    if (!coords) continue;
    const locKey = `${Math.round(coords.x / 22)}_${Math.round(coords.y / 22)}`;
    const idx = stackCounts.get(locKey) ?? 0;
    stackCounts.set(locKey, idx + 1);
    const is1F = coords.scale >= 0.9;
    const radius = is1F ? 15 : 12;
    const offsetX = idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * (radius * 4.4 * Math.ceil(idx / 2));
    const px = coords.x + offsetX;
    const py = coords.y - (is1F ? 16 : 12);
    placer.reserveCircle(px, py, radius + 3);
    resolved.push({ sighting, px, py, radius });
  }

  for (const { sighting, px, py, radius } of resolved) {
    if (sighting.clueTier === 'explicit' && sighting.otherPlayerId) {
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        sighting.otherDisplayName,
        sighting.tick,
        avatarCache?.get(sighting.otherPlayerId),
        radius,
        placer,
        INK.crimson
      );
    } else {
      drawImplicitSilhouetteClue(ctx, px, py, sighting, radius - 1, placer);
    }
  }
}

async function encodeCanvas(canvas: Canvas, format: 'webp' | 'png'): Promise<Buffer> {
  return format === 'png' ? canvas.encode('png') : canvas.encode('webp', 86);
}

/**
 * Layer 1: Public Reference / Overview Folio
 * Shows discovered TKPs (crimson wax-cross ×), active Blackouts, and Ruang Sidang hub wax seal.
 */
export async function renderPublicMap(
  map: MapDefinition,
  intel: PublicStepIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);

  const stepLabel = intel.isForcedReturn
    ? `Siklus ${intel.cycle} · Kembali ke R. Sidang`
    : intel.step === 0
      ? `Siklus ${intel.cycle} · Posisi Awal`
      : `Siklus ${intel.cycle} · Langkah ${intel.step}`;

  drawFolioMarginHeader(
    ctx,
    `${options.themeTitle ?? 'LOCKSTEP'} — Denah Publik`,
    `${stepLabel} · Tugas Aktif: ${intel.activeTaskCount}`
  );

  // Subtle wax-seal ring on Ruang Sidang hub
  const hub = nodeMap.get(map.hubNodeId);
  if (hub) {
    const pos = projectToFolio(map, hub.floor, hub.x, hub.y);
    drawInkWashHalo(ctx, pos.x, pos.y, 34 * pos.scale, [148, 107, 53], 0.30);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.brass;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 16 * pos.scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'sektor gelap', placer);
  }

  const corpseNames = options.corpseNamesByRoom ?? {};
  for (const roomId of intel.discoveredTkpRoomIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const s = pos.scale;
    drawInkWashHalo(ctx, pos.x, pos.y, 44 * s, [158, 42, 43], 0.42);
    placer.reserveCircle(pos.x, pos.y, 16 * s);

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.waxRed;
    ctx.lineWidth = Math.max(3, 4.5 * s);
    ctx.lineCap = 'round';
    const arm = 14 * s;
    ctx.beginPath();
    ctx.moveTo(pos.x - arm, pos.y - arm);
    ctx.lineTo(pos.x + arm, pos.y + arm);
    ctx.moveTo(pos.x + arm, pos.y - arm);
    ctx.lineTo(pos.x - arm, pos.y + arm);
    ctx.stroke();
    ctx.restore();

    const label = corpseNames[roomId] ? `× TKP: ${corpseNames[roomId]}` : '× TKP';
    const fSize = s >= 0.9 ? 12 : 10;
    drawDiegeticText(ctx, label, pos.x, pos.y + 24 * s, {
      font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
      color: INK.crimson,
      placer,
      fontSizeHint: fSize
    });
  }

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Layer 2: Good Player Personal Step Folio (3-tier sightings!)
 */
export async function renderGoodPersonalMap(
  map: MapDefinition,
  intel: GoodStepIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);
  const edgeLookup = buildEdgeLookup(map);

  const playerLabel = options.playerDisplayName ?? intel.playerId;
  const exp = intel.sightings.filter((s) => s.clueTier === 'explicit').length;
  const cnt = intel.sightings.filter((s) => s.clueTier === 'implicit_count').length;
  const prs = intel.sightings.filter((s) => s.clueTier === 'implicit_presence').length;

  drawFolioMarginHeader(
    ctx,
    `Jejak: ${playerLabel} (S${intel.cycle}·L${intel.step})`,
    `Eksplisit: ${exp} · Pintu: ${cnt} · Dinding: ${prs}`
  );

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'gelap', placer);
  }

  // Subtle brass hint on own uncompleted task room
  if (intel.currentTask && !intel.currentTask.completed) {
    const taskNode = nodeMap.get(intel.currentTask.roomId);
    if (taskNode) {
      const p = projectToFolio(map, taskNode.floor, taskNode.x, taskNode.y);
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.strokeStyle = intel.currentTask.risk === 'high' ? INK.crimson : INK.verdigris;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 22 * p.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      const fSize = taskNode.floor === '1F' ? 11 : 9;
      drawDiegeticText(
        ctx,
        intel.currentTask.risk === 'high' ? 'Tugas Tinggi' : 'Tugasmu',
        p.x,
        p.y + (taskNode.floor === '1F' ? 28 : 20),
        {
          font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
          color: intel.currentTask.risk === 'high' ? INK.crimson : INK.verdigris,
          placer,
          fontSizeHint: fSize
        }
      );
    }
  }

  drawDiegeticRoute(ctx, map, intel.path, nodeMap, edgeLookup, INK.crimson, 3.6, placer, false);
  drawSightingsOnFolio(ctx, map, nodeMap, edgeLookup, intel.sightings, placer, options.avatarCache);

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Layer 3: Devil Tactical Folio ("Cheat Sheet")
 * Includes High-Risk Task Radar rings, Safe Alibi Zones, teammate paths, and 3-tier Witness Alerts.
 */
export async function renderEvilTacticalMap(
  map: MapDefinition,
  intel: DevilStepIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);
  const edgeLookup = buildEdgeLookup(map);

  const playerLabel = options.playerDisplayName ?? intel.playerId;
  const expW = intel.witnessAlerts.filter((w) => w.clueTier === 'explicit').length;
  const impW = intel.witnessAlerts.filter((w) => w.clueTier !== 'explicit').length;

  drawFolioMarginHeader(
    ctx,
    `Peta Taktis Devil: ${playerLabel} (S${intel.cycle}·L${intel.step})`,
    `Saksi Eksplisit: ${expW} · Implisit: ${impW} · Radar Tinggi: ${intel.highRiskTaskRoomIds.length} ruang`
  );

  // Safe Alibi Zones (verdigris wash)
  for (const roomId of intel.safeAlibiZones.emptyNodeIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const s = pos.scale;
    drawInkWashHalo(ctx, pos.x, pos.y, 40 * s, [63, 106, 88], 0.30);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.verdigris;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 24 * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Devil Radar: High-Risk Task rooms
  for (const roomId of intel.highRiskTaskRoomIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawHighRiskRadarRing(ctx, pos.x, pos.y, pos.scale, placer);
  }

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'gelap', placer);
  }

  // Teammate routes (muted sepia dashed)
  for (const mate of intel.teammates) {
    drawDiegeticRoute(ctx, map, mate.path, nodeMap, edgeLookup, INK.sepia, 2.4, placer, true, false);
    const mateRoom = nodeMap.get(mate.endRoomId);
    if (mateRoom) {
      const p = projectToFolio(map, mateRoom.floor, mateRoom.x, mateRoom.y);
      const fSize = mateRoom.floor === '1F' ? 11 : 9;
      drawDiegeticText(ctx, `Rekan: ${mate.displayName}`, p.x, p.y + (mateRoom.floor === '1F' ? 22 : 15), {
        font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
        color: INK.sepia,
        placer,
        fontSizeHint: fSize
      });
    }
  }

  // Own real route
  drawDiegeticRoute(ctx, map, intel.path, nodeMap, edgeLookup, INK.crimson, 3.8, placer, false);

  // Witness alerts (2-pass pre-reservation)
  const stackCounts = new Map<string, number>();
  const resolved: Array<{
    witness: DevilStepIntel['witnessAlerts'][number];
    px: number;
    py: number;
    radius: number;
  }> = [];
  for (const witness of intel.witnessAlerts) {
    const coords = resolveSightingFolioCoords(map, nodeMap, edgeLookup, witness.source, witness.nodeId, witness.edge);
    if (!coords) continue;
    const key = `${Math.round(coords.x / 22)}_${Math.round(coords.y / 22)}`;
    const idx = stackCounts.get(key) ?? 0;
    stackCounts.set(key, idx + 1);
    const is1F = coords.scale >= 0.9;
    const radius = is1F ? 15 : 12;
    const px = coords.x + (idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * (radius * 4.4 * Math.ceil(idx / 2)));
    const py = coords.y - (is1F ? 16 : 12);
    placer.reserveCircle(px, py, radius + 3);
    resolved.push({ witness, px, py, radius });
  }

  for (const { witness, px, py, radius } of resolved) {
    if (witness.clueTier === 'explicit') {
      drawInkWashHalo(ctx, px, py, radius * 2.4, [185, 28, 28], 0.42);
      drawExplicitPfpClue(ctx, px, py, witness.witnessDisplayName, witness.tick, options.avatarCache?.get(witness.witnessPlayerId), radius, placer, INK.waxRed, 'Saksi:');
    } else if (witness.clueTier === 'implicit_count') {
      drawInkWashHalo(ctx, px, py, radius * 1.9, [148, 107, 53], 0.30);
      drawExplicitPfpClue(ctx, px, py, witness.witnessDisplayName, witness.tick, options.avatarCache?.get(witness.witnessPlayerId), radius - 1, placer, INK.brass, 'Pintu:');
    } else {
      drawInkWashHalo(ctx, px, py, radius * 1.6, [92, 75, 59], 0.24);
      drawExplicitPfpClue(ctx, px, py, witness.witnessDisplayName, witness.tick, options.avatarCache?.get(witness.witnessPlayerId), radius - 2, placer, INK.sepia, 'Dengar:');
    }
  }

  return encodeCanvas(canvas, options.format ?? 'webp');
}
