export type GamePhase =
  | 'LOBBY'
  | 'BRIEFING_MEETING'
  | 'ROAMING_STEP'
  | 'ROAMING_PAUSE'
  | 'DAY_REPORT'
  | 'DISCUSSION_VOTE'
  | 'VOTE_RESULT'
  | 'GAME_OVER';

export type RoleId = 'civilian' | 'devil';

export type Faction = 'GOOD' | 'EVIL';

export type FloorId = 'B1F' | '1F' | '2F';

/**
 * 3-tier spatial clue model:
 * - implicit_presence: indoor wall audio or blackout-obscured sighting (blank silhouette `?`, no count/name)
 * - implicit_count: passing in front of a doorway (blank silhouette `×N`, no name)
 * - explicit: direct pass (same_node/edge_swap) or sharing final room of a step (Discord PFP + Name)
 */
export type ClueTier = 'implicit_presence' | 'implicit_count' | 'explicit';

export type SightingSource =
  | 'same_node'
  | 'edge_swap'
  | 'final_room'
  | 'door_sight'
  | 'wall_audio';

export type DevilActionMode = 'none' | 'ambush' | 'stalk';

export type SpectatorMapMode = 'off' | 'dead_only' | 'all';

export interface MapNode {
  id: string;
  name: string;
  shortLabel: string;
  floor: FloorId;
  x: number;
  y: number;
  wing: string;
  selectable?: boolean;
  isOutdoor?: boolean;
  isChokepoint?: boolean;
  /** Rooms visible through a doorway when passing this node (Implicit Lv2: count only, no name). */
  doorSightRoomIds?: string[];
  /** Indoor rooms adjacent behind a solid wall without a doorway (Implicit Lv1: presence only, indoor-only). */
  wallAdjacentRoomIds?: string[];
  /** Optional floor-local offset [dx, dy] for base room label placement to avoid walls/doorways. */
  labelOffset?: [number, number];
  /** Floor-local rectangular room interior [x1, y1, x2, y2] for full-room event washes. */
  roomBounds?: [number, number, number, number];
  /** Optional floor-local polygon vertices [[x,y], ...] for non-rectangular rooms (e.g. Sunroom, R. Rekreasi). */
  roomPolygon?: Array<[number, number]>;
}

export interface MapEdge {
  from: string;
  to: string;
  isStairs?: boolean;
  /** Optional polyline bends in floor-local coordinates so drawn paths follow corridors & doorways. */
  waypoints?: Array<[number, number]>;
}

export interface MapDefinition {
  id: string;
  name: string;
  width: number;
  height: number;
  hubNodeId: string;
  floorAssets?: Partial<Record<FloorId, string>>;
  nodes: MapNode[];
  edges: MapEdge[];
}

export interface GameConfig {
  themeId: string;
  evilCount: number;
  roamingStepsPerCycle: number;
  roamingStepDurationSeconds: number;
  roamingStepPauseSeconds: number;
  returnPrepPauseSeconds: number;
  briefingDurationSeconds: number;
  dayReportDurationSeconds: number;
  discussionVoteDurationSeconds: number;
  voteResultDurationSeconds: number;
  selectiveTaskRatio: number;
  highRiskTaskCount: number;
  spectatorMapMode: SpectatorMapMode;
  voiceSfxEnabled: boolean;
  stepAdvisorEnabled: boolean;
  webCompanionEnabled: boolean;
  minPlayers: number;
  maxPlayers: number;
  seed?: number;
}

export interface PlayerState {
  id: string;
  displayName: string;
  alive: boolean;
  spectator: boolean;
  isBotAi?: boolean;
  role: RoleId | null;
  faction: Faction | null;
  currentRoom: string;
  deathCycle: number | null;
  deathStep: number | null;
  deathCause: 'devil_kill' | 'day_vote' | null;
}

export interface TaskAssignment {
  playerId: string;
  roomId: string;
  risk: 'normal' | 'high';
  taskTitle: string;
  taskDescription: string;
  completed: boolean;
  completedStep?: number;
  rewardClue?: string;
}

export interface CorpseState {
  id: string;
  victimId: string;
  victimName: string;
  killerId: string;
  roomId: string;
  floor: FloorId;
  killedCycle: number;
  killedStep: number;
  /** Next step room the killer moved toward (for forensic escape-direction clue) */
  killerEscapeFloor?: FloorId;
  killerEscapeWing?: string;
  discovered: boolean;
  discoveredById?: string;
  discoveredByName?: string;
  discoveredCycle?: number;
  discoveredStep?: number;
  bodyTemperature?: 'warm' | 'cold';
  incineratedTamper: boolean;
  /** Active for post-meeting revisit once discovered and discussed in a meeting */
  tkpRevisitActive: boolean;
  forensicWipedByDevil: boolean;
  framedPlayerName?: string;
  investigatedByIds: string[];
}

export interface StepIntent {
  playerId: string;
  /** Node ID or 'STAY' */
  destinationRoomId: string;
  /** Devil Tick-0 kill target (must be an alive Good player currently in the Devil's starting room) */
  killTargetId?: string;
  /** Devil 1-step pure-movement follow target (active from Step 1, resets every step) */
  stalkTargetId?: string;
  /** Devil-only toggle to walk past undiscovered corpses silently without triggering discovery */
  ignoreCorpse?: boolean;
  /** Target player for room gimmicks like f1_courtroom Kotak Suara */
  gimmickTargetPlayerId?: string;
  /** Target room for Devil blackout breaker gimmicks */
  gimmickTargetRoomId?: string;
}

export interface PlayerTickPath {
  playerId: string;
  startRoomId: string;
  endRoomId: string;
  positions: string[];
  diedAtEnd?: boolean;
}

export interface Encounter {
  id: string;
  tick: number;
  kind: 'same_node' | 'edge_swap' | 'final_room';
  playerAId: string;
  playerBId: string;
  nodeId?: string;
  edge?: [string, string];
  obscuredByBlackout: boolean;
}

export interface DirectionalClue {
  id: string;
  observerId: string;
  tick: number;
  clueTier: ClueTier;
  source: 'door_sight' | 'wall_audio';
  roomId: string;
  subjectPlayerIds: string[];
  count?: number;
  obscuredByBlackout: boolean;
}

export interface MurderWitnessNotice {
  killerId: string;
  killerName: string;
  victimId: string;
  victimName: string;
  roomId: string;
}

export interface MurderScreamNotice {
  roomId: string;
}

export interface KilledVictimNotice {
  victimId: string;
  roomId: string;
  cycle: number;
  step: number;
}

export interface StepKill {
  corpseId: string;
  victimId: string;
  victimName: string;
  killerId: string;
  mode: 'same_room' | 'pre_return';
  roomId: string;
  cycle: number;
  step: number;
}

export interface AbortedKill {
  killerId: string;
  mode: 'kill' | 'stalk';
  roomId: string;
  reason:
    | 'not_in_same_room'
    | 'clinic_protected'
    | 'hub_step1_protected'
    | 'stalk_blocked'
    | 'quota_used'
    | 'invalid_target';
}

export interface CorpseDiscoveryEvent {
  corpseId: string;
  victimId: string;
  victimName: string;
  roomId: string;
  floor: FloorId;
  finderId: string;
  finderName: string;
  temperature: 'warm' | 'cold';
  cycle: number;
  step: number;
  /** True only when the victim died during the current cycle (triggers immediate Forced Return to courtroom). */
  triggersEmergencyMeeting?: boolean;
}

export interface MissingPlayerNotice {
  corpseId: string;
  victimId: string;
  victimName: string;
  lastFloor: FloorId;
}

export interface AbandonedTaskAnomaly {
  roomId: string;
  roomName: string;
  suspectNames: string[];
  blackoutApplied: boolean;
}

export interface GimmickOutcome {
  playerId: string;
  roomId: string;
  gimmickName: string;
  summary: string;
}

export interface TaskCompletionOutcome {
  playerId: string;
  roomId: string;
  risk: 'normal' | 'high';
  taskTitle: string;
  rewardClue: string;
  blockedDevilStalk: boolean;
}

export interface TkpRevisitOutcome {
  playerId: string;
  roomId: string;
  victimName: string;
  action: 'investigated' | 'tampered';
  summary: string;
}

export interface PersonalSighting {
  encounterId: string;
  tick: number;
  clueTier: ClueTier;
  source: SightingSource;
  otherPlayerId?: string;
  otherDisplayName: string;
  /** Defined only for explicit (1) and implicit_count (N); undefined for implicit_presence (?) */
  count?: number;
  nodeId?: string;
  edge?: [string, string];
  obscuredByBlackout: boolean;
}

export interface WitnessAlert {
  witnessPlayerId: string;
  witnessDisplayName: string;
  clueTier: ClueTier;
  source: SightingSource;
  tick: number;
  nodeId?: string;
  edge?: [string, string];
  obscuredByBlackout: boolean;
}

export interface SafeAlibiZones {
  emptyNodeIds: string[];
  emptyEdges: Array<[string, string]>;
}

export interface PublicStepIntel {
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  discoveredTkpRoomIds: string[];
  activeBlackoutNodeIds: string[];
  activeTaskCount: number;
  corpseDiscoveries: CorpseDiscoveryEvent[];
  missingNotices: MissingPlayerNotice[];
  abandonedAnomalies: AbandonedTaskAnomaly[];
}

export interface GoodStepIntel {
  playerId: string;
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  path: PlayerTickPath;
  sightings: PersonalSighting[];
  murderWitnesses?: MurderWitnessNotice[];
  murderScreams?: MurderScreamNotice[];
  gimmickOutcome?: GimmickOutcome;
  taskCompletion?: TaskCompletionOutcome;
  tkpRevisit?: TkpRevisitOutcome;
  currentTask?: TaskAssignment;
  activeBlackoutNodeIds: string[];
}

export interface DevilStepIntel {
  playerId: string;
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  path: PlayerTickPath;
  sightings: PersonalSighting[];
  teammates: Array<{
    playerId: string;
    displayName: string;
    endRoomId: string;
    path: PlayerTickPath;
  }>;
  witnessAlerts: WitnessAlert[];
  safeAlibiZones: SafeAlibiZones;
  /** Rooms currently holding uncompleted High-Risk Tasks (Devil Radar!) */
  highRiskTaskRoomIds: string[];
  /** Solo rooms occupied by Good players at end of previous step (Devil scent!) */
  previousStepSoloRooms: string[];
  killSummary?: {
    targetId: string;
    targetName: string;
    roomId: string;
    mode: 'same_room' | 'pre_return';
  };
  abortedKill?: AbortedKill;
  gimmickOutcome?: GimmickOutcome;
  tkpRevisit?: TkpRevisitOutcome;
  activeBlackoutNodeIds: string[];
}

export interface DevilHistoryEntry {
  cycle: number;
  step: number;
  roomId: string;
  devilId: string;
}

export interface StepSimulationResult {
  cycle: number;
  step: number;
  isForcedReturn: boolean;
  maxTick: number;
  pathsByPlayer: Record<string, PlayerTickPath>;
  encounters: Encounter[];
  directionalClues: DirectionalClue[];
  kills: StepKill[];
  abortedKills: AbortedKill[];
  killedNotices: Record<string, KilledVictimNotice>;
  murderWitnessesByPlayer: Record<string, MurderWitnessNotice[]>;
  murderScreamsByPlayer: Record<string, MurderScreamNotice[]>;
  corpseDiscoveries: CorpseDiscoveryEvent[];
  gimmickOutcomes: GimmickOutcome[];
  taskCompletions: TaskCompletionOutcome[];
  tkpRevisits: TkpRevisitOutcome[];
  nextCorpses: CorpseState[];
  blackoutNodeIdsAfter: string[];
  devilStalkBlockedNextStep: boolean;
  incineratorUsed: boolean;
  trafficByRoom: Record<string, number>;
  soloGoodRoomsEnd: string[];
  publicIntel: PublicStepIntel;
  goodIntelByPlayer: Record<string, GoodStepIntel>;
  devilIntelByPlayer: Record<string, DevilStepIntel>;
}

export interface CycleReport {
  cycle: number;
  trigger: 'corpse_discovered' | 'steps_completed';
  corpseDiscoveries: CorpseDiscoveryEvent[];
  missingNotices: MissingPlayerNotice[];
  abandonedAnomalies: AbandonedTaskAnomaly[];
  tasksCompletedThisCycle: number;
  forcedReturnResult: StepSimulationResult;
}

export interface VoteResolution {
  executedPlayerId: string | null;
  executedDisplayName: string | null;
  skipped: boolean;
  reason: 'majority_execution' | 'majority_skip' | 'plurality_execution' | 'tie_no_execution' | 'no_votes';
  tally: Record<string, number>;
}

export interface GameResult {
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
    deathStep: number | null;
    deathCause: 'devil_kill' | 'day_vote' | null;
  }>;
  taskProgress: {
    completedTotal: number;
  };
  endedAtIso: string;
}

export interface GameState {
  phase: GamePhase;
  cycle: number;
  step: number;
  config: GameConfig;
  hostId: string | null;
  hostTransferVotes: Record<string, string>;
  readyToRoamIds: string[];
  players: Record<string, PlayerState>;
  playerOrder: string[];
  corpses: CorpseState[];
  /** Corpse discoveries logged during the current cycle (including prior-cycle corpses that did not trigger emergency return). */
  cycleDiscoveredCorpses: CorpseDiscoveryEvent[];
  cycleKillUsed: boolean;
  devilStalkBlockedNextStep: boolean;
  incineratorUsedThisCycle: boolean;
  devilStepHistory: DevilHistoryEntry[];
  previousStepTraffic: Record<string, number>;
  previousStepSoloRooms: string[];
  activeBlackoutNodeIds: string[];
  cycleTasks: Record<string, TaskAssignment>;
  stepIntents: Record<string, StepIntent>;
  lastStepResult: StepSimulationResult | null;
  lastCycleReport: CycleReport | null;
  votes: Record<string, string>;
  lastVoteByVoter: Record<string, string>;
  lastVoteResolution: VoteResolution | null;
  tasksCompletedTotal: number;
  result: GameResult | null;
  seedState: number;
}
