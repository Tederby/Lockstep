import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCanvas, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type { FloorId, MapDefinition, MapNode } from '../engine/types.js';

export const FOLIO_WIDTH = 1280;
export const FOLIO_HEIGHT = 968;

export interface FloorPanelRect {
  floor: FloorId;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 3-Floor Composite Investigation Folio layout (Option B):
 * - Top full-width hero panel: 1F (Lantai 1 & Halaman Luar)
 * - Bottom-left panel: B1F (Bawah Tanah)
 * - Bottom-right panel: 2F (Lantai 2)
 * Preserves the exact 1050x496 aspect ratio of all three cropped Manosaba floorplans.
 */
export const FLOOR_PANELS: Record<FloorId, FloorPanelRect> = {
  '1F': { floor: '1F', title: 'I. Lantai Satu & Halaman', x: 40, y: 66, w: 1200, h: 567 },
  B1F: { floor: 'B1F', title: 'II. Bawah Tanah (B1F)', x: 40, y: 668, w: 588, h: 278 },
  '2F': { floor: '2F', title: 'III. Lantai Dua (2F)', x: 652, y: 668, w: 588, h: 278 }
};

export interface BaseMapOptions {
  /** Optional custom directory/override for floor assets. */
  floorAssetOverrides?: Partial<Record<FloorId, string>>;
  /** Optional custom single base path (kept for backwards compatibility). */
  baseMapPath?: string;
}

const floorImageMemo = new Map<string, Image>();

async function loadCachedImage(filePath: string): Promise<Image | null> {
  const abs = resolve(process.cwd(), filePath);
  const existing = floorImageMemo.get(abs);
  if (existing) return existing;
  if (!existsSync(abs)) return null;
  const img = await loadImage(abs);
  floorImageMemo.set(abs, img);
  return img;
}

/**
 * Projects floor-local coordinates (from the 1050x496 cropped asset) onto the 1280x968 folio.
 */
export function projectToFolio(
  map: MapDefinition,
  floor: FloorId,
  localX: number,
  localY: number
): { x: number; y: number; scale: number } {
  const panel = FLOOR_PANELS[floor];
  const sx = panel.w / map.width;
  const sy = panel.h / map.height;
  return {
    x: panel.x + localX * sx,
    y: panel.y + localY * sy,
    scale: (sx + sy) / 2
  };
}

/**
 * Draws soft feathered parchment-toned serif text directly onto the paper (zero boxed pills).
 */
export function drawDiegeticText(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  options: {
    font: string;
    color?: string;
    haloColor?: string;
    align?: SKRSContext2D['textAlign'];
    baseline?: SKRSContext2D['textBaseline'];
    alpha?: number;
  }
): void {
  ctx.save();
  ctx.globalAlpha = options.alpha ?? 0.92;
  ctx.font = options.font;
  ctx.textAlign = options.align ?? 'center';
  ctx.textBaseline = options.baseline ?? 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = options.haloColor ?? 'rgba(218, 208, 196, 0.85)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = options.color ?? '#221b17';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawParchmentBackground(ctx: SKRSContext2D): void {
  // Warm aged Manosaba parchment sheet matching the exact hue of the cropped floorplans
  const grad = ctx.createRadialGradient(
    FOLIO_WIDTH * 0.5,
    FOLIO_HEIGHT * 0.48,
    120,
    FOLIO_WIDTH * 0.5,
    FOLIO_HEIGHT * 0.5,
    FOLIO_WIDTH * 0.72
  );
  grad.addColorStop(0, '#c2b8ae');
  grad.addColorStop(0.7, '#b4a99e');
  grad.addColorStop(1, '#988c80');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, FOLIO_WIDTH, FOLIO_HEIGHT);

  // Subtle vertical book-fold shadow along center spine
  const spine = ctx.createLinearGradient(FOLIO_WIDTH * 0.5 - 24, 0, FOLIO_WIDTH * 0.5 + 24, 0);
  spine.addColorStop(0, 'rgba(28, 22, 18, 0)');
  spine.addColorStop(0.5, 'rgba(28, 22, 18, 0.14)');
  spine.addColorStop(1, 'rgba(28, 22, 18, 0)');
  ctx.fillStyle = spine;
  ctx.fillRect(FOLIO_WIDTH * 0.5 - 24, 0, 48, FOLIO_HEIGHT);

  // Delicate double-ink folio border frame (charcoal/sepia)
  ctx.save();
  ctx.strokeStyle = 'rgba(62, 48, 38, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(16, 14, FOLIO_WIDTH - 32, FOLIO_HEIGHT - 28);
  ctx.strokeStyle = 'rgba(62, 48, 38, 0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(21, 19, FOLIO_WIDTH - 42, FOLIO_HEIGHT - 38);
  ctx.restore();
}

function drawFallbackFloorSketch(
  ctx: SKRSContext2D,
  map: MapDefinition,
  panel: FloorPanelRect
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(182, 171, 160, 0.65)';
  ctx.fillRect(panel.x, panel.y, panel.w, panel.h);

  const floorNodes = map.nodes.filter((n) => n.floor === panel.floor);
  const byId = new Map<string, MapNode>(floorNodes.map((n) => [n.id, n]));

  ctx.strokeStyle = 'rgba(72, 56, 44, 0.45)';
  ctx.lineWidth = 2;
  for (const edge of map.edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    const pa = projectToFolio(map, panel.floor, a.x, a.y);
    const pb = projectToFolio(map, panel.floor, b.x, b.y);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    for (const [wx, wy] of edge.waypoints ?? []) {
      const pw = projectToFolio(map, panel.floor, wx, wy);
      ctx.lineTo(pw.x, pw.y);
    }
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Builds the 3-floor composite Manosaba aged-parchment dossier canvas with dynamically
 * drawn serif room labels (not burned into the base floorplan images).
 */
export async function createDiegeticFolioCanvas(
  map: MapDefinition,
  options: BaseMapOptions = {}
): Promise<Canvas> {
  const canvas = createCanvas(FOLIO_WIDTH, FOLIO_HEIGHT);
  const ctx = canvas.getContext('2d');

  drawParchmentBackground(ctx);

  const panels: FloorPanelRect[] = [FLOOR_PANELS['1F'], FLOOR_PANELS['B1F'], FLOOR_PANELS['2F']];

  for (const panel of panels) {
    const assetPath =
      options.floorAssetOverrides?.[panel.floor] ?? map.floorAssets?.[panel.floor];
    const img = assetPath ? await loadCachedImage(assetPath) : null;

    if (img) {
      ctx.drawImage(img, panel.x, panel.y, panel.w, panel.h);
    } else {
      drawFallbackFloorSketch(ctx, map, panel);
    }

    // Thin sepia ink frame around each floorplan plate
    ctx.save();
    ctx.strokeStyle = 'rgba(58, 45, 36, 0.58)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(panel.x, panel.y, panel.w, panel.h);
    ctx.restore();

    // Etched classic serif floor caption right above the plate (no pill / no dark bar)
    drawDiegeticText(ctx, panel.title, panel.x + 2, panel.y - 12, {
      font: 'italic bold 14px Georgia, "Times New Roman", serif',
      color: '#3b2d23',
      haloColor: 'rgba(205, 195, 184, 0.7)',
      align: 'left'
    });
  }

  // Dynamically draw clean serif room labels (code-rendered over textless Manosaba assets)
  for (const node of map.nodes) {
    if (node.selectable === false) continue;
    const pos = projectToFolio(map, node.floor, node.x, node.y);
    const fontSize = node.floor === '1F' ? 13 : 11;
    drawDiegeticText(ctx, node.shortLabel, pos.x, pos.y + (node.floor === '1F' ? 1 : 0), {
      font: `bold ${fontSize}px Georgia, "Times New Roman", serif`,
      color: node.isOutdoor ? '#4a3a2c' : '#261e19',
      haloColor: 'rgba(210, 200, 188, 0.85)',
      alpha: 0.82
    });
  }

  return canvas;
}
