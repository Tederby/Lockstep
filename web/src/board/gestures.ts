/**
 * Pan, pinch-to-zoom, zoom button controls, and mobile portrait `focusOn(x)`
 * for the interactive map stage, suppressing room clicks after drag gestures.
 */
export class MapStageGestures {
  public zoom = 1;
  public panX = 0;
  public panY = 0;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private gesture: {
    x: number;
    y: number;
    dist: number;
    panX: number;
    panY: number;
    zoom: number;
  } | null = null;
  private suppressClick = false;

  constructor(
    private readonly stageEl: HTMLElement,
    private readonly transformEl: HTMLElement
  ) {
    this.bindEvents();
  }

  public isDragging(): boolean {
    return this.pointers.size > 0;
  }

  public applyTransform(): void {
    this.transformEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
  }

  public zoomIn(): void {
    this.zoom = Math.min(3, Number((this.zoom + 0.25).toFixed(2)));
    this.applyTransform();
  }

  public zoomOut(): void {
    this.zoom = Math.max(0.85, Number((this.zoom - 0.25).toFixed(2)));
    if (this.zoom <= 1) {
      this.panX = 0;
      this.panY = 0;
    }
    this.applyTransform();
  }

  public reset(): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyTransform();
  }

  public focusOnX(mapX: number): void {
    const maxPan = Math.max(0, (this.transformEl.offsetWidth * this.zoom - this.stageEl.clientWidth) / 2);
    this.panX = Math.max(
      -maxPan,
      Math.min(maxPan, (0.5 - mapX / 1050) * this.transformEl.offsetWidth * this.zoom)
    );
    this.panY = 0;
    this.applyTransform();
  }

  private startGesture(): void {
    const pts = [...this.pointers.values()];
    if (pts.length === 0) {
      this.gesture = null;
      this.transformEl.classList.remove('dragging');
      return;
    }
    const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
    const cy = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
    const dist =
      pts.length > 1 ? Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) : 0;
    this.gesture = {
      x: cx,
      y: cy,
      dist,
      panX: this.panX,
      panY: this.panY,
      zoom: this.zoom
    };
  }

  private bindEvents(): void {
    this.stageEl.addEventListener('pointerdown', (e) => {
      if (this.pointers.size === 0) this.suppressClick = false;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.startGesture();
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId) || !this.gesture) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts = [...this.pointers.values()];
      const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
      const cy = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;

      if (pts.length === 1 && !this.suppressClick && Math.hypot(cx - this.gesture.x, cy - this.gesture.y) < 8) {
        return;
      }
      this.suppressClick = true;
      this.transformEl.classList.add('dragging');

      if (pts.length > 1 && this.gesture.dist > 0) {
        const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        this.zoom = Math.min(3, Math.max(0.5, (this.gesture.zoom * d) / this.gesture.dist));
      }
      this.panX = this.gesture.panX + (cx - this.gesture.x);
      this.panY = this.gesture.panY + (cy - this.gesture.y);
      this.applyTransform();
    });

    const endPointer = (e: PointerEvent) => {
      if (this.pointers.delete(e.pointerId)) {
        this.startGesture();
      }
    };
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    this.stageEl.addEventListener(
      'click',
      (e) => {
        if (this.suppressClick) {
          e.stopPropagation();
        }
        this.suppressClick = false;
      },
      true
    );
  }
}
