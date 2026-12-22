import type { Canvas, Image, SKRSContext2D } from '@napi-rs/canvas';
import type {
  EvilTacticalIntel,
  FloorId,
  GoodPersonalIntel,
  MapDefinition,
  MapEdge,
  MapNode,
  PersonalSighting,
  PlayerTickPath,
  PublicIntel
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
  /** Output image encoding. Defaults to 'webp' for fast mobile Discord delivery (< 450 KB). */
  format?: 'webp' | 'png';
}

// Diegetic Gothic Investigation Palette (strictly muted ink-on-parchment)
const INK = {
  crimson: '#8B1E24',
  driedBlood: '#9E2A2B',
  waxRed: '#B91C1C',
  charcoal: '#1C1917',
  sepia: '#5C4B3B',
  brass: '#946B35',
  verdigris: '#3F6A58',
  parchmentLight: '#E8DFD1',
  parchmentHalo: 'rgba(222, 212, 200, 0.88)'
} as const;

function buildEdgeLookup(map: MapDefinition): Map<string, MapEdge> {
  const lookup = new Map<string, MapEdge>();
  for (const edge of map.edges) {
    lookup.set(canonicalEdgeKey(edge.from, edge.to), edge);
  }
  return lookup;
}

/**
 * Resolves the exact floor-local polyline between adjacent nodes `from` and `to`,
 * preserving corridor bends and doorway crossings from `edge.waypoints`.
 */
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
    for (const wp of pts) {
      raw.push(wp);
    }
  }
  raw.push([to.x, to.y]);

  return raw.map(([lx, ly]) => {
    const p = projectToFolio(map, from.floor, lx, ly);
    return { x: p.x, y: p.y };
  });
}

/**
 * Deterministic tiny hand-drawn ink jitter so strokes feel sketched by pen on paper
 * rather than sterile subway-map pipes.
 */
function jitterPoint(x: number, y: number, seed: number, amp = 1.2): { x: number; y: number } {
  const jx = Math.sin(seed * 12.9898) * amp;
  const jy = Math.cos(seed * 78.233) * amp;
  return { x: x + jx, y: y + jy };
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

  // Compute slightly offset points for return trips on the same hallway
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

  // Primary ink pass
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

  // Subtle secondary dry-pen pass for organic ink bleed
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

  // Tapered quill arrowhead along the longest segment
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

// Exact floor-local staircase icon anchors on the cropped 1050x496 Manosaba assets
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
  const lastActive = path.diedAtTick ?? path.positions.length - 1;
  const startNode = nodeMap.get(path.startRoomId);
  const endRoomId = path.standbyRoomId;
  const endNode = nodeMap.get(endRoomId);

  // Find actual arrival tick at standby room (not padded idle ticks)
  let endTick = lastActive;
  for (let t = lastActive; t >= 1; t--) {
    if (path.positions[t] !== path.positions[t - 1]) {
      endTick = t;
      break;
    }
  }
  if (path.positions[0] === endRoomId && path.positions.every((p) => p === endRoomId)) {
    endTick = 0;
  }

  const sameStartAndEnd = path.startRoomId === endRoomId && endTick === 0;

  if (startNode && sameStartAndEnd) {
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
    drawDiegeticText(ctx, 'DIAM (t0)', pos.x, pos.y - r - 10, {
      font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
      color: INK.charcoal,
      placer,
      fontSizeHint: fSize
    });
    return { startRoomId: path.startRoomId, endRoomId };
  }

  // START marker: crisp hollow ivory-filled double ink ring (immediately reads as departure origin)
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

  // END marker: bold filled dried-blood wax-pin bullseye with radial ink wash (eye snaps here instantly!)
  if (endNode) {
    const pos = projectToFolio(map, endNode.floor, endNode.x, endNode.y);
    const r = endNode.floor === '1F' ? 10 : 7.5;
    placer.reserveCircle(pos.x, pos.y, r + 3);
    drawInkWashHalo(ctx, pos.x, pos.y, r * 2.8, [158, 42, 43], 0.36);

    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = INK.charcoal;
    ctx.lineWidth = startNode?.floor === '1F' ? 2 : 1.6;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner warm parchment pin dot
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

  return { startRoomId: path.startRoomId, endRoomId };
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
  const lastActive = path.diedAtTick ?? path.positions.length - 1;

  for (let t = 1; t <= lastActive; t++) {
    const fromId = path.positions[t - 1]!;
    const toId = path.positions[t]!;
    if (fromId === toId) continue;

    const from = nodeMap.get(fromId);
    const to = nodeMap.get(toId);
    if (!from || !to) continue;

    const key = canonicalEdgeKey(fromId, toId);
    const edge = edgeLookup.get(key);

    // Cross-floor staircase transition: draw short ink lead-in to the actual staircase icon on both floors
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
          [{ x: pFromNode.x, y: pFromNode.y }, { x: pFromStair.x, y: pFromStair.y }],
          color,
          baseWidth * (from.floor === '1F' ? 0.9 : 0.65),
          { dashed, seedBase: t * 19 }
        );
      }
      if (toStairLocal) {
        drawSketchedPolyline(
          ctx,
          [{ x: pToStair.x, y: pToStair.y }, { x: pToNode.x, y: pToNode.y }],
          color,
          baseWidth * (to.floor === '1F' ? 0.9 : 0.65),
          { dashed, seedBase: t * 23 }
        );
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
    drawSketchedPolyline(ctx, pts, color, baseWidth * scale, {
      dashed,
      offsetPx: offset,
      seedBase: t * 13 + count
    });
  }

  // Draw bold, unmistakable START (hollow ring) and END (wax-pin bullseye) markers for primary routes
  let endpoints: { startRoomId: string; endRoomId: string } | null = null;
  if (highlightEndpoints) {
    endpoints = drawRouteStartEndMarkers(ctx, map, path, nodeMap, color, placer);
  }

  // Minimal italic serif tick stamps beside intermediate waypoints (skipping redundant start/end ticks already shown)
  const ticksByNode = new Map<string, number[]>();
  for (let t = 0; t <= lastActive; t++) {
    const room = path.positions[t]!;
    const prev = t > 0 ? path.positions[t - 1] : null;
    const isWaypoint = path.waypoints.some((w) => w.tick === t && w.roomId === room);
    if (t === 0 || room !== prev || isWaypoint) {
      if (endpoints && ((t === 0 && room === endpoints.startRoomId) || room === endpoints.endRoomId)) {
        continue;
      }
      const arr = ticksByNode.get(room) ?? [];
      if (!arr.includes(t)) arr.push(t);
      ticksByNode.set(room, arr);
    }
  }

  for (const [roomId, ticks] of ticksByNode.entries()) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const label = ticks.map((t) => `t${t}`).join(',');
    const fSize = node.floor === '1F' ? 11 : 9;

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, node.floor === '1F' ? 4 : 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawDiegeticText(
      ctx,
      label,
      pos.x + (node.floor === '1F' ? 16 : 12),
      pos.y + (node.floor === '1F' ? 10 : 8),
      {
        font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
        color,
        placer,
        fontSizeHint: fSize
      }
    );
  }
}

/**
 * Draws a circular vintage-tinted Discord PFP photo clipping + classic serif Name (EXPLICIT CLUE).
 * Falls back gracefully to a diegetic charcoal-parchment monogram stamp if offline/uncached.
 */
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

  // Subtle drop shadow directly onto parchment
  ctx.shadowColor = 'rgba(28, 22, 18, 0.42)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = INK.parchmentLight;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Clip circular avatar portrait
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius - 1.5, 0, Math.PI * 2);
  ctx.clip();

  if (avatar) {
    ctx.drawImage(avatar, x - radius, y - radius, radius * 2, radius * 2);
    // Warm sepia/parchment glaze so Discord PFP harmonizes with Manosaba aged paper
    ctx.fillStyle = 'rgba(120, 96, 72, 0.20)';
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  } else {
    // Vintage ink-monogram portrait fallback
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

  // Hand-drawn ink ring around photo clip (never sterile pure-white pill stroke)
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(28, 25, 23, 0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, radius + 2, 0.3, Math.PI * 1.85);
  ctx.stroke();
  ctx.restore();

  // Classic serif Discord Name + tick directly on parchment (collision-checked!)
  const label = prefix ? `${prefix} ${displayName} · t${tick}` : `${displayName} · t${tick}`;
  const fSize = radius >= 15 ? 11 : 9;
  drawDiegeticText(ctx, label, x, y + radius + 10, {
    font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: INK.charcoal,
    placer,
    fontSizeHint: fSize
  });
}

function drawBlankSilhouetteCircle(ctx: SKRSContext2D, x: number, y: number, radius: number): void {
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

  // Classic headless/bust silhouette avatar in muted charcoal ink
  ctx.fillStyle = 'rgba(46, 38, 33, 0.78)';
  ctx.beginPath();
  ctx.arc(x, y - radius * 0.22, radius * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y + radius * 0.78, radius * 0.68, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = INK.sepia;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/**
 * Draws blank silhouette PFP(s) WITHOUT any name (IMPLICIT CLUE: indoor wall audio or blackout).
 * Stacks multiple silhouettes + `×N` if 2+ people were heard behind the wall.
 */
function drawImplicitSilhouetteClue(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  count: number,
  tick: number,
  radius: number,
  isAudioWave: boolean,
  placer: LabelPlacer
): void {
  const visibleIcons = Math.min(3, Math.max(1, count));
  const step = Math.round(radius * 0.75);
  const startX = x - ((visibleIcons - 1) * step) / 2;

  for (let i = 0; i < visibleIcons; i++) {
    placer.reserveCircle(startX + i * step, y, radius + 2);
  }

  // Subtle acoustic ripple arcs for wall-audio clues
  if (isAudioWave) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.sepia;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.4;
    for (const rOff of [5, 10]) {
      ctx.beginPath();
      ctx.arc(x + ((visibleIcons - 1) * step) / 2, y, radius + rOff, -0.55, 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(startX, y, radius + rOff, Math.PI - 0.55, Math.PI + 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  for (let i = 0; i < visibleIcons; i++) {
    drawBlankSilhouetteCircle(ctx, startX + i * step, y, radius);
  }

  // Strictly NO name — only optional count & tick in muted italic serif
  const tag = count > 1 ? `×${count} · t${tick}` : `t${tick}`;
  const fSize = radius >= 14 ? 11 : 9;
  drawDiegeticText(ctx, tag, x, y + radius + 10, {
    font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
    color: INK.sepia,
    placer,
    fontSizeHint: fSize
  });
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

function drawFolioMarginHeader(
  ctx: SKRSContext2D,
  leftTitle: string,
  rightNote: string
): void {
  // Friendly, zero-clutter diegetic folio margin header directly on parchment (NO dark header bar!)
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

  // Thin hand-drawn charcoal rule separating top margin from 1F plate
  ctx.save();
  ctx.strokeStyle = 'rgba(66, 51, 40, 0.40)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(40, 48);
  ctx.lineTo(FOLIO_WIDTH - 40, 48);
  ctx.stroke();
  ctx.restore();
}

function resolveSightingFolioCoords(
  map: MapDefinition,
  nodeMap: Map<string, MapNode>,
  edgeLookup: Map<string, MapEdge>,
  kind: 'same_node' | 'edge_swap',
  nodeId?: string,
  edge?: [string, string]
): { x: number; y: number; scale: number } | null {
  if (kind === 'same_node' && nodeId) {
    const n = nodeMap.get(nodeId);
    return n ? projectToFolio(map, n.floor, n.x, n.y) : null;
  }
  if (kind === 'edge_swap' && edge) {
    const a = nodeMap.get(edge[0]);
    const b = nodeMap.get(edge[1]);
    if (!a || !b) return null;
    if (a.floor !== b.floor) {
      return projectToFolio(map, a.floor, a.x, a.y);
    }
    const pts = resolveEdgePolyline(map, a, b, edgeLookup);
    const mid = pts[Math.floor(pts.length / 2)]!;
    const pA = projectToFolio(map, a.floor, a.x, a.y);
    return { x: mid.x, y: mid.y, scale: pA.scale };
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
  const resolved: Array<{
    sighting: PersonalSighting;
    px: number;
    py: number;
    radius: number;
  }> = [];

  // Pass 1: compute coordinates & pre-reserve ALL PFP circles so captions never land behind a neighbor's avatar!
  for (const sighting of sightings) {
    const coords = resolveSightingFolioCoords(
      map,
      nodeMap,
      edgeLookup,
      sighting.kind,
      sighting.nodeId,
      sighting.edge
    );
    if (!coords) continue;

    const locKey = `${Math.round(coords.x / 20)}_${Math.round(coords.y / 20)}`;
    const idx = stackCounts.get(locKey) ?? 0;
    stackCounts.set(locKey, idx + 1);

    const is1F = coords.scale >= 0.9;
    const radius = is1F ? 15 : 12;
    const stepX = radius * 4.4;
    const offsetX = idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1) * (stepX * Math.ceil(idx / 2));
    const offsetY = is1F ? -16 : -12;
    const px = coords.x + offsetX;
    const py = coords.y + offsetY;

    placer.reserveCircle(px, py, radius + 3);
    resolved.push({ sighting, px, py, radius });
  }

  // Pass 2: draw portraits and collision-free captions
  for (const { sighting, px, py, radius } of resolved) {
    if (sighting.clueType === 'explicit' && sighting.otherPlayerId) {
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
      drawImplicitSilhouetteClue(
        ctx,
        px,
        py,
        sighting.count,
        sighting.tick,
        radius - 1,
        sighting.source === 'wall_audio',
        placer
      );
    }
  }
}

async function encodeCanvas(canvas: Canvas, format: 'webp' | 'png'): Promise<Buffer> {
  if (format === 'png') {
    return canvas.encode('png');
  }
  return canvas.encode('webp', 86);
}

/**
 * Layer 1: Public Map (Dashboard Embed — 3-Floor Diegetic Folio)
 * Shows macro layout, crimson wax-cross Corpse TKP, and charcoal-hatched Blackout/Anomaly marks.
 * Shows ZERO player routes or sightings.
 */
export async function renderPublicMap(
  map: MapDefinition,
  intel: PublicIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);

  const leftTitle = `${options.themeTitle ?? 'LOCKSTEP'} — Peta Publik (Hari ${intel.round})`;
  const rightNote =
    intel.deaths.length > 0
      ? `${intel.deaths.length} korban ditemukan · Tugas ${intel.taskProgress.completedTotal}/${intel.taskProgress.targetTotal}`
      : intel.noKillNight
        ? `Malam 1 (Tanpa Eliminasi) · Tugas ${intel.taskProgress.completedTotal}/${intel.taskProgress.targetTotal}`
        : `Nihil korban semalam · Tugas ${intel.taskProgress.completedTotal}/${intel.taskProgress.targetTotal}`;

  drawFolioMarginHeader(ctx, leftTitle, rightNote);

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'sektor gelap', placer);
  }

  for (const nodeId of intel.systemAnomalyNodeIds) {
    if (intel.activeBlackoutNodeIds.includes(nodeId)) continue;
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'anomali (gelap besok)', placer);
  }

  // Wax-seal dried-blood cross (`×`) at each corpse TKP
  for (const death of intel.deaths) {
    const node = nodeMap.get(death.roomId);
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

    const fSize = s >= 0.9 ? 13 : 10;
    drawDiegeticText(ctx, `× TKP: ${death.victimName}`, pos.x, pos.y + 24 * s, {
      font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
      color: INK.crimson,
      placer,
      fontSizeHint: fSize
    });
  }

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Layer 2: Good Player Personal Folio (Raw Intel — Ephemeral)
 * Draws hand-sketched crimson/charcoal ink route across all 3 floors, Explicit PFP+Name
 * sightings, and Implicit blank-silhouette audio clues (without names).
 */
export async function renderGoodPersonalMap(
  map: MapDefinition,
  intel: GoodPersonalIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);
  const edgeLookup = buildEdgeLookup(map);

  const playerLabel = options.playerDisplayName ?? intel.playerId;
  const explicitCount = intel.sightings.filter((s) => s.clueType === 'explicit').length;
  const implicitCount = intel.sightings.filter((s) => s.clueType === 'implicit').length;

  drawFolioMarginHeader(
    ctx,
    `Catatan Investigasi: ${playerLabel} (Malam ${intel.round})`,
    `Terlihat: ${explicitCount} · Terdengar: ${implicitCount} · Cincin kosong = Mulai · Titik merah = Akhir`
  );

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'gelap', placer);
  }

  // Own sketched dried-blood / deep crimson ink path
  drawDiegeticRoute(ctx, map, intel.path, nodeMap, edgeLookup, INK.crimson, 3.6, placer, false);

  // Subtle waypoint serif annotations
  const taskWp = intel.path.waypoints.find((w) => w.kind === 'task');
  if (taskWp) {
    const n = nodeMap.get(taskWp.roomId);
    if (n) {
      const p = projectToFolio(map, n.floor, n.x, n.y);
      const fSize = n.floor === '1F' ? 11 : 9;
      drawDiegeticText(ctx, 'tugas selesai', p.x, p.y + (n.floor === '1F' ? 18 : 13), {
        font: `italic bold ${fSize}px Georgia, "Times New Roman", serif`,
        color: INK.verdigris,
        placer,
        fontSizeHint: fSize
      });
    }
  }

  // Explicit PFP+Name & Implicit Blank Silhouette Clues
  drawSightingsOnFolio(ctx, map, nodeMap, edgeLookup, intel.sightings, placer, options.avatarCache);

  return encodeCanvas(canvas, options.format ?? 'webp');
}

/**
 * Layer 3: Evil Player Tactical Folio ("Cheat Sheet" — Ephemeral)
 * Muted verdigris ink wash for Safe Alibi Zones (0 visitors), dried-blood real route,
 * sepia dashed teammate paths, and wax-seal crimson ink-wash Witness Halos
 * distinguishing Explicit witnesses (name leaked!) vs Implicit audio witnesses.
 */
export async function renderEvilTacticalMap(
  map: MapDefinition,
  intel: EvilTacticalIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const { canvas, placer } = await createDiegeticFolioCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);
  const edgeLookup = buildEdgeLookup(map);

  const playerLabel = options.playerDisplayName ?? intel.playerId;
  const explicitWitnesses = intel.witnessAlerts.filter((w) => w.clueType === 'explicit').length;
  const implicitWitnesses = intel.witnessAlerts.filter((w) => w.clueType === 'implicit').length;

  drawFolioMarginHeader(
    ctx,
    `Peta Taktis Pelaku: ${playerLabel} (Malam ${intel.round})`,
    `Saksi Langsung: ${explicitWitnesses} · Hanya Dengar: ${implicitWitnesses} · Alibi Hijau Pudar: ${intel.safeAlibiZones.emptyNodeIds.length} ruang`
  );

  // 1. Muted Sage/Verdigris watercolor ink wash on Safe Alibi Zones (0 visitors all night)
  for (const roomId of intel.safeAlibiZones.emptyNodeIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const s = pos.scale;
    drawInkWashHalo(ctx, pos.x, pos.y, 40 * s, [63, 106, 88], 0.34);

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = INK.verdigris;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 24 * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    drawBlackoutInkHatch(ctx, pos.x, pos.y, pos.scale, 'gelap', placer);
  }

  // 2. Teammate routes in muted sepia dashed ink (no big start/end pins so they don't compete with own route)
  for (const mate of intel.teammates) {
    drawDiegeticRoute(ctx, map, mate.path, nodeMap, edgeLookup, INK.sepia, 2.5, placer, true, false);
    const mateRoom = nodeMap.get(mate.standbyRoomId);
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

  // 3. Killer's own real route in deep dried-blood crimson ink
  drawDiegeticRoute(ctx, map, intel.path, nodeMap, edgeLookup, INK.crimson, 3.8, placer, false);

  const killWp = intel.path.waypoints.find((w) => w.kind === 'kill_site');
  if (killWp) {
    const n = nodeMap.get(killWp.roomId);
    if (n) {
      const p = projectToFolio(map, n.floor, n.x, n.y);
      const fSize = n.floor === '1F' ? 12 : 9;
      drawDiegeticText(
        ctx,
        intel.killSummary?.blocked ? '× cegat tertangkis' : '× lokasi cegat',
        p.x,
        p.y + (n.floor === '1F' ? 22 : 16),
        {
          font: `bold ${fSize}px Georgia, "Times New Roman", serif`,
          color: INK.waxRed,
          placer,
          fontSizeHint: fSize
        }
      );
    }
  }

  // 4. Witness Halos (two-pass pre-reservation so witness captions never collide with neighbor PFP circles)
  const stackCounts = new Map<string, number>();
  const resolvedWitnesses: Array<{
    witness: EvilTacticalIntel['witnessAlerts'][number];
    px: number;
    py: number;
    radius: number;
  }> = [];

  for (const witness of intel.witnessAlerts) {
    const coords = resolveSightingFolioCoords(
      map,
      nodeMap,
      edgeLookup,
      witness.kind,
      witness.nodeId,
      witness.edge
    );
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
    resolvedWitnesses.push({ witness, px, py, radius });
  }

  for (const { witness, px, py, radius } of resolvedWitnesses) {
    if (witness.clueType === 'explicit') {
      drawInkWashHalo(ctx, px, py, radius * 2.4, [185, 28, 28], 0.42);
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        witness.witnessDisplayName,
        witness.tick,
        options.avatarCache?.get(witness.witnessPlayerId),
        radius,
        placer,
        INK.waxRed,
        'Saksi:'
      );
    } else {
      drawInkWashHalo(ctx, px, py, radius * 1.9, [148, 107, 53], 0.30);
      drawExplicitPfpClue(
        ctx,
        px,
        py,
        witness.witnessDisplayName,
        witness.tick,
        options.avatarCache?.get(witness.witnessPlayerId),
        radius - 1,
        placer,
        INK.brass,
        'Dengar:'
      );
    }
  }

  return encodeCanvas(canvas, options.format ?? 'webp');
}
