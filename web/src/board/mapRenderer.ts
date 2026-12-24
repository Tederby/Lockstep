import { boardSfx } from '../audio/sfx';
import type {
  FloorId,
  RoomGimmickDef,
  WebCycleStepSnapshot,
  WebDetectedActorSpan,
  WebLastSeenTrail,
  WebPlaybackTimeline,
  WebSessionSnapshot,
  WebVisibilityTier,
  WebVisibleKeyframe
} from '../types/protocol';
import {
  buildActorPolylineTimeline,
  buildFloorRouteRuns,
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

const STEP_REVIEW_COLORS = ['#8b2323', '#2a5c52', '#946b2d', '#4d4766'] as const;

export interface BoardRenderState {
  snapshot: WebSessionSnapshot;
  activeFloor: FloorId;
  selectedRoomId: string | null;
  previewPath: string[];
  lastPlayerPath: string[];
  lastSeenTrails: WebLastSeenTrail[];
  showTrails: boolean;
  isPlayingBack: boolean;
  meetingReviewSteps?: WebCycleStepSnapshot[];
  selectedReviewStep?: number | 'all';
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

function createSharedDefs(defs: SVGDefsElement): void {
  // Charcoal hatch pattern for Blackout rooms (matches Discord canvas folio!)
  const pat = document.createElementNS(SVG_NS, 'pattern');
  pat.setAttribute('id', 'blackout-hatch');
  pat.setAttribute('width', '10');
  pat.setAttribute('height', '10');
  pat.setAttribute('patternUnits', 'userSpaceOnUse');
  pat.setAttribute('patternTransform', 'rotate(45)');
  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', '10');
  bg.setAttribute('height', '10');
  bg.setAttribute('fill', 'rgba(28, 22, 18, 0.42)');
  pat.appendChild(bg);
  const line = document.createElementNS(SVG_NS, 'line');
  line.setAttribute('x1', '0');
  line.setAttribute('y1', '0');
  line.setAttribute('x2', '0');
  line.setAttribute('y2', '10');
  line.setAttribute('stroke', 'rgba(18, 14, 11, 0.52)');
  line.setAttribute('stroke-width', '2');
  pat.appendChild(line);
  defs.appendChild(pat);

  // Circular clip paths centered at (0,0) for Discord PFP tokens
  for (const r of [11, 13, 14, 15]) {
    const clip = document.createElementNS(SVG_NS, 'clipPath');
    clip.setAttribute('id', `clip-pfp-${r}`);
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '0');
    c.setAttribute('cy', '0');
    c.setAttribute('r', String(r));
    clip.appendChild(c);
    defs.appendChild(clip);
  }
}

function addArrowMarker(defs: SVGDefsElement, id: string, fillColor: string): void {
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
}

/**
 * Draws a circular avatar token at (cx, cy) with monogram fallback underneath
 * the clipped Discord PFP `<image>` for instant crisp rendering on mobile.
 */
function appendAvatarToken(
  parent: SVGElement,
  cx: number,
  cy: number,
  r: 11 | 13 | 14 | 15,
  opts: {
    fill: string;
    stroke: string;
    strokeWidth: number;
    initials: string;
    avatarUrl?: string;
    label?: string;
    labelOffsetY?: number;
  }
): SVGGElement {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', `translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`);

  const base = document.createElementNS(SVG_NS, 'circle');
  base.setAttribute('r', String(r));
  base.setAttribute('fill', opts.fill);
  g.appendChild(base);

  const ini = document.createElementNS(SVG_NS, 'text');
  ini.setAttribute('y', String(r >= 14 ? 4 : 3.5));
  ini.setAttribute('text-anchor', 'middle');
  ini.setAttribute('font-size', r >= 14 ? '10' : '8.5');
  ini.setAttribute('font-weight', '700');
  ini.setAttribute('fill', '#fbf2e1');
  ini.textContent = opts.initials.slice(0, 2);
  g.appendChild(ini);

  if (opts.avatarUrl) {
    const img = document.createElementNS(SVG_NS, 'image');
    img.setAttribute('href', opts.avatarUrl);
    img.setAttribute('x', String(-r));
    img.setAttribute('y', String(-r));
    img.setAttribute('width', String(r * 2));
    img.setAttribute('height', String(r * 2));
    img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    img.setAttribute('clip-path', `url(#clip-pfp-${r})`);
    img.addEventListener('error', () => {
      img.remove();
    });
    g.appendChild(img);
  }

  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('r', String(r));
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', opts.stroke);
  ring.setAttribute('stroke-width', String(opts.strokeWidth));
  g.appendChild(ring);

  if (opts.label) {
    const lbl = document.createElementNS(SVG_NS, 'text');
    lbl.setAttribute('y', String(opts.labelOffsetY ?? -(r + 5)));
    lbl.setAttribute('class', 'room-label');
    lbl.textContent = opts.label;
    g.appendChild(lbl);
  }

  parent.appendChild(g);
  return g;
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
    private readonly assetBaseUrl = '.',
    private readonly onHoverRoom?: (roomId: string | null) => void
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

    const defs = document.createElementNS(SVG_NS, 'defs');
    createSharedDefs(defs);
    addArrowMarker(defs, 'arr-door', '#946b2d');
    this.svgEl.appendChild(defs);

    const { snapshot } = view;
    const isDevil = snapshot.self.role === 'devil';
    const spec = snapshot.spectatorIntel;
    const blackoutSet = new Set(snapshot.activeBlackoutNodeIds);
    const highRiskSet = new Set<string>();
    if (snapshot.self.devilIntel) {
      for (const r of snapshot.self.devilIntel.highRiskTaskRoomIds) highRiskSet.add(r);
    }
    if (spec) {
      for (const r of spec.highRiskTaskRoomIds) highRiskSet.add(r);
    }
    const soloSet = new Set(snapshot.self.devilIntel?.previousStepSoloRooms ?? []);
    const safeAlibiSet = new Set(snapshot.self.devilIntel?.safeAlibiRoomIds ?? []);
    const ownTask = snapshot.self.currentTask && !snapshot.self.currentTask.completed
      ? snapshot.self.currentTask
      : null;

    const corpseByRoom = new Map<string, { discovered: boolean; tkpRevisit: boolean; victim: string }>();
    for (const c of snapshot.discoveredCorpses) {
      corpseByRoom.set(c.roomId, {
        discovered: true,
        tkpRevisit: c.tkpRevisitActive,
        victim: c.victimName
      });
    }
    if (spec) {
      for (const c of spec.allCorpses) {
        corpseByRoom.set(c.roomId, {
          discovered: c.discovered,
          tkpRevisit: false,
          victim: c.victimName
        });
      }
    }

    const floorNodes = this.index.map.nodes.filter((n) => n.floor === floor);

    // Layer 1: Clickable selectable rooms + Discord-parity washes
    for (const n of floorNodes) {
      if (n.selectable === false) continue;
      const isCurrent = n.id === snapshot.self.currentRoomId && !spec;
      const isSelected = n.id === view.selectedRoomId;
      const isBlackout = blackoutSet.has(n.id);
      const isOwnTask = ownTask?.roomId === n.id;
      const isHighRiskRadar = highRiskSet.has(n.id);
      const isSoloScent = soloSet.has(n.id) && !isHighRiskRadar;
      const isSafeAlibi = safeAlibiSet.has(n.id) && !isHighRiskRadar && !isSoloScent;
      const corpse = corpseByRoom.get(n.id);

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
      if (isSelected) classes.push('selected-room');
      else if (isBlackout) classes.push('blackout-room');
      else if (isCurrent) classes.push('current-room');
      else if (isOwnTask) classes.push(ownTask?.risk === 'high' ? 'task-high-room' : 'task-room');
      else if (isHighRiskRadar) classes.push('task-high-room');
      else if (isSoloScent) classes.push('solo-room');
      else if (isSafeAlibi) classes.push('alibi-room');
      else if (corpse) classes.push('tkp-room');

      shape.setAttribute('class', classes.join(' '));
      if (isBlackout && !isSelected) {
        shape.setAttribute('fill', 'url(#blackout-hatch)');
      }
      shape.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onSelectRoom(n.id);
      });
      if (this.onHoverRoom) {
        shape.addEventListener('pointerenter', () => this.onHoverRoom?.(n.id));
        shape.addEventListener('pointerleave', () => this.onHoverRoom?.(null));
      }
      this.svgEl.appendChild(shape);

      // Compact objective indicator badges inside room (aligned with Discord Folio legend)
      const badges: Array<{ icon: string; stroke: string; fill: string }> = [];
      if (isOwnTask) {
        badges.push({
          icon: ownTask.risk === 'high' ? '⚠' : '🔧',
          stroke: ownTask.risk === 'high' ? '#8a5610' : '#1c5b4b',
          fill: ownTask.risk === 'high' ? '#fdf3d6' : '#e3f3ee'
        });
      } else if (isHighRiskRadar) {
        badges.push({ icon: '📡', stroke: '#8a5610', fill: '#fdf3d6' });
      }
      if (isSoloScent) {
        badges.push({ icon: '🎯', stroke: '#8b2323', fill: '#fbe9e9' });
      }
      if (isBlackout) {
        badges.push({ icon: '⚡', stroke: '#1c1917', fill: '#efe5ce' });
      }
      if (corpse) {
        badges.push({
          icon: corpse.discovered ? (corpse.tkpRevisit ? '🔍' : '🩸') : '💀',
          stroke: '#8b2323',
          fill: '#fbe9e9'
        });
      }

      badges.slice(0, 2).forEach((b, idx) => {
        const bx = n.x + (idx === 0 ? (badges.length === 2 ? -12 : 0) : 12);
        const by = n.y - 20;
        const bg = document.createElementNS(SVG_NS, 'circle');
        bg.setAttribute('cx', String(bx));
        bg.setAttribute('cy', String(by));
        bg.setAttribute('r', '10');
        bg.setAttribute('fill', b.fill);
        bg.setAttribute('stroke', b.stroke);
        bg.setAttribute('stroke-width', '1.6');
        bg.setAttribute('pointer-events', 'none');
        this.svgEl.appendChild(bg);

        const tx = document.createElementNS(SVG_NS, 'text');
        tx.setAttribute('x', String(bx));
        tx.setAttribute('y', String(by + 3.8));
        tx.setAttribute('text-anchor', 'middle');
        tx.setAttribute('font-size', '10');
        tx.setAttribute('pointer-events', 'none');
        tx.textContent = b.icon;
        this.svgEl.appendChild(tx);
      });
    }

    // Layer 2: Active routes (or Meeting Multi-Step Snapshot Review / Spectator Devil routes)
    const isMeetingReview =
      !view.isPlayingBack &&
      Boolean(view.meetingReviewSteps && view.meetingReviewSteps.length > 0) &&
      (snapshot.phase === 'DAY_REPORT' ||
        snapshot.phase === 'DISCUSSION_VOTE' ||
        snapshot.phase === 'VOTE_RESULT');

    if (spec && !view.isPlayingBack) {
      for (const dr of spec.devilRoutes) {
        this.drawRoutePolyline(dr.path, floor, {
          color: '#8b2323',
          dashed: true,
          opacity: 0.72,
          showPins: false,
          strokeWidth: 2.8,
          showArrows: true
        });
      }
    }

    if (isMeetingReview && view.meetingReviewSteps) {
      const choice = view.selectedReviewStep ?? 'all';
      const stepsToShow =
        choice === 'all'
          ? view.meetingReviewSteps
          : view.meetingReviewSteps.filter((s) => s.step === choice);

      stepsToShow.forEach((stepSnap, idx) => {
        const color = STEP_REVIEW_COLORS[(stepSnap.step - 1) % STEP_REVIEW_COLORS.length]!;
        this.drawRoutePolyline(stepSnap.viewerPath, floor, {
          color,
          dashed: choice === 'all' && idx > 0,
          opacity: choice === 'all' ? 0.82 : 0.96,
          showPins: choice !== 'all' || idx === stepsToShow.length - 1,
          strokeWidth: 3.4,
          showArrows: true,
          stepTag: `L${stepSnap.step}`
        });
      });

      // Draw merged step trails on top of review paths
      const reviewTrails = stepsToShow.flatMap((s) =>
        s.lastSeenTrails
          .filter((t) => t.floor === floor)
          .map((t) => ({ ...t, trailId: `rev_s${s.step}_${t.trailId}`, stepBadge: `L${s.step}` }))
      );
      if (reviewTrails.length > 0) {
        this.drawLastSeenTrails(reviewTrails, defs);
      }
    } else if (view.previewPath.length > 1) {
      this.drawRoutePolyline(view.previewPath, floor, {
        color: view.isPlayingBack ? '#2a5c52' : '#8b2323',
        dashed: true,
        opacity: view.isPlayingBack ? 0.72 : 0.96,
        showPins: true,
        strokeWidth: 3.6,
        isPlayback: view.isPlayingBack,
        showArrows: !view.isPlayingBack
      });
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
    if (!view.isPlayingBack && !isMeetingReview && view.showTrails) {
      if (view.lastPlayerPath.length > 1) {
        this.drawBreadcrumbPolyline(view.lastPlayerPath, floor);
      }
      const floorTrails = view.lastSeenTrails.filter((t) => t.floor === floor);
      if (floorTrails.length > 0) {
        this.drawLastSeenTrails(floorTrails, defs);
      }
    }

    // Layer 4: Static pieces (Omniscient Spectator / Teammates / Roommates / Self)
    if (!view.isPlayingBack) {
      if (spec) {
        const byRoom = new Map<string, typeof spec.actors>();
        for (const actor of spec.actors) {
          if (!actor.alive) continue;
          const list = byRoom.get(actor.currentRoomId) ?? [];
          list.push(actor);
          byRoom.set(actor.currentRoomId, list);
        }
        for (const [roomId, roomActors] of byRoom.entries()) {
          const rNode = this.index.nodeMap.get(roomId);
          if (!rNode || rNode.floor !== floor) continue;
          roomActors.forEach((actor, idx) => {
            const total = roomActors.length;
            const spread = total === 1 ? 0 : Math.min(28, 12 + total * 3);
            const ang = (idx / Math.max(1, total)) * Math.PI * 2 - Math.PI / 2;
            const ax = rNode.x + Math.cos(ang) * spread;
            const ay = rNode.y + Math.sin(ang) * (spread * 0.72);
            const isEvil = actor.faction === 'EVIL';
            appendAvatarToken(this.svgEl, ax, ay, 13, {
              fill: isEvil ? '#8b2323' : '#2a5c52',
              stroke: isEvil ? '#f9d4d4' : '#f6ecd7',
              strokeWidth: 2.3,
              initials: actor.initials,
              avatarUrl: actor.avatarUrl,
              label: actor.displayName,
              labelOffsetY: -17
            });
          });
        }
        return;
      }

      // Devil teammate marker on active floor
      if (snapshot.self.devilIntel) {
        for (const mate of snapshot.self.devilIntel.teammates) {
          const mNode = this.index.nodeMap.get(mate.currentRoomId);
          if (!mNode || mNode.floor !== floor) continue;
          appendAvatarToken(this.svgEl, mNode.x + 22, mNode.y - 10, 11, {
            fill: '#6f1717',
            stroke: '#f5ecd8',
            strokeWidth: 2,
            initials: mate.displayName.slice(0, 2).toUpperCase(),
            avatarUrl: mate.avatarUrl,
            label: `🤝 ${mate.displayName}`,
            labelOffsetY: -16
          });
        }
      }

      const pNode = this.index.nodeMap.get(snapshot.self.currentRoomId);
      if (pNode && pNode.floor === floor && !snapshot.self.spectator) {
        snapshot.self.visibleRoommates.forEach((mate, idx) => {
          const angle = idx * 1.15 - 0.55;
          const bx = pNode.x + Math.cos(angle) * 38;
          const by = pNode.y + Math.sin(angle) * 26;
          appendAvatarToken(this.svgEl, bx, by, 13, {
            fill: mate.color,
            stroke: '#f6ecd7',
            strokeWidth: 2.2,
            initials: mate.initials,
            avatarUrl: mate.avatarUrl,
            label: mate.displayName,
            labelOffsetY: -17
          });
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

        this.svgEl.appendChild(piece);
        const token = appendAvatarToken(this.svgEl, pNode.x, pNode.y, 15, {
          fill: isDevil ? '#8b2323' : '#2a5c52',
          stroke: '#f6ecd7',
          strokeWidth: 3,
          initials: snapshot.self.initials,
          avatarUrl: snapshot.self.avatarUrl
        });
        token.style.cursor = 'pointer';
        token.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.onSelectRoom(snapshot.self.currentRoomId);
        });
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
    const isSpec = Boolean(baseView.snapshot.spectatorIntel);
    const blackoutSet = new Set(timeline.blackoutNodeIds);
    const viewerPoly = buildActorPolylineTimeline(this.index, timeline.viewerPath);
    const maxTicks = Math.max(timeline.maxTicks, viewerPoly.tickCount, 1);
    const totalDurationMs = maxTicks * Math.max(400, timeline.msPerTick);

    let currentFloor: FloorId = isSpec ? baseView.activeFloor : timeline.viewerInitialFloor;
    callbacks.onFloorAutoSwitch(currentFloor);

    const mountStage = () => {
      this.renderStatic({
        ...baseView,
        activeFloor: currentFloor,
        previewPath: isSpec ? [] : timeline.viewerPath,
        isPlayingBack: true
      });
      return this.mountLiveActors(
        timeline,
        isDevil,
        baseView.snapshot.self.initials,
        baseView.snapshot.self.avatarUrl,
        isSpec
      );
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
      if (curTick > lastSoundTick && (pPose.moving || isSpec)) {
        lastSoundTick = curTick;
        boardSfx.step();
      }

      if (!isSpec && pPose.floor !== currentFloor) {
        currentFloor = pPose.floor;
        callbacks.onFloorAutoSwitch(currentFloor);
        mounted = mountStage();
      }

      if (!isSpec) {
        callbacks.onPlayerMoved(pPose.x, blackoutSet.has(pPose.nodeId));
        mounted.playerGroup.setAttribute(
          'transform',
          `translate(${pPose.x.toFixed(1)}, ${pPose.y.toFixed(1)})`
        );
      }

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

        if (!isSpec && item.lastVis !== kf.tier) {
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
    selfInitials: string,
    selfAvatarUrl: string | undefined,
    isSpec: boolean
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
        appendAvatarToken(expG, 0, 0, 14, {
          fill: span.color ?? '#3b665d',
          stroke: '#f6ecd7',
          strokeWidth: 2.5,
          initials: span.initials ?? '??',
          avatarUrl: span.avatarUrl,
          label: span.displayName ?? '',
          labelOffsetY: -19
        });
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
    if (!isSpec) {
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

      appendAvatarToken(playerGroup, 0, 0, 15, {
        fill: isDevil ? '#8b2323' : '#2a5c52',
        stroke: '#f6ecd7',
        strokeWidth: 3,
        initials: selfInitials,
        avatarUrl: selfAvatarUrl
      });
      layer.appendChild(playerGroup);
    }

    this.svgEl.appendChild(layer);
    return { playerGroup, spans };
  }

  private collectFloorSegments(
    path: readonly string[],
    floor: FloorId
  ): Array<{
    points: Array<[number, number]>;
    exitFloor?: FloorId;
  }> {
    return buildFloorRouteRuns(this.index, path)
      .filter((run) => run.floor === floor && !run.stationary && run.points.length >= 2)
      .map((run) => ({
        points: run.points,
        ...(run.exitFloor ? { exitFloor: run.exitFloor } : {})
      }));
  }

  /**
   * Draws directional chevron arrowheads directly along segment midpoints (`p1 -> p2`),
   * matching `src/renderer/mapRenderer.ts` so arrows never bisect corners or disappear on
   * straight 2-point routes.
   */
  private drawSegmentArrowheads(
    pts: ReadonlyArray<[number, number]>,
    color: string,
    strokeWidth: number,
    opacity: number
  ): void {
    if (pts.length < 2) return;
    const head = Math.min(12.5, Math.max(8, strokeWidth * 2.9));

    const appendArrowAt = (p1: [number, number], p2: [number, number]) => {
      const ax = p1[0] + (p2[0] - p1[0]) * 0.55;
      const ay = p1[1] + (p2[1] - p1[1]) * 0.55;
      const ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
      const tipX = ax + Math.cos(ang) * (head * 0.52);
      const tipY = ay + Math.sin(ang) * (head * 0.52);
      const leftX = ax - head * Math.cos(ang - 0.44);
      const leftY = ay - head * Math.sin(ang - 0.44);
      const notchX = ax - head * 0.62 * Math.cos(ang);
      const notchY = ay - head * 0.62 * Math.sin(ang);
      const rightX = ax - head * Math.cos(ang + 0.44);
      const rightY = ay - head * Math.sin(ang + 0.44);

      const arrow = document.createElementNS(SVG_NS, 'path');
      arrow.setAttribute(
        'd',
        `M ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${leftX.toFixed(1)} ${leftY.toFixed(1)} L ${notchX.toFixed(1)} ${notchY.toFixed(1)} L ${rightX.toFixed(1)} ${rightY.toFixed(1)} Z`
      );
      arrow.setAttribute('fill', color);
      arrow.setAttribute('stroke', 'rgba(245, 236, 216, 0.92)');
      arrow.setAttribute('stroke-width', '1.2');
      arrow.setAttribute('stroke-linejoin', 'round');
      arrow.setAttribute('opacity', String(Math.min(0.98, opacity + 0.06)));
      arrow.setAttribute('pointer-events', 'none');
      this.svgEl.appendChild(arrow);
    };

    let drawn = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i]!;
      const p2 = pts[i + 1]!;
      const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (segLen < 38) continue;
      appendArrowAt(p1, p2);
      drawn += 1;
    }

    if (drawn === 0) {
      let bestIdx = 0;
      let bestLen = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const segLen = Math.hypot(pts[i + 1]![0] - pts[i]![0], pts[i + 1]![1] - pts[i]![1]);
        if (segLen > bestLen) {
          bestLen = segLen;
          bestIdx = i;
        }
      }
      if (bestLen >= 14) {
        appendArrowAt(pts[bestIdx]!, pts[bestIdx + 1]!);
      }
    }
  }

  private drawRoutePolyline(
    path: readonly string[],
    floor: FloorId,
    opts: {
      color: string;
      dashed: boolean;
      opacity: number;
      showPins: boolean;
      strokeWidth: number;
      isPlayback?: boolean;
      showArrows?: boolean;
      stepTag?: string;
    }
  ): void {
    const segments = this.collectFloorSegments(path, floor);
    if (segments.length === 0) return;

    for (const seg of segments) {
      const pts = seg.points;
      if (pts.length < 2) continue;
      const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
      const bg = document.createElementNS(SVG_NS, 'path');
      bg.setAttribute('d', d);
      bg.setAttribute('class', 'route-path-bg');
      this.svgEl.appendChild(bg);

      const fg = document.createElementNS(SVG_NS, 'path');
      fg.setAttribute('d', d);
      fg.setAttribute('class', opts.isPlayback ? 'route-path active-playback' : 'route-path');
      fg.setAttribute(
        'style',
        `stroke:${opts.color};stroke-width:${opts.strokeWidth};opacity:${opts.opacity};${opts.dashed ? '' : 'stroke-dasharray:none;animation:none;'}`
      );
      this.svgEl.appendChild(fg);

      if (opts.showArrows) {
        this.drawSegmentArrowheads(pts, opts.color, opts.strokeWidth, opts.opacity);
      }

      // Stair transfer pill when leaving this floor
      if (seg.exitFloor && seg.exitFloor !== floor) {
        const lastPt = pts[pts.length - 1]!;
        this.drawSmallPill(lastPt[0], lastPt[1] - 22, `⇅ Ke ${seg.exitFloor}`, opts.color);
      }

      if (opts.stepTag) {
        // Place step badge near t=0.28 of longest segment so it stays clear of the t=0.55 arrowhead
        let bestIdx = 0;
        let bestLen = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const len = Math.hypot(pts[i + 1]![0] - pts[i]![0], pts[i + 1]![1] - pts[i]![1]);
          if (len > bestLen) {
            bestLen = len;
            bestIdx = i;
          }
        }
        const a = pts[bestIdx]!;
        const b = pts[bestIdx + 1]!;
        const tx = a[0] + (b[0] - a[0]) * 0.28;
        const ty = a[1] + (b[1] - a[1]) * 0.28 - 15;
        this.drawSmallPill(tx, ty, opts.stepTag, opts.color);
      }
    }

    if (opts.showPins) {
      const startNode = this.index.nodeMap.get(path[0]!);
      if (startNode && startNode.floor === floor && path.length > 1) {
        const ring = document.createElementNS(SVG_NS, 'circle');
        ring.setAttribute('cx', String(startNode.x));
        ring.setAttribute('cy', String(startNode.y));
        ring.setAttribute('r', '9');
        ring.setAttribute('fill', '#f6ecd7');
        ring.setAttribute('stroke', opts.color);
        ring.setAttribute('stroke-width', '2.8');
        ring.setAttribute('pointer-events', 'none');
        this.svgEl.appendChild(ring);
      }

      const destNode = this.index.nodeMap.get(path[path.length - 1]!);
      if (destNode && destNode.floor === floor) {
        // Crimson wax teardrop pin (matches Discord Folio `Akhir` / `Diam` pin!)
        const pin = document.createElementNS(SVG_NS, 'g');
        pin.setAttribute('transform', `translate(${destNode.x}, ${destNode.y})`);
        pin.setAttribute('pointer-events', 'none');
        const drop = document.createElementNS(SVG_NS, 'path');
        drop.setAttribute('d', 'M 0 0 C -11 -13 -12 -24 0 -24 C 12 -24 11 -13 0 0 Z');
        drop.setAttribute('fill', opts.color);
        drop.setAttribute('stroke', '#f6ecd7');
        drop.setAttribute('stroke-width', '2');
        pin.appendChild(drop);
        const dot = document.createElementNS(SVG_NS, 'circle');
        dot.setAttribute('cx', '0');
        dot.setAttribute('cy', '-15');
        dot.setAttribute('r', '3.5');
        dot.setAttribute('fill', '#f6ecd7');
        pin.appendChild(dot);
        this.svgEl.appendChild(pin);
      }
    }
  }

  private drawSmallPill(cx: number, cy: number, text: string, strokeColor: string): void {
    const w = Math.max(34, text.length * 5.8 + 10);
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(cx - w / 2));
    rect.setAttribute('y', String(cy - 8));
    rect.setAttribute('width', String(w));
    rect.setAttribute('height', '16');
    rect.setAttribute('rx', '4');
    rect.setAttribute('fill', 'rgba(245, 236, 216, 0.94)');
    rect.setAttribute('stroke', strokeColor);
    rect.setAttribute('stroke-width', '1.2');
    rect.setAttribute('pointer-events', 'none');
    this.svgEl.appendChild(rect);

    const tx = document.createElementNS(SVG_NS, 'text');
    tx.setAttribute('x', String(cx));
    tx.setAttribute('y', String(cy + 3.5));
    tx.setAttribute('text-anchor', 'middle');
    tx.setAttribute('font-size', '9.5');
    tx.setAttribute('font-weight', '700');
    tx.setAttribute('fill', '#241a12');
    tx.setAttribute('pointer-events', 'none');
    tx.textContent = text;
    this.svgEl.appendChild(tx);
  }

  private drawBreadcrumbPolyline(path: readonly string[], floor: FloorId): void {
    const segments = this.collectFloorSegments(path, floor);
    for (const seg of segments) {
      const el = document.createElementNS(SVG_NS, 'path');
      el.setAttribute('d', seg.points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' '));
      el.setAttribute('class', 'last-player-path');
      this.svgEl.appendChild(el);
      this.drawSegmentArrowheads(seg.points, '#2a5c52', 2.4, 0.55);
    }
  }

  private drawLastSeenTrails(
    floorTrails: ReadonlyArray<WebLastSeenTrail & { stepBadge?: string }>,
    defs: SVGDefsElement
  ): void {
    for (const t of floorTrails) {
      if (t.type === 'explicit') {
        addArrowMarker(defs, `arr-${t.trailId}`, t.color ?? '#3b665d');
      }
    }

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
      const arrowLen = 42;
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

        const name = t.displayName ?? 'Pemain';
        const prefix = t.stepBadge ? `[${t.stepBadge}] ` : '';
        const labelTxt =
          hasDir && t.nextRoomLabel ? `${prefix}${name} → ${t.nextRoomLabel}` : `${prefix}${name}`;
        appendAvatarToken(trailLayer, t.px, t.py, 11, {
          fill: actorColor,
          stroke: '#f6ecd7',
          strokeWidth: 2,
          initials: t.initials ?? '??',
          avatarUrl: t.avatarUrl
        });

        this.drawSmallPill(t.px, t.py - 21, labelTxt, actorColor);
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
