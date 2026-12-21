import type { SKRSContext2D } from '@napi-rs/canvas';
import type {
  EvilTacticalIntel,
  GoodPersonalIntel,
  MapDefinition,
  MapNode,
  PlayerTickPath,
  PublicIntel
} from '../engine/types.js';
import { getNodeMap } from '../engine/graph.js';
import { createDimmedBaseCanvas, type BaseMapOptions } from './baseMap.js';

export interface RenderMapOptions extends BaseMapOptions {
  playerDisplayName?: string;
  themeTitle?: string;
}

function drawRoundedRect(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawHeaderBar(
  ctx: SKRSContext2D,
  width: number,
  title: string,
  subtitle: string,
  accent: string
): void {
  ctx.fillStyle = 'rgba(8, 13, 24, 0.92)';
  ctx.fillRect(0, 0, width, 58);

  ctx.fillStyle = accent;
  ctx.fillRect(0, 56, width, 2);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(title, 26, 22);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '13px sans-serif';
  ctx.fillText(subtitle, 26, 42);
}

function drawLegendBar(
  ctx: SKRSContext2D,
  width: number,
  height: number,
  items: Array<{ color: string; label: string }>
): void {
  const barH = 46;
  const y = height - barH;
  ctx.fillStyle = 'rgba(8, 13, 24, 0.92)';
  ctx.fillRect(0, y, width, barH);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.fillRect(0, y, width, 1);

  let cursorX = 28;
  const midY = y + barH / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 13px sans-serif';

  for (const item of items) {
    ctx.fillStyle = item.color;
    ctx.beginPath();
    ctx.arc(cursorX + 6, midY, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(item.label, cursorX + 18, midY);
    cursorX += ctx.measureText(item.label).width + 44;
  }
}

function drawBlackoutOverlay(ctx: SKRSContext2D, node: MapNode, label: string): void {
  const w = 158;
  const h = 72;
  const x = node.x - w / 2;
  const y = node.y - h / 2;

  ctx.save();
  ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
  drawRoundedRect(ctx, x, y, w, h, 12);
  ctx.fill();

  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([7, 5]);
  drawRoundedRect(ctx, x, y, w, h, 12);
  ctx.stroke();
  ctx.setLineDash([]);

  // Small amber badge above room
  const badgeW = 122;
  const badgeH = 20;
  ctx.fillStyle = '#b45309';
  drawRoundedRect(ctx, node.x - badgeW / 2, y - 24, badgeW, badgeH, 6);
  ctx.fill();

  ctx.fillStyle = '#fef3c7';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, node.x, y - 14);
  ctx.restore();
}

function drawDirectionalSegment(
  ctx: SKRSContext2D,
  from: MapNode,
  to: MapNode,
  color: string,
  lineWidth: number,
  offsetPx: number,
  dashed = false
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  const ux = dx / len;
  const uy = dy / len;
  // Normal perpendicular vector for clean parallel separation of return paths
  const nx = -uy * offsetPx;
  const ny = ux * offsetPx;

  const trim = 24;
  const sx = from.x + ux * trim + nx;
  const sy = from.y + uy * trim + ny;
  const ex = to.x - ux * trim + nx;
  const ey = to.y - uy * trim + ny;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  if (dashed) {
    ctx.setLineDash([10, 7]);
  }
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  ctx.setLineDash([]);

  // Arrowhead at 55% along the segment
  const ax = sx + (ex - sx) * 0.56;
  const ay = sy + (ey - sy) * 0.56;
  const headLen = 13;
  const angle = Math.atan2(ey - sy, ex - sx);

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(ax + Math.cos(angle) * 4, ay + Math.sin(angle) * 4);
  ctx.lineTo(
    ax - headLen * Math.cos(angle - Math.PI / 6),
    ay - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    ax - headLen * Math.cos(angle + Math.PI / 6),
    ay - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTickBadgesForPath(
  ctx: SKRSContext2D,
  path: PlayerTickPath,
  nodeMap: Map<string, MapNode>,
  bgColor: string,
  textColor: string
): void {
  // Group tick labels per node (only meaningful transitions: tick 0 and ticks where room changed or waypoint)
  const ticksByNode = new Map<string, number[]>();
  const lastActive = path.diedAtTick ?? path.positions.length - 1;

  for (let t = 0; t <= lastActive; t++) {
    const room = path.positions[t]!;
    const prev = t > 0 ? path.positions[t - 1] : null;
    const isWaypoint = path.waypoints.some((w) => w.tick === t && w.roomId === room);
    if (t === 0 || room !== prev || isWaypoint) {
      const arr = ticksByNode.get(room) ?? [];
      if (!arr.includes(t)) arr.push(t);
      ticksByNode.set(room, arr);
    }
  }

  ctx.save();
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const [roomId, ticks] of ticksByNode.entries()) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const label = ticks.map((t) => `T${t}`).join(',');
    const pillW = Math.max(38, ctx.measureText(label).width + 14);
    const pillH = 22;
    const px = node.x + 68 - pillW / 2;
    const py = node.y - 38;

    ctx.fillStyle = bgColor;
    drawRoundedRect(ctx, px, py, pillW, pillH, 7);
    ctx.fill();

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, px, py, pillW, pillH, 7);
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.fillText(label, px + pillW / 2, py + pillH / 2);
  }
  ctx.restore();
}

function drawRoutePath(
  ctx: SKRSContext2D,
  path: PlayerTickPath,
  nodeMap: Map<string, MapNode>,
  color: string,
  lineWidth: number,
  dashed = false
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

    const key = fromId < toId ? `${fromId}::${toId}` : `${toId}::${fromId}`;
    const count = edgeUseCount.get(key) ?? 0;
    edgeUseCount.set(key, count + 1);

    const offset = count === 0 ? 0 : count % 2 === 1 ? 10 : -10;
    drawDirectionalSegment(ctx, from, to, color, lineWidth, offset, dashed);
  }
}

function drawWaypointTag(
  ctx: SKRSContext2D,
  node: MapNode,
  label: string,
  bg: string,
  fg: string,
  offsetY: number
): void {
  ctx.save();
  ctx.font = 'bold 11px sans-serif';
  const w = Math.max(58, ctx.measureText(label).width + 14);
  const h = 20;
  const x = node.x - w / 2;
  const y = node.y + offsetY;

  ctx.fillStyle = bg;
  drawRoundedRect(ctx, x, y, w, h, 6);
  ctx.fill();

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, node.x, y + h / 2);
  ctx.restore();
}

function resolveMarkerCoords(
  nodeMap: Map<string, MapNode>,
  kind: 'same_node' | 'edge_swap',
  nodeId?: string,
  edge?: [string, string]
): { x: number; y: number } | null {
  if (kind === 'same_node' && nodeId) {
    const n = nodeMap.get(nodeId);
    return n ? { x: n.x, y: n.y } : null;
  }
  if (kind === 'edge_swap' && edge) {
    const a = nodeMap.get(edge[0]);
    const b = nodeMap.get(edge[1]);
    if (!a || !b) return null;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  return null;
}

function drawSightingMarker(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  text: string,
  isBlackout: boolean,
  isSameNode: boolean,
  stackIndex: number
): void {
  const baseOffset = isSameNode ? 68 : 26;
  const sy = y + baseOffset + stackIndex * 24;
  ctx.save();

  // Glowing dot at encounter spot
  ctx.fillStyle = isBlackout ? '#f59e0b' : '#facc15';
  ctx.shadowColor = isBlackout ? '#f59e0b' : '#facc15';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.stroke();

  // High-contrast label pill
  ctx.font = 'bold 12px sans-serif';
  const padW = ctx.measureText(text).width + 16;
  const padH = 22;
  ctx.fillStyle = isBlackout ? 'rgba(120, 53, 15, 0.95)' : 'rgba(15, 23, 42, 0.94)';
  drawRoundedRect(ctx, x - padW / 2, sy - padH / 2, padW, padH, 7);
  ctx.fill();

  ctx.strokeStyle = isBlackout ? '#f59e0b' : '#facc15';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, x - padW / 2, sy - padH / 2, padW, padH, 7);
  ctx.stroke();

  ctx.fillStyle = isBlackout ? '#fef3c7' : '#fef08a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, sy);
  ctx.restore();
}

function drawWitnessHalo(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  label: string,
  stackIndex: number
): void {
  const sy = y - 46 - stackIndex * 24;
  ctx.save();

  // Concentric Red Witness Halo
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, 28, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#ef4444';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Bold red witness badge
  ctx.font = 'bold 12px sans-serif';
  const w = ctx.measureText(label).width + 16;
  const h = 23;
  ctx.fillStyle = 'rgba(127, 29, 29, 0.96)';
  drawRoundedRect(ctx, x - w / 2, sy - h / 2, w, h, 7);
  ctx.fill();

  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 1.75;
  drawRoundedRect(ctx, x - w / 2, sy - h / 2, w, h, 7);
  ctx.stroke();

  ctx.fillStyle = '#fee2e2';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, sy);
  ctx.restore();
}

/**
 * Layer 1: Public Map (Dashboard Embed)
 * Shows macro prison layout, Corpse TKP marker (if any), and Sector Blackout / Task Anomaly markers.
 * Shows ZERO player routes or sightings.
 */
export async function renderPublicMap(
  map: MapDefinition,
  intel: PublicIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const canvas = await createDimmedBaseCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);

  const title = `${options.themeTitle ?? 'LOCKSTEP'} — Peta Publik (Hari ${intel.round})`;
  const sub =
    intel.deaths.length > 0
      ? `Ditemukan ${intel.deaths.length} korban semalam • Progres Tugas: ${intel.taskProgress.completedTotal}/${intel.taskProgress.targetTotal}`
      : intel.noKillNight
        ? `Malam 1 (Tanpa Eliminasi) • Progres Tugas: ${intel.taskProgress.completedTotal}/${intel.taskProgress.targetTotal}`
        : `Tidak ada korban jiwa semalam • Progres Tugas: ${intel.taskProgress.completedTotal}/${intel.taskProgress.targetTotal}`;

  drawHeaderBar(ctx, map.width, title, sub, '#38bdf8');

  // Active blackout sectors (from previous night's abandoned tasks)
  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (node) drawBlackoutOverlay(ctx, node, 'BLACKOUT AKTIF');
  }

  // New Amber Flag anomalies (will blackout next night)
  for (const nodeId of intel.systemAnomalyNodeIds) {
    if (intel.activeBlackoutNodeIds.includes(nodeId)) continue;
    const node = nodeMap.get(nodeId);
    if (node) drawBlackoutOverlay(ctx, node, 'ANOMALI (BESOK GELAP)');
  }

  // Corpse markers (TKP)
  for (const death of intel.deaths) {
    const node = nodeMap.get(death.roomId);
    if (!node) continue;

    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 4;
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(node.x, node.y, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Crosshair X inside ring
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(node.x - 10, node.y - 44);
    ctx.lineTo(node.x + 10, node.y - 24);
    ctx.moveTo(node.x + 10, node.y - 44);
    ctx.lineTo(node.x - 10, node.y - 24);
    ctx.stroke();

    const label = `TKP • ${death.victimName}`;
    ctx.font = 'bold 13px sans-serif';
    const w = ctx.measureText(label).width + 20;
    const h = 24;
    ctx.fillStyle = '#991b1b';
    drawRoundedRect(ctx, node.x - w / 2, node.y + 34, w, h, 7);
    ctx.fill();
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, node.x - w / 2, node.y + 34, w, h, 7);
    ctx.stroke();

    ctx.fillStyle = '#fef2f2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, node.x, node.y + 46);
    ctx.restore();
  }

  drawLegendBar(ctx, map.width, map.height, [
    { color: '#ef4444', label: 'Lokasi Korban (TKP)' },
    { color: '#f59e0b', label: 'Anomali / Blackout Sektor' },
    { color: '#38bdf8', label: 'Persimpangan Utama (Chokepoint)' }
  ]);

  return canvas.encode('png');
}

/**
 * Layer 2: Good Player Personal Map (Raw Intel — Ephemeral)
 * Draws player's own directional route, tick badges, and encounter pins (or silhouettes in blackout).
 */
export async function renderGoodPersonalMap(
  map: MapDefinition,
  intel: GoodPersonalIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const canvas = await createDimmedBaseCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);

  const playerLabel = options.playerDisplayName ?? intel.playerId;
  const title = `Peta Pribadi: ${playerLabel} (Malam ${intel.round})`;
  const subtitle = `Rute pribadi & perpapasan • Total melihat ${intel.sightings.length} kejadian`;
  drawHeaderBar(ctx, map.width, title, subtitle, '#22d3ee');

  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (node) drawBlackoutOverlay(ctx, node, 'BLACKOUT');
  }

  // Own neon cyan route
  drawRoutePath(ctx, intel.path, nodeMap, '#22d3ee', 5.5, false);
  drawTickBadgesForPath(ctx, intel.path, nodeMap, '#0891b2', '#ecfeff');

  // Waypoint tags (anchored cleanly below room plate so top stays clear for Blackout/Tick badges)
  const startNode = nodeMap.get(intel.path.startRoomId);
  if (startNode) {
    drawWaypointTag(ctx, startNode, 'MULAI', '#1e293b', '#7dd3fc', 34);
  }
  const taskWp = intel.path.waypoints.find((w) => w.kind === 'task');
  if (taskWp) {
    const taskNode = nodeMap.get(taskWp.roomId);
    if (taskNode) {
      drawWaypointTag(ctx, taskNode, 'TUGAS OK', '#065f46', '#a7f3d0', 34);
    }
  }
  const standbyNode = nodeMap.get(intel.path.standbyRoomId);
  if (standbyNode) {
    drawWaypointTag(ctx, standbyNode, 'STANDBY', '#0e7490', '#ecfeff', 34);
  }

  // Sighting pins
  const stackCounts = new Map<string, number>();
  for (const sighting of intel.sightings) {
    const coords = resolveMarkerCoords(nodeMap, sighting.kind, sighting.nodeId, sighting.edge);
    if (!coords) continue;
    const locKey = `${Math.round(coords.x)}_${Math.round(coords.y)}`;
    const idx = stackCounts.get(locKey) ?? 0;
    stackCounts.set(locKey, idx + 1);

    const prefix = sighting.kind === 'edge_swap' ? 'Papasan' : 'Bertemu';
    const text = sighting.obscuredByBlackout
      ? `T${sighting.tick} • ? ${sighting.otherDisplayName}`
      : `T${sighting.tick} • ${prefix} ${sighting.otherDisplayName}`;
    drawSightingMarker(
      ctx,
      coords.x,
      coords.y,
      text,
      sighting.obscuredByBlackout,
      sighting.kind === 'same_node',
      idx
    );
  }

  drawLegendBar(ctx, map.width, map.height, [
    { color: '#22d3ee', label: 'Rute Pergerakanmu (T0..TN)' },
    { color: '#facc15', label: 'Titik Pertemuan / Papasan Koridor' },
    { color: '#f59e0b', label: 'Sektor Blackout (Siluet)' }
  ]);

  return canvas.encode('png');
}

/**
 * Layer 3: Evil Player Tactical Map ("Cheat Sheet" — Ephemeral)
 * Highlights Green Safe Alibi Zones (0 visitors), Crimson real route, Teammates,
 * and Red Witness Halos showing ONLY alive Good players who witnessed this Evil player.
 */
export async function renderEvilTacticalMap(
  map: MapDefinition,
  intel: EvilTacticalIntel,
  options: RenderMapOptions = {}
): Promise<Buffer> {
  const canvas = await createDimmedBaseCanvas(map, options);
  const ctx = canvas.getContext('2d');
  const nodeMap = getNodeMap(map);

  const playerLabel = options.playerDisplayName ?? intel.playerId;
  const title = `Peta Taktis Pelaku: ${playerLabel} (Malam ${intel.round})`;
  const witnessCount = intel.witnessAlerts.length;
  const safeCount = intel.safeAlibiZones.emptyNodeIds.length;
  const subtitle = `Saksi Hidup: ${witnessCount} • Zona Alibi Kosong (Hijau): ${safeCount} ruang`;
  drawHeaderBar(ctx, map.width, title, subtitle, '#f43f5e');

  // 1. GREEN SAFE ALIBI ZONES (empty corridors + empty rooms with 0 visitors)
  ctx.save();
  for (const [u, v] of intel.safeAlibiZones.emptyEdges) {
    const from = nodeMap.get(u);
    const to = nodeMap.get(v);
    if (!from || !to) continue;
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
    ctx.lineWidth = 6;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  for (const roomId of intel.safeAlibiZones.emptyNodeIds) {
    const node = nodeMap.get(roomId);
    if (!node) continue;
    const w = 158;
    const h = 72;
    ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
    drawRoundedRect(ctx, node.x - w / 2, node.y - h / 2, w, h, 12);
    ctx.fill();

    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, node.x - w / 2, node.y - h / 2, w, h, 12);
    ctx.stroke();

    drawWaypointTag(ctx, node, 'ALIBI AMAN (KOSONG)', '#065f46', '#a7f3d0', 36);
  }
  ctx.restore();

  // Active blackout overlays
  for (const nodeId of intel.activeBlackoutNodeIds) {
    const node = nodeMap.get(nodeId);
    if (node) drawBlackoutOverlay(ctx, node, 'BLACKOUT');
  }

  // 2. Teammate routes & standby pins (violet dashed)
  for (const mate of intel.teammates) {
    drawRoutePath(ctx, mate.path, nodeMap, '#c084fc', 3.5, true);
    const mateRoom = nodeMap.get(mate.standbyRoomId);
    if (mateRoom) {
      drawWaypointTag(ctx, mateRoom, `REKAN: ${mate.displayName}`, '#581c87', '#f3e8ff', 36);
    }
  }

  // 3. Killer's real route (crimson neon)
  drawRoutePath(ctx, intel.path, nodeMap, '#f43f5e', 5.5, false);
  drawTickBadgesForPath(ctx, intel.path, nodeMap, '#be123c', '#ffe4e6');

  const killWp = intel.path.waypoints.find((w) => w.kind === 'kill_site');
  if (killWp) {
    const killNode = nodeMap.get(killWp.roomId);
    if (killNode) {
      const tag = intel.killSummary?.blocked ? 'CEGAT (TERTANGKIS)' : 'LOKASI CEGAT';
      drawWaypointTag(ctx, killNode, tag, '#881337', '#fecdd3', 36);
    }
  }

  const standbyNode = nodeMap.get(intel.path.standbyRoomId);
  if (standbyNode) {
    drawWaypointTag(ctx, standbyNode, 'STANDBY ALIBI', '#9f1239', '#ffe4e6', 36);
  }

  // 4. RED WITNESS HALOS (ONLY alive Good players who actually saw this Evil player)
  const stackCounts = new Map<string, number>();
  for (const witness of intel.witnessAlerts) {
    const coords = resolveMarkerCoords(nodeMap, witness.kind, witness.nodeId, witness.edge);
    if (!coords) continue;
    const locKey = `${Math.round(coords.x)}_${Math.round(coords.y)}`;
    const idx = stackCounts.get(locKey) ?? 0;
    stackCounts.set(locKey, idx + 1);

    const tag = witness.obscuredByBlackout
      ? `SAKSI [SILUET]: ${witness.witnessDisplayName} (T${witness.tick})`
      : `SAKSI: ${witness.witnessDisplayName} (T${witness.tick})`;
    drawWitnessHalo(ctx, coords.x, coords.y, tag, idx);
  }

  drawLegendBar(ctx, map.width, map.height, [
    { color: '#f43f5e', label: 'Rute Aslimu' },
    { color: '#ef4444', label: 'Halo Saksi Merah (Melihatmu!)' },
    { color: '#10b981', label: 'Zona Alibi Aman (0 Pengunjung)' },
    { color: '#c084fc', label: 'Rekan Pelaku' }
  ]);

  return canvas.encode('png');
}
