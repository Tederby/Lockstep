import type {
  Faction,
  GameConfig,
  GameResult,
  GameState,
  MapDefinition,
  NightIntent,
  NightSimulationResult,
  PlayerState,
  RoleId,
  VoteResolution
} from './types.js';
import { createSeededRng } from './rng.js';
import { assignSelectiveTasks, type TaskTemplate } from './tasks.js';
import { simulateNight } from './simulation.js';

export interface StartGameOptions {
  taskTemplates?: readonly TaskTemplate[];
  seed?: number;
}

export interface ResolveNightOptions {
  unknownSilhouetteLabel?: string;
  formatAdjacentFound?: (roomNames: string[]) => string;
  formatAdjacentQuiet?: string;
  nowIso?: string;
}

export function createInitialGameState(
  config: GameConfig,
  map: MapDefinition,
  initialSeed?: number
): GameState {
  const seed = initialSeed ?? config.seed ?? 0x51a7c3e9;
  return {
    phase: 'LOBBY',
    round: 0,
    config: { ...config },
    players: {},
    playerOrder: [],
    activeBlackoutNodeIds: [],
    currentNightTasks: {},
    nightIntents: {},
    lastNightResult: null,
    votes: {},
    lastVoteResolution: null,
    tasksCompletedTotal: 0,
    taskGoalTotal: 0,
    result: null,
    seedState: seed >>> 0
  };
}

export function updateLobbyConfig(state: GameState, patch: Partial<GameConfig>): GameState {
  if (state.phase !== 'LOBBY') {
    throw new Error('Config can only be modified during LOBBY phase');
  }
  return {
    ...state,
    config: {
      ...state.config,
      ...patch
    }
  };
}

export function registerPlayer(
  state: GameState,
  playerId: string,
  displayName: string,
  hubNodeId: string,
  forceSpectator = false
): GameState {
  const existing = state.players[playerId];
  if (existing) {
    return {
      ...state,
      players: {
        ...state.players,
        [playerId]: {
          ...existing,
          displayName
        }
      }
    };
  }

  const isSpectator = state.phase !== 'LOBBY' || forceSpectator;
  const newPlayer: PlayerState = {
    id: playerId,
    displayName,
    alive: !isSpectator,
    spectator: isSpectator,
    role: null,
    faction: null,
    currentRoom: hubNodeId,
    lastProtectedTargetId: null,
    deathRound: null,
    deathCause: null
  };

  return {
    ...state,
    players: {
      ...state.players,
      [playerId]: newPlayer
    },
    playerOrder: [...state.playerOrder, playerId]
  };
}

export function unregisterPlayerInLobby(state: GameState, playerId: string): GameState {
  if (state.phase !== 'LOBBY') {
    return state;
  }
  if (!state.players[playerId]) {
    return state;
  }
  const nextPlayers = { ...state.players };
  delete nextPlayers[playerId];
  return {
    ...state,
    players: nextPlayers,
    playerOrder: state.playerOrder.filter((id) => id !== playerId)
  };
}

export function toggleSpectatorInLobby(state: GameState, playerId: string): GameState {
  if (state.phase !== 'LOBBY') {
    throw new Error('Spectator mode can only be toggled in LOBBY');
  }
  const existing = state.players[playerId];
  if (!existing) {
    throw new Error(`Player not found: ${playerId}`);
  }
  const nextSpectator = !existing.spectator;
  return {
    ...state,
    players: {
      ...state.players,
      [playerId]: {
        ...existing,
        spectator: nextSpectator,
        alive: !nextSpectator
      }
    }
  };
}

export function getActivePlayers(state: GameState): PlayerState[] {
  return state.playerOrder
    .map((id) => state.players[id]!)
    .filter((p) => !p.spectator);
}

export function getAlivePlayers(state: GameState): PlayerState[] {
  return state.playerOrder
    .map((id) => state.players[id]!)
    .filter((p) => p.alive && !p.spectator);
}

export function checkWinCondition(state: GameState, nowIso = new Date().toISOString()): GameResult | null {
  const active = getActivePlayers(state);
  const aliveGood = active.filter((p) => p.alive && p.faction === 'GOOD').length;
  const aliveEvil = active.filter((p) => p.alive && p.faction === 'EVIL').length;

  let winnerFaction: Faction | null = null;
  let reason: GameResult['reason'] | null = null;

  if (aliveEvil === 0) {
    winnerFaction = 'GOOD';
    reason = 'all_evil_eliminated';
  } else if (aliveEvil >= aliveGood) {
    winnerFaction = 'EVIL';
    reason = 'evil_parity_reached';
  }

  if (!winnerFaction || !reason) {
    return null;
  }

  return {
    winnerFaction,
    reason,
    roundsPlayed: state.round,
    players: active.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      role: p.role ?? 'civilian',
      faction: p.faction ?? 'GOOD',
      alive: p.alive,
      deathRound: p.deathRound,
      deathCause: p.deathCause
    })),
    taskProgress: {
      completedTotal: state.tasksCompletedTotal,
      targetTotal: state.taskGoalTotal
    },
    endedAtIso: nowIso
  };
}

export function startGame(
  state: GameState,
  map: MapDefinition,
  options: StartGameOptions = {}
): GameState {
  if (state.phase !== 'LOBBY') {
    throw new Error(`Cannot start game from phase ${state.phase}`);
  }

  const active = getActivePlayers(state);
  if (active.length < state.config.minPlayers) {
    throw new Error(
      `Need at least ${state.config.minPlayers} active players to start, currently have ${active.length}`
    );
  }
  if (active.length > state.config.maxPlayers) {
    throw new Error(
      `Maximum ${state.config.maxPlayers} active players allowed, currently have ${active.length}`
    );
  }

  const maxAllowedEvil = Math.max(1, Math.floor((active.length - 1) / 2));
  const evilCount = Math.max(1, Math.min(state.config.evilCount, maxAllowedEvil));
  const goodCount = active.length - evilCount;

  const rolesDeck: RoleId[] = [];
  for (let i = 0; i < evilCount; i++) {
    rolesDeck.push('killer');
  }
  let remainingGood = goodCount;
  if (state.config.includeAnalyst && remainingGood > 0) {
    rolesDeck.push('analyst');
    remainingGood -= 1;
  }
  if (state.config.includeMedic && remainingGood > 0) {
    rolesDeck.push('medic');
    remainingGood -= 1;
  }
  while (remainingGood > 0) {
    rolesDeck.push('civilian');
    remainingGood -= 1;
  }

  const rng = createSeededRng(options.seed ?? state.seedState);
  const shuffledRoles = rng.shuffle(rolesDeck);

  const nextPlayers: Record<string, PlayerState> = { ...state.players };
  active.forEach((player, idx) => {
    const role = shuffledRoles[idx]!;
    const faction: Faction = role === 'killer' ? 'EVIL' : 'GOOD';
    nextPlayers[player.id] = {
      ...player,
      alive: true,
      role,
      faction,
      currentRoom: map.hubNodeId,
      lastProtectedTargetId: null,
      deathRound: null,
      deathCause: null
    };
  });

  const activeAfterAssign = state.playerOrder
    .map((id) => nextPlayers[id]!)
    .filter((p) => !p.spectator);

  const currentNightTasks = assignSelectiveTasks(
    activeAfterAssign,
    map,
    state.config.selectiveTaskRatio,
    rng,
    options.taskTemplates
  );

  const taskGoalTotal = Math.max(2, goodCount * 2);

  return {
    ...state,
    phase: 'NIGHT_PREP',
    round: 1,
    players: nextPlayers,
    activeBlackoutNodeIds: [],
    currentNightTasks,
    nightIntents: {},
    lastNightResult: null,
    votes: {},
    lastVoteResolution: null,
    tasksCompletedTotal: 0,
    taskGoalTotal,
    result: null,
    seedState: rng.getState()
  };
}

export function submitNightIntent(
  state: GameState,
  intent: NightIntent,
  map: MapDefinition
): GameState {
  if (state.phase !== 'NIGHT_PREP' && state.phase !== 'NIGHT_ACTION') {
    throw new Error(`Cannot submit night intent during phase ${state.phase}`);
  }
  const player = state.players[intent.playerId];
  if (!player || !player.alive || player.spectator) {
    throw new Error(`Player ${intent.playerId} is not an active alive player`);
  }
  if (!map.nodes.some((n) => n.id === intent.standbyRoomId)) {
    throw new Error(`Invalid standbyRoomId: ${intent.standbyRoomId}`);
  }

  const sanitized: NightIntent = {
    playerId: intent.playerId,
    standbyRoomId: intent.standbyRoomId,
    performTask: Boolean(intent.performTask && state.currentNightTasks[intent.playerId])
  };

  if (player.role === 'killer' && intent.killTargetId) {
    const canKill = !(state.round === 1 && state.config.night1NoKill);
    const target = state.players[intent.killTargetId];
    if (canKill && target && target.alive && !target.spectator && target.faction !== 'EVIL') {
      sanitized.killTargetId = intent.killTargetId;
    }
  }

  if (player.role === 'medic' && intent.protectTargetId) {
    const target = state.players[intent.protectTargetId];
    if (
      target &&
      target.alive &&
      !target.spectator &&
      player.lastProtectedTargetId !== intent.protectTargetId
    ) {
      sanitized.protectTargetId = intent.protectTargetId;
    }
  }

  if (player.role === 'analyst' && intent.inspectMode && intent.inspectTargetId) {
    if (intent.inspectMode === 'room' && map.nodes.some((n) => n.id === intent.inspectTargetId)) {
      sanitized.inspectMode = 'room';
      sanitized.inspectTargetId = intent.inspectTargetId;
    } else if (
      intent.inspectMode === 'player' &&
      state.players[intent.inspectTargetId]?.alive &&
      !state.players[intent.inspectTargetId]?.spectator &&
      intent.inspectTargetId !== player.id
    ) {
      sanitized.inspectMode = 'player';
      sanitized.inspectTargetId = intent.inspectTargetId;
    }
  }

  return {
    ...state,
    nightIntents: {
      ...state.nightIntents,
      [intent.playerId]: sanitized
    }
  };
}

export function haveAllAliveSubmittedNightIntents(state: GameState): boolean {
  const alive = getAlivePlayers(state);
  return alive.length > 0 && alive.every((p) => state.nightIntents[p.id] !== undefined);
}

export function resolveNightPhase(
  state: GameState,
  map: MapDefinition,
  options: ResolveNightOptions = {}
): { state: GameState; simulation: NightSimulationResult } {
  if (state.phase !== 'NIGHT_PREP' && state.phase !== 'NIGHT_ACTION') {
    throw new Error(`Cannot resolve night from phase ${state.phase}`);
  }

  const rng = createSeededRng(state.seedState);
  const simulation = simulateNight({
    round: state.round,
    map,
    players: state.players,
    playerOrder: state.playerOrder,
    intents: state.nightIntents,
    taskAssignments: state.currentNightTasks,
    activeBlackoutNodeIds: state.activeBlackoutNodeIds,
    night1NoKill: state.config.night1NoKill,
    tasksCompletedBeforeNight: state.tasksCompletedTotal,
    taskGoalTotal: state.taskGoalTotal,
    rng,
    unknownSilhouetteLabel: options.unknownSilhouetteLabel,
    formatAdjacentFound: options.formatAdjacentFound,
    formatAdjacentQuiet: options.formatAdjacentQuiet
  });

  const nextPlayers: Record<string, PlayerState> = { ...state.players };
  const deathByVictim = new Map(simulation.deaths.map((d) => [d.victimId, d]));

  for (const playerId of state.playerOrder) {
    const player = nextPlayers[playerId]!;
    if (!player.alive || player.spectator) continue;

    const path = simulation.pathsByPlayer[playerId];
    const death = deathByVictim.get(playerId);
    const intent = state.nightIntents[playerId];

    let nextLastProtected = player.lastProtectedTargetId;
    if (player.role === 'medic') {
      nextLastProtected = intent?.protectTargetId ?? null;
    }

    if (death) {
      nextPlayers[playerId] = {
        ...player,
        alive: false,
        currentRoom: death.roomId,
        deathRound: state.round,
        deathCause: 'night_kill',
        lastProtectedTargetId: nextLastProtected
      };
    } else if (path) {
      nextPlayers[playerId] = {
        ...player,
        currentRoom: path.standbyRoomId,
        lastProtectedTargetId: nextLastProtected
      };
    }
  }

  const completedThisNight = simulation.taskOutcomes.filter((t) => t.completed).length;

  let nextState: GameState = {
    ...state,
    phase: 'DAY_REPORT',
    players: nextPlayers,
    lastNightResult: simulation,
    activeBlackoutNodeIds: simulation.nextBlackoutNodeIds,
    tasksCompletedTotal: state.tasksCompletedTotal + completedThisNight,
    votes: {},
    lastVoteResolution: null,
    seedState: rng.getState()
  };

  const gameResult = checkWinCondition(nextState, options.nowIso);
  if (gameResult) {
    nextState = {
      ...nextState,
      phase: 'GAME_OVER',
      result: gameResult
    };
  }

  return { state: nextState, simulation };
}

export function enterDiscussionVote(state: GameState): GameState {
  if (state.phase !== 'DAY_REPORT') {
    throw new Error(`Cannot enter DISCUSSION_VOTE from phase ${state.phase}`);
  }
  return {
    ...state,
    phase: 'DISCUSSION_VOTE',
    votes: {},
    lastVoteResolution: null
  };
}

export function castVote(
  state: GameState,
  voterId: string,
  targetIdOrSkip: string
): { state: GameState; majorityReached: boolean } {
  if (state.phase !== 'DISCUSSION_VOTE') {
    throw new Error(`Voting is only allowed during DISCUSSION_VOTE, not ${state.phase}`);
  }
  const voter = state.players[voterId];
  if (!voter || !voter.alive || voter.spectator) {
    throw new Error(`Voter ${voterId} is not an alive active player`);
  }

  if (targetIdOrSkip !== 'SKIP') {
    const target = state.players[targetIdOrSkip];
    if (!target || !target.alive || target.spectator) {
      throw new Error(`Invalid vote target: ${targetIdOrSkip}`);
    }
  }

  const nextVotes = {
    ...state.votes,
    [voterId]: targetIdOrSkip
  };

  const aliveCount = getAlivePlayers(state).length;
  const majorityThreshold = Math.floor(aliveCount / 2) + 1;

  const tally: Record<string, number> = {};
  for (const choice of Object.values(nextVotes)) {
    tally[choice] = (tally[choice] ?? 0) + 1;
  }

  const majorityReached = (tally[targetIdOrSkip] ?? 0) >= majorityThreshold;

  return {
    state: {
      ...state,
      votes: nextVotes
    },
    majorityReached
  };
}

export function resolveDayVote(
  state: GameState,
  map: MapDefinition,
  options: { taskTemplates?: readonly TaskTemplate[]; nowIso?: string } = {}
): { state: GameState; resolution: VoteResolution } {
  if (state.phase !== 'DISCUSSION_VOTE') {
    throw new Error(`Cannot resolve vote from phase ${state.phase}`);
  }

  const alive = getAlivePlayers(state);
  const aliveCount = alive.length;
  const majorityThreshold = Math.floor(aliveCount / 2) + 1;

  const tally: Record<string, number> = {};
  for (const voter of alive) {
    const choice = state.votes[voter.id];
    if (!choice) continue;
    tally[choice] = (tally[choice] ?? 0) + 1;
  }

  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  let resolution: VoteResolution;

  if (entries.length === 0) {
    resolution = {
      executedPlayerId: null,
      executedDisplayName: null,
      skipped: true,
      reason: 'no_votes',
      tally
    };
  } else {
    const [topChoice, topCount] = entries[0]!;
    const secondCount = entries[1]?.[1] ?? 0;

    if (topCount === secondCount) {
      resolution = {
        executedPlayerId: null,
        executedDisplayName: null,
        skipped: true,
        reason: 'tie_no_execution',
        tally
      };
    } else if (topChoice === 'SKIP') {
      resolution = {
        executedPlayerId: null,
        executedDisplayName: null,
        skipped: true,
        reason: topCount >= majorityThreshold ? 'majority_skip' : 'tie_no_execution',
        tally
      };
    } else {
      const target = state.players[topChoice]!;
      resolution = {
        executedPlayerId: target.id,
        executedDisplayName: target.displayName,
        skipped: false,
        reason: topCount >= majorityThreshold ? 'majority_execution' : 'plurality_execution',
        tally
      };
    }
  }

  const nextPlayers = { ...state.players };
  if (resolution.executedPlayerId) {
    const executed = nextPlayers[resolution.executedPlayerId]!;
    nextPlayers[resolution.executedPlayerId] = {
      ...executed,
      alive: false,
      deathRound: state.round,
      deathCause: 'day_vote'
    };
  }

  let nextState: GameState = {
    ...state,
    players: nextPlayers,
    lastVoteResolution: resolution
  };

  const win = checkWinCondition(nextState, options.nowIso);
  if (win) {
    nextState = {
      ...nextState,
      phase: 'GAME_OVER',
      result: win
    };
    return { state: nextState, resolution };
  }

  // Transition directly into next Night (NIGHT_ACTION) with fresh Selective Tasks.
  const rng = createSeededRng(nextState.seedState);
  const nextTasks = assignSelectiveTasks(
    getAlivePlayers(nextState),
    map,
    nextState.config.selectiveTaskRatio,
    rng,
    options.taskTemplates
  );

  nextState = {
    ...nextState,
    phase: 'NIGHT_ACTION',
    round: nextState.round + 1,
    currentNightTasks: nextTasks,
    nightIntents: {},
    votes: {},
    seedState: rng.getState()
  };

  return { state: nextState, resolution };
}
