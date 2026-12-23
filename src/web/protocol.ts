import type {
  Faction,
  FloorId,
  GamePhase,
  RoleId,
  VoteResolution
} from '../engine/types.js';

export type WebVisibilityTier = 'explicit' | 'door' | 'wall';

export interface WebPublicPlayer {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  avatarUrl?: string;
  alive: boolean;
  spectator: boolean;
  isBotAi?: boolean;
  readyToRoam?: boolean;
  hasSubmittedStep?: boolean;
  hasVoted?: boolean;
  deathCycle: number | null;
}

export interface WebRoommateBadge {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  avatarUrl?: string;
}

export interface WebWitnessAlertSummary {
  witnessDisplayName: string;
  clueTier: 'explicit' | 'implicit_count' | 'implicit_presence';
  nodeId?: string;
}

export interface WebDevilSelfIntel {
  cycleKillUsed: boolean;
  stalkBlockedNextStep: boolean;
  highRiskTaskRoomIds: string[];
  previousStepSoloRooms: string[];
  safeAlibiRoomIds: string[];
  witnessAlerts: WebWitnessAlertSummary[];
  teammates: Array<{
    id: string;
    displayName: string;
    currentRoomId: string;
    avatarUrl?: string;
  }>;
  killableTargets: Array<{
    id: string;
    displayName: string;
  }>;
}

export interface WebSpectatorActor {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  avatarUrl?: string;
  role: RoleId | null;
  faction: Faction | null;
  alive: boolean;
  currentRoomId: string;
}

export interface WebSpectatorIntel {
  actors: WebSpectatorActor[];
  devilRoutes: Array<{ playerId: string; displayName: string; path: string[] }>;
  allCorpses: Array<{
    corpseId: string;
    victimName: string;
    roomId: string;
    floor: FloorId;
    discovered: boolean;
  }>;
  highRiskTaskRoomIds: string[];
}

export interface WebStepRecommendation {
  category: 'objective' | 'intel' | 'safe' | 'hunt' | 'sabotage' | 'alibi';
  badge: string;
  roomId?: string;
  actionHint: string;
  reason: string;
}

export interface WebPrivateSelf {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  avatarUrl?: string;
  alive: boolean;
  spectator: boolean;
  role: RoleId | null;
  faction: Faction | null;
  currentRoomId: string;
  submittedDestinationRoomId?: string;
  armedKillTargetId?: string;
  stalkTargetId?: string;
  ignoreCorpse?: boolean;
  gimmickTargetPlayerId?: string;
  gimmickTargetRoomId?: string;
  currentTask?: {
    roomId: string;
    risk: 'normal' | 'high';
    taskTitle: string;
    taskDescription: string;
    completed: boolean;
  };
  /** Only players legally visible in the exact same non-blackout room as viewer. */
  visibleRoommates: WebRoommateBadge[];
  /** Zero-leak tactical recommendations when stepAdvisorEnabled is active. */
  stepRecommendations?: WebStepRecommendation[];
  /** Strictly omitted unless viewer.role === 'devil'. */
  devilIntel?: WebDevilSelfIntel;
}

export interface WebPublicCorpseMarker {
  corpseId: string;
  victimName: string;
  roomId: string;
  floor: FloorId;
  tkpRevisitActive: boolean;
}

export interface WebClueLogEntry {
  id: string;
  kind: 'explicit' | 'implicit-door' | 'implicit-wall' | 'alert';
  tag: string;
  text: string;
  cycle: number;
  step: number;
}

export interface WebLastSeenTrail {
  trailId: string;
  type: WebVisibilityTier;
  floor: FloorId;
  nodeId: string;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  moving: boolean;
  nextRoomLabel?: string;
  /** Strictly present ONLY when type === 'explicit'. */
  actorId?: string;
  displayName?: string;
  initials?: string;
  color?: string;
  avatarUrl?: string;
}

export interface WebCycleStepSnapshot {
  step: number;
  isForcedReturn: boolean;
  viewerPath: string[];
  viewerEndRoomId: string;
  lastSeenTrails: WebLastSeenTrail[];
  clueLogs: WebClueLogEntry[];
  gimmickSummary?: string;
  taskSummary?: string;
  tkpSummary?: string;
}

export interface WebChatMessage {
  id: string;
  channel: 'graveyard';
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string;
  source: 'pwa' | 'discord';
  text: string;
  timestampMs: number;
}

export interface WebSessionSnapshot {
  guildId: string;
  phase: GamePhase;
  cycle: number;
  step: number;
  maxSteps: number;
  phaseEndsAtUnix?: number;
  isManualDevTest: boolean;
  activeBlackoutNodeIds: string[];
  discoveredCorpses: WebPublicCorpseMarker[];
  players: WebPublicPlayer[];
  self: WebPrivateSelf;
  canViewOmniscient: boolean;
  /** Strictly omitted unless canViewOmniscient === true. */
  spectatorIntel?: WebSpectatorIntel;
  /** Per-step snapshots for the current cycle during DAY_REPORT / DISCUSSION_VOTE / VOTE_RESULT. */
  cycleStepSnapshots?: WebCycleStepSnapshot[];
  lastVoteResolution?: VoteResolution | null;
  dayReportSummary?: {
    corpseDiscoveries: Array<{
      victimName: string;
      roomId: string;
      finderName: string;
      temperature: 'warm' | 'cold';
    }>;
    missingNotices: Array<{
      victimName: string;
      lastFloor: FloorId;
    }>;
    tasksCompletedThisCycle: number;
  };
  gameOver?: {
    winnerFaction: Faction;
    reason: 'all_evil_eliminated' | 'evil_parity_reached';
    cyclesPlayed: number;
    players: Array<{
      id: string;
      displayName: string;
      role: RoleId;
      faction: Faction;
      alive: boolean;
      deathCycle: number | null;
    }>;
  };
}

export interface WebPhaseChangedPayload {
  phase: GamePhase;
  cycle: number;
  step: number;
  maxSteps: number;
  phaseEndsAtUnix?: number;
  snapshot: WebSessionSnapshot;
}

export interface WebVisibleKeyframe {
  /** Continuous tick index in [0, maxTicks] */
  u: number;
  x: number;
  y: number;
  floor: FloorId;
  tier: WebVisibilityTier;
  nodeId: string;
  dirX: number;
  dirY: number;
  moving: boolean;
  nextRoomLabel?: string;
}

export interface WebDetectedActorSpan {
  /** Ephemeral opaque span identifier (never leaks real userId for non-explicit spans). */
  spanId: string;
  maxTier: WebVisibilityTier;
  /** Strictly present ONLY when maxTier === 'explicit'. */
  actorId?: string;
  displayName?: string;
  initials?: string;
  color?: string;
  avatarUrl?: string;
  keyframes: WebVisibleKeyframe[];
}

export interface WebPlaybackTimeline {
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  maxTicks: number;
  msPerTick: number;
  viewerPath: string[];
  viewerInitialFloor: FloorId;
  blackoutNodeIds: string[];
  detectedActors: WebDetectedActorSpan[];
}

export interface WebStepFinalizedPayload {
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  viewerEndRoomId: string;
  viewerPath: string[];
  lastSeenTrails: WebLastSeenTrail[];
  clueLogs: WebClueLogEntry[];
  gimmickSummary?: string;
  taskSummary?: string;
  tkpSummary?: string;
  snapshot: WebSessionSnapshot;
}

export type ServerToClientMessage =
  | { type: 'SESSION_SNAPSHOT'; payload: WebSessionSnapshot }
  | { type: 'PHASE_CHANGED'; payload: WebPhaseChangedPayload }
  | { type: 'STEP_PLAYBACK_TIMELINE'; payload: WebPlaybackTimeline }
  | { type: 'STEP_FINALIZED'; payload: WebStepFinalizedPayload }
  | { type: 'CHAT_HISTORY'; payload: WebChatMessage[] }
  | { type: 'CHAT_MESSAGE'; payload: WebChatMessage }
  | {
      type: 'SESSION_STOPPED';
      reason: 'reset' | 'stopped' | 'web_disabled';
      message: string;
    }
  | { type: 'PONG'; serverTimeMs: number }
  | { type: 'ERROR'; code: string; message: string };

export type ClientToServerMessage =
  | {
      type: 'SUBMIT_STEP_INTENT';
      destinationRoomId: string;
      killTargetId?: string;
      stalkTargetId?: string;
      ignoreCorpse?: boolean;
      gimmickTargetPlayerId?: string;
      gimmickTargetRoomId?: string;
    }
  | {
      type: 'CAST_VOTE';
      targetId: string;
    }
  | {
      type: 'TOGGLE_BRIEFING_READY';
    }
  | {
      type: 'SEND_CHAT';
      channel: 'graveyard';
      text: string;
    }
  | {
      type: 'PING';
      clientTimeMs?: number;
    };
