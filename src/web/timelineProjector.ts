import {
  canViewSpectatorMap,
  getKillableGoodTargetsInRoom,
  hasFreshCorpseDiscoveryTrigger
} from '../engine/gameState.js';
import { buildAdjacency, getNodeMap } from '../engine/graph.js';
import { getStepRecommendationsForPlayer } from '../engine/stepAdvisor.js';
import type {
  FloorId,
  GameState,
  MapDefinition,
  MapNode,
  PlayerState,
  StepSimulationResult
} from '../engine/types.js';
import type {
  WebClueLogEntry,
  WebCycleStepSnapshot,
  WebDetectedActorSpan,
  WebDevilSelfIntel,
  WebLastSeenTrail,
  WebPlaybackTimeline,
  WebPrivateSelf,
  WebPublicCorpseMarker,
  WebPublicPlayer,
  WebRoommateBadge,
  WebSessionSnapshot,
  WebSpectatorIntel,
  WebStepFinalizedPayload,
  WebVisibilityTier,
  WebVisibleKeyframe,
  WebWitnessAlertSummary
} from './protocol.js';

const DIEGETIC_ACTOR_PALETTE = [
  '#3b665d',
  '#7a4f30',
  '#4d4766',
  '#6b3b4c',
  '#5c5938',
  '#415c6d',
  '#764234',
  '#4d6247',
  '#6a543c',
  '#564059'
] as const;

export function deriveInitials(displayName: string): string {
  const cleaned = displayName.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '??';
  const parts = cleaned.split(' ');
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function derivePlayerColor(playerId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < playerId.length; i++) {
    hash ^= playerId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return DIEGETIC_ACTOR_PALETTE[(hash >>> 0) % DIEGETIC_ACTOR_PALETTE.length]!;
}

/**
 * Collapses redundant 180-degree collinear U-turn spikes and straight intermediate points,
 * matching `src/renderer/mapRenderer.ts` so Web routes and animations stay crisp & smooth.
 */
export function simplifyCorridorHairpins(
  rawPoints: ReadonlyArray<[number, number]>
): Array<[number, number]> {
  const deduped: Array<[number, number]> = [];
  for (const pt of rawPoints) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 1.5) {
      deduped.push([pt[0], pt[1]]);
    }
  }
  if (deduped.length <= 2) return deduped;

  let pts = [...deduped];
  let changed = true;
  let guard = 0;
  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    const next: Array<[number, number]> = [pts[0]!];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = next[next.length - 1]!;
      const b = pts[i]!;
      const c = pts[i + 1]!;
      const v1x = b[0] - a[0];
      const v1y = b[1] - a[1];
      const v2x = c[0] - b[0];
      const v2y = c[1] - b[1];
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 < 1.5 || len2 < 1.5) {
        changed = true;
        continue;
      }
      const sinTheta = Math.abs(v1x * v2y - v1y * v2x) / (len1 * len2);
      const dot = v1x * v2x + v1y * v2y;
      if (sinTheta < 0.08 && (dot < 0 || sinTheta < 0.03)) {
        changed = true;
        continue;
      }
      next.push(b);
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
  }
  return pts;
}

interface PolySegment {
  fromId: string;
  toId: string;
  fromFloor: FloorId;
  toFloor: FloorId;
  sameFloor: boolean;
  points: Array<[number, number]>;
  lengths: number[];
  totalLen: number;
}

interface ContinuousSample {
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  floor: FloorId;
  nodeId: string;
  nextNodeId?: string;
  moving: boolean;
}

function buildEdgeWaypointLookup(map: MapDefinition): Map<string, Array<[number, number]>> {
  const lookup = new Map<string, Array<[number, number]>>();
  for (const edge of map.edges) {
    const wps = edge.waypoints ?? [];
    lookup.set(`${edge.from}->${edge.to}`, wps);
    lookup.set(`${edge.to}->${edge.from}`, [...wps].reverse());
  }
  return lookup;
}

function buildPolySegments(
  positions: readonly string[],
  nodeMap: Map<string, MapNode>,
  edgeWaypoints: Map<string, Array<[number, number]>>
): PolySegment[] {
  const segments: PolySegment[] = [];
  for (let i = 0; i < positions.length - 1; i++) {
    const fromId = positions[i]!;
    const toId = positions[i + 1]!;
    const fromN = nodeMap.get(fromId);
    const toN = nodeMap.get(toId);
    if (!fromN || !toN) continue;
    const sameFloor = fromN.floor === toN.floor;
    let points: Array<[number, number]>;
    if (fromId === toId) {
      points = [
        [fromN.x, fromN.y],
        [fromN.x, fromN.y]
      ];
    } else if (sameFloor) {
      const wps = edgeWaypoints.get(`${fromId}->${toId}`) ?? [];
      points = simplifyCorridorHairpins([[fromN.x, fromN.y], ...wps, [toN.x, toN.y]]);
      if (points.length < 2) {
        points = [
          [fromN.x, fromN.y],
          [toN.x, toN.y]
        ];
      }
    } else {
      points = [
        [fromN.x, fromN.y],
        [toN.x, toN.y]
      ];
    }

    const lengths = [0];
    let totalLen = 0;
    for (let k = 1; k < points.length; k++) {
      const p0 = points[k - 1]!;
      const p1 = points[k]!;
      totalLen += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      lengths.push(totalLen);
    }

    segments.push({
      fromId,
      toId,
      fromFloor: fromN.floor,
      toFloor: toN.floor,
      sameFloor,
      points,
      lengths,
      totalLen
    });
  }
  return segments;
}

function samplePathAt(
  positions: readonly string[],
  segments: readonly PolySegment[],
  nodeMap: Map<string, MapNode>,
  u: number
): ContinuousSample {
  const startNode = nodeMap.get(positions[0] ?? '') ?? nodeMap.values().next().value!;
  if (segments.length === 0 || u <= 0) {
    return {
      x: startNode.x,
      y: startNode.y,
      dirX: 0,
      dirY: 0,
      floor: startNode.floor,
      nodeId: startNode.id,
      moving: false
    };
  }
  if (u >= segments.length) {
    const endNode = nodeMap.get(positions[positions.length - 1] ?? '') ?? startNode;
    return {
      x: endNode.x,
      y: endNode.y,
      dirX: 0,
      dirY: 0,
      floor: endNode.floor,
      nodeId: endNode.id,
      moving: false
    };
  }

  const segIdx = Math.floor(u);
  const rawFrac = u - segIdx;
  const frac =
    rawFrac < 0.5 ? 2 * rawFrac * rawFrac : 1 - Math.pow(-2 * rawFrac + 2, 2) / 2;
  const seg = segments[segIdx]!;

  if (seg.fromId === seg.toId) {
    const n = nodeMap.get(seg.fromId) ?? startNode;
    return {
      x: n.x,
      y: n.y,
      dirX: 0,
      dirY: 0,
      floor: n.floor,
      nodeId: n.id,
      moving: false
    };
  }

  if (!seg.sameFloor) {
    const useTo = frac >= 0.5;
    const n = nodeMap.get(useTo ? seg.toId : seg.fromId) ?? startNode;
    return {
      x: n.x,
      y: n.y,
      dirX: 0,
      dirY: 0,
      floor: n.floor,
      nodeId: n.id,
      nextNodeId: seg.toId,
      moving: true
    };
  }

  const targetDist = frac * seg.totalLen;
  let k = 1;
  while (k < seg.lengths.length - 1 && seg.lengths[k]! < targetDist) {
    k += 1;
  }
  const d0 = seg.lengths[k - 1] ?? 0;
  const d1 = seg.lengths[k] ?? d0;
  const localT = d1 > d0 ? (targetDist - d0) / (d1 - d0) : 0;
  const p0 = seg.points[k - 1]!;
  const p1 = seg.points[k]!;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const segDist = Math.hypot(dx, dy) || 1;

  return {
    x: p0[0] + dx * localT,
    y: p0[1] + dy * localT,
    dirX: dx / segDist,
    dirY: dy / segDist,
    floor: seg.fromFloor,
    nodeId: frac < 0.5 ? seg.fromId : seg.toId,
    nextNodeId: seg.toId,
    moving: true
  };
}

function tierRank(tier: WebVisibilityTier): number {
  if (tier === 'explicit') return 3;
  if (tier === 'door') return 2;
  return 1;
}

function computeLegalVisibilityAtSample(
  viewer: ContinuousSample,
  actor: ContinuousSample,
  nodeMap: Map<string, MapNode>,
  adjacency: Map<string, string[]>,
  blackoutSet: ReadonlySet<string>,
  hubNodeId: string,
  suppressHubStart: boolean
): WebVisibilityTier | 'hidden' {
  if (viewer.floor !== actor.floor) return 'hidden';
  if (suppressHubStart && viewer.nodeId === hubNodeId && actor.nodeId === hubNodeId) {
    return 'hidden';
  }

  const vNode = nodeMap.get(viewer.nodeId);
  const aNode = nodeMap.get(actor.nodeId);
  if (!vNode || !aNode) return 'hidden';

  const dist = Math.hypot(viewer.x - actor.x, viewer.y - actor.y);
  const inBlackout = blackoutSet.has(viewer.nodeId) || blackoutSet.has(actor.nodeId);

  // 1. Direct unobstructed line-of-sight: same node, shared corridor edge, or outdoor proximity
  const sameNode = viewer.nodeId === actor.nodeId;
  const adjacentEdge = (adjacency.get(viewer.nodeId) ?? []).includes(actor.nodeId);
  const sharedCorridor =
    adjacentEdge && (vNode.selectable === false || aNode.selectable === false) && dist < 175;
  const outdoorProximity = Boolean(vNode.isOutdoor && aNode.isOutdoor) && dist < 190;

  if (sameNode || sharedCorridor || outdoorProximity) {
    return inBlackout ? 'wall' : 'explicit';
  }

  // 2. Door-sight: passing in front of a room doorway (anonymous silhouette)
  const doorSight =
    (vNode.doorSightRoomIds?.includes(actor.nodeId) ?? false) ||
    (aNode.doorSightRoomIds?.includes(viewer.nodeId) ?? false);
  if (doorSight && dist < 210) {
    return inBlackout ? 'wall' : 'door';
  }

  // 3. Indoor wall-adjacent audio (solid wall between rooms — acoustic ripple only)
  const wallAdj =
    !vNode.isOutdoor &&
    !aNode.isOutdoor &&
    ((vNode.wallAdjacentRoomIds?.includes(actor.nodeId) ?? false) ||
      (aNode.wallAdjacentRoomIds?.includes(viewer.nodeId) ?? false));
  if (wallAdj && dist < 240) {
    return 'wall';
  }

  return 'hidden';
}

export interface ProjectSnapshotOptions {
  guildId: string;
  phaseEndsAtUnix?: number;
  isManualDevTest?: boolean;
  avatarUrls?: ReadonlyMap<string, string>;
  cycleStepResults?: readonly StepSimulationResult[];
  draft?: {
    destinationRoomId?: string;
    killTargetId?: string;
    stalkTargetId?: string;
    ignoreCorpse?: boolean;
    gimmickTargetPlayerId?: string;
    gimmickTargetRoomId?: string;
  };
}

/**
 * Pure anti-cheat projection of GameState for a single viewer.
 * NEVER exposes hidden roles, other players' rooms, or raw engine state unless
 * `canViewSpectatorMap(state, viewerId)` authorizes omniscient view.
 */
export function projectSessionSnapshot(
  map: MapDefinition,
  state: GameState,
  viewerId: string,
  options: ProjectSnapshotOptions
): WebSessionSnapshot {
  const viewer: PlayerState | undefined = state.players[viewerId];
  const blackoutSet = new Set(state.activeBlackoutNodeIds);
  const avatarUrls = options.avatarUrls;
  const canViewOmniscient = canViewSpectatorMap(state, viewerId);

  const players: WebPublicPlayer[] = state.playerOrder
    .map((id) => state.players[id])
    .filter((p): p is PlayerState => p !== undefined)
    .map((p) => {
      const avatarUrl = avatarUrls?.get(p.id);
      return {
        id: p.id,
        displayName: p.displayName,
        initials: deriveInitials(p.displayName),
        color: derivePlayerColor(p.id),
        ...(avatarUrl ? { avatarUrl } : {}),
        alive: p.alive,
        spectator: p.spectator,
        ...(p.isBotAi ? { isBotAi: true } : {}),
        ...(state.phase === 'BRIEFING_MEETING'
          ? { readyToRoam: state.readyToRoamIds.includes(p.id) }
          : {}),
        ...(state.phase === 'ROAMING_STEP'
          ? { hasSubmittedStep: state.stepIntents[p.id] !== undefined }
          : {}),
        ...(state.phase === 'DISCUSSION_VOTE'
          ? { hasVoted: state.votes[p.id] !== undefined }
          : {}),
        deathCycle: p.deathCycle
      };
    });

  const viewerRoomId = viewer?.currentRoom ?? map.hubNodeId;
  const suppressInitialHubRoommates =
    (state.phase === 'ROAMING_STEP' && state.step === 1 && viewerRoomId === map.hubNodeId) ||
    state.phase === 'LOBBY' ||
    state.phase === 'BRIEFING_MEETING';

  const visibleRoommates: WebRoommateBadge[] =
    viewer &&
    viewer.alive &&
    !viewer.spectator &&
    !blackoutSet.has(viewerRoomId) &&
    !suppressInitialHubRoommates
      ? state.playerOrder
          .map((id) => state.players[id])
          .filter(
            (p): p is PlayerState =>
              p !== undefined &&
              p.id !== viewerId &&
              p.alive &&
              !p.spectator &&
              p.currentRoom === viewerRoomId
          )
          .map((p) => {
            const avatarUrl = avatarUrls?.get(p.id);
            return {
              id: p.id,
              displayName: p.displayName,
              initials: deriveInitials(p.displayName),
              color: derivePlayerColor(p.id),
              ...(avatarUrl ? { avatarUrl } : {})
            };
          })
      : [];

  let devilIntel: WebDevilSelfIntel | undefined;
  if (viewer && viewer.role === 'devil' && !viewer.spectator) {
    const isPreReturnPause =
      state.phase === 'ROAMING_PAUSE' &&
      state.step >= state.config.roamingStepsPerCycle &&
      !hasFreshCorpseDiscoveryTrigger(state.lastStepResult?.corpseDiscoveries);
    const highRiskTaskRoomIds = Object.values(state.cycleTasks)
      .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
      .map((t) => t.roomId)
      .sort();
    const teammates = state.playerOrder
      .map((id) => state.players[id])
      .filter(
        (p): p is PlayerState =>
          p !== undefined && p.id !== viewerId && p.faction === 'EVIL' && !p.spectator && p.alive
      )
      .map((p) => {
        const avatarUrl = avatarUrls?.get(p.id);
        return {
          id: p.id,
          displayName: p.displayName,
          currentRoomId: p.currentRoom,
          ...(avatarUrl ? { avatarUrl } : {})
        };
      });
    const killableTargets =
      viewer.alive && (state.phase === 'ROAMING_STEP' || isPreReturnPause)
        ? getKillableGoodTargetsInRoom(state, map, viewerId, isPreReturnPause).map((t) => ({
            id: t.id,
            displayName: t.displayName
          }))
        : [];
    const lastDevilIntel = state.lastStepResult?.devilIntelByPlayer[viewerId];
    const safeAlibiRoomIds = lastDevilIntel
      ? [...lastDevilIntel.safeAlibiZones.emptyNodeIds]
      : [];
    const dedupWitness = new Map<string, WebWitnessAlertSummary>();
    for (const w of lastDevilIntel?.witnessAlerts ?? []) {
      const rank = (t: WebWitnessAlertSummary['clueTier']) =>
        t === 'explicit' ? 3 : t === 'implicit_count' ? 2 : 1;
      const prev = dedupWitness.get(w.witnessPlayerId);
      if (!prev || rank(w.clueTier) > rank(prev.clueTier)) {
        dedupWitness.set(w.witnessPlayerId, {
          witnessDisplayName: w.witnessDisplayName,
          clueTier: w.clueTier,
          ...(w.nodeId ? { nodeId: w.nodeId } : {})
        });
      }
    }

    devilIntel = {
      cycleKillUsed: state.cycleKillUsed,
      stalkBlockedNextStep: state.devilStalkBlockedNextStep,
      highRiskTaskRoomIds,
      previousStepSoloRooms: [...state.previousStepSoloRooms],
      safeAlibiRoomIds,
      witnessAlerts: [...dedupWitness.values()],
      teammates,
      killableTargets
    };
  }

  let spectatorIntel: WebSpectatorIntel | undefined;
  if (canViewOmniscient) {
    const actors = state.playerOrder
      .map((id) => state.players[id])
      .filter((p): p is PlayerState => p !== undefined && !p.spectator)
      .map((p) => {
        const avatarUrl = avatarUrls?.get(p.id);
        return {
          id: p.id,
          displayName: p.displayName,
          initials: deriveInitials(p.displayName),
          color: derivePlayerColor(p.id),
          ...(avatarUrl ? { avatarUrl } : {}),
          role: p.role,
          faction: p.faction,
          alive: p.alive,
          currentRoomId: p.currentRoom
        };
      });
    const devilRoutes: WebSpectatorIntel['devilRoutes'] = [];
    if (state.lastStepResult) {
      for (const pathObj of Object.values(state.lastStepResult.pathsByPlayer)) {
        const p = state.players[pathObj.playerId];
        if (p && p.faction === 'EVIL') {
          devilRoutes.push({
            playerId: p.id,
            displayName: p.displayName,
            path: [...pathObj.positions]
          });
        }
      }
    }
    const allCorpses = state.corpses.map((c) => ({
      corpseId: c.id,
      victimName: c.victimName,
      roomId: c.roomId,
      floor: c.floor,
      discovered: c.discovered
    }));
    const highRiskTaskRoomIds = Object.values(state.cycleTasks)
      .filter((t) => !t.completed && t.risk === 'high' && state.players[t.playerId]?.alive)
      .map((t) => t.roomId)
      .sort();

    spectatorIntel = {
      actors,
      devilRoutes,
      allCorpses,
      highRiskTaskRoomIds
    };
  }

  const viewerTask = viewer && viewer.faction === 'GOOD' ? state.cycleTasks[viewerId] : undefined;
  const submittedIntent = state.stepIntents[viewerId];
  const isPreReturnPause =
    state.phase === 'ROAMING_PAUSE' &&
    state.step >= state.config.roamingStepsPerCycle &&
    !hasFreshCorpseDiscoveryTrigger(state.lastStepResult?.corpseDiscoveries);
  const stepRecommendations =
    state.config.stepAdvisorEnabled &&
    viewer &&
    viewer.alive &&
    !viewer.spectator &&
    (state.phase === 'BRIEFING_MEETING' || state.phase === 'ROAMING_STEP' || isPreReturnPause)
      ? getStepRecommendationsForPlayer(state, map, viewerId, { isPreReturnPause })
      : undefined;

  const selfAvatarUrl = avatarUrls?.get(viewer?.id ?? viewerId);
  const self: WebPrivateSelf = {
    id: viewer?.id ?? viewerId,
    displayName: viewer?.displayName ?? viewerId,
    initials: deriveInitials(viewer?.displayName ?? viewerId),
    color: derivePlayerColor(viewerId),
    ...(selfAvatarUrl ? { avatarUrl: selfAvatarUrl } : {}),
    alive: viewer?.alive ?? false,
    spectator: viewer?.spectator ?? true,
    role: viewer?.role ?? null,
    faction: viewer?.faction ?? null,
    currentRoomId: viewerRoomId,
    submittedDestinationRoomId: submittedIntent?.destinationRoomId ?? options.draft?.destinationRoomId,
    armedKillTargetId: submittedIntent?.killTargetId ?? options.draft?.killTargetId,
    stalkTargetId: submittedIntent?.stalkTargetId ?? options.draft?.stalkTargetId,
    ignoreCorpse: submittedIntent?.ignoreCorpse ?? options.draft?.ignoreCorpse,
    gimmickTargetPlayerId: submittedIntent?.gimmickTargetPlayerId ?? options.draft?.gimmickTargetPlayerId,
    gimmickTargetRoomId: submittedIntent?.gimmickTargetRoomId ?? options.draft?.gimmickTargetRoomId,
    ...(viewerTask
      ? {
          currentTask: {
            roomId: viewerTask.roomId,
            risk: viewerTask.risk,
            taskTitle: viewerTask.taskTitle,
            taskDescription: viewerTask.taskDescription,
            completed: viewerTask.completed
          }
        }
      : {}),
    visibleRoommates,
    ...(stepRecommendations && stepRecommendations.length > 0 ? { stepRecommendations } : {}),
    ...(devilIntel ? { devilIntel } : {})
  };

  const discoveredCorpses: WebPublicCorpseMarker[] = state.corpses
    .filter((c) => c.discovered)
    .map((c) => ({
      corpseId: c.id,
      victimName: c.victimName,
      roomId: c.roomId,
      floor: c.floor,
      tkpRevisitActive: c.tkpRevisitActive
    }));

  const isMeetingPhase =
    state.phase === 'DAY_REPORT' ||
    state.phase === 'DISCUSSION_VOTE' ||
    state.phase === 'VOTE_RESULT';
  let cycleStepSnapshots: WebCycleStepSnapshot[] | undefined;
  if (isMeetingPhase && options.cycleStepResults && options.cycleStepResults.length > 0) {
    cycleStepSnapshots = options.cycleStepResults
      .filter((sr) => {
        if (!sr.isForcedReturn) return true;
        return sr.kills.length > 0 || sr.corpseDiscoveries.length > 0;
      })
      .map((sr) => {
        const bundle = projectStepForPlayer(map, state, sr, viewerId, {
          guildId: options.guildId,
          avatarUrls: options.avatarUrls
        });
        return {
          step: sr.step,
          isForcedReturn: sr.isForcedReturn,
          viewerPath: bundle.finalized.viewerPath,
          viewerEndRoomId: bundle.finalized.viewerEndRoomId,
          lastSeenTrails: bundle.finalized.lastSeenTrails,
          clueLogs: bundle.finalized.clueLogs,
          ...(bundle.finalized.gimmickSummary
            ? { gimmickSummary: bundle.finalized.gimmickSummary }
            : {}),
          ...(bundle.finalized.taskSummary ? { taskSummary: bundle.finalized.taskSummary } : {}),
          ...(bundle.finalized.tkpSummary ? { tkpSummary: bundle.finalized.tkpSummary } : {})
        };
      });
  }

  const report = state.lastCycleReport;

  return {
    guildId: options.guildId,
    phase: state.phase,
    cycle: state.cycle,
    step: state.step,
    maxSteps: state.config.roamingStepsPerCycle,
    ...(options.phaseEndsAtUnix !== undefined ? { phaseEndsAtUnix: options.phaseEndsAtUnix } : {}),
    isManualDevTest: Boolean(options.isManualDevTest),
    activeBlackoutNodeIds: [...state.activeBlackoutNodeIds],
    discoveredCorpses,
    players,
    self,
    canViewOmniscient,
    ...(spectatorIntel ? { spectatorIntel } : {}),
    ...(cycleStepSnapshots && cycleStepSnapshots.length > 0 ? { cycleStepSnapshots } : {}),
    ...(state.phase === 'VOTE_RESULT' && state.lastVoteResolution
      ? { lastVoteResolution: state.lastVoteResolution }
      : {}),
    ...(report && (state.phase === 'DAY_REPORT' || state.phase === 'DISCUSSION_VOTE')
      ? {
          dayReportSummary: {
            corpseDiscoveries: report.corpseDiscoveries.map((d) => ({
              victimName: d.victimName,
              roomId: d.roomId,
              finderName: d.finderName,
              temperature: d.temperature
            })),
            missingNotices: report.missingNotices.map((m) => ({
              victimName: m.victimName,
              lastFloor: m.lastFloor
            })),
            tasksCompletedThisCycle: report.tasksCompletedThisCycle
          }
        }
      : {}),
    ...(state.phase === 'GAME_OVER' && state.result
      ? {
          gameOver: {
            winnerFaction: state.result.winnerFaction,
            reason: state.result.reason,
            cyclesPlayed: state.result.cyclesPlayed,
            players: state.result.players.map((p) => ({
              id: p.id,
              displayName: p.displayName,
              role: p.role,
              faction: p.faction,
              alive: p.alive,
              deathCycle: p.deathCycle
            }))
          }
        }
      : {})
  };
}

export interface ProjectedStepBundle {
  timeline: WebPlaybackTimeline;
  finalized: WebStepFinalizedPayload;
}

/**
 * Pure anti-cheat step playback & last-seen trail projector.
 * Computes continuous simplified waypoint-following samples and strictly strips any ticks where
 * an actor is hidden from the viewer, and strips identity/avatar fields from door/wall sightings.
 * Authorized omniscient spectators receive full explicit visibility across all actors.
 */
export function projectStepForPlayer(
  map: MapDefinition,
  stateAfterStep: GameState,
  stepResult: StepSimulationResult,
  viewerId: string,
  options: ProjectSnapshotOptions
): ProjectedStepBundle {
  const nodeMap = getNodeMap(map);
  const adjacency = buildAdjacency(map);
  const edgeWaypoints = buildEdgeWaypointLookup(map);
  const avatarUrls = options.avatarUrls;
  const isOmniscient = canViewSpectatorMap(stateAfterStep, viewerId);

  const viewerPathObj = stepResult.pathsByPlayer[viewerId];
  const viewerRoomFallback = stateAfterStep.players[viewerId]?.currentRoom ?? map.hubNodeId;
  const viewerPositions = viewerPathObj?.positions.length
    ? viewerPathObj.positions
    : [viewerRoomFallback];
  const viewerSegments = buildPolySegments(viewerPositions, nodeMap, edgeWaypoints);
  const viewerStartNode = nodeMap.get(viewerPositions[0]!) ?? nodeMap.get(map.hubNodeId)!;
  const viewerEndRoomId = viewerPathObj?.endRoomId ?? viewerPositions[viewerPositions.length - 1]!;

  // Use blackout state active during this step's sightings
  const blackoutNodeIds =
    stepResult.goodIntelByPlayer[viewerId]?.activeBlackoutNodeIds ??
    stepResult.devilIntelByPlayer[viewerId]?.activeBlackoutNodeIds ??
    stateAfterStep.activeBlackoutNodeIds;
  const blackoutSet = new Set(blackoutNodeIds);

  const maxTicks = Math.max(stepResult.maxTick, viewerSegments.length, 1);

  const viewerGoodIntel = stepResult.goodIntelByPlayer[viewerId];
  const viewerDevilIntel = stepResult.devilIntelByPlayer[viewerId];
  const viewerSightings = viewerGoodIntel?.sightings ?? viewerDevilIntel?.sightings ?? [];
  const engineExplicitIds = new Set<string>(
    viewerSightings
      .filter((s) => s.clueTier === 'explicit' && s.otherPlayerId)
      .map((s) => s.otherPlayerId!)
  );

  const sampleStep = 0.2;
  const totalSamples = Math.max(1, Math.round(maxTicks / sampleStep));
  const detectedActors: WebDetectedActorSpan[] = [];
  const lastSeenTrails: WebLastSeenTrail[] = [];
  let anonSpanCounter = 0;

  const otherPaths = Object.values(stepResult.pathsByPlayer).filter(
    (p) => p.playerId !== viewerId || isOmniscient
  );

  for (const actorPath of otherPaths) {
    if (actorPath.playerId === viewerId && !isOmniscient) continue;
    const actorPlayer = stateAfterStep.players[actorPath.playerId];
    if (!actorPlayer) continue;
    const actorSegments = buildPolySegments(actorPath.positions, nodeMap, edgeWaypoints);
    const actorAvatarUrl = avatarUrls?.get(actorPlayer.id);

    let currentSpanKeyframes: WebVisibleKeyframe[] = [];
    let currentSpanMaxTier: WebVisibilityTier | null = null;

    let bestTrailTier: WebVisibilityTier | null = null;
    let bestTrailSample: {
      u: number;
      tier: WebVisibilityTier;
      sample: ContinuousSample;
    } | null = null;

    const flushSpan = () => {
      if (currentSpanKeyframes.length === 0 || !currentSpanMaxTier) return;
      anonSpanCounter += 1;
      const isExplicit = currentSpanMaxTier === 'explicit';
      const span: WebDetectedActorSpan = {
        spanId: isExplicit ? `exp_${actorPath.playerId}_${anonSpanCounter}` : `anon_${anonSpanCounter}`,
        maxTier: currentSpanMaxTier,
        ...(isExplicit
          ? {
              actorId: actorPlayer.id,
              displayName: actorPlayer.displayName,
              initials: deriveInitials(actorPlayer.displayName),
              color: derivePlayerColor(actorPlayer.id),
              ...(actorAvatarUrl ? { avatarUrl: actorAvatarUrl } : {})
            }
          : {}),
        keyframes: currentSpanKeyframes
      };
      detectedActors.push(span);
      currentSpanKeyframes = [];
      currentSpanMaxTier = null;
    };

    for (let i = 0; i <= totalSamples; i++) {
      const u = i === totalSamples ? maxTicks : Number((i * sampleStep).toFixed(3));
      const vSample = samplePathAt(viewerPositions, viewerSegments, nodeMap, u);
      const aSample = samplePathAt(actorPath.positions, actorSegments, nodeMap, u);

      let vis: WebVisibilityTier | 'hidden';
      if (isOmniscient) {
        vis = 'explicit';
      } else {
        const suppressHubStart = !stepResult.isForcedReturn && stepResult.step === 1 && u < 0.25;
        vis = computeLegalVisibilityAtSample(
          vSample,
          aSample,
          nodeMap,
          adjacency,
          blackoutSet,
          map.hubNodeId,
          suppressHubStart
        );

        // Defense-in-depth: never upgrade to explicit unless engine also recorded an explicit sighting
        // OR they share the exact same non-blackout node at the final tick.
        if (
          vis === 'explicit' &&
          !engineExplicitIds.has(actorPlayer.id) &&
          !(
            u >= maxTicks - 0.001 &&
            aSample.nodeId === viewerEndRoomId &&
            !blackoutSet.has(viewerEndRoomId)
          )
        ) {
          vis = 'door';
        }
      }

      if (vis === 'hidden') {
        flushSpan();
        continue;
      }

      const nextRoomLabel = aSample.nextNodeId
        ? nodeMap.get(aSample.nextNodeId)?.shortLabel
        : undefined;

      currentSpanKeyframes.push({
        u,
        x: Number(aSample.x.toFixed(1)),
        y: Number(aSample.y.toFixed(1)),
        floor: aSample.floor,
        tier: vis,
        nodeId: aSample.nodeId,
        dirX: Number(aSample.dirX.toFixed(3)),
        dirY: Number(aSample.dirY.toFixed(3)),
        moving: aSample.moving,
        ...(nextRoomLabel ? { nextRoomLabel } : {})
      });

      if (!currentSpanMaxTier || tierRank(vis) > tierRank(currentSpanMaxTier)) {
        currentSpanMaxTier = vis;
      }

      if (!bestTrailTier || tierRank(vis) >= tierRank(bestTrailTier)) {
        bestTrailTier = vis;
        bestTrailSample = {
          u,
          tier: vis,
          sample: aSample
        };
      }
    }

    flushSpan();

    const endedTogetherVisible =
      !isOmniscient &&
      actorPath.endRoomId === viewerEndRoomId &&
      !blackoutSet.has(viewerEndRoomId);
    if (bestTrailSample && !endedTogetherVisible) {
      const isExplicit = bestTrailSample.tier === 'explicit';
      const nextRoomLabel = bestTrailSample.sample.nextNodeId
        ? nodeMap.get(bestTrailSample.sample.nextNodeId)?.shortLabel
        : undefined;
      lastSeenTrails.push({
        trailId: isExplicit ? `trail_${actorPlayer.id}` : `trail_anon_${lastSeenTrails.length + 1}`,
        type: bestTrailSample.tier,
        floor: bestTrailSample.sample.floor,
        nodeId: bestTrailSample.sample.nodeId,
        x: Number(bestTrailSample.sample.x.toFixed(1)),
        y: Number(bestTrailSample.sample.y.toFixed(1)),
        dirX: Number(bestTrailSample.sample.dirX.toFixed(3)),
        dirY: Number(bestTrailSample.sample.dirY.toFixed(3)),
        moving: bestTrailSample.sample.moving,
        ...(nextRoomLabel ? { nextRoomLabel } : {}),
        ...(isExplicit
          ? {
              actorId: actorPlayer.id,
              displayName: actorPlayer.displayName,
              initials: deriveInitials(actorPlayer.displayName),
              color: derivePlayerColor(actorPlayer.id),
              ...(actorAvatarUrl ? { avatarUrl: actorAvatarUrl } : {})
            }
          : {})
      });
    }
  }

  // Synthesize sanitized per-step clue logs
  const clueLogs: WebClueLogEntry[] = [];
  const endNode = nodeMap.get(viewerEndRoomId);

  if (isOmniscient) {
    clueLogs.push({
      id: `spec_step_${stepResult.cycle}_${stepResult.step}`,
      kind: 'explicit',
      tag: `PENGAMAT • L${stepResult.step}`,
      text: `Menampilkan seluruh pergerakan (${otherPaths.length} pemain).`,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
    for (const k of stepResult.kills) {
      const rName = nodeMap.get(k.roomId)?.shortLabel ?? k.roomId;
      clueLogs.push({
        id: `spec_kill_${k.corpseId}`,
        kind: 'alert',
        tag: 'ELIMINASI',
        text: `${k.victimName} dibunuh di ${rName} (${k.mode}).`,
        cycle: stepResult.cycle,
        step: stepResult.step
      });
    }
  } else {
    clueLogs.push({
      id: `route_${stepResult.cycle}_${stepResult.step}`,
      kind: 'implicit-door',
      tag: stepResult.isForcedReturn
        ? `SIKLUS ${stepResult.cycle} • KEMBALI`
        : `LANGKAH ${stepResult.step} • RUTE`,
      text:
        viewerPositions.length <= 1
          ? `Bertahan diam di ${endNode?.shortLabel ?? viewerEndRoomId} (${endNode?.floor ?? '1F'}).`
          : `Berjalan menuju ${endNode?.shortLabel ?? viewerEndRoomId} (${endNode?.floor ?? '1F'}) melewati ${viewerPositions.length - 1} ruas.`,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  for (const s of viewerSightings) {
    const locId = s.nodeId ?? s.edge?.[0] ?? viewerEndRoomId;
    const locNode = nodeMap.get(locId);
    const locLabel = locNode ? `${locNode.shortLabel} (${locNode.floor})` : locId;

    if (s.clueTier === 'explicit') {
      clueLogs.push({
        id: `sight_${s.encounterId}`,
        kind: 'explicit',
        tag: s.source === 'final_room' ? 'SERUANGAN AKHIR' : 'PAPASAN LANGSUNG',
        text: `Terlihat jelas: ${s.otherDisplayName} di sekitar ${locLabel}.`,
        cycle: stepResult.cycle,
        step: stepResult.step
      });
    } else if (s.clueTier === 'implicit_count') {
      clueLogs.push({
        id: `sight_${s.encounterId}`,
        kind: 'implicit-door',
        tag: 'SILUET PINTU (DOOR-SIGHT)',
        text: `Siluet (${s.count ?? 1} sosok) terlintas lewat celah pintu di ${locLabel}.`,
        cycle: stepResult.cycle,
        step: stepResult.step
      });
    } else {
      clueLogs.push({
        id: `sight_${s.encounterId}`,
        kind: 'implicit-wall',
        tag: s.obscuredByBlackout ? 'RUANG GELAP (BLACKOUT)' : 'SUARA BALIK TEMBOK',
        text: `Terdengar riak langkah samar dari arah ${locLabel}.`,
        cycle: stepResult.cycle,
        step: stepResult.step
      });
    }
  }

  for (const witness of viewerGoodIntel?.murderWitnesses ?? []) {
    const rName = nodeMap.get(witness.roomId)?.shortLabel ?? witness.roomId;
    clueLogs.push({
      id: `witness_${witness.victimId}`,
      kind: 'alert',
      tag: 'SAKSI PEMBUNUHAN!',
      text: `Kamu menyaksikan ${witness.killerName} menghabisi ${witness.victimName} di ${rName}!`,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  for (const scream of viewerGoodIntel?.murderScreams ?? []) {
    const rName = nodeMap.get(scream.roomId)?.shortLabel ?? scream.roomId;
    clueLogs.push({
      id: `scream_${scream.roomId}`,
      kind: 'alert',
      tag: 'TERIAKAN TERDENGAR',
      text: `Teriakan samar terdengar dari ruangan sekitar ${rName}!`,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  const gimmickOutcome = viewerGoodIntel?.gimmickOutcome ?? viewerDevilIntel?.gimmickOutcome;
  if (gimmickOutcome) {
    clueLogs.push({
      id: `gimmick_${gimmickOutcome.roomId}_${stepResult.step}`,
      kind: 'alert',
      tag: `GIMMICK • ${gimmickOutcome.gimmickName.toUpperCase()}`,
      text: gimmickOutcome.summary,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  const taskCompletion = viewerGoodIntel?.taskCompletion;
  if (taskCompletion) {
    clueLogs.push({
      id: `task_${taskCompletion.roomId}_${stepResult.step}`,
      kind: 'explicit',
      tag: taskCompletion.risk === 'high' ? 'TASK BERISIKO SELESAI' : 'TUGAS SELESAI',
      text: `${taskCompletion.taskTitle} selesai! ${taskCompletion.rewardClue}`,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  const tkpRevisit = viewerGoodIntel?.tkpRevisit ?? viewerDevilIntel?.tkpRevisit;
  if (tkpRevisit) {
    clueLogs.push({
      id: `tkp_${tkpRevisit.roomId}_${stepResult.step}`,
      kind: 'alert',
      tag: 'FORENSIK TKP',
      text: tkpRevisit.summary,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  if (viewerDevilIntel?.killSummary) {
    const k = viewerDevilIntel.killSummary;
    const rName = nodeMap.get(k.roomId)?.shortLabel ?? k.roomId;
    clueLogs.push({
      id: `kill_${k.targetId}`,
      kind: 'alert',
      tag: 'ELIMINASI BERHASIL',
      text: `${k.targetName} dihabisi di ${rName}.`,
      cycle: stepResult.cycle,
      step: stepResult.step
    });
  }

  const snapshot = projectSessionSnapshot(map, stateAfterStep, viewerId, {
    ...options,
    cycleStepResults: undefined
  });

  return {
    timeline: {
      cycle: stepResult.cycle,
      step: stepResult.step,
      isForcedReturn: stepResult.isForcedReturn,
      maxTicks,
      msPerTick: 720,
      viewerPath: [...viewerPositions],
      viewerInitialFloor: viewerStartNode.floor,
      blackoutNodeIds: [...blackoutNodeIds],
      detectedActors
    },
    finalized: {
      cycle: stepResult.cycle,
      step: stepResult.step,
      isForcedReturn: stepResult.isForcedReturn,
      viewerEndRoomId,
      viewerPath: [...viewerPositions],
      lastSeenTrails,
      clueLogs,
      ...(gimmickOutcome ? { gimmickSummary: gimmickOutcome.summary } : {}),
      ...(taskCompletion
        ? { taskSummary: `${taskCompletion.taskTitle}: ${taskCompletion.rewardClue}` }
        : {}),
      ...(tkpRevisit ? { tkpSummary: tkpRevisit.summary } : {}),
      snapshot
    }
  };
}
