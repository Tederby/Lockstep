export type GamePhase =
  | 'LOBBY'
  | 'NIGHT_PREP'
  | 'NIGHT_ACTION'
  | 'DAY_REPORT'
  | 'DISCUSSION_VOTE'
  | 'GAME_OVER';

export type RoleId = 'civilian' | 'killer' | 'analyst' | 'medic';

export type Faction = 'GOOD' | 'EVIL';

export type FloorId = 'B1F' | '1F' | '2F';

export type ClueType = 'explicit' | 'implicit';

export type SightingSource = 'same_node' | 'edge_swap' | 'door_sight' | 'wall_audio';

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
  /** Rooms visible through a doorway when passing this node (Explicit clue: PFP + Name). */
  doorSightRoomIds?: string[];
  /** Indoor rooms adjacent behind a solid wall without a doorway (Implicit clue: blank silhouette, indoor-only). */
  wallAdjacentRoomIds?: string[];
  /** Optional floor-local offset [dx, dy] for base room label placement to avoid walls/doorways. */
  labelOffset?: [number, number];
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
  night1NoKill: boolean;
  nightDurationSeconds: number;
  dayReportDurationSeconds: number;
  discussionVoteDurationSeconds: number;
  selectiveTaskRatio: number;
  includeAnalyst: boolean;
  includeMedic: boolean;
  minPlayers: number;
  maxPlayers: number;
  seed?: number;
}

export interface PlayerState {
  id: string;
  displayName: string;
  alive: boolean;
  spectator: boolean;
  role: RoleId | null;
  faction: Faction | null;
  currentRoom: string;
  lastProtectedTargetId: string | null;
  deathRound: number | null;
  deathCause: 'night_kill' | 'day_vote' | null;
}

export interface TaskAssignment {
  playerId: string;
  roomId: string;
  taskTitle: string;
  taskDescription: string;
}

export interface NightIntent {
  playerId: string;
  standbyRoomId: string;
  performTask?: boolean;
  killTargetId?: string;
  protectTargetId?: string;
  inspectMode?: 'room' | 'player';
  inspectTargetId?: string;
}

export interface PathWaypoint {
  roomId: string;
  kind: 'start' | 'task' | 'kill_site' | 'standby';
  tick: number;
}

export interface PlayerTickPath {
  playerId: string;
  startRoomId: string;
  standbyRoomId: string;
  staggerTicks: number;
  positions: string[];
  waypoints: PathWaypoint[];
  diedAtTick?: number;
  diedAtRoomId?: string;
}

export interface Encounter {
  id: string;
  tick: number;
  kind: 'same_node' | 'edge_swap';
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
  clueType: ClueType;
  source: 'door_sight' | 'wall_audio';
  roomId: string;
  subjectPlayerIds: string[];
  obscuredByBlackout: boolean;
}

export interface NightDeath {
  victimId: string;
  victimName: string;
  killerId: string;
  roomId: string;
  tick: number;
}

export interface BlockedKill {
  killerId: string;
  targetId: string;
  medicId: string;
  roomId: string;
  tick: number;
}

export interface TaskOutcome {
  playerId: string;
  roomId: string;
  taskTitle: string;
  completed: boolean;
  reason: 'completed' | 'abandoned' | 'interrupted_by_death';
  localClue?: string;
}

export interface AnalystReport {
  analystId: string;
  mode: 'room' | 'player';
  targetId: string;
  summary: string;
  visitors?: Array<{
    playerId?: string;
    displayName: string;
    tick: number;
    obscured: boolean;
  }>;
  playerTrace?: Array<{
    roomId: string;
    tick: number;
  }>;
}

export interface PersonalSighting {
  encounterId: string;
  tick: number;
  clueType: ClueType;
  source: SightingSource;
  kind: 'same_node' | 'edge_swap';
  otherPlayerId?: string;
  otherDisplayName: string;
  count: number;
  nodeId?: string;
  edge?: [string, string];
  obscuredByBlackout: boolean;
}

export interface WitnessAlert {
  witnessPlayerId: string;
  witnessDisplayName: string;
  clueType: ClueType;
  source: SightingSource;
  tick: number;
  kind: 'same_node' | 'edge_swap';
  nodeId?: string;
  edge?: [string, string];
  obscuredByBlackout: boolean;
}

export interface SafeAlibiZones {
  emptyNodeIds: string[];
  emptyEdges: Array<[string, string]>;
}

export interface PublicIntel {
  round: number;
  deaths: Array<{
    victimId: string;
    victimName: string;
    roomId: string;
  }>;
  activeBlackoutNodeIds: string[];
  nextBlackoutNodeIds: string[];
  systemAnomalyNodeIds: string[];
  taskProgress: {
    completedTotal: number;
    targetTotal: number;
  };
  noKillNight: boolean;
}

export interface GoodPersonalIntel {
  playerId: string;
  round: number;
  path: PlayerTickPath;
  sightings: PersonalSighting[];
  taskOutcome?: TaskOutcome;
  analystReport?: AnalystReport;
  medicSavedTarget?: boolean;
  activeBlackoutNodeIds: string[];
}

export interface EvilTacticalIntel {
  playerId: string;
  round: number;
  path: PlayerTickPath;
  sightings: PersonalSighting[];
  teammates: Array<{
    playerId: string;
    displayName: string;
    standbyRoomId: string;
    path: PlayerTickPath;
  }>;
  witnessAlerts: WitnessAlert[];
  safeAlibiZones: SafeAlibiZones;
  killSummary?: {
    targetId: string;
    targetName: string;
    roomId: string;
    blocked: boolean;
    tick: number;
  };
  activeBlackoutNodeIds: string[];
}

export interface NightSimulationResult {
  round: number;
  maxTick: number;
  pathsByPlayer: Record<string, PlayerTickPath>;
  encounters: Encounter[];
  directionalClues: DirectionalClue[];
  deaths: NightDeath[];
  blockedKills: BlockedKill[];
  taskOutcomes: TaskOutcome[];
  analystReports: Record<string, AnalystReport>;
  activeBlackoutNodeIds: string[];
  nextBlackoutNodeIds: string[];
  publicIntel: PublicIntel;
  goodIntelByPlayer: Record<string, GoodPersonalIntel>;
  evilIntelByPlayer: Record<string, EvilTacticalIntel>;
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
  roundsPlayed: number;
  players: Array<{
    id: string;
    displayName: string;
    role: RoleId;
    faction: Faction;
    alive: boolean;
    deathRound: number | null;
    deathCause: 'night_kill' | 'day_vote' | null;
  }>;
  taskProgress: {
    completedTotal: number;
    targetTotal: number;
  };
  endedAtIso: string;
}

export interface GameState {
  phase: GamePhase;
  round: number;
  config: GameConfig;
  players: Record<string, PlayerState>;
  playerOrder: string[];
  activeBlackoutNodeIds: string[];
  currentNightTasks: Record<string, TaskAssignment>;
  nightIntents: Record<string, NightIntent>;
  lastNightResult: NightSimulationResult | null;
  votes: Record<string, string>;
  lastVoteResolution: VoteResolution | null;
  tasksCompletedTotal: number;
  taskGoalTotal: number;
  result: GameResult | null;
  seedState: number;
}
