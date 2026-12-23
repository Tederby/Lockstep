import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCanvas, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type { FloorId, MapDefinition, MapNode } from '../engine/types.js';

export const FOLIO_WIDTH = 1280;
export const FOLIO_HEIGHT = 1024;

export interface FloorPanelRect {
  floor: FloorId;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 3-Floor Composite Investigation Folio layout:
 * - Top full-width hero panel: 1F (Lantai 1 & Halaman Luar)
 * - Bottom-left panel: 2F (Lantai Dua) — aligns directly beneath 1F central-left stairs
 * - Bottom-right panel: B1F (Bawah Tanah) — aligns directly beneath 1F eastern stairs
 * Preserves the exact 1050x496 aspect ratio of all three cropped Manosaba floorplans
 * and reserves y=958..1012 for the ruled Diegetic Legend bar.
 */
export const FLOOR_PANELS: Record<FloorId, FloorPanelRect> = {
  '1F': { floor: '1F', title: 'I. Lantai Satu & Halaman', x: 40, y: 66, w: 1200, h: 567 },
  '2F': { floor: '2F', title: 'II. Lantai Dua (2F)', x: 40, y: 668, w: 588, h: 278 },
  B1F: { floor: 'B1F', title: 'III. Bawah Tanah (B1F)', x: 652, y: 668, w: 588, h: 278 }
};

export interface BaseMapOptions {
  /** Optional custom directory/override for floor assets. */
  floorAssetOverrides?: Partial<Record<FloorId, string>>;
  /** Optional custom single base path (kept for backwards compatibility). */
  baseMapPath?: string;
}

const floorImageMemo = new Map<string, Promise<Image | null>>();

function loadCachedImage(filePath: string): Promise<Image | null> {
  const abs = resolve(process.cwd(), filePath);
  const existing = floorImageMemo.get(abs);
  if (existing) return existing;
  if (!existsSync(abs)) return Promise.resolve(null);
  const promise = loadImage(abs).catch(() => {
    floorImageMemo.delete(abs);
    return null;
  });
  floorImageMemo.set(abs, promise);
  return promise;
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

export interface RectBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Deterministic 2D bounding-box collision resolver so room names, tick stamps,
 * stair labels, PFP captions, blackout captions, and TKP labels NEVER overlap.
 */
export class LabelPlacer {
  private readonly boxes: RectBox[] = [];

  public reserve(box: RectBox): void {
    this.boxes.push(box);
  }

  public reserveCircle(cx: number, cy: number, radius: number, pad = 2): void {
    this.boxes.push({
      x1: cx - radius - pad,
      y1: cy - radius - pad,
      x2: cx + radius + pad,
      y2: cy + radius + pad
    });
  }

  public placeCircleAvoidingBoxes(
    cx: number,
    cy: number,
    radius: number,
    pad = 2
  ): { x: number; y: number } {
    const makeBox = (x: number, y: number): RectBox => ({
      x1: x - radius - pad,
      y1: y - radius - pad,
      x2: x + radius + pad,
      y2: y + radius + pad
    });

    const dy = radius + 8;
    const dx = radius + 10;
    const offsets: Array<[number, number]> = [
      [0, 0],
      [0, dy],
      [0, -dy],
      [dx, 0],
      [-dx, 0],
      [dx, dy],
      [-dx, dy],
      [dx, -dy],
      [-dx, -dy],
      [0, dy * 2],
      [0, -dy * 2],
      [dx * 2, 0],
      [-dx * 2, 0],
      [dx * 1.5, dy * 1.5],
      [-dx * 1.5, dy * 1.5],
      [dx * 1.5, -dy * 1.5],
      [-dx * 1.5, -dy * 1.5]
    ];

    for (const [ox, oy] of offsets) {
      const nx = cx + ox;
      const ny = cy + oy;
      const box = makeBox(nx, ny);
      if (box.x1 < 24 || box.x2 > FOLIO_WIDTH - 24 || box.y1 < 52 || box.y2 > 948) {
        continue;
      }
      if (!this.collides(box)) {
        this.boxes.push(box);
        return { x: nx, y: ny };
      }
    }

    const fallback = makeBox(cx, cy);
    this.boxes.push(fallback);
    return { x: cx, y: cy };
  }

  /**
   * Places an atomic visual unit (e.g., PFP circle + tightly-attached nickname right beneath it)
   * as a single indivisible bounding box so the name NEVER detaches from its circle.
   * When `preferBounds` (a room's projected interior bounds) is provided, attempts positions
   * strictly inside the room first before falling back to nearby unobstructed spots.
   */
  public placeUnitAvoidingBoxes(
    cx: number,
    cy: number,
    halfW: number,
    topH: number,
    bottomH: number,
    pad = 2,
    preferBounds?: RectBox
  ): { x: number; y: number } {
    const makeBox = (x: number, y: number): RectBox => ({
      x1: x - halfW - pad,
      y1: y - topH - pad,
      x2: x + halfW + pad,
      y2: y + bottomH + pad
    });

    const clampToBounds = (x: number, y: number, b: RectBox): { x: number; y: number } => {
      const minX = b.x1 + halfW + 2;
      const maxX = b.x2 - halfW - 2;
      const minY = b.y1 + topH + 2;
      const maxY = b.y2 - bottomH - 2;
      return {
        x: minX <= maxX ? Math.max(minX, Math.min(maxX, x)) : (b.x1 + b.x2) / 2,
        y: minY <= maxY ? Math.max(minY, Math.min(maxY, y)) : (b.y1 + b.y2) / 2
      };
    };

    const stepX = Math.max(18, halfW + 8);
    const stepY = Math.max(18, Math.round((topH + bottomH) * 0.58));
    const offsets: Array<[number, number]> = [
      [0, 0],
      [0, stepY],
      [0, -stepY],
      [stepX, 0],
      [-stepX, 0],
      [stepX, stepY],
      [-stepX, stepY],
      [stepX, -stepY],
      [-stepX, -stepY],
      [0, stepY * 2],
      [0, -stepY * 2],
      [stepX * 2, 0],
      [-stepX * 2, 0],
      [stepX * 1.5, stepY * 1.5],
      [-stepX * 1.5, stepY * 1.5],
      [stepX * 1.5, -stepY * 1.5],
      [-stepX * 1.5, -stepY * 1.5]
    ];

    const fitsFolio = (box: RectBox): boolean =>
      box.x1 >= 24 && box.x2 <= FOLIO_WIDTH - 24 && box.y1 >= 52 && box.y2 <= 950;

    if (preferBounds) {
      const anchor = clampToBounds(cx, cy, preferBounds);
      for (const [ox, oy] of offsets) {
        const nx = anchor.x + ox;
        const ny = anchor.y + oy;
        const box = makeBox(nx, ny);
        if (
          box.x1 < preferBounds.x1 - 4 ||
          box.x2 > preferBounds.x2 + 4 ||
          box.y1 < preferBounds.y1 - 4 ||
          box.y2 > preferBounds.y2 + 4
        ) {
          continue;
        }
        if (fitsFolio(box) && !this.collides(box)) {
          this.boxes.push(box);
          return { x: nx, y: ny };
        }
      }
    }

    const baseAnchor = preferBounds ? clampToBounds(cx, cy, preferBounds) : { x: cx, y: cy };
    for (const [ox, oy] of offsets) {
      const nx = baseAnchor.x + ox;
      const ny = baseAnchor.y + oy;
      const box = makeBox(nx, ny);
      if (!fitsFolio(box)) continue;
      if (!this.collides(box)) {
        this.boxes.push(box);
        return { x: nx, y: ny };
      }
    }

    const fallback = makeBox(baseAnchor.x, baseAnchor.y);
    this.boxes.push(fallback);
    return baseAnchor;
  }

  private collides(candidate: RectBox): boolean {
    for (const b of this.boxes) {
      if (
        candidate.x1 < b.x2 &&
        candidate.x2 > b.x1 &&
        candidate.y1 < b.y2 &&
        candidate.y2 > b.y1
      ) {
        return true;
      }
    }
    return false;
  }

  public place(
    cx: number,
    cy: number,
    w: number,
    h: number,
    align: SKRSContext2D['textAlign'] = 'center',
    pad = 3
  ): { x: number; y: number } {
    const makeBox = (x: number, y: number): RectBox => {
      const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
      return {
        x1: left - pad,
        y1: y - h / 2 - pad,
        x2: left + w + pad,
        y2: y + h / 2 + pad
      };
    };

    const offsets: Array<[number, number]> = [
      [0, 0],
      [0, -(h + 6)],
      [0, h + 6],
      [w * 0.45 + 10, 0],
      [-(w * 0.45 + 10), 0],
      [w * 0.4 + 8, -(h + 5)],
      [-(w * 0.4 + 8), -(h + 5)],
      [w * 0.4 + 8, h + 5],
      [-(w * 0.4 + 8), h + 5],
      [0, -(h * 2 + 12)],
      [0, h * 2 + 12],
      [w * 0.8 + 14, -(h + 6)],
      [-(w * 0.8 + 14), -(h + 6)]
    ];

    for (const [dx, dy] of offsets) {
      const nx = cx + dx;
      const ny = cy + dy;
      const box = makeBox(nx, ny);
      if (box.x1 < 24 || box.x2 > FOLIO_WIDTH - 24 || box.y1 < 18 || box.y2 > 952) {
        continue;
      }
      if (!this.collides(box)) {
        this.boxes.push(box);
        return { x: nx, y: ny };
      }
    }

    const fallback = makeBox(cx, cy);
    this.boxes.push(fallback);
    return { x: cx, y: cy };
  }
}

/**
 * Draws soft feathered parchment-toned serif text directly onto the paper (zero boxed pills),
 * optionally resolving 2D label collisions via `LabelPlacer`.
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
    placer?: LabelPlacer;
    fontSizeHint?: number;
  }
): { x: number; y: number } {
  ctx.save();
  ctx.font = options.font;
  const align = options.align ?? 'center';
  let tx = x;
  let ty = y;

  if (options.placer) {
    const measuredW = ctx.measureText(text).width;
    const h = (options.fontSizeHint ?? 12) + 3;
    const placed = options.placer.place(x, y, measuredW, h, align);
    tx = placed.x;
    ty = placed.y;
  }

  ctx.globalAlpha = options.alpha ?? 0.92;
  ctx.textAlign = align;
  ctx.textBaseline = options.baseline ?? 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4.2;
  ctx.strokeStyle = options.haloColor ?? 'rgba(218, 208, 196, 0.92)';
  ctx.strokeText(text, tx, ty);
  ctx.fillStyle = options.color ?? '#221b17';
  ctx.fillText(text, tx, ty);
  ctx.restore();
  return { x: tx, y: ty };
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
 * drawn serif room labels (not burned into the base floorplan images) and a pre-seeded
 * `LabelPlacer` so downstream overlays never collide with room titles.
 */
export async function createDiegeticFolioCanvas(
  map: MapDefinition,
  options: BaseMapOptions = {}
): Promise<{ canvas: Canvas; placer: LabelPlacer }> {
  const canvas = createCanvas(FOLIO_WIDTH, FOLIO_HEIGHT);
  const ctx = canvas.getContext('2d');
  const placer = new LabelPlacer();

  drawParchmentBackground(ctx);

  const panels: FloorPanelRect[] = [FLOOR_PANELS['1F'], FLOOR_PANELS['2F'], FLOOR_PANELS['B1F']];

  for (const panel of panels) {
    const assetPath =
      options.floorAssetOverrides?.[panel.floor] ?? map.floorAssets?.[panel.floor];
    const img = assetPath ? await loadCachedImage(assetPath) : null;

    if (img) {
      ctx.drawImage(img, panel.x, panel.y, panel.w, panel.h);
    } else {
      drawFallbackFloorSketch(ctx, map, panel);
    }

    ctx.save();
    ctx.strokeStyle = 'rgba(58, 45, 36, 0.58)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(panel.x, panel.y, panel.w, panel.h);
    ctx.restore();

    drawDiegeticText(ctx, panel.title, panel.x + 2, panel.y - 12, {
      font: 'italic bold 14px Georgia, "Times New Roman", serif',
      color: '#3b2d23',
      haloColor: 'rgba(205, 195, 184, 0.7)',
      align: 'left',
      placer,
      fontSizeHint: 14
    });
  }

  return { canvas, placer };
}

/**
 * Layer 3 helper: draws all 24 selectable room serif names ABOVE special-event
 * room washes and route polylines so routes always pass cleanly behind text.
 */
export function drawRoomLabels(
  ctx: SKRSContext2D,
  map: MapDefinition,
  placer: LabelPlacer
): void {
  for (const node of map.nodes) {
    if (node.selectable === false) continue;
    const [ox, oy] = node.labelOffset ?? [0, 0];
    const pos = projectToFolio(map, node.floor, node.x + ox, node.y + oy);
    const fontSize = node.floor === '1F' ? 12 : 10;
    drawDiegeticText(ctx, node.shortLabel, pos.x, pos.y, {
      font: `bold ${fontSize}px Georgia, "Times New Roman", serif`,
      color: node.isOutdoor ? '#4a3a2c' : '#261e19',
      haloColor: 'rgba(218, 208, 196, 0.92)',
      alpha: 0.86,
      placer,
      fontSizeHint: fontSize
    });
  }
}
