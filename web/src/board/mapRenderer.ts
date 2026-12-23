import { boardSfx } from '../audio/sfx';
import type {
  FloorId,
  RoomGimmickDef,
  WebDetectedActorSpan,
  WebLastSeenTrail,
  WebPlaybackTimeline,
  WebSessionSnapshot,
  WebVisibilityTier,
  WebVisibleKeyframe
} from '../types/protocol';
import {
  buildActorPolylineTimeline,
  sampleActorPoseAt,
  type ClientMapIndex
} from './graph';

const SVG_NS = 'http://www.w3.org/2000/svg';

const FLOOR_IMAGE_FILES: Record<FloorId, string> = {
  '1F': 'assets/maps/1f.png',
  '2F': 'assets/maps/2f.png',
  B1F: 'assets/maps/b1f.png'
};

const GIMMICK_ICONS: Record<string, string> = {
  vote_box: '⚖',
  traffic_archive: '◈',
  clinic_ward: '✚',
  incinerator_furnace: '🜂',
  sensor_b1f: '◎',
  sensor_1f: '◎',
  sector_breaker_west: '⚡',
  sector_breaker_north: '⚡'
};

export interface BoardRenderState {
  snapshot: WebSessionSnapshot;
  activeFloor: FloorId;
  selectedRoomId: string | null;
  previewPath: string[];
  lastPlayerPath: string[];
  lastSeenTrails: WebLastSeenTrail[];
  showTrails: boolean;
  isPlayingBack: boolean;
}

interface MountedPlaybackSpan {
  span: WebDetectedActorSpan;
  root: SVGGElement;
  expG: SVGGElement;
  doorG: SVGGElement;
  wallG: SVGGElement;
  lastVis: WebVisibilityTier | 'hidden';
}

function sampleSpanAt(span: WebDetectedActorSpan, u: number): WebVisibleKeyframe | null {
  const kfs = span.keyframes;
  if (kfs.length === 0) return null;
  const first = kfs[0]!;
  const last = kfs[kfs.length - 1]!;
  if (u < first.u - 0.001 || u > last.u + 0.001) return null;
  if (kfs.length === 1 || u <= first.u) return first;
  if (u >= last.u) return last;

  let hi = 1;
  while (hi < kfs.length - 1 && kfs[hi]!.u < u) hi += 1;
  const a = kfs[hi - 1]!;
  const b = kfs[hi]!;
  const denom = b.u - a.u;
  const t = denom > 0 ? Math.max(0, Math.min(1, (u - a.u) / denom)) : 0;

  if (a.floor !== b.floor) {
    return t < 0.5 ? a : b;
  }

  return {
    u,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    floor: a.floor,
    tier: t < 0.5 ? a.tier : b.tier,
    nodeId: t < 0.5 ? a.nodeId : b.nodeId,
    dirX: a.dirX + (b.dirX - a.dirX) * t,
    dirY: a.dirY + (b.dirY - a.dirY) * t,
    moving: a.moving || b.moving,
    nextRoomLabel: b.nextRoomLabel ?? a.nextRoomLabel
  };
}

export class InteractiveMapRenderer {
  private readonly gimmickByRoom = new Map<string, RoomGimmickDef>();
  private rafId: number | null = null;

  constructor(
    private readonly index: ClientMapIndex,
    gimmicks: readonly RoomGimmickDef[],
    private readonly floorImgEl: HTMLImageElement,
    private readonly svgEl: SVGSVGElement,
    private readonly onSelectRoom: (roomId: string) => void,
    private readonly assetBaseUrl = '.'
  ) {
    for (const g of gimmicks) {
      this.gimmickByRoom.set(g.roomId, g);
    }
  }

  public stopPlayback(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public renderStatic(view: BoardRenderState): void {
    const floor = view.activeFloor;
    const base = this.assetBaseUrl.replace(/\/+$/, '');
    const expectedSrc = `${base}/${FLOOR_IMAGE_FILES[floor]}`;
    if (this.floorImgEl.getAttribute('data-floor') !== floor) {
      this.floorImgEl.setAttribute('data-floor', floor);
      this.floorImgEl.src = expectedSrc;
    }

    this.svgEl.innerHTML = '';

    const { snapshot } = view;
    const isDevil = snapshot.self.role === 'devil';
    const blackoutSet = new Set(snapshot.activeBlackoutNodeIds);
    const corpseRooms = new Set(snapshot.discoveredCorpses.map((c) => c.roomId));
    const taskHighlightRooms = new Set<string>();
    if (snapshot.self.currentTask && !snapshot.self.currentTask.completed) {
      taskHighlightRooms.add(snapshot.self.currentTask.roomId);
    }
    if (isDevil && snapshot.self.devilIntel) {
      for (const rid of snapshot.self.devilIntel.highRiskTaskRoomIds) {
        taskHighlightRooms.add(rid);
      }
    }

    const floorNodes = this.index.map.nodes.filter((n) => n.floor === floor);

    // Layer 1: Clickable selectable rooms
    for (const n of floorNodes) {
      if (n.selectable === false) continue;
      const isCurrent = n.id === snapshot.self.currentRoomId;
      const isSelected = n.id === view.selectedRoomId;
      const isBlackout = blackoutSet.has(n.id);

      let shape: SVGElement;
      if (n.roomPolygon && n.roomPolygon.length >= 3) {
        shape = document.createElementNS(SVG_NS, 'polygon');
        shape.setAttribute('points', n.roomPolygon.map((p) => `${p[0]},${p[1]}`).join(' '));
      } else if (n.roomBounds && n.roomBounds.length === 4) {
        const [x1, y1, x2, y2] = n.roomBounds;
        shape = document.createElementNS(SVG_NS, 'rect');
        shape.setAttribute('x', String(x1));
        shape.setAttribute('y', String(y1));
        shape.setAttribute('width', String(x2 - x1));
        shape.setAttribute('height', String(y2 - y1));
        shape.setAttribute('rx', '5');
      } else {
        shape = document.createElementNS(SVG_NS, 'circle');
        shape.setAttribute('cx', String(n.x));
        shape.setAttribute('cy', String(n.y));
        shape.setAttribute('r', '26');
      }

      const classes = ['room-shape'];
      if (isBlackout) classes.push('blackout-room');
      else if (isSelected) classes.push('selected-room');
      else if (isCurrent) classes.push('current-room');
      shape.setAttribute('class', classes.join(' '));
      shape.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onSelectRoom(n.id);
      });
      this.svgEl.appendChild(shape);

      if (taskHighlightRooms.has(n.id)) {
        const ring = document.createElementNS(SVG_NS, 'circle');
        ring.setAttribute('cx', String(n.x));
        ring.setAttribute('cy', String(n.y));
        ring.setAttribute('r', '22');
        ring.setAttribute('fill', 'none');
        ring.setAttribute('stroke', isDevil ? '#a82a2a' : '#946b2d');
        ring.setAttribute('stroke-width', '2.2');
        ring.setAttribute('stroke-dasharray', '5 4');
        ring.setAttribute('pointer-events', 'none');
        this.svgEl.appendChild(ring);
      }

      if (corpseRooms.has(n.id)) {
        const mark = document.createElementNS(SVG_NS, 'text');
        mark.setAttribute('x', String(n.x));
        mark.setAttribute('y', String(n.y - 16));
        mark.setAttribute('text-anchor', 'middle');
        mark.setAttribute('font-size', '14');
        mark.setAttribute('pointer-events', 'none');
        mark.textContent = '🩸';
        this.svgEl.appendChild(mark);
      }
    }

    // Layer 2: Active BFS route preview
    if (view.previewPath.length > 1) {
      this.drawRoutePolyline(view.previewPath, floor, view.isPlayingBack);
      const destNode = this.index.nodeMap.get(view.previewPath[view.previewPath.length - 1]!);
      if (destNode && destNode.floor === floor && destNode.id !== snapshot.self.currentRoomId) {
        const pin = document.createElementNS(SVG_NS, 'g');
        pin.setAttribute('pointer-events', 'none');
        const outer = document.createElementNS(SVG_NS, 'circle');
        outer.setAttribute('cx', String(destNode.x));
        outer.setAttribute('cy', String(destNode.y));
        outer.setAttribute('r', '11');
        outer.setAttribute('fill', '#8b2323');
        outer.setAttribute('stroke', '#f6ecd7');
        outer.setAttribute('stroke-width', '2.5');
        pin.appendChild(outer);

        const inner = document.createElementNS(SVG_NS, 'circle');
        inner.setAttribute('cx', String(destNode.x));
        inner.setAttribute('cy', String(destNode.y));
        inner.setAttribute('r', '3.5');
        inner.setAttribute('fill', '#f6ecd7');
        pin.appendChild(inner);
        this.svgEl.appendChild(pin);
      }
    }

    // Layer 3: Room Labels
    for (const n of floorNodes) {
      if (n.selectable === false) continue;
      const isBlackout = blackoutSet.has(n.id);
      const gimmick = this.gimmickByRoom.get(n.id);
      const icon = gimmick ? GIMMICK_ICONS[gimmick.id] ?? '✦' : '';
      const [ox, oy] = n.labelOffset ?? [0, 0];
      const lx = n.x + ox * 0.45;
      const ly = n.y + (oy ? Math.sign(oy) * Math.min(Math.abs(oy) * 0.45, 28) : 24);

      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', String(lx));
      text.setAttribute('y', String(ly));
      text.setAttribute('class', 'room-label' + (isBlackout ? ' blackout-text' : ''));
      text.textContent = (icon ? `${icon} ` : '') + n.shortLabel;
      this.svgEl.appendChild(text);
    }

    // Layer 3.5: Persistent Last-Seen Trail Overlay (between steps)
    if (!view.isPlayingBack && view.showTrails) {
      if (view.lastPlayerPath.length > 1) {
        this.drawBreadcrumbPolyline(view.lastPlayerPath, floor);
      }
      const floorTrails = view.lastSeenTrails.filter((t) => t.floor === floor);
      if (floorTrails.length > 0) {
        this.drawLastSeenTrails(floorTrails);
      }
    }

    // Layer 4: Static pieces (roommates + viewer wax-seal piece) when not playing back
    if (!view.isPlayingBack) {
      const pNode = this.index.nodeMap.get(snapshot.self.currentRoomId);
      if (pNode && pNode.floor === floor) {
        snapshot.self.visibleRoommates.forEach((mate, idx) => {
          const angle = idx * 1.1 - 0.5;
          const bx = pNode.x + Math.cos(angle) * 34;
          const by = pNode.y + Math.sin(angle) * 24;
          const g = document.createElementNS(SVG_NS, 'g');
          g.setAttribute('pointer-events', 'none');

          const circ = document.createElementNS(SVG_NS, 'circle');
          circ.setAttribute('cx', String(bx));
          circ.setAttribute('cy', String(by));
          circ.setAttribute('r', '13');
          circ.setAttribute('fill', mate.color);
          circ.setAttribute('stroke', '#f6ecd7');
          circ.setAttribute('stroke-width', '2.2');
          g.appendChild(circ);

          const ini = document.createElementNS(SVG_NS, 'text');
          ini.setAttribute('x', String(bx));
          ini.setAttribute('y', String(by + 3.5));
          ini.setAttribute('text-anchor', 'middle');
          ini.setAttribute('font-size', '9.5');
          ini.setAttribute('font-weight', '700');
          ini.setAttribute('fill', '#fbf2e1');
          ini.textContent = mate.initials;
          g.appendChild(ini);

          const nm = document.createElementNS(SVG_NS, 'text');
          nm.setAttribute('x', String(bx));
          nm.setAttribute('y', String(by - 16));
          nm.setAttribute('class', 'room-label');
          nm.textContent = mate.displayName;
          g.appendChild(nm);
          this.svgEl.appendChild(g);
        });

        // Viewer static wax-seal token + sight ring
        const piece = document.createElementNS(SVG_NS, 'g');
        piece.style.cursor = 'pointer';
        piece.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.onSelectRoom(snapshot.self.currentRoomId);
        });

        const sightRing = document.createElementNS(SVG_NS, 'circle');
        sightRing.setAttribute('cx', String(pNode.x));
        sightRing.setAttribute('cy', String(pNode.y));
        sightRing.setAttribute('r', '105');
        sightRing.setAttribute('class', 'proximity-ring' + (isDevil ? ' devil' : ''));
        piece.appendChild(sightRing);

        const halo = document.createElementNS(SVG_NS, 'circle');
        halo.setAttribute('cx', String(pNode.x));
        halo.setAttribute('cy', String(pNode.y));
        halo.setAttribute('r', '21');
        halo.setAttribute('fill', isDevil ? 'rgba(139, 35, 35, 0.24)' : 'rgba(42, 92, 82, 0.24)');
        piece.appendChild(halo);

        const body = document.createElementNS(SVG_NS, 'circle');
        body.setAttribute('cx', String(pNode.x));
        body.setAttribute('cy', String(pNode.y));
        body.setAttribute('r', '15');
        body.setAttribute('fill', isDevil ? '#8b2323' : '#2a5c52');
        body.setAttribute('stroke', '#f6ecd7');
        body.setAttribute('stroke-width', '3');
        piece.appendChild(body);

        const txt = document.createElementNS(SVG_NS, 'text');
        txt.setAttribute('x', String(pNode.x));
        txt.setAttribute('y', String(pNode.y + 4.5));
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('font-family', 'Cinzel, Georgia, serif');
        txt.setAttribute('font-size', '11');
        txt.setAttribute('font-weight', '700');
        txt.setAttribute('fill', '#fbf2e1');
        txt.textContent = snapshot.self.initials.slice(0, 2);
        piece.appendChild(txt);

        this.svgEl.appendChild(piece);
      }
    }
  }

  /**
   * 60fps requestAnimationFrame simultaneous playback driven strictly by the server-sanitized
   * `WebPlaybackTimeline`. Updates SVG `transform` and `opacity` directly with zero DOM thrashing.
   */
  public runPlayback(
    timeline: WebPlaybackTimeline,
    baseView: BoardRenderState,
    callbacks: {
      onFloorAutoSwitch: (floor: FloorId) => void;
      onPlayerMoved: (x: number, inBlackout: boolean) => void;
      onComplete: () => void;
    }
  ): void {
    this.stopPlayback();
    const isDevil = baseView.snapshot.self.role === 'devil';
    const blackoutSet = new Set(timeline.blackoutNodeIds);
    const viewerPoly = buildActorPolylineTimeline(this.index, timeline.viewerPath);
    const maxTicks = Math.max(timeline.maxTicks, viewerPoly.segments.length, 1);
    const totalDurationMs = maxTicks * Math.max(400, timeline.msPerTick);

    let currentFloor: FloorId = timeline.viewerInitialFloor;
    callbacks.onFloorAutoSwitch(currentFloor);

    const mountStage = () => {
      this.renderStatic({
        ...baseView,
        activeFloor: currentFloor,
        previewPath: timeline.viewerPath,
        isPlayingBack: true
      });
      return this.mountLiveActors(timeline, isDevil, baseView.snapshot.self.initials);
    };

    let mounted = mountStage();
    let startTime: number | null = null;
    let lastSoundTick = -1;

    const frame = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / totalDurationMs);
      const u = progress * maxTicks;

      const pPose = sampleActorPoseAt(this.index, viewerPoly, u);
      const curTick = Math.floor(u);
      if (curTick > lastSoundTick && pPose.moving) {
        lastSoundTick = curTick;
        boardSfx.step();
      }

      if (pPose.floor !== currentFloor) {
        currentFloor = pPose.floor;
        callbacks.onFloorAutoSwitch(currentFloor);
        mounted = mountStage();
      }

      callbacks.onPlayerMoved(pPose.x, blackoutSet.has(pPose.nodeId));
      mounted.playerGroup.setAttribute(
        'transform',
        `translate(${pPose.x.toFixed(1)}, ${pPose.y.toFixed(1)})`
      );

      for (const item of mounted.spans) {
        const kf = sampleSpanAt(item.span, u);
        if (!kf || kf.floor !== currentFloor) {
          item.expG.style.opacity = '0';
          item.doorG.style.opacity = '0';
          item.wallG.style.opacity = '0';
          item.lastVis = 'hidden';
          continue;
        }
        item.root.setAttribute('transform', `translate(${kf.x.toFixed(1)}, ${kf.y.toFixed(1)})`);
        item.expG.style.opacity = kf.tier === 'explicit' ? '1' : '0';
        item.doorG.style.opacity = kf.tier === 'door' ? '1' : '0';
        item.wallG.style.opacity = kf.tier === 'wall' ? '1' : '0';

        if (item.lastVis !== kf.tier) {
          if (kf.tier === 'explicit') boardSfx.clueExplicit();
          else boardSfx.clueImplicit();
          item.lastVis = kf.tier;
        }
      }

      if (progress < 1) {
        this.rafId = requestAnimationFrame(frame);
      } else {
        this.rafId = null;
        window.setTimeout(() => callbacks.onComplete(), 420);
      }
    };

    this.rafId = requestAnimationFrame(frame);
  }

  private mountLiveActors(
    timeline: WebPlaybackTimeline,
    isDevil: boolean,
    selfInitials: string
  ): { playerGroup: SVGGElement; spans: MountedPlaybackSpan[] } {
    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('id', 'livePlaybackLayer');

    const spans: MountedPlaybackSpan[] = [];
    for (const span of timeline.detectedActors) {
      const root = document.createElementNS(SVG_NS, 'g');

      const expG = document.createElementNS(SVG_NS, 'g');
      expG.setAttribute('class', 'actor-layer');
      expG.style.opacity = '0';
      if (span.maxTier === 'explicit') {
        const ring = document.createElementNS(SVG_NS, 'circle');
        ring.setAttribute('r', '19');
        ring.setAttribute('fill', 'rgba(245, 236, 216, 0.35)');
        expG.appendChild(ring);

        const body = document.createElementNS(SVG_NS, 'circle');
        body.setAttribute('r', '14');
        body.setAttribute('fill', span.color ?? '#3b665d');
        body.setAttribute('stroke', '#f6ecd7');
        body.setAttribute('stroke-width', '2.5');
        expG.appendChild(body);

        const ini = document.createElementNS(SVG_NS, 'text');
        ini.setAttribute('y', '4');
        ini.setAttribute('text-anchor', 'middle');
        ini.setAttribute('font-size', '10');
        ini.setAttribute('font-weight', '700');
        ini.setAttribute('fill', '#fbf2e1');
        ini.textContent = span.initials ?? '??';
        expG.appendChild(ini);

        const lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('y', '-19');
        lbl.setAttribute('class', 'room-label');
        lbl.textContent = span.displayName ?? '';
        expG.appendChild(lbl);
      }

      const doorG = document.createElementNS(SVG_NS, 'g');
      doorG.setAttribute('class', 'actor-layer');
      doorG.style.opacity = '0';
      const silBody = document.createElementNS(SVG_NS, 'circle');
      silBody.setAttribute('r', '13');
      silBody.setAttribute('fill', 'rgba(43, 32, 23, 0.78)');
      silBody.setAttribute('stroke', '#f5ecd8');
      silBody.setAttribute('stroke-width', '2.2');
      silBody.setAttribute('stroke-dasharray', '4 2.5');
      doorG.appendChild(silBody);

      const silQ = document.createElementNS(SVG_NS, 'text');
      silQ.setAttribute('y', '4');
      silQ.setAttribute('text-anchor', 'middle');
      silQ.setAttribute('font-size', '11');
      silQ.setAttribute('font-weight', '700');
      silQ.setAttribute('fill', '#f5ecd8');
      silQ.textContent = '?';
      doorG.appendChild(silQ);

      const wallG = document.createElementNS(SVG_NS, 'g');
      wallG.setAttribute('class', 'actor-layer');
      wallG.style.opacity = '0';
      const r1 = document.createElementNS(SVG_NS, 'circle');
      r1.setAttribute('r', '14');
      r1.setAttribute('class', 'acoustic-ring');
      wallG.appendChild(r1);
      const r2 = document.createElementNS(SVG_NS, 'circle');
      r2.setAttribute('r', '14');
      r2.setAttribute('class', 'acoustic-ring delay');
      wallG.appendChild(r2);
      const wDot = document.createElementNS(SVG_NS, 'circle');
      wDot.setAttribute('r', '4');
      wDot.setAttribute('fill', '#8b2323');
      wDot.setAttribute('opacity', '0.75');
      wallG.appendChild(wDot);

      root.appendChild(wallG);
      root.appendChild(doorG);
      root.appendChild(expG);
      layer.appendChild(root);

      spans.push({ span, root, expG, doorG, wallG, lastVis: 'hidden' });
    }

    const playerGroup = document.createElementNS(SVG_NS, 'g');
    const wallRing = document.createElementNS(SVG_NS, 'circle');
    wallRing.setAttribute('r', '175');
    wallRing.setAttribute('class', 'proximity-wall-ring');
    playerGroup.appendChild(wallRing);

    const sightRing = document.createElementNS(SVG_NS, 'circle');
    sightRing.setAttribute('r', '105');
    sightRing.setAttribute('class', 'proximity-ring' + (isDevil ? ' devil' : ''));
    playerGroup.appendChild(sightRing);

    const pHalo = document.createElementNS(SVG_NS, 'circle');
    pHalo.setAttribute('r', '21');
    pHalo.setAttribute('fill', isDevil ? 'rgba(139, 35, 35, 0.25)' : 'rgba(42, 92, 82, 0.25)');
    playerGroup.appendChild(pHalo);

    const pBody = document.createElementNS(SVG_NS, 'circle');
    pBody.setAttribute('r', '15');
    pBody.setAttribute('fill', isDevil ? '#8b2323' : '#2a5c52');
    pBody.setAttribute('stroke', '#f6ecd7');
    pBody.setAttribute('stroke-width', '3');
    playerGroup.appendChild(pBody);

    const pTxt = document.createElementNS(SVG_NS, 'text');
    pTxt.setAttribute('y', '4.5');
    pTxt.setAttribute('text-anchor', 'middle');
    pTxt.setAttribute('font-family', 'Cinzel, Georgia, serif');
    pTxt.setAttribute('font-size', '11');
    pTxt.setAttribute('font-weight', '700');
    pTxt.setAttribute('fill', '#fbf2e1');
    pTxt.textContent = selfInitials.slice(0, 2);
    playerGroup.appendChild(pTxt);

    layer.appendChild(playerGroup);
    this.svgEl.appendChild(layer);

    return { playerGroup, spans };
  }

  private collectFloorSegments(path: readonly string[], floor: FloorId): Array<Array<[number, number]>> {
    const segments: Array<Array<[number, number]>> = [];
    let currentPts: Array<[number, number]> = [];
    for (let i = 0; i < path.length; i++) {
      const curr = this.index.nodeMap.get(path[i]!);
      if (curr && curr.floor === floor) {
        if (i > 0) {
          const prev = this.index.nodeMap.get(path[i - 1]!);
          if (prev && prev.floor === floor) {
            const wps = this.index.edgeWaypoints.get(`${prev.id}->${curr.id}`) ?? [];
            for (const wp of wps) currentPts.push(wp);
          }
        }
        currentPts.push([curr.x, curr.y]);
      } else {
        if (currentPts.length >= 2) segments.push(currentPts);
        currentPts = [];
      }
    }
    if (currentPts.length >= 2) segments.push(currentPts);
    return segments;
  }

  private drawRoutePolyline(path: readonly string[], floor: FloorId, isPlayback: boolean): void {
    const segments = this.collectFloorSegments(path, floor);
    for (const pts of segments) {
      const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
      const bg = document.createElementNS(SVG_NS, 'path');
      bg.setAttribute('d', d);
      bg.setAttribute('class', 'route-path-bg');
      this.svgEl.appendChild(bg);

      const fg = document.createElementNS(SVG_NS, 'path');
      fg.setAttribute('d', d);
      fg.setAttribute('class', 'route-path' + (isPlayback ? ' active-playback' : ''));
      this.svgEl.appendChild(fg);
    }
  }

  private drawBreadcrumbPolyline(path: readonly string[], floor: FloorId): void {
    const segments = this.collectFloorSegments(path, floor);
    for (const pts of segments) {
      const el = document.createElementNS(SVG_NS, 'path');
      el.setAttribute('d', pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' '));
      el.setAttribute('class', 'last-player-path');
      this.svgEl.appendChild(el);
    }
  }

  private drawLastSeenTrails(floorTrails: readonly WebLastSeenTrail[]): void {
    const defs = document.createElementNS(SVG_NS, 'defs');
    const addMarker = (id: string, fillColor: string) => {
      const marker = document.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', id);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '8');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '6.5');
      marker.setAttribute('markerHeight', '6.5');
      marker.setAttribute('orient', 'auto-start-reverse');
      const poly = document.createElementNS(SVG_NS, 'path');
      poly.setAttribute('d', 'M 0 1 L 9 5 L 0 9 z');
      poly.setAttribute('fill', fillColor);
      marker.appendChild(poly);
      defs.appendChild(marker);
    };
    addMarker('arr-door', '#946b2d');
    for (const t of floorTrails) {
      if (t.type === 'explicit') {
        addMarker(`arr-${t.trailId}`, t.color ?? '#3b665d');
      }
    }
    this.svgEl.appendChild(defs);

    const clusterCounts = new Map<string, number>();
    const placed = floorTrails.map((t) => {
      const bucket = `${Math.round(t.x / 26)}:${Math.round(t.y / 26)}`;
      const idx = clusterCounts.get(bucket) ?? 0;
      clusterCounts.set(bucket, idx + 1);
      const angle = idx * 2.1;
      const spread = idx === 0 ? 0 : 20;
      return {
        ...t,
        px: t.x + Math.cos(angle) * spread,
        py: t.y + Math.sin(angle) * spread
      };
    });

    const trailLayer = document.createElementNS(SVG_NS, 'g');
    trailLayer.setAttribute('pointer-events', 'none');

    for (const t of placed) {
      const arrowLen = 44;
      const hasDir = t.moving && (Math.abs(t.dirX) > 0.05 || Math.abs(t.dirY) > 0.05);
      const ex = t.px + t.dirX * arrowLen;
      const ey = t.py + t.dirY * arrowLen;

      if (t.type === 'explicit') {
        const actorColor = t.color ?? '#3b665d';
        if (hasDir) {
          const halo = document.createElementNS(SVG_NS, 'line');
          halo.setAttribute('x1', String(t.px));
          halo.setAttribute('y1', String(t.py));
          halo.setAttribute('x2', String(ex));
          halo.setAttribute('y2', String(ey));
          halo.setAttribute('stroke', 'rgba(245,236,216,0.88)');
          halo.setAttribute('stroke-width', '5.8');
          halo.setAttribute('stroke-linecap', 'round');
          trailLayer.appendChild(halo);

          const line = document.createElementNS(SVG_NS, 'line');
          line.setAttribute('x1', String(t.px));
          line.setAttribute('y1', String(t.py));
          line.setAttribute('x2', String(ex));
          line.setAttribute('y2', String(ey));
          line.setAttribute('stroke', actorColor);
          line.setAttribute('stroke-width', '3.2');
          line.setAttribute('class', 'trail-arrow-line');
          line.setAttribute('marker-end', `url(#arr-${t.trailId})`);
          trailLayer.appendChild(line);
        }

        const circ = document.createElementNS(SVG_NS, 'circle');
        circ.setAttribute('cx', String(t.px));
        circ.setAttribute('cy', String(t.py));
        circ.setAttribute('r', '11');
        circ.setAttribute('fill', actorColor);
        circ.setAttribute('stroke', '#f6ecd7');
        circ.setAttribute('stroke-width', '2');
        trailLayer.appendChild(circ);

        const ini = document.createElementNS(SVG_NS, 'text');
        ini.setAttribute('x', String(t.px));
        ini.setAttribute('y', String(t.py + 3.5));
        ini.setAttribute('text-anchor', 'middle');
        ini.setAttribute('font-size', '8.5');
        ini.setAttribute('font-weight', '700');
        ini.setAttribute('fill', '#fbf2e1');
        ini.textContent = t.initials ?? '??';
        trailLayer.appendChild(ini);

        const name = t.displayName ?? 'Pemain';
        const labelTxt = hasDir && t.nextRoomLabel ? `${name} → ${t.nextRoomLabel}` : `${name} (Diam)`;
        const approxW = Math.max(40, labelTxt.length * 5.6 + 10);
        const bx = t.px - approxW / 2;
        const by = t.py - 28;
        const pill = document.createElementNS(SVG_NS, 'rect');
        pill.setAttribute('x', String(bx));
        pill.setAttribute('y', String(by));
        pill.setAttribute('width', String(approxW));
        pill.setAttribute('height', '15');
        pill.setAttribute('rx', '4');
        pill.setAttribute('class', 'trail-badge-bg');
        trailLayer.appendChild(pill);

        const lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('x', String(t.px));
        lbl.setAttribute('y', String(by + 10.8));
        lbl.setAttribute('text-anchor', 'middle');
        lbl.setAttribute('class', 'trail-badge-text');
        lbl.textContent = labelTxt;
        trailLayer.appendChild(lbl);
      } else if (t.type === 'door') {
        if (hasDir) {
          const line = document.createElementNS(SVG_NS, 'line');
          line.setAttribute('x1', String(t.px));
          line.setAttribute('y1', String(t.py));
          line.setAttribute('x2', String(ex));
          line.setAttribute('y2', String(ey));
          line.setAttribute('stroke', '#946b2d');
          line.setAttribute('stroke-width', '2.6');
          line.setAttribute('stroke-dasharray', '5 4');
          line.setAttribute('class', 'trail-arrow-line');
          line.setAttribute('marker-end', 'url(#arr-door)');
          trailLayer.appendChild(line);
        }
        const sil = document.createElementNS(SVG_NS, 'circle');
        sil.setAttribute('cx', String(t.px));
        sil.setAttribute('cy', String(t.py));
        sil.setAttribute('r', '10');
        sil.setAttribute('fill', 'rgba(43,32,23,0.75)');
        sil.setAttribute('stroke', '#f5ecd8');
        sil.setAttribute('stroke-width', '1.8');
        sil.setAttribute('stroke-dasharray', '3 2');
        trailLayer.appendChild(sil);

        const q = document.createElementNS(SVG_NS, 'text');
        q.setAttribute('x', String(t.px));
        q.setAttribute('y', String(t.py + 3.5));
        q.setAttribute('text-anchor', 'middle');
        q.setAttribute('font-size', '9.5');
        q.setAttribute('font-weight', '700');
        q.setAttribute('fill', '#f5ecd8');
        q.textContent = '?';
        trailLayer.appendChild(q);
      } else {
        const wr = document.createElementNS(SVG_NS, 'circle');
        wr.setAttribute('cx', String(t.px));
        wr.setAttribute('cy', String(t.py));
        wr.setAttribute('r', '14');
        wr.setAttribute('fill', 'none');
        wr.setAttribute('stroke', '#6b5344');
        wr.setAttribute('stroke-width', '1.8');
        wr.setAttribute('stroke-dasharray', '3 3');
        trailLayer.appendChild(wr);

        const wt = document.createElementNS(SVG_NS, 'text');
        wt.setAttribute('x', String(t.px));
        wt.setAttribute('y', String(t.py + 3.5));
        wt.setAttribute('text-anchor', 'middle');
        wt.setAttribute('font-size', '10');
        wt.setAttribute('font-weight', '700');
        wt.setAttribute('fill', '#6b5344');
        wt.textContent = '〰';
        trailLayer.appendChild(wt);
      }
    }

    this.svgEl.appendChild(trailLayer);
  }
}
