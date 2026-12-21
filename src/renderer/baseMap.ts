import { existsSync } from 'node:fs';
import { createCanvas, loadImage, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { MapDefinition } from '../engine/types.js';
import { getNodeMap } from '../engine/graph.js';

export interface BaseMapOptions {
  baseMapPath?: string;
  dimAlpha?: number;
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

/**
 * Generates a crisp dark-blueprint Prison Manor floorplan matching the JSON topology
 * when a custom base PNG is not provided, then applies a ~35% darkening layer
 * so neon vector overlays remain readable on mobile screens.
 */
export async function createDimmedBaseCanvas(
  map: MapDefinition,
  options: BaseMapOptions = {}
): Promise<Canvas> {
  const { baseMapPath, dimAlpha = 0.35 } = options;
  const canvas = createCanvas(map.width, map.height);
  const ctx = canvas.getContext('2d');

  if (baseMapPath && existsSync(baseMapPath)) {
    const img = await loadImage(baseMapPath);
    ctx.drawImage(img, 0, 0, map.width, map.height);
    // Apply ~35% dim overlay for high neon contrast
    ctx.fillStyle = `rgba(7, 11, 20, ${dimAlpha})`;
    ctx.fillRect(0, 0, map.width, map.height);
    return canvas;
  }

  // Programmatic Dark-Blueprint Prison Manor Fallback
  const grad = ctx.createRadialGradient(
    map.width * 0.5,
    map.height * 0.5,
    80,
    map.width * 0.5,
    map.height * 0.5,
    map.width * 0.65
  );
  grad.addColorStop(0, '#131d33');
  grad.addColorStop(1, '#090e1a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, map.width, map.height);

  // Blueprint grid
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.065)';
  ctx.lineWidth = 1;
  const gridStep = 40;
  for (let x = 0; x <= map.width; x += gridStep) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, map.height);
    ctx.stroke();
  }
  for (let y = 0; y <= map.height; y += gridStep) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(map.width, y);
    ctx.stroke();
  }

  // Outer Manor perimeter frame
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 48, 76, map.width - 96, map.height - 144, 18);
  ctx.stroke();

  // Corridors (double-lined architectural hallways along every map edge)
  const nodeMap = getNodeMap(map);
  for (const edge of map.edges) {
    const from = nodeMap.get(edge.from);
    const to = nodeMap.get(edge.to);
    if (!from || !to) continue;

    // Outer corridor casing
    ctx.strokeStyle = 'rgba(71, 85, 105, 0.52)';
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();

    // Inner corridor floor
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();

    // Subtle blueprint centerline
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Room plates
  const roomW = 148;
  const roomH = 62;
  for (const node of map.nodes) {
    const x = node.x - roomW / 2;
    const y = node.y - roomH / 2;

    ctx.fillStyle = node.isChokepoint ? '#18243d' : '#111a2e';
    drawRoundedRect(ctx, x, y, roomW, roomH, 10);
    ctx.fill();

    ctx.strokeStyle = node.isChokepoint
      ? 'rgba(56, 189, 248, 0.55)'
      : 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = node.isChokepoint ? 2.5 : 1.75;
    drawRoundedRect(ctx, x, y, roomW, roomH, 10);
    ctx.stroke();

    // Room label
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(node.name, node.x, node.y - 7);

    // Wing subtitle
    ctx.fillStyle = node.isChokepoint ? '#7dd3fc' : '#94a3b8';
    ctx.font = '11px sans-serif';
    const sub = node.isChokepoint ? `${node.wing} • Persimpangan` : node.wing;
    ctx.fillText(sub, node.x, node.y + 13);
  }

  // Apply ~35% dim veil over the base schematic so active neon paths pop sharply on mobile
  ctx.fillStyle = `rgba(6, 10, 18, ${dimAlpha})`;
  ctx.fillRect(0, 0, map.width, map.height);

  return canvas;
}
