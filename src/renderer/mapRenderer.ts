import type { Canvas, Image, SKRSContext2D } from '@napi-rs/canvas';
import type {
  DevilStepIntel,
  FloorId,
  GoodStepIntel,
  MapDefinition,
  MapEdge,
  MapNode,
  PersonalSighting,
  PlayerState,
  PlayerTickPath,
  PublicStepIntel,
  SightingSource,
  StepSimulationResult
} from '../engine/types.js';
import { canonicalEdgeKey, getNodeMap } from '../engine/graph.js';
import {
  createDiegeticFolioCanvas,
  drawDiegeticText,
  drawRoomLabels,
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
  charcoalWash: '#2A231D',
  sepia: '#5C4B3B',
  brass: '#B88B4A',
  brassDark: '#7D5828',
  verdigris: '#3F6A58',
  parchmentLight: '#E8DFD1'
} as const;

interface StairPairDef {
  floorA: FloorId;
  localA: [number, number];
  floorB: FloorId;
  localB: [number, number];
}

// Non-crossing cross-floor stair connectors:
// - 1F central-left stairs <-> 2F (Bottom-Left)
// - 1F eastern stairs <-> B1F (Bottom-Right)
const STAIR_PAIRS: Record<string, StairPairDef> = {
  '1F<->2F': { floorA: '1F', localA: [600, 274], floorB: '2F', localB: [596, 274] },
  '1F<->B1F': { floorA: '1F', localA: [672, 224], floorB: 'B1F', localB: [666, 218] }
};

function stairPairKey(a: FloorId, b: FloorId): string | null {
  if ((a === '1F' && b === '2F') || (a === '2F' && b === '1F')) return '1F<->2F';
  if ((a === '1F' && b === 'B1F') || (a === 'B1F' && b === '1F')) return '1F<->B1F';
  return null;
}

const STAIR_ANCHORS: Record<string, [number, number]> = {
  'b1f_landing->1F': [666, 218],
  'f1_courtroom_passage->B1F': [672, 224],
  'f1_entrance_hall->2F': [600, 274],
  'f1_lounge->2F': [600, 274],
  'f2_hall->1F': [596, 274]
};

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

/**
 * Draws a subtle curved dashed line directly connecting matching staircases across floor panels.
 * Non-crossing because 2F sits on Bottom-Left (below 1F central stairs) and B1F sits on Bottom-Right
 * (below 1F eastern stairs).
 */
function drawCrossFloorConnector(
  ctx: SKRSContext2D,
  map: MapDefinition,
  fromFloor: FloorId,
  fromLocal: [number, number],
  toFloor: FloorId,
  toLocal: [number, number],
  opts: { color: string; lineWidth: number; alpha: number; dash?: number[]; arrow?: boolean }
): void {
  const p1 = projectToFolio(map, fromFloor, fromLocal[0], fromLocal[1]);
  const p2 = projectToFolio(map, toFloor, toLocal[0], toLocal[1]);
  const isLeftPair = (fromFloor === '2F' || toFloor === '2F');
  const cx = (p1.x + p2.x) * 0.5 + (isLeftPair ? -34 : 34);
  const cy = 650; // Centered right inside the parchment gutter between 1F and bottom panels

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = opts.color;
  ctx.globalAlpha = opts.alpha;
  ctx.lineWidth = opts.lineWidth;
  ctx.lineCap = 'round';
  ctx.setLineDash(opts.dash ?? [6, 5]);
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.quadraticCurveTo(cx, cy, p2.x, p2.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Subtle open anchor rings at both stair endpoints
  for (const pt of [p1, p2]) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, Math.max(5.5, 8 * pt.scale), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Optional directional arrowhead at curve midpoint (t=0.5)
  if (opts.arrow) {
    const mx = 0.25 * p1.x + 0.5 * cx + 0.25 * p2.x;
    const my = 0.25 * p1.y + 0.5 * cy + 0.25 * p2.y;
    const tx = p2.x - p1.x;
    const ty = p2.y - p1.y;
    const ang = Math.atan2(ty, tx);
    const head = 9;
    ctx.fillStyle = opts.color;
    ctx.globalAlpha = Math.min(0.95, opts.alpha + 0.12);
    ctx.beginPath();
    ctx.moveTo(mx + Math.cos(ang) * (head * 0.55), my + Math.sin(ang) * (head * 0.55));
    ctx.lineTo(mx - head * Math.cos(ang - 0.45), my - head * Math.sin(ang - 0.45));
    ctx.lineTo(mx - head * Math.cos(ang + 0.45), my - head * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawBaseStairLinks(ctx: SKRSContext2D, map: MapDefinition): void {
  for (const pair of Object.values(STAIR_PAIRS)) {
    drawCrossFloorConnector(ctx, map, pair.floorA, pair.localA, pair.floorB, pair.localB, {
      color: INK.brassDark,
      lineWidth: 1.5,
      alpha: 0.42,
      dash: [5, 5],
      arrow: false
    });
  }
}

function traceRoomPath(
  ctx: SKRSContext2D,
  map: MapDefinition,
  node: MapNode
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const track = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  ctx.beginPath();
  if (node.roomPolygon && node.roomPolygon.length >= 3) {
    node.roomPolygon.forEach(([lx, ly], idx) => {
      const p = projectToFolio(map, node.floor, lx, ly);
      track(p.x, p.y);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
  } else if (node.roomBounds) {
    const [x1, y1, x2, y2] = node.roomBounds;
    const p1 = projectToFolio(map, node.floor, x1, y1);
    const p2 = projectToFolio(map, node.floor, x2, y2);
    track(p1.x, p1.y);
    track(p2.x, p2.y);
    ctx.rect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
  } else {
    const p = projectToFolio(map, node.floor, node.x, node.y);
    const hw = 28 * p.scale;
    const hh = 18 * p.scale;
    track(p.x - hw, p.y - hh);
    track(p.x + hw, p.y + hh);
    ctx.rect(p.x - hw, p.y - hh, hw * 2, hh * 2);
  }
  return { minX, minY, maxX, maxY };
}

function drawRoomWashOverlay(
  ctx: SKRSContext2D,
  map: MapDefinition,
  node: MapNode,
  opts: {
    fillColor: string;
    alpha: number;
    strokeColor?: string;
    strokeAlpha?: number;
    dashed?: boolean;
    hatch?: boolean;
  }
): void {
  const { fillColor, alpha, strokeColor, strokeAlpha = 0.55, dashed = false, hatch = false } = opts;

  ctx.save();
  const bbox = traceRoomPath(ctx, map, node);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = fillColor;
  ctx.globalAlpha = alpha;
  ctx.fill();

  if (hatch) {
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = INK.charcoalWash;
    ctx.globalAlpha = 0.36;
    ctx.lineWidth = 1.5;
    const h = bbox.maxY - bbox.minY;
    const step = node.floor === '1F' ? 11 : 8;
    ctx.beginPath();
    for (let x = bbox.minX - h; x <= bbox.maxX + h; x += step) {
      ctx.moveTo(x, bbox.maxY);
      ctx.lineTo(x + h, bbox.minY);
    }
    ctx.stroke();
    ctx.restore();
  }

  if (strokeColor) {
    traceRoomPath(ctx, map, node);
    ctx.strokeStyle = strokeColor;
    ctx.globalAlpha = strokeAlpha;
    ctx.lineWidth = node.floor === '1F' ? 2 : 1.4;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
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

function drawRouteEndpointPins(
  ctx: SKRSContext2D,
  map: MapDefinition,
  path: PlayerTickPath,
  nodeMap: Map<string, MapNode>,
  color: string,
  placer: LabelPlacer,
  small = false
): void {
  const startNode = nodeMap.get(path.startRoomId);
  const endNode = nodeMap.get(path.endRoomId);
  const stationary =
    path.startRoomId === path.endRoomId && path.positions.every((p) => p === path.startRoomId);

  if (startNode && stationary) {
    const pos = projectToFolio(map, startNode.floor, startNode.x, startNode.y);
    const r = small ? 5.5 : startNode.floor === '1F' ? 9.5 : 7;
    placer.reserveCircle(pos.x, pos.y, r + 2);
    if (!small) drawInkWashHalo(ctx, pos.x, pos.y, r * 2.4, [139, 30, 36], 0.28);
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = INK.parchmentLight;
    ctx.lineWidth = small ? 1.5 : 2;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK.parchmentLight;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Hollow ivory double ink ring = Start
  if (startNode) {
    const pos = projectToFolio(map, startNode.floor, startNode.x, startNode.y);
    const r = small ? 4.5 : startNode.floor === '1F' ? 9 : 6.5;
    placer.reserveCircle(pos.x, pos.y, r + 2);
    ctx.save();
    ctx.fillStyle = INK.parchmentLight;
    ctx.strokeStyle = small ? color : INK.charcoal;
    ctx.lineWidth = small ? 1.8 : startNode.floor === '1F' ? 3 : 2.2;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!small) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Solid wax-pin bullseye = End
  if (endNode) {
    const pos = projectToFolio(map, endNode.floor, endNode.x, endNode.y);
    const r = small ? 5 : endNode.floor === '1F' ? 10 : 7.5;
    placer.reserveCircle(pos.x, pos.y, r + 2);
    if (!small) drawInkWashHalo(ctx, pos.x, pos.y, r * 2.8, [158, 42, 43], 0.36);
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = small ? INK.parchmentLight : INK.charcoal;
    ctx.lineWidth = small ? 1.4 : endNode.floor === '1F' ? 2 : 1.6;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK.parchmentLight;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Layer 2: Draws BFS route polylines, subtle curved cross-floor dashed links, and pin icons.
 * Strictly zero text labels on routes (Legend explains symbols cleanly).
 */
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
  isSecondary = false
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
        drawSketchedPolyline(
          ctx,
          [pFromNode, pFromStair],
          color,
          baseWidth * (from.floor === '1F' ? 0.9 : 0.65),
          { dashed, seedBase: t * 19 }
        );
      }
      if (toStairLocal) {
        drawSketchedPolyline(
          ctx,
          [pToStair, pToNode],
          color,
          baseWidth * (to.floor === '1F' ? 0.9 : 0.65),
          { dashed, seedBase: t * 23 }
        );
      }
      if (fromStairLocal && toStairLocal && stairPairKey(from.floor, to.floor)) {
        drawCrossFloorConnector(ctx, map, from.floor, fromStairLocal, to.floor, toStairLocal, {
          color,
          lineWidth: isSecondary ? 1.8 : 2.3,
          alpha: isSecondary ? 0.68 : 0.85,
          dash: [7, 5],
          arrow: true
        });
      }
      continue;
    }

    const count = edgeUseCount.get(key) ?? 0;
    edgeUseCount.set(key, count + 1);
    const scale = from.floor === '1F' ? 1 : 0.68;
    const offset = count === 0 ? 0 : count % 2 === 1 ? 5 * scale : -5 * scale;
    const pts = resolveEdgePolyline(map, from, to, edgeLookup);
    drawSketchedPolyline(ctx, pts, color, baseWidth * scale, {
      dashed,
      offsetPx: offset,
      seedBase: t * 13 + count
    });
  }

  drawRouteEndpointPins(ctx, map, path, nodeMap, color, placer, isSecondary);
}

/**
 * Layer 4: Explicit Discord PFP + clean displayName ONLY (no ticks, no "Saksi:"/"Dengar:" prefixes).
 */
function drawExplicitPfpClue(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  displayName: string,
  avatar: Image | undefined,
  radius: number,
  placer: LabelPlacer,
  ringColor: string = INK.crimson,
  alreadyPlaced = false
): { x: number; y: number } {
  const placed = alreadyPlaced ? { x, y } : placer.placeCircleAvoidingBoxes(x, y, radius, 2);
  const px = placed.x;
  const py = placed.y;

  ctx.save();
  ctx.shadowColor = 'rgba(28, 22, 18, 0.42)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.beginPath();
  ctx.arc(px, py, radius, 0, Math.PI * 2);
  ctx.fillStyle = INK.parchmentLight;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, radius - 1.5, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) {
    ctx.drawImage(avatar, px - radius, py - radius, radius * 2, radius * 2);
    ctx.fillStyle = 'rgba(120, 96, 72, 0.20)';
    ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = '#d4c8ba';
    ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    const initial = (displayName.trim()[0] ?? '?').toUpperCase();
    ctx.fillStyle = '#332721';
    ctx.font = `bold ${Math.round(radius * 1.1)}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initial, px, py + 1);
  }
  ctx.restore();

  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(px, py, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const fSize = radius >= 14 ? 11.5 : 9.5;
  drawDiegeticText(ctx, displayName, px, py + radius + 10, {
    font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: INK.charcoal,
    placer,
    fontSizeHint: fSize
  });

  return placed;
}

function drawBlankSilhouetteCircle(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  radius: number,
  borderColor: string
): void {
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

function drawImplicitSilhouetteClue(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  sighting: PersonalSighting,
  radius: number,
  placer: LabelPlacer,
  alreadyPlaced = false
): void {
  const isCount = sighting.clueTier === 'implicit_count';
  const count = isCount ? (sighting.count ?? 1) : 1;
  const visibleIcons = isCount ? Math.min(3, Math.max(1, count)) : 1;
  const step = Math.round(radius * 0.72);
  const clusterHalfW = radius + ((visibleIcons - 1) * step) / 2;
  const placed = alreadyPlaced ? { x, y } : placer.placeCircleAvoidingBoxes(x, y, clusterHalfW, 2);
  const startX = placed.x - ((visibleIcons - 1) * step) / 2;
  const py = placed.y;

  if (sighting.source === 'wall_audio') {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.sepia;
    ctx.globalAlpha = 0.52;
    ctx.lineWidth = 1.4;
    for (const rOff of [5, 10]) {
      ctx.beginPath();
      ctx.arc(placed.x, py, radius + rOff, -0.55, 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(placed.x, py, radius + rOff, Math.PI - 0.55, Math.PI + 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  const borderColor = isCount ? INK.brassDark : INK.sepia;
  for (let i = 0; i < visibleIcons; i++) {
    drawBlankSilhouetteCircle(ctx, startX + i * step, py, radius, borderColor);
  }

  const tag = isCount ? `×${count}` : '?';
  const fSize = radius >= 14 ? 11.5 : 9.5;
  drawDiegeticText(ctx, tag, placed.x, py + radius + 10, {
    font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: borderColor,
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

type LegendItemKind =
  | 'start_ring'
  | 'end_pin'
  | 'route_crimson'
  | 'route_sepia_dash'
  | 'stair_dash'
  | 'pfp_red'
  | 'pfp_brass'
  | 'pfp_sepia'
  | 'pfp_verdigris'
  | 'sil_question'
  | 'sil_count'
  | 'swatch_brass'
  | 'swatch_verdigris'
  | 'swatch_blackout'
  | 'swatch_tkp'
  | 'swatch_solo';

interface LegendItem {
  kind: LegendItemKind;
  label: string;
}

/**
 * Ruled Diegetic Parchment Legend footer (y = 958..1010) keeping all symbol explanations
 * OFF the map artwork itself.
 */
function drawDiegeticLegendBar(ctx: SKRSContext2D, items: readonly LegendItem[]): void {
  const ruleY = 960;
  const centerY = 986;

  ctx.save();
  ctx.strokeStyle = 'rgba(66, 51, 40, 0.42)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(40, ruleY);
  ctx.lineTo(FOLIO_WIDTH - 40, ruleY);
  ctx.stroke();

  ctx.font = 'bold 12px Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const gap = 22;
  const iconW = 20;
  const totalW = items.reduce((acc, it) => acc + iconW + 6 + ctx.measureText(it.label).width, 0) + gap * (items.length - 1);
  let cursorX = Math.max(40, (FOLIO_WIDTH - totalW) / 2);

  for (const item of items) {
    const ix = cursorX + iconW / 2;
    ctx.save();
    if (item.kind === 'start_ring') {
      ctx.fillStyle = INK.parchmentLight;
      ctx.strokeStyle = INK.charcoal;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ix, centerY, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = INK.crimson;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(ix, centerY, 8, 0, Math.PI * 2);
      ctx.stroke();
    } else if (item.kind === 'end_pin') {
      ctx.fillStyle = INK.crimson;
      ctx.strokeStyle = INK.charcoal;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ix, centerY, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK.parchmentLight;
      ctx.beginPath();
      ctx.arc(ix, centerY, 2.3, 0, Math.PI * 2);
      ctx.fill();
    } else if (item.kind === 'route_crimson') {
      ctx.strokeStyle = INK.crimson;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cursorX + 1, centerY);
      ctx.lineTo(cursorX + iconW - 1, centerY);
      ctx.stroke();
    } else if (item.kind === 'route_sepia_dash') {
      ctx.strokeStyle = INK.sepia;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cursorX + 1, centerY);
      ctx.lineTo(cursorX + iconW - 1, centerY);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (item.kind === 'stair_dash') {
      ctx.strokeStyle = INK.brassDark;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cursorX + 1, centerY);
      ctx.lineTo(cursorX + iconW - 1, centerY);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (
      item.kind === 'pfp_red' ||
      item.kind === 'pfp_brass' ||
      item.kind === 'pfp_sepia' ||
      item.kind === 'pfp_verdigris'
    ) {
      const col =
        item.kind === 'pfp_red'
          ? INK.waxRed
          : item.kind === 'pfp_brass'
            ? INK.brassDark
            : item.kind === 'pfp_verdigris'
              ? INK.verdigris
              : INK.sepia;
      ctx.fillStyle = '#d4c8ba';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(ix, centerY, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (item.kind === 'sil_question' || item.kind === 'sil_count') {
      const col = item.kind === 'sil_count' ? INK.brassDark : INK.sepia;
      ctx.fillStyle = '#cfc4b7';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([2.5, 2]);
      ctx.beginPath();
      ctx.arc(ix, centerY, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col;
      ctx.font = 'bold 9px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center';
      ctx.fillText(item.kind === 'sil_count' ? 'N' : '?', ix, centerY + 0.5);
    } else if (
      item.kind === 'swatch_brass' ||
      item.kind === 'swatch_verdigris' ||
      item.kind === 'swatch_blackout' ||
      item.kind === 'swatch_tkp' ||
      item.kind === 'swatch_solo'
    ) {
      const fill =
        item.kind === 'swatch_brass'
          ? 'rgba(184, 139, 74, 0.55)'
          : item.kind === 'swatch_verdigris'
            ? 'rgba(63, 106, 88, 0.42)'
            : item.kind === 'swatch_tkp'
              ? 'rgba(158, 42, 43, 0.45)'
              : item.kind === 'swatch_solo'
                ? 'rgba(139, 30, 36, 0.16)'
                : 'rgba(42, 35, 29, 0.42)';
      const stroke =
        item.kind === 'swatch_brass'
          ? INK.brassDark
          : item.kind === 'swatch_verdigris'
            ? INK.verdigris
            : item.kind === 'swatch_tkp'
              ? INK.waxRed
              : item.kind === 'swatch_solo'
                ? INK.crimson
                : INK.charcoal;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.3;
      if (item.kind === 'swatch_solo') ctx.setLineDash([3, 2]);
      ctx.fillRect(cursorX + 2, centerY - 6, 16, 12);
      ctx.strokeRect(cursorX + 2, centerY - 6, 16, 12);
      ctx.setLineDash([]);
      if (item.kind === 'swatch_blackout') {
        ctx.beginPath();
        ctx.moveTo(cursorX + 2, centerY + 6);
        ctx.lineTo(cursorX + 12, centerY - 6);
        ctx.moveTo(cursorX + 8, centerY + 6);
        ctx.lineTo(cursorX + 18, centerY - 6);
        ctx.stroke();
      } else if (item.kind === 'swatch_tkp') {
        ctx.strokeStyle = INK.waxRed;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cursorX + 6, centerY - 4);
        ctx.lineTo(cursorX + 14, centerY + 4);
        ctx.moveTo(cursorX + 14, centerY - 4);
        ctx.lineTo(cursorX + 6, centerY + 4);
        ctx.stroke();
      }
    }
    ctx.restore();

    ctx.fillStyle = '#332721';
    ctx.fillText(item.label, cursorX + iconW + 6, centerY);
    cursorX += iconW + 6 + ctx.measureText(item.label).width + gap;
  }

  ctx.restore();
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
    const rawPx = coords.x + offsetX;
    const rawPy = coords.y - (is1F ? 16 : 12);
    const effRadius = sighting.clueTier === 'explicit' && sighting.otherPlayerId ? radius : radius - 1;
    const placed = placer.placeCircleAvoidingBoxes(rawPx, rawPy, effRadius, 2);
    resolved.push({ sighting, px: placed.x, py: placed.y, radius });
  }

  for (const { sighting, px, py, radius } of resolved) {
    if (sighting.clueTier === 'explicit' && sighting.otherPlayerId) {
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        sighting.otherDisplayName,
        avatarCache?.get(sighting.otherPlayerId),
        radius,
        placer,
        INK.crimson,
        true
      );
    } else {
      drawImplicitSilhouetteClue(ctx, px, py, sighting, radius - 1, placer, true);
    }
  }
}

async function encodeCanvas(canvas: Canvas, format: 'webp' | 'png'): Promise<Buffer> {
  return format === 'png' ? canvas.encode('png') : canvas.encode('webp', 86);
}

/**
 * Public Reference / Overview Folio
 * Bottom-to-top Z-order: Floorplans -> Full-room washes -> Stair links & TKP × -> Room names -> Legend bar.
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
    ? `Siklus ${intel.cycle} · Kembali ke Sidang`
    : intel.step === 0
      ? `Siklus ${intel.cycle} · Posisi Awal`
      : `Siklus ${intel.cycle} · Langkah ${intel.step}`;

  drawFolioMarginHeader(
    ctx,
    `${options.themeTitle ?? 'LOCKSTEP'} — Denah Publik`,
    `${stepLabel} · Tugas Aktif: ${intel.activeTaskCount}`
  );

  // Layer 1: Full-room washes
  const hub = nodeMap.get(map.hubNodeId);
  if (hub) {
    drawRoomWashOverlay(ctx, map, hub, {
      fillColor: INK.brass,
      alpha: 0.18,
      strokeColor: INK.brassDark,
      strokeAlpha: 0.45
    });
  }

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.charcoalWash,
      alpha: 0.26,
      strokeColor: INK.charcoal,
      strokeAlpha: 0.48,
      hatch: true
    });
  }

  for (const roomId of intel.discoveredTkpRoomIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.driedBlood,
      alpha: 0.24,
      strokeColor: INK.waxRed,
      strokeAlpha: 0.58
    });
  }

  // Layer 2: Subtle stair links + TKP wax cross (zero extra text on map)
  drawBaseStairLinks(ctx, map);

  for (const roomId of intel.discoveredTkpRoomIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const s = pos.scale;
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
  }

  // Layer 3: Room Names
  drawRoomLabels(ctx, map, placer);

  // Legend footer
  drawDiegeticLegendBar(ctx, [
    { kind: 'swatch_brass', label: 'Ruang Sidang' },
    { kind: 'swatch_blackout', label: 'Blackout' },
    { kind: 'swatch_tkp', label: 'TKP' },
    { kind: 'stair_dash', label: 'Koneksi Tangga' }
  ]);

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Good Player Personal Step Folio
 * Map text contains ONLY Room Names + Discord PFP/Names (+ minimal `?` / `×N`).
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

  const isInitial = intel.step === 0;
  drawFolioMarginHeader(
    ctx,
    isInitial
      ? `Peta Tugas: ${playerLabel} (S${intel.cycle})`
      : `Jejak: ${playerLabel} (S${intel.cycle}·L${intel.step})`,
    isInitial
      ? (intel.currentTask && !intel.currentTask.completed
          ? `Tugas: ${intel.currentTask.taskTitle}`
          : 'Tidak ada tugas khusus')
      : `Eksplisit: ${exp} · Pintu: ${cnt} · Dinding: ${prs}`
  );

  // Layer 1: Full-room washes
  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.charcoalWash,
      alpha: 0.26,
      strokeColor: INK.charcoal,
      strokeAlpha: 0.48,
      hatch: true
    });
  }

  if (intel.currentTask && !intel.currentTask.completed) {
    const taskNode = nodeMap.get(intel.currentTask.roomId);
    if (taskNode) {
      const isHigh = intel.currentTask.risk === 'high';
      drawRoomWashOverlay(ctx, map, taskNode, {
        fillColor: isHigh ? INK.brass : INK.verdigris,
        alpha: isHigh ? 0.34 : 0.24,
        strokeColor: isHigh ? INK.crimson : INK.verdigris,
        strokeAlpha: 0.6,
        dashed: true
      });
    }
  }

  // Layer 2: Base stair connectors + player route line (omitted on Step-0 initial overview)
  drawBaseStairLinks(ctx, map);
  if (!isInitial) {
    drawDiegeticRoute(ctx, map, intel.path, nodeMap, edgeLookup, INK.crimson, 3.6, placer, false, false);
  }

  // Layer 3: Room Names ABOVE route lines
  drawRoomLabels(ctx, map, placer);

  // Layer 4: PFP & Discord names / implicit silhouettes TOPMOST
  if (!isInitial) {
    drawSightingsOnFolio(ctx, map, nodeMap, edgeLookup, intel.sightings, placer, options.avatarCache);
  }

  drawDiegeticLegendBar(
    ctx,
    isInitial
      ? [
          { kind: 'stair_dash', label: 'Tangga' },
          { kind: 'swatch_brass', label: 'Tugas Tinggi' },
          { kind: 'swatch_verdigris', label: 'Tugas' },
          { kind: 'swatch_blackout', label: 'Blackout' }
        ]
      : [
          { kind: 'start_ring', label: 'Mulai' },
          { kind: 'end_pin', label: 'Akhir' },
          { kind: 'route_crimson', label: 'Jejak' },
          { kind: 'stair_dash', label: 'Tangga' },
          { kind: 'pfp_red', label: 'Terlihat' },
          { kind: 'sil_count', label: 'Pintu (Jumlah)' },
          { kind: 'sil_question', label: 'Dinding' },
          { kind: 'swatch_brass', label: 'Tugas Tinggi' },
          { kind: 'swatch_verdigris', label: 'Tugas' },
          { kind: 'swatch_blackout', label: 'Blackout' }
        ]
  );

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Devil Tactical Folio ("Cheat Sheet")
 * Map text contains ONLY Room Names + Discord PFP/Names.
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

  const isInitial = intel.step === 0;
  drawFolioMarginHeader(
    ctx,
    isInitial
      ? `Radar Awal Devil: ${playerLabel} (S${intel.cycle})`
      : `Peta Taktis Devil: ${playerLabel} (S${intel.cycle}·L${intel.step})`,
    isInitial
      ? `Tugas Tinggi Terdeteksi: ${intel.highRiskTaskRoomIds.length}`
      : `Saksi Eksplisit: ${expW} · Implisit: ${impW}`
  );

  // Layer 1: Full-room washes
  const highRiskSet = new Set(intel.highRiskTaskRoomIds);

  if (!isInitial) {
    for (const roomId of intel.safeAlibiZones.emptyNodeIds) {
      if (highRiskSet.has(roomId)) continue;
      const node = nodeMap.get(roomId);
      if (!node) continue;
      drawRoomWashOverlay(ctx, map, node, {
        fillColor: INK.verdigris,
        alpha: 0.20,
        strokeColor: INK.verdigris,
        strokeAlpha: 0.36
      });
    }

    // Subtle crimson-dashed outline for rooms holding a solo Good player last step (Devil scent!)
    for (const roomId of intel.previousStepSoloRooms) {
      if (highRiskSet.has(roomId)) continue;
      const node = nodeMap.get(roomId);
      if (!node) continue;
      drawRoomWashOverlay(ctx, map, node, {
        fillColor: INK.crimson,
        alpha: 0.14,
        strokeColor: INK.crimson,
        strokeAlpha: 0.52,
        dashed: true
      });
    }
  }

  for (const roomId of intel.highRiskTaskRoomIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.brass,
      alpha: 0.34,
      strokeColor: INK.brassDark,
      strokeAlpha: 0.65,
      dashed: true
    });
  }

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.charcoalWash,
      alpha: 0.26,
      strokeColor: INK.charcoal,
      strokeAlpha: 0.48,
      hatch: true
    });
  }

  // Layer 2: Base stair connectors + teammate routes + own route (omitted on Step-0 Radar overview)
  drawBaseStairLinks(ctx, map);

  if (!isInitial) {
    for (const mate of intel.teammates) {
      drawDiegeticRoute(ctx, map, mate.path, nodeMap, edgeLookup, INK.sepia, 2.4, placer, true, true);
    }
    drawDiegeticRoute(ctx, map, intel.path, nodeMap, edgeLookup, INK.crimson, 3.8, placer, false, false);
  }

  // Layer 3: Room Names ABOVE route lines & washes
  drawRoomLabels(ctx, map, placer);

  if (!isInitial) {
    // Layer 4: Teammate PFPs + Witness PFPs & clean Discord names TOPMOST
    for (const mate of intel.teammates) {
    const mateRoom = nodeMap.get(mate.endRoomId);
    if (!mateRoom) continue;
    const p = projectToFolio(map, mateRoom.floor, mateRoom.x, mateRoom.y);
    const radius = mateRoom.floor === '1F' ? 12.5 : 10;
    drawExplicitPfpClue(
      ctx,
      p.x,
      p.y - (mateRoom.floor === '1F' ? 14 : 11),
      mate.displayName,
      options.avatarCache?.get(mate.playerId),
      radius,
      placer,
      INK.sepia
    );
  }

  const stackCounts = new Map<string, number>();
  const resolved: Array<{
    witness: DevilStepIntel['witnessAlerts'][number];
    px: number;
    py: number;
    effRadius: number;
  }> = [];
  for (const witness of intel.witnessAlerts) {
    const coords = resolveSightingFolioCoords(map, nodeMap, edgeLookup, witness.source, witness.nodeId, witness.edge);
    if (!coords) continue;
    const key = `${Math.round(coords.x / 22)}_${Math.round(coords.y / 22)}`;
    const idx = stackCounts.get(key) ?? 0;
    stackCounts.set(key, idx + 1);
    const is1F = coords.scale >= 0.9;
    const radius = is1F ? 15 : 12;
    const effRadius =
      witness.clueTier === 'explicit'
        ? radius
        : witness.clueTier === 'implicit_count'
          ? radius - 1
          : radius - 2;
    const rawPx = coords.x + (idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * (radius * 4.4 * Math.ceil(idx / 2)));
    const rawPy = coords.y - (is1F ? 16 : 12);
    const placed = placer.placeCircleAvoidingBoxes(rawPx, rawPy, effRadius, 2);
    resolved.push({ witness, px: placed.x, py: placed.y, effRadius });
  }

  for (const { witness, px, py, effRadius } of resolved) {
    if (witness.clueTier === 'explicit') {
      drawInkWashHalo(ctx, px, py, effRadius * 2.4, [185, 28, 28], 0.42);
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        witness.witnessDisplayName,
        options.avatarCache?.get(witness.witnessPlayerId),
        effRadius,
        placer,
        INK.waxRed,
        true
      );
    } else if (witness.clueTier === 'implicit_count') {
      drawInkWashHalo(ctx, px, py, effRadius * 1.9, [148, 107, 53], 0.30);
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        witness.witnessDisplayName,
        options.avatarCache?.get(witness.witnessPlayerId),
        effRadius,
        placer,
        INK.brassDark,
        true
      );
    } else {
      drawInkWashHalo(ctx, px, py, effRadius * 1.6, [92, 75, 59], 0.24);
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        witness.witnessDisplayName,
        options.avatarCache?.get(witness.witnessPlayerId),
        effRadius,
        placer,
        INK.sepia,
        true
      );
    }
  }
  } // end if (!isInitial)

  drawDiegeticLegendBar(
    ctx,
    isInitial
      ? [
          { kind: 'stair_dash', label: 'Tangga' },
          { kind: 'swatch_brass', label: 'Tugas Tinggi' },
          { kind: 'swatch_blackout', label: 'Blackout' }
        ]
      : [
          { kind: 'start_ring', label: 'Mulai' },
          { kind: 'end_pin', label: 'Akhir' },
          { kind: 'route_crimson', label: 'Jejak' },
          { kind: 'route_sepia_dash', label: 'Rekan' },
          { kind: 'stair_dash', label: 'Tangga' },
          { kind: 'pfp_red', label: 'Saksi' },
          { kind: 'pfp_brass', label: 'Pintu' },
          { kind: 'pfp_sepia', label: 'Dengar' },
          { kind: 'swatch_brass', label: 'Tugas Tinggi' },
          { kind: 'swatch_solo', label: 'Solo Lalu' },
          { kind: 'swatch_verdigris', label: 'Alibi Aman' }
        ]
  );

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Omniscient Spectator / Arwah Folio ("Peta Pengamat")
 * Shows ALL alive players' end-of-step PFPs tinted by faction (crimson Devil vs. verdigris Tahanan),
 * routes ONLY for Devils (to prevent visual clutter with 8–10 players), all corpses (discovered & hidden),
 * High-Risk Task rooms, and Blackout sectors.
 */
export async function renderSpectatorOmniscientMap(
  map: MapDefinition,
  simulation: StepSimulationResult,
  players: Record<string, PlayerState>,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);
  const edgeLookup = buildEdgeLookup(map);

  const activePlayers = Object.values(players).filter((p) => !p.spectator);
  const aliveCount = activePlayers.filter((p) => p.alive).length;
  const deadCount = activePlayers.filter((p) => !p.alive).length;

  const leftTitle = simulation.isForcedReturn
    ? `Peta Pengamat — S${simulation.cycle}·Kembali ke Sidang`
    : `Peta Pengamat — S${simulation.cycle}·L${simulation.step}`;

  drawFolioMarginHeader(
    ctx,
    leftTitle,
    `Hidup: ${aliveCount} · Gugur: ${deadCount} · Kill: ${simulation.kills.length}`
  );

  // Layer 1: Full-room washes
  const sampleDevilIntel = Object.values(simulation.devilIntelByPlayer)[0];
  const highRiskRoomIds = sampleDevilIntel?.highRiskTaskRoomIds ?? [];

  for (const roomId of highRiskRoomIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.brass,
      alpha: 0.28,
      strokeColor: INK.brassDark,
      strokeAlpha: 0.62,
      dashed: true
    });
  }

  for (const nodeId of simulation.blackoutNodeIdsAfter) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.charcoalWash,
      alpha: 0.26,
      strokeColor: INK.charcoal,
      strokeAlpha: 0.48,
      hatch: true
    });
  }

  for (const corpse of simulation.nextCorpses) {
    const node = nodeMap.get(corpse.roomId);
    if (!node) continue;
    drawRoomWashOverlay(ctx, map, node, {
      fillColor: INK.driedBlood,
      alpha: corpse.discovered ? 0.26 : 0.18,
      strokeColor: INK.waxRed,
      strokeAlpha: corpse.discovered ? 0.62 : 0.46,
      dashed: !corpse.discovered
    });
  }

  // Layer 2: Base stair connectors + Devil-only routes + TKP × marks
  drawBaseStairLinks(ctx, map);

  const devilPaths = Object.values(simulation.pathsByPlayer).filter(
    (path) => players[path.playerId]?.faction === 'EVIL'
  );
  devilPaths.forEach((path, idx) => {
    const isPrimary = idx === 0;
    drawDiegeticRoute(
      ctx,
      map,
      path,
      nodeMap,
      edgeLookup,
      isPrimary ? INK.crimson : INK.sepia,
      isPrimary ? 3.4 : 2.4,
      placer,
      !isPrimary,
      !isPrimary
    );
  });

  for (const corpse of simulation.nextCorpses) {
    const node = nodeMap.get(corpse.roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const s = pos.scale;
    placer.reserveCircle(pos.x, pos.y, 14 * s);

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.waxRed;
    ctx.globalAlpha = corpse.discovered ? 0.92 : 0.62;
    ctx.lineWidth = Math.max(2.6, 4.2 * s);
    ctx.lineCap = 'round';
    const arm = 12 * s;
    ctx.beginPath();
    ctx.moveTo(pos.x - arm, pos.y - arm);
    ctx.lineTo(pos.x + arm, pos.y + arm);
    ctx.moveTo(pos.x + arm, pos.y - arm);
    ctx.lineTo(pos.x - arm, pos.y + arm);
    ctx.stroke();
    ctx.restore();
  }

  // Layer 3: Room Names ABOVE washes & routes
  drawRoomLabels(ctx, map, placer);

  // Layer 4: All alive players' end-of-step PFPs TOPMOST
  const stackCounts = new Map<string, number>();
  for (const path of Object.values(simulation.pathsByPlayer)) {
    if (path.diedAtEnd) continue;
    const endNode = nodeMap.get(path.endRoomId);
    const player = players[path.playerId];
    if (!endNode || !player) continue;

    const p = projectToFolio(map, endNode.floor, endNode.x, endNode.y);
    const is1F = endNode.floor === '1F';
    const radius = is1F ? 14 : 11;
    const idx = stackCounts.get(path.endRoomId) ?? 0;
    stackCounts.set(path.endRoomId, idx + 1);

    const offsetX = idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * (radius * 2.6 * Math.ceil(idx / 2));
    const rawPx = p.x + offsetX;
    const rawPy = p.y - (is1F ? 14 : 10);
    const placed = placer.placeCircleAvoidingBoxes(rawPx, rawPy, radius, 2);

    const isEvil = player.faction === 'EVIL';
    if (isEvil) {
      drawInkWashHalo(ctx, placed.x, placed.y, radius * 2.1, [185, 28, 28], 0.34);
    }

    drawExplicitPfpClue(
      ctx,
      placed.x,
      placed.y,
      player.displayName,
      options.avatarCache?.get(player.id),
      radius,
      placer,
      isEvil ? INK.waxRed : INK.verdigris,
      true
    );
  }

  drawDiegeticLegendBar(ctx, [
    { kind: 'pfp_red', label: 'Devil' },
    { kind: 'pfp_verdigris', label: 'Tahanan' },
    { kind: 'route_crimson', label: 'Jejak Devil' },
    { kind: 'route_sepia_dash', label: 'Devil 2+' },
    { kind: 'stair_dash', label: 'Tangga' },
    { kind: 'swatch_tkp', label: 'TKP / Mayat' },
    { kind: 'swatch_brass', label: 'Tugas Tinggi' },
    { kind: 'swatch_blackout', label: 'Blackout' }
  ]);

  return encodeCanvas(canvas, options.format ?? 'webp');
}
